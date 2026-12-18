"""Deterministic breath-continuity alignment helpers for reference text units.

These functions never modify the text itself. They map reference units (Quran
ayahs, Hadith entries, Adhan phrases) to contiguous, monotonic, non-overlapping
timings using voiced-breath intervals, interpolating units when audio has fewer
breaths and snapping to breath boundaries when it has more.
"""
from __future__ import annotations

import re
from typing import Any

from .utils import normalize_arabic, strip_diacritics


def _tokens(text: str) -> list[str]:
    return [t for t in re.split(r"[^\w\u0600-\u06FF]+", normalize_arabic(text or "")) if t]


def _confidence(units: list[dict], intervals: list[tuple[int, int]], transcript_text: str) -> float:
    n = len(units)
    b = len(intervals)
    ttoks = set(_tokens(transcript_text))
    match_sum = 0.0
    for u in units:
        ut = set(_tokens(u.get("text", "")))
        if ut:
            match_sum += len(ut & ttoks) / len(ut)
    avg_match = match_sum / max(1, n)
    base = 0.58 if n < b else 0.47
    balance = 1.0 - min(1.0, abs(n - b) / max(n, b, 1))
    conf = base + 0.24 * avg_match + 0.10 * balance
    return round(max(0.35, min(0.96, conf)), 3)


def align_units_with_breaths(
    units: list[dict],
    duration_ms: int,
    intervals: list[tuple[int, int]],
    transcript_text: str = "",
    transcript_segments: list[dict] | None = None,
) -> list[dict]:
    """Return [{start_ms, end_ms, confidence}] aligned one-to-one with ``units``."""
    n = len(units)
    if n == 0:
        return []
    d = max(1, int(duration_ms or 1))
    clean: list[tuple[int, int]] = []
    for a, b in sorted(intervals or []):
        a2, b2 = max(0, int(a)), min(d, int(b))
        if b2 > a2:
            if clean and a2 <= clean[-1][1]:
                clean[-1] = (clean[-1][0], max(clean[-1][1], b2))
            else:
                clean.append((a2, b2))
    if not clean:
        clean = [(0, d)]
    b_count = len(clean)
    weights = [max(3, len(strip_diacritics(str(u.get("text") or "")))) for u in units]
    total_w = float(sum(weights)) or 1.0
    conf = _confidence(units, clean, transcript_text)

    spans: list[tuple[int, int]] = []

    if n == 1:
        spans = [(clean[0][0], clean[-1][1])]
    elif n >= b_count:
        # Every breath interval receives at least one unit; remaining units are
        # distributed by interval duration, then split inside by text length.
        remaining = n - b_count
        durations = [max(1, b - a) for a, b in clean]
        total_d = float(sum(durations)) or 1.0
        quotas = [remaining * (dur / total_d) for dur in durations]
        extra = [int(q) for q in quotas]
        leftover = remaining - sum(extra)
        order = sorted(range(b_count), key=lambda i: (-(quotas[i] - extra[i]), i))
        for i in order[:leftover]:
            extra[i] += 1
        counts = [1 + e for e in extra]
        cursor = 0
        for (a, b), count in zip(clean, counts):
            group = units[cursor:cursor + count]
            cursor += count
            gw = [weights[cursor - count + j] for j in range(count)]
            gw_total = float(sum(gw)) or 1.0
            width = max(1, b - a)
            acc = 0.0
            prev = a
            for j, w in enumerate(gw):
                acc += w
                if j == count - 1:
                    end = b
                else:
                    end = a + int(round(width * acc / gw_total))
                    end = max(prev + 1, min(b - (count - j - 1), end))
                spans.append((prev, max(prev + 1, min(b, end))))
                prev = spans[-1][1]
    else:
        # More breaths than units: snap internal boundaries to the nearest breath
        # edge to the cumulative text-length target (strictly monotonic).
        first, last = clean[0][0], clean[-1][1]
        candidates = sorted({x for a, b in clean for x in (a, b) if first < x < last})
        if len(candidates) < n - 1:
            candidates = sorted(set(candidates) | {first + int((last - first) * k / n) for k in range(1, n)})
        boundaries = [first]
        prev_idx = -1
        cum = 0.0
        for i in range(1, n):
            cum += weights[i - 1]
            target = first + (last - first) * cum / total_w
            remaining_slots = (n - 1) - i
            max_idx = len(candidates) - 1 - remaining_slots
            lo = prev_idx + 1
            if max_idx < lo:
                # Should not happen, but keep boundaries strictly monotonic.
                nxt = max(boundaries[-1] + 1, int(round(target)))
                boundaries.append(min(last - (n - i), nxt))
                continue
            best_idx = min(range(lo, max_idx + 1), key=lambda ix: (abs(candidates[ix] - target), ix))
            boundaries.append(candidates[best_idx])
            prev_idx = best_idx
        boundaries.append(last)
        # Fix any non-positive spans defensively.
        for i in range(len(boundaries) - 1):
            if boundaries[i + 1] <= boundaries[i]:
                boundaries[i + 1] = boundaries[i] + 1
        if boundaries[-1] > d:
            boundaries[-1] = d
        spans = [(boundaries[i], max(boundaries[i] + 1, min(d, boundaries[i + 1]))) for i in range(n)]

    return [{"start_ms": int(a), "end_ms": int(max(a + 1, b)), "confidence": conf} for a, b in spans]


def build_adhan_phrases(title: str = "") -> list[str]:
    """Fixed Adhan phrase set and repeat pattern; Fajr adds the two
    'الصلاة خير من النوم' lines before the closing takbirs."""
    norm = normalize_arabic(title or "").lower()
    fajr = "فجر" in norm or "fajr" in norm or "الفجر" in (title or "")
    phrases = [
        "الله أكبر",
        "الله أكبر",
        "الله أكبر",
        "الله أكبر",
        "أشهد أن لا إله إلا الله",
        "أشهد أن لا إله إلا الله",
        "أشهد أن محمدًا رسول الله",
        "أشهد أن محمدًا رسول الله",
        "حي على الصلاة",
        "حي على الصلاة",
        "حي على الفلاح",
        "حي على الفلاح",
    ]
    if fajr:
        phrases += ["الصلاة خير من النوم", "الصلاة خير من النوم"]
    phrases += ["الله أكبر", "الله أكبر", "لا إله إلا الله"]
    return phrases
