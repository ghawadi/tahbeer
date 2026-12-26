"""Listener library API: favorites, playlists, private ratings/comments,
per-user downloads, notifications and audio upload requests."""
from __future__ import annotations

import json
import logging
import os
import re
import shutil
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel

from ..analytics import record_event
from ..config import settings
from ..db import audit, connect, db, get_setting, j, new_id, now_iso, one, pj, rows, scalar
from ..jobs import enqueue_job, enqueue_job_best_effort
from ..media import probe_audio, validate_artwork_bytes
from ..pipeline import private_hash_for
from ..queries import parse_filters
from ..security import get_optional_public_user, hash_token, pseudo_user, random_token, require_public_user, sign_token, verify_token
from ..serializers import serialize_track
from ..track_service import (
    ROOT_HADITH,
    ROOT_HIDAA,
    ROOT_NASHEEDS,
    find_or_create_performer,
    find_or_create_place,
    genre_root_id,
    invalidate_download_copies,
)
from ..utils import clean_multiline, clean_str, format_hadith_subtitle, is_valid_email, iso, new_id as _nid, normalize_recording_date, now_utc, parse_iso, place_display

log = logging.getLogger("tahbeer.library")
router = APIRouter(prefix="/api", tags=["library"])


def _abs(raw: str | None) -> Path | None:
    if not raw:
        return None
    p = Path(raw)
    return p if p.is_absolute() else settings.data_dir / p


def _track_for_user(conn, user: dict, track_id: str) -> dict:
    t = one(conn, "SELECT * FROM tracks WHERE id = ? AND status = 'READY'", (track_id,))
    if not t:
        raise HTTPException(404, {"code": "track_not_found", "message": "Recording not found."})
    return t


# ---------------------------------------------------------------------------
# Favorites & bulk library actions
# ---------------------------------------------------------------------------
@router.get("/favorites")
def list_favorites(request: Request, response: Response, user: dict = Depends(require_public_user)):
    q = (request.query_params.get("q") or "").strip()[:100]
    sort = (request.query_params.get("sort") or "favorited_at").strip()
    order = (request.query_params.get("order") or "desc").lower()
    shuffle = request.query_params.get("shuffle") in ("1", "true")
    conn = connect()
    try:
        sort_map = {
            "favorited_at": "f.created_at",
            "title": "t.title COLLATE NOCASE",
            "upload_date": "COALESCE(t.published_at, t.created_at)",
            "play_count": "t.play_count",
            "length": "t.duration_sec",
            "performer": "COALESCE((SELECT p.name_ar FROM track_performers tp JOIN performers p ON p.id = tp.performer_id WHERE tp.track_id = t.id ORDER BY tp.position LIMIT 1), '')",
        }
        expr = sort_map.get(sort, sort_map["favorited_at"])
        direction = "ASC" if order == "asc" else "DESC"
        if shuffle:
            expr, direction = "RANDOM()", ""
        items = rows(
            conn,
            f"SELECT t.* FROM favorites f JOIN tracks t ON t.id = f.track_id WHERE f.user_id = ? AND t.status = 'READY' ORDER BY {expr} {direction}",
            (user["id"],),
        )
        if q:
            from ..utils import normalize_search_text
            nq = normalize_search_text(q)
            filtered = []
            for t in items:
                card = serialize_track(conn, t, user=user)
                hay = normalize_search_text(" ".join([card["title"], " ".join(p["name_ar"] + " " + (p["name_en"] or "") for p in card["performers"]), (card.get("place") or {}).get("display_ar", "") if card.get("place") else "", card.get("subtitle_ref") or ""]))
                if all(tok in hay for tok in nq.split()):
                    filtered.append(t)
            items = filtered
        return {"items": [serialize_track(conn, t, user=user) for t in items], "total": len(items)}
    finally:
        conn.close()


@router.post("/favorites/{track_id}")
def add_favorite(track_id: str, request: Request, response: Response, user: dict = Depends(require_public_user)):
    with db(write=True) as conn:
        _track_for_user(conn, user, track_id)
        conn.execute("INSERT OR IGNORE INTO favorites(user_id, track_id, created_at) VALUES (?,?,?)", (user["id"], track_id, now_iso()))
        record_event(conn, "favorite", surface="public", path=f"/tracks/{track_id}", user_pseudo=pseudo_user(user["id"]), track_id=track_id)
    return {"ok": True, "is_favorite": True}


@router.delete("/favorites/{track_id}")
def remove_favorite(track_id: str, response: Response, user: dict = Depends(require_public_user)):
    with db(write=True) as conn:
        conn.execute("DELETE FROM favorites WHERE user_id = ? AND track_id = ?", (user["id"], track_id))
    return {"ok": True, "is_favorite": False}


class BulkLibraryIn(BaseModel):
    action: str
    track_ids: list[str] = []
    playlist_id: str | None = None
    rating: int | None = None


@router.post("/library/bulk")
def bulk_library(payload: BulkLibraryIn, response: Response, user: dict = Depends(require_public_user)):
    ids = []
    for tid in payload.track_ids[:100]:
        s = clean_str(tid, 40)
        if s and s not in ids:
            ids.append(s)
    if not ids:
        raise HTTPException(400, {"code": "no_tracks", "message": "Select at least one recording."})
    affected = 0
    now = now_iso()
    with db(write=True) as conn:
        ready_ids = [r["id"] for r in rows(conn, f"SELECT id FROM tracks WHERE status = 'READY' AND id IN ({','.join('?' for _ in ids)})", ids)]
        if payload.action == "favorite":
            for tid in ready_ids:
                conn.execute("INSERT OR IGNORE INTO favorites(user_id, track_id, created_at) VALUES (?,?,?)", (user["id"], tid, now))
                affected += 1
        elif payload.action == "unfavorite":
            for tid in ready_ids:
                cur = conn.execute("DELETE FROM favorites WHERE user_id = ? AND track_id = ?", (user["id"], tid))
                affected += cur.rowcount
        elif payload.action == "playlist_add":
            pid = clean_str(payload.playlist_id or "", 80)
            pl = one(conn, "SELECT * FROM playlists WHERE id = ? AND user_id = ?", (pid, user["id"]))
            if not pl:
                raise HTTPException(404, {"code": "playlist_not_found", "message": "Playlist not found."})
            max_items = int(get_setting("max_playlist_items", settings.max_playlist_items) or settings.max_playlist_items)
            current = scalar(conn, "SELECT COUNT(*) FROM playlist_items WHERE playlist_id = ?", (pid,), default=0)
            pos = scalar(conn, "SELECT COALESCE(MAX(position), -1) + 1 FROM playlist_items WHERE playlist_id = ?", (pid,), default=0)
            for tid in ready_ids:
                if current >= max_items:
                    break
                exists = one(conn, "SELECT 1 AS x FROM playlist_items WHERE playlist_id = ? AND track_id = ?", (pid, tid))
                if exists:
                    continue
                conn.execute("INSERT INTO playlist_items(playlist_id, track_id, position, added_at) VALUES (?,?,?,?)", (pid, tid, pos, now))
                pos += 1
                current += 1
                affected += 1
            conn.execute("UPDATE playlists SET updated_at = ? WHERE id = ?", (now, pid))
        elif payload.action == "rating":
            if payload.rating is None or not (1 <= int(payload.rating) <= 5):
                raise HTTPException(400, {"code": "invalid_rating", "message": "Rating must be between 1 and 5."})
            for tid in ready_ids:
                conn.execute(
                    "INSERT INTO ratings(user_id, track_id, rating, created_at, updated_at) VALUES (?,?,?,?,?) ON CONFLICT(user_id, track_id) DO UPDATE SET rating = excluded.rating, updated_at = excluded.updated_at",
                    (user["id"], tid, int(payload.rating), now, now),
                )
                invalidate_download_copies(conn, tid, user["id"])
                affected += 1
        else:
            raise HTTPException(400, {"code": "invalid_action", "message": "Unsupported bulk action."})
    return {"ok": True, "affected": affected, "action": payload.action}


# ---------------------------------------------------------------------------
# Private ratings & comments (one per user per track)
# ---------------------------------------------------------------------------
class RatingIn(BaseModel):
    rating: int | None = None


@router.put("/tracks/{track_id}/rating")
def set_rating(track_id: str, payload: RatingIn, response: Response, user: dict = Depends(require_public_user)):
    now = now_iso()
    with db(write=True) as conn:
        _track_for_user(conn, user, track_id)
        if payload.rating is None:
            conn.execute("DELETE FROM ratings WHERE user_id = ? AND track_id = ?", (user["id"], track_id))
            rating = None
        else:
            if not (1 <= int(payload.rating) <= 5):
                raise HTTPException(400, {"code": "invalid_rating", "message": "Rating must be 1–5."})
            rating = int(payload.rating)
            conn.execute(
                "INSERT INTO ratings(user_id, track_id, rating, created_at, updated_at) VALUES (?,?,?,?,?) ON CONFLICT(user_id, track_id) DO UPDATE SET rating = excluded.rating, updated_at = excluded.updated_at",
                (user["id"], track_id, rating, now, now),
            )
        invalid = invalidate_download_copies(conn, track_id, user["id"])
    return {"ok": True, "rating": rating, "downloads_invalidated": invalid}


class CommentIn(BaseModel):
    body: str | None = None


@router.put("/tracks/{track_id}/comment")
def set_comment(track_id: str, payload: CommentIn, response: Response, user: dict = Depends(require_public_user)):
    raw = payload.body
    body = "" if raw is None else str(raw).strip()
    if body and len(body) > 4000:
        raise HTTPException(400, {"code": "comment_too_long", "message": "Private comment must be at most 4,000 characters."})
    now = now_iso()
    with db(write=True) as conn:
        _track_for_user(conn, user, track_id)
        if not body:
            conn.execute("DELETE FROM comments WHERE user_id = ? AND track_id = ?", (user["id"], track_id))
            saved = None
        else:
            saved = body
            conn.execute(
                "INSERT INTO comments(user_id, track_id, body, created_at, updated_at) VALUES (?,?,?,?,?) ON CONFLICT(user_id, track_id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at",
                (user["id"], track_id, saved, now, now),
            )
        invalid = invalidate_download_copies(conn, track_id, user["id"])
    return {"ok": True, "comment": saved, "downloads_invalidated": invalid}


# ---------------------------------------------------------------------------
# Playlists
# ---------------------------------------------------------------------------
def _playlist_summary(conn, pl: dict) -> dict:
    stats = one(conn, "SELECT COUNT(*) AS items, COALESCE(SUM(t.duration_sec), 0) AS duration FROM playlist_items pi JOIN tracks t ON t.id = pi.track_id AND t.status = 'READY' WHERE pi.playlist_id = ?", (pl["id"],))
    covers = [r["id"] for r in rows(conn, "SELECT pi.track_id AS id FROM playlist_items pi JOIN tracks t ON t.id = pi.track_id AND t.status = 'READY' WHERE pi.playlist_id = ? AND t.artwork_path IS NOT NULL ORDER BY pi.position LIMIT 4", (pl["id"],))]
    return {
        "id": pl["id"], "name": pl["name"], "description": pl["description"], "position": pl["position"],
        "item_count": int(stats["items"] or 0), "duration_sec": round(float(stats["duration"] or 0), 2),
        "cover_urls": [f"/api/media/artwork/{cid}" for cid in covers],
        "created_at": pl["created_at"], "updated_at": pl["updated_at"],
    }


def _own_playlist(conn, user: dict, playlist_id: str) -> dict:
    pl = one(conn, "SELECT * FROM playlists WHERE id = ? AND user_id = ?", (playlist_id, user["id"]))
    if not pl:
        raise HTTPException(404, {"code": "playlist_not_found", "message": "Playlist not found."})
    return pl


@router.get("/playlists")
def list_playlists(request: Request, response: Response, user: dict = Depends(require_public_user)):
    sort = (request.query_params.get("sort") or "custom").strip()
    order_map = {"custom": "position ASC, created_at ASC", "name_asc": "name COLLATE NOCASE ASC", "name_desc": "name COLLATE NOCASE DESC"}
    order_sql = order_map.get(sort, order_map["custom"])
    conn = connect()
    try:
        pls = rows(conn, f"SELECT * FROM playlists WHERE user_id = ? ORDER BY {order_sql}", (user["id"],))
        return {"items": [_playlist_summary(conn, p) for p in pls], "sort": sort}
    finally:
        conn.close()


class PlaylistIn(BaseModel):
    name: str
    description: str = ""


@router.post("/playlists")
def create_playlist(payload: PlaylistIn, response: Response, user: dict = Depends(require_public_user)):
    name = clean_str(payload.name, 80)
    description = clean_multiline(payload.description, 400)
    if not name:
        raise HTTPException(400, {"code": "invalid_name", "message": "Playlist name is required."})
    max_pl = int(get_setting("max_playlists", settings.max_playlists) or settings.max_playlists)
    now = now_iso()
    with db(write=True) as conn:
        count = scalar(conn, "SELECT COUNT(*) FROM playlists WHERE user_id = ?", (user["id"],), default=0)
        if count >= max_pl:
            raise HTTPException(409, {"code": "playlist_limit", "message": f"You can keep up to {max_pl} playlists."})
        pos = scalar(conn, "SELECT COALESCE(MAX(position), -1) + 1 FROM playlists WHERE user_id = ?", (user["id"],), default=0)
        pid = new_id(12)
        conn.execute("INSERT INTO playlists(id, user_id, name, description, position, created_at, updated_at) VALUES (?,?,?,?,?,?,?)", (pid, user["id"], name, description, pos, now, now))
        pl = one(conn, "SELECT * FROM playlists WHERE id = ?", (pid,))
        return {"playlist": _playlist_summary(conn, pl)}


@router.patch("/playlists/{playlist_id}")
def update_playlist(playlist_id: str, payload: PlaylistIn, response: Response, user: dict = Depends(require_public_user)):
    name = clean_str(payload.name, 80)
    if not name:
        raise HTTPException(400, {"code": "invalid_name", "message": "Playlist name is required."})
    with db(write=True) as conn:
        _own_playlist(conn, user, playlist_id)
        conn.execute("UPDATE playlists SET name = ?, description = ?, updated_at = ? WHERE id = ?", (name, clean_multiline(payload.description, 400), now_iso(), playlist_id))
        pl = one(conn, "SELECT * FROM playlists WHERE id = ?", (playlist_id,))
        return {"playlist": _playlist_summary(conn, pl)}


@router.delete("/playlists/{playlist_id}")
def delete_playlist(playlist_id: str, response: Response, user: dict = Depends(require_public_user)):
    with db(write=True) as conn:
        _own_playlist(conn, user, playlist_id)
        conn.execute("DELETE FROM playlists WHERE id = ?", (playlist_id,))
    return {"ok": True}


class PlaylistOrderIn(BaseModel):
    playlist_ids: list[str] = []


@router.put("/playlists/order")
def reorder_playlists(payload: PlaylistOrderIn, response: Response, user: dict = Depends(require_public_user)):
    ids = payload.playlist_ids
    if len(ids) > settings.max_playlists:
        raise HTTPException(400, {"code": "too_many", "message": "Too many playlists to reorder."})
    if len(set(ids)) != len(ids):
        raise HTTPException(400, {"code": "duplicate_ids", "message": "Duplicate playlist ids."})
    with db(write=True) as conn:
        owned = [r["id"] for r in rows(conn, "SELECT id FROM playlists WHERE user_id = ? ORDER BY position, created_at", (user["id"],))]
        if not set(ids).issubset(set(owned)):
            raise HTTPException(400, {"code": "invalid_playlist", "message": "One or more playlists do not belong to you."})
        final = list(ids) + [i for i in owned if i not in ids]
        now = now_iso()
        for pos, pid in enumerate(final):
            conn.execute("UPDATE playlists SET position = ?, updated_at = ? WHERE id = ? AND user_id = ?", (pos, now, pid, user["id"]))
    return {"ok": True}


@router.get("/playlists/{playlist_id}")
def get_playlist(playlist_id: str, request: Request, response: Response, user: dict = Depends(require_public_user)):
    conn = connect()
    try:
        pl = _own_playlist(conn, user, playlist_id)
        items = rows(conn, "SELECT t.*, pi.position AS item_position, pi.added_at FROM playlist_items pi JOIN tracks t ON t.id = pi.track_id WHERE pi.playlist_id = ? AND t.status = 'READY' ORDER BY pi.position, pi.added_at", (playlist_id,))
        return {"playlist": _playlist_summary(conn, pl), "items": [serialize_track(conn, t, user=user) for t in items]}
    finally:
        conn.close()


class PlaylistItemIn(BaseModel):
    track_id: str


@router.post("/playlists/{playlist_id}/items")
def add_playlist_item(playlist_id: str, payload: PlaylistItemIn, response: Response, user: dict = Depends(require_public_user)):
    now = now_iso()
    with db(write=True) as conn:
        _own_playlist(conn, user, playlist_id)
        _track_for_user(conn, user, payload.track_id)
        exists = one(conn, "SELECT 1 AS x FROM playlist_items WHERE playlist_id = ? AND track_id = ?", (playlist_id, payload.track_id))
        if exists:
            return {"ok": True, "added": False}
        max_items = int(get_setting("max_playlist_items", settings.max_playlist_items) or settings.max_playlist_items)
        count = scalar(conn, "SELECT COUNT(*) FROM playlist_items WHERE playlist_id = ?", (playlist_id,), default=0)
        if count >= max_items:
            raise HTTPException(409, {"code": "playlist_full", "message": f"Playlists can hold up to {max_items} recordings."})
        pos = scalar(conn, "SELECT COALESCE(MAX(position), -1) + 1 FROM playlist_items WHERE playlist_id = ?", (playlist_id,), default=0)
        conn.execute("INSERT INTO playlist_items(playlist_id, track_id, position, added_at) VALUES (?,?,?,?)", (playlist_id, payload.track_id, pos, now))
        conn.execute("UPDATE playlists SET updated_at = ? WHERE id = ?", (now, playlist_id))
        record_event(conn, "playlist_add", surface="public", path=f"/playlists/{playlist_id}", user_pseudo=pseudo_user(user["id"]), track_id=payload.track_id)
    return {"ok": True, "added": True}


@router.delete("/playlists/{playlist_id}/items/{track_id}")
def remove_playlist_item(playlist_id: str, track_id: str, response: Response, user: dict = Depends(require_public_user)):
    with db(write=True) as conn:
        _own_playlist(conn, user, playlist_id)
        conn.execute("DELETE FROM playlist_items WHERE playlist_id = ? AND track_id = ?", (playlist_id, track_id))
        conn.execute("UPDATE playlists SET updated_at = ? WHERE id = ?", (now_iso(), playlist_id))
    return {"ok": True}


class PlaylistReorderIn(BaseModel):
    track_ids: list[str] = []


@router.put("/playlists/{playlist_id}/reorder")
def reorder_playlist_items(playlist_id: str, payload: PlaylistReorderIn, response: Response, user: dict = Depends(require_public_user)):
    ids = payload.track_ids
    if len(ids) > settings.max_playlist_items:
        raise HTTPException(400, {"code": "too_many_items", "message": "Too many items to reorder."})
    if len(set(ids)) != len(ids):
        raise HTTPException(400, {"code": "duplicate_ids", "message": "Duplicate recording ids."})
    with db(write=True) as conn:
        _own_playlist(conn, user, playlist_id)
        current = {r["track_id"] for r in rows(conn, "SELECT track_id FROM playlist_items WHERE playlist_id = ?", (playlist_id,))}
        if not current.issubset(set(ids)):
            raise HTTPException(400, {"code": "incomplete_order", "message": "The new order must include every recording currently in the playlist."})
        final = [i for i in ids if i in current]
        now = now_iso()
        for pos, tid in enumerate(final):
            conn.execute("UPDATE playlist_items SET position = ? WHERE playlist_id = ? AND track_id = ?", (pos, playlist_id, tid))
        conn.execute("UPDATE playlists SET updated_at = ? WHERE id = ?", (now, playlist_id))
    return {"ok": True, "count": len(final)}


# ---------------------------------------------------------------------------
# Per-user download copies
# ---------------------------------------------------------------------------
def _download_url(copy_row: dict, user: dict) -> str:
    ttl_minutes = int(get_setting("download_ttl_minutes", settings.download_link_ttl_minutes) or settings.download_link_ttl_minutes)
    token = sign_token({"p": "download", "cid": copy_row["id"], "uid": user["id"], "tid": copy_row["track_id"]}, max(60, ttl_minutes * 60))
    return f"/api/downloads/file/{token}"


def _copy_status_view(conn, cp: dict, user: dict, track: dict | None = None) -> dict:
    track = track or one(conn, "SELECT * FROM tracks WHERE id = ?", (cp["track_id"],))
    rating = one(conn, "SELECT rating FROM ratings WHERE user_id = ? AND track_id = ?", (user["id"], cp["track_id"]))
    comment = one(conn, "SELECT body FROM comments WHERE user_id = ? AND track_id = ?", (user["id"], cp["track_id"]))
    rhash = private_hash_for(int(rating["rating"]) if rating else None, comment["body"] if comment else "")
    current = bool(track and track["status"] == "READY" and int(track["version"]) == int(cp["track_version"]) and rhash == cp.get("private_hash"))
    out = {"copy_id": cp["id"], "track_id": cp["track_id"], "track_version": int(cp["track_version"]), "has_private_tags": bool(cp.get("has_private_tags")), "status": cp["status"], "error": cp.get("error"), "filename": cp.get("filename")}
    if cp["status"] == "READY" and current:
        out["download_url"] = _download_url(cp, user)
        out["expires_in_seconds"] = max(60, int(get_setting("download_ttl_minutes", settings.download_link_ttl_minutes) or settings.download_link_ttl_minutes) * 60)
    elif cp["status"] == "READY" and not current:
        out["status"] = "STALE"
    return out


@router.post("/downloads/{track_id}")
def request_download(track_id: str, response: Response, user: dict = Depends(require_public_user)):
    now = now_iso()
    with db(write=True) as conn:
        track = _track_for_user(conn, user, track_id)
        if not track.get("master_path") or not _abs(track["master_path"]) or not _abs(track["master_path"]).exists():
            raise HTTPException(409, {"code": "media_not_ready", "message": "The master recording is not available."})
        rating = one(conn, "SELECT rating FROM ratings WHERE user_id = ? AND track_id = ?", (user["id"], track_id))
        comment = one(conn, "SELECT body FROM comments WHERE user_id = ? AND track_id = ?", (user["id"], track_id))
        rating_val = int(rating["rating"]) if rating else None
        comment_val = comment["body"] if comment else ""
        has_private = bool(rating_val or comment_val)
        rhash = private_hash_for(rating_val, comment_val)
        if not has_private:
            cached = one(conn, "SELECT * FROM download_copies WHERE user_id = ? AND track_id = ? AND track_version = ? AND has_private_tags = 0 AND status = 'READY' ORDER BY ready_at DESC LIMIT 1", (user["id"], track_id, int(track["version"])))
            if cached:
                return {"status": "READY", "cached": True, **_copy_status_view(conn, cached, user, track)}
        # Otherwise generate a fresh per-user copy and remove stale user copies.
        invalidate_download_copies(conn, track_id, user["id"])
        cid = new_id(12)
        conn.execute(
            "INSERT INTO download_copies(id, user_id, track_id, track_version, has_private_tags, private_hash, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)",
            (cid, user["id"], track_id, int(track["version"]), 1 if has_private else 0, rhash, "QUEUED", now, now),
        )
        enqueue_job(conn, "build_download", {"copy_id": cid}, max_attempts=1)
        cp = one(conn, "SELECT * FROM download_copies WHERE id = ?", (cid,))
        out = _copy_status_view(conn, cp, user, track)
        record_event(conn, "download", surface="public", path=f"/tracks/{track_id}", user_pseudo=pseudo_user(user["id"]), track_id=track_id)
    return {"cached": False, **out}


@router.get("/downloads/{track_id}/status")
def download_status(track_id: str, response: Response, user: dict = Depends(require_public_user)):
    conn = connect()
    try:
        track = one(conn, "SELECT * FROM tracks WHERE id = ? AND status = 'READY'", (track_id,))
        if not track:
            raise HTTPException(404, {"code": "track_not_found", "message": "Recording not found."})
        cp = one(conn, "SELECT * FROM download_copies WHERE user_id = ? AND track_id = ? ORDER BY created_at DESC LIMIT 1", (user["id"], track_id))
        if not cp:
            return {"status": "NONE", "track_id": track_id}
        return _copy_status_view(conn, cp, user, track)
    finally:
        conn.close()


@router.get("/downloads/file/{token}")
def download_file(token: str, request: Request, response: Response):
    user = get_optional_public_user(request, response)
    if not user:
        raise HTTPException(401, {"code": "auth_required", "message": "Sign in to download."})
    data = verify_token(token)
    if not data or data.get("p") != "download" or data.get("uid") != user["id"]:
        raise HTTPException(410, {"code": "link_expired", "message": "This download link is invalid or has expired."})
    conn = connect()
    try:
        cp = one(conn, "SELECT * FROM download_copies WHERE id = ? AND user_id = ?", (data.get("cid"), user["id"]))
        if not cp or cp["status"] != "READY":
            raise HTTPException(410, {"code": "link_expired", "message": "This download is no longer available."})
        track = one(conn, "SELECT * FROM tracks WHERE id = ? AND status = 'READY'", (cp["track_id"],))
        if not track or int(track["version"]) != int(cp["track_version"]):
            raise HTTPException(410, {"code": "track_changed", "message": "The recording was updated. Request a fresh download."})
        # Private-tag consistency: a cached copy must match current private data.
        rating = one(conn, "SELECT rating FROM ratings WHERE user_id = ? AND track_id = ?", (user["id"], cp["track_id"]))
        comment = one(conn, "SELECT body FROM comments WHERE user_id = ? AND track_id = ?", (user["id"], cp["track_id"]))
        rhash = private_hash_for(int(rating["rating"]) if rating else None, comment["body"] if comment else "")
        if rhash != cp.get("private_hash"):
            raise HTTPException(410, {"code": "track_changed", "message": "Your private rating or comment changed. Request a fresh download."})
        path = _abs(cp.get("path"))
        if not path or not path.exists():
            raise HTTPException(410, {"code": "file_missing", "message": "The download copy is no longer available."})
        return FileResponse(str(path), media_type=cp.get("mime") or "application/octet-stream", filename=cp.get("filename") or "tahbeer.mp3", headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Notifications
# ---------------------------------------------------------------------------
def _notification_view(r: dict) -> dict:
    return {
        "id": r["id"], "type": r["type"], "title_ar": r["title_ar"], "title_en": r["title_en"], "body_ar": r["body_ar"], "body_en": r["body_en"],
        "link": r.get("link") or "", "read": bool(r.get("read_at")), "read_at": r.get("read_at"), "created_at": r["created_at"],
    }


@router.get("/notifications")
def list_notifications(request: Request, response: Response, user: dict = Depends(require_public_user)):
    try:
        page = max(1, int(request.query_params.get("page") or 1))
        per_page = max(1, min(50, int(request.query_params.get("per_page") or 20)))
    except ValueError:
        page, per_page = 1, 20
    conn = connect()
    try:
        total = scalar(conn, "SELECT COUNT(*) FROM notifications WHERE user_id = ?", (user["id"],), default=0)
        unread = scalar(conn, "SELECT COUNT(*) FROM notifications WHERE user_id = ? AND read_at IS NULL", (user["id"],), default=0)
        items = rows(conn, "SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?", (user["id"], per_page, (page - 1) * per_page))
        return {"items": [_notification_view(r) for r in items], "total": int(total), "unread": int(unread), "page": page, "per_page": per_page, "pages": max(1, (int(total) + per_page - 1) // per_page)}
    finally:
        conn.close()


@router.get("/notifications/unread-count")
def unread_count(response: Response, user: dict = Depends(require_public_user)):
    conn = connect()
    try:
        unread = scalar(conn, "SELECT COUNT(*) FROM notifications WHERE user_id = ? AND read_at IS NULL", (user["id"],), default=0)
        return {"unread": int(unread)}
    finally:
        conn.close()


@router.patch("/notifications/{notification_id}/read")
def mark_notification_read(notification_id: str, response: Response, user: dict = Depends(require_public_user)):
    with db(write=True) as conn:
        r = one(conn, "SELECT id FROM notifications WHERE id = ? AND user_id = ?", (notification_id, user["id"]))
        if not r:
            raise HTTPException(404, {"code": "notification_not_found", "message": "Notification not found."})
        conn.execute("UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE id = ?", (now_iso(), notification_id))
        unread = scalar(conn, "SELECT COUNT(*) FROM notifications WHERE user_id = ? AND read_at IS NULL", (user["id"],), default=0)
    return {"ok": True, "unread": int(unread)}


@router.post("/notifications/read-all")
def mark_all_notifications_read(response: Response, user: dict = Depends(require_public_user)):
    with db(write=True) as conn:
        conn.execute("UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL", (now_iso(), user["id"]))
    return {"ok": True, "unread": 0}


# ---------------------------------------------------------------------------
# Uploads (listener submissions into private quarantine)
# ---------------------------------------------------------------------------
def _upload_view(r: dict) -> dict:
    return {
        "id": r["id"], "title": r["title"], "genre_id": r.get("genre_id"), "performer_ids": pj(r.get("performer_ids_json"), []), "place_id": r.get("place_id"),
        "recording_year": r.get("recording_year"), "recording_month": r.get("recording_month"), "recording_day": r.get("recording_day"), "recording_precision": r.get("recording_precision") or "",
        "lyricists": pj(r.get("lyricists_json"), []), "hadith_book": r.get("hadith_book"), "status": r["status"], "rejection_reason": r.get("rejection_reason"),
        "track_id": r.get("track_id"), "submitted_notes": r.get("submitted_notes"), "created_at": r["created_at"], "reviewed_at": r.get("reviewed_at"), "updated_at": r["updated_at"],
        "original_filename": r.get("original_filename"), "file_size": r.get("file_size"),
        "contact_email": r.get("contact_email"),
    }


def _parse_json_list(raw: str | None, field: str, max_items: int) -> list:
    if raw in (None, ""):
        return []
    try:
        val = json.loads(raw)
    except (ValueError, TypeError):
        raise HTTPException(400, {"code": "invalid_json", "message": f"{field} must be a JSON array."})
    if not isinstance(val, list) or len(val) > max_items:
        raise HTTPException(400, {"code": "invalid_json", "message": f"{field} must be a JSON array with at most {max_items} items."})
    return val


@router.post("/uploads")
async def submit_upload(
    request: Request,
    response: Response,
    audio: UploadFile = File(...),
    title: str = Form(...),
    genre_id: str = Form(...),
    performer_ids: str = Form("[]"),
    performer_names: str = Form("[]"),
    place_id: str = Form(""),
    place_name: str = Form(""),
    recording_date: str = Form(""),
    lyricists: str = Form("[]"),
    hadith_book: str = Form(""),
    notes: str = Form(""),
    contact_email: str = Form(""),
    artwork: UploadFile | None = File(None),
):
    user = get_optional_public_user(request, response)
    is_guest = user is None
    title_clean = clean_str(title, 400)
    if not title_clean or len(title_clean) > 300:
        raise HTTPException(400, {"code": "invalid_title", "message": "Title is required (max 300 characters)."})
    email_clean = (contact_email or "").strip().lower() if is_guest else ""
    if email_clean and not is_valid_email(email_clean):
        raise HTTPException(400, {"code": "invalid_email", "message": "Invalid contact email."})
    notes_clean = clean_multiline(notes, 1000)
    parsed_performer_ids = [clean_str(x, 80) for x in _parse_json_list(performer_ids, "performer_ids", 20) if clean_str(x, 80)]
    parsed_performer_names = [re.sub(r"\s+", " ", clean_str(x, 160)).strip() for x in _parse_json_list(performer_names, "performer_names", 20)]
    parsed_performer_names = [x for x in parsed_performer_names if x]
    place_name_clean = clean_str(place_name, 200)
    lyricists_raw = [clean_str(x, 120) for x in _parse_json_list(lyricists, "lyricists", 10) if clean_str(x, 120)]
    date_clean = clean_str(recording_date, 10) or None
    r_y = r_m = r_d = None
    r_prec, r_date = "", ""
    if date_clean:
        m = re.match(r"^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$", date_clean)
        if not m:
            raise HTTPException(400, {"code": "invalid_recording_date", "message": "Invalid recording date."})
        r_y, r_m, r_d = int(m.group(1)), (int(m.group(2)) if m.group(2) else None), (int(m.group(3)) if m.group(3) else None)
        try:
            r_y, r_m, r_d, r_prec, r_date = normalize_recording_date(r_y, r_m, r_d, "day" if r_d else ("month" if r_m else "year"))
        except ValueError as exc:
            raise HTTPException(400, {"code": "invalid_recording_date", "message": str(exc)})
    upload_id = "up-" + new_id(10)
    q_dir = settings.storage_dir / "quarantine" / upload_id
    q_dir.mkdir(parents=True, exist_ok=True)
    audio_tmp = q_dir / "original.upload"
    max_bytes = settings.max_upload_mb * 1024 * 1024
    total = 0
    conn = None
    try:
        with open(audio_tmp, "wb") as out:
            while True:
                chunk = await audio.read(1024 * 1024)
                if not chunk:
                    break
                total += len(chunk)
                if total > max_bytes:
                    raise HTTPException(413, {"code": "file_too_large", "message": f"Audio file exceeds {settings.max_upload_mb} MB."})
                out.write(chunk)
        if total == 0:
            raise HTTPException(400, {"code": "empty_file", "message": "Audio file is empty."})
        try:
            probe = probe_audio(audio_tmp, audio.filename or "")
        except ValueError as exc:
            raise HTTPException(415, {"code": "unsupported_audio", "message": str(exc)})
        ext = probe["extension"]
        final_audio = q_dir / f"original.{ext}"
        os.replace(audio_tmp, final_audio)
        audio_rel = str(final_audio.relative_to(settings.data_dir)).replace("\\", "/")

        art_rel = art_mime = None
        if artwork is not None and artwork.filename:
            art_bytes = await artwork.read(settings.max_artwork_bytes + 1)
            if len(art_bytes) > settings.max_artwork_bytes:
                raise HTTPException(413, {"code": "artwork_too_large", "message": "Artwork exceeds 5 MB."})
            try:
                art_mime, art_ext = validate_artwork_bytes(art_bytes)
            except ValueError as exc:
                raise HTTPException(400, {"code": "invalid_artwork", "message": str(exc)})
            art_path = q_dir / f"artwork.{art_ext}"
            art_path.write_bytes(art_bytes)
            art_rel = str(art_path.relative_to(settings.data_dir)).replace("\\", "/")

        with db(write=True) as conn:
            genre = one(conn, "SELECT * FROM genres WHERE id = ?", (genre_id,))
            if not genre:
                raise HTTPException(400, {"code": "invalid_genre", "message": "Unknown audio type."})
            root = genre_root_id(conn, genre_id)
            perf_ids: list[str] = []
            if parsed_performer_names:
                for nm in parsed_performer_names:
                    pid = find_or_create_performer(conn, nm, root)
                    if pid not in perf_ids:
                        perf_ids.append(pid)
            else:
                for pid in parsed_performer_ids:
                    if not one(conn, "SELECT id FROM performers WHERE id = ?", (pid,)):
                        raise HTTPException(400, {"code": "invalid_performer", "message": "Unknown performer."})
                    perf_ids.append(pid)
            if place_name_clean:
                place_clean = find_or_create_place(conn, place_name_clean)
            else:
                place_clean = clean_str(place_id, 80) or None
                if place_clean and not one(conn, "SELECT id FROM places WHERE id = ?", (place_clean,)):
                    raise HTTPException(400, {"code": "invalid_place", "message": "Unknown recording place."})
            book_clean = clean_str(hadith_book, 200) or None if root == ROOT_HADITH else None
            final_lyricists = lyricists_raw if root in (ROOT_NASHEEDS, ROOT_HIDAA) else []
            now = now_iso()
            guest_token = random_token(24) if is_guest else None
            conn.execute(
                """INSERT INTO upload_requests(id, user_id, contact_email, access_token_hash, title, genre_id, performer_ids_json, place_id,
                       recording_year, recording_month, recording_day, recording_precision, lyricists_json, hadith_book, artwork_path, artwork_mime,
                       original_filename, file_path, file_size, real_format, status, analysis_status, submitted_notes, created_at, updated_at)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    upload_id, user["id"] if user else None, email_clean or None, hash_token(guest_token) if guest_token else None,
                    title_clean, genre_id, j(perf_ids), place_clean, r_y, r_m, r_d, r_prec, j(final_lyricists), book_clean,
                    art_rel, art_mime, clean_str(audio.filename or "upload", 200), audio_rel, total, probe["engine"], "PENDING", "QUEUED",
                    notes_clean or None, now, now,
                ),
            )
            enqueue_job(conn, "analyze_upload", {"upload_id": upload_id}, max_attempts=1)
            record_event(conn, "upload_submit", surface="public", path="/upload", user_pseudo=pseudo_user(user["id"]) if user else None, meta={"mode": root or "", "guest": is_guest})
            r = one(conn, "SELECT * FROM upload_requests WHERE id = ?", (upload_id,))
        return {"upload": _upload_view(r), "access_token": guest_token}
    except HTTPException:
        shutil.rmtree(q_dir, ignore_errors=True)
        raise
    except Exception as exc:
        log.exception("upload failed: %s", exc)
        shutil.rmtree(q_dir, ignore_errors=True)
        raise HTTPException(500, {"code": "upload_failed", "message": "Upload could not be saved."})


@router.get("/uploads/mine")
def my_uploads(request: Request, response: Response, user: dict = Depends(require_public_user)):
    status_filter = (request.query_params.get("status") or "ALL").upper()
    if status_filter not in ("ALL", "PENDING", "APPROVED", "REJECTED", "CANCELLED"):
        status_filter = "ALL"
    conn = connect()
    try:
        counts = {r["status"]: int(r["c"]) for r in rows(conn, "SELECT status, COUNT(*) AS c FROM upload_requests WHERE user_id = ? GROUP BY status", (user["id"],))}
        if status_filter == "ALL":
            items = rows(conn, "SELECT * FROM upload_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 200", (user["id"],))
        else:
            items = rows(conn, "SELECT * FROM upload_requests WHERE user_id = ? AND status = ? ORDER BY created_at DESC LIMIT 200", (user["id"], status_filter))
        return {"items": [_upload_view(r) for r in items], "counts": counts, "status": status_filter}
    finally:
        conn.close()


@router.get("/uploads/{upload_id}")
def get_my_upload(upload_id: str, request: Request, response: Response, token: str | None = None):
    user = get_optional_public_user(request, response)
    conn = connect()
    try:
        r = one(conn, "SELECT * FROM upload_requests WHERE id = ?", (upload_id,))
        if not r:
            raise HTTPException(404, {"code": "upload_not_found", "message": "Upload request not found."})
        owned = bool(user and r.get("user_id") == user["id"]) or bool(token and r.get("access_token_hash") and hash_token(token) == r["access_token_hash"])
        if not owned:
            raise HTTPException(404, {"code": "upload_not_found", "message": "Upload request not found."})
        return {"upload": _upload_view(r)}
    finally:
        conn.close()
