"""API serializers. Public payloads never include platform/private review data;
private ratings/comments/favorites appear only for their owning listener and
staff-only fields only when a staff session is present."""
from __future__ import annotations

from pathlib import Path
from typing import Any

from .config import settings
from .db import one, pj, rows
from .lyrics_engine import get_lyrics_admin, get_lyrics_public
from .track_service import genre_root_id
from .utils import location_link, parse_hadith_subtitle, place_display, place_display_en


def _artwork_url(track: dict) -> str | None:
    if not track.get("artwork_path"):
        return None
    v = (track.get("artwork_sha256") or "")[:8]
    return f"/api/media/artwork/{track['id']}" + (f"?v={v}" if v else "")


def _master_exists(track: dict) -> bool:
    if not track.get("master_path"):
        return False
    p = Path(track["master_path"])
    if not p.is_absolute():
        p = settings.data_dir / p
    return p.exists()


def viewer_state(conn, user: dict | None, track_id: str) -> dict | None:
    if not user:
        return None
    rating = one(conn, "SELECT rating FROM ratings WHERE user_id = ? AND track_id = ?", (user["id"], track_id))
    comment = one(conn, "SELECT body, updated_at FROM comments WHERE user_id = ? AND track_id = ?", (user["id"], track_id))
    fav = one(conn, "SELECT 1 AS x FROM favorites WHERE user_id = ? AND track_id = ?", (user["id"], track_id))
    playlists = [r["playlist_id"] for r in rows(conn, "SELECT pi.playlist_id FROM playlist_items pi JOIN playlists p ON p.id = pi.playlist_id WHERE p.user_id = ? AND pi.track_id = ?", (user["id"], track_id))]
    return {
        "rating": int(rating["rating"]) if rating else None,
        "comment": comment["body"] if comment else None,
        "comment_updated_at": comment["updated_at"] if comment else None,
        "is_favorite": bool(fav),
        "playlist_ids": playlists,
    }


def serialize_track(
    conn,
    track: dict,
    *,
    user: dict | None = None,
    staff: bool = False,
    detail: bool = False,
    include_viewer: bool = True,
) -> dict:
    tid = track["id"]
    genre = one(conn, "SELECT id, name_ar, name_en, path_ar, path_en, parent_id FROM genres WHERE id = ?", (track["genre_id"],))
    root_id = genre_root_id(conn, track["genre_id"])
    root = one(conn, "SELECT id, name_ar, name_en FROM genres WHERE id = ?", (root_id,)) if root_id else None
    performers = rows(
        conn,
        "SELECT p.id, p.name_ar, p.name_en, p.role_label_ar, p.role_label_en FROM track_performers tp JOIN performers p ON p.id = tp.performer_id WHERE tp.track_id = ? ORDER BY tp.position, p.name_ar",
        (tid,),
    )
    place = one(conn, "SELECT pl.*, lc.name_ar AS category_name_ar, lc.name_en AS category_name_en FROM places pl LEFT JOIN location_categories lc ON lc.id = pl.category_id WHERE pl.id = ?", (track["place_id"],)) if track.get("place_id") else None
    place_obj = None
    if place:
        place_obj = {
            "id": place["id"],
            "name_ar": place["name_ar"],
            "district_ar": place.get("district_ar"),
            "city_ar": place["city_ar"],
            "city_en": place.get("city_en") or place["city_ar"],
            "country_ar": place["country_ar"],
            "country_en": place.get("country_en") or place["country_ar"],
            "display_ar": place_display(place),
            "display_en": place_display_en(place),
            "latitude": place.get("latitude"),
            "longitude": place.get("longitude"),
            "precision": place.get("precision") or "approximate",
            "category": ({"id": place["category_id"], "name_ar": place["category_name_ar"], "name_en": place.get("category_name_en") or place["category_name_ar"]} if place.get("category_id") else None),
        }
    category = None
    if track.get("location_category_id"):
        c = one(conn, "SELECT id, name_ar, name_en FROM location_categories WHERE id = ?", (track["location_category_id"],))
        if c:
            category = c
    if not category and place_obj and place_obj.get("category"):
        category = place_obj["category"]
    riwaya = one(conn, "SELECT id, name_ar, edition FROM riwayat WHERE id = ?", (track["riwaya_id"],)) if track.get("riwaya_id") else None
    tags = [r["tag"] for r in rows(conn, "SELECT tag FROM track_tags WHERE track_id = ? ORDER BY tag COLLATE NOCASE", (tid,))]
    lyr = one(conn, "SELECT status, updated_at, approved_at FROM lyrics WHERE track_id = ?", (tid,))
    ready_or_draft = track["status"] in ("READY", "DRAFT")
    has_master = _master_exists(track)
    streamable = bool(has_master and (track["status"] == "READY" or (staff and ready_or_draft)))
    public_lyrics = get_lyrics_public(conn, tid) if ready_or_draft and (track["status"] == "READY" or staff) else None
    quran_refs = pj(track.get("quran_refs_json"), [])
    hadith_refs = parse_hadith_subtitle(track.get("subtitle_ref") or "") if root_id == "hadith" else []
    published = track.get("published_at") or track.get("created_at")
    card = {
        "id": tid,
        "slug": track["slug"],
        "title": track["title"],
        "genre": ({"id": genre["id"], "name_ar": genre["name_ar"], "name_en": genre.get("name_en") or genre["name_ar"], **({"path_ar": genre.get("path_ar") or genre["name_ar"], "path_en": genre.get("path_en") or genre.get("name_en") or genre["name_ar"]} if staff else {})} if genre else None),
        "audio_type": ({"id": root["id"], "name_ar": root["name_ar"], "name_en": root.get("name_en") or root["name_ar"]} if root else None),
        "performers": [
            {"id": p["id"], "name_ar": p["name_ar"], "name_en": p.get("name_en") or p["name_ar"], "role_label_ar": p.get("role_label_ar") or "", "role_label_en": p.get("role_label_en") or ""}
            for p in performers
        ],
        "place": place_obj,
        "location_category": category,
        "maqamat": pj(track.get("maqamat_json"), []),
        "lyricists": pj(track.get("lyricists_json"), []),
        "subtitle_ref": track.get("subtitle_ref") or "",
        "riwaya_or_conductor": track.get("riwaya_or_conductor") or "",
        "riwaya": riwaya,
        "hadith_book": track.get("hadith_book"),
        "quran_refs": quran_refs,
        "hadith_refs": hadith_refs,
        "recording": {
            "year": track.get("recording_year"),
            "month": track.get("recording_month"),
            "day": track.get("recording_day"),
            "precision": track.get("recording_precision") or "",
            "date": track.get("recording_date") or "",
        },
        "version": int(track.get("version") or 1),
        "status": track["status"],
        "duration_sec": float(track.get("duration_sec") or 0.0),
        "play_count": int(track.get("play_count") or 0),
        "trending_score": round(float(track.get("trending_score") or 0.0), 4) if staff else None,
        "artwork_url": _artwork_url(track),
        "has_artwork": bool(track.get("artwork_path")),
        "waveform_url": f"/api/media/waveform/{tid}" if track.get("waveform_path") else None,
        "hls_url": f"/api/media/hls/{tid}/master.m3u8" if (streamable and track.get("hls_dir")) else None,
        "stream_url": f"/api/media/stream/{tid}" if streamable else None,
        "has_lyrics": bool(lyr and lyr["status"] == "APPROVED" and (track["status"] == "READY" or staff)),
        "lyrics_status": lyr["status"] if (lyr and staff) else None,
        "published_at": track.get("published_at"),
        "upload_date": published,
        "created_at": track.get("created_at"),
        "updated_at": track.get("updated_at"),
        "location_link": location_link(place.get("latitude"), place.get("longitude")) if place else "",
        "tags": tags,
    }
    if detail:
        card["lyrics"] = public_lyrics
        card["viewer"] = viewer_state(conn, user, tid) if include_viewer else None
    if staff:
        card["upload_id"] = track.get("upload_id")
        card["failure_reason"] = track.get("failure_reason")
        card["format"] = track.get("format")
        card["file_size"] = track.get("file_size")
        card["master_available"] = has_master
        card["has_draft_lyrics"] = bool(lyr and lyr["status"] == "DRAFT")
        if detail:
            card["probe"] = pj(track.get("probe_json"), None)
            card["original_tags"] = pj(track.get("original_tags_json"), None)
            card["suggestions"] = pj(track.get("suggestions_json"), None)
            card["content_fingerprint"] = track.get("content_fingerprint")
            card["acoustic_fingerprint"] = track.get("acoustic_fingerprint")
            card["bitrate"] = track.get("bitrate")
            card["sample_rate"] = track.get("sample_rate")
            card["channels"] = track.get("channels")
            card["audio_codec"] = track.get("audio_codec")
            card["artwork_source_url"] = track.get("artwork_source_url")
            card["artwork_sha256"] = track.get("artwork_sha256")
            card["staff_lyrics"] = get_lyrics_admin(conn, tid)
            card["processed_at"] = track.get("processed_at")
            card["versions"] = rows(conn, "SELECT version, change_kind, summary, created_at FROM track_versions WHERE track_id = ? ORDER BY version DESC, id DESC LIMIT 50", (tid,))
    return card


def serialize_tracks(conn, tracks: list[dict], *, user: dict | None = None, staff: bool = False, detail: bool = False) -> list[dict]:
    return [serialize_track(conn, t, user=user, staff=staff, detail=detail) for t in tracks]


def performer_public(conn, p: dict) -> dict:
    counts = one(
        conn,
        "SELECT COUNT(*) AS total FROM track_performers tp JOIN tracks t ON t.id = tp.track_id WHERE tp.performer_id = ? AND t.status = 'READY'",
        (p["id"],),
    )["total"]
    return {
        "id": p["id"],
        "name_ar": p["name_ar"],
        "name_en": p.get("name_en") or p["name_ar"],
        "role_label_ar": p.get("role_label_ar") or "",
        "role_label_en": p.get("role_label_en") or "",
        "bio_ar": p.get("bio_ar") or "",
        "bio_en": p.get("bio_en") or "",
        "photo_url": f"/api/performers/{p['id']}/photo" if p.get("photo_path") else None,
        "search_letter": p.get("search_letter") or "ا",
        "track_count": int(counts or 0),
    }


def place_public(place: dict, count: int | None = None) -> dict:
    return {
        "id": place["id"],
        "name_ar": place["name_ar"],
        "district_ar": place.get("district_ar"),
        "city_ar": place["city_ar"],
        "city_en": place.get("city_en") or place["city_ar"],
        "country_ar": place["country_ar"],
        "country_en": place.get("country_en") or place["country_ar"],
        "display_ar": place_display(place),
        "display_en": place_display_en(place),
        "latitude": place.get("latitude"),
        "longitude": place.get("longitude"),
        "precision": place.get("precision") or "approximate",
        "category_id": place.get("category_id"),
        "track_count": count,
    }
