"""Accurate Quran passage matching and transcript→ayah alignment helpers.

Uses normalized Arabic token matching against the local Quran corpus.  The
matcher is deliberately conservative: it scores candidate surahs by weighted
exact token blocks, trims weak edge ayahs, and reports calibrated confidence.
Word timestamps from local Whisper transcription are aligned to canonical ayah
text to produce accurate synchronized lyrics drafts.
"""
from __future__ import annotations

import difflib
import math
import re
import threading
import unicodedata
from collections import Counter, defaultdict
from typing import Any, Iterable

_BASMALA = ["بسم", "الله", "الرحمن", "الرحيم"]
_ARABIC_MARKS = set()
for _cp in list(range(0x06D6, 0x06EE)) + list(range(0x08D3, 0x0900)) + [0x0640, 0x0670]:
    _ARABIC_MARKS.add(chr(_cp))
_MAP_CHARS = {
    "\u0622": "\u0627", "\u0623": "\u0627", "\u0625": "\u0627", "\u0627": "\u0627",
    "\u0671": "\u0627", "\u0672": "\u0627", "\u0673": "\u0627",
    "\u0649": "\u064a", "\u0626": "\u064a", "\u06cc": "\u064a",
    "\u0624": "\u0648", "\u0629": "\u0647",
    "\u06a9": "\u0643",
}


def normalize_arabic_token_text(text: str) -> str:
    """Normalize Arabic for robust Quran transcript matching.

    Removes Quranic/diacritic marks and tatweel, folds hamza/alef/ya/taa
    variants and punctuation, and lowercases Latin (if any)."""
    text = unicodedata.normalize("NFKC", str(text or ""))
    out: list[str] = []
    for ch in text:
        cat = unicodedata.category(ch)
        if cat in ("Mn", "Me", "Cf"):
            continue
        if ch in _ARABIC_MARKS:
            continue
        mapped = _MAP_CHARS.get(ch, ch)
        if mapped in ("\u0621", "\u0620"):
            continue
        if mapped.isalpha() or ("\u0600" <= mapped <= "\u06ff"):
            out.append(mapped)
        else:
            out.append(" ")
    return re.sub(r"\s+", " ", "".join(out)).strip()


def tokenize_matching(text: str | Iterable[str]) -> list[str]:
    if not isinstance(text, str):
        parts: list[str] = []
        for item in text or []:
            if isinstance(item, dict):
                parts.append(str(item.get("word") or item.get("text") or ""))
            else:
                parts.append(str(item or ""))
        text = " ".join(parts)
    norm = normalize_arabic_token_text(text).lower()
    return [t for t in norm.split() if t]


def _strip_leading_basmala(tokens: list[str]) -> tuple[list[str], bool]:
    if len(tokens) >= 4 and tokens[0] in ("بسم", "باسم") and tokens[1] == "الله" and tokens[2] in ("الرحمن", "الرحمن") and tokens[3] == "الرحيم":
        return tokens[4:], True
    if len(tokens) >= 4 and tokens[:4] == _BASMALA:
        return tokens[4:], True
    return tokens, False


class QuranIndex:
    def __init__(self, ayah_rows: list[dict]):
        self.rows: dict[tuple[int, int], dict] = {}
        self.surah_tokens: dict[int, list[str]] = {}
        self.surah_ayah_spans: dict[int, dict[int, tuple[int, int]]] = {}
        self.token_surahs: dict[str, set[int]] = defaultdict(set)
        self.token_freq: Counter[str] = Counter()
        self.token_ayah: dict[tuple[int, int], int] = {}
        temp_rows: list[tuple[int, int, list[str], dict]] = []
        for row in ayah_rows:
            if not isinstance(row, dict):
                row = dict(row)
            try:
                surah = int(row.get("surah"))
                ayah = int(row.get("ayah"))
            except (TypeError, ValueError):
                continue
            text = row.get("text_uthmani") or row.get("text_simple") or row.get("text") or ""
            tokens = tokenize_matching(text)
            self.rows[(surah, ayah)] = {
                "surah": surah,
                "ayah": ayah,
                "text": str(text),
                "text_simple": str(row.get("text_simple") or text),
                "tokens": tokens,
                "name_ar": str(row.get("name_ar") or ""),
                "name_en": str(row.get("name_en") or ""),
                "ayah_count": int(row.get("ayah_count") or 0),
            }
            temp_rows.append((surah, ayah, tokens, self.rows[(surah, ayah)]))
        temp_rows.sort(key=lambda x: (x[0], x[1]))
        # Build per-surah token streams and token associations.
        starts: dict[int, int] = {}
        for surah, ayah, tokens, _row in temp_rows:
            if surah not in self.surah_tokens:
                self.surah_tokens[surah] = []
                self.surah_ayah_spans[surah] = {}
                starts[surah] = 0
            stream = self.surah_tokens[surah]
            start = len(stream)
            stream.extend(tokens)
            self.surah_ayah_spans[surah][ayah] = (start, start + len(tokens))
            seen_in_ayah: set[str] = set()
            for t in tokens:
                self.token_freq[t] += 1
                if t not in seen_in_ayah:
                    self.token_surahs[t].add(surah)
                    seen_in_ayah.add(t)
        self.surah_token_ayah: dict[int, list[int]] = {}
        for surah, ayahs in self.surah_ayah_spans.items():
            arr = [0] * len(self.surah_tokens[surah])
            for ayah, (st, en) in ayahs.items():
                for i in range(st, en):
                    arr[i] = ayah
            self.surah_token_ayah[surah] = arr
        total = sum(self.token_freq.values()) or 1
        self.idf_token = {t: math.log(1.0 + total / (1.0 + c)) for t, c in self.token_freq.items()}
        self.idf_surah = {t: math.log(1.0 + 114.0 / (1.0 + len(ss))) for t, ss in self.token_surahs.items()}

    def _ayah_support(self, surah: int, matched_q: set[int], tokens_by_ayah: dict[int, list[str]] | None = None) -> dict[int, dict]:
        out: dict[int, dict] = {}
        stream = self.surah_tokens.get(surah) or []
        spans = self.surah_ayah_spans.get(surah) or {}
        for ayah, (st, en) in spans.items():
            total_tokens = en - st
            if total_tokens <= 0:
                continue
            matched_positions = [i for i in range(st, en) if i in matched_q]
            matched_count = len(matched_positions)
            if matched_count <= 0:
                continue
            w_total = sum(self.idf_token.get(stream[i], 1.0) for i in range(st, en)) or 1.0
            w_match = sum(self.idf_token.get(stream[i], 1.0) for i in matched_positions)
            coverage = w_match / w_total
            token_frac = matched_count / total_tokens
            if total_tokens <= 2:
                supported = matched_count == total_tokens
            else:
                supported = coverage >= 0.25 or token_frac >= 0.34
            out[ayah] = {
                "matched": matched_count,
                "total": total_tokens,
                "coverage": coverage,
                "token_frac": token_frac,
                "supported": supported,
                "weight": w_match,
            }
        return out

    def _evaluate_surah(self, surah: int, t_tokens: list[str], had_basmala: bool) -> dict | None:
        q_tokens = self.surah_tokens.get(surah) or []
        if not q_tokens or not t_tokens:
            return None
        matcher = difflib.SequenceMatcher(None, t_tokens, q_tokens, autojunk=False)
        blocks = [b for b in matcher.get_matching_blocks() if b.size > 0]
        if not blocks:
            return None
        matched_t: set[int] = set()
        matched_q: set[int] = set()
        pairs: list[tuple[int, int]] = []
        for b in blocks:
            for k in range(b.size):
                ti, qi = b.a + k, b.b + k
                matched_t.add(ti)
                matched_q.add(qi)
                pairs.append((ti, qi))
        per_ayah = self._ayah_support(surah, matched_q)
        supported_ayahs = sorted(a for a, info in per_ayah.items() if info["supported"])
        if not supported_ayahs:
            return None
        # Group ayahs into clusters, allowing at most a 2-ayah gap for an ASR
        # hiccup, then keep the strongest cluster (drops stray common-word hits).
        clusters: list[list[int]] = []
        cur = [supported_ayahs[0]]
        for a in supported_ayahs[1:]:
            if a - cur[-1] <= 3:
                cur.append(a)
            else:
                clusters.append(cur)
                cur = [a]
        clusters.append(cur)
        best_cluster = max(
            clusters,
            key=lambda cl: sum(per_ayah[a]["weight"] for a in cl) + 0.001 * len(cl),
        )
        # Trim edge ayahs of cluster with relatively weak support (common-word luck).
        def strong(a: int) -> bool:
            info = per_ayah[a]
            return info["token_frac"] >= 0.28 or info["coverage"] >= 0.24 or (info["total"] <= 2 and info["matched"] == info["total"])
        while len(best_cluster) > 1 and not strong(best_cluster[0]):
            best_cluster.pop(0)
        while len(best_cluster) > 1 and not strong(best_cluster[-1]):
            best_cluster.pop()
        first_a, last_a = best_cluster[0], best_cluster[-1]
        spans = self.surah_ayah_spans[surah]
        first_q = spans[first_a][0]
        last_q = spans[last_a][1]
        span_q = set(range(first_q, last_q))
        if had_basmala and surah == 1 and 1 not in best_cluster:
            best_cluster = sorted(set(best_cluster) | {1})
            first_a = 1
            first_q = spans[1][0]
            span_q = set(range(first_q, last_q))
        matched_q_span = matched_q & span_q
        matched_t_span = {ti for ti, qi in pairs if qi in span_q}
        w_t_total = sum(self.idf_token.get(t, 0.0) for t in t_tokens) or 1.0
        w_t_match = sum(self.idf_token.get(t_tokens[i], 0.0) for i in matched_t_span)
        w_q_span = sum(self.idf_token.get(q_tokens[i], 0.0) for i in span_q) or 1.0
        w_q_match = sum(self.idf_token.get(q_tokens[i], 0.0) for i in matched_q_span)
        precision = w_t_match / w_t_total
        recall = w_q_match / w_q_span
        f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) > 0 else 0.0
        return {
            "surah": surah,
            "ayahs": best_cluster,
            "span": (first_a, last_a),
            "precision": precision,
            "recall": recall,
            "f1": f1,
            "matched_t": len(matched_t_span),
            "matched_q": len(matched_q_span),
            "matched_tokens": [t_tokens[i] for i in sorted(matched_t_span)],
        }

    def match_tokens(self, raw_tokens: list[str], *, top_k: int = 2) -> list[dict]:
        tokens, had_basmala = _strip_leading_basmala(list(raw_tokens))
        if not tokens:
            return []
        # Rank candidate surahs by rarity-weighted token presence.
        score_by_surah: dict[int, float] = defaultdict(float)
        for t in set(tokens):
            w = self.idf_surah.get(t)
            if not w:
                continue
            for s in self.token_surahs.get(t, ()):
                score_by_surah[s] += w
        if not score_by_surah:
            return []
        candidate_surahs = [s for s, _ in sorted(score_by_surah.items(), key=lambda kv: -kv[1])[:8]]
        results: list[dict] = []
        for s in candidate_surahs:
            res = self._evaluate_surah(s, tokens, had_basmala)
            if res:
                results.append(res)
        if not results:
            return []
        results.sort(key=lambda r: (-r["f1"], -len(r["matched_tokens"])))
        best = results[0]
        if best["f1"] < 0.16 or len(best["matched_tokens"]) < 2:
            return []
        top_f1 = best["f1"]
        out: list[dict] = []
        for idx, r in enumerate(results[: max(1, top_k)]):
            if idx > 0 and (r["f1"] < 0.30 or r["f1"] < top_f1 * 0.62):
                continue
            raw_conf = 0.15 + 0.86 * r["f1"]
            if idx > 0:
                raw_conf *= max(0.35, r["f1"] / max(top_f1, 1e-6))
            conf = round(max(0.05, min(0.97, raw_conf)), 3)
            out.append({
                "surah": int(r["surah"]),
                "ayahs": [int(a) for a in r["ayahs"]],
                "confidence": conf,
                "precision": round(r["precision"], 3),
                "recall": round(r["recall"], 3),
                "f1": round(r["f1"], 3),
                "matched_tokens": r["matched_t"],
                "is_whole_surah": _is_whole_surah(self, r["surah"], r["ayahs"]),
            })
        return out

    def ayah_rows_for(self, surah: int, ayahs: list[int]) -> list[dict]:
        rows = []
        for a in sorted(set(int(x) for x in ayahs)):
            row = self.rows.get((int(surah), a))
            if row:
                rows.append(row)
        return rows


def _is_whole_surah(index: QuranIndex, surah: int, ayahs: list[int]) -> bool:
    if not ayahs:
        return False
    first = index.rows.get((surah, 1))
    count = (first or {}).get("ayah_count") or 0
    if not count:
        # derive from spans
        count = len(index.surah_ayah_spans.get(surah) or {})
    return len(ayahs) == count and ayahs[0] == 1 and ayahs[-1] == count


_INDEX_LOCK = threading.Lock()
_INDEX_CACHE: dict[tuple, QuranIndex] = {}


def get_index(ayah_rows: list[dict]) -> QuranIndex:
    if not ayah_rows:
        return QuranIndex([])
    first = ayah_rows[0]
    last = ayah_rows[-1]
    key = (
        len(ayah_rows),
        str(first.get("surah") or first.get("number") or ""),
        str(first.get("ayah") or ""),
        str(first.get("text_uthmani") or first.get("text_simple") or "")[:48],
        str(last.get("surah") or ""),
        str(last.get("ayah") or ""),
        str(last.get("text_uthmani") or last.get("text_simple") or "")[:48],
    )
    with _INDEX_LOCK:
        if key in _INDEX_CACHE:
            return _INDEX_CACHE[key]
        idx = QuranIndex(ayah_rows)
        _INDEX_CACHE.clear()
        _INDEX_CACHE[key] = idx
        return idx


def suggest_quran_refs(text: str, ayah_rows: list[dict], *, top_k: int = 2) -> list[dict]:
    """Suggest surah/ayah passages from a transcript or text."""
    tokens = tokenize_matching(text or "")
    if len(tokens) < 2:
        return []
    return get_index(ayah_rows).match_tokens(tokens, top_k=top_k)


def quran_word_tokens(words: list[dict]) -> tuple[list[str], list[int]]:
    """Flatten transcript words into normalized tokens with source-word index."""
    tokens: list[str] = []
    owners: list[int] = []
    for wi, w in enumerate(words or []):
        text = str((w or {}).get("word") or (w or {}).get("text") or "")
        for t in tokenize_matching(text):
            tokens.append(t)
            owners.append(wi)
    return tokens, owners


def align_units_to_words(
    units: list[dict],
    words: list[dict],
    duration_ms: int,
    *,
    min_coverage: float = 0.12,
) -> dict | None:
    """Align canonical text units (ayah/hadith/phrase) to transcript word times.

    Uses SequenceMatcher over normalized tokens, interpolates sparse regions and
    returns per-unit segments with time ranges and confidence. Returns None when
    there is not enough evidence to align reliably.
    """
    if not units or not words:
        return None
    q_tokens: list[str] = []
    q_unit: list[int] = []
    unit_spans: list[tuple[int, int, int]] = []
    for ui, unit in enumerate(units):
        toks = unit.get("tokens")
        if toks is None:
            toks = tokenize_matching(str(unit.get("text") or ""))
        st = len(q_tokens)
        q_tokens.extend(toks)
        q_unit.extend([ui] * len(toks))
        unit_spans.append((st, len(q_tokens), len(toks)))
    if not q_tokens:
        return None
    t_tokens, t_owner = quran_word_tokens(words)
    if not t_tokens:
        return None
    matcher = difflib.SequenceMatcher(None, q_tokens, t_tokens, autojunk=False)
    blocks = [b for b in matcher.get_matching_blocks() if b.size > 0]
    if not blocks:
        return None
    matched_q = 0
    q_times: dict[int, tuple[int, int, float]] = {}
    for b in blocks:
        for k in range(b.size):
            qi = b.a + k
            ti = b.b + k
            wi = t_owner[ti]
            w = words[wi] or {}
            try:
                start_ms = int(round(float(w.get("start_ms") if w.get("start_ms") is not None else float(w.get("start", 0)) * 1000)))
                end_ms = int(round(float(w.get("end_ms") if w.get("end_ms") is not None else float(w.get("end", 0)) * 1000)))
            except (TypeError, ValueError):
                continue
            if end_ms <= start_ms:
                end_ms = start_ms + 180
            conf = w.get("conf")
            if conf is None:
                conf = w.get("probability")
            try:
                conf = float(conf) if conf is not None else 0.7
            except (TypeError, ValueError):
                conf = 0.7
            q_times[qi] = (start_ms, end_ms, max(0.05, min(1.0, conf)))
            matched_q += 1
    total_q = len(q_tokens)
    overall_cov = matched_q / total_q
    if matched_q < 2 or overall_cov < min_coverage:
        return None
    dur = max(1, int(duration_ms or 0)) or max(end for _, end, _ in q_times.values()) + 500
    raw_start: list[float | None] = []
    raw_end: list[float | None] = []
    unit_conf: list[float] = []
    unit_cov: list[float] = []
    for ui, (st, en, total) in enumerate(unit_spans):
        times = [q_times[i] for i in range(st, en) if i in q_times]
        if times:
            raw_start.append(min(t[0] for t in times))
            raw_end.append(max(t[1] for t in times))
            cov = len(times) / max(1, total)
            avg_prob = sum(t[2] for t in times) / len(times)
            unit_conf.append(min(0.99, (0.25 + 0.72 * min(1.0, cov)) * (0.72 + 0.28 * avg_prob)))
        else:
            raw_start.append(None)
            raw_end.append(None)
            unit_conf.append(0.0)
        unit_cov.append(len(times) / max(1, total))
    # Interpolate time for units with no exact token match using neighboring
    # matched units and relative token lengths.
    n = len(units)
    for i in range(n):
        if raw_start[i] is not None:
            continue
        prev_i = next((j for j in range(i - 1, -1, -1) if raw_start[j] is not None), None)
        next_i = next((j for j in range(i + 1, n) if raw_start[j] is not None), None)
        if prev_i is None and next_i is None:
            raw_start[i], raw_end[i] = 0.0, float(dur)
        elif prev_i is None:
            t_end = float(raw_start[next_i])  # type: ignore[arg-type]
            weight_before = sum(max(1, unit_spans[j][2]) for j in range(next_i))
            frac_before = sum(max(1, unit_spans[j][2]) for j in range(i, next_i)) / max(1, weight_before)
            est = t_end * (1 - frac_before)
            raw_start[i] = max(0.0, est * 0.5)
            raw_end[i] = t_end
        elif next_i is None:
            t_start = float(raw_end[prev_i])  # type: ignore[arg-type]
            weight_after = sum(max(1, unit_spans[j][2]) for j in range(prev_i + 1, n))
            frac_after = sum(max(1, unit_spans[j][2]) for j in range(prev_i + 1, i + 1)) / max(1, weight_after)
            est = t_start + max(250.0, (dur - t_start) * frac_after * 0.5)
            raw_start[i] = t_start
            raw_end[i] = min(float(dur), max(t_start + 200.0, est))
        else:
            t0 = float(raw_end[prev_i])  # type: ignore[arg-type]
            t1 = float(raw_start[next_i])  # type: ignore[arg-type]
            if t1 <= t0:
                t1 = t0 + 400.0
            weights = [max(1, unit_spans[j][2]) for j in range(prev_i + 1, next_i)]
            total_w = sum(weights) or 1
            before = sum(weights[: i - prev_i - 1])
            seg_w = max(1, unit_spans[i][2])
            a = t0 + (t1 - t0) * (before / total_w)
            b = t0 + (t1 - t0) * ((before + seg_w) / total_w)
            raw_start[i], raw_end[i] = a, max(a + 120.0, b)
    # Build monotonic, non-overlapping time ranges. Each segment runs until the
    # next segment starts (keeps lyric highlighting continuous through pauses).
    starts: list[int] = []
    prev_start = -1
    for i in range(n):
        s = int(round(raw_start[i] if raw_start[i] is not None else 0))
        s = max(0, min(dur - 50, s))
        if s <= prev_start:
            s = prev_start + 80
        if s >= dur:
            s = max(0, dur - 50)
        starts.append(s)
        prev_start = s
    out_segments: list[dict] = []
    for i, unit in enumerate(units):
        st_ms = starts[i]
        if i + 1 < n:
            end_ms = max(st_ms + 80, starts[i + 1])
        else:
            raw_e = int(round(raw_end[i] if raw_end[i] is not None else st_ms + 800))
            end_ms = min(dur, max(st_ms + 150, raw_e + 180))
        if end_ms <= st_ms:
            end_ms = min(dur, st_ms + 150)
        seg = {
            "start_ms": int(st_ms),
            "end_ms": int(max(st_ms + 1, end_ms)),
            "confidence": round(max(0.05, min(0.99, unit_conf[i] if raw_start[i] is not None else 0.35 * (overall_cov + 0.2))), 3),
            "coverage": round(unit_cov[i], 3),
            "has_match": raw_start[i] is not None,
        }
        for k in ("text", "surah", "ayah", "chapter", "hadith_number", "tokens"):
            if k in unit and k != "tokens":
                seg[k] = unit[k]
        out_segments.append(seg)
    return {
        "segments": out_segments,
        "overall_coverage": round(overall_cov, 3),
        "matched_tokens": matched_q,
        "total_tokens": total_q,
    }
