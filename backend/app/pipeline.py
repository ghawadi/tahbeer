"""Background job implementation bodies: upload analysis, master processing,
lyrics draft generation, per-user download copies, reconciliation."""
from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import shutil
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from . import tagging
from .analytics import record_event
from .config import settings
from .db import audit, connect, db, get_setting, j, new_id, now_iso, one, pj, rows
from .locks import resource_locks
from .lyrics_engine import generate_draft_for_track
from .media import (
    compute_waveform,
    fetch_remote_artwork,
    generate_hls,
    normalize_master,
    probe_audio,
    save_waveform,
    snapshot_original_tags,
    suggest_maqamat,
    suggest_quran_refs,
    transcribe_audio,
    validate_artwork_bytes,
    voiced_intervals,
)
from .search import index_track, rebuild_search_index, remove_from_index
from .tagging import (
    _envelope_json,
    acoustic_fingerprint,
    content_fingerprint,
    read_tags_and_provenance,
    write_tagged_file,
)
from .artwork import generate_default_artwork
from .tag_mapping import clean_original_tags_snapshot, map_upload_tags
from .track_service import (
    ROOT_RECITATIONS,
    _master_abs,
    build_signed_fields,
    build_download_copy_fields,
    finalize_signed_change,
    genre_root_id,
    invalidate_download_copies,
    persist_artwork_only,
    register_master_envelope,
    store_track_artwork,
    write_download_copy,
)
from .utils import iso, now_utc, place_display

log = logging.getLogger("tahbeer.pipeline")


def _abs(rel_or_abs: str | None) -> Path | None:
    if not rel_or_abs:
        return None
    p = Path(rel_or_abs)
    return p if p.is_absolute() else settings.data_dir / p


def _rel(path: Path) -> str:
    try:
        return str(path.resolve().relative_to(settings.data_dir.resolve())).replace("\\", "/")
    except ValueError:
        return str(path)


def _safe_filename(title: str, ext: str) -> str:
    name = re.sub(r'[\\/:*?"<>|\x00-\x1f\x7f]', "", title or "").strip(" .")
    name = re.sub(r"\s+", " ", name)[:120] or "tahbeer-track"
    return f"{name}.{ext}"


def default_artwork_png(conn, track: dict) -> bytes:
    """Render a minimal info-rich default cover as optimized JPEG bytes
    (type, title, performer, place)."""
    perf = [
        r["name_ar"]
        for r in rows(
            conn,
            "SELECT p.name_ar FROM track_performers tp JOIN performers p ON p.id = tp.performer_id "
            "WHERE tp.track_id = ? ORDER BY tp.position, p.name_ar",
            (track["id"],),
        )
    ]
    place_name = track.get("place_display") or ""
    if not place_name and track.get("place_id"):
        pl = one(conn, "SELECT * FROM places WHERE id = ?", (track["place_id"],))
        place_name = place_display(pl)
    g = one(conn, "SELECT name_ar FROM genres WHERE id = ?", (track.get("genre_id"),))
    return generate_default_artwork(
        track_id=track["id"],
        title=track.get("title") or "",
        performers=perf,
        place=place_name,
        genre=g["name_ar"] if g else "",
    )


# ---------------------------------------------------------------------------
# Upload analysis (pre-review)
# ---------------------------------------------------------------------------
def _quran_ayah_rows(conn) -> list[dict]:
    return rows(
        conn,
        "SELECT q.surah, q.ayah, q.text_simple, q.text_uthmani, s.name_ar, s.name_en, s.ayah_count "
        "FROM quran_ayahs q JOIN quran_surahs s ON s.number = q.surah ORDER BY q.surah, q.ayah",
    )


def _root_for_upload(conn, up: dict) -> str | None:
    gid = up.get("genre_id")
    if not gid:
        return None
    try:
        return genre_root_id(conn, gid)
    except Exception:
        return None


def _transcript_hint(transcript: dict, tag_fields: dict, title_hint: str) -> str:
    transcript_text = str(transcript.get("text") or "").strip()
    if transcript.get("available") and len(transcript_text) >= 12:
        return transcript_text
    parts = [str(tag_fields.get("title") or ""), str(title_hint or ""), str(tag_fields.get("subtitle") or "")]
    return " ".join(p for p in parts if p).strip()


def _transcript_out(transcript: dict) -> dict:
    return {
        "available": bool(transcript.get("available")),
        "engine": transcript.get("engine") or "",
        "reason": transcript.get("reason"),
        "text": str(transcript.get("text") or "").strip()[:8000],
        "segment_count": len(transcript.get("segments") or []),
        "word_count": len(transcript.get("words") or []),
    }


def _waveform_and_save(src: Path, duration: float | None, wave_path: Path) -> dict:
    waveform = compute_waveform(src, duration)
    save_waveform(waveform, wave_path)
    return waveform


def _analyze_audio_content(src: Path, root: str | None, title_hint: str, tag_fields: dict, quran_rows: list[dict]) -> tuple[dict, dict, list, list]:
    """Run local ASR + Quran/maqam suggestions for an upload or track master."""
    mode = "quran" if root == ROOT_RECITATIONS else "general"
    with ThreadPoolExecutor(max_workers=2, thread_name_prefix="tb-analyze") as pool:
        f_transcript = pool.submit(transcribe_audio, src, mode=mode, word_timestamps=False)
        f_maqam = pool.submit(suggest_maqamat, src)
        transcript = f_transcript.result()
        maqam_suggestions = f_maqam.result()
    transcript_out = _transcript_out(transcript)
    hint = _transcript_hint(transcript, tag_fields, title_hint)
    quran_suggestions = suggest_quran_refs(hint, quran_rows) if hint else []
    return transcript, transcript_out, quran_suggestions, maqam_suggestions


def analyze_upload(upload_id: str) -> dict:
    with resource_locks(f"upload:{upload_id}"):
        return _analyze_upload_locked(upload_id)


def _analyze_upload_locked(upload_id: str) -> dict:
    with db() as conn:
        up = one(conn, "SELECT * FROM upload_requests WHERE id = ?", (upload_id,))
    if not up:
        raise RuntimeError("upload_not_found")
    src = _abs(up.get("file_path"))
    if not src or not src.exists():
        with db(write=True) as conn:
            conn.execute(
                "UPDATE upload_requests SET analysis_status = 'FAILED', analysis_json = ?, updated_at = ? WHERE id = ?",
                (j({"error": "quarantine_file_missing"}), now_iso(), upload_id),
            )
        return {"ok": False}
    try:
        probe = probe_audio(src, up.get("original_filename") or "")
        engine = probe["engine"]
        with db() as conn:
            root_guess = _root_for_upload(conn, up)
        mode = "quran" if root_guess == ROOT_RECITATIONS else "general"
        wave_dir = settings.storage_dir / "quarantine" / upload_id
        wave_dir.mkdir(parents=True, exist_ok=True)
        wave_path = wave_dir / "waveform.json"
        with ThreadPoolExecutor(max_workers=6, thread_name_prefix="tb-upload") as pool:
            f_tags = pool.submit(snapshot_original_tags, src, engine)
            f_wave = pool.submit(_waveform_and_save, src, probe["duration_sec"], wave_path)
            f_cfp = pool.submit(content_fingerprint, src)
            f_afp = pool.submit(acoustic_fingerprint, src)
            f_trans = pool.submit(transcribe_audio, src, mode=mode, word_timestamps=False)
            f_maqam = pool.submit(suggest_maqamat, src)
            original_tags = f_tags.result()
            with db() as conn:
                mapped = map_upload_tags(conn, root_guess, probe, original_tags, up.get("title") or "")
                quran_rows = _quran_ayah_rows(conn)
            tag_fields = mapped["fields"]
            transcript = f_trans.result()
            maqam_suggestions = f_maqam.result()
            transcript_out = _transcript_out(transcript)
            hint = _transcript_hint(transcript, tag_fields, up.get("title") or "")
            quran_suggestions = suggest_quran_refs(hint, quran_rows) if hint else []
            waveform = f_wave.result()
            cfp = f_cfp.result()
            afp = f_afp.result()
        analysis = {
            "analysis_version": 2,
            "probe": probe,
            "original_tags": original_tags,
            "waveform_path": _rel(wave_path),
            "waveform": waveform,
            "content_fingerprint": cfp,
            "acoustic_fingerprint": afp,
            "transcript": transcript_out,
            "tag_suggestions": tag_fields,
            "mapped_tags": mapped,
            "maqam_suggestions": maqam_suggestions,
            "quran_suggestions": quran_suggestions,
            "genre_root_hint": root_guess,
            "genre_root": root_guess,
        }
        suggestions = {
            "quran": quran_suggestions,
            "maqam": maqam_suggestions,
            "tags": tag_fields,
            "mapped": mapped,
            "transcript_available": analysis["transcript"]["available"],
        }
        with db(write=True) as conn:
            up_now = one(conn, "SELECT status FROM upload_requests WHERE id = ?", (upload_id,))
            if not up_now or up_now["status"] != "PENDING":
                return {"ok": True, "skipped": True}
            conn.execute(
                "UPDATE upload_requests SET analysis_status = 'READY', analysis_json = ?, suggestions_json = ?, real_format = ?, updated_at = ? WHERE id = ?",
                (j(analysis), j(suggestions), probe["engine"], now_iso(), upload_id),
            )
        return {"ok": True}
    except Exception as exc:
        log.warning("upload analysis failed for %s: %s", upload_id, exc)
        with db(write=True) as conn:
            conn.execute(
                "UPDATE upload_requests SET analysis_status = 'FAILED', analysis_json = ?, updated_at = ? WHERE id = ?",
                (j({"error": str(exc)[:300]}), now_iso(), upload_id),
            )
        return {"ok": False, "error": str(exc)[:200]}


def reanalyze_upload(upload_id: str) -> dict:
    """Refresh stored automated analysis/suggestions for an existing upload
    (including approved/rejected requests whose original is gone) from its
    track master. Preserves upload status, metadata and original tags."""
    with resource_locks(f"upload:{upload_id}"):
        return _reanalyze_upload_locked(upload_id)


def _reanalyze_upload_locked(upload_id: str) -> dict:
    with db() as conn:
        up = one(conn, "SELECT * FROM upload_requests WHERE id = ?", (upload_id,))
        if not up:
            return {"skipped": True, "reason": "upload_not_found"}
        existing = pj(up.get("analysis_json"), {}) or {}
        track = one(conn, "SELECT * FROM tracks WHERE id = ?", (up.get("track_id"),)) if up.get("track_id") else None
        src = _abs(up.get("file_path"))
        from_quarantine = bool(src and src.exists())
        if not from_quarantine:
            src = _abs(track.get("master_path")) if track else None
        if not src or not src.exists():
            return {"skipped": True, "reason": "source_missing"}
        root = _root_for_upload(conn, up) or existing.get("genre_root_hint") or existing.get("genre_root")
        probe = existing.get("probe") or {}
        if not isinstance(probe, dict) or not probe:
            try:
                probe = probe_audio(src, up.get("original_filename") or "")
            except Exception:
                probe = {}
        original_tags = existing.get("original_tags")
        if not isinstance(original_tags, dict):
            original_tags = snapshot_original_tags(src, probe.get("engine") if isinstance(probe, dict) else None)
        else:
            original_tags = clean_original_tags_snapshot(original_tags)
        mapped = map_upload_tags(conn, root, probe, original_tags, up.get("title") or "")
        quran_rows = _quran_ayah_rows(conn)
    transcript, transcript_out, quran_suggestions, maqam_suggestions = _analyze_audio_content(
        src, root, up.get("title") or "", mapped["fields"], quran_rows
    )
    analysis = dict(existing)
    if probe:
        analysis["probe"] = probe
    analysis.update({
        "analysis_version": 2,
        "original_tags": original_tags,
        "transcript": transcript_out,
        "tag_suggestions": mapped["fields"],
        "mapped_tags": mapped,
        "maqam_suggestions": maqam_suggestions,
        "quran_suggestions": quran_suggestions,
        "genre_root_hint": root,
        "genre_root": root,
    })
    with db() as conn:
        up_now = one(conn, "SELECT suggestions_json FROM upload_requests WHERE id = ?", (upload_id,))
        suggestions = pj((up_now or {}).get("suggestions_json"), {}) or {}
    suggestions.update({
        "quran": quran_suggestions,
        "maqam": maqam_suggestions,
        "tags": mapped["fields"],
        "mapped": mapped,
        "transcript_available": transcript_out["available"],
    })
    with db(write=True) as conn:
        conn.execute(
            "UPDATE upload_requests SET analysis_json = ?, suggestions_json = ?, updated_at = ? WHERE id = ?",
            (j(analysis), j(suggestions), now_iso(), upload_id),
        )
    return {
        "ok": True,
        "upload_id": upload_id,
        "from": "quarantine" if from_quarantine else "track_master",
        "quran": len(quran_suggestions),
        "maqam": len(maqam_suggestions),
        "transcript": bool(transcript_out["available"]),
    }


def refresh_upload_analysis(payload: dict | None = None) -> dict:
    """One-off migration: recompute analysis/suggestions for uploads stored by
    the previous engine (analysis_version missing or < 2)."""
    with db() as conn:
        items = rows(conn, "SELECT id, analysis_json FROM upload_requests WHERE analysis_json IS NOT NULL ORDER BY created_at")
    targets = []
    for it in items:
        a = pj(it.get("analysis_json"), {}) or {}
        try:
            ver = int(a.get("analysis_version") or 0)
        except (TypeError, ValueError):
            ver = 0
        if ver < 2:
            targets.append(it["id"])
    ok = skipped = 0
    errors: list[dict] = []
    for uid in targets:
        try:
            res = reanalyze_upload(uid)
            if res.get("ok"):
                ok += 1
            else:
                skipped += 1
        except Exception as exc:
            log.warning("reanalyze upload %s failed: %s", uid, exc)
            errors.append({"upload_id": uid, "error": str(exc)[:160]})
    return {"ok": True, "updated": ok, "skipped": skipped, "failed": len(errors), "errors": errors[:20]}


# ---------------------------------------------------------------------------
# Track processing pipeline (after approval / direct-add / batch-add)
# ---------------------------------------------------------------------------
def _render_default_artwork_for_track(track_id: str) -> bytes:
    with db() as conn:
        track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
        if not track:
            raise RuntimeError("track_not_found")
        return default_artwork_png(conn, track)


def process_track(track_id: str) -> dict:
    with db() as conn:
        row = one(conn, "SELECT id, upload_id FROM tracks WHERE id = ?", (track_id,))
    if not row:
        raise RuntimeError("track_not_found")
    keys = [f"track:{track_id}"]
    if row.get("upload_id"):
        keys.append(f"upload:{row['upload_id']}")
    with resource_locks(*keys):
        return _process_track_locked(track_id)


def _process_track_locked(track_id: str) -> dict:
    with db() as conn:
        track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
        if not track:
            raise RuntimeError("track_not_found")
        if track["status"] != "PROCESSING":
            return {"skipped": True, "status": track["status"]}
        upload = one(conn, "SELECT * FROM upload_requests WHERE id = ?", (track.get("upload_id"),)) if track.get("upload_id") else None
    src = _abs(upload.get("file_path")) if upload else None
    if not src or not src.exists():
        return _fail_track(track_id, "quarantine_source_missing", retryable=False)
    try:
        probe = probe_audio(src, (upload or {}).get("original_filename") or "")
        engine = probe["engine"]
        track_dir = settings.storage_dir / "masters" / track_id
        if track_dir.exists():
            shutil.rmtree(track_dir, ignore_errors=True)
        track_dir.mkdir(parents=True, exist_ok=True)
        master_path, ext = normalize_master(src, track_dir, engine)
        mprobe = probe_audio(master_path, f"master.{ext}")
        duration = float(mprobe["duration_sec"])
        wave_rel = f"storage/public/waveforms/{track_id}.json"
        wave_abs = settings.data_dir / wave_rel
        hls_rel_dir = f"storage/public/hls/{track_id}"
        hls_dir = settings.data_dir / hls_rel_dir
        art_path = _abs(track.get("artwork_path"))
        need_art = not art_path or not art_path.exists()
        # Fingerprints, waveform, HLS renditions and the generated cover are
        # independent once the normalized master exists; run them together.
        with ThreadPoolExecutor(max_workers=5, thread_name_prefix="tb-track") as pool:
            f_cfp = pool.submit(content_fingerprint, master_path)
            f_afp = pool.submit(acoustic_fingerprint, master_path)
            f_wave = pool.submit(_waveform_and_save, Path(master_path), duration, wave_abs)
            f_hls = pool.submit(generate_hls, master_path, hls_dir, duration)
            f_art = pool.submit(_render_default_artwork_for_track, track_id) if need_art else None
            cfp = f_cfp.result()
            afp = f_afp.result()
            f_wave.result()
            f_hls.result()
            generated_art = f_art.result() if f_art else None
        # Persist measured facts before signing tags.
        with db(write=True) as conn:
            conn.execute(
                """UPDATE tracks SET format = ?, duration_sec = ?, bitrate = ?, sample_rate = ?, channels = ?, audio_codec = ?,
                       master_path = ?, hls_dir = ?, waveform_path = ?, content_fingerprint = ?, acoustic_fingerprint = ?,
                       probe_json = ?, file_size = ?, updated_at = ? WHERE id = ?""",
                (
                    engine, round(duration, 3), mprobe.get("bitrate"), mprobe.get("sample_rate"), mprobe.get("channels"), mprobe.get("codec"),
                    _rel(Path(master_path)), hls_rel_dir, wave_rel, cfp, afp,
                    j({"source": probe, "master": mprobe}), Path(master_path).stat().st_size, now_iso(), track_id,
                ),
            )
            track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
            # Tracks without uploaded artwork get an informative generated cover
            # before the master is tagged and signed, so the artwork is embedded in
            # the file itself as well as served by the media endpoint.
            art_path = _abs(track.get("artwork_path"))
            if not art_path or not art_path.exists():
                png = generated_art or default_artwork_png(conn, track)
                persist_artwork_only(conn, track, png)
                track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
        # Write embedded metadata, provenance envelope and trailing record to the master.
        tagged_tmp = Path(master_path).with_name("master.signed." + ext)
        with db() as conn:
            fields = build_signed_fields(conn, track_id)
        env = write_tagged_file(master_path, tagged_tmp, fields, engine=engine, dst_ext=ext)
        fp_check = content_fingerprint(tagged_tmp)
        if fp_check != cfp:
            raise RuntimeError("signed_master_fingerprint_mismatch")
        os.replace(tagged_tmp, master_path)
        now = now_iso()
        with db(write=True) as conn:
            conn.execute(
                "UPDATE tracks SET status = 'READY', failure_reason = NULL, file_size = ?, published_at = COALESCE(published_at, ?), processed_at = ?, updated_at = ? WHERE id = ?",
                (Path(master_path).stat().st_size, now, now, now, track_id),
            )
            track2 = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
            register_master_envelope(conn, track2, env, afp)
            conn.execute(
                "INSERT INTO track_versions(track_id, version, change_kind, summary, actor_id, created_at) VALUES (?,?,?,?,?,?)",
                (track_id, int(track2["version"]), "processed", "Master processed, embedded metadata written and signed at version 1", None, now),
            )
            index_track(conn, track_id)
            if upload:
                conn.execute("UPDATE upload_requests SET file_path = NULL, updated_at = ? WHERE id = ?", (now, upload["id"]))
            # Seed a small synthetic baseline? no — real listening events arrive via telemetry.
        # Quarantine cleanup is best-effort and happens after durable success.
        if upload and upload.get("file_path"):
            old = _abs(upload["file_path"])
            try:
                if old:
                    old.unlink(missing_ok=True)
            except OSError as exc:
                log.warning("quarantine cleanup failed: %s", exc)
        # Optional lyrics draft generation (timestamped audit). Enqueue to keep processing snappy.
        if get_setting("lyrics_auto_generate", True) and int(track.get("auto_lyrics", 1) or 0) == 1:
            try:
                from .jobs import enqueue_job_best_effort
                enqueue_job_best_effort("generate_lyrics", {"track_id": track_id, "auto": True}, max_attempts=1, dedupe=True)
            except Exception as exc:
                log.warning("could not enqueue lyrics generation: %s", exc)
        return {"ok": True, "duration": duration, "format": engine}
    except Exception as exc:
        log.exception("track processing failed for %s", track_id)
        return _fail_track(track_id, str(exc)[:300], retryable=False)


def _fail_track(track_id: str, reason: str, retryable: bool = False) -> dict:
    now = now_iso()
    with db(write=True) as conn:
        track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
        if not track:
            return {"ok": False, "error": reason}
        conn.execute("UPDATE tracks SET status = 'FAILED', failure_reason = ?, updated_at = ? WHERE id = ?", (reason, now, track_id))
        remove_from_index(conn, track_id)
        invalidate_download_copies(conn, track_id)
        audit("track.processing_failed", None, "track", track_id, f"Processing failed: {reason[:200]}", before={"status": track["status"]}, after={"status": "FAILED", "reason": reason}, conn=conn)
    return {"ok": False, "error": reason}


# ---------------------------------------------------------------------------
# Lyrics generation worker entry
# ---------------------------------------------------------------------------
def run_generate_lyrics(payload: dict) -> dict:
    track_id = payload.get("track_id")
    if not track_id:
        return {"skipped": True}
    with resource_locks(f"track:{track_id}"):
        with db() as conn:
            res = generate_draft_for_track(conn, track_id)
    if not res.get("skipped"):
        with db() as conn:
            t = one(conn, "SELECT status FROM tracks WHERE id = ?", (track_id,))
            if t and t["status"] == "READY":
                pass
    return res


# ---------------------------------------------------------------------------
# Per-user download copies
# ---------------------------------------------------------------------------
def _private_hash(rating: int | None, comment: str) -> str:
    return tagging.hashlib.sha256(f"{rating or 0}|{comment or ''}".encode("utf-8")).hexdigest()[:16]


def _copy_abs(copy_row: dict) -> Path | None:
    raw = copy_row.get("path")
    if not raw:
        return None
    p = Path(raw)
    return p if p.is_absolute() else settings.data_dir / p


def build_download_copy_job(copy_id: str) -> dict:
    with db() as conn:
        cp = one(conn, "SELECT * FROM download_copies WHERE id = ?", (copy_id,))
    if not cp:
        return {"skipped": True, "reason": "copy_removed"}
    if cp["status"] == "READY":
        return {"ok": True, "copy_id": copy_id}
    with db(write=True) as conn:
        conn.execute("UPDATE download_copies SET status = 'PROCESSING', updated_at = ? WHERE id = ?", (now_iso(), copy_id))
    try:
        with db() as conn:
            cp = one(conn, "SELECT * FROM download_copies WHERE id = ?", (copy_id,))
            if not cp:
                return {"skipped": True}
            user = one(conn, "SELECT * FROM users WHERE id = ?", (cp["user_id"],))
            track = one(conn, "SELECT * FROM tracks WHERE id = ?", (cp["track_id"],))
            rating_row = one(conn, "SELECT rating FROM ratings WHERE user_id = ? AND track_id = ?", (cp["user_id"], cp["track_id"]))
            comment_row = one(conn, "SELECT body FROM comments WHERE user_id = ? AND track_id = ?", (cp["user_id"], cp["track_id"]))
        if not user or not track:
            raise RuntimeError("copy_source_missing")
        if track["status"] != "READY" or int(track["version"]) != int(cp["track_version"]):
            raise RuntimeError("copy_track_changed")
        master = _master_abs(track.get("master_path"))
        if not master.exists():
            raise RuntimeError("master_missing")
        rating = int(rating_row["rating"]) if rating_row else None
        comment = comment_row["body"] if comment_row else ""
        with db() as conn:
            fields = build_download_copy_fields(conn, track["id"], user, rating, comment)
        engine = track.get("format") or tagging.resolve_engine(master, filename=master.name)
        ext = master.suffix.lstrip(".") or tagging.extension_for_engine(engine)
        dest = settings.storage_dir / "downloads" / user["id"] / f"{track['id']}-v{int(track['version'])}-{copy_id}.{ext}"
        write_download_copy(master, dest, fields, engine)
        # Sanity: content fingerprint must remain identical to the registered master payload.
        dest_fp = content_fingerprint(dest)
        if dest_fp != track["content_fingerprint"]:
            dest.unlink(missing_ok=True)
            raise RuntimeError("download_copy_fingerprint_mismatch")
        filename = _safe_filename(track["title"], ext)
        now = now_iso()
        with db(write=True) as conn:
            cur = one(conn, "SELECT * FROM download_copies WHERE id = ?", (copy_id,))
            if not cur:
                dest.unlink(missing_ok=True)
                return {"skipped": True}
            cur_track = one(conn, "SELECT status, version FROM tracks WHERE id = ?", (cur["track_id"],))
            if not cur_track or cur_track["status"] != "READY" or int(cur_track["version"]) != int(cur["track_version"]):
                conn.execute("UPDATE download_copies SET status = 'FAILED', error = 'track_changed', updated_at = ? WHERE id = ?", (now, copy_id))
                return {"ok": False}
            conn.execute(
                "UPDATE download_copies SET status = 'READY', path = ?, filename = ?, mime = ?, error = NULL, ready_at = ?, updated_at = ?, has_private_tags = ?, private_hash = ? WHERE id = ?",
                (_rel(dest), filename, tagging.mime_for_engine(engine, ext), now, now, 1 if (rating or comment) else 0, _private_hash(rating, comment), copy_id),
            )
        return {"ok": True, "copy_id": copy_id}
    except Exception as exc:
        log.warning("download copy failed %s: %s", copy_id, exc)
        with db(write=True) as conn:
            conn.execute("UPDATE download_copies SET status = 'FAILED', error = ?, updated_at = ? WHERE id = ?", (str(exc)[:250], now_iso(), copy_id))
        return {"ok": False, "error": str(exc)[:200]}


def private_hash_for(rating: int | None, comment: str) -> str:
    return _private_hash(rating, comment)


# ---------------------------------------------------------------------------
# Reconciliation & scheduled maintenance
# ---------------------------------------------------------------------------
def reconcile_media() -> dict:
    """Mark READY/DRAFT tracks with missing master or HLS playlists as FAILED
    and remove them from search/copies. Repairs the search index count."""
    failed: list[str] = []
    with db(write=True) as conn:
        tracks = rows(conn, "SELECT * FROM tracks WHERE status IN ('READY','DRAFT')")
        for t in tracks:
            master = _master_abs(t.get("master_path"))
            hls = _master_abs(t.get("hls_dir"))
            missing = []
            if not t.get("master_path") or not master or not master.exists():
                missing.append("master_missing")
            if not t.get("hls_dir") or not hls or not (hls / "master.m3u8").exists():
                missing.append("hls_missing")
            if not missing:
                continue
            conn.execute("UPDATE tracks SET status = 'FAILED', failure_reason = ?, updated_at = ? WHERE id = ?", ("reconcile:" + ",".join(missing), now_iso(), t["id"]))
            remove_from_index(conn, t["id"])
            invalidate_download_copies(conn, t["id"])
            audit("track.reconcile_failed", None, "track", t["id"], f"Reconciliation marked track FAILED ({', '.join(missing)})", before={"status": t["status"]}, after={"status": "FAILED", "missing": missing}, conn=conn)
            failed.append(t["id"])
    try:
        from .search import ensure_search_health
        ensure_sh = ensure_search_health()
    except Exception:
        ensure_sh = {}
    return {"failed": failed, "search": ensure_sh}


def deliver_outbox_job() -> dict:
    from .notifications import process_outbox
    return process_outbox(60)


def _is_generated_default_artwork(conn, track: dict) -> bool:
    """True when the track's current cover is the pipeline-generated default
    (not uploaded/remote/edited custom artwork)."""
    if track.get("upload_id"):
        up = one(conn, "SELECT artwork_path FROM upload_requests WHERE id = ?", (track["upload_id"],))
        if up and up.get("artwork_path"):
            return False
    if track.get("artwork_source_url"):
        return False
    last = one(
        conn,
        "SELECT change_kind FROM track_versions WHERE track_id = ? "
        "AND change_kind IN ('default_artwork','artwork_edit','artwork') "
        "ORDER BY version DESC, id DESC LIMIT 1",
        (track["id"],),
    )
    if last and last["change_kind"] in ("artwork_edit", "artwork"):
        return False
    return True


def refresh_default_artwork(payload: dict | None = None) -> dict:
    """One-off migration: regenerate generated default artwork (including
    previously deployed v1 covers) as corrected, optimized JPEG, re-signing
    each master through the normal signed-change path. Custom artwork is
    left untouched."""
    actor = {"id": None, "email": "system", "name": "system", "role": "SYSTEM"}
    ok = skipped = 0
    errors: list[dict] = []
    with db() as conn:
        ids = [r["id"] for r in rows(conn, "SELECT id FROM tracks WHERE status IN ('READY','DRAFT') AND master_path IS NOT NULL ORDER BY id")]
    for tid in ids:
        try:
            with resource_locks(f"track:{tid}"):
                # Render the cover outside the write transaction so large
                # catalogs do not hold the SQLite write lock during drawing.
                with db() as conn:
                    track = one(conn, "SELECT * FROM tracks WHERE id = ?", (tid,))
                    if not track:
                        continue
                    if not _is_generated_default_artwork(conn, track):
                        skipped += 1
                        continue
                    cover = default_artwork_png(conn, track)
                cover_sha = hashlib.sha256(cover).hexdigest()
                existing_art = _abs(track.get("artwork_path"))
                if track.get("artwork_sha256") == cover_sha and existing_art and existing_art.exists():
                    skipped += 1
                    continue
                with db(write=True) as conn:
                    fresh = one(conn, "SELECT * FROM tracks WHERE id = ?", (tid,))
                    if not fresh:
                        continue
                    if not _is_generated_default_artwork(conn, fresh):
                        skipped += 1
                        continue
                    res = store_track_artwork(
                        conn, fresh, cover, actor=actor, change_kind="default_artwork",
                        summary="Default artwork refreshed (Tahbeer logo, harakat, layout) — re-signed",
                        verify_fingerprint=False,
                    )
                    audit(
                        "track.default_artwork", actor, "track", tid,
                        "Refreshed default artwork with Tahbeer logo, harakat and improved layout (re-signed)",
                        after={"version": res.get("version"), "bumped": bool(res.get("bumped"))}, conn=conn,
                    )
                    ok += 1
        except Exception as exc:
            log.warning("refresh_default_artwork failed for %s: %s", tid, exc)
            errors.append({"track_id": tid, "error": str(exc)[:160]})
    return {"ok": True, "updated": ok, "skipped": skipped, "failed": len(errors), "errors": errors[:20]}


def refresh_auto_lyrics(payload: dict | None = None) -> dict:
    """One-off migration: regenerate DRAFT lyrics previously auto-generated by
    the old ASR/alignment engine using the new Whisper + transcript alignment.
    Manual drafts and approved lyrics are left untouched."""
    old_sources = ("quran_breath_alignment", "hadith_corpus_alignment", "adhan_phrases", "raw_transcription")
    placeholders = ",".join("?" for _ in old_sources)
    with db() as conn:
        targets = rows(
            conn,
            f"SELECT l.track_id FROM lyrics l JOIN tracks t ON t.id = l.track_id "
            f"WHERE l.status = 'DRAFT' AND l.source IN ({placeholders}) AND t.master_path IS NOT NULL "
            "ORDER BY l.updated_at",
            old_sources,
        )
    ok = skipped = 0
    errors: list[dict] = []
    for row in targets:
        tid = row["track_id"]
        try:
            with resource_locks(f"track:{tid}"):
                with db() as conn:
                    res = generate_draft_for_track(conn, tid)
            if res.get("skipped"):
                skipped += 1
            else:
                ok += 1
        except Exception as exc:
            log.warning("refresh_auto_lyrics failed for %s: %s", tid, exc)
            errors.append({"track_id": tid, "error": str(exc)[:160]})
    return {"ok": True, "updated": ok, "skipped": skipped, "failed": len(errors), "errors": errors[:20]}


def retag_all_tracks(payload: dict | None = None) -> dict:
    """Staff 'retag all': refresh embedded tags + signature for every READY/DRAFT
    master without changing signed content or version. Download copies invalidated."""
    from .track_service import retag_track

    payload = payload or {}
    actor_id = payload.get("actor_id")
    with db() as conn:
        actor = one(conn, "SELECT id, email, name, role FROM users WHERE id = ?", (actor_id,)) if actor_id else None
        actor = actor or {"id": None, "email": "system", "role": "SYSTEM"}
        ids = [r["id"] for r in rows(conn, "SELECT id FROM tracks WHERE status IN ('READY','DRAFT') AND master_path IS NOT NULL ORDER BY id")]
    ok = 0
    errors: list[dict] = []
    for tid in ids:
        try:
            with resource_locks(f"track:{tid}"):
                with db(write=True) as conn:
                    res = retag_track(conn, tid, actor)
                    audit("track.retag", actor, "track", tid, "Retagged and refreshed signature (no version bump)", after={"version": res.get("version"), "retagged": res.get("retagged"), "bumped": False, "task": "retag_all"}, conn=conn)
            ok += 1
        except Exception as exc:
            log.warning("retag_all failed for %s: %s", tid, exc)
            errors.append({"track_id": tid, "error": str(exc)[:160]})
    return {"ok": True, "retagged": ok, "failed": len(errors), "errors": errors[:20]}
