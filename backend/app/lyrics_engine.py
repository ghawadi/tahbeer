"""Synchronized lyrics: background draft generation, editorial editing rules,
approval embedding into the signed master, unpublishing and deletion."""
from __future__ import annotations

import logging
import math
import re
from typing import Any

from .config import settings
from .db import audit, j, now_iso, one, pj, rows
from .lyrics_align import align_units_with_breaths, build_adhan_phrases
from .media import transcribe_audio, voiced_intervals
from .quran_match import align_units_to_words, get_index as get_quran_index, quran_word_tokens
from .track_service import (
    ROOT_ADHAN,
    ROOT_HADITH,
    ROOT_RECITATIONS,
    TrackValidationError,
    build_signed_fields,
    finalize_signed_change,
    genre_root_id,
)
from .utils import clean_str, normalize_arabic, normalize_hadith_refs, parse_hadith_subtitle, strip_diacritics

log = logging.getLogger("tahbeer.lyrics")


class LyricsError(ValueError):
    def __init__(self, message: str, code: str = "lyrics_error"):
        super().__init__(message)
        self.code = code


def _master_path(track: dict) -> str:
    from pathlib import Path

    raw = track.get("master_path") or ""
    p = Path(raw)
    if raw and not p.is_absolute():
        p = settings.data_dir / raw
    return str(p)


# ---------------------------------------------------------------------------
# Reading
# ---------------------------------------------------------------------------
def _segments_for(conn, track_id: str) -> list[dict]:
    out = []
    for r in rows(conn, "SELECT * FROM lyric_segments WHERE track_id = ? ORDER BY idx, start_ms, id", (track_id,)):
        seg = {
            "id": r["id"],
            "idx": r["idx"],
            "start_ms": int(r["start_ms"]),
            "end_ms": int(r["end_ms"]),
            "text": r["text"],
            "confidence": r["confidence"],
            "source": r["source"],
        }
        if r.get("surah") is not None and r.get("ayah") is not None:
            seg["surah"] = int(r["surah"])
            seg["ayah"] = int(r["ayah"])
        if r.get("chapter"):
            seg["chapter"] = r["chapter"]
        if r.get("hadith_number") is not None:
            seg["hadith_number"] = int(r["hadith_number"])
        out.append(seg)
    return out


def get_lyrics_admin(conn, track_id: str, duration: float | None = None) -> dict | None:
    row = one(conn, "SELECT * FROM lyrics WHERE track_id = ?", (track_id,))
    if not row:
        return None
    segs = _segments_for(conn, track_id)
    confs = [float(s["confidence"]) for s in segs if s.get("confidence") is not None]
    return {
        "track_id": track_id,
        "status": row["status"],
        "source": row["source"],
        "generated_at": row["generated_at"],
        "approved_at": row["approved_at"],
        "updated_at": row["updated_at"],
        "segments": segs,
        "segment_count": len(segs),
        "confidence": round(sum(confs) / len(confs), 3) if confs else None,
    }


def get_lyrics_public(conn, track_id: str) -> dict | None:
    row = one(conn, "SELECT * FROM lyrics WHERE track_id = ? AND status = 'APPROVED'", (track_id,))
    if not row:
        return None
    segs = _segments_for(conn, track_id)
    confs = [float(s["confidence"]) for s in segs if s.get("confidence") is not None]
    return {
        "status": "APPROVED",
        "approved_at": row["approved_at"],
        "segments": segs,
        "confidence": round(sum(confs) / len(confs), 3) if confs else None,
    }


def get_ayah_timing(conn, track_id: str, surah: int, ayah: int) -> dict | None:
    row = one(
        conn,
        "SELECT ls.start_ms, ls.end_ms, ls.text FROM lyric_segments ls JOIN lyrics l ON l.track_id = ls.track_id "
        "WHERE ls.track_id = ? AND l.status = 'APPROVED' AND ls.surah = ? AND ls.ayah = ? ORDER BY ls.idx LIMIT 1",
        (track_id, surah, ayah),
    )
    return dict(row) if row else None


# ---------------------------------------------------------------------------
# Validation & persistence (draft)
# ---------------------------------------------------------------------------
def validate_segments(segments: Any, duration_sec: float | None = None, *, allow_empty: bool = True) -> list[dict]:
    if segments is None:
        segments = []
    if not isinstance(segments, list):
        raise LyricsError("صيغة المقاطع غير صالحة / Segments must be a list", "invalid_segments")
    if not segments and not allow_empty:
        raise LyricsError("أضف مقطعاً واحداً على الأقل / At least one lyric segment is required", "segments_required")
    clean: list[dict] = []
    for i, raw in enumerate(segments):
        if not isinstance(raw, dict):
            raise LyricsError("مقطع غير صالح / Invalid segment", "invalid_segment")
        try:
            start = int(round(float(raw.get("start_ms"))))
            end = int(round(float(raw.get("end_ms"))))
        except (TypeError, ValueError) as exc:
            raise LyricsError("توقيت المقطع غير صالح / Invalid segment timing", "invalid_timing") from exc
        if start < 0 or end <= start:
            raise LyricsError("بداية كل مقطع يجب أن تسبق نهايته / Segment start must be before its end", "invalid_timing")
        text = str(raw.get("text") or "")
        text = text.replace("\r", " ").replace("\n", " ").replace("\t", " ")
        text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", text)
        text = re.sub(r" {2,}", " ", text).strip()
        if not text:
            raise LyricsError("نص المقطع مطلوب / Segment text must not be empty", "empty_text")
        if len(text) > 2000:
            raise LyricsError("نص المقطع طويل جداً / Segment text is too long", "text_too_long")
        seg = {
            "start_ms": start,
            "end_ms": end,
            "text": text,
            "surah": None,
            "ayah": None,
            "chapter": None,
            "hadith_number": None,
            "confidence": None,
            "source": clean_str(raw.get("source") or "manual", 40),
        }
        if raw.get("surah") not in (None, ""):
            try:
                seg["surah"] = int(raw["surah"])
                seg["ayah"] = int(raw["ayah"])
            except (TypeError, ValueError) as exc:
                raise LyricsError("مرجع السورة أو الآية غير صالح / Invalid surah/ayah reference", "invalid_reference") from exc
            if not (1 <= seg["surah"] <= 114) or seg["ayah"] < 1:
                raise LyricsError("مرجع السورة أو الآية غير صالح / Invalid surah/ayah reference", "invalid_reference")
        if raw.get("chapter"):
            seg["chapter"] = clean_str(raw["chapter"], 200)
        if raw.get("hadith_number") not in (None, "") and str(raw["hadith_number"]).isdigit():
            seg["hadith_number"] = int(raw["hadith_number"])
        if raw.get("confidence") is not None:
            try:
                seg["confidence"] = max(0.0, min(1.0, float(raw["confidence"])))
            except (TypeError, ValueError):
                seg["confidence"] = None
        clean.append(seg)
    # Deterministic ordering; overlap validation uses that order.
    clean.sort(key=lambda s: (s["start_ms"], s["end_ms"]))
    for i in range(1, len(clean)):
        prev, cur = clean[i - 1], clean[i]
        if cur["start_ms"] < prev["end_ms"]:
            raise LyricsError("الأجزاء الزمنية للمقاطع لا يجوز أن تتداخل / Lyric segments must not overlap", "overlapping_segments")
    if duration_sec and duration_sec > 0:
        limit = int(round(duration_sec * 1000)) + 300
        for s in clean:
            if s["end_ms"] > limit:
                raise LyricsError("أحد المقاطع يتجاوز مدة التسجيل / A segment extends past the end of the recording", "out_of_bounds")
    return clean


def _replace_segments(conn, track_id: str, segments: list[dict]) -> None:
    now = now_iso()
    conn.execute("DELETE FROM lyric_segments WHERE track_id = ?", (track_id,))
    for idx, s in enumerate(segments):
        val = float(s["confidence"]) if s.get("confidence") is not None else None
        conn.execute(
            """INSERT INTO lyric_segments(track_id, idx, start_ms, end_ms, text, surah, ayah, chapter, hadith_number, confidence, source, created_at, updated_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                track_id, idx, int(s["start_ms"]), int(s["end_ms"]), s["text"], s.get("surah"), s.get("ayah"),
                s.get("chapter"), s.get("hadith_number"), val, s.get("source") or "manual", now, now,
            ),
        )


def _upsert_lyrics_row(conn, track_id: str, status: str, source: str, generated: bool = False, actor_id: str | None = None) -> None:
    now = now_iso()
    existing = one(conn, "SELECT * FROM lyrics WHERE track_id = ?", (track_id,))
    if existing:
        if existing["status"] == "APPROVED" and status != "APPROVED":
            raise LyricsError("الكلمات المعتمدة يجب إلغاء نشرها قبل التعديل / Approved lyrics must be unpublished before editing", "lyrics_approved")
        conn.execute(
            "UPDATE lyrics SET status = ?, source = ?, generated_at = COALESCE(?, generated_at), approved_at = ?, approved_by = ?, updated_at = ? WHERE track_id = ?",
            (status, source, now if generated else None, now if status == "APPROVED" else None, actor_id if status == "APPROVED" else None, now, track_id),
        )
    else:
        conn.execute(
            "INSERT INTO lyrics(track_id, status, source, generated_at, approved_at, approved_by, updated_at) VALUES (?,?,?,?,?,?,?)",
            (track_id, status, source, now if generated or status == "APPROVED" else None, now if status == "APPROVED" else None, actor_id if status == "APPROVED" else None, now),
        )


def save_draft_segments(
    conn,
    track_id: str,
    segments: Any,
    *,
    source: str = "manual",
    generated: bool = False,
    allow_empty: bool = True,
    actor: dict | None = None,
) -> dict:
    track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
    if not track:
        raise LyricsError("المقطع غير موجود / Track not found", "track_not_found")
    existing = one(conn, "SELECT * FROM lyrics WHERE track_id = ?", (track_id,))
    if existing and existing["status"] == "APPROVED":
        raise LyricsError("الكلمات المعتمدة مقفلة؛ ألغِ نشرها إلى مسودة أولاً / Approved lyrics are locked; unpublish to draft first", "lyrics_approved")
    clean = validate_segments(segments, float(track.get("duration_sec") or 0), allow_empty=allow_empty)
    _upsert_lyrics_row(conn, track_id, "DRAFT", source, generated=generated)
    _replace_segments(conn, track_id, clean)
    return get_lyrics_admin(conn, track_id) or {}


# ---------------------------------------------------------------------------
# Alignment sources
# ---------------------------------------------------------------------------
def _quran_units(conn, track: dict) -> list[dict]:
    refs = pj(track.get("quran_refs_json"), [])
    if not refs and track.get("subtitle_ref"):
        surahs = rows(conn, "SELECT * FROM quran_surahs")
        refs = parse_quran_subtitle(track["subtitle_ref"], surahs)
    units: list[dict] = []
    for ref in refs or []:
        surah = int(ref.get("surah"))
        for ayah in ref.get("ayahs", []):
            row = one(conn, "SELECT surah, ayah, text_uthmani FROM quran_ayahs WHERE surah = ? AND ayah = ?", (surah, int(ayah)))
            if row:
                units.append({
                    "text": row["text_uthmani"],  # standard Uthmani text is never replaced by raw transcript
                    "surah": int(row["surah"]),
                    "ayah": int(row["ayah"]),
                })
    return units


def _hadith_units(conn, track: dict) -> list[dict]:
    book = (track.get("hadith_book") or track.get("riwaya_or_conductor") or "").strip()
    refs = parse_hadith_subtitle(track.get("subtitle_ref") or "")
    if not book or not refs:
        return []
    entries = rows(
        conn,
        "SELECT he.* FROM hadith_entries he JOIN hadith_corpora hc ON hc.id = he.corpus_id "
        "WHERE hc.enabled = 1 AND lower(he.book_ar) = lower(?) ORDER BY he.corpus_id, he.position, he.number",
        (book,),
    )
    if not entries:
        return []
    units: list[dict] = []
    for ref in refs:
        chapter = ref["chapter"]
        nums = ref.get("numbers") or []
        matches = [e for e in entries if e["chapter_ar"].strip() == chapter.strip()]
        if nums:
            by_num = {(int(e["number"])): e for e in matches}
            for n in nums:
                e = by_num.get(int(n))
                if e:
                    units.append({"text": e["text_ar"], "chapter": e["chapter_ar"], "hadith_number": int(e["number"])})
        else:
            for e in matches:
                units.append({"text": e["text_ar"], "chapter": e["chapter_ar"], "hadith_number": int(e["number"])})
    return units


def _raw_segments(transcript: dict, duration_ms: int) -> list[dict]:
    segs: list[dict] = []
    limit = max(1, int(duration_ms or 0))
    for s in transcript.get("segments") or []:
        text = str(s.get("text") or "").strip()
        if not text:
            continue
        start = max(0, int(s.get("start_ms") or 0))
        end = max(start + 150, int(s.get("end_ms") or start + 800))
        if limit > 1:
            if start >= limit:
                continue
            end = min(end, limit)
        if segs and start < segs[-1]["end_ms"]:
            start = segs[-1]["end_ms"]
            if end <= start:
                continue
        segs.append({
            "start_ms": start,
            "end_ms": max(start + 1, end),
            "text": text,
            "confidence": s.get("confidence"),
            "source": "raw_transcription",
        })
    if segs:
        return segs
    # Fallback: group raw transcript words into short lines.
    words = sorted(transcript.get("words") or [], key=lambda w: int(w.get("start_ms") or 0))
    current: list[dict] = []
    def flush():
        nonlocal current
        if not current:
            return
        start = max(0, int(current[0].get("start_ms") or 0))
        end = max(start + 150, int(current[-1].get("end_ms") or start + 500))
        if limit > 1:
            end = min(end, limit)
        text = " ".join(str(w.get("word") or "").strip() for w in current if str(w.get("word") or "").strip())
        confs = [float(w.get("conf") or 0.0) for w in current if w.get("conf") is not None]
        if text:
            segs.append({
                "start_ms": start,
                "end_ms": max(start + 1, end),
                "text": text,
                "confidence": round(sum(confs) / len(confs), 3) if confs else None,
                "source": "raw_transcription",
            })
        current = []
    for w in words:
        if not str(w.get("word") or "").strip():
            continue
        if current:
            gap = int(w.get("start_ms") or 0) - int(current[-1].get("end_ms") or 0)
            if gap > 700 or len(current) >= 9:
                flush()
        current.append(w)
    flush()
    return segs


def _all_quran_rows(conn) -> list[dict]:
    return rows(
        conn,
        "SELECT q.surah, q.ayah, q.text_simple, q.text_uthmani, s.name_ar, s.name_en, s.ayah_count "
        "FROM quran_ayahs q JOIN quran_surahs s ON s.number = q.surah ORDER BY q.surah, q.ayah",
    )


def _aligned_to_segments(units: list[dict], aligned: dict, source: str) -> list[dict]:
    out: list[dict] = []
    for seg in aligned.get("segments") or []:
        if not seg.get("has_match"):
            continue
        cov = float(seg.get("coverage") or 0.0)
        if cov < 0.12:
            continue
        item = {
            "start_ms": int(seg["start_ms"]),
            "end_ms": int(seg["end_ms"]),
            "text": seg.get("text") or "",
            "confidence": seg.get("confidence"),
            "source": source,
        }
        for key in ("surah", "ayah", "chapter", "hadith_number"):
            if seg.get(key) is not None:
                item[key] = seg[key]
        if item["text"].strip():
            out.append(item)
    return out


def generate_draft_for_track(conn, track_id: str) -> dict:
    """Background generator. Always produces a draft for unpublished lyrics;
    approved lyrics block automatic regeneration. Uses local Whisper
    transcription, then aligns exact canonical Quran/hadith/adhan text to the
    recognized word timestamps before falling back to breath-interval timing."""
    track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
    if not track:
        raise LyricsError("المقطع غير موجود / Track not found", "track_not_found")
    existing = one(conn, "SELECT * FROM lyrics WHERE track_id = ?", (track_id,))
    if existing and existing["status"] == "APPROVED":
        return {"skipped": True, "reason": "lyrics_approved"}
    master = _master_path(track)
    if not track.get("master_path") or not __import__("os").path.exists(master):
        raise LyricsError("الملف الرئيسي غير متاح لتوليد الكلمات / Master audio is unavailable", "master_missing")
    duration_ms = int(round(float(track.get("duration_sec") or 0) * 1000))
    root = genre_root_id(conn, track.get("genre_id"))
    mode = "quran" if root == ROOT_RECITATIONS else "general"
    transcript = transcribe_audio(master, mode=mode)
    words = transcript.get("words") or []
    intervals = voiced_intervals(master, float(track.get("duration_sec") or 0) or None)
    source = "raw_transcription"
    segments: list[dict] = []

    if root == ROOT_RECITATIONS:
        declared_units = _quran_units(conn, track)
        quran_match_used = False
        if words:
            idx = get_quran_index(_all_quran_rows(conn))
            t_tokens, _owners = quran_word_tokens(words)
            matches = idx.match_tokens(t_tokens, top_k=1) if t_tokens else []
            if matches:
                best = matches[0]
                global_units = []
                for row in idx.ayah_rows_for(best["surah"], best["ayahs"]):
                    global_units.append({
                        "text": row["text"],
                        "surah": int(row["surah"]),
                        "ayah": int(row["ayah"]),
                    })
                aligned = align_units_to_words(global_units, words, duration_ms) if global_units else None
                if aligned:
                    segs = _aligned_to_segments(global_units, aligned, "quran_transcript_alignment")
                    if segs and float(aligned.get("overall_coverage") or 0) >= 0.18:
                        # Make timestamps continuous and keep all matched ayahs.
                        segments = segs
                        source = "quran_transcript_alignment"
                        quran_match_used = True
        if not quran_match_used and declared_units:
            if words:
                aligned = align_units_to_words(declared_units, words, duration_ms, min_coverage=0.10)
                if aligned:
                    segs = _aligned_to_segments(declared_units, aligned, "quran_transcript_alignment")
                    if segs and float(aligned.get("overall_coverage") or 0) >= 0.15:
                        segments = segs
                        source = "quran_transcript_alignment"
                        quran_match_used = True
            if not quran_match_used:
                aligned = align_units_with_breaths(declared_units, duration_ms, intervals, transcript.get("text") or "", transcript.get("segments") or [])
                segments = [
                    {"start_ms": a["start_ms"], "end_ms": a["end_ms"], "text": u["text"], "surah": u["surah"], "ayah": u["ayah"], "confidence": a["confidence"], "source": "quran_breath_alignment"}
                    for u, a in zip(declared_units, aligned)
                ]
                source = "quran_breath_alignment"
    elif root == ROOT_HADITH:
        units = _hadith_units(conn, track)
        if units:
            aligned = align_units_to_words(units, words, duration_ms) if words else None
            segs = _aligned_to_segments(units, aligned, "hadith_transcript_alignment") if aligned and float(aligned.get("overall_coverage") or 0) >= 0.22 else []
            if segs:
                segments = segs
                source = "hadith_transcript_alignment"
            else:
                aligned_b = align_units_with_breaths(units, duration_ms, intervals, transcript.get("text") or "", transcript.get("segments") or [])
                segments = [
                    {"start_ms": a["start_ms"], "end_ms": a["end_ms"], "text": u["text"], "chapter": u["chapter"], "hadith_number": u["hadith_number"], "confidence": a["confidence"], "source": "hadith_corpus_alignment"}
                    for u, a in zip(units, aligned_b)
                ]
                source = "hadith_corpus_alignment"
    elif root == ROOT_ADHAN:
        phrases = build_adhan_phrases(track.get("title") or "")
        units = [{"text": p} for p in phrases]
        aligned = align_units_to_words(units, words, duration_ms) if words else None
        segs = _aligned_to_segments(units, aligned, "adhan_transcript_alignment") if aligned and float(aligned.get("overall_coverage") or 0) >= 0.22 else []
        if segs:
            segments = segs
            source = "adhan_transcript_alignment"
        else:
            aligned_b = align_units_with_breaths(units, duration_ms, intervals, transcript.get("text") or "", transcript.get("segments") or [])
            segments = [
                {"start_ms": a["start_ms"], "end_ms": a["end_ms"], "text": u["text"], "confidence": a["confidence"], "source": "adhan_phrases"}
                for u, a in zip(units, aligned_b)
            ]
            source = "adhan_phrases"

    if not segments and source == "raw_transcription":
        segments = _raw_segments(transcript, duration_ms or int(max(1000, (intervals[-1][1] if intervals else 1000))))
        source = "raw_transcription"

    clean = validate_segments(segments, float(track.get("duration_sec") or 0), allow_empty=True)
    _upsert_lyrics_row(conn, track_id, "DRAFT", source, generated=True)
    _replace_segments(conn, track_id, clean)
    return {
        "skipped": False,
        "segment_count": len(clean),
        "source": source,
        "transcript_available": bool(transcript.get("available")),
        "engine": transcript.get("engine") or "",
    }


# ---------------------------------------------------------------------------
# Staff workflow
# ---------------------------------------------------------------------------
def approve_lyrics(conn, track_id: str, actor: dict, segments: Any | None = None) -> dict:
    track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
    if not track:
        raise LyricsError("المقطع غير موجود / Track not found", "track_not_found")
    if track["status"] not in ("READY", "DRAFT"):
        raise LyricsError("لا يمكن اعتماد كلمات لمقطع غير منشور أو قيد المعالجة / Lyrics can only be approved for published or draft tracks", "invalid_status")
    if not track.get("master_path"):
        raise LyricsError("الملف الرئيسي غير متاح / Master audio is unavailable", "master_missing")
    existing = one(conn, "SELECT * FROM lyrics WHERE track_id = ?", (track_id,))
    if existing and existing["status"] == "APPROVED":
        raise LyricsError("الكلمات معتمدة بالفعل / Lyrics are already approved", "lyrics_approved")
    if segments is not None:
        clean = validate_segments(segments, float(track.get("duration_sec") or 0), allow_empty=False)
        _upsert_lyrics_row(conn, track_id, "DRAFT", "manual")
        _replace_segments(conn, track_id, clean)
    else:
        current = _segments_for(conn, track_id)
        clean = validate_segments(current, float(track.get("duration_sec") or 0), allow_empty=False)
        if existing is None:
            _upsert_lyrics_row(conn, track_id, "DRAFT", "manual")
        _replace_segments(conn, track_id, clean)

    old_fields = build_signed_fields(conn, track_id)  # before approval: no embedded lyrics
    now = now_iso()
    source = existing["source"] if existing and existing.get("source") else "manual"
    conn.execute(
        "UPDATE lyrics SET status = 'APPROVED', approved_at = ?, approved_by = ?, updated_at = ? WHERE track_id = ?",
        (now, actor.get("id"), now, track_id),
    )
    result = finalize_signed_change(
        conn, track_id, old_fields, actor,
        change_kind="lyrics_approval",
        summary=f"Approved synchronized lyrics ({len(clean)} segments) — embedded and re-signed",
    )
    return {"approved": True, "segment_count": len(clean), **result}


def unpublish_lyrics(conn, track_id: str, actor: dict) -> dict:
    row = one(conn, "SELECT * FROM lyrics WHERE track_id = ?", (track_id,))
    if not row or row["status"] != "APPROVED":
        raise LyricsError("لا توجد كلمات معتمدة لإلغاء نشرها / No approved lyrics to unpublish", "not_approved")
    old_fields = build_signed_fields(conn, track_id)
    conn.execute("UPDATE lyrics SET status = 'DRAFT', approved_at = NULL, approved_by = NULL, updated_at = ? WHERE track_id = ?", (now_iso(), track_id))
    result = finalize_signed_change(
        conn, track_id, old_fields, actor,
        change_kind="lyrics_unpublish",
        summary="Unpublished synchronized lyrics to draft — removed from master and re-signed",
    )
    return {"unpublished": True, **result}


def delete_lyrics(conn, track_id: str, actor: dict) -> dict:
    row = one(conn, "SELECT * FROM lyrics WHERE track_id = ?", (track_id,))
    if not row:
        raise LyricsError("لا توجد كلمات لهذا المقطع / No lyrics exist for this track", "not_found")
    if row["status"] == "APPROVED":
        old_fields = build_signed_fields(conn, track_id)
        conn.execute("DELETE FROM lyrics WHERE track_id = ?", (track_id,))
        result = finalize_signed_change(
            conn, track_id, old_fields, actor,
            change_kind="lyrics_delete",
            summary="Deleted approved synchronized lyrics — removed from master and re-signed",
        )
        return {"deleted": True, **result}
    conn.execute("DELETE FROM lyrics WHERE track_id = ?", (track_id,))
    return {"deleted": True, "changed": False, "version": None, "bumped": False}
