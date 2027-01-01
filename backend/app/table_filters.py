"""Column-filter helpers shared by the staff table list endpoints.

Every staff list table supports filtering by any of its columns. This module
turns raw query-string values into safe SQL fragments with bound parameters:

- **Text** — Arabic-normalised, case-insensitive substring matching. Whitespace
  separates terms and every term must match the concatenated column values.
  ``db.connect`` registers the ``norm_text`` SQLite function so the exact same
  normalisation runs on the stored values.
- **Number** — ``n``, ``>n``, ``>=n``, ``<n``, ``<=n``, ``=n``, ranges ``a-b``
  or ``a..b``, and duration tokens ``m:ss`` / ``h:mm:ss`` (converted to seconds).
- **Date** — ISO timestamps or calendar days (``YYYY-MM-DD`` treated as a UTC
  day, inclusive at both ends) compared with ``>=`` / ``<=``.

Values that cannot be parsed are ignored (no filter) so that partially typed
input never breaks a request.
"""
from __future__ import annotations

import re
import unicodedata
from datetime import date, datetime, timezone
from typing import Any, Iterable

from .utils import AR_DIACRITICS, ALEF_VARIANTS

_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")
_NUMBER_RE = re.compile(r"^\d+(?:\.\d+)?$")
_DURATION_RE = re.compile(r"^(?:(\d+):)?(\d{1,3}):([0-5]?\d)$")
_DAY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def to_western_digits(text: str) -> str:
    return (text or "").translate(_DIGITS)


# ---------------------------------------------------------------------------
# Text filters
# ---------------------------------------------------------------------------
def normalize_filter_text(value: Any) -> str:
    """Lower-case, fold Arabic diacritics/alef variants and collapse spaces."""
    text = unicodedata.normalize("NFKC", "" if value is None else str(value)).lower()
    text = to_western_digits(text)
    text = AR_DIACRITICS.sub("", text)
    text = ALEF_VARIANTS.sub("ا", text)
    text = text.replace("ى", "ي").replace("ة", "ه").replace("ؤ", "و").replace("ئ", "ي")
    return re.sub(r"\s+", " ", text).strip()


def text_terms(raw: Any, max_terms: int = 5) -> list[str]:
    cleaned = normalize_filter_text(raw)[:120]
    return [t for t in cleaned.split(" ") if t][:max_terms]


def _escape_like(term: str) -> str:
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def text_match_sql(columns: Iterable[str], raw: Any) -> tuple[str, list[Any]]:
    """Return ``(predicate_sql, params)`` for a text filter across columns.

    The predicate has no leading ``AND`` so callers can embed it inside
    sub-queries as well as append it to a ``WHERE`` clause.
    """
    terms = text_terms(raw)
    if not terms:
        return "", []
    haystack = " || ' ' || ".join(f"norm_text(COALESCE({col}, ''))" for col in columns)
    clauses = [f"({haystack}) LIKE ? ESCAPE '\\'" for _ in terms]
    return "(" + " AND ".join(clauses) + ")", [f"%{_escape_like(t)}%" for t in terms]


# ---------------------------------------------------------------------------
# Number filters
# ---------------------------------------------------------------------------
def _parse_number(token: str) -> float | None:
    tok = to_western_digits(token.strip())
    if _NUMBER_RE.match(tok):
        return float(tok)
    match = _DURATION_RE.match(tok)
    if match:
        return float(int(match.group(1) or 0) * 3600 + int(match.group(2)) * 60 + int(match.group(3)))
    return None


def parse_number_filter(raw: Any) -> tuple[str, float, float | None] | None:
    """Return ``(op, low, high)``; ``op`` is one of ``= > >= < <= between``."""
    text = to_western_digits(str(raw or "")).strip().replace(" ", "")[:40]
    if not text:
        return None
    for op in (">=", "<=", ">", "<", "==", "="):
        if text.startswith(op):
            value = _parse_number(text[len(op):])
            if value is None:
                return None
            return ("=" if op == "==" else op), value, None
    for separator in ("..", "-"):
        idx = text.find(separator, 1)
        if idx > 0:
            low = _parse_number(text[:idx])
            high = _parse_number(text[idx + len(separator):])
            if low is None or high is None:
                return None
            return "between", low, high
    value = _parse_number(text)
    if value is None:
        return None
    return "=", value, None


def number_sql(column_sql: str, raw: Any) -> tuple[str, list[Any]]:
    """Return ``(" AND ...", params)`` for a numeric column filter."""
    parsed = parse_number_filter(raw)
    if not parsed:
        return "", []
    op, low, high = parsed
    if op == "between":
        return f" AND {column_sql} >= ? AND {column_sql} <= ?", [low, high]
    return f" AND {column_sql} {op} ?", [low]


# ---------------------------------------------------------------------------
# Date filters
# ---------------------------------------------------------------------------
def parse_date_bound(raw: Any, *, end: bool) -> str | None:
    """Normalise an ISO timestamp or calendar day to the stored UTC format."""
    text = to_western_digits(str(raw or "")).strip()
    if not text:
        return None
    if _DAY_RE.match(text):
        try:
            date.fromisoformat(text)
        except ValueError:
            return None
        return f"{text}T{'23:59:59.999' if end else '00:00:00.000'}Z"
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00").replace("z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    parsed = parsed.astimezone(timezone.utc)
    return parsed.strftime("%Y-%m-%dT%H:%M:%S.") + f"{parsed.microsecond // 1000:03d}Z"


def date_bounds_sql(column_sql: str, raw_from: Any, raw_to: Any) -> tuple[str, list[Any]]:
    """Return ``(" AND ...", params)`` for inclusive lower/upper date bounds."""
    sql = ""
    params: list[Any] = []
    start = parse_date_bound(raw_from, end=False)
    finish = parse_date_bound(raw_to, end=True)
    if start:
        sql += f" AND {column_sql} >= ?"
        params.append(start)
    if finish:
        sql += f" AND {column_sql} <= ?"
        params.append(finish)
    return sql, params


# ---------------------------------------------------------------------------
# Misc
# ---------------------------------------------------------------------------
def wants_ids(query_params: Any) -> bool:
    """True when the caller asked for every matching row ID (``include_ids=1``)."""
    return str(query_params.get("include_ids") or "").strip().lower() in ("1", "true", "yes", "on")


def query_text(query_params: Any, key: str, max_len: int = 120) -> str:
    return str(query_params.get(key) or "").strip()[:max_len]
