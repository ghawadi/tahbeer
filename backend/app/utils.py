"""Shared helpers: Arabic text normalisation, canonical subtitle formatting,
date precision, identifiers and validation."""
from __future__ import annotations

import re
import secrets
import unicodedata
from datetime import datetime, timezone
from typing import Any, Iterable

AR_DIACRITICS = re.compile(
    "[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]"
)
ALEF_VARIANTS = re.compile("[\u0622\u0623\u0625\u0671]")
NON_WORD = re.compile(r"[^\w\u0600-\u06FF]+", re.UNICODE)


def new_id(length: int = 8) -> str:
    return secrets.token_hex((length + 1) // 2)[:length]


def new_uuid() -> str:
    return secrets.token_hex(16)


def slugify_ar(text: str) -> str:
    text = unicodedata.normalize("NFKC", text or "").strip().lower()
    text = AR_DIACRITICS.sub("", text)
    text = re.sub(r"[\s_]+", "-", text)
    text = re.sub(r"[^\w\u0600-\u06FF-]", "", text)
    text = re.sub(r"-{2,}", "-", text).strip("-")
    return text[:64] or "track"


def make_track_slug(title: str, track_id: str) -> str:
    return f"{slugify_ar(title)}-{track_id}"


def strip_diacritics(text: str) -> str:
    return AR_DIACRITICS.sub("", text or "")


def normalize_arabic(text: str) -> str:
    """Normalise Arabic for matching/search while leaving canonical values untouched."""
    text = strip_diacritics(unicodedata.normalize("NFKC", text or ""))
    text = ALEF_VARIANTS.sub("ا", text)
    text = text.replace("ى", "ي").replace("ة", "ه").replace("ؤ", "و").replace("ئ", "ي")
    return text


def normalize_search_text(text: str) -> str:
    text = normalize_arabic(text).lower()
    text = re.sub(r"[^\w\u0600-\u06FF]+", " ", text, flags=re.UNICODE)
    return re.sub(r"\s+", " ", text).strip()


def tokenize_search(text: str) -> str:
    return normalize_search_text(text)


def is_valid_email(email: str) -> bool:
    return bool(re.match(r"^[^\s@]+@[^\s@]+\.[^\s@]{2,}$", (email or "").strip()))


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: datetime | None = None) -> str:
    dt = dt or now_utc()
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def parse_iso(raw: str | None) -> datetime | None:
    if not raw:
        return None
    try:
        return datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        return None


def half_up_ms(value: float) -> int:
    """Round milliseconds half-up (used for synchronized lyric canonicalisation)."""
    from decimal import Decimal, ROUND_HALF_UP

    return int(Decimal(str(value)).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


# ---------------------------------------------------------------------------
# Numbers & subtitles
# ---------------------------------------------------------------------------
def compress_numbers(numbers: Iterable[int]) -> str:
    nums = sorted({int(n) for n in numbers if int(n) > 0})
    if not nums:
        return ""
    parts: list[str] = []
    start = prev = nums[0]
    for n in nums[1:]:
        if n == prev + 1:
            prev = n
            continue
        parts.append(str(start) if start == prev else f"{start}-{prev}")
        start = prev = n
    parts.append(str(start) if start == prev else f"{start}-{prev}")
    return ",".join(parts)


def expand_numbers(spec: str) -> list[int]:
    out: list[int] = []
    for chunk in re.split(r"[,،\s]+", spec or ""):
        chunk = chunk.strip()
        if not chunk:
            continue
        m = re.match(r"^(\d+)\s*[-–]\s*(\d+)$", chunk)
        if m:
            a, b = int(m.group(1)), int(m.group(2))
            if a <= b and b - a <= 1000:
                out.extend(range(a, b + 1))
        elif chunk.isdigit():
            out.append(int(chunk))
    return out


def normalize_quran_refs(refs: Any) -> list[dict]:
    """Return deterministic [{surah:int, ayahs:[int,...]}] in supplied order."""
    if not isinstance(refs, list):
        return []
    out: list[dict] = []
    for ref in refs:
        if not isinstance(ref, dict):
            continue
        try:
            surah = int(ref.get("surah"))
        except (TypeError, ValueError):
            continue
        if surah < 1 or surah > 114:
            continue
        ayahs = ref.get("ayahs")
        if not isinstance(ayahs, list):
            continue
        clean = sorted({int(a) for a in ayahs if str(a).isdigit() or isinstance(a, int)})
        clean = [a for a in clean if a > 0]
        if clean:
            out.append({"surah": surah, "ayahs": clean})
    return out


def format_quran_subtitle(refs: list[dict], surahs_by_number: dict[int, dict]) -> str:
    parts: list[str] = []
    for ref in normalize_quran_refs(refs):
        s = surahs_by_number.get(ref["surah"])
        name = s["name_ar"] if s else str(ref["surah"])
        count = int(s["ayah_count"]) if s else 0
        ayahs = ref["ayahs"]
        whole = bool(count) and ayahs == list(range(1, count + 1))
        if whole:
            parts.append(name)
        else:
            parts.append(f"{name}:{compress_numbers(ayahs)}")
    return "; ".join(parts)


def parse_quran_subtitle(subtitle: str, surahs: list[dict]) -> list[dict]:
    """Best-effort parser used for suggestions/corrections; canonical refs are stored."""
    by_name: dict[str, dict] = {}
    for s in surahs:
        for key in (s["name_ar"], normalize_arabic(s["name_ar"]), s.get("name_en") or "", str(s["number"])):
            if key:
                by_name[key.strip().lower()] = s
                by_name[normalize_arabic(key).lower()] = s
    out: list[dict] = []
    for chunk in (subtitle or "").split(";"):
        chunk = chunk.strip()
        if not chunk:
            continue
        name, _, nums = chunk.partition(":")
        s = by_name.get(name.strip().lower()) or by_name.get(normalize_arabic(name).lower())
        if not s:
            m = re.match(r"^(\d+)$", name.strip())
            s = next((x for x in surahs if x["number"] == int(m.group(1))), None) if m else None
        if not s:
            continue
        if nums.strip():
            ayahs = [a for a in expand_numbers(nums) if 1 <= a <= int(s["ayah_count"])]
        else:
            ayahs = list(range(1, int(s["ayah_count"]) + 1))
        ayahs = sorted(set(ayahs))
        if ayahs:
            out.append({"surah": int(s["number"]), "ayahs": ayahs})
    return out


def normalize_hadith_refs(refs: Any) -> list[dict]:
    """[{chapter:str, numbers:[int,...]}] preserving order. Empty numbers = whole chapter."""
    if not isinstance(refs, list):
        return []
    out: list[dict] = []
    for ref in refs:
        if not isinstance(ref, dict):
            continue
        chapter = str(ref.get("chapter") or "").strip()
        if not chapter:
            continue
        nums_raw = ref.get("numbers") or []
        nums = sorted({int(n) for n in nums_raw if str(n).isdigit() or isinstance(n, int)})
        nums = [n for n in nums if n > 0]
        out.append({"chapter": chapter[:200], "numbers": nums})
    return out


def format_hadith_subtitle(refs: list[dict]) -> str:
    parts: list[str] = []
    for ref in normalize_hadith_refs(refs):
        if ref["numbers"]:
            parts.append(f"{ref['chapter']}:{compress_numbers(ref['numbers'])}")
        else:
            parts.append(ref["chapter"])
    return "; ".join(parts)


def parse_hadith_subtitle(subtitle: str) -> list[dict]:
    out: list[dict] = []
    for chunk in (subtitle or "").split(";"):
        chunk = chunk.strip()
        if not chunk:
            continue
        m = re.match(r"^(.*?):\s*([\d,\-\s]+)$", chunk)
        if m:
            chapter = m.group(1).strip()
            nums = expand_numbers(m.group(2))
            if chapter:
                out.append({"chapter": chapter, "numbers": nums})
        else:
            out.append({"chapter": chunk, "numbers": []})
    return out


def hadith_refs_to_entries(refs: list[dict], book: str) -> list[dict]:
    out: list[dict] = []
    for ref in normalize_hadith_refs(refs):
        if ref["numbers"]:
            for n in ref["numbers"]:
                out.append({"book": book, "chapter": ref["chapter"], "number": n})
        else:
            out.append({"book": book, "chapter": ref["chapter"], "number": 0})
    return out


# ---------------------------------------------------------------------------
# Dates
# ---------------------------------------------------------------------------
def normalize_recording_date(year: Any, month: Any = None, day: Any = None, precision: str | None = None) -> tuple[int | None, int | None, int | None, str, str]:
    """Validate precision hierarchy (day requires month, month requires year).
    Returns (year, month, day, precision, canonical_string)."""
    def to_int(v: Any) -> int | None:
        if v is None or v == "" or v == 0:
            return None
        try:
            return int(v)
        except (TypeError, ValueError):
            return None

    y, m, d = to_int(year), to_int(month), to_int(day)
    if not precision:
        precision = "day" if d else "month" if m else "year" if y else ""
    precision = (precision or "").lower()
    if precision == "year":
        m = d = None
    elif precision == "month":
        d = None
    elif precision == "day":
        if not d:
            precision = "month" if m else "year" if y else ""
    if not y:
        return None, None, None, "", ""
    if not (1000 <= y <= 2200):
        raise ValueError("سنة التسجيل غير صالحة / Invalid recording year")
    if precision == "month" and (m is None or not 1 <= m <= 12):
        raise ValueError("الشهر مطلوب ويجب أن يكون بين 1 و12 / Month required (1-12)")
    if precision == "day":
        if m is None or not 1 <= m <= 12:
            raise ValueError("الشهر مطلوب قبل اليوم / Month is required before day")
        try:
            datetime(y, m, d or 0)
        except ValueError as exc:
            raise ValueError("التاريخ الميلادي غير صالح / Invalid Gregorian date") from exc
    if precision == "year":
        return y, None, None, "year", f"{y:04d}"
    if precision == "month":
        return y, m, None, "month", f"{y:04d}-{m:02d}"
    if precision == "day":
        return y, m, d, "day", f"{y:04d}-{m:02d}-{d:02d}"
    return y, None, None, "year", f"{y:04d}"


def place_display(place: dict | None) -> str:
    if not place:
        return ""
    bits = [place.get("name_ar"), place.get("district_ar"), place.get("city_ar"), place.get("country_ar")]
    return "، ".join([b.strip() for b in bits if b and b.strip()])


def place_display_en(place: dict | None) -> str:
    if not place:
        return ""
    bits = [place.get("name_en") or place.get("name_ar"), place.get("district_ar"), place.get("city_en") or place.get("city_ar"), place.get("country_en") or place.get("country_ar")]
    return ", ".join([b.strip() for b in bits if b and b.strip()])


def location_link(lat: float | None, lng: float | None) -> str:
    if lat is None or lng is None:
        return ""
    return f"https://www.google.com/maps?q={float(lat):.6f},{float(lng):.6f}"


def clean_str(value: Any, max_len: int = 500) -> str:
    if value is None:
        return ""
    return re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", str(value)).strip()[:max_len]


def clean_multiline(value: Any, max_len: int = 4000) -> str:
    if value is None:
        return ""
    text = str(value).replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", text)
    return text.strip()[:max_len]


def device_kind(user_agent: str | None) -> str:
    ua = (user_agent or "").lower()
    if "bot" in ua or "crawler" in ua:
        return "bot"
    if "mobile" in ua or "android" in ua or "iphone" in ua:
        return "mobile"
    return "desktop"
