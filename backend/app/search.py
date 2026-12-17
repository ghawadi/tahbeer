"""Rebuildable FTS5 search catalog and resilient query helpers.

The index covers READY and DRAFT tracks; public queries filter to READY only.
Search outages never take browsing down: callers fall back to SQL LIKE.
"""
from __future__ import annotations

import logging
import sqlite3
from typing import Iterable

from .db import connect, now_iso, one, pj, rows
from .utils import normalize_search_text

log = logging.getLogger("tahbeer.search")

INDEXED_STATUSES = ("READY", "DRAFT")


class SearchUnavailable(RuntimeError):
    pass


def _track_text(conn, track: dict) -> str:
    parts: list[str] = []
    g = one(conn, "SELECT name_ar, name_en, path_ar, path_en FROM genres WHERE id = ?", (track["genre_id"],))
    if g:
        parts += [g.get("name_ar") or "", g.get("name_en") or "", g.get("path_ar") or "", g.get("path_en") or ""]
    parts.append(track.get("title") or "")
    for p in rows(conn, "SELECT p.name_ar, p.name_en, p.role_label_ar, p.role_label_en FROM track_performers tp JOIN performers p ON p.id = tp.performer_id WHERE tp.track_id = ? ORDER BY tp.position", (track["id"],)):
        parts += [p.get("name_ar") or "", p.get("name_en") or "", p.get("role_label_ar") or "", p.get("role_label_en") or ""]
    parts += [track.get("place_display") or "", track.get("subtitle_ref") or "", track.get("riwaya_or_conductor") or "", track.get("hadith_book") or "", track.get("recording_date") or ""]
    place = one(conn, "SELECT * FROM places WHERE id = ?", (track["place_id"],)) if track.get("place_id") else None
    if place:
        parts += [place.get(k) or "" for k in ("name_ar", "district_ar", "city_ar", "city_en", "country_ar", "country_en", "category_id")]
    if track.get("location_category_id"):
        cat = one(conn, "SELECT name_ar, name_en FROM location_categories WHERE id = ?", (track["location_category_id"],))
        if cat:
            parts += [cat.get("name_ar") or "", cat.get("name_en") or ""]
    parts += list(pj(track.get("maqamat_json"), []))
    parts += list(pj(track.get("lyricists_json"), []))
    for r in rows(conn, "SELECT DISTINCT surah FROM track_quran_ayahs WHERE track_id = ?", (track["id"],)):
        s = one(conn, "SELECT name_ar, name_en, number FROM quran_surahs WHERE number = ?", (r["surah"],))
        if s:
            parts += [s["name_ar"], s["name_en"], str(s["number"])]
    for r in rows(conn, "SELECT DISTINCT book, chapter, number FROM track_hadith_entries WHERE track_id = ?", (track["id"],)):
        parts += [r["book"], r["chapter"], str(r["number"])]
    for t in rows(conn, "SELECT tag FROM track_tags WHERE track_id = ?", (track["id"],)):
        parts.append(t["tag"])
    riwaya = one(conn, "SELECT name_ar FROM riwayat WHERE id = ?", (track["riwaya_id"],)) if track.get("riwaya_id") else None
    if riwaya:
        parts.append(riwaya["name_ar"])
    return normalize_search_text(" ".join(str(x) for x in parts if x))


def index_track(conn, track_id: str) -> None:
    """Re-index a single track inside the caller's transaction. Best-effort:
    never raises to break a primary write."""
    try:
        conn.execute("DELETE FROM search_index WHERE track_id = ?", (track_id,))
        track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
        if not track or track["status"] not in INDEXED_STATUSES:
            return
        text = _track_text(conn, track)
        conn.execute("INSERT INTO search_index(track_id, status, all_text) VALUES (?,?,?)", (track_id, track["status"], text))
    except Exception as exc:
        log.warning("search index update failed for %s: %s", track_id, exc)


def remove_from_index(conn, track_id: str) -> None:
    try:
        conn.execute("DELETE FROM search_index WHERE track_id = ?", (track_id,))
    except Exception as exc:
        log.warning("search index removal failed for %s: %s", track_id, exc)


def rebuild_search_index() -> dict:
    conn = connect()
    try:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute("DELETE FROM search_index")
        tracks = rows(conn, "SELECT * FROM tracks WHERE status IN ('READY','DRAFT')")
        for t in tracks:
            conn.execute("INSERT INTO search_index(track_id, status, all_text) VALUES (?,?,?)", (t["id"], t["status"], _track_text(conn, t)))
        conn.execute(
            "INSERT INTO system_settings(key, value, updated_at) VALUES ('search_last_rebuilt_at', ?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            (__import__("json").dumps(now_iso()), now_iso()),
        )
        conn.execute("COMMIT")
        return {"indexed": len(tracks), "rebuilt_at": now_iso()}
    except Exception:
        try:
            conn.execute("ROLLBACK")
        except sqlite3.Error:
            pass
        raise
    finally:
        conn.close()


def ensure_search_health(auto_rebuild: bool = True) -> dict:
    """Self-heal after restarts / direct DB drift."""
    try:
        conn = connect()
        try:
            tracks = one(conn, "SELECT COUNT(*) AS c FROM tracks WHERE status IN ('READY','DRAFT')")["c"]
            indexed = one(conn, "SELECT COUNT(*) AS c FROM search_index")["c"]
            needs = tracks != indexed
            if not needs:
                # Verify FTS structural integrity.
                try:
                    conn.execute("INSERT INTO search_index(search_index) VALUES ('integrity-check')")
                except sqlite3.DatabaseError:
                    needs = True
        finally:
            conn.close()
        if needs and auto_rebuild:
            res = rebuild_search_index()
            res["repaired"] = True
            return res
        return {"indexed": indexed, "expected": tracks, "repaired": False}
    except Exception as exc:
        log.warning("search health check failed: %s", exc)
        return {"error": str(exc)[:200], "repaired": False}


def search_track_ids(conn, query: str, statuses: Iterable[str] = ("READY",)) -> set[str] | None:
    """Return matching track ids, or None for an empty query.

    Raises SearchUnavailable so callers can fall back to LIKE without failing.
    """
    tokens = [t for t in normalize_search_text(query or "").split() if t]
    if not tokens:
        return None
    sts = [s for s in statuses if s in INDEXED_STATUSES]
    if not sts:
        return set()
    match = " AND ".join('"' + t.replace('"', "") + '"*' for t in tokens[:12])
    placeholders = ",".join("?" for _ in sts)
    try:
        cur = conn.execute(f"SELECT track_id FROM search_index WHERE search_index MATCH ? AND status IN ({placeholders})", (match, *sts))
        return {r[0] for r in cur.fetchall()}
    except sqlite3.Error as exc:
        log.warning("FTS search failed, falling back to LIKE: %s", exc)
        raise SearchUnavailable(str(exc)) from exc
