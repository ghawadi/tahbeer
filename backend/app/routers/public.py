"""Public website API: home, browse, search, tracks, performers, map, timeline,
Mushaf, Hadith, recommendations, verification, feedback, corrections, telemetry."""
from __future__ import annotations

import json
import logging
import os
import re
import shutil
import tempfile
import uuid
from datetime import timedelta
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from ..analytics import ALLOWED_EVENTS, record_error, record_event, record_event_best_effort
from ..config import settings
from ..db import audit, connect, db, get_setting, j, new_id, now_iso, one, pj, rows, scalar
from ..discovery import get_recommendations
from ..jobs import enqueue_job_best_effort
from ..lyrics_engine import get_ayah_timing, get_lyrics_public
from ..media import probe_audio
from ..notifications import create_notification, queue_contact_message
from ..queries import browse, compute_facets, map_markers, parse_filters, timeline_tracks
from ..security import (
    VISITOR_COOKIE,
    get_optional_public_user,
    get_optional_staff,
    hash_token,
    pseudo_user,
    pseudo_visitor,
    random_token,
    require_public_user,
)
from ..serializers import performer_public, serialize_track
from ..tagging import (
    acoustic_fingerprint,
    content_fingerprint,
    extract_signing_fields,
    public_key_info,
    read_tags_and_provenance,
    verify_envelope_signature,
    envelope_structural_error,
    key_id,
)
from ..utils import clean_multiline, clean_str, is_valid_email, iso, location_link, new_uuid, normalize_search_text, now_utc, place_display, place_display_en
from .media import _abs

log = logging.getLogger("tahbeer.public")
router = APIRouter(prefix="/api", tags=["public"])


def _now_iso() -> str:
    return now_iso()


def _visitor_id(request: Request, response: Response | None = None) -> str:
    vid = request.cookies.get(VISITOR_COOKIE)
    if not vid or not re.match(r"^[A-Za-z0-9_\-]{8,64}$", vid):
        vid = uuid.uuid4().hex
        if response is not None:
            kwargs = dict(key=VISITOR_COOKIE, value=vid, httponly=True, secure=settings.cookie_secure, samesite="lax", max_age=365 * 86400, path="/")
            if settings.cookie_domain:
                kwargs["domain"] = settings.cookie_domain
            response.set_cookie(**kwargs)
    return vid


# ---------------------------------------------------------------------------
# Config, taxonomy, reference data
# ---------------------------------------------------------------------------
@router.get("/config")
def get_config():
    return {
        "env": settings.env,
        "production": settings.production,
        "noindex": not settings.production,
        "site_name_ar": "تحبير",
        "site_name_en": "Tahbeer",
        "default_locale": "ar",
        "locales": ["ar", "en"],
        "app_origin": settings.app_origin,
        "google_enabled": bool(settings.google_client_id and settings.google_client_secret),
        "email_mode": settings.email_mode(),
        "dev_links_enabled": settings.dev_links_enabled(),
        "upload_max_mb": settings.max_upload_mb,
        "verify_max_mb": settings.max_verify_mb,
        "max_artwork_bytes": settings.max_artwork_bytes,
        "supported_audio_extensions": ["mp3", "m4a", "flac", "wav", "ogg", "aac", "mp4"],
        "max_batch_files": settings.max_batch_files,
        "max_playlist_items": settings.max_playlist_items,
        "max_playlists": settings.max_playlists,
        "max_section_items": settings.max_section_items,
        "download_ttl_minutes": settings.download_link_ttl_minutes,
        "mushaf": {
            "cdn_base": settings.mushaf_cdn,
            "editions": [
                {"id": "hafs-kfqc", "riwaya_id": "hafs", "name_ar": "حفص عن عاصم", "name_en": "Hafs 'an Asim", "default": True},
                {"id": "warsh-kfqc", "riwaya_id": "warsh", "name_ar": "ورش عن نافع", "name_en": "Warsh 'an Nafi'"},
                {"id": "qalon-kfqc", "riwaya_id": "qalun", "name_ar": "قالون عن نافع", "name_en": "Qalun 'an Nafi'"},
                {"id": "douri-kfqc", "riwaya_id": "douri", "name_ar": "الدوري عن أبي عمرو", "name_en": "Al-Duri 'an Abi Amr"},
                {"id": "shubah-kfqc", "riwaya_id": "shubah", "name_ar": "شعبة عن عاصم", "name_en": "Shu'bah 'an Asim"},
            ],
            "pages": 604,
            "note": "Vector Medina Mushaf pages and ayah polygons are fetched from the free quran.ws CDN and sanitised client-side before rendering.",
        },
        "signing": {"key_id": key_id(), "algorithm": "Ed25519"},
        "limits": {"public_per_page_cap": 48, "admin_per_page_default": 20, "admin_per_page_cap": 100, "verify_max_mb": settings.max_verify_mb},
    }


@router.get("/options")
def get_options():
    conn = connect()
    try:
        genres = rows(conn, "SELECT id, name_ar, name_en, parent_id, path_ar, path_en, position FROM genres ORDER BY position, name_ar")
        maqamat = rows(conn, "SELECT id, name_ar, position FROM maqamat ORDER BY position")
        riwayat = rows(conn, "SELECT id, name_ar, edition, position FROM riwayat ORDER BY position")
        performers = rows(conn, "SELECT id, name_ar, name_en, role_label_ar, role_label_en FROM performers ORDER BY name_ar")
        places = rows(conn, "SELECT pl.*, lc.name_ar AS category_name_ar, lc.name_en AS category_name_en FROM places pl LEFT JOIN location_categories lc ON lc.id = pl.category_id ORDER BY pl.city_ar, pl.name_ar")
        cats = rows(conn, "SELECT id, name_ar, name_en FROM location_categories ORDER BY name_ar")
        return {
            "genres": genres,
            "maqamat": maqamat,
            "riwayat": riwayat,
            "performers": performers,
            "places": [
                {
                    "id": p["id"], "name_ar": p["name_ar"], "district_ar": p.get("district_ar"), "city_ar": p["city_ar"], "city_en": p.get("city_en") or p["city_ar"],
                    "country_ar": p["country_ar"], "country_en": p.get("country_en") or p["country_ar"], "display_ar": place_display(p), "display_en": place_display_en(p),
                    "latitude": p.get("latitude"), "longitude": p.get("longitude"), "precision": p.get("precision") or "approximate",
                    "category_id": p.get("category_id"), "category_name_ar": p.get("category_name_ar"), "category_name_en": p.get("category_name_en") or p.get("category_name_ar"),
                }
                for p in places
            ],
            "location_categories": cats,
        }
    finally:
        conn.close()


@router.get("/taxonomy")
def get_taxonomy():
    conn = connect()
    try:
        return {"genres": rows(conn, "SELECT id, name_ar, name_en, parent_id, path_ar, path_en, position FROM genres ORDER BY position, name_ar")}
    finally:
        conn.close()


@router.get("/surahs")
def list_surahs():
    conn = connect()
    try:
        return {"surahs": rows(conn, "SELECT number, name_ar, name_en, name_en_translation, ayah_count, revelation_type, page_start FROM quran_surahs ORDER BY number")}
    finally:
        conn.close()


@router.get("/mushaf/page/{page}")
def mushaf_page(page: int, riwaya: str = "hafs-kfqc"):
    if page < 1 or page > 604:
        raise HTTPException(404, {"code": "page_not_found", "message": "Mushaf page must be between 1 and 604."})
    conn = connect()
    try:
        ayahs = rows(conn, "SELECT q.surah, q.ayah, q.text_uthmani, q.text_simple, q.page, q.juz, q.sajda, s.name_ar AS surah_name_ar, s.name_en AS surah_name_en, s.ayah_count FROM quran_ayahs q JOIN quran_surahs s ON s.number = q.surah WHERE q.page = ? ORDER BY q.surah, q.ayah", (page,))
        surahs: dict[int, dict] = {}
        for a in ayahs:
            s = surahs.setdefault(a["surah"], {"number": a["surah"], "name_ar": a["surah_name_ar"], "name_en": a["surah_name_en"], "ayah_count": a["ayah_count"], "from_ayah": a["ayah"], "to_ayah": a["ayah"], "ayahs": []})
            s["to_ayah"] = a["ayah"]
            s["ayahs"].append({"ayah": a["ayah"], "text_uthmani": a["text_uthmani"], "juz": a["juz"], "sajda": bool(a["sajda"])})
        juz = sorted({a["juz"] for a in ayahs})
        edition = next((e for e in get_config()["mushaf"]["editions"] if e["id"] == riwaya), None) or get_config()["mushaf"]["editions"][0]
        return {
            "page": page,
            "riwaya_edition": edition["id"],
            "text_edition": "hafs-uthmani",
            "ayahs": ayahs,
            "surahs_on_page": list(surahs.values()),
            "juz": juz,
            "svg_url": f"{settings.mushaf_cdn}/{edition['id']}/{page:03d}.svg",
            "polygons_url": f"{settings.mushaf_cdn}/{edition['id']}/{page:03d}.json",
            "prev_page": page - 1 if page > 1 else None,
            "next_page": page + 1 if page < 604 else None,
        }
    finally:
        conn.close()


@router.get("/mushaf/ayah/{surah}/{ayah}/recitations")
def ayah_recitations(surah: int, ayah: int, riwaya: str | None = None):
    conn = connect()
    try:
        params: list = [surah, ayah]
        tracks = rows(
            conn,
            "SELECT DISTINCT t.* FROM tracks t JOIN track_quran_ayahs tqa ON tqa.track_id = t.id "
            "WHERE t.status = 'READY' AND t.id IN (SELECT track_id FROM track_quran_ayahs WHERE surah = ? AND ayah = ?) "
            "ORDER BY t.trending_score DESC, t.play_count DESC LIMIT 30",
            (surah, ayah),
        )
        # The current implementation selects tracks containing the ayah; timing comes
        # from approved synchronized lyrics for the exact surah/ayah.
        items = []
        for t in tracks:
            if riwaya and t.get("riwaya_id") != riwaya:
                continue
            timing = get_ayah_timing(conn, t["id"], surah, ayah)
            card = serialize_track(conn, t, staff=False, detail=False)
            card["ayah_timing"] = timing
            items.append(card)
        surah_row = one(conn, "SELECT number, name_ar, name_en, ayah_count FROM quran_surahs WHERE number = ?", (surah,))
        ayah_row = one(conn, "SELECT text_uthmani FROM quran_ayahs WHERE surah = ? AND ayah = ?", (surah, ayah))
        return {
            "surah": surah_row,
            "ayah": ayah,
            "ayah_text": ayah_row["text_uthmani"] if ayah_row else None,
            "items": items,
            "playable_at_ayah": sum(1 for i in items if i.get("ayah_timing")),
        }
    finally:
        conn.close()


@router.get("/mushaf/surah/{surah}/recitations")
def surah_recitations(surah: int, riwaya: str | None = None):
    conn = connect()
    try:
        surah_row = one(conn, "SELECT number, name_ar, name_en, ayah_count, page_start FROM quran_surahs WHERE number = ?", (surah,))
        if not surah_row:
            raise HTTPException(404, {"code": "surah_not_found", "message": "Surah not found."})
        tracks = rows(
            conn,
            "SELECT DISTINCT t.* FROM tracks t JOIN track_quran_ayahs tqa ON tqa.track_id = t.id WHERE t.status = 'READY' AND tqa.surah = ? ORDER BY t.trending_score DESC, t.play_count DESC LIMIT 40",
            (surah,),
        )
        items = []
        for t in tracks:
            if riwaya and t.get("riwaya_id") != riwaya:
                continue
            timing = get_ayah_timing(conn, t["id"], surah, 1)
            card = serialize_track(conn, t, staff=False, detail=False)
            card["surah_timing"] = timing
            items.append(card)
        return {"surah": surah_row, "items": items}
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Home, browse, track detail, performers, map, timeline, hadith
# ---------------------------------------------------------------------------
def _active_sections(conn) -> list[dict]:
    now = now_iso()
    secs = rows(conn, "SELECT * FROM curated_sections WHERE is_active = 1 ORDER BY position, created_at")
    out = []
    for s in secs:
        if s.get("starts_at") and s["starts_at"] > now:
            continue
        if s.get("ends_at") and s["ends_at"] <= now:
            continue
        item_rows = rows(conn, "SELECT csi.*, t.* FROM curated_section_items csi JOIN tracks t ON t.id = csi.track_id WHERE csi.section_id = ? AND t.status = 'READY' ORDER BY csi.position, csi.track_id LIMIT ?", (s["id"], settings.max_section_items))
        items = []
        for r in item_rows:
            # Column name collisions: csi.position wins? SQLite returns last duplicate; fetch track separately.
            tr = one(conn, "SELECT * FROM tracks WHERE id = ?", (r["track_id"],))
            if not tr:
                continue
            card = serialize_track(conn, tr, staff=False)
            ci = one(conn, "SELECT position, note_ar, note_en FROM curated_section_items WHERE section_id = ? AND track_id = ?", (s["id"], r["track_id"]))
            card["note_ar"] = ci["note_ar"] if ci else None
            card["note_en"] = ci["note_en"] if ci else None
            items.append(card)
        out.append({
            "id": s["id"], "name_ar": s["name_ar"], "name_en": s.get("name_en") or s["name_ar"],
            "description_ar": s.get("description_ar") or "", "description_en": s.get("description_en") or "",
            "kind": s["kind"], "starts_at": s.get("starts_at"), "ends_at": s.get("ends_at"), "position": s["position"], "items": items,
        })
    return out


def _rec_items(conn, recs: list[dict], user: dict | None) -> list[dict]:
    out = []
    for r in recs:
        t = one(conn, "SELECT * FROM tracks WHERE id = ? AND status = 'READY'", (r["track_id"],))
        if not t:
            continue
        card = serialize_track(conn, t, user=user, staff=False)
        card["recommendation"] = {
            "source": r.get("source") or "trending",
            "explanation_ar": r.get("explanation_ar") or "",
            "explanation_en": r.get("explanation_en") or "",
            "score": r.get("score"),
        }
        out.append(card)
    return out


@router.get("/home")
def home(request: Request, response: Response):
    user = get_optional_public_user(request, response)
    conn = connect()
    try:
        latest = rows(conn, "SELECT * FROM tracks WHERE status = 'READY' ORDER BY COALESCE(published_at, created_at) DESC, id DESC LIMIT 8")
        trending = rows(conn, "SELECT * FROM tracks WHERE status = 'READY' ORDER BY trending_score DESC, play_count DESC, COALESCE(published_at, created_at) DESC LIMIT 10")
        top_perf = rows(
            conn,
            "SELECT p.*, COUNT(DISTINCT t.id) AS ready_tracks, COALESCE(SUM(t.play_count), 0) AS total_plays FROM performers p "
            "JOIN track_performers tp ON tp.performer_id = p.id JOIN tracks t ON t.id = tp.track_id AND t.status = 'READY' "
            "GROUP BY p.id HAVING ready_tracks > 0 ORDER BY total_plays DESC, ready_tracks DESC, p.name_ar LIMIT 8",
        )
        sections = _active_sections(conn)
        recommended = None
        if user:
            recs, needs = get_recommendations(conn, user, 8)
            if needs:
                enqueue_job_best_effort("rebuild_recommendations", {"trigger": "on_demand"}, dedupe=True)
            items = _rec_items(conn, recs, user)
            recommended = {"items": items, "personalized": True, "has_real_recs": any(r.get("source") != "trending" for r in recs)}
        counts = {
            "tracks": scalar(conn, "SELECT COUNT(*) FROM tracks WHERE status = 'READY'", default=0),
            "performers": scalar(conn, "SELECT COUNT(DISTINCT tp.performer_id) FROM track_performers tp JOIN tracks t ON t.id = tp.track_id WHERE t.status = 'READY'", default=0),
            "places": scalar(conn, "SELECT COUNT(DISTINCT t.place_id) FROM tracks t WHERE t.status = 'READY' AND t.place_id IS NOT NULL", default=0),
            "riwayat": scalar(conn, "SELECT COUNT(*) FROM riwayat", default=0),
            "surahs": scalar(conn, "SELECT COUNT(DISTINCT surah) FROM track_quran_ayahs tqa JOIN tracks t ON t.id = tqa.track_id WHERE t.status = 'READY'", default=0),
        }
        return {
            "latest": [serialize_track(conn, t, user=user) for t in latest],
            "trending": [serialize_track(conn, t, user=user) for t in trending],
            "top_performers": [{**performer_public(conn, p), "total_plays": int(p.get("total_plays") or 0), "ready_tracks": int(p.get("ready_tracks") or 0)} for p in top_perf],
            "editors_picks": next((s for s in sections if s["kind"] == "editors_picks"), None),
            "seasonal_sections": [s for s in sections if s["kind"] == "hijri_seasonal"],
            "collections": [s for s in sections if s["kind"] == "collection"],
            "recommended": recommended,
            "counts": counts,
        }
    finally:
        conn.close()


@router.get("/tracks")
def list_tracks(request: Request, response: Response):
    user = get_optional_public_user(request, response)
    filters = parse_filters(request.query_params)
    if filters.get("min_rating") and not user:
        raise HTTPException(401, {"code": "auth_required_for_rating_filter", "message": "Sign in to filter by your private rating."})
    try:
        page = max(1, int(request.query_params.get("page") or 1))
        per_page = max(1, min(48, int(request.query_params.get("per_page") or 24)))
    except ValueError:
        page, per_page = 1, 24
    conn = connect()
    try:
        result = browse(conn, filters, user=user, page=page, per_page=per_page)
        result["items"] = [serialize_track(conn, t, user=user) for t in result.pop("rows")]
        return result
    finally:
        conn.close()


@router.get("/tracks/{id_or_slug}")
def get_track(id_or_slug: str, request: Request, response: Response):
    user = get_optional_public_user(request, response)
    staff = get_optional_staff(request, response)
    conn = connect()
    try:
        t = one(conn, "SELECT * FROM tracks WHERE id = ? OR slug = ?", (id_or_slug, id_or_slug))
        if not t and len(id_or_slug) >= 8:
            t = one(conn, "SELECT * FROM tracks WHERE id LIKE ? LIMIT 1", (id_or_slug[:8] + "%",))
        if not t:
            raise HTTPException(404, {"code": "track_not_found", "message": "Recording not found."})
        if t["status"] != "READY" and not staff:
            raise HTTPException(404, {"code": "track_not_found", "message": "Recording not found."})
        card = serialize_track(conn, t, user=user, staff=bool(staff), detail=True)
        card["staff_view"] = bool(staff and staff.get("role") in ("REVIEWER", "ADMIN"))
        # Public detail shows only approved lyrics; staff also get draft queue data above.
        card["lyrics"] = get_lyrics_public(conn, t["id"]) if (t["status"] == "READY" or staff) else None
        return {"track": card}
    finally:
        conn.close()


@router.get("/tracks/{track_id}/lyrics")
def track_lyrics(track_id: str, request: Request, response: Response):
    staff = get_optional_staff(request, response)
    conn = connect()
    try:
        t = one(conn, "SELECT id, status FROM tracks WHERE id = ? OR slug = ?", (track_id, track_id))
        if not t or (t["status"] != "READY" and not staff):
            raise HTTPException(404, {"code": "track_not_found", "message": "Recording not found."})
        return {"lyrics": get_lyrics_public(conn, t["id"])}
    finally:
        conn.close()


@router.get("/performers")
def list_performers(request: Request):
    q = (request.query_params.get("q") or "").strip()[:100]
    letter = (request.query_params.get("letter") or "").strip()[:2] or None
    role = (request.query_params.get("role") or "").strip()[:100] or None
    conn = connect()
    try:
        allp = rows(
            conn,
            "SELECT p.*, COUNT(DISTINCT t.id) AS ready_tracks FROM performers p JOIN track_performers tp ON tp.performer_id = p.id JOIN tracks t ON t.id = tp.track_id AND t.status = 'READY' GROUP BY p.id HAVING ready_tracks > 0 ORDER BY p.search_letter, p.name_ar",
        )
        nq = normalize_search_text(q) if q else ""
        letters: dict[str, int] = {}
        for p in allp:
            letters[p.get("search_letter") or "ا"] = letters.get(p.get("search_letter") or "ا", 0) + 1
        items = []
        for p in allp:
            if letter and (p.get("search_letter") or "ا") != letter:
                continue
            if nq:
                hay = normalize_search_text(" ".join([p["name_ar"], p.get("name_en") or "", p.get("bio_ar") or "", p.get("bio_en") or "", p.get("role_label_ar") or "", p.get("role_label_en") or ""]))
                if not all(tok in hay for tok in nq.split()):
                    continue
            if role and role not in (p.get("role_label_ar"), p.get("role_label_en")):
                continue
            items.append(performer_public(conn, p))
        return {"items": items, "total": len(items), "letters": [{"letter": k, "count": v} for k, v in sorted(letters.items())]}
    finally:
        conn.close()


@router.get("/performers/{performer_id}")
def get_performer(performer_id: str, request: Request, response: Response):
    user = get_optional_public_user(request, response)
    conn = connect()
    try:
        p = one(conn, "SELECT * FROM performers WHERE id = ?", (performer_id,))
        if not p:
            raise HTTPException(404, {"code": "performer_not_found", "message": "Performer not found."})
        prof = performer_public(conn, p)
        top = rows(conn, "SELECT t.* FROM tracks t JOIN track_performers tp ON tp.track_id = t.id WHERE tp.performer_id = ? AND t.status = 'READY' ORDER BY t.play_count DESC, COALESCE(t.published_at, t.created_at) DESC LIMIT 8", (performer_id,))
        if not top:
            raise HTTPException(404, {"code": "performer_not_found", "message": "Performer not found."})
        card_ids = [t["id"] for t in top]
        # Related performers share genres or maqamat.
        related = rows(
            conn,
            "SELECT p2.*, COUNT(DISTINCT t2.id) AS shared FROM performers p2 JOIN track_performers tp2 ON tp2.performer_id = p2.id JOIN tracks t2 ON t2.id = tp2.track_id AND t2.status = 'READY' "
            "WHERE p2.id != ? AND (t2.genre_id IN (SELECT genre_id FROM tracks WHERE id IN (%s)) OR EXISTS (SELECT 1 FROM json_each(t2.maqamat_json) je WHERE je.value IN (SELECT value FROM tracks t3, json_each(t3.maqamat_json) je2 WHERE t3.id IN (%s) AND je2.value = je.value))) "
            "GROUP BY p2.id ORDER BY shared DESC, p2.name_ar LIMIT 6" % (",".join("?" for _ in card_ids), ",".join("?" for _ in card_ids)),
            [performer_id] + card_ids + card_ids,
        )
        filters = {
            "audio_types": [r["root_id"] for r in _performer_facets(conn, "audio_types", performer_id)],
            "genres": [r["id"] for r in _performer_facets(conn, "genres", performer_id)],
            "maqamat": [r["value"] for r in _performer_facets(conn, "maqamat", performer_id)],
            "places": [r["id"] for r in _performer_facets(conn, "places", performer_id)],
            "surahs": [r["number"] for r in _performer_facets(conn, "surahs", performer_id)],
        }
        return {
            "performer": prof,
            "top_recordings": [serialize_track(conn, t, user=user) for t in top],
            "suggestions": [performer_public(conn, r) for r in related],
            "browse_filters": filters,
            "browse_filter_links": [f"/tracks?performer={performer_id}"],
        }
    finally:
        conn.close()


def _performer_facets(conn, kind: str, pid: str) -> list[dict]:
    if kind == "audio_types":
        genre_counts: dict[str, int] = {}
        for r in rows(conn, "SELECT t.genre_id, COUNT(DISTINCT t.id) AS c FROM tracks t JOIN track_performers tp ON tp.track_id = t.id WHERE tp.performer_id = ? AND t.status = 'READY' GROUP BY t.genre_id", (pid,)):
            from ..track_service import genre_root_id
            root = genre_root_id(conn, r["genre_id"])
            genre_counts[root] = genre_counts.get(root, 0) + int(r["c"])
        return [{"root_id": k, "count": v} for k, v in sorted(genre_counts.items(), key=lambda kv: -kv[1])]
    if kind == "genres":
        return rows(conn, "SELECT t.genre_id AS id, COUNT(DISTINCT t.id) AS c FROM tracks t JOIN track_performers tp ON tp.track_id = t.id WHERE tp.performer_id = ? AND t.status = 'READY' GROUP BY t.genre_id ORDER BY c DESC", (pid,))
    if kind == "maqamat":
        return rows(conn, "SELECT je.value AS value, COUNT(DISTINCT t.id) AS c FROM tracks t JOIN track_performers tp ON tp.track_id = t.id, json_each(t.maqamat_json) je WHERE tp.performer_id = ? AND t.status = 'READY' GROUP BY je.value", (pid,))
    if kind == "places":
        return rows(conn, "SELECT t.place_id AS id, COUNT(DISTINCT t.id) AS c FROM tracks t JOIN track_performers tp ON tp.track_id = t.id WHERE tp.performer_id = ? AND t.status = 'READY' AND t.place_id IS NOT NULL GROUP BY t.place_id", (pid,))
    if kind == "surahs":
        return rows(conn, "SELECT tqa.surah AS number, COUNT(DISTINCT t.id) AS c FROM tracks t JOIN track_performers tp ON tp.track_id = t.id JOIN track_quran_ayahs tqa ON tqa.track_id = t.id WHERE tp.performer_id = ? AND t.status = 'READY' GROUP BY tqa.surah ORDER BY tqa.surah", (pid,))
    return []


@router.get("/map")
def get_map(request: Request, response: Response):
    user = get_optional_public_user(request, response)
    filters = parse_filters(request.query_params)
    if filters.get("min_rating") and not user:
        raise HTTPException(401, {"code": "auth_required_for_rating_filter", "message": "Sign in to filter by your private rating."})
    conn = connect()
    try:
        result = map_markers(conn, filters, user=user)
        for m in result["markers"]:
            m["preview"] = [serialize_track(conn, t, user=user) for t in m["preview"]]
        return result
    finally:
        conn.close()


@router.get("/timeline")
def get_timeline(request: Request, response: Response):
    user = get_optional_public_user(request, response)
    filters = parse_filters(request.query_params)
    if "sort" not in request.query_params:
        filters["sort"] = "upload_date"
    if "order" not in request.query_params:
        filters["order"] = "desc"
    if filters.get("min_rating") and not user:
        raise HTTPException(401, {"code": "auth_required_for_rating_filter", "message": "Sign in to filter by your private rating."})
    conn = connect()
    try:
        result = timeline_tracks(conn, filters, user=user)
        result["items"] = [serialize_track(conn, t, user=user) for t in result.pop("rows")]
        return result
    finally:
        conn.close()


@router.get("/hadith/browse")
def hadith_browse(request: Request, response: Response):
    user = get_optional_public_user(request, response)
    filters = parse_filters(request.query_params)
    try:
        page = max(1, int(request.query_params.get("page") or 1))
        per_page = max(1, min(48, int(request.query_params.get("per_page") or 24)))
    except ValueError:
        page, per_page = 1, 24
    conn = connect()
    try:
        result = browse(conn, filters, user=user, page=page, per_page=per_page)
        result["items"] = [serialize_track(conn, t, user=user) for t in result.pop("rows")]
        corpora = rows(conn, "SELECT hc.id, hc.name_ar, hc.name_en, COUNT(he.id) AS entry_count FROM hadith_corpora hc LEFT JOIN hadith_entries he ON he.corpus_id = hc.id WHERE hc.enabled = 1 GROUP BY hc.id ORDER BY hc.name_ar")
        result["corpora"] = corpora
        return result
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Recommendations
# ---------------------------------------------------------------------------
@router.get("/recommendations")
def recommendations(request: Request, response: Response):
    user = get_optional_public_user(request, response)
    try:
        limit = max(1, min(20, int(request.query_params.get("limit") or 10)))
    except ValueError:
        limit = 10
    exclude = {x.strip() for x in (request.query_params.get("exclude") or "").split(",") if x.strip() and len(x.strip()) < 80}
    conn = connect()
    try:
        recs, needs = get_recommendations(conn, user, limit, exclude)
        if needs:
            enqueue_job_best_effort("rebuild_recommendations", {"trigger": "on_demand"}, dedupe=True)
        return {"items": _rec_items(conn, recs, user), "personalized": bool(user), "cached": not needs}
    finally:
        conn.close()


@router.get("/recommendations/next")
def recommendations_next(request: Request, response: Response):
    user = get_optional_public_user(request, response)
    try:
        limit = max(1, min(10, int(request.query_params.get("limit") or 5)))
    except ValueError:
        limit = 5
    exclude = {x.strip() for x in (request.query_params.get("exclude") or "").split(",") if x.strip() and len(x.strip()) < 100}
    conn = connect()
    try:
        recs, needs = get_recommendations(conn, user, limit, exclude)
        if needs:
            enqueue_job_best_effort("rebuild_recommendations", {"trigger": "on_demand"}, dedupe=True)
        return {"items": _rec_items(conn, recs, user), "personalized": bool(user)}
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Feedback & metadata correction requests
# ---------------------------------------------------------------------------
class FeedbackIn(BaseModel):
    kind: str = "suggestion"
    title: str = ""
    content: str = ""
    contact_email: str | None = None
    contact_phone: str | None = None


@router.post("/feedback")
def submit_feedback(payload: FeedbackIn, request: Request, response: Response):
    user = get_optional_public_user(request, response)
    kind = payload.kind if payload.kind in ("issue", "suggestion") else "suggestion"
    title = clean_str(payload.title, 200)
    content = clean_multiline(payload.content, 4000)
    if len(title) < 3:
        raise HTTPException(400, {"code": "invalid_title", "message": "Title must be at least 3 characters."})
    if len(content) < 10:
        raise HTTPException(400, {"code": "invalid_content", "message": "Feedback must be at least 10 characters."})
    contact_email = (payload.contact_email or "").strip().lower() if not user else user["email"]
    contact_phone = clean_str(payload.contact_phone, 30) if payload.contact_phone else (user.get("phone") if user else None)
    if contact_email and not is_valid_email(contact_email):
        raise HTTPException(400, {"code": "invalid_email", "message": "Invalid contact email."})
    if contact_phone and not re.match(r"^\+?[0-9\s\-()]{7,24}$", contact_phone):
        raise HTTPException(400, {"code": "invalid_phone", "message": "Invalid contact phone."})
    fid = new_id(12)
    now = now_iso()
    is_guest = user is None
    token = random_token(24) if is_guest else None
    with db(write=True) as conn:
        conn.execute(
            "INSERT INTO feedback(id, user_id, contact_email, contact_phone, access_token_hash, kind, title, content, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (fid, user["id"] if user else None, contact_email or None, contact_phone or None, hash_token(token) if token else None, kind, title, content, "NEW", now, now),
        )
        record_event(conn, "feedback_submit", surface="public", path="/feedback", user_pseudo=pseudo_user(user["id"]) if user else None, meta={"kind": kind})
    return {"id": fid, "status": "NEW", "access_token": token, "created_at": now}


@router.get("/feedback/mine")
def my_feedback(request: Request, response: Response, user: dict = Depends(require_public_user)):
    conn = connect()
    try:
        items = rows(conn, "SELECT id, kind, title, content, status, admin_response, responded_at, created_at, updated_at FROM feedback WHERE user_id = ? ORDER BY created_at DESC LIMIT 100", (user["id"],))
        return {"items": items}
    finally:
        conn.close()


def _feedback_view(r: dict, privileged: bool) -> dict:
    out = {
        "id": r["id"], "kind": r["kind"], "title": r["title"], "content": r["content"], "status": r["status"],
        "admin_response": r.get("admin_response"), "responded_at": r.get("responded_at"), "created_at": r["created_at"], "updated_at": r["updated_at"],
    }
    if privileged:
        out["contact_email"] = r.get("contact_email")
        out["contact_phone"] = r.get("contact_phone")
    return out


@router.get("/feedback/{feedback_id}")
def get_feedback(feedback_id: str, request: Request, response: Response, token: str | None = None):
    user = get_optional_public_user(request, response)
    staff = get_optional_staff(request, response)
    conn = connect()
    try:
        r = one(conn, "SELECT * FROM feedback WHERE id = ?", (feedback_id,))
        if not r:
            raise HTTPException(404, {"code": "feedback_not_found", "message": "Feedback not found."})
        owned = (user and r.get("user_id") == user["id"]) or (token and r.get("access_token_hash") and hash_token(token) == r["access_token_hash"])
        privileged = bool(owned or staff)
        if not privileged:
            raise HTTPException(404, {"code": "feedback_not_found", "message": "Feedback not found."})
        return {"feedback": _feedback_view(r, True)}
    finally:
        conn.close()


CORRECTION_FIELDS = {"title", "genre_id", "performer_ids", "performer_names", "place_id", "place_name", "recording_date", "recording_year", "recording_month", "recording_day", "recording_precision"}
EVIDENCE_MIME = {"image/jpeg": "jpg", "image/png": "png", "application/pdf": "pdf", "text/plain": "txt", "image/webp": "webp"}


def _sanitize_proposed(raw: dict) -> dict:
    out: dict = {}
    for k, v in raw.items():
        if k not in CORRECTION_FIELDS:
            continue
        if isinstance(v, str):
            out[k] = clean_str(v, 300)
        elif isinstance(v, (int, float, bool)) or v is None:
            out[k] = v
        elif isinstance(v, list) and len(v) <= 30:
            items = []
            for it in v:
                if isinstance(it, (str, int, float)):
                    items.append(clean_str(it, 200) if isinstance(it, str) else it)
                elif isinstance(it, dict):
                    small = {}
                    for kk, vv in list(it.items())[:8]:
                        if isinstance(vv, (str, int, float, bool)) or vv is None:
                            small[clean_str(kk, 40)] = clean_str(vv, 200) if isinstance(vv, str) else vv
                        elif isinstance(vv, list) and len(vv) <= 130 and all(isinstance(x, (int, str)) for x in vv):
                            small[clean_str(kk, 40)] = [int(x) if str(x).isdigit() else clean_str(x, 80) for x in vv[:130]]
                    items.append(small)
                if len(items) >= 30:
                    break
            out[k] = items
    return out


@router.post("/corrections")
async def submit_correction(
    request: Request,
    response: Response,
    track_id: str = Form(...),
    proposed: str = Form(...),
    rationale: str = Form(...),
    evidence_text: str = Form(""),
    contact_email: str = Form(""),
    contact_phone: str = Form(""),
    evidence: UploadFile | None = File(None),
):
    user = get_optional_public_user(request, response)
    track_id = clean_str(track_id, 80)
    rationale_clean = clean_multiline(rationale, 3000)
    evidence_clean = clean_multiline(evidence_text, 3000)
    if len(rationale_clean) < 10:
        raise HTTPException(400, {"code": "invalid_rationale", "message": "Please explain the correction (at least 10 characters)."})
    try:
        proposed_obj = json.loads(proposed)
        if not isinstance(proposed_obj, dict):
            raise ValueError
    except (ValueError, TypeError):
        raise HTTPException(400, {"code": "invalid_proposed", "message": "Proposed fields must be a JSON object."})
    clean_prop = _sanitize_proposed(proposed_obj)
    if not clean_prop:
        raise HTTPException(400, {"code": "empty_proposed", "message": "Propose at least one supported metadata field."})
    if len(json.dumps(clean_prop, ensure_ascii=False)) > 16000:
        raise HTTPException(400, {"code": "proposed_too_large", "message": "Proposed changes are too large."})
    email = (contact_email or "").strip().lower() or (user["email"] if user else "")
    phone = clean_str(contact_phone, 30) or (user.get("phone") if user else None)
    if email and not is_valid_email(email):
        raise HTTPException(400, {"code": "invalid_email", "message": "Invalid contact email."})
    if phone and not re.match(r"^\+?[0-9\s\-()]{7,24}$", phone):
        raise HTTPException(400, {"code": "invalid_phone", "message": "Invalid contact phone."})
    cid = new_id(12)
    is_guest = user is None
    token = random_token(24) if is_guest else None
    evidence_rel = None
    evidence_filename = None
    evidence_mime = None
    if evidence is not None and evidence.filename:
        data = await evidence.read(8 * 1024 * 1024 + 1)
        if len(data) > 8 * 1024 * 1024:
            raise HTTPException(413, {"code": "evidence_too_large", "message": "Evidence file exceeds 8 MB."})
        mime = (evidence.content_type or "").lower().split(";")[0]
        if mime not in EVIDENCE_MIME:
            raise HTTPException(400, {"code": "invalid_evidence_type", "message": "Evidence must be JPEG, PNG, WebP, PDF or plain text."})
        if mime.startswith("image/"):
            from ..media import validate_artwork_bytes
            try:
                validate_artwork_bytes(data, max_bytes=8 * 1024 * 1024)
            except ValueError as exc:
                raise HTTPException(400, {"code": "invalid_evidence", "message": str(exc)})
        ext = EVIDENCE_MIME[mime]
        ev_dir = settings.storage_dir / "evidence" / cid
        ev_dir.mkdir(parents=True, exist_ok=True)
        ev_path = ev_dir / f"evidence.{ext}"
        ev_path.write_bytes(data)
        evidence_rel = str(ev_path.relative_to(settings.data_dir)).replace("\\", "/")
        evidence_filename = clean_str(evidence.filename, 160) or f"evidence.{ext}"
        evidence_mime = mime
    now = now_iso()
    with db(write=True) as conn:
        t = one(conn, "SELECT id, title, status FROM tracks WHERE id = ? AND status = 'READY'", (track_id,))
        if not t:
            raise HTTPException(404, {"code": "track_not_found", "message": "Recording not found."})
        conn.execute(
            """INSERT INTO corrections(id, track_id, user_id, contact_email, contact_phone, proposed_json, rationale, evidence_text, evidence_path, evidence_filename, evidence_mime, status, access_token_hash, created_at, updated_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (cid, track_id, user["id"] if user else None, email or None, phone or None, j(clean_prop), rationale_clean, evidence_clean or None, evidence_rel, evidence_filename, evidence_mime, "PENDING", hash_token(token) if token else None, now, now),
        )
        conn.execute("INSERT INTO correction_events(correction_id, actor_id, actor_label, actor_role, action, note, created_at) VALUES (?,?,?,?,?,?,?)", (cid, user["id"] if user else None, (user["email"] if user else "guest"), user["role"] if user else "GUEST", "submitted", "Correction request submitted", now))
        record_event(conn, "correction_submit", surface="public", path="/corrections", user_pseudo=pseudo_user(user["id"]) if user else None)
    return {"id": cid, "status": "PENDING", "access_token": token, "created_at": now}


def _can_view_correction(conn, cid: str, user: dict | None, staff: dict | None, token: str | None) -> dict:
    c = one(conn, "SELECT * FROM corrections WHERE id = ?", (cid,))
    if not c:
        raise HTTPException(404, {"code": "correction_not_found", "message": "Correction request not found."})
    ok = bool(staff) or (user and c.get("user_id") == user["id"]) or (token and c.get("access_token_hash") and hash_token(token) == c["access_token_hash"])
    if not ok:
        raise HTTPException(404, {"code": "correction_not_found", "message": "Correction request not found."})
    return c


def _correction_view(conn, c: dict, *, include_evidence: bool = False) -> dict:
    track = one(conn, "SELECT id, slug, title, version, status FROM tracks WHERE id = ?", (c["track_id"],))
    events = rows(conn, "SELECT action, note, actor_label, actor_role, created_at FROM correction_events WHERE correction_id = ? ORDER BY id, created_at", (c["id"],))
    out = {
        "id": c["id"], "track": track, "proposed": pj(c.get("proposed_json"), {}), "rationale": c.get("rationale") or "",
        "evidence_text": c.get("evidence_text"), "contact_email": c.get("contact_email"), "contact_phone": c.get("contact_phone"),
        "status": c["status"], "review_note": c.get("review_note"), "reviewed_at": c.get("reviewed_at"), "created_at": c["created_at"], "updated_at": c["updated_at"],
        "events": events,
        "evidence": ({"filename": c.get("evidence_filename"), "mime": c.get("evidence_mime")} if c.get("evidence_path") else None),
    }
    if include_evidence and c.get("evidence_path"):
        out["evidence_url"] = f"/api/corrections/{c['id']}/evidence"
    return out


@router.get("/corrections/mine")
def my_corrections(request: Request, response: Response, user: dict = Depends(require_public_user)):
    conn = connect()
    try:
        items = rows(conn, "SELECT * FROM corrections WHERE user_id = ? ORDER BY created_at DESC LIMIT 100", (user["id"],))
        return {"items": [_correction_view(conn, c, include_evidence=True) for c in items]}
    finally:
        conn.close()


@router.get("/corrections/{correction_id}")
def get_correction(correction_id: str, request: Request, response: Response, token: str | None = None):
    user = get_optional_public_user(request, response)
    staff = get_optional_staff(request, response)
    conn = connect()
    try:
        c = _can_view_correction(conn, correction_id, user, staff, token)
        out = _correction_view(conn, c, include_evidence=True)
        if token and c.get("evidence_path"):
            out["evidence_url"] = f"/api/corrections/{c['id']}/evidence?token={token}"
        return {"correction": out}
    finally:
        conn.close()


@router.get("/corrections/{correction_id}/evidence")
def correction_evidence(correction_id: str, request: Request, response: Response, token: str | None = None):
    user = get_optional_public_user(request, response)
    staff = get_optional_staff(request, response)
    conn = connect()
    try:
        c = _can_view_correction(conn, correction_id, user, staff, token)
        path = _abs(c.get("evidence_path"))
        if not path or not path.exists():
            raise HTTPException(404, {"code": "evidence_not_found", "message": "No evidence file."})
        return FileResponse(str(path), media_type=c.get("evidence_mime") or "application/octet-stream", filename=c.get("evidence_filename") or "evidence", headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Verification
# ---------------------------------------------------------------------------
REASON_TEXT = {
    "stripped_provenance": ("بصمة المحتوى أو البصمة الصوتية تطابق نسخة أصلية مسجلة في سجل تحبير، لكن غلاف الإثبات مفقود أو أزيل من الملف.", "The content or acoustic fingerprint matches a registered Tahbeer master, but the provenance envelope is missing or was stripped."),
    "altered_embedded_field": ("البيانات الوصفية المضمّنة داخل الملف لا تطابق الملخص الموقّع في غلاف الإثبات؛ تم تعديل حقل موقّع.", "The embedded metadata in the file no longer matches the signed payload digest in the provenance envelope; a signed field was altered."),
    "invalid_signature": ("توقيع غلاف الإثبات غير صالح للمفتاح العام المنشور.", "The provenance envelope signature is not valid for the published public key."),
    "unknown_key": ("غلاف الإثبات يشير إلى مفتاح توقيع غير معروف لمنصة تحبير.", "The provenance envelope references a signing key unknown to Tahbeer."),
    "unsupported_algorithm": ("خوارزمية التوقيع في الغلاف غير مدعومة.", "The envelope signature algorithm is not supported."),
    "unsupported_envelope_version": ("إصدار غلاف الإثبات غير مدعوم.", "The provenance envelope version is not supported."),
    "invalid_envelope": ("غلاف الإثبات الموجود تالف أو غير قابل للقراءة.", "The embedded provenance envelope is malformed or unreadable."),
    "envelope_mismatch": ("نسختا غلاف الإثبات في البيانات الخاصة وفي السجل الختامي غير متطابقتين.", "The provenance envelope copies in private container metadata and the trailing record disagree."),
    "altered_audio_payload": ("بصمة المحتوى المحسوبة من الصوت لا تطابق البصمة الموجودة في غلاف الإثبات.", "The content fingerprint recomputed from the audio payload does not match the fingerprint in the provenance envelope."),
    "registry_mismatch": ("الملف يحمل غلافاً موقّعاً لكنه لا يطابق سجل الإثبات غير القابل للتعديل (المعرّف أو الإصدار أو الملخص).", "The signed envelope does not match the immutable provenance registry (track id, version or signed digest)."),
    "unregistered_content": ("الغلاف موقّع لكن بصمة المحتوى غير مسجلة في سجل إثبات تحبير.", "The envelope is signed but its content fingerprint is not present in the Tahbeer provenance registry."),
    "authentic": ("الملف أصلي من تحبير: التوقيع صحيح، والبيانات المضمّنة سليمة، وبصمة المحتوى تطابق السجل.", "Authentic Tahbeer file: signature valid, embedded metadata intact, and content fingerprint matches the registry."),
    "not_tahbeer": ("لم يُعثر على غلاف إثبات ولا على بصمة محتوى أو بصمة صوتية تطابق سجلات تحبير. وجود وسم حقوق تحبير لا يكفي للحكم.", "No provenance envelope was found and neither the content nor acoustic fingerprint matches Tahbeer registries. A Tahbeer copyright tag alone is never sufficient."),
}


def _reason(reason: str) -> tuple[str, str]:
    return REASON_TEXT.get(reason, ("تعذر التحقق من سلامة الملف.", "The file could not be verified."))


def verify_audio_path(path: str, original_filename: str = "") -> dict:
    """Verify a downloaded/uploaded file. Returns a verdict dict; raises
    ValueError for unreadable/unsupported files."""
    try:
        probe = probe_audio(path, original_filename)
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError("unreadable_audio") from exc
    read = read_tags_and_provenance(path, engine=probe["engine"], format_name=probe["format_name"])
    if not read.readable:
        raise ValueError("unreadable_tags")
    try:
        cfp = content_fingerprint(path)
    except Exception as exc:
        raise ValueError("unreadable_audio") from exc
    try:
        afp = acoustic_fingerprint(path)
    except Exception:
        afp = None
    fields = read.fields

    # Envelope candidates: private container metadata + trailing provenance record.
    priv_present = len(read.private_envelopes) > 0
    priv_valid = [e for e in read.private_envelopes if isinstance(e, dict)]
    priv_malformed = any(e is None for e in read.private_envelopes)
    trail_present = read.trailing_raw is not None
    trail_env = read.trailing_envelope
    trail_malformed = trail_present and trail_env is None
    envs: list[dict] = list(priv_valid)
    if isinstance(trail_env, dict):
        envs.append(trail_env)
    envelope_present = priv_present or trail_present
    distinct = {json.dumps(e, ensure_ascii=False, sort_keys=True) for e in envs}
    env = envs[0] if envs else None

    conn = connect()
    try:
        content_rows = rows(conn, "SELECT * FROM provenance_registry WHERE content_fingerprint = ? ORDER BY id DESC", (cfp,))
        acoustic_rows = rows(conn, "SELECT * FROM provenance_registry WHERE acoustic_fingerprint = ? ORDER BY id DESC", (afp,)) if afp else []
        reg_any = content_rows[0] if content_rows else (acoustic_rows[0] if acoustic_rows else None)
        canon = extract_signing_fields(fields)
        embedded = {
            "title": fields.get("title"), "performers": fields.get("performers"), "place": fields.get("place"),
            "location_category": fields.get("location_category"), "maqamat": fields.get("maqamat"), "lyricists": fields.get("lyricists"),
            "subtitle": fields.get("subtitle"), "riwaya_conductor": fields.get("riwaya_conductor"), "genre": fields.get("genre"),
            "recording_date": fields.get("recording_date"), "track_number": fields.get("track_number"), "disc_number": fields.get("disc_number"),
            "compilation": bool(fields.get("compilation")), "publisher": fields.get("publisher"), "private_rating": fields.get("private_rating"),
            "private_comment": fields.get("private_comment"), "location_link": fields.get("location_link"), "track_id": fields.get("track_id"),
            "content_fingerprint": fields.get("content_fingerprint_tag"), "copyright": fields.get("copyright"),
            "artwork_sha256": fields.get("artwork_sha256"), "synced_lyrics_count": len(fields.get("synced_lyrics") or []),
            "synced_lyrics": fields.get("synced_lyrics") or [],
        }
        envelope_out = None
        if env:
            envelope_out = {k: env.get(k) for k in ("magic", "envelope_version", "key_id", "algorithm", "payload_digest", "signature", "track_id", "track_version", "content_fingerprint")}
        verdict = "not_tahbeer"
        reason = "not_tahbeer"
        registered = None

        if envelope_present:
            if not envs:
                verdict, reason = "tampered", "invalid_envelope"
            elif len(distinct) > 1:
                verdict, reason = "tampered", "envelope_mismatch"
            elif priv_malformed or trail_malformed:
                verdict, reason = "tampered", "invalid_envelope"
            else:
                sig_err = verify_envelope_signature(env, canon)
                if sig_err:
                    verdict, reason = "tampered", sig_err
                elif env.get("content_fingerprint") != cfp:
                    verdict, reason = "tampered", "altered_audio_payload"
                elif fields.get("content_fingerprint_tag") != cfp:
                    verdict, reason = "tampered", "altered_audio_payload"
                else:
                    publisher = fields.get("publisher") or ""
                    env_tid = env.get("track_id") or ""
                    env_ver = int(env.get("track_version") or 0)
                    if not content_rows:
                        verdict, reason = "tampered", ("altered_audio_payload" if acoustic_rows else "unregistered_content")
                        registered = False
                    else:
                        matched = False
                        if publisher == "":
                            for r in content_rows:
                                if r["track_id"] == env_tid and int(r["track_version"]) == env_ver and r["signed_digest"] == env.get("payload_digest") and r["key_id"] == env.get("key_id"):
                                    matched = True
                                    break
                        else:
                            # Per-user download copy: publisher/private fields change the
                            # signed payload, while content fingerprint + track identity
                            # still match the registered master.
                            for r in content_rows:
                                if r["track_id"] == env_tid and int(r["track_version"]) == env_ver:
                                    matched = True
                                    break
                        if not matched:
                            verdict, reason = "tampered", "registry_mismatch"
                            registered = False
                        else:
                            verdict, reason = "authentic", "authentic"
                            registered = True
                            if fields.get("track_id") and fields.get("track_id") != env_tid:
                                verdict, reason = "tampered", "registry_mismatch"
                                registered = False
        else:
            if content_rows or acoustic_rows:
                verdict, reason = "tampered", "stripped_provenance"
                registered = False
            else:
                verdict, reason = "not_tahbeer", "not_tahbeer"
                registered = False

        reg_row = content_rows[0] if content_rows else (acoustic_rows[0] if acoustic_rows else None)
        track = None
        if reg_row:
            tr = one(conn, "SELECT id, slug, title, version, status FROM tracks WHERE id = ?", (reg_row["track_id"],))
            if tr and tr["status"] == "READY":
                track = {"id": tr["id"], "slug": tr["slug"], "title": tr["title"], "version": int(tr["version"])}
            elif tr:
                track = {"id": tr["id"], "slug": tr["slug"], "title": tr["title"], "version": int(tr["version"])}
        reason_ar, reason_en = _reason(reason)
        return {
            "verdict": verdict,
            "reason": reason,
            "reason_ar": reason_ar,
            "reason_en": reason_en,
            "embedded": embedded,
            "envelope": envelope_out,
            "envelope_present": envelope_present,
            "registry": {
                "matched": registered,
                "content_match": bool(content_rows),
                "acoustic_match": bool(acoustic_rows),
                "content_fingerprint": cfp,
                "acoustic_fingerprint": afp,
                "track_id": reg_row["track_id"] if reg_row else None,
                "track_version": int(reg_row["track_version"]) if reg_row else None,
                "signed_digest": reg_row["signed_digest"] if reg_row else None,
                "key_id": reg_row["key_id"] if reg_row else None,
            },
            "track": track,
            "probe": {"format": probe["engine"], "duration_sec": probe["duration_sec"]},
            "copyright_note": "Copyright tags are never used to determine provenance.",
            "checked_at": now_iso(),
            "public_key": public_key_info(),
        }
    finally:
        conn.close()


@router.get("/verify/public-key")
def verify_public_key():
    return public_key_info()


@router.post("/verify")
async def verify_file(file: UploadFile = File(...)):
    max_bytes = settings.max_verify_mb * 1024 * 1024
    tmpdir = tempfile.mkdtemp(prefix="tb_verify_")
    path = os.path.join(tmpdir, "upload.bin")
    total = 0
    try:
        with open(path, "wb") as out:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                total += len(chunk)
                if total > max_bytes:
                    raise HTTPException(413, {"code": "file_too_large", "message": f"File exceeds {settings.max_verify_mb} MB."})
                out.write(chunk)
        if total == 0:
            raise HTTPException(400, {"code": "empty_file", "message": "The uploaded file is empty."})
        try:
            result = verify_audio_path(path, file.filename or "")
        except ValueError:
            raise HTTPException(422, {"code": "unreadable_audio", "message": "The file could not be read as a supported audio recording."})
        result["filename"] = clean_str(file.filename or "", 200)
        result["size"] = total
        return result
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)


# ---------------------------------------------------------------------------
# Telemetry, first-party analytics & error reporting
# ---------------------------------------------------------------------------
class ListenTelemetryIn(BaseModel):
    track_id: str
    session_id: str
    position: float = 0.0
    delta_seconds: float = 0.0
    duration: float = 0.0
    completed: bool = False


@router.post("/telemetry/listen")
def telemetry_listen(payload: ListenTelemetryIn, request: Request, response: Response):
    user = get_optional_public_user(request, response)
    visitor = _visitor_id(request, response)
    session_id = clean_str(payload.session_id, 64)
    if not re.match(r"^[A-Za-z0-9_\-]{8,64}$", session_id):
        raise HTTPException(400, {"code": "invalid_session", "message": "Invalid playback session."})
    delta = max(0.0, min(120.0, float(payload.delta_seconds or 0.0)))
    position = max(0.0, float(payload.position or 0.0))
    now = now_iso()
    with db(write=True) as conn:
        track = one(conn, "SELECT id, status, duration_sec FROM tracks WHERE id = ?", (payload.track_id,))
        if not track or track["status"] != "READY":
            return {"ok": True, "ignored": True}
        duration = float(payload.duration or track.get("duration_sec") or 0.0)
        sess = one(conn, "SELECT * FROM listen_sessions WHERE id = ?", (session_id,))
        counted_now = 0
        completed_now = False
        if not sess:
            inserted_sid = session_id
            conn.execute(
                "INSERT INTO listen_sessions(id, track_id, user_id, visitor_pseudo, counted_play, total_seconds, last_position, completed, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                (inserted_sid, track["id"], user["id"] if user else None, visitor, 0, 0.0, 0, 0, now, now),
            )
            sess = {"id": session_id, "track_id": track["id"], "counted_play": 0, "total_seconds": 0.0, "completed": 0, "user_id": user["id"] if user else None}
        total = float(sess.get("total_seconds") or 0.0) + delta
        was_counted = bool(sess.get("counted_play"))
        if not was_counted and total >= 10.0:
            counted_now = 1
            conn.execute("UPDATE tracks SET play_count = play_count + 1 WHERE id = ?", (track["id"],))
        was_completed = bool(sess.get("completed"))
        is_completed = bool(payload.completed) or (duration > 0 and position >= duration * 0.9)
        completed_flag = 1 if (was_completed or is_completed) else 0
        completed_now = bool(is_completed and not was_completed)
        user_id = sess.get("user_id") or (user["id"] if user else None)
        conn.execute(
            "UPDATE listen_sessions SET counted_play = ?, total_seconds = ?, last_position = ?, completed = ?, user_id = COALESCE(user_id, ?), updated_at = ? WHERE id = ?",
            (1 if (was_counted or counted_now) else 0, round(total, 3), round(position, 3), completed_flag, user_id, now, session_id),
        )
        completion = max(0.0, min(1.0, (position / duration) if duration > 0 else 0.0))
        conn.execute(
            "INSERT INTO listening_events(session_id, track_id, user_id, visitor_pseudo, delta_seconds, position, duration, completion, counted_play, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
            (session_id, track["id"], user_id, visitor, round(delta, 3), round(position, 3), round(duration, 3), round(completion, 3), counted_now, now),
        )
        up = pseudo_user(user_id) if user_id else None
        vp = pseudo_visitor(visitor)
        if counted_now:
            record_event(conn, "play", surface="public", path="/player", user_pseudo=up, visitor_pseudo=vp, track_id=track["id"])
        if completed_now:
            record_event(conn, "listen_complete", surface="public", path="/player", user_pseudo=up, visitor_pseudo=vp, track_id=track["id"])
        play_count = scalar(conn, "SELECT play_count FROM tracks WHERE id = ?", (track["id"],), default=0)
    return {"ok": True, "counted_now": bool(counted_now), "counted_play": bool(was_counted or counted_now), "play_count": int(play_count or 0), "total_seconds": round(total, 2), "completed": bool(completed_flag)}


class AnalyticsEventIn(BaseModel):
    name: str
    path: str = ""
    surface: str = "public"
    track_id: str | None = None
    meta: dict | None = None


class AnalyticsBatchIn(BaseModel):
    events: list[AnalyticsEventIn] = Field(default_factory=list)


@router.post("/analytics/events")
def analytics_events(payload: AnalyticsBatchIn, request: Request, response: Response):
    user = get_optional_public_user(request, response)
    visitor = _visitor_id(request, response)
    up = pseudo_user(user["id"]) if user else None
    vp = pseudo_visitor(visitor)
    count = 0
    with db(write=True) as conn:
        for ev in payload.events[:20]:
            if ev.name not in ALLOWED_EVENTS:
                continue
            surface = ev.surface if ev.surface in ("public", "staff") else "public"
            tid = ev.track_id if isinstance(ev.track_id, str) and re.match(r"^[A-Za-z0-9_\-]{1,40}$", ev.track_id) else None
            # Never store raw search text: search events only record their path and allowed meta.
            meta = {k: v for k, v in (ev.meta or {}).items() if k in {"view", "mode", "source", "result", "page", "riwaya"}}
            record_event(conn, ev.name, surface=surface, path=ev.path, user_pseudo=up, visitor_pseudo=vp, track_id=tid, meta=meta)
            count += 1
    return {"ok": True, "accepted": count}


class ErrorReportIn(BaseModel):
    message: str = ""
    error_type: str = "Error"
    route: str = ""
    stack: str | None = None
    surface: str = "public"


@router.post("/errors/report")
def report_error(payload: ErrorReportIn):
    record_error(payload.surface, payload.error_type, payload.message, payload.route, payload.stack)
    return {"ok": True}


# ---------------------------------------------------------------------------
# Health & readiness
# ---------------------------------------------------------------------------
@router.get("/health")
def health():
    return {"status": "ok", "service": "tahbeer", "time": now_iso(), "env": settings.env}


@router.get("/ready")
def ready(response: Response):
    import shutil as _shutil
    checks: dict[str, dict] = {}
    overall = True
    # Database read/write
    try:
        conn = connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            conn.execute("INSERT INTO worker_heartbeat(name, last_seen, detail) VALUES ('readiness', ?, 'probe') ON CONFLICT(name) DO UPDATE SET last_seen = excluded.last_seen, detail = 'probe'", (now_iso(),))
            conn.execute("COMMIT")
        finally:
            conn.close()
        checks["database"] = {"ok": True}
    except Exception as exc:
        overall = False
        checks["database"] = {"ok": False, "error": str(exc)[:120]}
    # Storage writable
    try:
        probe = settings.storage_dir / ".ready_probe"
        probe.parent.mkdir(parents=True, exist_ok=True)
        probe.write_text(now_iso(), encoding="utf-8")
        probe.unlink(missing_ok=True)
        checks["storage"] = {"ok": True}
    except Exception as exc:
        overall = False
        checks["storage"] = {"ok": False, "error": str(exc)[:120]}
    # Media tools
    try:
        ff = _shutil.which(settings.ffmpeg_bin) or (settings.ffmpeg_bin if Path(settings.ffmpeg_bin).exists() else None)
        fp = _shutil.which(settings.ffprobe_bin) or (settings.ffprobe_bin if Path(settings.ffprobe_bin).exists() else None)
        checks["media_tools"] = {
            "ok": bool(ff and fp), "ffmpeg": bool(ff), "ffprobe": bool(fp),
            "fpcalc": bool(_shutil.which(settings.fpcalc_bin)),
            "whisper_quran": bool(settings.whisper_quran_model and Path(settings.whisper_quran_model).exists()),
            "whisper_general": bool(settings.whisper_general_model and Path(settings.whisper_general_model).exists()),
            "vosk_model": bool(settings.vosk_model_path and Path(settings.vosk_model_path).exists()),
            "chromaprint": bool(_shutil.which(settings.fpcalc_bin)),
        }
        if not checks["media_tools"]["ok"]:
            overall = False
    except Exception as exc:
        overall = False
        checks["media_tools"] = {"ok": False, "error": str(exc)[:120]}
    # Worker heartbeat
    try:
        conn = connect()
        try:
            hb = one(conn, "SELECT last_seen FROM worker_heartbeat WHERE name = 'worker'")
        finally:
            conn.close()
        from ..utils import parse_iso
        age = (now_utc() - parse_iso(hb["last_seen"])).total_seconds() if hb and parse_iso(hb["last_seen"]) else 9999
        ok = age < 30 and settings.worker_enabled
        checks["worker"] = {"ok": ok, "heartbeat_age_sec": round(age, 1)}
        if settings.worker_enabled and not ok:
            overall = False
    except Exception as exc:
        overall = False
        checks["worker"] = {"ok": False, "error": str(exc)[:120]}
    # Signing key
    try:
        from ..tagging import key_id as _kid
        checks["signing"] = {"ok": True, "key_id": _kid()}
    except Exception as exc:
        overall = False
        checks["signing"] = {"ok": False, "error": str(exc)[:120]}
    if not overall:
        response.status_code = 503
    return {"status": "ready" if overall else "degraded", "checks": checks, "time": now_iso()}
