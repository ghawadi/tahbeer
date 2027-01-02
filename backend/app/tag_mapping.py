"""Map raw container tags from uploads to track metadata fields according to
the recording's audio type (root genre). Keeps mappings conservative so
foreign tags (album/album artist/rating etc.) do not become false metadata."""
from __future__ import annotations

import re
from typing import Any

from .db import rows


def _clean_val(val: Any) -> str:
    if val is None:
        return ""
    if isinstance(val, (bytes, bytearray)):
        try:
            return bytes(val).decode("utf-8").strip("\x00 ").strip()
        except UnicodeDecodeError:
            return bytes(val).decode("latin-1", "replace").strip("\x00 ").strip()
    if isinstance(val, (list, tuple)):
        if len(val) == 1:
            return _clean_val(val[0])
        return " / ".join(x for x in (_clean_val(v) for v in val) if x)
    return str(val).replace("\x00", "").strip()


def clean_original_tags_snapshot(original_tags: dict | None) -> dict | None:
    """Normalise legacy stored snapshots (bytes reprs, tuple trkn/disk)."""
    if not isinstance(original_tags, dict):
        return original_tags
    out = dict(original_tags)
    tags = out.get("tags")
    if not isinstance(tags, list):
        return out
    cleaned = []
    import ast

    for item in tags:
        if not isinstance(item, dict):
            continue
        key = str(item.get("key") or "")
        raw_val = item.get("value")
        if isinstance(raw_val, str) and raw_val.startswith(("b'", 'b"')) and raw_val.endswith(("'", '"')):
            try:
                parsed = ast.literal_eval(raw_val)
                if isinstance(parsed, (bytes, bytearray)):
                    raw_val = bytes(parsed).decode("utf-8", "replace")
            except Exception:
                pass
        text = _clean_val(raw_val)
        if key.lower() in ("trkn", "disk"):
            m = re.search(r"\d+", text)
            if m:
                text = m.group(0)
        if key and text:
            cleaned.append({"key": key[:80], "value": text[:400]})
    out["tags"] = cleaned
    return out


def _tag_map(probe: dict | None, original_tags: dict | None) -> dict[str, str]:
    out: dict[str, str] = {}
    raw_tags = (original_tags or {}).get("tags") if isinstance(original_tags, dict) else None
    if isinstance(raw_tags, list):
        for item in raw_tags:
            if not isinstance(item, dict):
                continue
            key = str(item.get("key") or "").strip().lower()
            val = _clean_val(item.get("value"))
            if key and val and key not in out:
                out[key] = val
    probe_tags = (probe or {}).get("tags") if isinstance(probe, dict) else None
    if isinstance(probe_tags, dict):
        for k, v in probe_tags.items():
            key = str(k or "").strip().lower()
            val = _clean_val(v)
            if key and val and key not in out:
                out[key] = val
    return out


def _first(tags: dict[str, str], *keys: str) -> str:
    for key in keys:
        val = tags.get(key.lower())
        if val:
            return val.strip()
    return ""


def _split_list(raw: str, max_items: int = 20) -> list[str]:
    if not raw:
        return []
    parts = re.split(r"[,،/;؛\n]+", raw)
    out: list[str] = []
    for p in parts:
        s = re.sub(r"\s+", " ", p).strip()
        if s and s not in out:
            out.append(s[:160])
        if len(out) >= max_items:
            break
    return out


def _clean_date(raw: str) -> str:
    s = (raw or "").strip()
    if not s:
        return ""
    m = re.search(r"(1[89]\d{2}|20\d{2}|21\d{2})(?:[-/.](\d{1,2})(?:[-/.](\d{1,2}))?)?", s)
    if not m:
        return ""
    year = m.group(1)
    if m.group(2):
        mm = max(1, min(12, int(m.group(2))))
        if m.group(3):
            dd = max(1, min(31, int(m.group(3))))
            return f"{year}-{mm:02d}-{dd:02d}"
        return f"{year}-{mm:02d}"
    return year


def map_upload_tags(conn, root: str | None, probe: dict | None, original_tags: dict | None, hint_title: str = "") -> dict:
    """Return {root, fields, tag_count}. ``fields`` is suitable for form prefill
    and staff display. TPE2/ALBUMARTIST/aART are mapped to ``location_category``
    per DESIGN.md, never as a performer fallback."""
    tags = _tag_map(probe, original_tags)
    fields: dict[str, Any] = {}

    title = _first(tags, "title", "©nam", "tit2")
    if not title and hint_title:
        title = str(hint_title).strip()
    if title:
        fields["title"] = title[:300]

    raw_genre = _first(tags, "genre", "©gen", "tcon")
    if raw_genre:
        g = rows(conn, "SELECT name_ar, name_en FROM genres")
        needle = raw_genre.strip().lower()
        match = next((r for r in g if str(r.get("name_ar") or "").strip().lower() == needle or str(r.get("name_en") or "").strip().lower() == needle), None)
        fields["genre"] = (match or {}).get("name_ar") if match else raw_genre[:80]

    artist = _first(tags, "artist", "©art", "tpe1")
    placeholders = {"audiolab", "audio lab", "lavf", "unknown", "unknown artist", "various artists", "various", "غير معروف", "مجهول"}
    performers = [
        p for p in _split_list(artist, 20)
        if p.strip().lower() not in placeholders and not p.strip().lower().startswith("lavf")
    ]
    if performers:
        fields["performers"] = performers

    explicit_place = _first(tags, "place", "location", "recording_location", "venue", "tahbeer_place", "album", "acalb", "talb")
    if explicit_place:
        fields["place"] = explicit_place[:200]

    # Tahbeer embeds the recording-place category in TPE2 / ALBUMARTIST / aART
    # (see DESIGN.md §7.3). It is a location category, never a performer.
    location_category = _first(
        tags,
        "location_category",
        "tahbeer_location_category",
        "album_artist",
        "albumartist",
        "aart",
        "tpe2",
    )
    if location_category and location_category.strip().lower() not in placeholders:
        fields["location_category"] = location_category[:120]

    # Composer tags in Arabic audio files often carry a maqam name. Only accept
    # it when it matches an approved maqam in our taxonomy.
    maqamat_rows = rows(conn, "SELECT name_ar FROM maqamat ORDER BY position, name_ar")
    approved = {str(r["name_ar"]): str(r["name_ar"]) for r in maqamat_rows}
    raw_maqam = " ".join(
        x for x in (
            _first(tags, "maqam", "maqamat"),
            _first(tags, "composer", "©wrt", "tcom") if root in ("recitations", "nasheeds", "hidaa") else "",
        ) if x
    )
    found_maqamat: list[str] = []
    for item in _split_list(raw_maqam, 10):
        candidate = re.sub(r"^(?:مقام|maqam)\s+", "", item, flags=re.IGNORECASE).strip()
        if candidate in approved and approved[candidate] not in found_maqamat:
            found_maqamat.append(approved[candidate])
    if found_maqamat:
        fields["maqamat"] = found_maqamat

    lyricist = _first(tags, "lyricist", "writer", "text")
    lyricists = _split_list(lyricist, 10) if root in ("nasheeds", "hidaa") else []
    if lyricists:
        fields["lyricists"] = lyricists

    date_val = _clean_date(_first(tags, "date", "year", "©day", "tdrc", "tyer"))
    if date_val:
        fields["recording_date"] = date_val

    raw_riwaya = _first(tags, "riwaya", "conductor", "tpe3")
    if raw_riwaya:
        rw_rows = rows(conn, "SELECT name_ar FROM riwayat")
        rn = raw_riwaya.strip().lower()
        match = next((r for r in rw_rows if str(r.get("name_ar") or "").strip().lower() == rn or rn in str(r.get("name_ar") or "").strip().lower()), None)
        if match and root == "recitations":
            fields["riwaya"] = match["name_ar"]
        else:
            fields["riwaya_or_conductor"] = raw_riwaya[:120]

    if root == "hadith":
        hb = _first(tags, "hadith_book", "book")
        if hb:
            fields["hadith_book"] = hb[:200]

    return {"root": root or "", "fields": fields, "tag_count": len(tags)}
