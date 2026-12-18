"""Background job implementation bodies: upload analysis, master processing,
lyrics draft generation, per-user download copies, reconciliation."""
from __future__ import annotations

import json
import logging
import os
import re
import shutil
from pathlib import Path

from . import tagging
from .analytics import record_event
from .config import settings
from .db import audit, connect, db, get_setting, j, new_id, now_iso, one, pj, rows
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
from .track_service import (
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
    """Render a minimal info-rich default cover (type, title, performer, place)."""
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
def analyze_upload(upload_id: str) -> dict:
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
        original_tags = snapshot_original_tags(src, probe["engine"])
        waveform = compute_waveform(src, probe["duration_sec"])
        wave_dir = settings.storage_dir / "quarantine" / upload_id
        wave_dir.mkdir(parents=True, exist_ok=True)
        wave_path = save_waveform(waveform, wave_dir / "waveform.json")
        cfp = content_fingerprint(src)
        afp = acoustic_fingerprint(src)
        transcript = transcribe_audio(src)
        root_guess = None
        if up.get("genre_id"):
            with db() as conn:
                root_guess = genre_root_id(conn, up["genre_id"])
        # Tag suggestions from the original file (for metadata form prefill).
        tag_fields = {}
        try:
            rr = read_tags_and_provenance(src, engine=probe["engine"], format_name=probe["format_name"])
            tf = rr.fields
            for k in ("title", "performers", "place", "location_category", "maqamat", "lyricists", "subtitle", "riwaya_conductor", "genre", "recording_date"):
                if tf.get(k):
                    tag_fields[k] = tf[k]
        except Exception:
            pass
        quran_suggestions = []
        hint = " ".join([transcript.get("text") or "", str(tag_fields.get("title") or up.get("title") or ""), str(tag_fields.get("subtitle") or "")])
        with db() as conn:
            ayahs = rows(conn, "SELECT q.surah AS surah, q.ayah, q.text_simple, s.ayah_count, s.name_ar FROM quran_ayahs q JOIN quran_surahs s ON s.number = q.surah")
        quran_suggestions = suggest_quran_refs(hint, ayahs)
        maqam_suggestions = suggest_maqamat(src)
        analysis = {
            "probe": probe,
            "original_tags": original_tags,
            "waveform_path": _rel(Path(wave_path)),
            "waveform": waveform,
            "content_fingerprint": cfp,
            "acoustic_fingerprint": afp,
            "transcript": {
                "available": bool(transcript.get("available")),
                "reason": transcript.get("reason"),
                "text": (transcript.get("text") or "")[:4000],
                "segment_count": len(transcript.get("segments") or []),
            },
            "tag_suggestions": tag_fields,
            "maqam_suggestions": maqam_suggestions,
            "quran_suggestions": quran_suggestions,
            "genre_root_hint": root_guess,
        }
        suggestions = {
            "quran": quran_suggestions,
            "maqam": maqam_suggestions,
            "tags": tag_fields,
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


# ---------------------------------------------------------------------------
# Track processing pipeline (after approval / direct-add / batch-add)
# ---------------------------------------------------------------------------
def process_track(track_id: str) -> dict:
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
        cfp = content_fingerprint(master_path)
        afp = acoustic_fingerprint(master_path)
        waveform = compute_waveform(master_path, duration)
        wave_rel = f"storage/public/waveforms/{track_id}.json"
        save_waveform(waveform, settings.data_dir / wave_rel)
        hls_rel_dir = f"storage/public/hls/{track_id}"
        hls_dir = settings.data_dir / hls_rel_dir
        generate_hls(master_path, hls_dir, duration)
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
                png = default_artwork_png(conn, track)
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


def refresh_default_artwork(payload: dict | None = None) -> dict:
    """One-off migration for pre-existing deployments: regenerate the info-rich
    default artwork for seeded demo tracks (and any track missing artwork),
    re-signing each master through the normal signed-change path."""
    from .seed import TRACK_SPECS

    demo_ids = {s["id"] for s in TRACK_SPECS}
    actor = {"id": None, "email": "system", "name": "system", "role": "SYSTEM"}
    ok = skipped = 0
    errors: list[dict] = []
    with db() as conn:
        ids = [r["id"] for r in rows(conn, "SELECT id FROM tracks WHERE status IN ('READY','DRAFT') AND master_path IS NOT NULL ORDER BY id")]
    for tid in ids:
        try:
            with db(write=True) as conn:
                track = one(conn, "SELECT * FROM tracks WHERE id = ?", (tid,))
                if not track:
                    continue
                art = _abs(track.get("artwork_path"))
                if tid not in demo_ids and art and art.exists():
                    skipped += 1
                    continue
                png = default_artwork_png(conn, track)
                res = store_track_artwork(
                    conn, track, png, actor=actor, change_kind="default_artwork",
                    summary="Default artwork refreshed with track details — re-signed",
                )
                audit(
                    "track.default_artwork", actor, "track", tid,
                    "Refreshed default artwork with track details (re-signed)",
                    after={"version": res.get("version"), "bumped": bool(res.get("bumped"))}, conn=conn,
                )
                ok += 1
        except Exception as exc:
            log.warning("refresh_default_artwork failed for %s: %s", tid, exc)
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
            with db(write=True) as conn:
                res = retag_track(conn, tid, actor)
                audit("track.retag", actor, "track", tid, "Retagged and refreshed signature (no version bump)", after={"version": res.get("version"), "retagged": res.get("retagged"), "bumped": False, "task": "retag_all"}, conn=conn)
            ok += 1
        except Exception as exc:
            log.warning("retag_all failed for %s: %s", tid, exc)
            errors.append({"track_id": tid, "error": str(exc)[:160]})
    return {"ok": True, "retagged": ok, "failed": len(errors), "errors": errors[:20]}
