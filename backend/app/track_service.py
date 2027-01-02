"""Track domain services: metadata form resolution, database persistence,
master signing/re-signing, versioning, registry and download-copy invalidation."""
from __future__ import annotations

import json
import logging
import os
import re
import shutil
import uuid
from pathlib import Path
from typing import Any

from . import tagging
from .config import settings
from .db import audit, get_setting, j, now_iso, one, pj, rows
from .utils import (
    clean_str,
    format_hadith_subtitle,
    format_quran_subtitle,
    hadith_refs_to_entries,
    location_link,
    make_track_slug,
    new_id,
    normalize_hadith_refs,
    normalize_quran_refs,
    normalize_recording_date,
    parse_hadith_subtitle,
    parse_quran_subtitle,
    place_display,
    place_display_en,
    strip_diacritics,
)

log = logging.getLogger("tahbeer.tracks")

ROOT_RECITATIONS = "recitations"
ROOT_HADITH = "hadith"
ROOT_ADHAN = "adhan"
ROOT_NASHEEDS = "nasheeds"
ROOT_HIDAA = "hidaa"
ROOT_DUAA = "duaa"
LYRICIST_ROOTS = {ROOT_NASHEEDS, ROOT_HIDAA}
APPROVED_MAQAMAT = ["صبا", "نهاوند", "عجم", "بيات", "سيكا", "حجاز", "رست", "كرد"]


class TrackValidationError(ValueError):
    def __init__(self, message: str, code: str = "invalid_track"):
        super().__init__(message)
        self.code = code


# ---------------------------------------------------------------------------
# Taxonomy helpers
# ---------------------------------------------------------------------------
def genre_root_id(conn, genre_id: str | None) -> str | None:
    if not genre_id:
        return None
    seen = set()
    cur = genre_id
    while cur and cur not in seen:
        seen.add(cur)
        row = one(conn, "SELECT id, parent_id FROM genres WHERE id = ?", (cur,))
        if not row:
            return None
        if not row["parent_id"]:
            return row["id"]
        cur = row["parent_id"]
    return cur


def genre_descendants(conn, genre_id: str) -> list[str]:
    out: list[str] = []
    stack = [genre_id]
    while stack:
        gid = stack.pop()
        if gid in out:
            continue
        out.append(gid)
        children = rows(conn, "SELECT id FROM genres WHERE parent_id = ?", (gid,))
        stack.extend(c["id"] for c in children)
    return out


def refresh_genre_paths(conn) -> list[dict]:
    """Recompute denormalised path_ar/path_en for every genre."""
    genres = {g["id"]: g for g in rows(conn, "SELECT * FROM genres")}

    def build(gid: str, stack: set[str] | None = None) -> tuple[str, str]:
        stack = stack or set()
        if gid in stack:
            return "", ""
        g = genres.get(gid)
        if not g:
            return "", ""
        if g["parent_id"] and g["parent_id"] in genres:
            par_ar, par_en = build(g["parent_id"], stack | {gid})
            ar = f"{par_ar} / {g['name_ar']}" if par_ar else g["name_ar"]
            en_part = g.get("name_en") or g["name_ar"]
            en = f"{par_en} / {en_part}" if par_en else en_part
            return ar, en
        return g["name_ar"], (g.get("name_en") or g["name_ar"])

    changed: list[dict] = []
    for gid, g in genres.items():
        par_ar, par_en = build(gid)
        if par_ar != g.get("path_ar") or par_en != g.get("path_en"):
            conn.execute("UPDATE genres SET path_ar = ?, path_en = ? WHERE id = ?", (par_ar, par_en, gid))
            changed.append({"id": gid, "before": {"path_ar": g.get("path_ar"), "path_en": g.get("path_en")}, "after": {"path_ar": par_ar, "path_en": par_en}})
    return changed


def _existing_genre_name(conn, genre_id: str) -> str:
    g = one(conn, "SELECT name_ar FROM genres WHERE id = ?", (genre_id,))
    return g["name_ar"] if g else ""


# ---------------------------------------------------------------------------
# Free-text performer & place resolution (find existing or create new)
# ---------------------------------------------------------------------------
ROLE_BY_ROOT = {
    ROOT_RECITATIONS: ("قارئ", "Reciter"),
    ROOT_HADITH: ("محدث", "Hadith reciter"),
    ROOT_ADHAN: ("مؤذن", "Muezzin"),
    ROOT_NASHEEDS: ("منشد", "Nasheed artist"),
    ROOT_HIDAA: ("حادٍ", "Hidaa chanter"),
    ROOT_DUAA: ("داعٍ", "Supplicant"),
}


def _performer_search_letter(name: str) -> str:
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


def find_or_create_performer(conn, raw_name: str, root: str | None = None) -> str:
    """Match an existing performer by Arabic/English name, or create a new
    performer row from a free-text name. Returns the performer id."""
    name = re.sub(r"\s+", " ", clean_str(raw_name, 160)).strip()
    if not name:
        raise TrackValidationError("اسم المؤدي فارغ / Performer name cannot be empty", "invalid_performer_name")
    key = name.casefold()
    for p in rows(conn, "SELECT id, name_ar, name_en FROM performers"):
        if (p["name_ar"] or "").strip().casefold() == key or ((p.get("name_en") or "").strip().casefold() == key):
            return p["id"]
    role_ar, role_en = ROLE_BY_ROOT.get(root or "", ("مؤدٍ", "Performer"))
    pid = "p-" + new_id(6)
    now = now_iso()
    conn.execute(
        "INSERT INTO performers(id, name_ar, name_en, role_label_ar, role_label_en, bio_ar, bio_en, search_letter, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
        (pid, name, None, role_ar, role_en, "", "", _performer_search_letter(name), now, now),
    )
    audit("performer.auto_create", None, "performer", pid, f"Created performer «{name}» from free-text input", after={"name_ar": name}, conn=conn)
    return pid


def find_or_create_place(conn, raw_name: str, category_id: str | None = None) -> str | None:
    """Match an existing recording place by any of its display names, or create
    a new place row (without coordinates) from free-text input. When a location
    category is supplied from the file tags it is attached to the place if the
    place has no category yet (or on creation)."""
    name = re.sub(r"\s+", " ", clean_str(raw_name, 200)).strip()
    if not name:
        return None
    key = name.casefold()
    for pl in rows(conn, "SELECT * FROM places"):
        candidates = {pl.get("name_ar"), pl.get("name_en"), place_display(pl), place_display_en(pl)}
        if any((c or "").strip().casefold() == key for c in candidates if c):
            if category_id and not pl.get("category_id"):
                conn.execute("UPDATE places SET category_id = ?, updated_at = ? WHERE id = ?", (category_id, now_iso(), pl["id"]))
            return pl["id"]
    pid = "pl-" + new_id(6)
    now = now_iso()
    conn.execute(
        "INSERT INTO places(id, name_ar, district_ar, city_ar, city_en, country_ar, country_en, latitude, longitude, precision, category_id, created_at, updated_at) "
        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (pid, name, None, "", None, "", None, None, None, "approximate", category_id, now, now),
    )
    audit("place.auto_create", None, "place", pid, f"Created recording place «{name}» from free-text input", after={"name_ar": name, "category_id": category_id}, conn=conn)
    return pid


def resolve_location_category_id(conn, raw: Any, *, allow_create: bool = True) -> str | None:
    """Resolve a location category by id, Arabic or English name. Free-text
    values from embedded tags may create a missing category automatically."""
    if raw is None:
        return None
    if isinstance(raw, dict):
        raw = raw.get("id") or raw.get("name_ar") or raw.get("name_en") or ""
    text = re.sub(r"\s+", " ", clean_str(raw, 120)).strip()
    if not text:
        return None
    key = text.casefold()
    for c in rows(conn, "SELECT id, name_ar, name_en FROM location_categories"):
        if (c["id"] or "").casefold() == key or (c.get("name_ar") or "").strip().casefold() == key or (c.get("name_en") or "").strip().casefold() == key:
            return c["id"]
    if not allow_create:
        raise TrackValidationError("فئة المكان غير موجودة / Location category does not exist", "invalid_location_category")
    cid = "lc-" + new_id(6)
    now = now_iso()
    conn.execute(
        "INSERT INTO location_categories(id, name_ar, name_en, created_at, updated_at) VALUES (?,?,?,?,?)",
        (cid, text, None, now, now),
    )
    audit("location_category.auto_create", None, "location_category", cid, f"Created location category «{text}» from tag/input", after={"name_ar": text}, conn=conn)
    return cid


# ---------------------------------------------------------------------------
# Metadata form resolution
# ---------------------------------------------------------------------------
def _as_list(value: Any) -> list:
    if value is None:
        return []
    if isinstance(value, list):
        return value
    if isinstance(value, (tuple, set)):
        return list(value)
    return [value]


def _clean_list(values: Any, *, max_items: int, max_len: int, dedupe: bool = True) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for v in _as_list(values):
        s = clean_str(v, max_len)
        if not s:
            continue
        key = s.casefold() if dedupe else None
        if dedupe and key in seen:
            continue
        if dedupe and key is not None:
            seen.add(key)
        out.append(s)
        if len(out) >= max_items:
            break
    return out


def _parse_date_input(payload: dict, current: dict | None) -> tuple[int | None, int | None, int | None, str, str]:
    if "recording_date" in payload and payload.get("recording_date") not in (None, ""):
        raw = str(payload.get("recording_date")).strip()
        m = re.match(r"^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$", raw)
        if not m:
            raise TrackValidationError("صيغة تاريخ التسجيل غير صحيحة / Invalid recording date format")
        y, mo, d = int(m.group(1)), (int(m.group(2)) if m.group(2) else None), (int(m.group(3)) if m.group(3) else None)
        prec = "day" if d else ("month" if mo else "year")
        return normalize_recording_date(y, mo, d, prec)
    if "recording_date" in payload and payload.get("recording_date") in (None, ""):
        if payload.get("recording_year") in (None, "") and "recording_year" not in payload:
            return None, None, None, "", ""
    if any(k in payload for k in ("recording_year", "recording_month", "recording_day", "recording_precision")):
        y = payload.get("recording_year")
        mo = payload.get("recording_month")
        d = payload.get("recording_day")
        prec = payload.get("recording_precision") or None
        if y in (None, "", 0):
            if mo not in (None, "", 0) or d not in (None, "", 0):
                raise TrackValidationError("الشهر أو اليوم يتطلب سنة التسجيل / Month or day requires a recording year")
            return None, None, None, "", ""
        return normalize_recording_date(y, mo, d, prec)
    if current is not None:
        return current.get("recording_year"), current.get("recording_month"), current.get("recording_day"), current.get("recording_precision") or "", current.get("recording_date") or ""
    return None, None, None, "", ""


def resolve_track_payload(conn, payload: dict, current: dict | None = None) -> dict:
    """Validate and normalise staff-provided metadata.

    ``current`` is the existing track row when editing (partial updates keep
    existing values for omitted keys). Raises TrackValidationError for any
    taxonomy, conditional-field or date violation.
    """
    payload = payload or {}
    has = lambda k: k in payload  # noqa: E731

    def pick(key: str, default: Any = None) -> Any:
        if key in payload:
            return payload.get(key)
        if current is not None and key in current:
            return current.get(key)
        return default

    title = clean_str(pick("title", ""), 400)
    if not title:
        raise TrackValidationError("العنوان مطلوب / Title is required")
    if len(title) > 300:
        raise TrackValidationError("العنوان يجب ألا يتجاوز 300 حرف / Title must be at most 300 characters")

    genre_id = clean_str(pick("genre_id", ""), 80)
    genre = one(conn, "SELECT * FROM genres WHERE id = ?", (genre_id,))
    if not genre:
        raise TrackValidationError("التصنيف الصوتي غير موجود / Audio type or genre does not exist", "invalid_genre")
    root = genre_root_id(conn, genre_id)

    performer_ids: list[str] = []
    if has("performer_names"):
        raw_names = payload.get("performer_names")
        if isinstance(raw_names, str):
            raw_names = re.split(r"[,،\n]", raw_names)
        for nm in _as_list(raw_names):
            s = clean_str(nm, 160)
            if not s:
                continue
            pid = find_or_create_performer(conn, s, root)
            if pid not in performer_ids:
                performer_ids.append(pid)
    else:
        raw_perf = payload.get("performer_ids") if has("performer_ids") else None
        if not has("performer_ids") and current is not None:
            performer_ids = [r["performer_id"] for r in rows(conn, "SELECT performer_id FROM track_performers WHERE track_id = ? ORDER BY position, performer_id", (current["id"],))]
        else:
            for pid in _as_list(raw_perf):
                s = clean_str(pid, 80)
                if s and s not in performer_ids:
                    performer_ids.append(s)
    if len(performer_ids) > 20:
        raise TrackValidationError("الحد الأقصى 20 مؤدياً / Up to 20 performers are allowed")
    for pid in performer_ids:
        if not one(conn, "SELECT id FROM performers WHERE id = ?", (pid,)):
            raise TrackValidationError("أحد المؤدين غير موجود / One of the performers does not exist", "invalid_performer")

    explicit_category = has("location_category_id") or has("location_category")
    location_category_id: str | None = None
    if explicit_category:
        raw_cat_id = payload.get("location_category_id") if has("location_category_id") else None
        raw_cat_name = payload.get("location_category") if has("location_category") else None
        if raw_cat_id not in (None, ""):
            location_category_id = resolve_location_category_id(conn, raw_cat_id, allow_create=False)
        elif raw_cat_name not in (None, ""):
            location_category_id = resolve_location_category_id(conn, raw_cat_name, allow_create=True)
        else:
            location_category_id = None

    if has("place_name"):
        raw_place_name = clean_str(payload.get("place_name") or "", 200)
        place_id = find_or_create_place(conn, raw_place_name, location_category_id if explicit_category else None) if raw_place_name else None
        place = one(conn, "SELECT * FROM places WHERE id = ?", (place_id,)) if place_id else None
        if place_id and not place:
            raise TrackValidationError("مكان التسجيل غير موجود / Recording place does not exist", "invalid_place")
    else:
        raw_place = payload.get("place_id") if has("place_id") else (current.get("place_id") if current is not None else None)
        place_id = clean_str(raw_place, 80) or None
        place = None
        if place_id:
            place = one(conn, "SELECT * FROM places WHERE id = ?", (place_id,))
            if not place:
                raise TrackValidationError("مكان التسجيل غير موجود / Recording place does not exist", "invalid_place")
    if not explicit_category:
        place_changed = has("place_id") or has("place_name")
        if current is not None:
            # Preserve an explicit track-level category unless the place was
            # changed to a place that defines one.
            if place_changed and place and place.get("category_id"):
                location_category_id = place.get("category_id")
            else:
                location_category_id = current.get("location_category_id")
        else:
            location_category_id = place.get("category_id") if place else None
    place_name = place_display(place)

    maq_raw = payload.get("maqamat") if has("maqamat") else pj(current.get("maqamat_json"), []) if current is not None else []
    maqamat: list[str] = []
    for m in _as_list(maq_raw):
        name = clean_str(m, 40)
        if not name:
            continue
        if name not in APPROVED_MAQAMAT:
            raise TrackValidationError(f"مقام غير معتمد: {name} / Unapproved maqam: {name}", "invalid_maqam")
        if name not in maqamat:
            maqamat.append(name)

    rec = _parse_date_input(payload, current) if current is not None else _parse_date_input(payload, None)
    year, month, day, precision, rdate = rec

    # Root-specific metadata fields.
    quran_refs: list[dict] = []
    hadith_refs: list[dict] = []
    hadith_book: str | None = None
    riwaya_id: str | None = None
    riwaya_or_conductor = ""
    subtitle_ref = ""
    lyricists: list[str] = []

    if root == ROOT_RECITATIONS:
        # Both quran_refs and riwaya are optional for recitations. Missing/empty
        # surah sets stay empty, and an unspecified riwaya defaults to Hafs.
        if has("quran_refs"):
            quran_refs = normalize_quran_refs(payload.get("quran_refs"))
        elif current is not None:
            quran_refs = normalize_quran_refs(pj(current.get("quran_refs_json"), []))
        surahs = {int(s["number"]): s for s in rows(conn, "SELECT * FROM quran_surahs")}
        for ref in quran_refs:
            s = surahs.get(ref["surah"])
            if not s:
                raise TrackValidationError("سورة غير صالحة / Invalid surah", "invalid_quran_ref")
            if any(a < 1 or a > int(s["ayah_count"]) for a in ref["ayahs"]):
                raise TrackValidationError(f"رقم آية خارج نطاق سورة {s['name_ar']} / Ayah out of range for surah {s['name_ar']}", "invalid_quran_ref")
        quran_refs = normalize_quran_refs(quran_refs)
        requested_riwaya = clean_str(
            payload.get("riwaya_id") if has("riwaya_id") else (current.get("riwaya_id") if current is not None else ""),
            60,
        )
        riwaya_id = requested_riwaya or "hafs"
        riwaya = one(conn, "SELECT * FROM riwayat WHERE id = ?", (riwaya_id,))
        if not riwaya:
            if requested_riwaya and requested_riwaya.lower() != "hafs":
                raise TrackValidationError("الرواية غير موجودة / Unknown riwaya", "invalid_riwaya")
            riwaya = one(conn, "SELECT * FROM riwayat WHERE id = 'hafs'")
            if not riwaya:
                raise TrackValidationError("الرواية الافتراضية غير متاحة / Default riwaya is unavailable", "riwaya_required")
            riwaya_id = riwaya["id"]
        riwaya_or_conductor = riwaya["name_ar"]
        subtitle_ref = format_quran_subtitle(quran_refs, surahs) if quran_refs else ""
    elif root == ROOT_HADITH:
        # Hadith book and chapter/number sets are both optional in every form;
        # omitted values are stored empty and lyrics generation falls back to
        # raw transcription when no reference is available.
        hadith_book = clean_str(payload.get("hadith_book") if has("hadith_book") else (current.get("hadith_book") if current is not None else ""), 200) or None
        if has("hadith_refs"):
            hadith_refs = normalize_hadith_refs(payload.get("hadith_refs"))
        elif current is not None:
            hadith_refs = normalize_hadith_refs(payload.get("hadith_refs")) if payload.get("hadith_refs") is not None else parse_hadith_subtitle(current.get("subtitle_ref") or "")
        riwaya_or_conductor = hadith_book or ""
        subtitle_ref = format_hadith_subtitle(hadith_refs)
    else:
        if root in LYRICIST_ROOTS:
            raw_lyr = payload.get("lyricists") if has("lyricists") else (pj(current.get("lyricists_json"), []) if current is not None else [])
            lyricists = _clean_list(raw_lyr, max_items=10, max_len=120)
        # subtitle/reference and conductor are empty for non-Quran/Hadith categories.

    custom_tags: list[str] | None = None
    if has("custom_tags") or current is None:
        raw_tags = payload.get("custom_tags") if has("custom_tags") else []
        tags: list[str] = []
        seen: set[str] = set()
        for t in _as_list(raw_tags):
            tag = re.sub(r"\s+", " ", clean_str(t, 60)).strip()
            if not tag:
                continue
            if len(tag) > 40:
                raise TrackValidationError("الوسم يجب ألا يتجاوز 40 حرفاً / Tag must be at most 40 characters")
            key = tag.casefold()
            if key in seen:
                continue
            seen.add(key)
            tags.append(tag)
            if len(tags) >= 20:
                break
        custom_tags = tags

    hadith_entries = hadith_refs_to_entries(hadith_refs, hadith_book) if root == ROOT_HADITH and hadith_book else []

    return {
        "title": title,
        "genre_id": genre_id,
        "root_genre_id": root,
        "performer_ids": performer_ids,
        "place_id": place_id,
        "place_display": place_name,
        "location_category_id": location_category_id,
        "maqamat": maqamat,
        "lyricists": lyricists,
        "subtitle_ref": subtitle_ref,
        "riwaya_or_conductor": riwaya_or_conductor,
        "riwaya_id": riwaya_id,
        "hadith_book": hadith_book,
        "quran_refs": quran_refs,
        "hadith_refs": hadith_refs,
        "hadith_entries": hadith_entries,
        "recording_year": year,
        "recording_month": month,
        "recording_day": day,
        "recording_precision": precision,
        "recording_date": rdate,
        "custom_tags": custom_tags,
    }


def persist_resolved_fields(conn, track_id: str, resolved: dict) -> None:
    """Persist derived metadata tables for an existing track row. Does not sign."""
    now = now_iso()
    conn.execute(
        """UPDATE tracks SET title = ?, genre_id = ?, place_id = ?, place_display = ?, location_category_id = ?,
               maqamat_json = ?, lyricists_json = ?, subtitle_ref = ?, riwaya_or_conductor = ?, riwaya_id = ?,
               hadith_book = ?, recording_year = ?, recording_month = ?, recording_day = ?, recording_precision = ?,
               recording_date = ?, quran_refs_json = ?, updated_at = ? WHERE id = ?""",
        (
            resolved["title"], resolved["genre_id"], resolved["place_id"], resolved["place_display"], resolved["location_category_id"],
            j(resolved["maqamat"]), j(resolved["lyricists"]), resolved["subtitle_ref"], resolved["riwaya_or_conductor"], resolved["riwaya_id"],
            resolved["hadith_book"], resolved["recording_year"], resolved["recording_month"], resolved["recording_day"], resolved["recording_precision"],
            resolved["recording_date"], j(resolved["quran_refs"]), now, track_id,
        ),
    )
    conn.execute("DELETE FROM track_performers WHERE track_id = ?", (track_id,))
    for i, pid in enumerate(resolved["performer_ids"]):
        conn.execute("INSERT INTO track_performers(track_id, performer_id, position) VALUES (?,?,?)", (track_id, pid, i))
    conn.execute("DELETE FROM track_quran_ayahs WHERE track_id = ?", (track_id,))
    seen_ayahs: set[tuple[int, int]] = set()
    for ref in resolved["quran_refs"]:
        for ayah in ref["ayahs"]:
            key = (int(ref["surah"]), int(ayah))
            if key in seen_ayahs:
                continue
            seen_ayahs.add(key)
            conn.execute("INSERT INTO track_quran_ayahs(track_id, surah, ayah) VALUES (?,?,?)", (track_id, key[0], key[1]))
    conn.execute("DELETE FROM track_hadith_entries WHERE track_id = ?", (track_id,))
    seen_h: set[tuple[str, str, int]] = set()
    for e in resolved["hadith_entries"]:
        key = (e["book"], e["chapter"], int(e["number"]))
        if key in seen_h:
            continue
        seen_h.add(key)
        conn.execute("INSERT INTO track_hadith_entries(track_id, book, chapter, number) VALUES (?,?,?,?)", (track_id, e["book"], e["chapter"], e["number"]))
    if resolved.get("custom_tags") is not None:
        conn.execute("DELETE FROM track_tags WHERE track_id = ?", (track_id,))
        for tag in resolved["custom_tags"]:
            conn.execute("INSERT OR IGNORE INTO track_tags(track_id, tag, created_at) VALUES (?,?,?)", (track_id, tag, now))


def create_track_row(
    conn,
    resolved: dict,
    *,
    track_id: str | None = None,
    status: str = "PROCESSING",
    version: int = 1,
    artwork_path: str | None = None,
    artwork_mime: str | None = None,
    artwork_sha256: str | None = None,
    created_by: str | None = None,
    upload_id: str | None = None,
    original_tags: dict | None = None,
    probe: dict | None = None,
    suggestions: dict | None = None,
    auto_lyrics: int = 1,
) -> str:
    track_id = track_id or new_id(8)
    now = now_iso()
    slug = make_track_slug(resolved["title"], track_id)
    conn.execute(
        """INSERT INTO tracks(id, slug, title, genre_id, place_id, place_display, location_category_id, maqamat_json, lyricists_json,
               subtitle_ref, riwaya_or_conductor, riwaya_id, hadith_book, recording_year, recording_month, recording_day, recording_precision,
               recording_date, quran_refs_json, version, status, artwork_path, artwork_mime, artwork_sha256, created_by, upload_id,
               original_tags_json, probe_json, suggestions_json, auto_lyrics, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        (
            track_id, slug, resolved["title"], resolved["genre_id"], resolved["place_id"], resolved["place_display"], resolved["location_category_id"],
            j(resolved["maqamat"]), j(resolved["lyricists"]), resolved["subtitle_ref"], resolved["riwaya_or_conductor"], resolved["riwaya_id"],
            resolved["hadith_book"], resolved["recording_year"], resolved["recording_month"], resolved["recording_day"], resolved["recording_precision"],
            resolved["recording_date"], j(resolved["quran_refs"]), version, status, artwork_path, artwork_mime, artwork_sha256, created_by, upload_id,
            j(original_tags) if original_tags else None, j(probe) if probe else None, j(suggestions) if suggestions else None, int(auto_lyrics), now, now,
        ),
    )
    persist_resolved_fields(conn, track_id, resolved)
    return track_id


# ---------------------------------------------------------------------------
# Signed fields from the system of record
# ---------------------------------------------------------------------------
def _read_artwork_bytes(track: dict) -> tuple[bytes | None, str]:
    path = track.get("artwork_path")
    if not path:
        return None, ""
    full = Path(path)
    if not full.is_absolute():
        full = settings.data_dir / path
    try:
        data = full.read_bytes()
        return data, track.get("artwork_mime") or "image/jpeg"
    except OSError:
        return None, ""


def build_signed_fields(
    conn,
    track_id: str,
    *,
    include_lyrics: bool = True,
    version_override: int | None = None,
    publisher: str = "",
    private_rating: int | None = None,
    private_comment: str = "",
    track_row: dict | None = None,
) -> dict:
    track = track_row or one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
    if not track:
        raise TrackValidationError("المقطع غير موجود / Track not found", "track_not_found")
    genre = one(conn, "SELECT g.name_ar, g.id, g.parent_id FROM genres g WHERE g.id = ?", (track["genre_id"],))
    performers = [r["name_ar"] for r in rows(
        conn,
        "SELECT p.name_ar FROM track_performers tp JOIN performers p ON p.id = tp.performer_id WHERE tp.track_id = ? ORDER BY tp.position, p.name_ar",
        (track_id,),
    )]
    place = one(conn, "SELECT * FROM places WHERE id = ?", (track["place_id"],)) if track.get("place_id") else None
    category = one(conn, "SELECT name_ar FROM location_categories WHERE id = ?", (track["location_category_id"],)) if track.get("location_category_id") else None
    artwork_bytes, artwork_mime = _read_artwork_bytes(track)
    artwork_sha = tagging.hashlib.sha256(artwork_bytes).hexdigest() if artwork_bytes else ""
    lyrics_entries: list[dict] = []
    if include_lyrics:
        lyr = one(conn, "SELECT status FROM lyrics WHERE track_id = ?", (track_id,))
        if lyr and lyr["status"] == "APPROVED":
            segs = rows(conn, "SELECT start_ms, text FROM lyric_segments WHERE track_id = ? ORDER BY idx, start_ms", (track_id,))
            lyrics_entries = [{"start_ms": int(s["start_ms"]), "text": s["text"]} for s in segs]
    link = location_link(place.get("latitude"), place.get("longitude")) if place else ""
    fields = {
        "title": track["title"],
        "performers": performers,
        "place": place_display(place) if place else (track.get("place_display") or ""),
        "location_category": category["name_ar"] if category else "",
        "maqamat": pj(track.get("maqamat_json"), []),
        "lyricists": pj(track.get("lyricists_json"), []),
        "subtitle": track.get("subtitle_ref") or "",
        "riwaya_conductor": track.get("riwaya_or_conductor") or "",
        "genre": genre["name_ar"] if genre else "",
        "recording_date": track.get("recording_date") or "",
        "synced_lyrics": lyrics_entries,
        "track_number": int(version_override if version_override is not None else track["version"]),
        "disc_number": 1,
        "compilation": True,
        "artwork_sha256": artwork_sha,
        "artwork_bytes": artwork_bytes,
        "artwork_mime": (artwork_mime or ("image/png" if artwork_bytes and artwork_bytes[:8] == b"\x89PNG\r\n\x1a\n" else "image/jpeg")) if artwork_bytes else "",
        "publisher": publisher or "",
        "private_rating": int(private_rating) if private_rating else None,
        "private_comment": private_comment or "",
        "location_link": link,
        "track_id": track_id,
        "content_fingerprint": track.get("content_fingerprint") or "",
        "copyright": tagging.COPYRIGHT_VALUE,
    }
    return fields


def signed_payload_of(conn, track_id: str, include_lyrics: bool = True, version_override: int | None = None) -> bytes:
    return tagging.signed_payload(build_signed_fields(conn, track_id, include_lyrics=include_lyrics, version_override=version_override))


# ---------------------------------------------------------------------------
# Registry & invalidation
# ---------------------------------------------------------------------------
def register_master_envelope(conn, track: dict, envelope: dict, acoustic_fp: str | None = None) -> bool:
    """Append-only provenance registry. Idempotent for identical signatures."""
    existing = one(
        conn,
        "SELECT id FROM provenance_registry WHERE track_id = ? AND track_version = ? AND signed_digest = ? AND signature = ? AND kind = 'master'",
        (track["id"], int(envelope["track_version"]), envelope["payload_digest"], envelope["signature"]),
    )
    if existing:
        return False
    conn.execute(
        """INSERT INTO provenance_registry(track_id, track_version, content_fingerprint, acoustic_fingerprint, signed_digest, signature, key_id, envelope_json, kind, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?)""",
        (
            track["id"], int(envelope["track_version"]), envelope["content_fingerprint"], acoustic_fp or track.get("acoustic_fingerprint"),
            envelope["payload_digest"], envelope["signature"], envelope["key_id"], tagging._envelope_json(envelope), "master", now_iso(),
        ),
    )
    return True


def _copy_file_path(copy_row: dict) -> Path | None:
    if not copy_row.get("path"):
        return None
    p = Path(copy_row["path"])
    return p if p.is_absolute() else settings.data_dir / p


def invalidate_download_copies(conn, track_id: str, user_id: str | None = None) -> int:
    if user_id:
        copies = rows(conn, "SELECT * FROM download_copies WHERE track_id = ? AND user_id = ?", (track_id, user_id))
    else:
        copies = rows(conn, "SELECT * FROM download_copies WHERE track_id = ?", (track_id,))
    for c in copies:
        p = _copy_file_path(c)
        if p:
            try:
                p.unlink(missing_ok=True)
            except OSError as exc:
                log.warning("could not remove download copy %s: %s", p, exc)
    if copies:
        if user_id:
            conn.execute("DELETE FROM download_copies WHERE track_id = ? AND user_id = ?", (track_id, user_id))
        else:
            conn.execute("DELETE FROM download_copies WHERE track_id = ?", (track_id,))
    return len(copies)


def _master_abs(path: str | None) -> Path:
    p = Path(path or "")
    return p if p.is_absolute() else settings.data_dir / p


def _write_master_from_fields(conn, track: dict, fields: dict, acoustic_fp: str | None = None, *, verify_fingerprint: bool = True) -> dict:
    master = _master_abs(track.get("master_path"))
    if not master.exists():
        raise RuntimeError("master_missing")
    engine = track.get("format") or tagging.resolve_engine(master, filename=master.name)
    ext = master.suffix.lstrip(".") or tagging.extension_for_engine(engine)
    tmp = master.with_name(master.name + f".tmp-{new_id(6)}.{ext}")
    try:
        env = tagging.write_tagged_file(master, tmp, fields, engine=engine, dst_ext=ext)
        if verify_fingerprint:
            fp = tagging.content_fingerprint(tmp)
            if track.get("content_fingerprint") and fp != track["content_fingerprint"]:
                raise RuntimeError("content_fingerprint_changed_during_retag")
        os.replace(tmp, master)
    finally:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass
    register_master_envelope(conn, track, env, acoustic_fp)
    conn.execute("UPDATE tracks SET file_size = ?, updated_at = ? WHERE id = ?", (master.stat().st_size, now_iso(), track["id"]))
    return env


def finalize_signed_change(
    conn,
    track_id: str,
    old_fields: dict | None,
    actor: dict | None,
    *,
    change_kind: str,
    summary: str,
    force_retag: bool = False,
    invalidate_copies: bool = True,
    verify_fingerprint: bool = True,
) -> dict:
    """Re-sign the master after DB/artwork/lyrics changes.

    - If the signed payload changed, the version increments by 1,
      the master is re-tagged, re-signed, added to the immutable registry and
      user download copies are invalidated.
    - With no signed-content change, no version increment happens (an explicit
      retag simply refreshes tags/registry idempotently).
    """
    track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
    if not track:
        raise TrackValidationError("المقطع غير موجود / Track not found", "track_not_found")
    master = _master_abs(track.get("master_path"))
    has_master = bool(track.get("master_path")) and master.exists() and bool(track.get("content_fingerprint"))
    if not has_master:
        # Failed / not-yet-processed tracks have nothing signed yet.
        return {"changed": False, "version": track["version"], "retagged": False, "bumped": False}

    old_fields = old_fields or build_signed_fields(conn, track_id)
    new_fields_same_version = build_signed_fields(conn, track_id, version_override=track["version"])
    changed = tagging.signed_payload(old_fields) != tagging.signed_payload(new_fields_same_version)
    if not changed and not force_retag:
        return {"changed": False, "version": track["version"], "retagged": False, "bumped": False}

    if changed:
        new_version = int(track["version"]) + 1
        conn.execute("UPDATE tracks SET version = ?, updated_at = ? WHERE id = ?", (new_version, now_iso(), track_id))
        track["version"] = new_version
        final_fields = build_signed_fields(conn, track_id)
        envelope = _write_master_from_fields(conn, track, final_fields, verify_fingerprint=verify_fingerprint)
        conn.execute(
            "INSERT INTO track_versions(track_id, version, change_kind, summary, actor_id, created_at) VALUES (?,?,?,?,?,?)",
            (track_id, new_version, change_kind[:60], summary[:400], actor.get("id") if actor else None, now_iso()),
        )
        if invalidate_copies:
            invalidate_download_copies(conn, track_id)
        return {"changed": True, "version": new_version, "retagged": True, "bumped": True, "bump": 1, "envelope": envelope}
    else:
        # Force retag with no signed-content change: refresh tags + signature, no version bump.
        final_fields = build_signed_fields(conn, track_id)
        envelope = _write_master_from_fields(conn, track, final_fields, verify_fingerprint=verify_fingerprint)
        if invalidate_copies:
            invalidate_download_copies(conn, track_id)
        return {"changed": False, "version": track["version"], "retagged": True, "bumped": False, "bump": 0, "envelope": envelope}


def retag_track(conn, track_id: str, actor: dict | None) -> dict:
    track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
    if not track:
        raise TrackValidationError("المقطع غير موجود / Track not found", "track_not_found")
    old_fields = build_signed_fields(conn, track_id) if track.get("master_path") else None
    return finalize_signed_change(conn, track_id, old_fields, actor, change_kind="retag", summary="Re-tag and refresh signature (no version bump)", force_retag=True)


# ---------------------------------------------------------------------------
# Staff metadata / artwork / lyrics-facing operations (transaction-aware)
# ---------------------------------------------------------------------------
def apply_metadata_update(conn, track_id: str, resolved: dict, actor: dict | None, *, change_kind: str = "metadata_edit", summary: str = "Metadata edited") -> dict:
    track = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
    if not track:
        raise TrackValidationError("المقطع غير موجود / Track not found", "track_not_found")
    old_fields = build_signed_fields(conn, track_id) if track.get("master_path") and _master_abs(track.get("master_path")).exists() else None
    persist_resolved_fields(conn, track_id, resolved)
    if track["status"] == "PROCESSING":
        # Metadata for a track currently being processed is re-tagged at the end of processing.
        track2 = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
        if track2 and track2.get("master_path") and _master_abs(track2["master_path"]).exists() and track2.get("content_fingerprint"):
            return finalize_signed_change(conn, track_id, old_fields, actor, change_kind=change_kind, summary=summary)
        return {"changed": False, "version": track["version"], "retagged": False, "bumped": False}
    return finalize_signed_change(conn, track_id, old_fields, actor, change_kind=change_kind, summary=summary)


def sanitize_artwork_key(track_id: str) -> str:
    return re.sub(r"[^A-Za-z0-9_-]", "", track_id) or new_id(8)


def persist_artwork_only(conn, track: dict, data: bytes | None, *, source_url: str | None = None) -> dict:
    """Write validated artwork bytes unchanged to public artwork storage and
    update DB columns without signing. Returns {path, mime, sha, old_path}."""
    from .media import validate_artwork_bytes

    track_id = track["id"]
    art_dir = settings.storage_dir / "public" / "artwork"
    art_dir.mkdir(parents=True, exist_ok=True)
    old_path = track.get("artwork_path")
    new_path = None
    new_mime = None
    new_sha = None
    if data is not None:
        mime, ext = validate_artwork_bytes(data)
        key = sanitize_artwork_key(track_id)
        dest = art_dir / f"{key}.{ext}"
        tmp = dest.with_suffix(dest.suffix + ".tmp")
        tmp.write_bytes(data)
        os.replace(tmp, dest)
        new_path = str(dest)
        new_mime = mime
        new_sha = tagging.hashlib.sha256(data).hexdigest()
        if old_path and old_path != new_path:
            try:
                Path(old_path).unlink(missing_ok=True)
            except OSError:
                pass
    conn.execute(
        "UPDATE tracks SET artwork_path = ?, artwork_mime = ?, artwork_sha256 = ?, artwork_source_url = ?, updated_at = ? WHERE id = ?",
        (new_path, new_mime, new_sha, (source_url or None) if data is not None else None, now_iso(), track_id),
    )
    return {"path": new_path, "mime": new_mime, "sha256": new_sha, "old_path": old_path}


def store_track_artwork(conn, track: dict, data: bytes | None, *, actor: dict | None, source_url: str | None = None, change_kind: str = "artwork", summary: str = "Artwork changed", verify_fingerprint: bool = True) -> dict:
    """Persist validated artwork bytes unchanged, then re-sign if digest changed."""
    track_id = track["id"]
    old_fields = build_signed_fields(conn, track_id) if track.get("master_path") and _master_abs(track["master_path"]).exists() else None
    info = persist_artwork_only(conn, track, data, source_url=source_url)
    if info.get("old_path") and info.get("old_path") != info.get("path") and data is None:
        try:
            Path(info["old_path"]).unlink(missing_ok=True)
        except OSError:
            pass
    updated = one(conn, "SELECT * FROM tracks WHERE id = ?", (track_id,))
    if updated.get("master_path") and _master_abs(updated["master_path"]).exists() and updated.get("content_fingerprint"):
        result = finalize_signed_change(conn, track_id, old_fields, actor, change_kind=change_kind, summary=summary, verify_fingerprint=verify_fingerprint)
    else:
        result = {"changed": bool(old_fields is None), "version": updated["version"], "retagged": False, "bumped": False}
    return result


# ---------------------------------------------------------------------------
# Signed copy for per-user download copies
# ---------------------------------------------------------------------------
def build_download_copy_fields(conn, track_id: str, user: dict, rating: int | None, comment: str) -> dict:
    fields = build_signed_fields(
        conn,
        track_id,
        include_lyrics=True,
        publisher=user["email"],
        private_rating=rating,
        private_comment=comment or "",
    )
    return fields


def write_download_copy(src_master: str | Path, dst_path: str | Path, fields: dict, engine: str) -> dict:
    dst = Path(dst_path)
    dst.parent.mkdir(parents=True, exist_ok=True)
    ext = dst.suffix.lstrip(".") or tagging.extension_for_engine(engine)
    tmp = dst.with_name(dst.name + ".tmp")
    try:
        env = tagging.write_tagged_file(src_master, tmp, fields, engine=engine, dst_ext=ext)
        os.replace(tmp, dst)
    finally:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass
    return env
