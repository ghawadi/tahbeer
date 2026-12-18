"""Browse/search query builder with resilient FTS + LIKE fallback and facets.

Public queries always constrain to READY tracks. Facet counts are computed from
the published catalog under the active filters (each facet excludes its own
filter so alternative values remain visible)."""
from __future__ import annotations

import logging
import sqlite3
from typing import Any

from .db import connect, one, rows
from .search import SearchUnavailable, search_track_ids
from .track_service import genre_descendants, genre_root_id
from .utils import normalize_search_text, place_display, place_display_en

log = logging.getLogger("tahbeer.queries")

SORT_KEYS = {
    "upload_date": "COALESCE(t.published_at, t.created_at)",
    "title": "t.title COLLATE NOCASE",
    "recording_date": "(t.recording_year IS NULL), t.recording_year, t.recording_month, t.recording_day",
    "audio_type": "(SELECT g.path_ar FROM genres g WHERE g.id = t.genre_id)",
    "length": "t.duration_sec",
    "performer": "COALESCE((SELECT p.name_ar FROM track_performers tp JOIN performers p ON p.id = tp.performer_id WHERE tp.track_id = t.id ORDER BY tp.position LIMIT 1), '')",
    "place": "t.place_display",
    "play_count": "t.play_count",
    "private_rating": "COALESCE((SELECT r.rating FROM ratings r WHERE r.user_id = ? AND r.track_id = t.id), 0)",
}
DURATION_BUCKETS = [("short", 0, 300), ("medium", 301, 900), ("long", 901, 1800), ("extended", 1801, 10**9)]
FACET_KEYS = ["performers", "places", "cities", "countries", "location_categories", "audio_types", "genres", "tags", "surahs", "maqamat", "riwayat", "duration_buckets", "years"]
LIST_FILTER_KEYS = ["performers", "places", "cities", "countries", "location_categories", "audio_types", "genres", "tags", "surahs", "maqamat", "riwayat", "duration_buckets", "hadith_book", "hadith_chapter", "hadith_number", "min_rating", "year_from", "year_to"]


def _split_multi(query_params, key: str) -> list[str]:
    out: list[str] = []
    for raw in query_params.getlist(key):
        for part in str(raw).split(","):
            p = part.strip()
            if p and p not in out:
                out.append(p)
    return out


def parse_filters(query_params) -> dict:
    def ints(key: str, max_items: int = 60) -> list[int]:
        vals = []
        for raw in _split_multi(query_params, key):
            try:
                vals.append(int(raw))
            except ValueError:
                continue
            if len(vals) >= max_items:
                break
        return vals

    def first_int(key: str) -> int | None:
        raw = query_params.get(key)
        try:
            return int(raw) if raw not in (None, "") else None
        except (TypeError, ValueError):
            return None

    min_rating = first_int("min_rating")
    if min_rating is not None and not (1 <= min_rating <= 5):
        min_rating = None
    buckets = [b for b in _split_multi(query_params, "duration") if b in {x[0] for x in DURATION_BUCKETS}]
    filters = {
        "q": (query_params.get("q") or "").strip()[:200],
        "performers": _split_multi(query_params, "performer")[:30],
        "places": _split_multi(query_params, "place")[:40],
        "cities": _split_multi(query_params, "city")[:40],
        "countries": _split_multi(query_params, "country")[:40],
        "location_categories": _split_multi(query_params, "location_category")[:30],
        "audio_types": _split_multi(query_params, "audio_type")[:20],
        "genres": _split_multi(query_params, "genre")[:30],
        "tags": _split_multi(query_params, "tag")[:20],
        "surahs": ints("surah"),
        "maqamat": _split_multi(query_params, "maqam")[:10],
        "riwayat": _split_multi(query_params, "riwaya")[:10],
        "duration_buckets": buckets,
        "min_rating": min_rating,
        "year_from": first_int("year_from"),
        "year_to": first_int("year_to"),
        "hadith_book": (query_params.get("hadith_book") or "").strip()[:200] or None,
        "hadith_chapter": (query_params.get("hadith_chapter") or "").strip()[:200] or None,
        "hadith_number": first_int("hadith_number"),
        "sort": (query_params.get("sort") or "upload_date").strip(),
        "order": (query_params.get("order") or "").strip().lower(),
    }
    if filters["sort"] not in SORT_KEYS:
        filters["sort"] = "upload_date"
    if filters["order"] not in ("asc", "desc"):
        filters["order"] = "asc" if filters["sort"] in ("title", "performer", "place", "audio_type") else "desc"
    if filters["year_from"] is not None and filters["year_to"] is not None and filters["year_from"] > filters["year_to"]:
        filters["year_from"], filters["year_to"] = filters["year_to"], filters["year_from"]
    return filters


def _resolve_search_context(conn, filters: dict, status: str) -> dict:
    q = filters.get("q") or ""
    if not q or not normalize_search_text(q):
        return {"search_ids": None, "like_mode": False}
    try:
        ids = search_track_ids(conn, q, statuses=(status,))
        return {"search_ids": ids if ids is not None else None, "like_mode": False}
    except SearchUnavailable:
        return {"search_ids": None, "like_mode": True}


def _like_clause(q: str, params: list, status: str) -> str:
    terms = normalize_search_text(q).split()[:6]
    if not terms:
        return "1=1"
    term_clauses = []
    columns = [
        "t.title", "t.place_display", "t.subtitle_ref", "t.riwaya_or_conductor", "t.hadith_book", "t.maqamat_json", "t.lyricists_json", "t.recording_date",
    ]
    for term in terms:
        pat = f"%{term}%"
        ors = [f"{col} LIKE ?" for col in columns]
        params.extend([pat] * len(columns))
        ors.append("EXISTS (SELECT 1 FROM genres g WHERE g.id = t.genre_id AND (g.name_ar LIKE ? OR g.name_en LIKE ? OR g.path_ar LIKE ? OR g.path_en LIKE ?))")
        params.extend([pat] * 4)
        ors.append("EXISTS (SELECT 1 FROM track_performers tp JOIN performers p ON p.id = tp.performer_id WHERE tp.track_id = t.id AND (p.name_ar LIKE ? OR p.name_en LIKE ? OR p.role_label_ar LIKE ?))")
        params.extend([pat] * 3)
        ors.append("EXISTS (SELECT 1 FROM track_tags tt WHERE tt.track_id = t.id AND tt.tag LIKE ?)")
        params.append(pat)
        ors.append("EXISTS (SELECT 1 FROM track_quran_ayahs tqa JOIN quran_surahs qs ON qs.number = tqa.surah WHERE tqa.track_id = t.id AND (qs.name_ar LIKE ? OR qs.name_en LIKE ? OR tqa.surah LIKE ?))")
        params.extend([pat] * 3)
        ors.append("EXISTS (SELECT 1 FROM track_quran_ayahs tqa WHERE tqa.track_id = t.id AND tqa.ayah LIKE ?)")
        params.append(pat)
        ors.append("EXISTS (SELECT 1 FROM track_hadith_entries th WHERE th.track_id = t.id AND (th.book LIKE ? OR th.chapter LIKE ? OR CAST(th.number AS TEXT) LIKE ?))")
        params.extend([pat] * 3)
        ors.append("EXISTS (SELECT 1 FROM json_each(t.maqamat_json) je WHERE je.value LIKE ?)")
        params.append(pat)
        term_clauses.append("(" + " OR ".join(ors) + ")")
    return "(" + " AND ".join(term_clauses) + ")"


def _build_conditions(conn, filters: dict, status: str, user: dict | None, ctx: dict, exclude: set[str]) -> tuple[str, list]:
    conds: list[str] = ["t.status = ?"]
    params: list[Any] = [status]
    if ctx.get("like_mode"):
        conds.append(_like_clause(filters["q"], params, status))
    elif ctx.get("search_ids") is not None:
        ids = [i for i in ctx["search_ids"]]
        if not ids:
            conds.append("0=1")
        else:
            ph = ",".join("?" for _ in ids)
            conds.append(f"t.id IN ({ph})")
            params.extend(ids)

    if "performers" not in exclude and filters["performers"]:
        ph = ",".join("?" for _ in filters["performers"])
        conds.append(f"EXISTS (SELECT 1 FROM track_performers tp WHERE tp.track_id = t.id AND tp.performer_id IN ({ph}))")
        params.extend(filters["performers"])
    if "places" not in exclude and filters["places"]:
        ph = ",".join("?" for _ in filters["places"])
        conds.append(f"t.place_id IN ({ph})")
        params.extend(filters["places"])
    if "cities" not in exclude and filters["cities"]:
        ph = ",".join("?" for _ in filters["cities"])
        conds.append(f"EXISTS (SELECT 1 FROM places pl WHERE pl.id = t.place_id AND pl.city_ar IN ({ph}))")
        params.extend(filters["cities"])
    if "countries" not in exclude and filters["countries"]:
        ph = ",".join("?" for _ in filters["countries"])
        conds.append(f"EXISTS (SELECT 1 FROM places pl WHERE pl.id = t.place_id AND pl.country_ar IN ({ph}))")
        params.extend(filters["countries"])
    if "location_categories" not in exclude and filters["location_categories"]:
        ph = ",".join("?" for _ in filters["location_categories"])
        conds.append(f"t.location_category_id IN ({ph})")
        params.extend(filters["location_categories"])
    if "audio_types" not in exclude and filters["audio_types"]:
        allowed = set()
        for gid in filters["audio_types"]:
            allowed.update(genre_descendants(conn, gid))
        if allowed:
            ph = ",".join("?" for _ in allowed)
            conds.append(f"t.genre_id IN ({ph})")
            params.extend(sorted(allowed))
        else:
            conds.append("0=1")
    if "genres" not in exclude and filters["genres"]:
        allowed = set()
        for gid in filters["genres"]:
            allowed.update(genre_descendants(conn, gid))
        if allowed:
            ph = ",".join("?" for _ in allowed)
            conds.append(f"t.genre_id IN ({ph})")
            params.extend(sorted(allowed))
        else:
            conds.append("0=1")
    if "tags" not in exclude and filters["tags"]:
        ph = ",".join("?" for _ in filters["tags"])
        conds.append(f"EXISTS (SELECT 1 FROM track_tags tt WHERE tt.track_id = t.id AND tt.tag IN ({ph}))")
        params.extend(filters["tags"])
    if "surahs" not in exclude and filters["surahs"]:
        ph = ",".join("?" for _ in filters["surahs"])
        conds.append(f"EXISTS (SELECT 1 FROM track_quran_ayahs tqa WHERE tqa.track_id = t.id AND tqa.surah IN ({ph}))")
        params.extend(filters["surahs"])
    if "maqamat" not in exclude and filters["maqamat"]:
        ph = ",".join("?" for _ in filters["maqamat"])
        conds.append(f"EXISTS (SELECT 1 FROM json_each(t.maqamat_json) je WHERE je.value IN ({ph}))")
        params.extend(filters["maqamat"])
    if "riwayat" not in exclude and filters["riwayat"]:
        ph = ",".join("?" for _ in filters["riwayat"])
        conds.append(f"t.riwaya_id IN ({ph})")
        params.extend(filters["riwayat"])
    if "duration_buckets" not in exclude and filters["duration_buckets"]:
        ors = []
        for key in filters["duration_buckets"]:
            for bkey, lo, hi in DURATION_BUCKETS:
                if bkey == key:
                    ors.append("(t.duration_sec >= ? AND t.duration_sec <= ?)")
                    params.extend([lo, hi])
        if ors:
            conds.append("(" + " OR ".join(ors) + ")")
    if "min_rating" not in exclude and filters.get("min_rating") and user:
        conds.append("COALESCE((SELECT r.rating FROM ratings r WHERE r.user_id = ? AND r.track_id = t.id), 0) >= ?")
        params.extend([user["id"], int(filters["min_rating"])])
    if filters.get("year_from") is not None:
        conds.append("t.recording_year IS NOT NULL AND t.recording_year >= ?")
        params.append(int(filters["year_from"]))
    if filters.get("year_to") is not None:
        conds.append("t.recording_year IS NOT NULL AND t.recording_year <= ?")
        params.append(int(filters["year_to"]))

    hb = filters.get("hadith_book")
    hc = filters.get("hadith_chapter")
    hn = filters.get("hadith_number")
    if "hadith_book" not in exclude and "hadith" not in exclude and hb:
        conds.append("EXISTS (SELECT 1 FROM track_hadith_entries th WHERE th.track_id = t.id AND th.book = ?)")
        params.append(hb)
    if "hadith_chapter" not in exclude and "hadith" not in exclude and hc:
        conds.append("EXISTS (SELECT 1 FROM track_hadith_entries th WHERE th.track_id = t.id AND th.chapter = ?)")
        params.append(hc)
    if "hadith_number" not in exclude and "hadith" not in exclude and hn is not None:
        conds.append("EXISTS (SELECT 1 FROM track_hadith_entries th WHERE th.track_id = t.id AND th.number = ?)")
        params.append(int(hn))
    return " AND ".join(conds), params


def query_track_rows(
    conn,
    filters: dict,
    *,
    status: str = "READY",
    user: dict | None = None,
    page: int = 1,
    per_page: int = 24,
) -> dict:
    ctx = _resolve_search_context(conn, filters, status)
    where, params = _build_conditions(conn, filters, status, user, ctx, exclude=set())
    total = one(conn, f"SELECT COUNT(*) AS c FROM tracks t WHERE {where}", params)["c"]
    sort_expr = SORT_KEYS[filters["sort"]]
    order = "ASC" if filters["order"] == "asc" else "DESC"
    order_params: list[Any] = []
    if filters["sort"] == "private_rating":
        order_params.append(user["id"] if user else "__none__")
    page = max(1, page)
    per_page = max(1, per_page)
    sql = f"SELECT t.* FROM tracks t WHERE {where} ORDER BY {sort_expr} {order}, t.id ASC LIMIT ? OFFSET ?"
    items = rows(conn, sql, params + order_params + [per_page, (page - 1) * per_page])
    return {"rows": items, "total": int(total), "page": page, "per_page": per_page, "pages": max(1, (int(total) + per_page - 1) // per_page), "like_fallback": bool(ctx.get("like_mode"))}


def _count_rows(conn, where: str, params: list) -> list[dict]:
    return rows(conn, f"SELECT * FROM ({where})", params)


def compute_facets(conn, filters: dict, *, status: str = "READY", user: dict | None = None) -> dict:
    ctx = _resolve_search_context(conn, filters, status)
    facets: dict[str, Any] = {}

    def base(exclude: set[str]):
        return _build_conditions(conn, filters, status, user, ctx, exclude)

    # Performers
    where, params = base({"performers"})
    data = rows(conn, f"SELECT tp.performer_id AS id, COUNT(DISTINCT t.id) AS count FROM tracks t JOIN track_performers tp ON tp.track_id = t.id WHERE {where} GROUP BY tp.performer_id ORDER BY count DESC, id", params)
    people = {r["id"]: r for r in rows(conn, "SELECT id, name_ar, name_en, role_label_ar, role_label_en FROM performers")}
    facets["performers"] = [{**{k: people.get(d["id"], {}).get(k) for k in ("name_ar", "name_en", "role_label_ar", "role_label_en")}, "id": d["id"], "count": int(d["count"])} for d in data if d["id"] in people]

    # Places
    where, params = base({"places"})
    data = rows(conn, f"SELECT t.place_id AS id, COUNT(DISTINCT t.id) AS count FROM tracks t WHERE {where} AND t.place_id IS NOT NULL GROUP BY t.place_id ORDER BY count DESC", params)
    place_rows = {r["id"]: r for r in rows(conn, "SELECT * FROM places")}
    facets["places"] = [
        {"id": d["id"], "name_ar": place_rows[d["id"]]["name_ar"], "display_ar": place_display(place_rows[d["id"]]), "display_en": place_display_en(place_rows[d["id"]]), "city_ar": place_rows[d["id"]]["city_ar"], "city_en": place_rows[d["id"]].get("city_en") or place_rows[d["id"]]["city_ar"], "count": int(d["count"])}
        for d in data if d["id"] in place_rows
    ]

    # Cities
    where, params = base({"cities"})
    data = rows(conn, f"SELECT pl.city_ar AS value, MIN(pl.city_en) AS city_en, COUNT(DISTINCT t.id) AS count FROM tracks t JOIN places pl ON pl.id = t.place_id WHERE {where} AND TRIM(pl.city_ar) != '' GROUP BY pl.city_ar ORDER BY count DESC, pl.city_ar", params)
    facets["cities"] = [{"value": d["value"], "name_ar": d["value"], "name_en": d["city_en"] or d["value"], "count": int(d["count"])} for d in data]

    # Countries
    where, params = base({"countries"})
    data = rows(conn, f"SELECT pl.country_ar AS value, MIN(pl.country_en) AS country_en, COUNT(DISTINCT t.id) AS count FROM tracks t JOIN places pl ON pl.id = t.place_id WHERE {where} AND TRIM(pl.country_ar) != '' GROUP BY pl.country_ar ORDER BY count DESC, pl.country_ar", params)
    facets["countries"] = [{"value": d["value"], "name_ar": d["value"], "name_en": d["country_en"] or d["value"], "count": int(d["count"])} for d in data]

    # Location categories
    where, params = base({"location_categories"})
    data = rows(conn, f"SELECT t.location_category_id AS id, COUNT(DISTINCT t.id) AS count FROM tracks t WHERE {where} AND t.location_category_id IS NOT NULL GROUP BY t.location_category_id ORDER BY count DESC", params)
    cats = {r["id"]: r for r in rows(conn, "SELECT id, name_ar, name_en FROM location_categories")}
    facets["location_categories"] = [{"id": d["id"], "name_ar": cats[d["id"]]["name_ar"], "name_en": cats[d["id"]].get("name_en") or cats[d["id"]]["name_ar"], "count": int(d["count"])} for d in data if d["id"] in cats]

    # Genres and audio types
    where, params = base({"genres", "audio_types"})
    data = rows(conn, f"SELECT t.genre_id AS id, COUNT(DISTINCT t.id) AS count FROM tracks t WHERE {where} GROUP BY t.genre_id", params)
    genres = {r["id"]: r for r in rows(conn, "SELECT id, name_ar, name_en, parent_id, path_ar, path_en FROM genres")}
    genre_facet = []
    root_counts: dict[str, int] = {}
    for d in data:
        g = genres.get(d["id"])
        if not g:
            continue
        root = genre_root_id(conn, d["id"]) or d["id"]
        root_counts[root] = root_counts.get(root, 0) + int(d["count"])
        genre_facet.append({"id": g["id"], "name_ar": g["name_ar"], "name_en": g.get("name_en") or g["name_ar"], "parent_id": g["parent_id"], "path_ar": g.get("path_ar") or g["name_ar"], "path_en": g.get("path_en") or g.get("name_en") or g["name_ar"], "root_id": root, "count": int(d["count"])})
    genre_facet.sort(key=lambda x: (-x["count"], x["name_ar"]))
    facets["genres"] = genre_facet
    order_roots = [r[0] for r in [("recitations",), ("hadith",), ("adhan",), ("nasheeds",), ("hidaa",), ("duaa",)]]
    facets["audio_types"] = [
        {"id": rid, "name_ar": genres.get(rid, {}).get("name_ar", rid), "name_en": genres.get(rid, {}).get("name_en") or rid, "count": int(root_counts.get(rid, 0))}
        for rid in order_roots if rid in genres
    ]

    # Custom tags (platform-only discovery labels)
    where, params = base({"tags"})
    data = rows(conn, f"SELECT tt.tag AS value, COUNT(DISTINCT t.id) AS count FROM tracks t JOIN track_tags tt ON tt.track_id = t.id WHERE {where} GROUP BY tt.tag ORDER BY count DESC, tt.tag COLLATE NOCASE LIMIT 80", params)
    facets["tags"] = [{"value": d["value"], "count": int(d["count"])} for d in data]

    # Surahs
    where, params = base({"surahs"})
    data = rows(conn, f"SELECT tqa.surah AS number, COUNT(DISTINCT t.id) AS count FROM tracks t JOIN track_quran_ayahs tqa ON tqa.track_id = t.id WHERE {where} GROUP BY tqa.surah ORDER BY tqa.surah", params)
    surahs = {r["number"]: r for r in rows(conn, "SELECT number, name_ar, name_en FROM quran_surahs")}
    facets["surahs"] = [{"number": int(d["number"]), "name_ar": surahs.get(d["number"], {}).get("name_ar", str(d["number"])), "name_en": surahs.get(d["number"], {}).get("name_en") or str(d["number"]), "count": int(d["count"])} for d in data if d["number"] in surahs]

    # Maqamat
    where, params = base({"maqamat"})
    data = rows(conn, f"SELECT je.value AS value, COUNT(DISTINCT t.id) AS count FROM tracks t JOIN json_each(t.maqamat_json) je WHERE {where} GROUP BY je.value", params)
    maq_order = {r["name_ar"]: r["position"] for r in rows(conn, "SELECT name_ar, position FROM maqamat")}
    data = [d for d in data if d["value"] in maq_order]
    data.sort(key=lambda d: (maq_order.get(d["value"], 99)))
    facets["maqamat"] = [{"value": d["value"], "count": int(d["count"])} for d in data]

    # Riwayat
    where, params = base({"riwayat"})
    data = rows(conn, f"SELECT t.riwaya_id AS id, COUNT(DISTINCT t.id) AS count FROM tracks t WHERE {where} AND t.riwaya_id IS NOT NULL GROUP BY t.riwaya_id", params)
    riw = {r["id"]: r for r in rows(conn, "SELECT id, name_ar, position FROM riwayat")}
    counts_r = {d["id"]: int(d["count"]) for d in data}
    facets["riwayat"] = [{"id": rid, "name_ar": r["name_ar"], "count": counts_r.get(rid, 0)} for rid, r in sorted(riw.items(), key=lambda kv: kv[1]["position"])]

    # Duration buckets
    where, params = base({"duration_buckets"})
    data = rows(conn, f"SELECT t.duration_sec AS d FROM tracks t WHERE {where}", params)
    dc = {k: 0 for k, _lo, _hi in DURATION_BUCKETS}
    for d in data:
        sec = float(d["d"] or 0)
        for k, lo, hi in DURATION_BUCKETS:
            if lo <= sec <= hi:
                dc[k] += 1
                break
    facets["duration_buckets"] = [{"key": k, "count": dc[k]} for k, _lo, _hi in DURATION_BUCKETS]

    # Recording year range in the currently filtered catalog.
    where, params = base(set())
    yr = one(conn, f"SELECT MIN(t.recording_year) AS min_year, MAX(t.recording_year) AS max_year FROM tracks t WHERE {where} AND t.recording_year IS NOT NULL", params)
    facets["years"] = {"min": yr["min_year"] if yr else None, "max": yr["max_year"] if yr else None}

    # Hadith cascading facets: book -> chapter -> number, each under other filters.
    where_other, params_other = base({"hadith_book", "hadith_chapter", "hadith_number", "hadith"})
    books = rows(conn, f"SELECT th.book AS value, COUNT(DISTINCT t.id) AS count FROM tracks t JOIN track_hadith_entries th ON th.track_id = t.id WHERE {where_other} GROUP BY th.book ORDER BY count DESC, th.book", params_other)
    where_b, params_b = base({"hadith_chapter", "hadith_number", "hadith"})
    chapter_rows = rows(conn, f"SELECT th.book AS book, th.chapter AS value, MIN(th.chapter) AS chapter, COUNT(DISTINCT t.id) AS count FROM tracks t JOIN track_hadith_entries th ON th.track_id = t.id WHERE {where_b} GROUP BY th.book, th.chapter ORDER BY th.book, th.chapter", params_b)
    where_bc, params_bc = base({"hadith_number", "hadith"})
    number_rows = rows(conn, f"SELECT th.book AS book, th.chapter AS chapter, th.number AS value, COUNT(DISTINCT t.id) AS count FROM tracks t JOIN track_hadith_entries th ON th.track_id = t.id WHERE {where_bc} AND th.number > 0 GROUP BY th.book, th.chapter, th.number ORDER BY th.book, th.chapter, th.number", params_bc)
    facets["hadith"] = {
        "books": [{"value": b["value"], "count": int(b["count"])} for b in books],
        "chapters": [{"book": c["book"], "value": c["value"], "count": int(c["count"])} for c in chapter_rows],
        "numbers": [{"book": n["book"], "chapter": n["chapter"], "value": int(n["value"]), "count": int(n["count"])} for n in number_rows],
    }
    return facets


def browse(conn, filters: dict, *, user: dict | None = None, page: int = 1, per_page: int = 24) -> dict:
    result = query_track_rows(conn, filters, status="READY", user=user, page=page, per_page=per_page)
    result["facets"] = compute_facets(conn, filters, status="READY", user=user)
    result["filters"] = filters
    return result


def map_markers(conn, filters: dict, *, user: dict | None = None, max_rows: int = 2000) -> dict:
    ctx = _resolve_search_context(conn, filters, "READY")
    where, params = _build_conditions(conn, filters, "READY", user, ctx, exclude=set())
    tracks = rows(conn, f"SELECT t.id, t.place_id FROM tracks t WHERE {where} AND t.place_id IS NOT NULL", params)
    counts: dict[str, int] = {}
    for t in tracks:
        counts[t["place_id"]] = counts.get(t["place_id"], 0) + 1
    markers = []
    for pid, count in sorted(counts.items(), key=lambda kv: -kv[1]):
        pl = one(conn, "SELECT pl.*, lc.name_ar AS category_name_ar, lc.name_en AS category_name_en FROM places pl LEFT JOIN location_categories lc ON lc.id = pl.category_id WHERE pl.id = ?", (pid,))
        if not pl or pl.get("latitude") is None or pl.get("longitude") is None:
            continue
        previews = rows(conn, f"SELECT t.* FROM tracks t WHERE {where} AND t.place_id = ? ORDER BY t.trending_score DESC, t.play_count DESC LIMIT 6", params + [pid])
        markers.append({
            "place": {"id": pl["id"], "name_ar": pl["name_ar"], "district_ar": pl.get("district_ar"), "city_ar": pl["city_ar"], "city_en": pl.get("city_en") or pl["city_ar"], "country_ar": pl["country_ar"], "country_en": pl.get("country_en") or pl["country_ar"], "display_ar": place_display(pl), "display_en": place_display_en(pl), "latitude": pl["latitude"], "longitude": pl["longitude"], "precision": pl["precision"], "category": ({"id": pl["category_id"], "name_ar": pl["category_name_ar"], "name_en": pl.get("category_name_en") or pl["category_name_ar"]} if pl.get("category_id") else None)},
            "count": count,
            "track_ids": [p["id"] for p in previews],
            "preview": previews[:3],
        })
    facets = compute_facets(conn, filters, status="READY", user=user)
    return {"markers": markers, "total_tracks": len(tracks), "facets": facets, "filters": filters, "like_fallback": bool(ctx.get("like_mode"))}


def timeline_tracks(conn, filters: dict, *, user: dict | None = None, max_rows: int = 2000) -> dict:
    ctx = _resolve_search_context(conn, filters, "READY")
    where, params = _build_conditions(conn, filters, "READY", user, ctx, exclude=set())
    extra = "t.recording_year IS NOT NULL AND t.recording_precision != ''"
    total = one(conn, f"SELECT COUNT(*) AS c FROM tracks t WHERE {where} AND {extra}", params)["c"]
    order = "ASC" if filters["order"] == "asc" else "DESC"
    sort_expr = SORT_KEYS.get(filters["sort"], SORT_KEYS["recording_date"])
    if filters["sort"] == "recording_date":
        sort_expr = "(t.recording_year IS NULL), t.recording_year, COALESCE(t.recording_month, 0), COALESCE(t.recording_day, 0)"
    items = rows(conn, f"SELECT t.* FROM tracks t WHERE {where} AND {extra} ORDER BY {sort_expr} {order}, t.id LIMIT ?", params + [min(max_rows, 5000)])
    facets = compute_facets(conn, filters, status="READY", user=user)
    return {"rows": items, "total": int(total), "returned": len(items), "truncated": int(total) > len(items), "facets": facets, "filters": filters, "like_fallback": bool(ctx.get("like_mode"))}
