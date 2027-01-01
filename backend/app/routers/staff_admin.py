"""Staff console API — Administrator-only operations: feedback, curated
sections, genre taxonomy, performers, places & location categories, users and
safeguards, analytics/export, error reports, audit trail, recommendation
controls, Hadith reference corpora and system settings."""
from __future__ import annotations

import csv
import io
import json
import logging
import os
import re
import shutil
from datetime import timedelta
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Body, Depends, File, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from pydantic import BaseModel

from ..analytics import analytics_csv, analytics_summary, run_retention_cleanup
from ..config import settings
from ..db import audit, connect, db, get_setting, j, new_id, now_iso, one, pj, rows, scalar, set_setting
from ..jobs import enqueue_job, enqueue_job_best_effort
from ..media import validate_artwork_bytes, fetch_remote_artwork
from ..search import index_track, remove_from_index
from ..notifications import create_notification, queue_contact_message, send_auth_email
from ..security import hash_password, hash_token, public_user_dict, random_token, require_admin, revoke_user_sessions, validate_password_strength
from ..serializers import serialize_track
from ..table_filters import date_bounds_sql, number_sql, text_match_sql, wants_ids
from ..tagging import public_key_info
from ..track_service import (
    APPROVED_MAQAMAT,
    TrackValidationError,
    _master_abs,
    build_signed_fields,
    finalize_signed_change,
    genre_descendants,
    genre_root_id,
    invalidate_download_copies,
    refresh_genre_paths,
    resolve_track_payload,
)
from ..utils import clean_multiline, clean_str, format_hadith_subtitle, format_quran_subtitle, is_valid_email, iso, new_id as _nid, normalize_quran_refs, now_utc, parse_iso, place_display, place_display_en, strip_diacritics
from .staff_content import deliver_outbox_best_effort

log = logging.getLogger("tahbeer.admin")
router = APIRouter(prefix="/api/staff", tags=["admin"])


def _performer_letter(name: str) -> str:
    tokens = (name or "").split()
    honorifics = {"الشيخ", "المنشد", "القارئ", "الحاج", "الدكتور", "المهندس"}
    idx = 0
    while idx < len(tokens) - 1 and tokens[idx] in honorifics:
        idx += 1
    word = strip_diacritics(tokens[idx]) if tokens else ""
    if word.startswith("ال") and len(word) > 2:
        word = word[2:]
    if word[:1] in ("أ", "إ", "آ", "ٱ"):
        word = "ا" + word[1:]
    return word[:1] or "ا"


def _capture_old_fields(conn, track_ids: list[str]) -> dict[str, dict]:
    out: dict[str, dict] = {}
    for tid in track_ids:
        track = one(conn, "SELECT * FROM tracks WHERE id = ?", (tid,))
        if not track or track["status"] not in ("READY", "DRAFT"):
            continue
        master = _master_abs(track.get("master_path"))
        if not master or not master.exists() or not track.get("content_fingerprint"):
            continue
        out[tid] = build_signed_fields(conn, tid)
    return out


def _resign_captured(conn, old_fields: dict[str, dict], admin: dict, change_kind: str, summary: str) -> list[dict]:
    results: list[dict] = []
    for tid, old in old_fields.items():
        res = finalize_signed_change(conn, tid, old, admin, change_kind=change_kind, summary=summary)
        track = one(conn, "SELECT * FROM tracks WHERE id = ?", (tid,))
        if track:
            index_track(conn, tid)
        results.append({"track_id": tid, "bumped": bool(res.get("bumped")), "version": res.get("version")})
    return results


# ===========================================================================
# Feedback responses
# ===========================================================================
def _feedback_admin_view(r: dict) -> dict:
    return {
        "id": r["id"], "kind": r["kind"], "title": r["title"], "content": r["content"], "status": r["status"],
        "contact_email": r.get("contact_email"), "contact_phone": r.get("contact_phone"), "user_id": r.get("user_id"),
        "admin_response": r.get("admin_response"), "responded_by": r.get("responded_by"), "responded_at": r.get("responded_at"),
        "created_at": r["created_at"], "updated_at": r["updated_at"], "submitter": r.get("submitter_name") or r.get("submitter_email"),
    }


@router.get("/feedback")
def admin_list_feedback(request: Request, response: Response, admin: dict = Depends(require_admin)):
    status_filter = (request.query_params.get("status") or "ALL").upper()
    if status_filter not in ("ALL", "NEW", "IN_REVIEW", "RESOLVED", "CLOSED"):
        status_filter = "ALL"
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
            where += " AND f.status = ?"
            params.append(status_filter)
        total = one(conn, f"SELECT COUNT(*) AS c FROM feedback f WHERE {where}", params)["c"]
        items = rows(
            conn,
            f"SELECT f.*, u.email AS submitter_email, u.name AS submitter_name FROM feedback f LEFT JOIN users u ON u.id = f.user_id WHERE {where} ORDER BY f.created_at DESC, f.id DESC LIMIT ? OFFSET ?",
            params + [per_page, (page - 1) * per_page],
        )
        counts = {r["status"]: int(r["c"]) for r in rows(conn, "SELECT status, COUNT(*) AS c FROM feedback GROUP BY status")}
        return {"items": [_feedback_admin_view(r) for r in items], "total": int(total), "page": page, "per_page": per_page, "pages": max(1, (int(total) + per_page - 1) // per_page), "counts": counts, "status": status_filter}
    finally:
        conn.close()


class FeedbackRespondIn(BaseModel):
    response: str
    status: str | None = None


@router.post("/feedback/{feedback_id}/respond")
def admin_respond_feedback(feedback_id: str, payload: FeedbackRespondIn, request: Request, response: Response, admin: dict = Depends(require_admin)):
    text = clean_multiline(payload.response, 4000)
    if len(text) < 2:
        raise HTTPException(400, {"code": "response_required", "message": "A response is required."})
    status_new = (payload.status or "RESOLVED").upper()
    if status_new not in ("NEW", "IN_REVIEW", "RESOLVED", "CLOSED"):
        raise HTTPException(400, {"code": "invalid_status", "message": "Unsupported feedback status."})
    with db(write=True) as conn:
        fb = one(conn, "SELECT * FROM feedback WHERE id = ?", (feedback_id,))
        if not fb:
            raise HTTPException(404, {"code": "feedback_not_found", "message": "Feedback not found."})
        now = now_iso()
        conn.execute("UPDATE feedback SET admin_response = ?, status = ?, responded_by = ?, responded_at = ?, updated_at = ? WHERE id = ?", (text, status_new, admin["id"], now, now, feedback_id))
        audit("feedback.respond", admin, "feedback", feedback_id, f"Responded to feedback «{fb['title']}» ({fb['status']} → {status_new})", before={"status": fb["status"]}, after={"status": status_new, "response": text}, conn=conn)
        if fb.get("user_id"):
            user = one(conn, "SELECT id, locale FROM users WHERE id = ?", (fb["user_id"],))
            loc = (user or {}).get("locale") or "ar"
            create_notification(conn, fb["user_id"], "feedback_response", "ردّ فريق تحبير على ملاحظتك", "Tahbeer team responded to your feedback",
                                f"بخصوص «{fb['title']}»: {text}", f"Regarding “{fb['title']}”: {text}", f"/{loc}/feedback")
        else:
            queue_contact_message(conn, email=fb.get("contact_email"), phone=fb.get("contact_phone"), subject="Tahbeer — feedback response / رد على ملاحظتك",
                                  body=f"بخصوص «{fb['title']}»:\n{text}\n\nRegarding “{fb['title']}”:\n{text}")
        row = one(conn, "SELECT f.*, u.email AS submitter_email, u.name AS submitter_name FROM feedback f LEFT JOIN users u ON u.id = f.user_id WHERE f.id = ?", (feedback_id,))
    deliver_outbox_best_effort()
    return {"ok": True, "feedback": _feedback_admin_view(row)}


# ===========================================================================
# Curated sections
# ===========================================================================
SECTION_KINDS = {"editors_picks", "hijri_seasonal", "collection"}


def _parse_dt(value: Any) -> str | None:
    if value in (None, ""):
        return None
    s = str(value).strip()
    dt = parse_iso(s) or parse_iso(s + "T00:00:00Z")
    if not dt:
        raise HTTPException(400, {"code": "invalid_datetime", "message": "Activation dates must be ISO-8601 datetimes."})
    return iso(dt)


def _section_admin(conn, s: dict) -> dict:
    items = rows(conn, "SELECT csi.track_id, csi.position, csi.note_ar, csi.note_en, t.title, t.status, t.slug, t.artwork_path FROM curated_section_items csi JOIN tracks t ON t.id = csi.track_id WHERE csi.section_id = ? ORDER BY csi.position, csi.track_id", (s["id"],))
    return {
        "id": s["id"], "name_ar": s["name_ar"], "name_en": s.get("name_en") or "", "description_ar": s.get("description_ar") or "", "description_en": s.get("description_en") or "",
        "kind": s["kind"], "starts_at": s.get("starts_at"), "ends_at": s.get("ends_at"), "is_active": bool(s["is_active"]), "position": s["position"],
        "created_at": s["created_at"], "updated_at": s["updated_at"],
        "items": [
            {"track_id": it["track_id"], "title": it["title"], "status": it["status"], "slug": it["slug"], "position": it["position"], "note_ar": it.get("note_ar"), "note_en": it.get("note_en"),
             "artwork_url": (f"/api/media/artwork/{it['track_id']}" if it.get("artwork_path") else None)}
            for it in items
        ],
    }


def _section_item_inputs(conn, raw_items: Any, max_items: int) -> list[dict]:
    if raw_items is None:
        return []
    if not isinstance(raw_items, list):
        raise HTTPException(400, {"code": "invalid_items", "message": "Items must be a list."})
    if len(raw_items) > max_items:
        raise HTTPException(400, {"code": "too_many_items", "message": f"Curated sections can hold up to {max_items} recordings."})
    out: list[dict] = []
    seen: set[str] = set()
    for raw in raw_items:
        if isinstance(raw, str):
            item = {"track_id": raw}
        elif isinstance(raw, dict):
            item = raw
        else:
            raise HTTPException(400, {"code": "invalid_item", "message": "Invalid section item."})
        tid = clean_str(item.get("track_id"), 80)
        if not tid or tid in seen:
            continue
        if not one(conn, "SELECT id FROM tracks WHERE id = ? AND status = 'READY'", (tid,)):
            raise HTTPException(400, {"code": "item_not_ready", "message": f"Recording {tid} is not a published READY track."})
        seen.add(tid)
        out.append({"track_id": tid, "note_ar": clean_str(item.get("note_ar"), 300) or None, "note_en": clean_str(item.get("note_en"), 300) or None})
    return out


def _validate_section_fields(data: dict, *, partial: bool = False) -> dict:
    out: dict = {}
    if not partial or "name_ar" in data:
        name_ar = clean_str(data.get("name_ar"), 120)
        if not name_ar:
            raise HTTPException(400, {"code": "name_required", "message": "Arabic section name is required."})
        out["name_ar"] = name_ar
    if not partial or "name_en" in data:
        out["name_en"] = clean_str(data.get("name_en"), 120) or None
    if not partial or "description_ar" in data:
        out["description_ar"] = clean_multiline(data.get("description_ar") or "", 1000)
    if not partial or "description_en" in data:
        out["description_en"] = clean_multiline(data.get("description_en") or "", 1000)
    if not partial or "kind" in data:
        kind = data.get("kind") or "editors_picks"
        if kind not in SECTION_KINDS:
            raise HTTPException(400, {"code": "invalid_kind", "message": "Section kind must be editors_picks, hijri_seasonal or collection."})
        out["kind"] = kind
    if not partial or "starts_at" in data:
        out["starts_at"] = _parse_dt(data.get("starts_at"))
    if not partial or "ends_at" in data:
        out["ends_at"] = _parse_dt(data.get("ends_at"))
    if not partial or "is_active" in data:
        out["is_active"] = 1 if data.get("is_active", True) else 0
    if not partial or "position" in data:
        try:
            out["position"] = int(data.get("position") or 0)
        except (TypeError, ValueError):
            raise HTTPException(400, {"code": "invalid_position", "message": "Position must be an integer."})
    return out


@router.get("/sections")
def admin_sections(request: Request, response: Response, admin: dict = Depends(require_admin)):
    conn = connect()
    try:
        secs = rows(conn, "SELECT * FROM curated_sections ORDER BY position, created_at")
        return {"items": [_section_admin(conn, s) for s in secs], "max_items": settings.max_section_items}
    finally:
        conn.close()


@router.post("/sections")
def admin_create_section(request: Request, response: Response, payload: dict = Body(...), admin: dict = Depends(require_admin)):
    fields = _validate_section_fields(payload, partial=False)
    if fields.get("starts_at") and fields.get("ends_at") and fields["starts_at"] >= fields["ends_at"]:
        raise HTTPException(400, {"code": "invalid_window", "message": "Activation end must be after its start."})
    with db(write=True) as conn:
        if "position" not in payload or payload.get("position") in (None, ""):
            fields["position"] = scalar(conn, "SELECT COALESCE(MAX(position), -1) + 1 FROM curated_sections", default=0)
        items = _section_item_inputs(conn, payload.get("items"), settings.max_section_items)
        sid = "sec-" + new_id(8)
        now = now_iso()
        conn.execute(
            "INSERT INTO curated_sections(id, name_ar, name_en, description_ar, description_en, kind, starts_at, ends_at, is_active, position, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            (sid, fields["name_ar"], fields["name_en"], fields["description_ar"], fields["description_en"], fields["kind"], fields["starts_at"], fields["ends_at"], fields["is_active"], fields["position"], now, now),
        )
        for pos, it in enumerate(items):
            conn.execute("INSERT INTO curated_section_items(section_id, track_id, position, note_ar, note_en) VALUES (?,?,?,?,?)", (sid, it["track_id"], pos, it["note_ar"], it["note_en"]))
        audit("section.create", admin, "curated_section", sid, f"Created curated section «{fields['name_ar']}» with {len(items)} items", after={**fields, "items": [i["track_id"] for i in items]}, conn=conn)
        sec = one(conn, "SELECT * FROM curated_sections WHERE id = ?", (sid,))
        return {"section": _section_admin(conn, sec)}


@router.patch("/sections/{section_id}")
def admin_update_section(section_id: str, request: Request, response: Response, payload: dict = Body(...), admin: dict = Depends(require_admin)):
    fields = _validate_section_fields(payload, partial=True)
    with db(write=True) as conn:
        sec = one(conn, "SELECT * FROM curated_sections WHERE id = ?", (section_id,))
        if not sec:
            raise HTTPException(404, {"code": "section_not_found", "message": "Curated section not found."})
        before = _section_admin(conn, sec)
        merged = {**sec, **fields}
        if merged.get("starts_at") and merged.get("ends_at") and merged["starts_at"] >= merged["ends_at"]:
            raise HTTPException(400, {"code": "invalid_window", "message": "Activation end must be after its start."})
        if "items" in payload:
            items = _section_item_inputs(conn, payload.get("items"), settings.max_section_items)
        else:
            items = None
        if fields:
            sets = ", ".join(f"{k} = ?" for k in fields)
            conn.execute(f"UPDATE curated_sections SET {sets}, updated_at = ? WHERE id = ?", list(fields.values()) + [now_iso(), section_id])
        else:
            conn.execute("UPDATE curated_sections SET updated_at = ? WHERE id = ?", (now_iso(), section_id))
        if items is not None:
            conn.execute("DELETE FROM curated_section_items WHERE section_id = ?", (section_id,))
            for pos, it in enumerate(items):
                conn.execute("INSERT INTO curated_section_items(section_id, track_id, position, note_ar, note_en) VALUES (?,?,?,?,?)", (section_id, it["track_id"], pos, it["note_ar"], it["note_en"]))
        sec2 = one(conn, "SELECT * FROM curated_sections WHERE id = ?", (section_id,))
        after = _section_admin(conn, sec2)
        audit("section.update", admin, "curated_section", section_id, f"Updated curated section «{after['name_ar']}»", before=before, after=after, conn=conn)
        return {"section": after}


@router.delete("/sections/{section_id}")
def admin_delete_section(section_id: str, request: Request, response: Response, admin: dict = Depends(require_admin)):
    with db(write=True) as conn:
        sec = one(conn, "SELECT * FROM curated_sections WHERE id = ?", (section_id,))
        if not sec:
            raise HTTPException(404, {"code": "section_not_found", "message": "Curated section not found."})
        before = _section_admin(conn, sec)
        conn.execute("DELETE FROM curated_sections WHERE id = ?", (section_id,))
        audit("section.delete", admin, "curated_section", section_id, f"Deleted curated section «{sec['name_ar']}»", before=before, conn=conn)
    return {"deleted": True}


# ===========================================================================
# Genre taxonomy
# ===========================================================================
def _genre_admin_list(conn) -> list[dict]:
    genres = rows(conn, "SELECT * FROM genres ORDER BY position, name_ar")
    track_counts = {r["genre_id"]: int(r["c"]) for r in rows(conn, "SELECT genre_id, COUNT(*) AS c FROM tracks GROUP BY genre_id")}
    child_counts: dict[str, int] = {}
    for g in genres:
        if g["parent_id"]:
            child_counts[g["parent_id"]] = child_counts.get(g["parent_id"], 0) + 1
    return [
        {"id": g["id"], "name_ar": g["name_ar"], "name_en": g.get("name_en") or "", "parent_id": g["parent_id"], "path_ar": g.get("path_ar") or g["name_ar"], "path_en": g.get("path_en") or g.get("name_en") or g["name_ar"], "position": g["position"], "track_count": track_counts.get(g["id"], 0), "child_count": child_counts.get(g["id"], 0), "root_id": genre_root_id(conn, g["id"])}
        for g in genres
    ]


@router.get("/taxonomy/genres")
def admin_list_genres(request: Request, response: Response, admin: dict = Depends(require_admin)):
    conn = connect()
    try:
        return {"items": _genre_admin_list(conn)}
    finally:
        conn.close()


@router.post("/taxonomy/genres")
def admin_create_genre(request: Request, response: Response, payload: dict = Body(...), admin: dict = Depends(require_admin)):
    name_ar = clean_str(payload.get("name_ar"), 100)
    name_en = clean_str(payload.get("name_en"), 100) or None
    parent_id = clean_str(payload.get("parent_id"), 80) or None
    if not name_ar:
        raise HTTPException(400, {"code": "name_required", "message": "Arabic genre name is required."})
    with db(write=True) as conn:
        if one(conn, "SELECT id FROM genres WHERE lower(name_ar) = lower(?)", (name_ar,)):
            raise HTTPException(409, {"code": "duplicate_name", "message": "A genre with this Arabic name already exists."})
        if parent_id and not one(conn, "SELECT id FROM genres WHERE id = ?", (parent_id,)):
            raise HTTPException(400, {"code": "invalid_parent", "message": "Parent genre does not exist."})
        gid = "g-" + new_id(6)
        now = now_iso()
        pos = scalar(conn, "SELECT COALESCE(MAX(position), -1) + 1 FROM genres", default=0)
        conn.execute("INSERT INTO genres(id, name_ar, name_en, parent_id, path_ar, path_en, position, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)", (gid, name_ar, name_en, parent_id, name_ar, name_en or name_ar, pos, now, now))
        refresh_genre_paths(conn)
        audit("taxonomy.genre_create", admin, "genre", gid, f"Created genre «{name_ar}»", after={"name_ar": name_ar, "name_en": name_en, "parent_id": parent_id}, conn=conn)
        return {"genre": next(g for g in _genre_admin_list(conn) if g["id"] == gid)}


@router.patch("/taxonomy/genres/{genre_id}")
def admin_update_genre(genre_id: str, request: Request, response: Response, payload: dict = Body(...), admin: dict = Depends(require_admin)):
    with db(write=True) as conn:
        g = one(conn, "SELECT * FROM genres WHERE id = ?", (genre_id,))
        if not g:
            raise HTTPException(404, {"code": "genre_not_found", "message": "Genre not found."})
        name_ar = clean_str(payload.get("name_ar"), 100) if "name_ar" in payload else g["name_ar"]
        name_en = (clean_str(payload.get("name_en"), 100) or None) if "name_en" in payload else g.get("name_en")
        if "parent_id" in payload:
            parent_id = clean_str(payload.get("parent_id"), 80) or None
        else:
            parent_id = g.get("parent_id")
        if not name_ar:
            raise HTTPException(400, {"code": "name_required", "message": "Arabic genre name is required."})
        if one(conn, "SELECT id FROM genres WHERE lower(name_ar) = lower(?) AND id != ?", (name_ar, genre_id)):
            raise HTTPException(409, {"code": "duplicate_name", "message": "A genre with this Arabic name already exists."})
        if parent_id:
            if parent_id == genre_id:
                raise HTTPException(400, {"code": "cycle", "message": "A genre cannot be its own parent."})
            if parent_id not in {x["id"] for x in rows(conn, "SELECT id, name_ar, name_en FROM genres")}:
                raise HTTPException(400, {"code": "invalid_parent", "message": "Parent genre does not exist."})
            if parent_id in genre_descendants(conn, genre_id):
                raise HTTPException(400, {"code": "cycle", "message": "Cannot move a genre under one of its own descendants."})
        before = {"name_ar": g["name_ar"], "name_en": g.get("name_en"), "parent_id": g.get("parent_id"), "path_ar": g.get("path_ar"), "path_en": g.get("path_en")}
        rename = name_ar != g["name_ar"]
        direct_tracks = [r["id"] for r in rows(conn, "SELECT id FROM tracks WHERE genre_id = ?", (genre_id,))] if rename else []
        old_fields = _capture_old_fields(conn, direct_tracks)
        now = now_iso()
        conn.execute("UPDATE genres SET name_ar = ?, name_en = ?, parent_id = ?, updated_at = ? WHERE id = ?", (name_ar, name_en, parent_id, now, genre_id))
        refresh_genre_paths(conn)
        if rename:
            for tid in direct_tracks:
                track = one(conn, "SELECT * FROM tracks WHERE id = ?", (tid,))
                if track:
                    index_track(conn, tid)
            _resign_captured(conn, old_fields, admin, "genre_rename", f"Genre renamed to «{name_ar}» — embedded genre field updated")
        # Refresh search index for all descendants because the denormalised path changed.
        desc = set(genre_descendants(conn, genre_id))
        if desc:
            for tr in rows(conn, f"SELECT id FROM tracks WHERE genre_id IN ({','.join('?' for _ in desc)}) AND status IN ('READY','DRAFT')", list(desc)):
                index_track(conn, tr["id"])
        g2 = one(conn, "SELECT * FROM genres WHERE id = ?", (genre_id,))
        after = {"name_ar": g2["name_ar"], "name_en": g2.get("name_en"), "parent_id": g2.get("parent_id"), "path_ar": g2.get("path_ar"), "path_en": g2.get("path_en"), "resigned_tracks": len(old_fields)}
        audit("taxonomy.genre_update", admin, "genre", genre_id, f"Updated genre «{name_ar}» and refreshed descendant paths", before=before, after=after, conn=conn)
        return {"genre": next(x for x in _genre_admin_list(conn) if x["id"] == genre_id), "paths_refreshed": True, "resigned_tracks": len(old_fields)}


@router.delete("/taxonomy/genres/{genre_id}")
def admin_delete_genre(genre_id: str, request: Request, response: Response, admin: dict = Depends(require_admin)):
    with db(write=True) as conn:
        g = one(conn, "SELECT * FROM genres WHERE id = ?", (genre_id,))
        if not g:
            raise HTTPException(404, {"code": "genre_not_found", "message": "Genre not found."})
        children = scalar(conn, "SELECT COUNT(*) FROM genres WHERE parent_id = ?", (genre_id,), default=0)
        used = scalar(conn, "SELECT COUNT(*) FROM tracks WHERE genre_id = ?", (genre_id,), default=0)
        if children:
            raise HTTPException(409, {"code": "genre_has_children", "message": "Move or delete child genres before deleting this genre."})
        if used:
            raise HTTPException(409, {"code": "genre_in_use", "message": "This genre is used by recordings and cannot be deleted."})
        path = g.get("path_ar") or g["name_ar"]
        conn.execute("DELETE FROM genres WHERE id = ?", (genre_id,))
        refresh_genre_paths(conn)
        audit("taxonomy.genre_delete", admin, "genre", genre_id, f"Deleted genre «{g['name_ar']}»", before={"name_ar": g["name_ar"], "path_ar": path, "parent_id": g.get("parent_id")}, conn=conn)
    return {"deleted": True}


# ===========================================================================
# Performers
# ===========================================================================
def _performer_admin(conn, p: dict) -> dict:
    total = scalar(conn, "SELECT COUNT(*) FROM track_performers tp JOIN tracks t ON t.id = tp.track_id WHERE tp.performer_id = ?", (p["id"],), default=0)
    ready = scalar(conn, "SELECT COUNT(*) FROM track_performers tp JOIN tracks t ON t.id = tp.track_id WHERE tp.performer_id = ? AND t.status = 'READY'", (p["id"],), default=0)
    return {
        "id": p["id"], "name_ar": p["name_ar"], "name_en": p.get("name_en") or "", "role_label_ar": p.get("role_label_ar") or "", "role_label_en": p.get("role_label_en") or "",
        "bio_ar": p.get("bio_ar") or "", "bio_en": p.get("bio_en") or "", "photo_url": f"/api/performers/{p['id']}/photo" if p.get("photo_path") else None,
        "search_letter": p.get("search_letter") or "ا", "track_count": int(total or 0), "ready_track_count": int(ready or 0), "created_at": p["created_at"], "updated_at": p["updated_at"],
    }


def _validate_performer_fields(data: dict, *, partial: bool) -> dict:
    out: dict = {}
    if not partial or "name_ar" in data:
        name_ar = clean_str(data.get("name_ar"), 160)
        if not name_ar:
            raise HTTPException(400, {"code": "name_required", "message": "Arabic performer name is required."})
        out["name_ar"] = name_ar
    for key, maxlen in (("name_en", 160), ("role_label_ar", 80), ("role_label_en", 80), ("bio_ar", 3000), ("bio_en", 3000)):
        if not partial or key in data:
            val = clean_multiline(data.get(key) or "", maxlen)
            if key.startswith("role_label") and not val:
                val = "قارئ" if key.endswith("_ar") else "Reciter"
            out[key] = val or None if key == "name_en" else val
    return out


@router.get("/performers")
def admin_list_performers(request: Request, response: Response, admin: dict = Depends(require_admin)):
    q = (request.query_params.get("q") or "").strip()[:100]
    conn = connect()
    try:
        people = rows(conn, "SELECT * FROM performers ORDER BY name_ar")
        items = [_performer_admin(conn, p) for p in people]
        if q:
            nq = q.casefold()
            items = [p for p in items if nq in (p["name_ar"] + " " + p["name_en"] + " " + p["role_label_ar"]).casefold()]
        return {"items": items, "total": len(items)}
    finally:
        conn.close()


@router.post("/performers")
def admin_create_performer(request: Request, response: Response, payload: dict = Body(...), admin: dict = Depends(require_admin)):
    fields = _validate_performer_fields(payload, partial=False)
    with db(write=True) as conn:
        if one(conn, "SELECT id FROM performers WHERE lower(name_ar) = lower(?)", (fields["name_ar"],)):
            raise HTTPException(409, {"code": "duplicate_name", "message": "A performer with this Arabic name already exists."})
        pid = "p-" + new_id(6)
        now = now_iso()
        conn.execute(
            "INSERT INTO performers(id, name_ar, name_en, role_label_ar, role_label_en, bio_ar, bio_en, search_letter, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
            (pid, fields["name_ar"], fields["name_en"], fields["role_label_ar"], fields["role_label_en"], fields["bio_ar"], fields["bio_en"], _performer_letter(fields["name_ar"]), now, now),
        )
        p = one(conn, "SELECT * FROM performers WHERE id = ?", (pid,))
        audit("performer.create", admin, "performer", pid, f"Created performer «{fields['name_ar']}»", after=fields, conn=conn)
        return {"performer": _performer_admin(conn, p)}


@router.patch("/performers/{performer_id}")
def admin_update_performer(performer_id: str, request: Request, response: Response, payload: dict = Body(...), admin: dict = Depends(require_admin)):
    with db(write=True) as conn:
        p = one(conn, "SELECT * FROM performers WHERE id = ?", (performer_id,))
        if not p:
            raise HTTPException(404, {"code": "performer_not_found", "message": "Performer not found."})
        fields = _validate_performer_fields(payload, partial=True)
        if "name_ar" in fields and one(conn, "SELECT id FROM performers WHERE lower(name_ar) = lower(?) AND id != ?", (fields["name_ar"], performer_id)):
            raise HTTPException(409, {"code": "duplicate_name", "message": "A performer with this Arabic name already exists."})
        before = {"name_ar": p["name_ar"], "name_en": p.get("name_en"), "role_label_ar": p.get("role_label_ar"), "role_label_en": p.get("role_label_en"), "bio_ar": p.get("bio_ar"), "bio_en": p.get("bio_en")}
        rename = "name_ar" in fields and fields["name_ar"] != p["name_ar"]
        if rename:
            tracks = [r["id"] for r in rows(conn, "SELECT DISTINCT tp.track_id AS id FROM track_performers tp JOIN tracks t ON t.id = tp.track_id WHERE tp.performer_id = ? AND t.status IN ('READY','DRAFT')", (performer_id,))]
            old_fields = _capture_old_fields(conn, tracks)
            fields["search_letter"] = _performer_letter(fields["name_ar"])
        else:
            old_fields = {}
        sets = ", ".join(f"{k} = ?" for k in fields)
        if fields:
            conn.execute(f"UPDATE performers SET {sets}, updated_at = ? WHERE id = ?", list(fields.values()) + [now_iso(), performer_id])
        resigned = _resign_captured(conn, old_fields, admin, "performer_rename", f"Performer renamed to «{fields.get('name_ar', p['name_ar'])}» — embedded performer credit updated") if rename else []
        p2 = one(conn, "SELECT * FROM performers WHERE id = ?", (performer_id,))
        audit("performer.update", admin, "performer", performer_id, f"Updated performer «{p2['name_ar']}»", before=before, after={**fields, "resigned_tracks": len(resigned)}, conn=conn)
        return {"performer": _performer_admin(conn, p2), "resigned_tracks": len(resigned), "version_changes": resigned}


@router.post("/performers/{performer_id}/photo")
async def admin_performer_photo(performer_id: str, request: Request, response: Response, file: UploadFile = File(...), admin: dict = Depends(require_admin)):
    data = await file.read(settings.max_artwork_bytes + 1)
    if len(data) > settings.max_artwork_bytes:
        raise HTTPException(413, {"code": "photo_too_large", "message": "Photo exceeds 5 MB."})
    try:
        mime, ext = validate_artwork_bytes(data)
    except ValueError as exc:
        raise HTTPException(400, {"code": "invalid_photo", "message": str(exc)})
    with db(write=True) as conn:
        p = one(conn, "SELECT * FROM performers WHERE id = ?", (performer_id,))
        if not p:
            raise HTTPException(404, {"code": "performer_not_found", "message": "Performer not found."})
        d = settings.storage_dir / "performers"
        d.mkdir(parents=True, exist_ok=True)
        dest = d / f"{performer_id}.{ext}"
        tmp = dest.with_suffix(dest.suffix + ".tmp")
        tmp.write_bytes(data)
        os.replace(tmp, dest)
        old = p.get("photo_path")
        conn.execute("UPDATE performers SET photo_path = ?, updated_at = ? WHERE id = ?", (str(dest), now_iso(), performer_id))
        if old and old != str(dest):
            try:
                Path(old).unlink(missing_ok=True)
            except OSError:
                pass
        audit("performer.photo", admin, "performer", performer_id, "Updated performer photo", conn=conn)
        return {"performer": _performer_admin(conn, one(conn, "SELECT * FROM performers WHERE id = ?", (performer_id,)))}


@router.delete("/performers/{performer_id}/photo")
def admin_delete_performer_photo(performer_id: str, request: Request, response: Response, admin: dict = Depends(require_admin)):
    with db(write=True) as conn:
        p = one(conn, "SELECT * FROM performers WHERE id = ?", (performer_id,))
        if not p:
            raise HTTPException(404, {"code": "performer_not_found", "message": "Performer not found."})
        old = p.get("photo_path")
        conn.execute("UPDATE performers SET photo_path = NULL, updated_at = ? WHERE id = ?", (now_iso(), performer_id))
        if old:
            try:
                Path(old).unlink(missing_ok=True)
            except OSError:
                pass
        audit("performer.photo_delete", admin, "performer", performer_id, "Removed performer photo", conn=conn)
        return {"performer": _performer_admin(conn, one(conn, "SELECT * FROM performers WHERE id = ?", (performer_id,)))}


@router.delete("/performers/{performer_id}")
def admin_delete_performer(performer_id: str, request: Request, response: Response, admin: dict = Depends(require_admin)):
    with db(write=True) as conn:
        p = one(conn, "SELECT * FROM performers WHERE id = ?", (performer_id,))
        if not p:
            raise HTTPException(404, {"code": "performer_not_found", "message": "Performer not found."})
        used = scalar(conn, "SELECT COUNT(*) FROM track_performers WHERE performer_id = ?", (performer_id,), default=0)
        if used:
            raise HTTPException(409, {"code": "performer_in_use", "message": "This performer is credited on recordings and cannot be deleted."})
        old_photo = p.get("photo_path")
        conn.execute("DELETE FROM performers WHERE id = ?", (performer_id,))
        if old_photo:
            try:
                Path(old_photo).unlink(missing_ok=True)
            except OSError:
                pass
        audit("performer.delete", admin, "performer", performer_id, f"Deleted performer «{p['name_ar']}»", before={"name_ar": p["name_ar"]}, conn=conn)
    return {"deleted": True}


@router.post("/performers/bulk")
def admin_bulk_performers(request: Request, response: Response, payload: dict = Body(...), admin: dict = Depends(require_admin)):
    ids: list[str] = []
    for raw in (payload.get("ids") or [])[:200]:
        pid = clean_str(raw, 80)
        if pid and pid not in ids:
            ids.append(pid)
    if not ids:
        raise HTTPException(400, {"code": "no_performers", "message": "Select at least one performer."})
    action = str(payload.get("action") or "").lower()
    if action not in ("delete", "update"):
        raise HTTPException(400, {"code": "invalid_action", "message": "Bulk performer action must be delete or update."})
    fields = payload.get("fields") if isinstance(payload.get("fields"), dict) else {}
    update_fields: dict = {}
    if action == "update":
        allowed = {k: fields.get(k) for k in ("name_en", "role_label_ar", "role_label_en", "bio_ar", "bio_en") if k in fields}
        if not allowed:
            raise HTTPException(400, {"code": "no_fields", "message": "Choose at least one performer field to update."})
        update_fields = _validate_performer_fields(allowed, partial=True)
    results: list[dict] = []
    changed = 0
    photos: list[str] = []
    with db(write=True) as conn:
        for pid in ids:
            p = one(conn, "SELECT * FROM performers WHERE id = ?", (pid,))
            if not p:
                results.append({"id": pid, "ok": False, "error": "not_found"})
                continue
            if action == "delete":
                used = scalar(conn, "SELECT COUNT(*) FROM track_performers WHERE performer_id = ?", (pid,), default=0)
                if used:
                    results.append({"id": pid, "ok": False, "error": "performer_in_use"})
                    continue
                if p.get("photo_path"):
                    photos.append(p["photo_path"])
                conn.execute("DELETE FROM performers WHERE id = ?", (pid,))
                audit("performer.bulk_delete", admin, "performer", pid, f"Bulk-deleted performer «{p['name_ar']}»", before={"name_ar": p["name_ar"]}, conn=conn)
                results.append({"id": pid, "ok": True})
                changed += 1
            else:
                sets = ", ".join(f"{k} = ?" for k in update_fields)
                conn.execute(f"UPDATE performers SET {sets}, updated_at = ? WHERE id = ?", list(update_fields.values()) + [now_iso(), pid])
                p2 = one(conn, "SELECT * FROM performers WHERE id = ?", (pid,))
                audit("performer.bulk_update", admin, "performer", pid, f"Bulk-updated performer «{p2['name_ar']}»", before={"role_label_ar": p.get("role_label_ar"), "role_label_en": p.get("role_label_en"), "name_en": p.get("name_en")}, after=update_fields, conn=conn)
                results.append({"id": pid, "ok": True})
                changed += 1
    for photo in photos:
        try:
            Path(photo).unlink(missing_ok=True)
        except OSError:
            pass
    return {"ok": True, "action": action, "changed": changed, "deleted": changed if action == "delete" else 0, "results": results}


# ===========================================================================
# Recording places & location categories
# ===========================================================================
def _validate_place_fields(data: dict, *, partial: bool) -> dict:
    out: dict = {}
    for key, maxlen, required in (("name_ar", 160, True), ("district_ar", 160, False), ("city_ar", 120, True), ("city_en", 120, False), ("country_ar", 120, True), ("country_en", 120, False)):
        if not partial or key in data:
            val = clean_str(data.get(key), maxlen)
            if required and not val:
                raise HTTPException(400, {"code": "place_field_required", "message": f"{key} is required."})
            out[key] = val or None if not required else val
    if not partial or "latitude" in data or "longitude" in data:
        lat, lng = data.get("latitude"), data.get("longitude")
        if lat in (None, "") and lng in (None, ""):
            out["latitude"] = None
            out["longitude"] = None
        elif lat in (None, "") or lng in (None, ""):
            raise HTTPException(400, {"code": "invalid_coordinates", "message": "Latitude and longitude must be provided together."})
        else:
            try:
                lat_f, lng_f = float(lat), float(lng)
            except (TypeError, ValueError):
                raise HTTPException(400, {"code": "invalid_coordinates", "message": "Coordinates must be numeric."})
            if not (-90 <= lat_f <= 90) or not (-180 <= lng_f <= 180):
                raise HTTPException(400, {"code": "invalid_coordinates", "message": "Coordinates are out of range."})
            out["latitude"], out["longitude"] = round(lat_f, 6), round(lng_f, 6)
    if not partial or "precision" in data:
        prec = data.get("precision") or "approximate"
        if prec not in ("exact", "approximate", "city", "region"):
            raise HTTPException(400, {"code": "invalid_precision", "message": "Precision must be exact, approximate, city or region."})
        out["precision"] = prec
    if not partial or "category_id" in data:
        out["category_id"] = clean_str(data.get("category_id"), 80) or None
    return out


def _place_admin(conn, p: dict) -> dict:
    total = scalar(conn, "SELECT COUNT(*) FROM tracks WHERE place_id = ?", (p["id"],), default=0)
    ready = scalar(conn, "SELECT COUNT(*) FROM tracks WHERE place_id = ? AND status = 'READY'", (p["id"],), default=0)
    cat = one(conn, "SELECT id, name_ar, name_en FROM location_categories WHERE id = ?", (p.get("category_id"),)) if p.get("category_id") else None
    return {
        "id": p["id"], "name_ar": p["name_ar"], "district_ar": p.get("district_ar"), "city_ar": p["city_ar"], "city_en": p.get("city_en") or "", "country_ar": p["country_ar"], "country_en": p.get("country_en") or "",
        "display_ar": place_display(p), "display_en": place_display_en(p), "latitude": p.get("latitude"), "longitude": p.get("longitude"), "precision": p.get("precision") or "approximate",
        "category_id": p.get("category_id"), "category": cat, "track_count": int(total or 0), "ready_track_count": int(ready or 0), "created_at": p["created_at"], "updated_at": p["updated_at"],
    }


@router.get("/places")
def admin_list_places(request: Request, response: Response, admin: dict = Depends(require_admin)):
    conn = connect()
    try:
        places = rows(conn, "SELECT * FROM places ORDER BY city_ar, name_ar")
        cats = rows(conn, "SELECT lc.*, (SELECT COUNT(*) FROM places p WHERE p.category_id = lc.id) AS place_count, (SELECT COUNT(*) FROM tracks t WHERE t.location_category_id = lc.id) AS track_count FROM location_categories lc ORDER BY lc.name_ar")
        return {"items": [_place_admin(conn, p) for p in places], "categories": [{"id": c["id"], "name_ar": c["name_ar"], "name_en": c.get("name_en") or "", "place_count": int(c["place_count"] or 0), "track_count": int(c["track_count"] or 0)} for c in cats]}
    finally:
        conn.close()


@router.post("/places")
def admin_create_place(request: Request, response: Response, payload: dict = Body(...), admin: dict = Depends(require_admin)):
    fields = _validate_place_fields(payload, partial=False)
    with db(write=True) as conn:
        if fields.get("category_id") and not one(conn, "SELECT id FROM location_categories WHERE id = ?", (fields["category_id"],)):
            raise HTTPException(400, {"code": "invalid_category", "message": "Location category does not exist."})
        pid = "pl-" + new_id(6)
        now = now_iso()
        conn.execute(
            "INSERT INTO places(id, name_ar, district_ar, city_ar, city_en, country_ar, country_en, latitude, longitude, precision, category_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (pid, fields["name_ar"], fields.get("district_ar"), fields["city_ar"], fields.get("city_en"), fields["country_ar"], fields.get("country_en"), fields.get("latitude"), fields.get("longitude"), fields["precision"], fields.get("category_id"), now, now),
        )
        p = one(conn, "SELECT * FROM places WHERE id = ?", (pid,))
        audit("place.create", admin, "place", pid, f"Created place «{place_display(p)}»", after=fields, conn=conn)
        return {"place": _place_admin(conn, p)}


@router.patch("/places/{place_id}")
def admin_update_place(place_id: str, request: Request, response: Response, payload: dict = Body(...), admin: dict = Depends(require_admin)):
    with db(write=True) as conn:
        p = one(conn, "SELECT * FROM places WHERE id = ?", (place_id,))
        if not p:
            raise HTTPException(404, {"code": "place_not_found", "message": "Place not found."})
        fields = _validate_place_fields(payload, partial=True)
        if fields.get("category_id") and not one(conn, "SELECT id FROM location_categories WHERE id = ?", (fields["category_id"],)):
            raise HTTPException(400, {"code": "invalid_category", "message": "Location category does not exist."})
        before = _place_admin(conn, p)
        merged = {**p, **fields}
        if merged.get("latitude") in (None, "") and merged.get("longitude") not in (None, ""):
            # Partial coordinate clearing handled through validation when both sent; allow full clear.
            raise HTTPException(400, {"code": "invalid_coordinates", "message": "Provide both latitude and longitude."})
        affected = [r["id"] for r in rows(conn, "SELECT id FROM tracks WHERE place_id = ? AND status IN ('READY','DRAFT')", (place_id,))]
        old_fields = _capture_old_fields(conn, affected)
        now = now_iso()
        sets = ", ".join(f"{k} = ?" for k in fields)
        if fields:
            conn.execute(f"UPDATE places SET {sets}, updated_at = ? WHERE id = ?", list(fields.values()) + [now, place_id])
        p2 = one(conn, "SELECT * FROM places WHERE id = ?", (place_id,))
        conn.execute("UPDATE tracks SET place_display = ?, location_category_id = ?, updated_at = ? WHERE place_id = ?", (place_display(p2), p2.get("category_id"), now, place_id))
        resigned = _resign_captured(conn, old_fields, admin, "place_update", f"Recording place «{place_display(p2)}» updated — embedded place field updated")
        p3 = one(conn, "SELECT * FROM places WHERE id = ?", (place_id,))
        audit("place.update", admin, "place", place_id, f"Updated place «{place_display(p3)}»; re-signed {len(resigned)} tracks", before=before, after={**_place_admin(conn, p3), "resigned_tracks": len(resigned)}, conn=conn)
        return {"place": _place_admin(conn, p3), "resigned_tracks": len(resigned), "version_changes": resigned}


@router.delete("/places/{place_id}")
def admin_delete_place(place_id: str, request: Request, response: Response, admin: dict = Depends(require_admin)):
    with db(write=True) as conn:
        p = one(conn, "SELECT * FROM places WHERE id = ?", (place_id,))
        if not p:
            raise HTTPException(404, {"code": "place_not_found", "message": "Place not found."})
        affected = [r["id"] for r in rows(conn, "SELECT id FROM tracks WHERE place_id = ?", (place_id,))]
        old_fields = _capture_old_fields(conn, affected)
        now = now_iso()
        conn.execute("UPDATE tracks SET place_id = NULL, place_display = '', location_category_id = NULL, updated_at = ? WHERE place_id = ?", (now, place_id))
        conn.execute("DELETE FROM places WHERE id = ?", (place_id,))
        resigned = _resign_captured(conn, old_fields, admin, "place_delete", f"Place «{place_display(p)}» deleted; track place unset and re-signed")
        audit("place.delete", admin, "place", place_id, f"Deleted place «{place_display(p)}»; detached {len(affected)} tracks, re-signed {len(resigned)}", before=_place_admin(conn, {**p, "id": place_id}), after={"detached_tracks": len(affected), "resigned_tracks": resigned}, conn=conn)
        return {"deleted": True, "detached_tracks": len(affected), "resigned_tracks": len(resigned), "version_changes": resigned}


@router.post("/places/bulk")
def admin_bulk_places(request: Request, response: Response, payload: dict = Body(...), admin: dict = Depends(require_admin)):
    ids: list[str] = []
    for raw in (payload.get("ids") or [])[:200]:
        pid = clean_str(raw, 80)
        if pid and pid not in ids:
            ids.append(pid)
    if not ids:
        raise HTTPException(400, {"code": "no_places", "message": "Select at least one place."})
    action = str(payload.get("action") or "").lower()
    if action not in ("delete", "update"):
        raise HTTPException(400, {"code": "invalid_action", "message": "Bulk place action must be delete or update."})
    fields = payload.get("fields") if isinstance(payload.get("fields"), dict) else {}
    allowed: dict = {}
    if action == "update":
        if "precision" in fields:
            prec = fields.get("precision") or "approximate"
            if prec not in ("exact", "approximate", "city", "region"):
                raise HTTPException(400, {"code": "invalid_precision", "message": "Precision must be exact, approximate, city or region."})
            allowed["precision"] = prec
        if "category_id" in fields:
            allowed["category_id"] = clean_str(fields.get("category_id"), 80) or None
        if not allowed:
            raise HTTPException(400, {"code": "no_fields", "message": "Choose at least one place field to update."})
    results: list[dict] = []
    changed = 0
    total_detached = 0
    total_resigned = 0
    with db(write=True) as conn:
        if action == "update" and allowed.get("category_id") and not one(conn, "SELECT id FROM location_categories WHERE id = ?", (allowed["category_id"],)):
            raise HTTPException(400, {"code": "invalid_category", "message": "Location category does not exist."})
        for pid in ids:
            p = one(conn, "SELECT * FROM places WHERE id = ?", (pid,))
            if not p:
                results.append({"id": pid, "ok": False, "error": "not_found"})
                continue
            now = now_iso()
            if action == "delete":
                affected = [r["id"] for r in rows(conn, "SELECT id FROM tracks WHERE place_id = ?", (pid,))]
                old_fields = _capture_old_fields(conn, affected)
                conn.execute("UPDATE tracks SET place_id = NULL, place_display = '', location_category_id = NULL, updated_at = ? WHERE place_id = ?", (now, pid))
                conn.execute("DELETE FROM places WHERE id = ?", (pid,))
                resigned = _resign_captured(conn, old_fields, admin, "place_delete", f"Place «{place_display(p)}» deleted; track place unset and re-signed")
                audit("place.bulk_delete", admin, "place", pid, f"Bulk-deleted place «{place_display(p)}»; detached {len(affected)} tracks, re-signed {len(resigned)}", before=_place_admin(conn, {**p, "id": pid}), after={"detached_tracks": len(affected), "resigned_tracks": resigned}, conn=conn)
                results.append({"id": pid, "ok": True, "detached_tracks": len(affected), "resigned_tracks": len(resigned)})
                total_detached += len(affected)
                total_resigned += len(resigned)
                changed += 1
            else:
                before = _place_admin(conn, p)
                affected = [r["id"] for r in rows(conn, "SELECT id FROM tracks WHERE place_id = ? AND status IN ('READY','DRAFT')", (pid,))]
                old_fields = _capture_old_fields(conn, affected)
                sets = ", ".join(f"{k} = ?" for k in allowed)
                conn.execute(f"UPDATE places SET {sets}, updated_at = ? WHERE id = ?", list(allowed.values()) + [now, pid])
                p2 = one(conn, "SELECT * FROM places WHERE id = ?", (pid,))
                conn.execute("UPDATE tracks SET place_display = ?, location_category_id = ?, updated_at = ? WHERE place_id = ?", (place_display(p2), p2.get("category_id"), now, pid))
                resigned = _resign_captured(conn, old_fields, admin, "place_update", f"Recording place «{place_display(p2)}» updated in bulk — embedded place field updated")
                p3 = one(conn, "SELECT * FROM places WHERE id = ?", (pid,))
                audit("place.bulk_update", admin, "place", pid, f"Bulk-updated place «{place_display(p3)}»; re-signed {len(resigned)} tracks", before=before, after={**_place_admin(conn, p3), "resigned_tracks": len(resigned)}, conn=conn)
                results.append({"id": pid, "ok": True, "resigned_tracks": len(resigned)})
                total_resigned += len(resigned)
                changed += 1
    return {"ok": True, "action": action, "changed": changed, "deleted": changed if action == "delete" else 0, "detached_tracks": total_detached, "resigned_tracks": total_resigned, "results": results}


@router.post("/location-categories")
def admin_create_category(request: Request, response: Response, payload: dict = Body(...), admin: dict = Depends(require_admin)):
    name_ar = clean_str(payload.get("name_ar"), 120)
    name_en = clean_str(payload.get("name_en"), 120) or None
    if not name_ar:
        raise HTTPException(400, {"code": "name_required", "message": "Arabic category name is required."})
    with db(write=True) as conn:
        if one(conn, "SELECT id FROM location_categories WHERE lower(name_ar) = lower(?)", (name_ar,)):
            raise HTTPException(409, {"code": "duplicate_name", "message": "A location category with this name already exists."})
        cid = "lc-" + new_id(6)
        now = now_iso()
        conn.execute("INSERT INTO location_categories(id, name_ar, name_en, created_at, updated_at) VALUES (?,?,?,?,?)", (cid, name_ar, name_en, now, now))
        audit("location_category.create", admin, "location_category", cid, f"Created location category «{name_ar}»", after={"name_ar": name_ar, "name_en": name_en}, conn=conn)
        return {"category": {"id": cid, "name_ar": name_ar, "name_en": name_en or "", "place_count": 0, "track_count": 0}}


@router.patch("/location-categories/{category_id}")
def admin_update_category(category_id: str, request: Request, response: Response, payload: dict = Body(...), admin: dict = Depends(require_admin)):
    with db(write=True) as conn:
        c = one(conn, "SELECT * FROM location_categories WHERE id = ?", (category_id,))
        if not c:
            raise HTTPException(404, {"code": "category_not_found", "message": "Location category not found."})
        name_ar = clean_str(payload.get("name_ar"), 120) if "name_ar" in payload else c["name_ar"]
        name_en = (clean_str(payload.get("name_en"), 120) or None) if "name_en" in payload else c.get("name_en")
        if not name_ar:
            raise HTTPException(400, {"code": "name_required", "message": "Arabic category name is required."})
        if one(conn, "SELECT id FROM location_categories WHERE lower(name_ar) = lower(?) AND id != ?", (name_ar, category_id)):
            raise HTTPException(409, {"code": "duplicate_name", "message": "A location category with this name already exists."})
        affected = [r["id"] for r in rows(conn, "SELECT id FROM tracks WHERE location_category_id = ? AND status IN ('READY','DRAFT')", (category_id,))]
        old_fields = _capture_old_fields(conn, affected)
        rename = name_ar != c["name_ar"]
        conn.execute("UPDATE location_categories SET name_ar = ?, name_en = ?, updated_at = ? WHERE id = ?", (name_ar, name_en, now_iso(), category_id))
        resigned = _resign_captured(conn, old_fields, admin, "location_category_rename", f"Location category «{name_ar}» renamed — embedded location category field updated") if rename else []
        audit("location_category.update", admin, "location_category", category_id, f"Updated location category «{name_ar}»", before={"name_ar": c["name_ar"], "name_en": c.get("name_en")}, after={"name_ar": name_ar, "name_en": name_en, "resigned_tracks": len(resigned)}, conn=conn)
        return {"category": {"id": category_id, "name_ar": name_ar, "name_en": name_en or ""}, "resigned_tracks": len(resigned)}


@router.delete("/location-categories/{category_id}")
def admin_delete_category(category_id: str, request: Request, response: Response, admin: dict = Depends(require_admin)):
    with db(write=True) as conn:
        c = one(conn, "SELECT * FROM location_categories WHERE id = ?", (category_id,))
        if not c:
            raise HTTPException(404, {"code": "category_not_found", "message": "Location category not found."})
        places_used = scalar(conn, "SELECT COUNT(*) FROM places WHERE category_id = ?", (category_id,), default=0)
        tracks_used = scalar(conn, "SELECT COUNT(*) FROM tracks WHERE location_category_id = ?", (category_id,), default=0)
        if places_used or tracks_used:
            raise HTTPException(409, {"code": "category_in_use", "message": "This category is used by places or recordings and cannot be deleted."})
        conn.execute("DELETE FROM location_categories WHERE id = ?", (category_id,))
        audit("location_category.delete", admin, "location_category", category_id, f"Deleted location category «{c['name_ar']}»", before={"name_ar": c["name_ar"]}, conn=conn)
    return {"deleted": True}


# ===========================================================================
# Users, roles, password resets and safeguards
# ===========================================================================
ROLES = ("REGISTERED", "REVIEWER", "ADMIN")


def _issue_auth_token(conn, user_id: str, purpose: str, ttl_minutes: int) -> str:
    raw = random_token(32)
    conn.execute("DELETE FROM auth_tokens WHERE user_id = ? AND purpose = ? AND used_at IS NULL", (user_id, purpose))
    conn.execute("INSERT INTO auth_tokens(id, user_id, purpose, token_hash, expires_at, created_at) VALUES (?,?,?,?,?,?)", ("tok-" + new_id(10), user_id, purpose, hash_token(raw), iso(now_utc() + timedelta(minutes=ttl_minutes)), now_iso()))
    return raw


def _user_admin(conn, u: dict) -> dict:
    uploads = scalar(conn, "SELECT COUNT(*) FROM upload_requests WHERE user_id = ?", (u["id"],), default=0)
    corrections = scalar(conn, "SELECT COUNT(*) FROM corrections WHERE user_id = ?", (u["id"],), default=0)
    return {
        "id": u["id"], "email": u["email"], "name": u["name"], "role": u["role"], "locale": u["locale"], "theme": u["theme"],
        "phone": u.get("phone"), "email_verified": bool(u.get("email_verified_at")), "has_password": bool(u.get("password_hash")),
        "google_linked": bool(u.get("google_sub")), "notify_inapp": bool(u.get("notify_inapp")), "notify_email": bool(u.get("notify_email")), "notify_sms": bool(u.get("notify_sms")),
        "uploads_count": int(uploads or 0), "corrections_count": int(corrections or 0), "created_at": u["created_at"], "updated_at": u["updated_at"],
    }


STAFF_USER_SORTS = {
    "created_at": "created_at",
    "name": "COALESCE(name, email) COLLATE NOCASE",
    "email": "email COLLATE NOCASE",
    "role": "CASE role WHEN 'ADMIN' THEN 0 WHEN 'REVIEWER' THEN 1 ELSE 2 END",
    "locale": "locale",
    "uploads": "(SELECT COUNT(*) FROM upload_requests WHERE user_id = users.id)",
}


@router.get("/users")
def admin_list_users(request: Request, response: Response, admin: dict = Depends(require_admin)):
    qp = request.query_params
    q = (qp.get("q") or "").strip()[:120]
    role = (qp.get("role") or "").upper()
    sort = (qp.get("sort") or "").lower()
    if sort not in STAFF_USER_SORTS:
        sort = ""
    order = (qp.get("order") or ("desc" if sort == "created_at" else "asc")).lower()
    if order not in ("asc", "desc"):
        order = "asc"
    try:
        page = max(1, int(qp.get("page") or 1))
        per_page = max(1, min(100, int(qp.get("per_page") or 20)))
    except ValueError:
        page, per_page = 1, 20
    conn = connect()
    try:
        where = "1=1"
        params: list = []
        if role in ROLES:
            where += " AND role = ?"
            params.append(role)
        if q:
            where += " AND (email LIKE ? OR name LIKE ? OR phone LIKE ?)"
            pat = f"%{q}%"
            params += [pat, pat, pat]
        # Per-column filters (see table_filters.py for the accepted syntax).
        pred, extra = text_match_sql(["users.name", "users.email"], qp.get("name"))
        if pred:
            where += f" AND {pred}"
            params += extra
        locale_filter = (qp.get("locale") or "").lower()
        if locale_filter in ("ar", "en"):
            where += " AND locale = ?"
            params.append(locale_filter)
        email_state = (qp.get("email") or "").lower()
        if email_state == "verified":
            where += " AND email_verified_at IS NOT NULL AND email_verified_at != ''"
        elif email_state == "unverified":
            where += " AND (email_verified_at IS NULL OR email_verified_at = '')"
        elif email_state == "google":
            where += " AND google_sub IS NOT NULL AND google_sub != ''"
        elif email_state == "password":
            where += " AND password_hash IS NOT NULL AND password_hash != ''"
        elif email_state == "no_password":
            where += " AND (password_hash IS NULL OR password_hash = '')"
        for column_sql, key in (
            ("(SELECT COUNT(*) FROM upload_requests WHERE user_id = users.id)", "uploads"),
            ("(SELECT COUNT(*) FROM corrections WHERE user_id = users.id)", "corrections"),
        ):
            sql, extra = number_sql(column_sql, qp.get(key))
            where += sql
            params += extra
        sql, extra = date_bounds_sql("users.created_at", qp.get("created_from"), qp.get("created_to"))
        where += sql
        params += extra
        total = one(conn, f"SELECT COUNT(*) AS c FROM users WHERE {where}", params)["c"]
        if sort:
            direction = "ASC" if order == "asc" else "DESC"
            order_sql = f"ORDER BY {STAFF_USER_SORTS[sort]} {direction}, id"
        else:
            order_sql = "ORDER BY CASE role WHEN 'ADMIN' THEN 0 WHEN 'REVIEWER' THEN 1 ELSE 2 END, created_at DESC, id"
        users = rows(conn, f"SELECT * FROM users WHERE {where} {order_sql} LIMIT ? OFFSET ?", params + [per_page, (page - 1) * per_page])
        role_counts = {r["role"]: int(r["c"]) for r in rows(conn, "SELECT role, COUNT(*) AS c FROM users GROUP BY role")}
        admin_count = role_counts.get("ADMIN", 0)
        items = []
        for u in users:
            d = _user_admin(conn, u)
            d["is_self"] = u["id"] == admin["id"]
            d["deletable"] = u["id"] != admin["id"] and not (u["role"] == "ADMIN" and admin_count <= 1) and d["uploads_count"] == 0 and d["corrections_count"] == 0
            items.append(d)
        data = {"items": items, "total": int(total), "page": page, "per_page": per_page, "pages": max(1, (int(total) + per_page - 1) // per_page), "role_counts": role_counts, "admin_count": admin_count, "sort": sort, "order": order}
        if wants_ids(qp):
            data["ids"] = [r["id"] for r in rows(conn, f"SELECT id FROM users WHERE {where} {order_sql}", params)]
        return data
    finally:
        conn.close()


@router.post("/users")
def admin_create_user(request: Request, response: Response, payload: dict = Body(...), admin: dict = Depends(require_admin)):
    email = (clean_str(payload.get("email"), 200) or "").strip().lower()
    if not is_valid_email(email):
        raise HTTPException(400, {"code": "invalid_email", "message": "A valid email address is required."})
    name = clean_str(payload.get("name"), 80) or email.split("@")[0]
    role = str(payload.get("role") or "REGISTERED").upper()
    if role not in ROLES:
        raise HTTPException(400, {"code": "invalid_role", "message": "Role must be REGISTERED, REVIEWER or ADMIN."})
    locale = payload.get("locale") if payload.get("locale") in ("ar", "en") else "ar"
    password = payload.get("password") or ""
    if password:
        validate_password_strength(password)
    dev_links: dict[str, str | None] = {}
    with db(write=True) as conn:
        if one(conn, "SELECT id FROM users WHERE email = ?", (email,)):
            raise HTTPException(409, {"code": "email_taken", "message": "A user with this email already exists."})
        uid = new_id(12)
        now = now_iso()
        conn.execute(
            "INSERT INTO users(id, email, password_hash, name, role, locale, theme, notify_inapp, notify_email, notify_sms, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            (uid, email, hash_password(password) if password else None, name, role, locale, "system", 1, 1, 0, now, now),
        )
        verify_token = _issue_auth_token(conn, uid, "verify_email", 7 * 24 * 60)
        setup_token = None if password else _issue_auth_token(conn, uid, "reset_password", 7 * 24 * 60)
        if settings.dev_links_enabled():
            dev_links["verify_email"] = f"{settings.app_origin}/{locale}/verify-email?token={verify_token}"
            if setup_token:
                dev_links["reset_password"] = f"{settings.app_origin}/{locale}/reset-password?token={setup_token}"
        audit("user.create", admin, "user", uid, f"Created {role} account for {email}", after={"email": email, "name": name, "role": role, "locale": locale, "has_password": bool(password)}, conn=conn)
        user = one(conn, "SELECT * FROM users WHERE id = ?", (uid,))
    with db() as conn:
        user_view = _user_admin(conn, user)
    lines = [f"مرحباً {name}،", "", "تمت دعوتك إلى منصة تحبير.", f"لتأكيد بريدك: {settings.app_origin}/{locale}/verify-email?token={verify_token}"]
    if setup_token:
        lines += ["", f"لتعيين كلمة المرور: {settings.app_origin}/{locale}/reset-password?token={setup_token}"]
    lines += ["", "You have been invited to Tahbeer.", f"Verify your email: {settings.app_origin}/{locale}/verify-email?token={verify_token}"]
    if setup_token:
        lines += ["", f"Set your password: {settings.app_origin}/{locale}/reset-password?token={setup_token}"]
    send_auth_email(email, "دعوة إلى تحبير / You're invited to Tahbeer", "\n".join(lines))
    return {"user": user_view, "dev_links": dev_links or None, "invite_sent": True}


class AdminUserPatchIn(BaseModel):
    name: str | None = None
    role: str | None = None
    locale: str | None = None
    phone: str | None = None


@router.patch("/users/{user_id}")
def admin_update_user(user_id: str, request: Request, response: Response, payload: AdminUserPatchIn, admin: dict = Depends(require_admin)):
    with db(write=True) as conn:
        user = one(conn, "SELECT * FROM users WHERE id = ?", (user_id,))
        if not user:
            raise HTTPException(404, {"code": "user_not_found", "message": "User not found."})
        updates: dict[str, Any] = {}
        if payload.name is not None:
            name = clean_str(payload.name, 80)
            if not name:
                raise HTTPException(400, {"code": "invalid_name", "message": "Name is required."})
            updates["name"] = name
        if payload.locale is not None:
            if payload.locale not in ("ar", "en"):
                raise HTTPException(400, {"code": "invalid_locale", "message": "Unsupported locale."})
            updates["locale"] = payload.locale
        if payload.phone is not None:
            phone = clean_str(payload.phone, 30)
            if phone and not re.match(r"^\+?[0-9\s\-()]{7,24}$", phone):
                raise HTTPException(400, {"code": "invalid_phone", "message": "Invalid phone number."})
            updates["phone"] = phone or None
        role_changed = False
        if payload.role is not None:
            new_role = payload.role.upper()
            if new_role not in ROLES:
                raise HTTPException(400, {"code": "invalid_role", "message": "Role must be REGISTERED, REVIEWER or ADMIN."})
            if new_role != user["role"]:
                if user_id == admin["id"]:
                    raise HTTPException(403, {"code": "self_role_change_forbidden", "message": "You cannot change your own role."})
                if user["role"] == "ADMIN" and new_role != "ADMIN":
                    admins = scalar(conn, "SELECT COUNT(*) FROM users WHERE role = 'ADMIN'", default=0)
                    if admins <= 1:
                        raise HTTPException(409, {"code": "last_admin", "message": "The last administrator cannot be demoted."})
                updates["role"] = new_role
                role_changed = True
        if updates:
            sets = ", ".join(f"{k} = ?" for k in updates)
            conn.execute(f"UPDATE users SET {sets}, updated_at = ? WHERE id = ?", list(updates.values()) + [now_iso(), user_id])
            if role_changed:
                conn.execute("UPDATE users SET session_version = session_version + 1 WHERE id = ?", (user_id,))
                revoke_user_sessions(conn, user_id)
            audit("user.update", admin, "user", user_id, f"Updated user {user['email']}" + (" (role changed; sessions revoked)" if role_changed else ""), before={"name": user["name"], "role": user["role"], "locale": user["locale"], "phone": user.get("phone")}, after=updates, conn=conn)
        fresh = one(conn, "SELECT * FROM users WHERE id = ?", (user_id,))
        return {"user": _user_admin(conn, fresh), "role_changed": role_changed, "sessions_revoked": role_changed}


@router.post("/users/{user_id}/reset-password")
def admin_reset_user_password(user_id: str, request: Request, response: Response, admin: dict = Depends(require_admin)):
    dev_link = None
    with db(write=True) as conn:
        user = one(conn, "SELECT * FROM users WHERE id = ?", (user_id,))
        if not user:
            raise HTTPException(404, {"code": "user_not_found", "message": "User not found."})
        token = _issue_auth_token(conn, user_id, "reset_password", 30)
        revoke_user_sessions(conn, user_id)
        conn.execute("UPDATE users SET session_version = session_version + 1, updated_at = ? WHERE id = ?", (now_iso(), user_id))
        link = f"{settings.app_origin}/{user['locale'] or 'ar'}/reset-password?token={token}"
        if settings.dev_links_enabled():
            dev_link = link
        audit("user.admin_reset_password", admin, "user", user_id, f"Issued password reset link for {user['email']}; all sessions revoked", conn=conn)
    try:
        send_auth_email(user["email"], "إعادة تعيين كلمة المرور في تحبير / Reset your Tahbeer password", f"مرحباً {user['name']},\n\nلإعادة تعيين كلمة المرور افتح الرابط التالي خلال 30 دقيقة:\n{link}\n\nReset your password within 30 minutes:\n{link}")
    except Exception:
        pass
    return {"ok": True, "sent": True, "dev_link": dev_link, "sessions_revoked": True}


@router.delete("/users/{user_id}")
def admin_delete_user(user_id: str, request: Request, response: Response, admin: dict = Depends(require_admin)):
    copy_paths: list[str] = []
    with db(write=True) as conn:
        user = one(conn, "SELECT * FROM users WHERE id = ?", (user_id,))
        if not user:
            raise HTTPException(404, {"code": "user_not_found", "message": "User not found."})
        if user_id == admin["id"]:
            raise HTTPException(403, {"code": "self_delete_forbidden", "message": "Administrators cannot delete their own account."})
        if user["role"] == "ADMIN":
            admins = scalar(conn, "SELECT COUNT(*) FROM users WHERE role = 'ADMIN'", default=0)
            if admins <= 1:
                raise HTTPException(409, {"code": "last_admin", "message": "The last administrator cannot be deleted."})
        uploads = scalar(conn, "SELECT COUNT(*) FROM upload_requests WHERE user_id = ?", (user_id,), default=0)
        corrections = scalar(conn, "SELECT COUNT(*) FROM corrections WHERE user_id = ?", (user_id,), default=0)
        if uploads or corrections:
            raise HTTPException(409, {"code": "has_dependencies", "message": "This user still owns upload requests or correction records and cannot be deleted."})
        copy_paths = [r["path"] for r in rows(conn, "SELECT path FROM download_copies WHERE user_id = ? AND path IS NOT NULL", (user_id,))]
        audit("user.delete", admin, "user", user_id, f"Deleted user {user['email']} ({user['role']}); listening/analytics history retained anonymised", before={"email": user["email"], "name": user["name"], "role": user["role"]}, conn=conn)
        conn.execute("DELETE FROM users WHERE id = ?", (user_id,))
    for p in copy_paths:
        try:
            Path(p).unlink(missing_ok=True)
        except OSError:
            pass
    return {"deleted": True, "user_id": user_id, "history_anonymized": True}


@router.post("/users/bulk")
def admin_bulk_users(request: Request, response: Response, payload: dict = Body(...), admin: dict = Depends(require_admin)):
    ids: list[str] = []
    for raw in (payload.get("ids") or [])[:200]:
        uid = clean_str(raw, 80)
        if uid and uid not in ids:
            ids.append(uid)
    if not ids:
        raise HTTPException(400, {"code": "no_users", "message": "Select at least one user."})
    action = str(payload.get("action") or "").lower()
    if action not in ("delete", "update"):
        raise HTTPException(400, {"code": "invalid_action", "message": "Bulk user action must be delete or update."})
    fields = payload.get("fields") if isinstance(payload.get("fields"), dict) else {}
    new_role = None
    new_locale = None
    if action == "update":
        if "role" in fields:
            new_role = str(fields.get("role") or "").upper()
            if new_role not in ROLES:
                raise HTTPException(400, {"code": "invalid_role", "message": "Role must be REGISTERED, REVIEWER or ADMIN."})
        if "locale" in fields:
            new_locale = fields.get("locale")
            if new_locale not in ("ar", "en"):
                raise HTTPException(400, {"code": "invalid_locale", "message": "Locale must be ar or en."})
        if new_role is None and new_locale is None:
            raise HTTPException(400, {"code": "no_fields", "message": "Choose a role or locale to update."})
    results: list[dict] = []
    changed = 0
    copy_paths: list[str] = []
    with db(write=True) as conn:
        for uid in ids:
            user = one(conn, "SELECT * FROM users WHERE id = ?", (uid,))
            if not user:
                results.append({"id": uid, "ok": False, "error": "not_found"})
                continue
            if action == "delete":
                if uid == admin["id"]:
                    results.append({"id": uid, "ok": False, "error": "self_delete_forbidden"})
                    continue
                if user["role"] == "ADMIN" and scalar(conn, "SELECT COUNT(*) FROM users WHERE role = 'ADMIN'", default=0) <= 1:
                    results.append({"id": uid, "ok": False, "error": "last_admin"})
                    continue
                uploads = scalar(conn, "SELECT COUNT(*) FROM upload_requests WHERE user_id = ?", (uid,), default=0)
                corrections = scalar(conn, "SELECT COUNT(*) FROM corrections WHERE user_id = ?", (uid,), default=0)
                if uploads or corrections:
                    results.append({"id": uid, "ok": False, "error": "has_dependencies"})
                    continue
                copy_paths.extend(r["path"] for r in rows(conn, "SELECT path FROM download_copies WHERE user_id = ? AND path IS NOT NULL", (uid,)))
                audit("user.bulk_delete", admin, "user", uid, f"Bulk-deleted user {user['email']} ({user['role']}); listening/analytics history retained anonymised", before={"email": user["email"], "name": user["name"], "role": user["role"]}, conn=conn)
                conn.execute("DELETE FROM users WHERE id = ?", (uid,))
                results.append({"id": uid, "ok": True})
                changed += 1
            else:
                updates: dict[str, Any] = {}
                role_changed = False
                if new_role is not None and new_role != user["role"]:
                    if uid == admin["id"]:
                        results.append({"id": uid, "ok": False, "error": "self_role_change_forbidden"})
                        continue
                    if user["role"] == "ADMIN" and new_role != "ADMIN" and scalar(conn, "SELECT COUNT(*) FROM users WHERE role = 'ADMIN'", default=0) <= 1:
                        results.append({"id": uid, "ok": False, "error": "last_admin"})
                        continue
                    updates["role"] = new_role
                    role_changed = True
                if new_locale is not None and new_locale != user["locale"]:
                    updates["locale"] = new_locale
                if not updates:
                    results.append({"id": uid, "ok": True, "changed": False})
                    continue
                sets = ", ".join(f"{k} = ?" for k in updates)
                conn.execute(f"UPDATE users SET {sets}, updated_at = ? WHERE id = ?", list(updates.values()) + [now_iso(), uid])
                if role_changed:
                    conn.execute("UPDATE users SET session_version = session_version + 1 WHERE id = ?", (uid,))
                    revoke_user_sessions(conn, uid)
                audit("user.bulk_update", admin, "user", uid, f"Bulk-updated user {user['email']}" + (" (role changed; sessions revoked)" if role_changed else ""), before={"role": user["role"], "locale": user["locale"]}, after=updates, conn=conn)
                results.append({"id": uid, "ok": True, "changed": True, "role_changed": role_changed})
                changed += 1
    for p in copy_paths:
        try:
            Path(p).unlink(missing_ok=True)
        except OSError:
            pass
    return {"ok": True, "action": action, "changed": changed, "deleted": changed if action == "delete" else 0, "results": results}


# ===========================================================================
# Analytics & CSV export
# ===========================================================================
def _days_param(request: Request) -> int:
    try:
        days = int(request.query_params.get("days") or 30)
    except (TypeError, ValueError):
        days = 30
    return days if days in (7, 30, 90) else 30


@router.get("/analytics")
def admin_analytics(request: Request, response: Response, admin: dict = Depends(require_admin)):
    days = _days_param(request)
    data = analytics_summary(days)
    data["retention"] = {
        "analytics_days": int(get_setting("analytics_retention_days", 90) or 90),
        "errors_days": int(get_setting("errors_retention_days", 90) or 90),
        "audit_days": int(get_setting("audit_retention_days", 730) or 730),
    }
    return data


@router.get("/analytics/export")
def admin_analytics_export(request: Request, response: Response, admin: dict = Depends(require_admin)):
    days = _days_param(request)
    csv_text = analytics_csv(days)
    with db(write=True) as conn:
        audit("analytics.export", admin, "analytics", f"{days}d", f"Exported {days}-day analytics CSV", conn=conn)
    filename = f"tahbeer-analytics-{days}d-{now_utc().strftime('%Y%m%d')}.csv"
    return Response(content=csv_text.encode("utf-8"), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{filename}"', "Cache-Control": "private, no-store"})


# ===========================================================================
# Error reports
# ===========================================================================
@router.get("/errors")
def admin_list_errors(request: Request, response: Response, admin: dict = Depends(require_admin)):
    surface = (request.query_params.get("surface") or "").strip().lower()
    status_filter = (request.query_params.get("status") or "open").strip().lower()
    try:
        page = max(1, int(request.query_params.get("page") or 1))
        per_page = max(1, min(100, int(request.query_params.get("per_page") or 20)))
    except ValueError:
        page, per_page = 1, 20
    conn = connect()
    try:
        where = "1=1"
        params: list = []
        if surface in ("public", "staff"):
            where += " AND surface = ?"
            params.append(surface)
        if status_filter == "open":
            where += " AND resolved_at IS NULL"
        elif status_filter == "resolved":
            where += " AND resolved_at IS NOT NULL"
        total = one(conn, f"SELECT COUNT(*) AS c FROM error_groups WHERE {where}", params)["c"]
        items = rows(conn, f"SELECT * FROM error_groups WHERE {where} ORDER BY last_seen DESC, count DESC LIMIT ? OFFSET ?", params + [per_page, (page - 1) * per_page])
        counts = {
            "open": int(scalar(conn, "SELECT COUNT(*) FROM error_groups WHERE resolved_at IS NULL", default=0) or 0),
            "resolved": int(scalar(conn, "SELECT COUNT(*) FROM error_groups WHERE resolved_at IS NOT NULL", default=0) or 0),
            "public_open": int(scalar(conn, "SELECT COUNT(*) FROM error_groups WHERE resolved_at IS NULL AND surface = 'public'", default=0) or 0),
            "staff_open": int(scalar(conn, "SELECT COUNT(*) FROM error_groups WHERE resolved_at IS NULL AND surface = 'staff'", default=0) or 0),
        }
        return {"items": items, "total": int(total), "page": page, "per_page": per_page, "pages": max(1, (int(total) + per_page - 1) // per_page), "counts": counts, "surface": surface or "all", "status": status_filter}
    finally:
        conn.close()


@router.post("/errors/{error_id}/resolve")
def admin_resolve_error(error_id: int, request: Request, response: Response, admin: dict = Depends(require_admin)):
    with db(write=True) as conn:
        err = one(conn, "SELECT * FROM error_groups WHERE id = ?", (error_id,))
        if not err:
            raise HTTPException(404, {"code": "error_not_found", "message": "Error report not found."})
        if not err.get("resolved_at"):
            conn.execute("UPDATE error_groups SET resolved_at = ?, resolved_by = ? WHERE id = ?", (now_iso(), admin["id"], error_id))
            audit("error.resolve", admin, "error_group", str(error_id), f"Resolved error group {err['error_type']} — {err['message'][:120]}", conn=conn)
        return {"ok": True, "error": one(conn, "SELECT * FROM error_groups WHERE id = ?", (error_id,))}


@router.delete("/errors/{error_id}")
def admin_delete_error(error_id: int, request: Request, response: Response, admin: dict = Depends(require_admin)):
    with db(write=True) as conn:
        err = one(conn, "SELECT * FROM error_groups WHERE id = ?", (error_id,))
        if not err:
            raise HTTPException(404, {"code": "error_not_found", "message": "Error report not found."})
        conn.execute("DELETE FROM error_groups WHERE id = ?", (error_id,))
        audit("error.delete", admin, "error_group", str(error_id), f"Deleted error group {err['error_type']} — {err['message'][:120]}", before={"fingerprint": err["fingerprint"], "count": err["count"]}, conn=conn)
    return {"deleted": True}


@router.post("/errors/bulk")
def admin_bulk_errors(request: Request, response: Response, payload: dict = Body(...), admin: dict = Depends(require_admin)):
    ids: list[int] = []
    for raw in (payload.get("ids") or [])[:200]:
        try:
            val = int(raw)
        except (TypeError, ValueError):
            continue
        if val not in ids:
            ids.append(val)
    if not ids:
        raise HTTPException(400, {"code": "no_errors", "message": "Select at least one error group."})
    action = str(payload.get("action") or "").lower()
    if action not in ("resolve", "delete"):
        raise HTTPException(400, {"code": "invalid_action", "message": "Bulk error action must be resolve or delete."})
    results: list[dict] = []
    changed = 0
    with db(write=True) as conn:
        for eid in ids:
            err = one(conn, "SELECT * FROM error_groups WHERE id = ?", (eid,))
            if not err:
                results.append({"id": eid, "ok": False, "error": "not_found"})
                continue
            if action == "resolve":
                if not err.get("resolved_at"):
                    conn.execute("UPDATE error_groups SET resolved_at = ?, resolved_by = ? WHERE id = ?", (now_iso(), admin["id"], eid))
                    audit("error.bulk_resolve", admin, "error_group", str(eid), f"Bulk-resolved error group {err['error_type']} — {err['message'][:120]}", conn=conn)
                    changed += 1
                results.append({"id": eid, "ok": True})
            else:
                conn.execute("DELETE FROM error_groups WHERE id = ?", (eid,))
                audit("error.bulk_delete", admin, "error_group", str(eid), f"Bulk-deleted error group {err['error_type']} — {err['message'][:120]}", before={"fingerprint": err["fingerprint"], "count": err["count"]}, conn=conn)
                results.append({"id": eid, "ok": True})
                changed += 1
    return {"ok": True, "action": action, "changed": changed, "results": results}


# ===========================================================================
# Staff audit trail
# ===========================================================================
STAFF_AUDIT_SORTS = {
    "created_at": "id",
    "actor": "actor_label COLLATE NOCASE",
    "action": "action COLLATE NOCASE",
    "entity_type": "COALESCE(entity_type, '') COLLATE NOCASE",
    "summary": "summary COLLATE NOCASE",
}


@router.get("/audit")
def admin_audit(request: Request, response: Response, admin: dict = Depends(require_admin)):
    qp = request.query_params
    actor = (qp.get("actor") or "").strip()[:120]
    action = (qp.get("action") or "").strip()[:120]
    entity_type = (qp.get("entity_type") or "").strip()[:80]
    q = (qp.get("q") or "").strip()[:120]
    sort = (qp.get("sort") or "created_at").lower()
    if sort not in STAFF_AUDIT_SORTS:
        sort = "created_at"
    order = (qp.get("order") or "desc").lower()
    if order not in ("asc", "desc"):
        order = "desc"
    try:
        page = max(1, int(qp.get("page") or 1))
        per_page = max(1, min(100, int(qp.get("per_page") or 50)))
    except ValueError:
        page, per_page = 1, 50
    fetch_all = str(qp.get("all") or "").strip().lower() in ("1", "true", "yes", "on")
    conn = connect()
    try:
        where = "1=1"
        params: list = []
        if actor:
            where += " AND (actor_label LIKE ? OR actor_id = ? OR actor_role = ?)"
            params += [f"%{actor}%", actor, actor.upper()]
        if action:
            where += " AND action LIKE ?"
            params.append(f"%{action}%")
        if entity_type:
            where += " AND entity_type = ?"
            params.append(entity_type)
        if q:
            where += " AND (summary LIKE ? OR entity_id LIKE ?)"
            params += [f"%{q}%", f"%{q}%"]
        # Per-column filters (see table_filters.py for the accepted syntax).
        sql, extra = date_bounds_sql("created_at", qp.get("created_from"), qp.get("created_to"))
        where += sql
        params += extra
        pred, extra = text_match_sql(["entity_id"], qp.get("entity_id"))
        if pred:
            where += f" AND {pred}"
            params += extra
        total = one(conn, f"SELECT COUNT(*) AS c FROM audit_log WHERE {where}", params)["c"]
        direction = "ASC" if order == "asc" else "DESC"
        order_by = f"{STAFF_AUDIT_SORTS[sort]} {direction}, id DESC"
        if fetch_all:
            items = rows(conn, f"SELECT * FROM audit_log WHERE {where} ORDER BY {order_by}", params)
        else:
            items = rows(conn, f"SELECT * FROM audit_log WHERE {where} ORDER BY {order_by} LIMIT ? OFFSET ?", params + [per_page, (page - 1) * per_page])
        for it in items:
            it["before"] = pj(it.pop("before_json", None), None)
            it["after"] = pj(it.pop("after_json", None), None)
        action_prefixes = [r["prefix"] for r in rows(conn, "SELECT DISTINCT substr(action, 1, instr(action || '.', '.') - 1) AS prefix FROM audit_log ORDER BY prefix")]
        actions = [r["action"] for r in rows(conn, "SELECT DISTINCT action FROM audit_log ORDER BY action LIMIT 500")]
        actors = [r["actor_label"] for r in rows(conn, "SELECT DISTINCT actor_label FROM audit_log WHERE actor_label != '' ORDER BY actor_label LIMIT 300")]
        data = {"items": items, "total": int(total), "page": page, "per_page": per_page, "pages": max(1, (int(total) + per_page - 1) // per_page), "action_prefixes": action_prefixes, "actions": actions, "actors": actors, "sort": sort, "order": order}
        if fetch_all:
            data["page"] = 1
            data["pages"] = 1
            data["per_page"] = len(items)
        if wants_ids(qp):
            data["ids"] = [r["id"] for r in rows(conn, f"SELECT id FROM audit_log WHERE {where} ORDER BY {order_by}", params)]
        return data
    finally:
        conn.close()


# ===========================================================================
# Recommendation sources, statistics and rebuilds
# ===========================================================================
def _rec_admin_state(conn) -> dict:
    settings_map = {
        "co_listening": bool(get_setting("rec_source_co_listening", True, conn)),
        "content": bool(get_setting("rec_source_content", True, conn)),
        "trending": bool(get_setting("rec_source_trending", True, conn)),
        "recs_ttl_hours": int(get_setting("recs_ttl_hours", 6, conn) or 6),
        "trending_window_days": int(get_setting("trending_window_days", 14, conn) or 14),
    }
    now = now_iso()
    count_rows = rows(conn, "SELECT source, COUNT(*) AS count FROM recommendations WHERE expires_at > ? GROUP BY source", (now,))
    total = scalar(conn, "SELECT COUNT(*) FROM recommendations WHERE expires_at > ?", (now,), default=0)
    profiles = scalar(conn, "SELECT COUNT(DISTINCT user_key) FROM recommendations WHERE expires_at > ?", (now,), default=0)
    runs = rows(conn, "SELECT id, started_at, finished_at, status, users_count, items_count, detail FROM recommendation_runs ORDER BY id DESC LIMIT 10")
    for r in runs:
        r["detail"] = pj(r.get("detail"), None)
    top_trending = rows(conn, "SELECT id, title, trending_score, play_count, duration_sec FROM tracks WHERE status = 'READY' ORDER BY trending_score DESC, play_count DESC LIMIT 8")
    return {
        "sources": settings_map,
        "stats": {
            "active_recommendations": int(total or 0),
            "profiles": int(profiles or 0),
            "expired_pending_rebuild": int(scalar(conn, "SELECT COUNT(*) FROM recommendations WHERE expires_at <= ?", (now,), default=0) or 0),
            "source_counts": {r["source"]: int(r["count"]) for r in count_rows},
            "trending_last_rebuilt_at": pj(get_setting("trending_last_rebuilt_at", None, conn), None),
            "ttl_hours": settings_map["recs_ttl_hours"],
        },
        "runs": runs,
        "top_trending": top_trending,
    }


@router.get("/recommendations")
def admin_recommendations(request: Request, response: Response, admin: dict = Depends(require_admin)):
    conn = connect()
    try:
        return _rec_admin_state(conn)
    finally:
        conn.close()


@router.patch("/recommendations/settings")
def admin_recommendations_settings(request: Request, response: Response, payload: dict = Body(...), admin: dict = Depends(require_admin)):
    with db(write=True) as conn:
        before = _rec_admin_state(conn)["sources"]
        mapping = {"co_listening": "rec_source_co_listening", "content": "rec_source_content", "trending": "rec_source_trending"}
        new_sources = {k: before[k] for k in ("co_listening", "content", "trending")}
        for k, skey in mapping.items():
            if k in payload:
                new_sources[k] = bool(payload[k])
        if not any(new_sources.values()):
            raise HTTPException(400, {"code": "at_least_one_source", "message": "At least one recommendation source must remain enabled."})
        for k, skey in mapping.items():
            if k in payload:
                set_setting(skey, new_sources[k], conn)
        if "recs_ttl_hours" in payload:
            try:
                ttl = int(payload["recs_ttl_hours"])
            except (TypeError, ValueError):
                raise HTTPException(400, {"code": "invalid_ttl", "message": "Recommendation TTL must be between 1 and 24 hours."})
            if not 1 <= ttl <= 24:
                raise HTTPException(400, {"code": "invalid_ttl", "message": "Recommendation TTL must be between 1 and 24 hours."})
            set_setting("recs_ttl_hours", ttl, conn)
        if "trending_window_days" in payload:
            try:
                wd = int(payload["trending_window_days"])
            except (TypeError, ValueError):
                raise HTTPException(400, {"code": "invalid_window", "message": "Trending window must be between 7 and 30 days."})
            if not 7 <= wd <= 30:
                raise HTTPException(400, {"code": "invalid_window", "message": "Trending window must be between 7 and 30 days."})
            set_setting("trending_window_days", wd, conn)
        job_id = enqueue_job(conn, "rebuild_recommendations", {"trigger": "settings_changed"}, max_attempts=1, dedupe=False)
        audit("recommendations.settings", admin, "recommendations", "sources", "Updated recommendation controls; rebuild queued", before=before, after={**_rec_admin_state(conn)["sources"], "job_id": job_id}, conn=conn)
        return {"ok": True, "job_id": job_id, **_rec_admin_state(conn)}


@router.post("/recommendations/rebuild")
def admin_recommendations_rebuild(request: Request, response: Response, admin: dict = Depends(require_admin)):
    with db(write=True) as conn:
        job_id = enqueue_job(conn, "rebuild_recommendations", {"trigger": "manual"}, max_attempts=1)
        audit("recommendations.rebuild", admin, "recommendations", "all", f"Queued manual recommendation rebuild (job #{job_id})", conn=conn)
    return {"ok": True, "queued": True, "job_id": job_id}


@router.post("/recommendations/trending/rebuild")
def admin_trending_rebuild(request: Request, response: Response, admin: dict = Depends(require_admin)):
    with db(write=True) as conn:
        job_id = enqueue_job(conn, "rebuild_trending", {}, max_attempts=1)
        audit("trending.rebuild", admin, "recommendations", "trending", f"Queued manual trending recompute (job #{job_id})", conn=conn)
    return {"ok": True, "queued": True, "job_id": job_id}


# ===========================================================================
# Hadith reference corpora
# ===========================================================================
def _corpus_view(conn, c: dict) -> dict:
    count = scalar(conn, "SELECT COUNT(*) FROM hadith_entries WHERE corpus_id = ?", (c["id"],), default=0)
    return {"id": c["id"], "name_ar": c["name_ar"], "name_en": c.get("name_en") or "", "description_ar": c.get("description_ar") or "", "description_en": c.get("description_en") or "", "source_url": c.get("source_url") or "", "enabled": bool(c["enabled"]), "entry_count": int(count or 0), "created_at": c["created_at"], "updated_at": c["updated_at"]}


@router.get("/hadith/corpora")
def admin_hadith_corpora(request: Request, response: Response, admin: dict = Depends(require_admin)):
    conn = connect()
    try:
        return {"items": [_corpus_view(conn, c) for c in rows(conn, "SELECT * FROM hadith_corpora ORDER BY name_ar")]}
    finally:
        conn.close()


@router.post("/hadith/corpora")
def admin_create_corpus(request: Request, response: Response, payload: dict = Body(...), admin: dict = Depends(require_admin)):
    name_ar = clean_str(payload.get("name_ar"), 160)
    if not name_ar:
        raise HTTPException(400, {"code": "name_required", "message": "Arabic corpus name is required."})
    cid = "hc-" + new_id(6)
    now = now_iso()
    with db(write=True) as conn:
        conn.execute(
            "INSERT INTO hadith_corpora(id, name_ar, name_en, description_ar, description_en, source_url, enabled, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
            (cid, name_ar, clean_str(payload.get("name_en"), 160) or None, clean_multiline(payload.get("description_ar") or "", 1500), clean_multiline(payload.get("description_en") or "", 1500), clean_str(payload.get("source_url"), 400) or None, 1 if payload.get("enabled", True) else 0, now, now),
        )
        audit("hadith_corpus.create", admin, "hadith_corpus", cid, f"Created Hadith corpus «{name_ar}»", conn=conn)
        return {"corpus": _corpus_view(conn, one(conn, "SELECT * FROM hadith_corpora WHERE id = ?", (cid,)))}


@router.patch("/hadith/corpora/{corpus_id}")
def admin_update_corpus(corpus_id: str, request: Request, response: Response, payload: dict = Body(...), admin: dict = Depends(require_admin)):
    with db(write=True) as conn:
        c = one(conn, "SELECT * FROM hadith_corpora WHERE id = ?", (corpus_id,))
        if not c:
            raise HTTPException(404, {"code": "corpus_not_found", "message": "Hadith corpus not found."})
        before = _corpus_view(conn, c)
        fields: dict = {}
        if "name_ar" in payload:
            name = clean_str(payload.get("name_ar"), 160)
            if not name:
                raise HTTPException(400, {"code": "name_required", "message": "Arabic corpus name is required."})
            fields["name_ar"] = name
        if "name_en" in payload:
            fields["name_en"] = clean_str(payload.get("name_en"), 160) or None
        if "description_ar" in payload:
            fields["description_ar"] = clean_multiline(payload.get("description_ar") or "", 1500)
        if "description_en" in payload:
            fields["description_en"] = clean_multiline(payload.get("description_en") or "", 1500)
        if "source_url" in payload:
            fields["source_url"] = clean_str(payload.get("source_url"), 400) or None
        if "enabled" in payload:
            fields["enabled"] = 1 if payload.get("enabled") else 0
        if fields:
            sets = ", ".join(f"{k} = ?" for k in fields)
            conn.execute(f"UPDATE hadith_corpora SET {sets}, updated_at = ? WHERE id = ?", list(fields.values()) + [now_iso(), corpus_id])
        c2 = one(conn, "SELECT * FROM hadith_corpora WHERE id = ?", (corpus_id,))
        audit("hadith_corpus.update", admin, "hadith_corpus", corpus_id, f"Updated Hadith corpus «{c2['name_ar']}»", before=before, after={**fields, "entry_count": _corpus_view(conn, c2)["entry_count"]}, conn=conn)
        return {"corpus": _corpus_view(conn, c2)}


@router.delete("/hadith/corpora/{corpus_id}")
def admin_delete_corpus(corpus_id: str, request: Request, response: Response, admin: dict = Depends(require_admin)):
    with db(write=True) as conn:
        c = one(conn, "SELECT * FROM hadith_corpora WHERE id = ?", (corpus_id,))
        if not c:
            raise HTTPException(404, {"code": "corpus_not_found", "message": "Hadith corpus not found."})
        view = _corpus_view(conn, c)
        conn.execute("DELETE FROM hadith_corpora WHERE id = ?", (corpus_id,))
        audit("hadith_corpus.delete", admin, "hadith_corpus", corpus_id, f"Deleted Hadith corpus «{c['name_ar']}» with {view['entry_count']} entries", before=view, conn=conn)
    return {"deleted": True}


STAFF_HADITH_ENTRY_SORTS = {
    "position": "position, number, id",
    "number": "number",
    "book": "book_ar COLLATE NOCASE",
    "chapter": "chapter_ar COLLATE NOCASE",
    "reference": "COALESCE(reference, '') COLLATE NOCASE",
    "text": "text_ar COLLATE NOCASE",
}


@router.get("/hadith/corpora/{corpus_id}/entries")
def admin_list_entries(corpus_id: str, request: Request, response: Response, admin: dict = Depends(require_admin)):
    q = (request.query_params.get("q") or "").strip()[:120]
    sort = (request.query_params.get("sort") or "position").lower()
    if sort not in STAFF_HADITH_ENTRY_SORTS:
        sort = "position"
    order = (request.query_params.get("order") or "asc").lower()
    if order not in ("asc", "desc"):
        order = "asc"
    try:
        page = max(1, int(request.query_params.get("page") or 1))
        per_page = max(1, min(100, int(request.query_params.get("per_page") or 25)))
    except ValueError:
        page, per_page = 1, 25
    conn = connect()
    try:
        c = one(conn, "SELECT * FROM hadith_corpora WHERE id = ?", (corpus_id,))
        if not c:
            raise HTTPException(404, {"code": "corpus_not_found", "message": "Hadith corpus not found."})
        where = "corpus_id = ?"
        params: list = [corpus_id]
        if q:
            pat = f"%{q}%"
            where += " AND (book_ar LIKE ? OR chapter_ar LIKE ? OR text_ar LIKE ? OR CAST(number AS TEXT) LIKE ?)"
            params += [pat, pat, pat, pat]
        total = one(conn, f"SELECT COUNT(*) AS c FROM hadith_entries WHERE {where}", params)["c"]
        direction = "ASC" if order == "asc" else "DESC"
        orders = STAFF_HADITH_ENTRY_SORTS[sort]
        order_sql = ", ".join(f"{part.strip()} {direction}" for part in orders.split(",")) if sort != "position" else f"position {direction}, number {direction}, id {direction}"
        entries = rows(conn, f"SELECT * FROM hadith_entries WHERE {where} ORDER BY {order_sql} LIMIT ? OFFSET ?", params + [per_page, (page - 1) * per_page])
        return {"corpus": _corpus_view(conn, c), "items": entries, "total": int(total), "page": page, "per_page": per_page, "pages": max(1, (int(total) + per_page - 1) // per_page), "sort": sort, "order": order}
    finally:
        conn.close()


def _validate_entry_fields(data: dict, *, partial: bool) -> dict:
    out: dict = {}
    for key, maxlen, required in (("book_ar", 200, True), ("book_en", 200, False), ("chapter_ar", 200, True), ("chapter_en", 200, False), ("text_ar", 8000, True), ("reference", 300, False)):
        if not partial or key in data:
            val = clean_multiline(data.get(key) or "", maxlen) if key == "text_ar" else clean_str(data.get(key), maxlen)
            if required and not val:
                raise HTTPException(400, {"code": "entry_field_required", "message": f"{key} is required."})
            out[key] = val or None if not required else val
    if not partial or "number" in data:
        try:
            num = int(data.get("number"))
        except (TypeError, ValueError):
            raise HTTPException(400, {"code": "invalid_number", "message": "Hadith number must be a positive integer."})
        if num < 1:
            raise HTTPException(400, {"code": "invalid_number", "message": "Hadith number must be positive."})
        out["number"] = num
    return out


@router.post("/hadith/corpora/{corpus_id}/entries")
def admin_create_entry(corpus_id: str, request: Request, response: Response, payload: dict = Body(...), admin: dict = Depends(require_admin)):
    fields = _validate_entry_fields(payload, partial=False)
    with db(write=True) as conn:
        c = one(conn, "SELECT * FROM hadith_corpora WHERE id = ?", (corpus_id,))
        if not c:
            raise HTTPException(404, {"code": "corpus_not_found", "message": "Hadith corpus not found."})
        if one(conn, "SELECT id FROM hadith_entries WHERE corpus_id = ? AND book_ar = ? AND chapter_ar = ? AND number = ?", (corpus_id, fields["book_ar"], fields["chapter_ar"], fields["number"])):
            raise HTTPException(409, {"code": "duplicate_entry", "message": "An entry with this book, chapter and number already exists in the corpus."})
        eid = "he-" + new_id(8)
        now = now_iso()
        pos = scalar(conn, "SELECT COALESCE(MAX(position), -1) + 1 FROM hadith_entries WHERE corpus_id = ?", (corpus_id,), default=0)
        conn.execute(
            "INSERT INTO hadith_entries(id, corpus_id, book_ar, book_en, chapter_ar, chapter_en, number, text_ar, reference, position, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            (eid, corpus_id, fields["book_ar"], fields.get("book_en"), fields["chapter_ar"], fields.get("chapter_en"), fields["number"], fields["text_ar"], fields.get("reference"), pos, now, now),
        )
        audit("hadith_entry.create", admin, "hadith_entry", eid, f"Added Hadith {fields['number']} ({fields['book_ar']} / {fields['chapter_ar']}) to «{c['name_ar']}»", after=fields, conn=conn)
        return {"entry": one(conn, "SELECT * FROM hadith_entries WHERE id = ?", (eid,))}


@router.patch("/hadith/entries/{entry_id}")
def admin_update_entry(entry_id: str, request: Request, response: Response, payload: dict = Body(...), admin: dict = Depends(require_admin)):
    with db(write=True) as conn:
        e = one(conn, "SELECT * FROM hadith_entries WHERE id = ?", (entry_id,))
        if not e:
            raise HTTPException(404, {"code": "entry_not_found", "message": "Hadith entry not found."})
        fields = _validate_entry_fields(payload, partial=True)
        merged = {**e, **fields}
        if one(conn, "SELECT id FROM hadith_entries WHERE corpus_id = ? AND book_ar = ? AND chapter_ar = ? AND number = ? AND id != ?", (e["corpus_id"], merged["book_ar"], merged["chapter_ar"], merged["number"], entry_id)):
            raise HTTPException(409, {"code": "duplicate_entry", "message": "Another entry already has this book, chapter and number."})
        if fields:
            sets = ", ".join(f"{k} = ?" for k in fields)
            conn.execute(f"UPDATE hadith_entries SET {sets}, updated_at = ? WHERE id = ?", list(fields.values()) + [now_iso(), entry_id])
        e2 = one(conn, "SELECT * FROM hadith_entries WHERE id = ?", (entry_id,))
        audit("hadith_entry.update", admin, "hadith_entry", entry_id, f"Updated Hadith entry {e2['number']} ({e2['book_ar']} / {e2['chapter_ar']})", before={k: e.get(k) for k in ("book_ar", "chapter_ar", "number", "text_ar", "reference")}, after=fields, conn=conn)
        return {"entry": e2}


@router.delete("/hadith/entries/{entry_id}")
def admin_delete_entry(entry_id: str, request: Request, response: Response, admin: dict = Depends(require_admin)):
    with db(write=True) as conn:
        e = one(conn, "SELECT * FROM hadith_entries WHERE id = ?", (entry_id,))
        if not e:
            raise HTTPException(404, {"code": "entry_not_found", "message": "Hadith entry not found."})
        conn.execute("DELETE FROM hadith_entries WHERE id = ?", (entry_id,))
        audit("hadith_entry.delete", admin, "hadith_entry", entry_id, f"Deleted Hadith entry {e['number']} ({e['book_ar']} / {e['chapter_ar']})", before={"book_ar": e["book_ar"], "chapter_ar": e["chapter_ar"], "number": e["number"]}, conn=conn)
    return {"deleted": True}


@router.post("/hadith/entries/bulk")
def admin_bulk_entries(request: Request, response: Response, payload: dict = Body(...), admin: dict = Depends(require_admin)):
    ids: list[str] = []
    for raw in (payload.get("ids") or [])[:500]:
        eid = clean_str(raw, 80)
        if eid and eid not in ids:
            ids.append(eid)
    if not ids:
        raise HTTPException(400, {"code": "no_entries", "message": "Select at least one Hadith entry."})
    if str(payload.get("action") or "").lower() != "delete":
        raise HTTPException(400, {"code": "invalid_action", "message": "Bulk Hadith entry action must be delete."})
    results: list[dict] = []
    changed = 0
    with db(write=True) as conn:
        for eid in ids:
            e = one(conn, "SELECT * FROM hadith_entries WHERE id = ?", (eid,))
            if not e:
                results.append({"id": eid, "ok": False, "error": "not_found"})
                continue
            conn.execute("DELETE FROM hadith_entries WHERE id = ?", (eid,))
            audit("hadith_entry.delete", admin, "hadith_entry", eid, f"Bulk-deleted Hadith entry {e['number']} ({e['book_ar']} / {e['chapter_ar']})", before={"book_ar": e["book_ar"], "chapter_ar": e["chapter_ar"], "number": e["number"]}, conn=conn)
            results.append({"id": eid, "ok": True})
            changed += 1
    return {"ok": True, "action": "delete", "deleted": changed, "changed": changed, "results": results}


# ===========================================================================
# System settings
# ===========================================================================
SETTING_RULES: dict[str, tuple[str, int, int]] = {
    "analytics_retention_days": ("int", 7, 3650),
    "errors_retention_days": ("int", 7, 3650),
    "audit_retention_days": ("int", 30, 3650),
    "listening_retention_days": ("int", 30, 3650),
    "download_copy_days": ("int", 1, 90),
    "download_ttl_minutes": ("int", 5, 120),
    "recs_ttl_hours": ("int", 1, 24),
    "trending_window_days": ("int", 7, 30),
    "lyrics_auto_generate": ("bool", 0, 1),
    "rec_source_co_listening": ("bool", 0, 1),
    "rec_source_content": ("bool", 0, 1),
    "rec_source_trending": ("bool", 0, 1),
}


def _settings_state(conn) -> dict:
    values = {}
    for key, (typ, lo, hi) in SETTING_RULES.items():
        default = True if typ == "bool" and key != "lyrics_auto_generate" else (1 if key == "lyrics_auto_generate" else lo)
        raw = get_setting(key, default, conn)
        values[key] = bool(raw) if typ == "bool" else int(raw if raw is not None else default)
    return {
        "values": values,
        "rules": {k: {"type": t, "min": lo, "max": hi} for k, (t, lo, hi) in SETTING_RULES.items()},
        "system": {
            "env": settings.env,
            "production": settings.production,
            "email_mode": settings.email_mode(),
            "dev_links_enabled": settings.dev_links_enabled(),
            "smtp_configured": bool(settings.smtp_host),
            "sms_configured": bool(settings.sms_webhook_url or settings.sms_email_gateway),
            "google_configured": bool(settings.google_client_id and settings.google_client_secret),
            "whisper_quran_configured": bool(settings.whisper_quran_model and Path(settings.whisper_quran_model).exists()),
            "whisper_general_configured": bool(settings.whisper_general_model and Path(settings.whisper_general_model).exists()),
            "vosk_model_configured": bool(settings.vosk_model_path and Path(settings.vosk_model_path).exists()),
            "fpcalc_installed": bool(shutil.which(settings.fpcalc_bin)),
            "upload_max_mb": settings.max_upload_mb,
            "verify_max_mb": settings.max_verify_mb,
            "max_batch_files": settings.max_batch_files,
            "max_playlist_items": settings.max_playlist_items,
            "max_playlists": settings.max_playlists,
            "max_section_items": settings.max_section_items,
            "public_key": public_key_info(),
        },
        "outbox": {r["status"]: int(r["c"]) for r in rows(conn, "SELECT status, COUNT(*) AS c FROM notification_outbox GROUP BY status")},
        "recent_outbox": rows(conn, "SELECT id, channel, recipient, subject, status, error, created_at, sent_at FROM notification_outbox ORDER BY created_at DESC LIMIT 10"),
    }


@router.get("/settings")
def admin_get_settings(request: Request, response: Response, admin: dict = Depends(require_admin)):
    conn = connect()
    try:
        return _settings_state(conn)
    finally:
        conn.close()


@router.patch("/settings")
def admin_patch_settings(request: Request, response: Response, payload: dict = Body(...), admin: dict = Depends(require_admin)):
    if not isinstance(payload, dict) or not payload:
        raise HTTPException(400, {"code": "empty_settings", "message": "No settings supplied."})
    updates: dict[str, Any] = {}
    for key, raw in payload.items():
        if key not in SETTING_RULES:
            raise HTTPException(400, {"code": "unknown_setting", "message": f"Setting '{key}' cannot be changed."})
        typ, lo, hi = SETTING_RULES[key]
        if typ == "bool":
            updates[key] = bool(raw)
        else:
            try:
                val = int(raw)
            except (TypeError, ValueError):
                raise HTTPException(400, {"code": "invalid_setting", "message": f"{key} must be an integer."})
            if not lo <= val <= hi:
                raise HTTPException(400, {"code": "invalid_setting", "message": f"{key} must be between {lo} and {hi}."})
            updates[key] = val
    with db(write=True) as conn:
        before = _settings_state(conn)["values"]
        merged = {**before, **updates}
        if not (merged["rec_source_co_listening"] or merged["rec_source_content"] or merged["rec_source_trending"]):
            raise HTTPException(400, {"code": "at_least_one_source", "message": "At least one recommendation source must remain enabled."})
        for k, v in updates.items():
            set_setting(k, v, conn)
        after = _settings_state(conn)["values"]
        audit("settings.update", admin, "settings", "system", f"Updated system settings: {', '.join(sorted(updates.keys()))}", before=before, after=after, conn=conn)
        return {"ok": True, "settings": _settings_state(conn)}


STAFF_OUTBOX_SORTS = {
    "created_at": "created_at",
    "sent_at": "COALESCE(sent_at, '')",
    "channel": "channel",
    "recipient": "recipient COLLATE NOCASE",
    "status": "status",
    "subject": "subject COLLATE NOCASE",
}


@router.get("/outbox")
def admin_list_outbox(request: Request, response: Response, admin: dict = Depends(require_admin)):
    qp = request.query_params
    q = (qp.get("q") or "").strip()[:120]
    channel = (qp.get("channel") or "").lower()
    if channel not in ("email", "sms"):
        channel = ""
    status = (qp.get("status") or "").upper()
    if status not in ("QUEUED", "SENT", "SKIPPED", "FAILED"):
        status = ""
    sort = (qp.get("sort") or "created_at").lower()
    if sort not in STAFF_OUTBOX_SORTS:
        sort = "created_at"
    order = (qp.get("order") or "desc").lower()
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
        if channel:
            where += " AND channel = ?"
            params.append(channel)
        if status:
            where += " AND status = ?"
            params.append(status)
        if q:
            pred, extra = text_match_sql(["id", "recipient", "subject", "error"], q)
            if pred:
                where += f" AND {pred}"
                params += extra
        for columns, key in ((["recipient"], "recipient"), (["subject"], "subject"), (["error"], "note")):
            pred, extra = text_match_sql(columns, qp.get(key))
            if pred:
                where += f" AND {pred}"
                params += extra
        sql, extra = date_bounds_sql("created_at", qp.get("created_from"), qp.get("created_to"))
        where += sql
        params += extra
        sql, extra = date_bounds_sql("sent_at", qp.get("sent_from"), qp.get("sent_to"))
        where += sql
        params += extra
        total = one(conn, f"SELECT COUNT(*) AS c FROM notification_outbox WHERE {where}", params)["c"]
        direction = "ASC" if order == "asc" else "DESC"
        order_by = f"{STAFF_OUTBOX_SORTS[sort]} {direction}, id"
        items = rows(conn, f"SELECT id, channel, recipient, subject, status, error, created_at, sent_at FROM notification_outbox WHERE {where} ORDER BY {order_by} LIMIT ? OFFSET ?", params + [per_page, (page - 1) * per_page])
        data = {"items": items, "total": int(total), "page": page, "per_page": per_page, "pages": max(1, (int(total) + per_page - 1) // per_page), "sort": sort, "order": order}
        if wants_ids(qp):
            data["ids"] = [r["id"] for r in rows(conn, f"SELECT id FROM notification_outbox WHERE {where} ORDER BY {order_by}", params)]
        return data
    finally:
        conn.close()


@router.post("/outbox/bulk")
def admin_bulk_outbox(request: Request, response: Response, payload: dict = Body(...), admin: dict = Depends(require_admin)):
    ids: list[str] = []
    for raw in (payload.get("ids") or [])[:200]:
        oid = clean_str(raw, 80)
        if oid and oid not in ids:
            ids.append(oid)
    if not ids:
        raise HTTPException(400, {"code": "no_messages", "message": "Select at least one outbox message."})
    if str(payload.get("action") or "").lower() != "delete":
        raise HTTPException(400, {"code": "invalid_action", "message": "Bulk outbox action must be delete."})
    results: list[dict] = []
    changed = 0
    with db(write=True) as conn:
        for oid in ids:
            row = one(conn, "SELECT * FROM notification_outbox WHERE id = ?", (oid,))
            if not row:
                results.append({"id": oid, "ok": False, "error": "not_found"})
                continue
            conn.execute("DELETE FROM notification_outbox WHERE id = ?", (oid,))
            audit("outbox.delete", admin, "notification_outbox", oid, f"Deleted outbox message {row['channel']} to {row['recipient']} ({row['status']})", before={"recipient": row["recipient"], "subject": row["subject"], "status": row["status"]}, conn=conn)
            results.append({"id": oid, "ok": True})
            changed += 1
    return {"ok": True, "action": "delete", "deleted": changed, "changed": changed, "results": results}


# ===========================================================================
# Manual retention sweep / outbox drain (admin convenience)
# ===========================================================================
@router.post("/maintenance/retention")
def admin_run_retention(request: Request, response: Response, admin: dict = Depends(require_admin)):
    counts = run_retention_cleanup()
    with db(write=True) as conn:
        audit("settings.retention_sweep", admin, "system", "retention", "Ran retention cleanup manually", after=counts, conn=conn)
    return {"ok": True, "counts": counts}


@router.post("/maintenance/outbox")
def admin_drain_outbox(request: Request, response: Response, admin: dict = Depends(require_admin)):
    job_id = enqueue_job_best_effort("deliver_outbox", {}, max_attempts=2, dedupe=False)
    return {"ok": True, "job_id": job_id}