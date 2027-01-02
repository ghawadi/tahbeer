"""Staff console API (Reviewer + Admin): separate staff sign-in, review queues,
track management, lyrics workflow, corrections, direct-add, batch-add."""
from __future__ import annotations

import copy
import json
import logging
import os
import re
import shutil
import tempfile
from datetime import timedelta
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Body, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel

from ..analytics import record_event
from ..config import settings
from ..db import audit, connect, db, get_setting, j, new_id, now_iso, one, pj, rows, scalar
from ..jobs import enqueue_job, enqueue_job_best_effort
from ..lyrics_engine import (
    LyricsError,
    approve_lyrics,
    delete_lyrics,
    get_lyrics_admin,
    save_draft_segments,
    unpublish_lyrics,
)
from ..media import (
    fetch_remote_artwork,
    probe_audio,
    snapshot_original_tags,
    validate_artwork_bytes,
)
from ..notifications import create_notification, queue_contact_message
from ..pipeline import default_artwork_png, retag_all_tracks
from ..search import index_track, rebuild_search_index, remove_from_index
from ..security import (
    STAFF_COOKIE,
    clear_session_cookie,
    create_session,
    current_staff_session_hash,
    get_optional_staff,
    hash_token,
    public_user_dict,
    require_admin,
    require_staff,
    set_session_cookie,
    verify_password,
)
from ..serializers import serialize_track
from ..table_filters import date_bounds_sql, number_sql, text_match_sql, wants_ids
from ..tagging import read_tags_and_provenance
from ..track_service import (
    APPROVED_MAQAMAT,
    TrackValidationError,
    _master_abs,
    apply_metadata_update,
    build_signed_fields,
    create_track_row,
    finalize_signed_change,
    genre_root_id,
    invalidate_download_copies,
    persist_artwork_only,
    persist_resolved_fields,
    refresh_genre_paths,
    resolve_track_payload,
    retag_track,
    store_track_artwork,
    write_download_copy,
)
from ..utils import (
    clean_multiline,
    clean_str,
    format_hadith_subtitle,
    format_quran_subtitle,
    is_valid_email,
    iso,
    normalize_recording_date,
    now_utc,
    parse_hadith_subtitle,
    parse_quran_subtitle,
    place_display,
)
from .media import _abs, _range_response

log = logging.getLogger("tahbeer.staff")
router = APIRouter(prefix="/api/staff", tags=["staff"])


# ---------------------------------------------------------------------------
# Separate staff authentication
# ---------------------------------------------------------------------------
class StaffLoginIn(BaseModel):
    email: str
    password: str


class StaffMeIn(BaseModel):
    locale: str | None = None
    theme: str | None = None


@router.post("/auth/login")
def staff_login(payload: StaffLoginIn, request: Request, response: Response):
    email = (payload.email or "").strip().lower()
    with db() as conn:
        user = one(conn, "SELECT * FROM users WHERE email = ?", (email,))
    if not user or not user.get("password_hash") or not verify_password(payload.password or "", user["password_hash"]):
        raise HTTPException(401, {"code": "invalid_credentials", "message": "Incorrect email or password."})
    if user["role"] not in ("REVIEWER", "ADMIN"):
        raise HTTPException(403, {"code": "not_staff", "message": "This account does not have staff access."})
    with db(write=True) as conn:
        token, expires = create_session(conn, user["id"], "staff", request)
        audit("staff.login", user, "user", user["id"], "Staff console sign-in", conn=conn)
    set_session_cookie(response, token, "staff", expires)
    return {"user": public_user_dict(user)}


@router.post("/auth/logout")
def staff_logout(request: Request, response: Response):
    token = request.cookies.get(STAFF_COOKIE)
    if token:
        with db(write=True) as conn:
            conn.execute("UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND kind = 'staff' AND revoked_at IS NULL", (now_iso(), hash_token(token)))
    clear_session_cookie(response, "staff")
    return {"ok": True}


@router.get("/auth/me")
def staff_me(request: Request, response: Response):
    user = get_optional_staff(request, response)
    return {"user": public_user_dict(user) if user else None}


@router.patch("/me")
def patch_staff_me(payload: StaffMeIn, request: Request, response: Response):
    user = require_staff(request, response)
    updates: dict[str, Any] = {}
    if payload.locale is not None:
        if payload.locale not in ("ar", "en"):
            raise HTTPException(400, {"code": "invalid_locale", "message": "Unsupported locale."})
        updates["locale"] = payload.locale
    if payload.theme is not None:
        if payload.theme not in ("light", "dark", "system"):
            raise HTTPException(400, {"code": "invalid_theme", "message": "Unsupported theme."})
        updates["theme"] = payload.theme
    if updates:
        sets = ", ".join(f"{k} = ?" for k in updates)
        with db(write=True) as conn:
            conn.execute(f"UPDATE users SET {sets}, updated_at = ? WHERE id = ?", list(updates.values()) + [now_iso(), user["id"]])
    with db() as conn:
        fresh = one(conn, "SELECT * FROM users WHERE id = ?", (user["id"],))
    return {"user": public_user_dict(fresh)}


# ---------------------------------------------------------------------------
# Shared helpers
# ---------------------------------------------------------------------------
def _current_payload(conn, track: dict) -> dict:
    """Build a full metadata payload from the current system of record."""
    tags = [r["tag"] for r in rows(conn, "SELECT tag FROM track_tags WHERE track_id = ? ORDER BY tag", (track["id"],))]
    root = genre_root_id(conn, track["genre_id"])
    payload = {
        "title": track["title"],
        "genre_id": track["genre_id"],
        "performer_ids": [r["performer_id"] for r in rows(conn, "SELECT performer_id FROM track_performers WHERE track_id = ? ORDER BY position", (track["id"],))],
        "place_id": track.get("place_id"),
        "location_category_id": track.get("location_category_id"),
        "maqamat": pj(track.get("maqamat_json"), []),
        "lyricists": pj(track.get("lyricists_json"), []),
        "recording_year": track.get("recording_year"),
        "recording_month": track.get("recording_month"),
        "recording_day": track.get("recording_day"),
        "recording_precision": track.get("recording_precision") or None,
        "custom_tags": tags,
    }
    if root == "recitations":
        payload["quran_refs"] = pj(track.get("quran_refs_json"), [])
        payload["riwaya_id"] = track.get("riwaya_id")
    elif root == "hadith":
        payload["hadith_book"] = track.get("hadith_book")
        from ..utils import parse_hadith_subtitle
        payload["hadith_refs"] = parse_hadith_subtitle(track.get("subtitle_ref") or "")
    return payload


DATE_KEYS = {"recording_date", "recording_year", "recording_month", "recording_day", "recording_precision"}
EDIT_KEYS = {"title", "genre_id", "performer_ids", "performer_names", "place_id", "place_name", "location_category_id", "location_category", "maqamat", "lyricists", "quran_refs", "riwaya_id", "hadith_book", "hadith_refs", "custom_tags"} | DATE_KEYS


def _merge_payload(current: dict, proposed: dict) -> dict:
    merged = copy.deepcopy(current)
    if any(k in proposed for k in DATE_KEYS):
        for k in DATE_KEYS:
            merged.pop(k, None)
    for k, v in proposed.items():
        if k in EDIT_KEYS:
            merged[k] = v
    return merged


BULK_EXTRA_KEYS = {"add_performer_names", "remove_performer_names", "add_maqamat", "remove_maqamat", "add_tags", "remove_tags", "artwork_remote_url", "remove_artwork"}


def _apply_bulk_fields(conn, tid: str, cur_payload: dict, fields: dict) -> dict:
    """Merge a bulk metadata edit request into a track's full metadata payload."""
    merged = copy.deepcopy(cur_payload)
    for key in ("title", "genre_id", "place_id", "place_name", "location_category_id", "location_category",
                "lyricists", "quran_refs", "riwaya_id", "hadith_book", "hadith_refs"):
        if key in fields:
            merged[key] = fields.get(key)
    if "performer_names" in fields or "add_performer_names" in fields or "remove_performer_names" in fields:
        names = (
            [clean_str(x, 160) for x in (fields.get("performer_names") or []) if clean_str(x, 160)]
            if "performer_names" in fields
            else [
                r["name_ar"] for r in rows(
                    conn,
                    "SELECT p.name_ar FROM track_performers tp JOIN performers p ON p.id = tp.performer_id WHERE tp.track_id = ? ORDER BY tp.position, p.name_ar",
                    (tid,),
                )
            ]
        )
        if "performer_names" not in fields:
            lowered = {n.casefold() for n in names}
            for raw_name in fields.get("add_performer_names") or []:
                nm = re.sub(r"\s+", " ", clean_str(raw_name, 160)).strip()
                if nm and nm.casefold() not in lowered:
                    names.append(nm)
                    lowered.add(nm.casefold())
        rem = {re.sub(r"\s+", " ", clean_str(n, 160)).strip().casefold() for n in (fields.get("remove_performer_names") or [])}
        names = [n for n in names if n.casefold() not in rem]
        merged.pop("performer_ids", None)
        merged["performer_names"] = names
    if "maqamat" in fields or "add_maqamat" in fields or "remove_maqamat" in fields:
        if "maqamat" in fields:
            maq = list(fields.get("maqamat") or [])
        else:
            maq = list(merged.get("maqamat") or [])
            for m in fields.get("add_maqamat") or []:
                if m not in maq:
                    maq.append(m)
        for m in fields.get("remove_maqamat") or []:
            if m in maq:
                maq.remove(m)
        merged["maqamat"] = maq
    if "custom_tags" in fields or "add_tags" in fields or "remove_tags" in fields:
        tags = [clean_str(t, 60) for t in (fields.get("custom_tags") if "custom_tags" in fields else (merged.get("custom_tags") or [])) if clean_str(t, 60)]
        lowered = {t.casefold() for t in tags}
        for raw_tag in fields.get("add_tags") or []:
            s = clean_str(raw_tag, 60)
            if s and s.casefold() not in lowered:
                tags.append(s)
                lowered.add(s.casefold())
        rem = {clean_str(t, 60).casefold() for t in (fields.get("remove_tags") or [])}
        tags = [t for t in tags if t.casefold() not in rem]
        merged["custom_tags"] = tags[:20]
    if any(k in fields for k in DATE_KEYS):
        for k in DATE_KEYS:
            merged.pop(k, None)
        for k in DATE_KEYS:
            if k in fields:
                merged[k] = fields[k]
    return merged


def _meta_snapshot(track: dict, resolved: dict | None = None) -> dict:
    if resolved is not None:
        return {
            "title": resolved["title"], "genre_id": resolved["genre_id"], "performer_ids": resolved["performer_ids"], "place_id": resolved["place_id"],
            "location_category_id": resolved.get("location_category_id"), "maqamat": resolved["maqamat"], "lyricists": resolved["lyricists"], "subtitle_ref": resolved["subtitle_ref"], "riwaya_or_conductor": resolved["riwaya_or_conductor"],
            "riwaya_id": resolved["riwaya_id"], "hadith_book": resolved["hadith_book"], "recording_date": resolved["recording_date"], "recording_precision": resolved["recording_precision"],
            "custom_tags": resolved.get("custom_tags"),
        }
    return {
        "title": track["title"], "genre_id": track["genre_id"], "place_id": track.get("place_id"), "place_display": track.get("place_display"),
        "location_category_id": track.get("location_category_id"),
        "maqamat": pj(track.get("maqamat_json"), []), "lyricists": pj(track.get("lyricists_json"), []), "subtitle_ref": track.get("subtitle_ref"),
        "riwaya_or_conductor": track.get("riwaya_or_conductor"), "riwaya_id": track.get("riwaya_id"), "hadith_book": track.get("hadith_book"),
        "recording_date": track.get("recording_date"), "recording_precision": track.get("recording_precision"), "version": track.get("version"),
    }


def _collect_artifact_paths(conn, track: dict) -> list[Path]:
    paths: list[Path] = []
    tid = track["id"]
    masters_dir = settings.storage_dir / "masters" / tid
    if masters_dir.exists():
        paths.append(masters_dir)
    elif track.get("master_path"):
        mp = _abs(track["master_path"])
        if mp and mp.exists():
            paths.append(mp)
    hls = _abs(track.get("hls_dir"))
    if hls and hls.exists():
        paths.append(hls)
    wf = _abs(track.get("waveform_path"))
    if wf and wf.exists():
        paths.append(wf)
    art = _abs(track.get("artwork_path"))
    if art and art.exists():
        paths.append(art)
    for cp in rows(conn, "SELECT path FROM download_copies WHERE track_id = ? AND path IS NOT NULL", (tid,)):
        p = _abs(cp["path"])
        if p and p.exists():
            paths.append(p)
    for up in rows(conn, "SELECT id, file_path, artwork_path FROM upload_requests WHERE track_id = ? OR id = ?", (tid, track.get("upload_id"))):
        for key in ("file_path", "artwork_path"):
            p = _abs(up.get(key))
            if p and p.exists():
                paths.append(p)
    for c in rows(conn, "SELECT id FROM corrections WHERE track_id = ?", (tid,)):
        ev = settings.storage_dir / "evidence" / c["id"]
        if ev.exists():
            paths.append(ev)
    return paths


def _cleanup_paths(paths: list[Path]) -> None:
    for p in paths:
        try:
            if p.is_dir():
                shutil.rmtree(p, ignore_errors=True)
            else:
                p.unlink(missing_ok=True)
        except OSError as exc:
            log.warning("cleanup failed for %s: %s", p, exc)


def purge_track_records(conn, track: dict) -> list[Path]:
    """Delete a track and every platform reference; return files to remove."""
    tid = track["id"]
    paths = _collect_artifact_paths(conn, track)
    remove_from_index(conn, tid)
    conn.execute("DELETE FROM download_copies WHERE track_id = ?", (tid,))
    conn.execute("DELETE FROM recommendations WHERE track_id = ?", (tid,))
    for up in rows(conn, "SELECT id FROM upload_requests WHERE track_id = ?", (tid,)):
        conn.execute("UPDATE upload_requests SET file_path = NULL, artwork_path = NULL, updated_at = ? WHERE id = ?", (now_iso(), up["id"]))
    conn.execute("DELETE FROM tracks WHERE id = ?", (tid,))
    return paths


def _upload_detail(conn, up: dict, *, include_analysis: bool = True) -> dict:
    base = {
        "id": up["id"], "user_id": up["user_id"], "title": up["title"], "genre_id": up.get("genre_id"),
        "performer_ids": pj(up.get("performer_ids_json"), []), "place_id": up.get("place_id"),
        "recording_year": up.get("recording_year"), "recording_month": up.get("recording_month"), "recording_day": up.get("recording_day"),
        "recording_precision": up.get("recording_precision") or "", "lyricists": pj(up.get("lyricists_json"), []), "hadith_book": up.get("hadith_book"),
        "status": up["status"], "analysis_status": up.get("analysis_status") or "QUEUED", "rejection_reason": up.get("rejection_reason"),
        "track_id": up.get("track_id"), "submitted_notes": up.get("submitted_notes"), "reviewed_by": up.get("reviewed_by"), "reviewed_at": up.get("reviewed_at"),
        "original_filename": up.get("original_filename"), "file_size": up.get("file_size"), "real_format": up.get("real_format"),
        "contact_email": up.get("contact_email"),
        "created_at": up["created_at"], "updated_at": up["updated_at"],
        "has_audio": bool(up.get("file_path") and _abs(up["file_path"]) and _abs(up["file_path"]).exists()),
        "has_artwork": bool(up.get("artwork_path") and _abs(up["artwork_path"]) and _abs(up["artwork_path"]).exists()),
        "audio_url": f"/api/staff/uploads/{up['id']}/audio" if up.get("file_path") else None,
        "waveform_url": f"/api/staff/uploads/{up['id']}/waveform" if up.get("file_path") else None,
        "artwork_url": f"/api/staff/uploads/{up['id']}/artwork" if up.get("artwork_path") else None,
    }
    uploader = one(conn, "SELECT id, email, name FROM users WHERE id = ?", (up["user_id"],)) if up.get("user_id") else None
    base["uploader"] = uploader
    base["is_guest"] = not bool(up.get("user_id"))
    if up.get("track_id"):
        tr = one(conn, "SELECT id, slug, title, status, version, failure_reason FROM tracks WHERE id = ?", (up["track_id"],))
        base["track"] = tr
    if include_analysis:
        analysis = pj(up.get("analysis_json"), None) or {}
        analysis_clean = {k: v for k, v in analysis.items() if k not in ("waveform", "analysis")}
        base["analysis"] = analysis_clean
        base["suggestions"] = pj(up.get("suggestions_json"), None) or (analysis.get("suggestions") if isinstance(analysis, dict) else None)
        if not base["suggestions"] and analysis:
            base["suggestions"] = {"quran": analysis.get("quran_suggestions") or [], "maqam": analysis.get("maqam_suggestions") or [], "tags": analysis.get("tag_suggestions") or {}}
    return base


# ---------------------------------------------------------------------------
# Dashboard, jobs
# ---------------------------------------------------------------------------
@router.get("/dashboard")
def dashboard(request: Request, response: Response, staff: dict = Depends(require_staff)):
    conn = connect()
    try:
        def count(sql, params=()):
            return int(scalar(conn, sql, params, default=0) or 0)
        track_counts = {r["status"]: int(r["c"]) for r in rows(conn, "SELECT status, COUNT(*) AS c FROM tracks GROUP BY status")}
        feedback_counts = {r["status"]: int(r["c"]) for r in rows(conn, "SELECT status, COUNT(*) AS c FROM feedback GROUP BY status")}
        jobs = {r["status"]: int(r["c"]) for r in rows(conn, "SELECT status, COUNT(*) AS c FROM jobs WHERE created_at >= ? GROUP BY status", (iso(now_utc() - timedelta(days=1)),))}
        data = {
            "pending_uploads": count("SELECT COUNT(*) FROM upload_requests WHERE status = 'PENDING'"),
            "pending_corrections": count("SELECT COUNT(*) FROM corrections WHERE status = 'PENDING'"),
            "lyrics_drafts": count("SELECT COUNT(*) FROM lyrics WHERE status = 'DRAFT'"),
            "feedback_new": count("SELECT COUNT(*) FROM feedback WHERE status IN ('NEW','IN_REVIEW')"),
            "errors_open": count("SELECT COUNT(*) FROM error_groups WHERE resolved_at IS NULL"),
            "tracks": {"total": sum(track_counts.values()), "READY": track_counts.get("READY", 0), "DRAFT": track_counts.get("DRAFT", 0), "PROCESSING": track_counts.get("PROCESSING", 0), "FAILED": track_counts.get("FAILED", 0)},
            "users": count("SELECT COUNT(*) FROM users"),
            "jobs": jobs,
            "feedback": feedback_counts,
            "outbox": {"queued": count("SELECT COUNT(*) FROM notification_outbox WHERE status = 'QUEUED'"), "failed": count("SELECT COUNT(*) FROM notification_outbox WHERE status = 'FAILED'")},
            "pending_uploads_preview": [],
            "pending_corrections_preview": [],
            "recent_audit": rows(conn, "SELECT id, actor_label, actor_role, action, entity_type, entity_id, summary, created_at FROM audit_log ORDER BY id DESC LIMIT 10"),
        }
        for up in rows(conn, "SELECT u.*, us.email AS uploader_email, us.name AS uploader_name FROM upload_requests u LEFT JOIN users us ON us.id = u.user_id WHERE u.status = 'PENDING' ORDER BY u.created_at LIMIT 5"):
            uploader = {"email": up["uploader_email"], "name": up["uploader_name"]} if up.get("uploader_email") or up.get("uploader_name") else None
            data["pending_uploads_preview"].append({"id": up["id"], "title": up["title"], "uploader": uploader, "contact_email": up.get("contact_email"), "is_guest": not bool(up.get("user_id")), "created_at": up["created_at"], "analysis_status": up["analysis_status"]})
        for c in rows(conn, "SELECT c.*, t.title AS track_title FROM corrections c JOIN tracks t ON t.id = c.track_id WHERE c.status = 'PENDING' ORDER BY c.created_at LIMIT 5"):
            data["pending_corrections_preview"].append({"id": c["id"], "track_id": c["track_id"], "track_title": c["track_title"], "created_at": c["created_at"], "contact_email": c.get("contact_email")})
        return data
    finally:
        conn.close()


@router.get("/jobs")
def list_jobs(request: Request, response: Response, staff: dict = Depends(require_staff)):
    jtype = (request.query_params.get("type") or "").strip()
    limit = max(1, min(50, int(request.query_params.get("limit") or 20)))
    conn = connect()
    try:
        if jtype:
            items = rows(conn, "SELECT id, type, status, attempts, max_attempts, error, created_at, updated_at FROM jobs WHERE type = ? ORDER BY id DESC LIMIT ?", (jtype, limit))
        else:
            items = rows(conn, "SELECT id, type, status, attempts, max_attempts, error, created_at, updated_at FROM jobs ORDER BY id DESC LIMIT ?", (limit,))
        return {"items": items}
    finally:
        conn.close()


@router.get("/jobs/{job_id}")
def get_job(job_id: int, request: Request, response: Response, staff: dict = Depends(require_staff)):
    conn = connect()
    try:
        job = one(conn, "SELECT id, type, status, attempts, max_attempts, error, created_at, updated_at FROM jobs WHERE id = ?", (job_id,))
        if not job:
            raise HTTPException(404, {"code": "job_not_found", "message": "Job not found."})
        return {"job": job}
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Upload review queue
# ---------------------------------------------------------------------------
STAFF_UPLOAD_SORTS = {
    "created_at": "u.created_at",
    "title": "u.title COLLATE NOCASE",
    "uploader": "COALESCE(us.name, us.email, u.contact_email, '') COLLATE NOCASE",
    "status": "u.status",
    "analysis_status": "u.analysis_status",
    "file_size": "u.file_size",
}


@router.get("/uploads")
def staff_list_uploads(request: Request, response: Response, staff: dict = Depends(require_staff)):
    qp = request.query_params
    status_filter = (qp.get("status") or "PENDING").upper()
    if status_filter not in ("PENDING", "APPROVED", "REJECTED", "CANCELLED", "ALL"):
        status_filter = "PENDING"
    q = (qp.get("q") or "").strip()[:100]
    sort = qp.get("sort") or "created_at"
    if sort not in STAFF_UPLOAD_SORTS:
        sort = "created_at"
    default_order = "asc" if (sort == "created_at" and status_filter == "PENDING") else ("asc" if sort in ("title", "uploader", "status") else "desc")
    order = (qp.get("order") or default_order).lower()
    if order not in ("asc", "desc"):
        order = default_order
    try:
        page = max(1, int(qp.get("page") or 1))
        per_page = max(1, min(100, int(qp.get("per_page") or 20)))
    except ValueError:
        page, per_page = 1, 20
    conn = connect()
    try:
        where = "1=1"
        params: list = []
        if status_filter != "ALL":
            where += " AND u.status = ?"
            params.append(status_filter)
        if q:
            where += " AND (u.title LIKE ? OR u.id LIKE ? OR COALESCE(us.email,'') LIKE ? OR COALESCE(us.name,'') LIKE ? OR COALESCE(u.contact_email,'') LIKE ?)"
            pat = f"%{q}%"
            params += [pat, pat, pat, pat, pat]
        # Per-column filters (see table_filters.py for the accepted syntax).
        pred, extra = text_match_sql(["u.title", "u.id"], qp.get("title"))
        if pred:
            where += f" AND {pred}"
            params += extra
        pred, extra = text_match_sql(["us.name", "us.email", "u.contact_email"], qp.get("uploader"))
        if pred:
            where += f" AND {pred}"
            params += extra
        pred, extra = text_match_sql(["u.original_filename", "u.real_format"], qp.get("file"))
        if pred:
            where += f" AND {pred}"
            params += extra
        format_filter = (qp.get("format") or "").strip().lower()[:16]
        if format_filter:
            where += " AND lower(COALESCE(u.real_format, '')) = ?"
            params.append(format_filter)
        sql, extra = number_sql("u.file_size", qp.get("file_size"))
        where += sql
        params += extra
        analysis_filter = (qp.get("analysis") or "").upper()
        if analysis_filter in ("QUEUED", "READY", "FAILED"):
            where += " AND u.analysis_status = ?"
            params.append(analysis_filter)
        sql, extra = date_bounds_sql("u.created_at", qp.get("submitted_from"), qp.get("submitted_to"))
        where += sql
        params += extra
        base = "FROM upload_requests u LEFT JOIN users us ON us.id = u.user_id"
        total = one(conn, f"SELECT COUNT(*) AS c {base} WHERE {where}", params)["c"]
        direction = "ASC" if order == "asc" else "DESC"
        order_by = f"{STAFF_UPLOAD_SORTS[sort]} {direction}, u.id"
        ups = rows(conn, f"SELECT u.* {base} WHERE {where} ORDER BY {order_by} LIMIT ? OFFSET ?", params + [per_page, (page - 1) * per_page])
        counts = {r["status"]: int(r["c"]) for r in rows(conn, "SELECT status, COUNT(*) AS c FROM upload_requests GROUP BY status")}
        items = [_upload_detail(conn, u, include_analysis=False) for u in ups]
        data = {"items": items, "total": int(total), "page": page, "per_page": per_page, "pages": max(1, (int(total) + per_page - 1) // per_page), "counts": counts, "status": status_filter, "sort": sort, "order": order}
        data["uploaders"] = [
            r["v"]
            for r in rows(
                conn,
                "SELECT DISTINCT COALESCE(us.email, u.contact_email, '') AS v "
                "FROM upload_requests u LEFT JOIN users us ON us.id = u.user_id "
                "WHERE COALESCE(us.email, u.contact_email, '') != '' ORDER BY v LIMIT 300",
            )
        ]
        if wants_ids(qp):
            data["ids"] = [r["id"] for r in rows(conn, f"SELECT u.id {base} WHERE {where} ORDER BY {order_by}", params)]
        return data
    finally:
        conn.close()


@router.get("/uploads/{upload_id}")
def staff_get_upload(upload_id: str, request: Request, response: Response, staff: dict = Depends(require_staff)):
    conn = connect()
    try:
        up = one(conn, "SELECT * FROM upload_requests WHERE id = ?", (upload_id,))
        if not up:
            raise HTTPException(404, {"code": "upload_not_found", "message": "Upload request not found."})
        detail = _upload_detail(conn, up, include_analysis=True)
        # Attach current option lists needed by the review form.
        detail["options"] = {
            "genres": rows(conn, "SELECT id, name_ar, name_en, parent_id, path_ar, path_en FROM genres ORDER BY position, name_ar"),
            "riwayat": rows(conn, "SELECT id, name_ar, edition FROM riwayat ORDER BY position"),
            "maqamat": [r["name_ar"] for r in rows(conn, "SELECT name_ar FROM maqamat ORDER BY position")],
            "quran_refs": analysis_quran_suggestion(up),
        }
        return {"upload": detail}
    finally:
        conn.close()


def analysis_quran_suggestion(up: dict) -> list:
    analysis = pj(up.get("analysis_json"), {}) or {}
    sugg = pj(up.get("suggestions_json"), {}) or {}
    return sugg.get("quran") or analysis.get("quran_suggestions") or []


@router.get("/uploads/{upload_id}/audio")
def staff_upload_audio(upload_id: str, request: Request, response: Response, staff: dict = Depends(require_staff)):
    conn = connect()
    try:
        up = one(conn, "SELECT * FROM upload_requests WHERE id = ?", (upload_id,))
    finally:
        conn.close()
    if not up:
        raise HTTPException(404, {"code": "upload_not_found", "message": "Upload request not found."})
    path = _abs(up.get("file_path"))
    if not path or not path.exists():
        raise HTTPException(404, {"code": "audio_missing", "message": "The quarantined source audio is no longer available."})
    ext = path.suffix.lower()
    mime = {".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".mp4": "audio/mp4", ".flac": "audio/flac", ".ogg": "audio/ogg", ".wav": "audio/wav", ".aac": "audio/aac"}.get(ext, "application/octet-stream")
    return _range_response(path, mime, request.headers.get("range"), "private, no-store")


@router.get("/uploads/{upload_id}/waveform")
def staff_upload_waveform(upload_id: str, request: Request, response: Response, staff: dict = Depends(require_staff)):
    conn = connect()
    try:
        up = one(conn, "SELECT * FROM upload_requests WHERE id = ?", (upload_id,))
    finally:
        conn.close()
    if not up:
        raise HTTPException(404, {"code": "upload_not_found", "message": "Upload request not found."})
    analysis = pj(up.get("analysis_json"), {}) or {}
    wf_path = _abs(analysis.get("waveform_path"))
    if wf_path and wf_path.exists():
        return FileResponse(str(wf_path), media_type="application/json", headers={"Cache-Control": "private, no-store"})
    waveform = analysis.get("waveform")
    if waveform:
        return JSONResponse(waveform, headers={"Cache-Control": "private, no-store"})
    raise HTTPException(404, {"code": "waveform_not_ready", "message": "Waveform analysis is not ready."})


@router.get("/uploads/{upload_id}/artwork")
def staff_upload_artwork(upload_id: str, request: Request, response: Response, staff: dict = Depends(require_staff)):
    conn = connect()
    try:
        up = one(conn, "SELECT * FROM upload_requests WHERE id = ?", (upload_id,))
    finally:
        conn.close()
    if not up:
        raise HTTPException(404, {"code": "upload_not_found", "message": "Upload request not found."})
    path = _abs(up.get("artwork_path"))
    if not path or not path.exists():
        raise HTTPException(404, {"code": "artwork_not_found", "message": "No artwork on this upload."})
    return FileResponse(str(path), media_type=up.get("artwork_mime") or "image/jpeg", headers={"Cache-Control": "private, no-store"})


def _notify_upload_decision(conn, upload_row: dict, approved: bool, title: str, reason: str = "") -> None:
    if approved:
        ar_t, en_t = "تمت الموافقة على تسجيلك", "Your upload was approved"
        ar_b, en_b = f"وافقت لجنة المراجعة على «{title}». ستكتمل معالجة الملف قريباً ليظهر في المكتبة.", f"The review team approved “{title}”. Processing will finish shortly and it will appear in the catalog."
        subject = "Tahbeer — upload approved / تم اعتماد طلب الرفع"
    else:
        ar_t, en_t = "تم رفض طلب الرفع", "Your upload request was declined"
        ar_b, en_b = f"لم يُعتمد طلب رفع «{title}». السبب: {reason}", f"Your upload request for “{title}” was not approved. Reason: {reason}"
        subject = "Tahbeer — upload update / تحديث طلب الرفع"
    if upload_row.get("user_id"):
        locale = scalar(conn, "SELECT locale FROM users WHERE id = ?", (upload_row["user_id"],), default="ar") or "ar"
        create_notification(conn, upload_row["user_id"], "upload_approved" if approved else "upload_rejected", ar_t, en_t, ar_b, en_b, f"/{locale}/my-uploads")
    elif upload_row.get("contact_email"):
        queue_contact_message(conn, email=upload_row["contact_email"], phone=None, subject=subject, body=f"{ar_t}\n\n{ar_b}\n\n---\n{en_t}\n\n{en_b}")


def _notify_upload_result(upload_row: dict, approved: bool, title: str, reason: str = "") -> None:
    with db(write=True) as conn:
        _notify_upload_decision(conn, upload_row, approved, title, reason)
    deliver_outbox_best_effort()


def deliver_outbox_best_effort():
    """Best-effort kick so transactional notification mail leaves promptly."""
    try:
        from ..jobs import enqueue_job_best_effort
        enqueue_job_best_effort("deliver_outbox", {}, max_attempts=2, dedupe=True)
    except Exception:
        pass


@router.post("/uploads/{upload_id}/approve")
def staff_approve_upload(upload_id: str, request: Request, response: Response, payload: dict = Body(default={}), staff: dict = Depends(require_staff)):
    canon_payload = {k: v for k, v in payload.items() if k in EDIT_KEYS}
    remote_url = clean_str(payload.get("artwork_remote_url") or "", 500)
    remote_bytes = None
    if remote_url:
        try:
            remote_bytes, _mime, _src = fetch_remote_artwork(remote_url)
        except ValueError as exc:
            raise HTTPException(400, {"code": "artwork_fetch_failed", "message": str(exc)})
    with db(write=True) as conn:
        up = one(conn, "SELECT * FROM upload_requests WHERE id = ?", (upload_id,))
        if not up:
            raise HTTPException(404, {"code": "upload_not_found", "message": "Upload request not found."})
        if up["status"] != "PENDING":
            raise HTTPException(409, {"code": "upload_not_pending", "message": "This request has already been reviewed."})
        src = _abs(up.get("file_path"))
        if not src or not src.exists():
            raise HTTPException(409, {"code": "source_missing", "message": "The uploaded audio file is no longer available."})
        try:
            resolved = resolve_track_payload(conn, canon_payload, None)
        except TrackValidationError as exc:
            raise HTTPException(422, {"code": exc.code, "message": str(exc)})
        track_id = new_id(8)
        while one(conn, "SELECT id FROM tracks WHERE id = ?", (track_id,)):
            track_id = new_id(8)
        analysis = pj(up.get("analysis_json"), {}) or {}
        suggestions = pj(up.get("suggestions_json"), None) or {
            "quran": analysis.get("quran_suggestions") or [], "maqam": analysis.get("maqam_suggestions") or [], "tags": analysis.get("tag_suggestions") or {},
        }
        create_track_row(
            conn, resolved, track_id=track_id, status="PROCESSING", version=1,
            created_by=staff["id"], upload_id=upload_id,
            original_tags=analysis.get("original_tags"), probe=analysis.get("probe"), suggestions=suggestions,
            auto_lyrics=0 if payload.get("generate_lyrics") is False else 1,
        )
        track_row = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
        art_bytes = None
        art_source = None
        if remote_bytes is not None:
            art_bytes, art_source = remote_bytes, remote_url
        elif up.get("artwork_path"):
            ap = _abs(up["artwork_path"])
            if ap and ap.exists():
                art_bytes = ap.read_bytes()
        if art_bytes is not None:
            try:
                persist_artwork_only(conn, track_row, art_bytes, source_url=art_source)
            except ValueError as exc:
                raise HTTPException(400, {"code": "invalid_artwork", "message": str(exc)})
        now = now_iso()
        conn.execute("UPDATE upload_requests SET status = 'APPROVED', track_id = ?, reviewed_by = ?, reviewed_at = ?, rejection_reason = NULL, updated_at = ? WHERE id = ?", (track_id, staff["id"], now, now, upload_id))
        enqueue_job(conn, "process_track", {"track_id": track_id}, max_attempts=1)
        audit("upload.approve", staff, "upload", upload_id, f"Approved upload request → track {track_id} at version 1", before={"status": "PENDING"}, after={"status": "APPROVED", "track_id": track_id, "title": resolved["title"]}, conn=conn)
        _notify_upload_decision(conn, up, True, resolved["title"])
        track_out = serialize_track(conn, one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,)), staff=True, detail=True)
    deliver_outbox_best_effort()
    return {"ok": True, "track_id": track_id, "version": 1, "track": track_out}


class RejectIn(BaseModel):
    reason: str = ""


@router.post("/uploads/{upload_id}/reject")
def staff_reject_upload(upload_id: str, payload: RejectIn, request: Request, response: Response, staff: dict = Depends(require_staff)):
    reason = clean_multiline(payload.reason, 1000)
    if len(reason) < 3:
        raise HTTPException(400, {"code": "reason_required", "message": "A rejection reason is required."})
    with db(write=True) as conn:
        up = one(conn, "SELECT * FROM upload_requests WHERE id = ?", (upload_id,))
        if not up:
            raise HTTPException(404, {"code": "upload_not_found", "message": "Upload request not found."})
        if up["status"] != "PENDING":
            raise HTTPException(409, {"code": "upload_not_pending", "message": "This request has already been reviewed."})
        now = now_iso()
        conn.execute("UPDATE upload_requests SET status = 'REJECTED', rejection_reason = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?", (reason, staff["id"], now, now, upload_id))
        audit("upload.reject", staff, "upload", upload_id, f"Rejected upload request: {reason[:160]}", before={"status": "PENDING"}, after={"status": "REJECTED", "reason": reason}, conn=conn)
        _notify_upload_decision(conn, up, False, up["title"], reason)
    deliver_outbox_best_effort()
    return {"ok": True, "status": "REJECTED", "reason": reason}


class UploadBulkIn(BaseModel):
    ids: list[str] = []
    action: str = "cancel"
    reason: str = ""


@router.post("/uploads/bulk")
def staff_bulk_uploads(payload: UploadBulkIn, request: Request, response: Response, staff: dict = Depends(require_staff)):
    ids = []
    for raw in payload.ids[:100]:
        uid = clean_str(raw, 80)
        if uid and uid not in ids:
            ids.append(uid)
    if not ids:
        raise HTTPException(400, {"code": "no_uploads", "message": "Select at least one upload request."})
    if payload.action not in ("cancel", "reject", "delete"):
        raise HTTPException(400, {"code": "invalid_action", "message": "Bulk upload action must be cancel, reject or delete."})
    if payload.action == "delete":
        if staff.get("role") != "ADMIN":
            raise HTTPException(403, {"code": "admin_required", "message": "Deleting upload requests requires an administrator."})
        cleanup: list[Path] = []
        results: list[dict] = []
        with db(write=True) as conn:
            for uid in ids:
                up = one(conn, "SELECT * FROM upload_requests WHERE id = ?", (uid,))
                if not up:
                    results.append({"id": uid, "ok": False, "error": "not_found"})
                    continue
                if up["status"] == "APPROVED" or up.get("track_id"):
                    results.append({"id": uid, "ok": False, "error": "linked_track"})
                    continue
                q_dir = settings.storage_dir / "quarantine" / uid
                if q_dir.exists():
                    cleanup.append(q_dir)
                for key in ("file_path", "artwork_path"):
                    p = _abs(up.get(key))
                    if p and p.exists() and q_dir not in p.parents:
                        cleanup.append(p)
                audit("upload.bulk_delete", staff, "upload", uid, f"Bulk-deleted upload request «{up['title']}» ({up['status']})", before={"status": up["status"], "title": up["title"]}, conn=conn)
                conn.execute("DELETE FROM upload_requests WHERE id = ?", (uid,))
                results.append({"id": uid, "ok": True})
        for p in cleanup:
            try:
                if p.is_dir():
                    shutil.rmtree(p, ignore_errors=True)
                else:
                    p.unlink(missing_ok=True)
            except OSError:
                pass
        deleted = sum(1 for r in results if r.get("ok"))
        return {"ok": True, "action": "delete", "deleted": deleted, "changed": deleted, "count": deleted, "results": results, "skipped": [r["id"] for r in results if not r.get("ok")]}
    reason = clean_multiline(payload.reason, 1000)
    if payload.action == "reject" and len(reason) < 3:
        raise HTTPException(400, {"code": "reason_required", "message": "A rejection reason is required."})
    changed: list[str] = []
    skipped: list[str] = []
    notify_rows: list[dict] = []
    now = now_iso()
    new_status = "CANCELLED" if payload.action == "cancel" else "REJECTED"
    with db(write=True) as conn:
        for uid in ids:
            up = one(conn, "SELECT * FROM upload_requests WHERE id = ?", (uid,))
            if not up or up["status"] != "PENDING":
                skipped.append(uid)
                continue
            conn.execute(
                "UPDATE upload_requests SET status = ?, rejection_reason = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?",
                (new_status, reason if payload.action == "reject" else None, staff["id"], now, now, uid),
            )
            audit(f"upload.bulk_{payload.action}", staff, "upload", uid, f"Bulk {payload.action} of pending upload request", before={"status": "PENDING"}, after={"status": new_status, "reason": reason if reason else None}, conn=conn)
            notify_rows.append(up)
            changed.append(uid)
    if payload.action == "reject":
        for up in notify_rows:
            _notify_upload_result(up, False, up["title"], reason)
    return {"ok": True, "action": payload.action, "changed": changed, "skipped": skipped, "count": len(changed)}


# ---------------------------------------------------------------------------
# Track management
# ---------------------------------------------------------------------------
STAFF_SORTS = {
    "upload_date": "COALESCE(t.published_at, t.created_at)",
    "updated_at": "t.updated_at",
    "title": "t.title COLLATE NOCASE",
    "duration": "t.duration_sec",
    "plays": "t.play_count",
    "version": "t.version",
    "status": "t.status",
    "genre": "COALESCE((SELECT name_ar FROM genres WHERE id = t.genre_id), '') COLLATE NOCASE",
    "performer": "COALESCE((SELECT p.name_ar FROM track_performers tp JOIN performers p ON p.id = tp.performer_id WHERE tp.track_id = t.id ORDER BY tp.position, p.name_ar LIMIT 1), '') COLLATE NOCASE",
}


@router.get("/tracks")
def staff_list_tracks(request: Request, response: Response, staff: dict = Depends(require_staff)):
    qp = request.query_params
    status_filter = (qp.get("status") or "ALL").upper()
    if status_filter not in ("ALL", "READY", "DRAFT", "PROCESSING", "FAILED"):
        status_filter = "ALL"
    q = (qp.get("q") or "").strip()[:120]
    sort = qp.get("sort") or "upload_date"
    if sort not in STAFF_SORTS:
        sort = "upload_date"
    order = (qp.get("order") or ("asc" if sort in ("title", "status") else "desc")).lower()
    if order not in ("asc", "desc"):
        order = "desc"
    try:
        page = max(1, int(qp.get("page") or 1))
        per_page = max(1, min(100, int(qp.get("per_page") or 20)))
    except ValueError:
        page, per_page = 1, 20
    conn = connect()
    try:
        where = "1=1"
        params: list = []
        if status_filter != "ALL":
            where += " AND t.status = ?"
            params.append(status_filter)
        if q:
            pat = f"%{q}%"
            where += " AND (t.title LIKE ? OR t.id LIKE ? OR t.slug LIKE ? OR t.place_display LIKE ? OR t.subtitle_ref LIKE ? OR t.hadith_book LIKE ? OR EXISTS (SELECT 1 FROM track_performers tp JOIN performers p ON p.id = tp.performer_id WHERE tp.track_id = t.id AND (p.name_ar LIKE ? OR p.name_en LIKE ?)))"
            params += [pat] * 8
        # Per-column filters (see table_filters.py for the accepted syntax).
        pred, extra = text_match_sql(["t.title", "t.id", "t.slug"], qp.get("title"))
        if pred:
            where += f" AND {pred}"
            params += extra
        genre_pred, extra = text_match_sql(
            ["(SELECT name_ar FROM genres WHERE id = t.genre_id)", "(SELECT name_en FROM genres WHERE id = t.genre_id)"],
            qp.get("genre"),
        )
        if genre_pred:
            where += f" AND {genre_pred}"
            params += extra
        genre_id_filter = (qp.get("genre_id") or "").strip()[:80]
        if genre_id_filter:
            where += " AND t.genre_id = ?"
            params.append(genre_id_filter)
        performer_pred, extra = text_match_sql(["p.name_ar", "p.name_en"], qp.get("performer"))
        if performer_pred:
            where += f" AND EXISTS (SELECT 1 FROM track_performers tp JOIN performers p ON p.id = tp.performer_id WHERE tp.track_id = t.id AND {performer_pred})"
            params += extra
        performer_id_filter = (qp.get("performer_id") or "").strip()[:80]
        if performer_id_filter:
            where += " AND EXISTS (SELECT 1 FROM track_performers tp WHERE tp.track_id = t.id AND tp.performer_id = ?)"
            params.append(performer_id_filter)
        for column_sql, key in (("t.version", "version"), ("t.duration_sec", "duration"), ("t.play_count", "plays")):
            sql, extra = number_sql(column_sql, qp.get(key))
            where += sql
            params += extra
        sql, extra = date_bounds_sql("t.updated_at", qp.get("updated_from"), qp.get("updated_to"))
        where += sql
        params += extra
        total = one(conn, f"SELECT COUNT(*) AS c FROM tracks t WHERE {where}", params)["c"]
        direction = "ASC" if order == "asc" else "DESC"
        order_by = f"{STAFF_SORTS[sort]} {direction}, t.id"
        tracks = rows(conn, f"SELECT t.* FROM tracks t WHERE {where} ORDER BY {order_by} LIMIT ? OFFSET ?", params + [per_page, (page - 1) * per_page])
        counts = {"ALL": 0, "READY": 0, "DRAFT": 0, "PROCESSING": 0, "FAILED": 0}
        for r in rows(conn, "SELECT status, COUNT(*) AS c FROM tracks GROUP BY status"):
            counts[r["status"]] = int(r["c"])
            counts["ALL"] += int(r["c"])
        data = {
            "items": [serialize_track(conn, t, staff=True) for t in tracks],
            "total": int(total), "page": page, "per_page": per_page, "pages": max(1, (int(total) + per_page - 1) // per_page),
            "counts": counts, "status": status_filter, "sort": sort, "order": order,
        }
        if wants_ids(qp):
            data["ids"] = [r["id"] for r in rows(conn, f"SELECT t.id FROM tracks t WHERE {where} ORDER BY {order_by}", params)]
        return data
    finally:
        conn.close()


@router.get("/tracks/{track_id}")
def staff_get_track(track_id: str, request: Request, response: Response, staff: dict = Depends(require_staff)):
    conn = connect()
    try:
        t = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
        if not t:
            raise HTTPException(404, {"code": "track_not_found", "message": "Track not found."})
        card = serialize_track(conn, t, staff=True, detail=True)
        return {"track": card}
    finally:
        conn.close()


@router.patch("/tracks/{track_id}")
def staff_edit_track(track_id: str, request: Request, response: Response, payload: dict = Body(...), staff: dict = Depends(require_staff)):
    remote_url = clean_str(payload.get("artwork_remote_url") or "", 500)
    remove_artwork = bool(payload.get("remove_artwork"))
    remote_bytes = None
    if remote_url:
        try:
            remote_bytes, _mime, _src = fetch_remote_artwork(remote_url)
        except ValueError as exc:
            raise HTTPException(400, {"code": "artwork_fetch_failed", "message": str(exc)})
    with db(write=True) as conn:
        track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
        if not track:
            raise HTTPException(404, {"code": "track_not_found", "message": "Track not found."})
        before = {**_meta_snapshot(track), "tags": [r["tag"] for r in rows(conn, "SELECT tag FROM track_tags WHERE track_id = ? ORDER BY tag", (track_id,))]}
        try:
            resolved = resolve_track_payload(conn, payload, current=track)
        except TrackValidationError as exc:
            raise HTTPException(422, {"code": exc.code, "message": str(exc)})
        has_master = bool(track.get("master_path")) and _master_abs(track.get("master_path")).exists()
        old_fields = build_signed_fields(conn, track_id) if has_master else None
        from ..track_service import persist_resolved_fields
        persist_resolved_fields(conn, track_id, resolved)
        if remote_url and remote_bytes is not None:
            try:
                persist_artwork_only(conn, track, remote_bytes, source_url=remote_url)
            except ValueError as exc:
                raise HTTPException(400, {"code": "invalid_artwork", "message": str(exc)})
        elif remove_artwork:
            # Removing custom artwork falls back to the informative default cover.
            updated_for_art = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
            persist_artwork_only(conn, track, default_artwork_png(conn, updated_for_art))
        updated = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
        if has_master:
            change = finalize_signed_change(conn, track_id, old_fields, staff, change_kind="metadata_edit", summary="Staff metadata edit — re-signed")
        else:
            change = {"changed": False, "version": updated["version"], "retagged": False, "bumped": False}
        index_track(conn, track_id)
        after = {**_meta_snapshot(one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,)), resolved), "tags": resolved.get("custom_tags")}
        bump_txt = f"v{change['version']}" if change.get("bumped") else f"v{updated['version']} (no signed-content change)"
        audit("track.metadata_edit", staff, "track", track_id, f"Edited track metadata; now {bump_txt}", before=before, after={**after, "version": change.get("version"), "bumped": bool(change.get("bumped"))}, conn=conn)
        fresh = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
        card = serialize_track(conn, fresh, staff=True, detail=True)
    return {"ok": True, "track": card, "change": change}


@router.post("/tracks/{track_id}/artwork")
async def staff_upload_track_artwork(track_id: str, request: Request, response: Response, file: UploadFile = File(...), staff: dict = Depends(require_staff)):
    data = await file.read(settings.max_artwork_bytes + 1)
    if len(data) > settings.max_artwork_bytes:
        raise HTTPException(413, {"code": "artwork_too_large", "message": "Artwork exceeds 5 MB."})
    try:
        validate_artwork_bytes(data)
    except ValueError as exc:
        raise HTTPException(400, {"code": "invalid_artwork", "message": str(exc)})
    with db(write=True) as conn:
        track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
        if not track:
            raise HTTPException(404, {"code": "track_not_found", "message": "Track not found."})
        before = {"artwork_sha256": track.get("artwork_sha256"), "version": track["version"]}
        change = store_track_artwork(conn, track, data, actor=staff, change_kind="artwork_edit", summary="Artwork replaced — re-signed")
        audit("track.artwork_edit", staff, "track", track_id, f"Replaced artwork ({before['artwork_sha256'] or 'none'} → {change.get('version')})", before=before, after={"version": change.get("version"), "bumped": bool(change.get("bumped"))}, conn=conn)
        fresh = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
        card = serialize_track(conn, fresh, staff=True, detail=True)
    return {"ok": True, "track": card, "change": change}


@router.post("/tracks/{track_id}/artwork/remote")
def staff_remote_track_artwork(track_id: str, request: Request, response: Response, payload: dict = Body(...), staff: dict = Depends(require_staff)):
    url = clean_str(payload.get("url") or "", 500)
    if not url:
        raise HTTPException(400, {"code": "url_required", "message": "Artwork URL is required."})
    try:
        data, _mime, _src = fetch_remote_artwork(url)
    except ValueError as exc:
        raise HTTPException(400, {"code": "artwork_fetch_failed", "message": str(exc)})
    with db(write=True) as conn:
        track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
        if not track:
            raise HTTPException(404, {"code": "track_not_found", "message": "Track not found."})
        before = {"artwork_sha256": track.get("artwork_sha256"), "version": track["version"]}
        change = store_track_artwork(conn, track, data, actor=staff, source_url=url, change_kind="artwork_edit", summary="Remote artwork embedded — re-signed")
        audit("track.artwork_remote", staff, "track", track_id, "Fetched remote artwork over HTTPS and re-signed", before=before, after={"version": change.get("version"), "bumped": bool(change.get("bumped")), "source_url": url}, conn=conn)
        fresh = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
        card = serialize_track(conn, fresh, staff=True, detail=True)
    return {"ok": True, "track": card, "change": change}


@router.delete("/tracks/{track_id}/artwork")
def staff_delete_track_artwork(track_id: str, request: Request, response: Response, staff: dict = Depends(require_staff)):
    with db(write=True) as conn:
        track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
        if not track:
            raise HTTPException(404, {"code": "track_not_found", "message": "Track not found."})
        before = {"artwork_sha256": track.get("artwork_sha256"), "version": track["version"]}
        change = store_track_artwork(conn, track, None, actor=staff, change_kind="artwork_delete", summary="Artwork removed — re-signed")
        audit("track.artwork_delete", staff, "track", track_id, "Removed artwork", before=before, after={"version": change.get("version"), "bumped": bool(change.get("bumped"))}, conn=conn)
        fresh = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
        card = serialize_track(conn, fresh, staff=True, detail=True)
    return {"ok": True, "track": card, "change": change}


def _publish_track(conn, track: dict, staff: dict) -> dict:
    if track["status"] == "READY":
        return {"ok": True, "status": "READY", "changed": False}
    if track["status"] != "DRAFT":
        raise HTTPException(409, {"code": "invalid_status", "message": "Only DRAFT tracks can be published."})
    master = _master_abs(track.get("master_path"))
    hls = _abs(track.get("hls_dir"))
    if not master or not master.exists() or not hls or not (hls / "master.m3u8").exists():
        raise HTTPException(409, {"code": "media_missing", "message": "Cannot publish: master or streaming renditions are missing."})
    now = now_iso()
    conn.execute("UPDATE tracks SET status = 'READY', published_at = COALESCE(published_at, ?), updated_at = ? WHERE id = ?", (now, now, track["id"]))
    index_track(conn, track["id"])
    audit("track.publish", staff, "track", track["id"], "Published draft track", before={"status": "DRAFT"}, after={"status": "READY"}, conn=conn)
    return {"ok": True, "status": "READY", "changed": True}


def _unpublish_track(conn, track: dict, staff: dict) -> dict:
    if track["status"] == "DRAFT":
        return {"ok": True, "status": "DRAFT", "changed": False}
    if track["status"] != "READY":
        raise HTTPException(409, {"code": "invalid_status", "message": "Only published tracks can be unpublished."})
    now = now_iso()
    conn.execute("UPDATE tracks SET status = 'DRAFT', updated_at = ? WHERE id = ?", (now, track["id"]))
    invalidate_download_copies(conn, track["id"])
    index_track(conn, track["id"])
    audit("track.unpublish", staff, "track", track["id"], "Unpublished track to draft (staff-only)", before={"status": "READY"}, after={"status": "DRAFT"}, conn=conn)
    return {"ok": True, "status": "DRAFT", "changed": True}


@router.post("/tracks/{track_id}/publish")
def staff_publish_track(track_id: str, request: Request, response: Response, staff: dict = Depends(require_staff)):
    with db(write=True) as conn:
        track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
        if not track:
            raise HTTPException(404, {"code": "track_not_found", "message": "Track not found."})
        res = _publish_track(conn, track, staff)
        card = serialize_track(conn, one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,)), staff=True, detail=True)
    return {"ok": True, "result": res, "track": card}


@router.post("/tracks/{track_id}/unpublish")
def staff_unpublish_track(track_id: str, request: Request, response: Response, staff: dict = Depends(require_staff)):
    with db(write=True) as conn:
        track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
        if not track:
            raise HTTPException(404, {"code": "track_not_found", "message": "Track not found."})
        res = _unpublish_track(conn, track, staff)
        card = serialize_track(conn, one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,)), staff=True, detail=True)
    return {"ok": True, "result": res, "track": card}


@router.post("/tracks/{track_id}/generate-lyrics")
def staff_generate_lyrics(track_id: str, request: Request, response: Response, staff: dict = Depends(require_staff)):
    with db(write=True) as conn:
        track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
        if not track:
            raise HTTPException(404, {"code": "track_not_found", "message": "Track not found."})
        if track["status"] not in ("READY", "DRAFT") or not track.get("master_path"):
            raise HTTPException(409, {"code": "not_processable", "message": "Lyrics can only be generated for processed READY or DRAFT tracks."})
        lyr = one(conn, "SELECT status FROM lyrics WHERE track_id = ?", (track_id,))
        if lyr and lyr["status"] == "APPROVED":
            raise HTTPException(409, {"code": "lyrics_approved", "message": "Approved lyrics block automatic regeneration. Unpublish to draft first."})
        job_id = enqueue_job(conn, "generate_lyrics", {"track_id": track_id, "auto": False}, max_attempts=1, dedupe=True)
        audit("lyrics.generate_requested", staff, "track", track_id, f"Queued lyrics draft generation (job #{job_id})", conn=conn)
    return {"ok": True, "queued": True, "job_id": job_id}


@router.post("/tracks/{track_id}/retag")
def staff_retag_track(track_id: str, request: Request, response: Response, staff: dict = Depends(require_staff)):
    with db(write=True) as conn:
        track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
        if not track:
            raise HTTPException(404, {"code": "track_not_found", "message": "Track not found."})
        master = _master_abs(track.get("master_path"))
        if not master or not master.exists() or not track.get("content_fingerprint"):
            raise HTTPException(409, {"code": "master_missing", "message": "Track has no signed master to re-tag."})
        before_version = track["version"]
        try:
            change = retag_track(conn, track_id, staff)
        except Exception as exc:
            log.exception("retag failed: %s", exc)
            raise HTTPException(500, {"code": "retag_failed", "message": "Re-tagging failed."})
        audit("track.retag", staff, "track", track_id, "Re-tagged master and refreshed signature without version increment", before={"version": before_version}, after={"version": change.get("version"), "bumped": False}, conn=conn)
        card = serialize_track(conn, one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,)), staff=True, detail=True)
    return {"ok": True, "change": change, "track": card}


@router.delete("/tracks/{track_id}")
def staff_delete_track(track_id: str, request: Request, response: Response, payload: dict = Body(default={}), staff: dict = Depends(require_admin)):
    confirm_title = str(payload.get("confirm_title") or "").strip()
    with db(write=True) as conn:
        track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
        if not track:
            raise HTTPException(404, {"code": "track_not_found", "message": "Track not found."})
        if not confirm_title or confirm_title != track["title"]:
            raise HTTPException(400, {"code": "title_confirmation_mismatch", "message": "Type the track title exactly to confirm permanent deletion."})
        audit("track.permanent_delete", staff, "track", track_id, f"Permanently deleted track «{track['title']}» (v{track['version']}); provenance registry retained", before=_meta_snapshot(track), after=None, conn=conn)
        paths = purge_track_records(conn, track)
    _cleanup_paths(paths)
    return {"deleted": True, "track_id": track_id, "registry_retained": True}


class BulkTracksIn(BaseModel):
    action: str
    ids: list[str] = []
    fields: dict | None = None
    reason: str | None = None
    confirm: bool = False


@router.post("/tracks/bulk")
def staff_bulk_tracks(payload: BulkTracksIn, request: Request, response: Response, staff: dict = Depends(require_staff)):
    ids: list[str] = []
    for raw in payload.ids[:100]:
        s = clean_str(raw, 80)
        if s and s not in ids:
            ids.append(s)
    if not ids:
        raise HTTPException(400, {"code": "no_tracks", "message": "Select at least one track."})
    action = payload.action
    if action not in ("publish", "unpublish", "edit", "delete_failed", "retag", "generate_lyrics", "delete"):
        raise HTTPException(400, {"code": "invalid_action", "message": "Unsupported bulk action."})
    results: list[dict] = []
    changed = 0
    cleanup: list[Path] = []
    if action in ("publish", "unpublish"):
        with db(write=True) as conn:
            for tid in ids:
                track = one(conn, "SELECT * FROM tracks WHERE id = ?", (tid,))
                if not track:
                    results.append({"id": tid, "ok": False, "error": "not_found"})
                    continue
                try:
                    conn.execute("SAVEPOINT bulk_one")
                    res = _publish_track(conn, track, staff) if action == "publish" else _unpublish_track(conn, track, staff)
                    conn.execute("RELEASE bulk_one")
                    results.append({"id": tid, "ok": True, "changed": res.get("changed"), "status": res.get("status")})
                    changed += 1 if res.get("changed") else 0
                except HTTPException as exc:
                    conn.execute("ROLLBACK TO bulk_one")
                    conn.execute("RELEASE bulk_one")
                    results.append({"id": tid, "ok": False, "error": exc.detail.get("message") if isinstance(exc.detail, dict) else str(exc.detail)})
        return {"ok": True, "action": action, "changed": changed, "results": results}
    if action == "delete":
        if staff.get("role") != "ADMIN":
            raise HTTPException(403, {"code": "admin_required", "message": "Permanent bulk deletion requires an administrator."})
        if not payload.confirm:
            raise HTTPException(400, {"code": "confirmation_required", "message": "Permanent bulk deletion requires explicit confirmation."})
        with db(write=True) as conn:
            for tid in ids:
                track = one(conn, "SELECT * FROM tracks WHERE id = ?", (tid,))
                if not track:
                    results.append({"id": tid, "ok": False, "error": "not_found"})
                    continue
                audit("track.bulk_permanent_delete", staff, "track", tid, f"Bulk-deleted track «{track['title']}» (v{track['version']}); provenance registry retained", before=_meta_snapshot(track), after=None, conn=conn)
                cleanup.extend(purge_track_records(conn, track))
                results.append({"id": tid, "ok": True, "title": track["title"]})
                changed += 1
        _cleanup_paths(cleanup)
        return {"ok": True, "action": action, "deleted": changed, "changed": changed, "results": results}
    if action == "delete_failed":
        with db(write=True) as conn:
            for tid in ids:
                track = one(conn, "SELECT * FROM tracks WHERE id = ?", (tid,))
                if not track:
                    results.append({"id": tid, "ok": False, "error": "not_found"})
                    continue
                if track["status"] != "FAILED":
                    results.append({"id": tid, "ok": False, "error": "not_failed"})
                    continue
                audit("track.delete_failed", staff, "track", tid, f"Bulk-deleted failed track «{track['title']}»", before={"status": "FAILED", "failure_reason": track.get("failure_reason")}, conn=conn)
                cleanup.extend(purge_track_records(conn, track))
                results.append({"id": tid, "ok": True})
                changed += 1
        _cleanup_paths(cleanup)
        return {"ok": True, "action": action, "deleted": changed, "results": results}
    if action == "retag":
        with db(write=True) as conn:
            for tid in ids:
                track = one(conn, "SELECT * FROM tracks WHERE id = ?", (tid,))
                if not track:
                    results.append({"id": tid, "ok": False, "error": "not_found"})
                    continue
                try:
                    conn.execute("SAVEPOINT bulk_one")
                    master = _master_abs(track.get("master_path"))
                    if not master or not master.exists() or not track.get("content_fingerprint"):
                        raise HTTPException(409, {"code": "master_missing", "message": "Track has no signed master to re-tag."})
                    change = retag_track(conn, tid, staff)
                    audit("track.retag", staff, "track", tid, "Bulk re-tagged master and refreshed signature without version increment", before={"version": track["version"]}, after={"version": change.get("version"), "bumped": False}, conn=conn)
                    conn.execute("RELEASE bulk_one")
                    results.append({"id": tid, "ok": True, "version": change.get("version")})
                    changed += 1
                except (HTTPException, Exception) as exc:
                    try:
                        conn.execute("ROLLBACK TO bulk_one")
                        conn.execute("RELEASE bulk_one")
                    except Exception:
                        pass
                    msg = exc.detail.get("message") if isinstance(exc, HTTPException) and isinstance(exc.detail, dict) else str(exc)[:200]
                    results.append({"id": tid, "ok": False, "error": msg})
        return {"ok": True, "action": action, "changed": changed, "results": results}
    if action == "generate_lyrics":
        with db(write=True) as conn:
            for tid in ids:
                track = one(conn, "SELECT * FROM tracks WHERE id = ?", (tid,))
                if not track:
                    results.append({"id": tid, "ok": False, "error": "not_found"})
                    continue
                if track["status"] not in ("READY", "DRAFT") or not track.get("master_path"):
                    results.append({"id": tid, "ok": False, "error": "not_processable"})
                    continue
                lyr = one(conn, "SELECT status FROM lyrics WHERE track_id = ?", (tid,))
                if lyr and lyr["status"] == "APPROVED":
                    results.append({"id": tid, "ok": False, "error": "lyrics_approved"})
                    continue
                job_id = enqueue_job(conn, "generate_lyrics", {"track_id": tid, "auto": False}, max_attempts=1, dedupe=True)
                audit("lyrics.generate_requested", staff, "track", tid, f"Bulk queued lyrics draft generation (job #{job_id})", conn=conn)
                results.append({"id": tid, "ok": True, "job_id": job_id})
                changed += 1
        return {"ok": True, "action": action, "changed": changed, "queued": changed, "results": results}
    # bulk edit — covers the same metadata fields as the single-track editor
    fields = payload.fields if isinstance(payload.fields, dict) else {}
    if not (set(fields) & (EDIT_KEYS | BULK_EXTRA_KEYS)):
        raise HTTPException(400, {"code": "no_fields", "message": "Choose at least one metadata field to update."})
    remote_url = clean_str(fields.get("artwork_remote_url") or "", 500)
    remove_artwork = bool(fields.get("remove_artwork"))
    remote_bytes = None
    if remote_url:
        try:
            remote_bytes, _mime, _src = fetch_remote_artwork(remote_url)
        except ValueError as exc:
            raise HTTPException(400, {"code": "artwork_fetch_failed", "message": str(exc)})
    with db(write=True) as conn:
        for tid in ids:
            track = one(conn, "SELECT * FROM tracks WHERE id = ?", (tid,))
            if not track:
                results.append({"id": tid, "ok": False, "error": "not_found"})
                continue
            try:
                conn.execute("SAVEPOINT bulk_one")
                cur_payload = _current_payload(conn, track)
                merged = _apply_bulk_fields(conn, tid, cur_payload, fields)
                resolved = resolve_track_payload(conn, merged, current=track)
                before = {**_meta_snapshot(track), "tags": cur_payload.get("custom_tags")}
                has_master = bool(track.get("master_path")) and _master_abs(track.get("master_path")).exists()
                old_fields = build_signed_fields(conn, tid) if has_master else None
                persist_resolved_fields(conn, tid, resolved)
                if remote_url and remote_bytes is not None:
                    try:
                        persist_artwork_only(conn, track, remote_bytes, source_url=remote_url)
                    except ValueError as exc:
                        raise HTTPException(400, {"code": "invalid_artwork", "message": str(exc)})
                elif remove_artwork:
                    updated_for_art = one(conn, "SELECT * FROM tracks WHERE id = ?", (tid,))
                    persist_artwork_only(conn, track, default_artwork_png(conn, updated_for_art))
                if has_master:
                    change = finalize_signed_change(conn, tid, old_fields, staff, change_kind="bulk_edit", summary="Bulk metadata edit — re-signed")
                else:
                    updated_row = one(conn, "SELECT * FROM tracks WHERE id = ?", (tid,))
                    change = {"changed": False, "version": updated_row["version"], "retagged": False, "bumped": False}
                index_track(conn, tid)
                new_track = one(conn, "SELECT * FROM tracks WHERE id = ?", (tid,))
                audit("track.bulk_edit", staff, "track", tid, f"Bulk edit applied; now v{change.get('version')}", before=before, after={**_meta_snapshot(new_track, resolved), "version": change.get("version"), "bumped": bool(change.get("bumped"))}, conn=conn)
                conn.execute("RELEASE bulk_one")
                results.append({"id": tid, "ok": True, "bumped": bool(change.get("bumped")), "version": change.get("version")})
                changed += 1
            except (TrackValidationError, HTTPException) as exc:
                try:
                    conn.execute("ROLLBACK TO bulk_one")
                    conn.execute("RELEASE bulk_one")
                except Exception:
                    pass
                msg = exc.detail.get("message") if isinstance(exc, HTTPException) and isinstance(exc.detail, dict) else str(exc)
                results.append({"id": tid, "ok": False, "error": msg[:200]})
            except Exception as exc:
                try:
                    conn.execute("ROLLBACK TO bulk_one")
                    conn.execute("RELEASE bulk_one")
                except Exception:
                    pass
                log.exception("bulk edit failed for %s", tid)
                results.append({"id": tid, "ok": False, "error": str(exc)[:200]})
    return {"ok": True, "action": action, "changed": changed, "results": results}


@router.post("/tracks/retag-all")
def staff_retag_all(request: Request, response: Response, staff: dict = Depends(require_staff)):
    with db(write=True) as conn:
        job_id = enqueue_job(conn, "retag_all", {"actor_id": staff["id"]}, max_attempts=1, dedupe=True)
        count = scalar(conn, "SELECT COUNT(*) FROM tracks WHERE status IN ('READY','DRAFT') AND master_path IS NOT NULL", default=0)
        audit("track.retag_all_requested", staff, "catalog", None, f"Queued retag-all for {count} tracks (signatures refreshed, no version increments)", conn=conn)
    return {"ok": True, "queued": True, "job_id": job_id, "tracks": int(count or 0)}


@router.post("/search/rebuild")
def staff_rebuild_search(request: Request, response: Response, staff: dict = Depends(require_staff)):
    try:
        result = rebuild_search_index()
    except Exception as exc:
        log.exception("search rebuild failed")
        raise HTTPException(500, {"code": "rebuild_failed", "message": "Search catalog rebuild failed."})
    with db(write=True) as conn:
        audit("search.rebuild", staff, "search", "catalog", f"Rebuilt search catalog ({result['indexed']} tracks indexed)", after=result, conn=conn)
    return {"ok": True, **result}


# ---------------------------------------------------------------------------
# Lyrics review queue & editor workflow
# ---------------------------------------------------------------------------
def _lyrics_queue_item(conn, track: dict, lyr: dict | None) -> dict:
    segs = rows(conn, "SELECT confidence, source FROM lyric_segments WHERE track_id = ?", (track["id"],)) if lyr else []
    confs = [float(s["confidence"]) for s in segs if s.get("confidence") is not None]
    return {
        "track": serialize_track(conn, track, staff=True),
        "lyrics": {
            "status": lyr["status"] if lyr else None,
            "source": lyr.get("source") if lyr else None,
            "updated_at": lyr.get("updated_at") if lyr else None,
            "approved_at": lyr.get("approved_at") if lyr else None,
            "segment_count": len(segs),
            "confidence": round(sum(confs) / len(confs), 3) if confs else None,
        },
    }


@router.get("/lyrics")
def staff_lyrics_queue(request: Request, response: Response, staff: dict = Depends(require_staff)):
    status_filter = (request.query_params.get("status") or "DRAFT").upper()
    if status_filter not in ("DRAFT", "APPROVED", "NONE", "ALL"):
        status_filter = "DRAFT"
    q = (request.query_params.get("q") or "").strip()[:100]
    try:
        page = max(1, int(request.query_params.get("page") or 1))
        per_page = max(1, min(100, int(request.query_params.get("per_page") or 20)))
    except ValueError:
        page, per_page = 1, 20
    conn = connect()
    try:
        counts = {
            "DRAFT": int(scalar(conn, "SELECT COUNT(*) FROM lyrics WHERE status = 'DRAFT'", default=0) or 0),
            "APPROVED": int(scalar(conn, "SELECT COUNT(*) FROM lyrics WHERE status = 'APPROVED'", default=0) or 0),
            "NONE": int(scalar(conn, "SELECT COUNT(*) FROM tracks t LEFT JOIN lyrics l ON l.track_id = t.id WHERE t.status IN ('READY','DRAFT') AND t.master_path IS NOT NULL AND l.track_id IS NULL", default=0) or 0),
        }
        counts["ALL"] = counts["DRAFT"] + counts["APPROVED"] + counts["NONE"]
        like = ""
        params: list = []
        if q:
            like = " AND (t.title LIKE ? OR t.id LIKE ? OR EXISTS (SELECT 1 FROM track_performers tp JOIN performers p ON p.id = tp.performer_id WHERE tp.track_id = t.id AND p.name_ar LIKE ?))"
            params = [f"%{q}%", f"%{q}%", f"%{q}%"]
        if status_filter in ("DRAFT", "APPROVED"):
            total = one(conn, f"SELECT COUNT(*) AS c FROM lyrics l JOIN tracks t ON t.id = l.track_id WHERE l.status = ?{like}", [status_filter] + params)["c"]
            rows_ = rows(conn, f"SELECT t.*, l.status AS _lstatus, l.source AS _lsource, l.updated_at AS _lupdated, l.approved_at AS _lapproved, t.id AS _tid FROM lyrics l JOIN tracks t ON t.id = l.track_id WHERE l.status = ?{like} ORDER BY l.updated_at DESC, t.id LIMIT ? OFFSET ?", [status_filter] + params + [per_page, (page - 1) * per_page])
        elif status_filter == "NONE":
            total = one(conn, f"SELECT COUNT(*) AS c FROM tracks t LEFT JOIN lyrics l ON l.track_id = t.id WHERE t.status IN ('READY','DRAFT') AND t.master_path IS NOT NULL AND l.track_id IS NULL{like}", params)["c"]
            rows_ = rows(conn, f"SELECT t.* FROM tracks t LEFT JOIN lyrics l ON l.track_id = t.id WHERE t.status IN ('READY','DRAFT') AND t.master_path IS NOT NULL AND l.track_id IS NULL{like} ORDER BY COALESCE(t.published_at, t.created_at) DESC, t.id LIMIT ? OFFSET ?", params + [per_page, (page - 1) * per_page])
        else:
            # ALL: lyrics rows first (draft then approved), then NONE rows.
            all_tracks = rows(conn, f"SELECT t.*, l.status AS _lstatus, l.source AS _lsource, l.updated_at AS _lupdated, l.approved_at AS _lapproved FROM tracks t LEFT JOIN lyrics l ON l.track_id = t.id WHERE (l.track_id IS NULL OR t.status IN ('READY','DRAFT')){like} ORDER BY CASE l.status WHEN 'DRAFT' THEN 0 WHEN 'APPROVED' THEN 1 ELSE 2 END, COALESCE(l.updated_at, t.updated_at) DESC LIMIT 1000", params)
            total = len(all_tracks)
            rows_ = all_tracks[(page - 1) * per_page: page * per_page]
        items = []
        for r in rows_:
            lstatus = r.get("_lstatus")
            lyr = None
            if lstatus:
                lyr = {"status": lstatus, "source": r.get("_lsource"), "updated_at": r.get("_lupdated"), "approved_at": r.get("_lapproved")}
            track = one(conn, "SELECT * FROM tracks WHERE id = ?", (r["id"],))
            items.append(_lyrics_queue_item(conn, track, lyr))
        return {"items": items, "total": int(total), "page": page, "per_page": per_page, "pages": max(1, (int(total) + per_page - 1) // per_page), "counts": counts, "status": status_filter}
    finally:
        conn.close()


@router.get("/lyrics/{track_id}")
def staff_get_lyrics(track_id: str, request: Request, response: Response, staff: dict = Depends(require_staff)):
    conn = connect()
    try:
        track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
        if not track:
            raise HTTPException(404, {"code": "track_not_found", "message": "Track not found."})
        card = serialize_track(conn, track, staff=True, detail=False)
        lyrics = get_lyrics_admin(conn, track_id) or {"track_id": track_id, "status": None, "source": None, "segments": [], "segment_count": 0, "confidence": None}
        return {"track": card, "lyrics": lyrics, "audio_url": f"/api/media/stream/{track_id}", "waveform_url": f"/api/media/waveform/{track_id}"}
    finally:
        conn.close()


class LyricsSaveIn(BaseModel):
    segments: list[dict[str, Any]] = []
    source: str = "manual"


@router.put("/lyrics/{track_id}")
def staff_save_lyrics(track_id: str, payload: LyricsSaveIn, request: Request, response: Response, staff: dict = Depends(require_staff)):
    with db(write=True) as conn:
        try:
            lyrics = save_draft_segments(conn, track_id, payload.segments, source=clean_str(payload.source or "manual", 40), actor=staff)
        except LyricsError as exc:
            raise HTTPException(409 if exc.code == "lyrics_approved" else (404 if exc.code == "track_not_found" else 422), {"code": exc.code, "message": str(exc)})
        audit("lyrics.edit_draft", staff, "lyrics", track_id, f"Saved lyrics draft ({lyrics['segment_count']} segments)", after={"segment_count": lyrics["segment_count"], "source": lyrics["source"]}, conn=conn)
    return {"ok": True, "lyrics": lyrics}


class LyricsApproveIn(BaseModel):
    segments: list[dict[str, Any]] | None = None


@router.post("/lyrics/{track_id}/approve")
def staff_approve_lyrics(track_id: str, request: Request, response: Response, payload: LyricsApproveIn = Body(default=LyricsApproveIn()), staff: dict = Depends(require_staff)):
    with db(write=True) as conn:
        try:
            result = approve_lyrics(conn, track_id, staff, payload.segments)
        except LyricsError as exc:
            raise HTTPException(409 if exc.code in ("lyrics_approved", "invalid_status", "master_missing") else (404 if exc.code == "track_not_found" else 422), {"code": exc.code, "message": str(exc)})
        audit("lyrics.approve", staff, "lyrics", track_id, f"Approved {result['segment_count']} lyric segments — embedded in master, re-signed, version v{result['version']}", before={"status": "DRAFT", "version": result["version"] - (1 if result.get("bumped") else 0)}, after={"status": "APPROVED", "version": result["version"], "bumped": bool(result.get("bumped"))}, conn=conn)
        lyrics = get_lyrics_admin(conn, track_id)
        card = serialize_track(conn, one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,)), staff=True, detail=True)
    return {"ok": True, "result": result, "lyrics": lyrics, "track": card}


@router.post("/lyrics/{track_id}/unpublish")
def staff_unpublish_lyrics(track_id: str, request: Request, response: Response, staff: dict = Depends(require_staff)):
    with db(write=True) as conn:
        try:
            result = unpublish_lyrics(conn, track_id, staff)
        except LyricsError as exc:
            raise HTTPException(409 if exc.code == "not_approved" else 404, {"code": exc.code, "message": str(exc)})
        audit("lyrics.unpublish", staff, "lyrics", track_id, f"Unpublished approved lyrics to draft; removed from master and re-signed at v{result['version']}", before={"status": "APPROVED"}, after={"status": "DRAFT", "version": result["version"], "bumped": bool(result.get("bumped"))}, conn=conn)
        lyrics = get_lyrics_admin(conn, track_id)
        card = serialize_track(conn, one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,)), staff=True, detail=True)
    return {"ok": True, "result": result, "lyrics": lyrics, "track": card}


@router.delete("/lyrics/{track_id}")
def staff_delete_lyrics(track_id: str, request: Request, response: Response, staff: dict = Depends(require_staff)):
    with db(write=True) as conn:
        try:
            result = delete_lyrics(conn, track_id, staff)
        except LyricsError as exc:
            raise HTTPException(404 if exc.code == "not_found" else 409, {"code": exc.code, "message": str(exc)})
        audit("lyrics.delete", staff, "lyrics", track_id, f"Deleted lyrics; version v{result.get('version')}", before={"deleted": False}, after=result, conn=conn)
        card = serialize_track(conn, one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,)), staff=True, detail=True)
    return {"ok": True, "result": result, "lyrics": None, "track": card}


# ---------------------------------------------------------------------------
# Metadata correction requests (staff review)
# ---------------------------------------------------------------------------
def _staff_correction_detail(conn, c: dict) -> dict:
    from .public import _correction_view
    out = _correction_view(conn, c, include_evidence=False)
    if c.get("evidence_path"):
        out["evidence_url"] = f"/api/staff/corrections/{c['id']}/evidence"
    track = one(conn, "SELECT * FROM tracks WHERE id = ?", (c["track_id"],))
    if track:
        current = _current_payload(conn, track)
        place = one(conn, "SELECT * FROM places WHERE id = ?", (track.get("place_id"),)) if track.get("place_id") else None
        current["performer_names"] = [
            r["name_ar"]
            for r in rows(
                conn,
                "SELECT p.name_ar FROM track_performers tp JOIN performers p ON p.id = tp.performer_id WHERE tp.track_id = ? ORDER BY tp.position, p.name_ar",
                (track["id"],),
            )
        ]
        current["place_name"] = place_display(place)
        out["track_state"] = {"status": track["status"], "version": track["version"], "current": current}
    else:
        out["track_state"] = None
    out["submitter"] = one(conn, "SELECT id, email, name, role FROM users WHERE id = ?", (c["user_id"],)) if c.get("user_id") else None
    return out


@router.get("/corrections")
def staff_list_corrections(request: Request, response: Response, staff: dict = Depends(require_staff)):
    status_filter = (request.query_params.get("status") or "PENDING").upper()
    if status_filter not in ("PENDING", "APPROVED", "REJECTED", "ALL"):
        status_filter = "PENDING"
    try:
        page = max(1, int(request.query_params.get("page") or 1))
        per_page = max(1, min(100, int(request.query_params.get("per_page") or 20)))
    except ValueError:
        page, per_page = 1, 20
    conn = connect()
    try:
        where = "1=1"
        params: list = []
        if status_filter != "ALL":
            where += " AND c.status = ?"
            params.append(status_filter)
        total = one(conn, f"SELECT COUNT(*) AS c FROM corrections c WHERE {where}", params)["c"]
        order = "ASC" if status_filter == "PENDING" else "DESC"
        cs = rows(conn, f"SELECT c.* FROM corrections c WHERE {where} ORDER BY c.created_at {order}, c.id LIMIT ? OFFSET ?", params + [per_page, (page - 1) * per_page])
        counts = {r["status"]: int(r["c"]) for r in rows(conn, "SELECT status, COUNT(*) AS c FROM corrections GROUP BY status")}
        return {
            "items": [_staff_correction_detail(conn, c) for c in cs],
            "total": int(total), "page": page, "per_page": per_page, "pages": max(1, (int(total) + per_page - 1) // per_page), "counts": counts, "status": status_filter,
        }
    finally:
        conn.close()


@router.get("/corrections/{correction_id}")
def staff_get_correction(correction_id: str, request: Request, response: Response, staff: dict = Depends(require_staff)):
    conn = connect()
    try:
        c = one(conn, "SELECT * FROM corrections WHERE id = ?", (correction_id,))
        if not c:
            raise HTTPException(404, {"code": "correction_not_found", "message": "Correction request not found."})
        return {"correction": _staff_correction_detail(conn, c)}
    finally:
        conn.close()


@router.get("/corrections/{correction_id}/evidence")
def staff_correction_evidence(correction_id: str, request: Request, response: Response, staff: dict = Depends(require_staff)):
    conn = connect()
    try:
        c = one(conn, "SELECT * FROM corrections WHERE id = ?", (correction_id,))
        if not c:
            raise HTTPException(404, {"code": "correction_not_found", "message": "Correction request not found."})
        path = _abs(c.get("evidence_path"))
        if not path or not path.exists():
            raise HTTPException(404, {"code": "evidence_not_found", "message": "No evidence file."})
        return FileResponse(str(path), media_type=c.get("evidence_mime") or "application/octet-stream", filename=c.get("evidence_filename") or "evidence", headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})
    finally:
        conn.close()


class CorrectionDecisionIn(BaseModel):
    note: str | None = None
    fields: dict[str, Any] | None = None


@router.post("/corrections/{correction_id}/approve")
def staff_approve_correction(correction_id: str, request: Request, response: Response, payload: CorrectionDecisionIn = Body(default=CorrectionDecisionIn()), staff: dict = Depends(require_staff)):
    note = clean_multiline(payload.note or "", 2000) or "تم تطبيق التصحيح المعتمد."
    with db(write=True) as conn:
        c = one(conn, "SELECT * FROM corrections WHERE id = ?", (correction_id,))
        if not c:
            raise HTTPException(404, {"code": "correction_not_found", "message": "Correction request not found."})
        if c["status"] != "PENDING":
            raise HTTPException(409, {"code": "correction_not_pending", "message": "This correction request has already been reviewed."})
        track = one(conn, "SELECT * FROM tracks WHERE id = ?", (c["track_id"],))
        if not track:
            raise HTTPException(409, {"code": "track_missing", "message": "The target recording no longer exists."})
        apply_fields = payload.fields if isinstance(payload.fields, dict) and payload.fields else pj(c.get("proposed_json"), {})
        apply_fields = {k: v for k, v in apply_fields.items() if k in EDIT_KEYS}
        if not apply_fields:
            raise HTTPException(400, {"code": "empty_proposed", "message": "No supported metadata fields were proposed."})
        cur_payload = _current_payload(conn, track)
        merged = _merge_payload(cur_payload, apply_fields)
        try:
            resolved = resolve_track_payload(conn, merged, current=track)
        except TrackValidationError as exc:
            raise HTTPException(422, {"code": exc.code, "message": str(exc)})
        before = {**_meta_snapshot(track), "version": track["version"]}
        change = apply_metadata_update(conn, track["id"], resolved, staff, change_kind="correction_approved", summary=f"Approved metadata correction {correction_id} — re-signed")
        index_track(conn, track["id"])
        now = now_iso()
        conn.execute("UPDATE corrections SET status = 'APPROVED', reviewed_by = ?, reviewed_at = ?, review_note = ?, updated_at = ? WHERE id = ?", (staff["id"], now, note, now, correction_id))
        conn.execute("INSERT INTO correction_events(correction_id, actor_id, actor_label, actor_role, action, note, created_at) VALUES (?,?,?,?,?,?,?)", (correction_id, staff["id"], staff["email"], staff["role"], "approved", note + (f" | applied: {', '.join(sorted(apply_fields.keys()))}"), now))
        after_track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track["id"],))
        audit("correction.approve", staff, "correction", correction_id, f"Approved metadata correction for track {track['id']} — now v{change.get('version')}", before=before, after={**_meta_snapshot(after_track, resolved), "version": change.get("version"), "bumped": bool(change.get("bumped"))}, conn=conn)
        # Notify submitter (in-app + email/SMS for registered; email/SMS for guests with contact).
        if c.get("user_id"):
            locale = scalar(conn, "SELECT locale FROM users WHERE id = ?", (c["user_id"],), default="ar") or "ar"
            create_notification(conn, c["user_id"], "correction_approved", "تم اعتماد طلب التصحيح", "Your correction request was approved",
                                f"اعتمد فريق المراجعة تصحيحك على «{after_track['title']}». {note}", f"The review team approved your correction for “{after_track['title']}”. {note}", f"/{locale}/tracks/{after_track['id']}")
        else:
            queue_contact_message(conn, email=c.get("contact_email"), phone=c.get("contact_phone"), subject="Tahbeer — correction approved / تم اعتماد التصحيح", body=f"تم اعتماد طلب التصحيح الخاص بك على «{after_track['title']}».\n\n{note}\n\nYour metadata correction for “{after_track['title']}” was approved.\n\n{note}")
        fresh_c = one(conn, "SELECT * FROM corrections WHERE id = ?", (correction_id,))
        detail = _staff_correction_detail(conn, fresh_c)
        card = serialize_track(conn, after_track, staff=True, detail=True)
    deliver_outbox_best_effort()
    return {"ok": True, "correction": detail, "track": card, "change": change}


@router.post("/corrections/{correction_id}/reject")
def staff_reject_correction(correction_id: str, request: Request, response: Response, payload: CorrectionDecisionIn = Body(default=CorrectionDecisionIn()), staff: dict = Depends(require_staff)):
    note = clean_multiline(payload.note or "", 2000)
    if len(note) < 2:
        raise HTTPException(400, {"code": "note_required", "message": "A note explaining the rejection is required."})
    with db(write=True) as conn:
        c = one(conn, "SELECT * FROM corrections WHERE id = ?", (correction_id,))
        if not c:
            raise HTTPException(404, {"code": "correction_not_found", "message": "Correction request not found."})
        if c["status"] != "PENDING":
            raise HTTPException(409, {"code": "correction_not_pending", "message": "This correction request has already been reviewed."})
        now = now_iso()
        conn.execute("UPDATE corrections SET status = 'REJECTED', reviewed_by = ?, reviewed_at = ?, review_note = ?, updated_at = ? WHERE id = ?", (staff["id"], now, note, now, correction_id))
        conn.execute("INSERT INTO correction_events(correction_id, actor_id, actor_label, actor_role, action, note, created_at) VALUES (?,?,?,?,?,?,?)", (correction_id, staff["id"], staff["email"], staff["role"], "rejected", note, now))
        track = one(conn, "SELECT id, title FROM tracks WHERE id = ?", (c["track_id"],))
        audit("correction.reject", staff, "correction", correction_id, f"Rejected metadata correction: {note[:160]}", before={"status": "PENDING"}, after={"status": "REJECTED", "note": note}, conn=conn)
        if c.get("user_id"):
            locale = scalar(conn, "SELECT locale FROM users WHERE id = ?", (c["user_id"],), default="ar") or "ar"
            create_notification(conn, c["user_id"], "correction_rejected", "لم يُعتمد طلب التصحيح", "Your correction request was not approved",
                                f"لم يعتمد فريق المراجعة تصحيحك على «{track['title'] if track else ''}». {note}", f"The review team did not approve your correction for “{track['title'] if track else ''}”. {note}", f"/{locale}/corrections")
        else:
            queue_contact_message(conn, email=c.get("contact_email"), phone=c.get("contact_phone"), subject="Tahbeer — correction update / تحديث طلب التصحيح", body=f"لم يُعتمد طلب التصحيح الخاص بك على «{track['title'] if track else ''}».\n\n{note}\n\nYour metadata correction for “{track['title'] if track else ''}” was not approved.\n\n{note}")
        detail = _staff_correction_detail(conn, one(conn, "SELECT * FROM corrections WHERE id = ?", (correction_id,)))
    deliver_outbox_best_effort()
    return {"ok": True, "correction": detail, "status": "REJECTED"}


# ---------------------------------------------------------------------------
# Direct add (single file, publishes at v1 after processing)
# ---------------------------------------------------------------------------
async def _store_upload_file(file: UploadFile, dest: Path, max_bytes: int) -> int:
    total = 0
    with open(dest, "wb") as out:
        while True:
            chunk = await file.read(1024 * 1024)
            if not chunk:
                break
            total += len(chunk)
            if total > max_bytes:
                raise HTTPException(413, {"code": "file_too_large", "message": f"Audio file exceeds {max_bytes // (1024 * 1024)} MB."})
            out.write(chunk)
    if total == 0:
        raise HTTPException(400, {"code": "empty_file", "message": "Audio file is empty."})
    return total


@router.post("/direct-add")
async def staff_direct_add(
    request: Request,
    response: Response,
    audio: UploadFile = File(...),
    payload_json: str = Form("{}"),
    artwork: UploadFile | None = File(None),
    staff: dict = Depends(require_staff),
):
    try:
        raw_payload = json.loads(payload_json or "{}")
        if not isinstance(raw_payload, dict):
            raise ValueError
    except (ValueError, TypeError):
        raise HTTPException(400, {"code": "invalid_payload", "message": "payload_json must be a JSON object."})
    canon = {k: v for k, v in raw_payload.items() if k in EDIT_KEYS}
    remote_url = clean_str(raw_payload.get("artwork_remote_url") or "", 500)
    auto_lyrics = 0 if raw_payload.get("auto_lyrics") is False else 1
    remote_bytes = None
    if remote_url:
        try:
            remote_bytes, _mime, _src = fetch_remote_artwork(remote_url)
        except ValueError as exc:
            raise HTTPException(400, {"code": "artwork_fetch_failed", "message": str(exc)})
    upload_id = "da-" + new_id(10)
    q_dir = settings.storage_dir / "quarantine" / upload_id
    q_dir.mkdir(parents=True, exist_ok=True)
    try:
        tmp_path = q_dir / "original.upload"
        total = await _store_upload_file(audio, tmp_path, settings.max_upload_mb * 1024 * 1024)
        try:
            probe = probe_audio(tmp_path, audio.filename or "")
        except ValueError as exc:
            raise HTTPException(415, {"code": "unsupported_audio", "message": str(exc)})
        final_audio = q_dir / f"original.{probe['extension']}"
        os.replace(tmp_path, final_audio)
        audio_rel = str(final_audio.relative_to(settings.data_dir)).replace("\\", "/")
        original_tags = snapshot_original_tags(final_audio, probe["engine"])
        art_bytes = None
        art_mime = None
        art_source = None
        if remote_bytes is not None:
            art_bytes, art_source = remote_bytes, remote_url
        elif artwork is not None and artwork.filename:
            art_bytes = await artwork.read(settings.max_artwork_bytes + 1)
            if len(art_bytes) > settings.max_artwork_bytes:
                raise HTTPException(413, {"code": "artwork_too_large", "message": "Artwork exceeds 5 MB."})
            try:
                art_mime, _ext = validate_artwork_bytes(art_bytes)
            except ValueError as exc:
                raise HTTPException(400, {"code": "invalid_artwork", "message": str(exc)})
        with db(write=True) as conn:
            try:
                resolved = resolve_track_payload(conn, canon, None)
            except TrackValidationError as exc:
                raise HTTPException(422, {"code": exc.code, "message": str(exc)})
            now = now_iso()
            conn.execute(
                """INSERT INTO upload_requests(id, user_id, title, genre_id, performer_ids_json, place_id, recording_year, recording_month, recording_day,
                       recording_precision, lyricists_json, hadith_book, original_filename, file_path, file_size, real_format, status, analysis_status,
                       reviewed_by, reviewed_at, created_at, updated_at)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    upload_id, staff["id"], resolved["title"], resolved["genre_id"], j(resolved["performer_ids"]), resolved["place_id"],
                    resolved["recording_year"], resolved["recording_month"], resolved["recording_day"], resolved["recording_precision"],
                    j(resolved["lyricists"]), resolved["hadith_book"], clean_str(audio.filename or "direct-add", 200), audio_rel, final_audio.stat().st_size,
                    probe["engine"], "APPROVED", "READY", staff["id"], now, now, now,
                ),
            )
            track_id = new_id(8)
            while one(conn, "SELECT id FROM tracks WHERE id = ?", (track_id,)):
                track_id = new_id(8)
            create_track_row(
                conn, resolved, track_id=track_id, status="PROCESSING", version=1, created_by=staff["id"], upload_id=upload_id,
                original_tags=original_tags, probe=probe, suggestions={"source": "direct_add"}, auto_lyrics=auto_lyrics,
            )
            if art_bytes is not None:
                persist_artwork_only(conn, one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,)), art_bytes, source_url=art_source)
            conn.execute("UPDATE upload_requests SET track_id = ? WHERE id = ?", (track_id, upload_id))
            enqueue_job(conn, "process_track", {"track_id": track_id}, max_attempts=1)
            audit("track.direct_add", staff, "track", track_id, f"Direct-add «{resolved['title']}» queued for processing at version 1", after={**_meta_snapshot(one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,)), resolved), "version": 1}, conn=conn)
            card = serialize_track(conn, one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,)), staff=True, detail=True)
        return {"ok": True, "track_id": track_id, "version": 1, "upload_id": upload_id, "track": card}
    except HTTPException:
        shutil.rmtree(q_dir, ignore_errors=True)
        raise
    except Exception as exc:
        log.exception("direct-add failed: %s", exc)
        shutil.rmtree(q_dir, ignore_errors=True)
        raise HTTPException(500, {"code": "direct_add_failed", "message": "Direct-add could not be completed."})


# ---------------------------------------------------------------------------
# Batch add (reviewer: up to 50 files; admin: unlimited; lyrics off)
# ---------------------------------------------------------------------------
def _derive_batch_payload(conn, fields: dict) -> tuple[dict | None, str | None]:
    """Derive metadata payload from a tagged master. Genre and maqamat must
    match the taxonomy exactly; performers and places are resolved
    find-or-create later in resolve_track_payload; riwaya defaults to Hafs
    when omitted; quran_refs/subtitle and Hadith book/chapter sets are
    optional."""
    title = clean_str(fields.get("title") or "", 400)
    if not title:
        return None, "missing_title_tag"
    genre_name = clean_str(fields.get("genre") or "", 120)
    genre = one(conn, "SELECT * FROM genres WHERE lower(name_ar) = lower(?)", (genre_name,)) if genre_name else None
    if not genre:
        return None, "genre_not_in_taxonomy"
    root = genre_root_id(conn, genre["id"])
    payload: dict[str, Any] = {"title": title, "genre_id": genre["id"], "place_id": None, "maqamat": [], "lyricists": []}
    location_category_name = re.sub(r"\s+", " ", clean_str(fields.get("location_category") or "", 120)).strip()
    if location_category_name:
        payload["location_category"] = location_category_name

    performer_names: list[str] = []
    seen_performers: set[str] = set()
    for name in fields.get("performers") or []:
        nm = re.sub(r"\s+", " ", clean_str(name, 160)).strip()
        if not nm:
            continue
        key = nm.casefold()
        if key in seen_performers:
            continue
        seen_performers.add(key)
        performer_names.append(nm)
    if len(performer_names) > 20:
        return None, "too_many_performers"
    if performer_names:
        payload["performer_names"] = performer_names

    place_text = re.sub(r"\s+", " ", clean_str(fields.get("place") or "", 400)).strip()
    if place_text:
        # Free-text place names are resolved find-or-create on save.
        payload["place_name"] = place_text

    for m in fields.get("maqamat") or []:
        mn = clean_str(m, 40)
        if mn not in APPROVED_MAQAMAT:
            return None, f"maqam_not_approved:{mn}"
        if mn not in payload["maqamat"]:
            payload["maqamat"].append(mn)

    raw_date = clean_str(fields.get("recording_date") or "", 10)
    if raw_date:
        m = re.match(r"^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$", raw_date)
        if not m:
            return None, "invalid_recording_date"
        try:
            y, mo, d, _prec, _ds = normalize_recording_date(int(m.group(1)), int(m.group(2)) if m.group(2) else None, int(m.group(3)) if m.group(3) else None, None)
            payload.update({"recording_year": y, "recording_month": mo, "recording_day": d, "recording_precision": _prec})
        except ValueError as exc:
            return None, f"invalid_recording_date:{exc}"

    subtitle = clean_str(fields.get("subtitle") or "", 500)
    conductor = clean_str(fields.get("riwaya_conductor") or "", 300)
    lyricists = [clean_str(x, 120) for x in (fields.get("lyricists") or []) if clean_str(x, 120)]
    if root == "recitations":
        if conductor:
            r = one(conn, "SELECT id, name_ar FROM riwayat WHERE lower(name_ar) = lower(?) OR lower(id) = lower(?)", (conductor, conductor))
            if not r:
                return None, "riwaya_not_found"
            payload["riwaya_id"] = r["id"]
        else:
            payload["riwaya_id"] = "hafs"
        if subtitle:
            surahs = rows(conn, "SELECT * FROM quran_surahs")
            refs = parse_quran_subtitle(subtitle, surahs)
            if not refs:
                return None, "quran_subtitle_not_parseable"
            payload["quran_refs"] = refs
        else:
            payload["quran_refs"] = []
    elif root == "hadith":
        refs: list[dict] = []
        if subtitle:
            refs = parse_hadith_subtitle(subtitle)
            if not refs:
                return None, "hadith_subtitle_not_parseable"
        if conductor:
            entries = rows(conn, "SELECT he.chapter_ar, he.number FROM hadith_entries he JOIN hadith_corpora hc ON hc.id = he.corpus_id WHERE hc.enabled = 1 AND lower(he.book_ar) = lower(?)", (conductor,))
            if not entries:
                return None, "hadith_book_not_in_corpora"
            by_chapter: dict[str, set[int]] = {}
            for e in entries:
                by_chapter.setdefault(e["chapter_ar"], set()).add(int(e["number"]))
            for ref in refs:
                if ref["chapter"] not in by_chapter:
                    return None, f"hadith_chapter_not_found:{ref['chapter']}"
                for n in ref.get("numbers") or []:
                    if int(n) not in by_chapter[ref["chapter"]]:
                        return None, f"hadith_number_not_found:{ref['chapter']}:{n}"
            payload["hadith_book"] = conductor
        payload["hadith_refs"] = refs
    elif root in ("nasheeds", "hidaa"):
        payload["lyricists"] = lyricists[:10]
    return payload, None


@router.post("/batch-add")
async def staff_batch_add(
    request: Request,
    response: Response,
    files: list[UploadFile] = File(...),
    staff: dict = Depends(require_staff),
):
    if not files:
        raise HTTPException(400, {"code": "no_files", "message": "Choose at least one audio file."})
    is_admin = staff.get("role") == "ADMIN"
    if not is_admin and len(files) > settings.max_batch_files:
        raise HTTPException(400, {"code": "too_many_files", "message": f"Batch-add accepts up to {settings.max_batch_files} files at once."})
    results: list[dict] = []
    succeeded = 0
    for f in files:
        original_name = clean_str(f.filename or "audio", 200)
        upload_id = "ba-" + new_id(10)
        q_dir = settings.storage_dir / "quarantine" / upload_id
        q_dir.mkdir(parents=True, exist_ok=True)
        try:
            tmp = q_dir / "original.upload"
            total = await _store_upload_file(f, tmp, settings.max_upload_mb * 1024 * 1024)
            try:
                probe = probe_audio(tmp, original_name)
            except ValueError as exc:
                raise RuntimeError(f"unsupported_audio: {exc}")
            final = q_dir / f"original.{probe['extension']}"
            os.replace(tmp, final)
            rf = read_tags_and_provenance(final, engine=probe["engine"], format_name=probe["format_name"])
            if not rf.readable:
                raise RuntimeError("unreadable_tags")
            with db() as conn:
                payload, err = _derive_batch_payload(conn, rf.fields)
            if err or payload is None:
                raise RuntimeError(err or "tag_derivation_failed")
            art_bytes = rf.fields.get("artwork_bytes")
            if art_bytes:
                try:
                    validate_artwork_bytes(bytes(art_bytes))
                except ValueError:
                    art_bytes = None  # Ignore malformed artwork; embedded metadata still processes without it.
            audio_rel = str(final.relative_to(settings.data_dir)).replace("\\", "/")
            orig_tags = snapshot_original_tags(final, probe["engine"])
            with db(write=True) as conn:
                resolved = resolve_track_payload(conn, payload, None)
                now = now_iso()
                conn.execute(
                    """INSERT INTO upload_requests(id, user_id, title, genre_id, performer_ids_json, place_id, recording_year, recording_month, recording_day,
                           recording_precision, lyricists_json, hadith_book, original_filename, file_path, file_size, real_format, status, analysis_status,
                           reviewed_by, reviewed_at, created_at, updated_at)
                       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (
                        upload_id, staff["id"], resolved["title"], resolved["genre_id"], j(resolved["performer_ids"]), resolved["place_id"],
                        resolved["recording_year"], resolved["recording_month"], resolved["recording_day"], resolved["recording_precision"],
                        j(resolved["lyricists"]), resolved["hadith_book"], original_name, audio_rel, total, probe["engine"], "APPROVED", "READY", staff["id"], now, now, now,
                    ),
                )
                track_id = new_id(8)
                while one(conn, "SELECT id FROM tracks WHERE id = ?", (track_id,)):
                    track_id = new_id(8)
                create_track_row(
                    conn, resolved, track_id=track_id, status="PROCESSING", version=1, created_by=staff["id"], upload_id=upload_id,
                    original_tags=orig_tags, probe=probe, suggestions={"source": "batch_add", "embedded_tags": {k: rf.fields.get(k) for k in ("title", "performers", "place", "location_category", "maqamat", "lyricists", "genre", "recording_date", "subtitle", "riwaya_conductor")}}, auto_lyrics=0,
                )
                if art_bytes:
                    persist_artwork_only(conn, one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,)), bytes(art_bytes))
                conn.execute("UPDATE upload_requests SET track_id = ? WHERE id = ?", (track_id, upload_id))
                enqueue_job(conn, "process_track", {"track_id": track_id}, max_attempts=1)
                audit("track.batch_add", staff, "track", track_id, f"Batch-add «{resolved['title']}» from {original_name} at version 1 (lyrics disabled)", after={"version": 1, "auto_lyrics": 0, "source_file": original_name}, conn=conn)
            results.append({"filename": original_name, "ok": True, "track_id": track_id, "title": payload.get("title"), "version": 1, "lyrics_enabled": False})
            succeeded += 1
        except HTTPException as exc:
            shutil.rmtree(q_dir, ignore_errors=True)
            msg = exc.detail.get("message") if isinstance(exc.detail, dict) else str(exc.detail)
            results.append({"filename": original_name, "ok": False, "error": msg})
        except TrackValidationError as exc:
            shutil.rmtree(q_dir, ignore_errors=True)
            results.append({"filename": original_name, "ok": False, "error": str(exc)})
        except Exception as exc:
            shutil.rmtree(q_dir, ignore_errors=True)
            results.append({"filename": original_name, "ok": False, "error": str(exc)[:240]})
    with db(write=True) as conn:
        audit("track.batch_add_summary", staff, "catalog", None, f"Batch-add processed {len(files)} files: {succeeded} accepted, {len(files) - succeeded} rejected", after={"accepted": succeeded, "rejected": len(files) - succeeded}, conn=conn)
    return {"ok": True, "total": len(files), "accepted": succeeded, "rejected": len(files) - succeeded, "lyrics_enabled": False, "results": results}
