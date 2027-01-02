"""Default cover artwork generator.

Every recording without uploaded artwork gets a generated 800x800 JPEG cover
that carries a minimal, readable summary of the track: type, title, performer(s)
and recording place, on a jewel-tone manuscript-inspired background. Text is
shaped explicitly and rendered with Pillow's basic layout engine so Arabic
never gets reversed twice on systems whose Pillow builds include Raqm. Harakat
(diacritics) are preserved during reshaping and a large transparent Tahbeer
logo tinted from the cover palette replaces the former geometric ornament,
with wordmark/logo/text zones kept clear of each other.
"""
from __future__ import annotations

import hashlib
import io
import math
import re
import threading
from functools import lru_cache
from pathlib import Path

import arabic_reshaper
import numpy as np
from bidi.algorithm import (
    apply_mirroring,
    explicit_embed_and_overrides,
    get_display,
    get_embedding_levels,
    get_empty_storage,
    reorder_resolved_levels,
    resolve_implicit_levels,
    resolve_neutral_types,
    resolve_weak_types,
)
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ASSET_DIR = Path(__file__).resolve().parent / "assets"
LOGO_PRIMARY_PATH = ASSET_DIR / "tahbeer-logo-primary.png"
LOGO_SECONDARY_PATH = ASSET_DIR / "tahbeer-logo-secondary.png"
FONT_DIR = ASSET_DIR / "fonts"
FONT_BOLD = FONT_DIR / "IBMPlexSansArabic-Bold.ttf"
FONT_SEMI = FONT_DIR / "IBMPlexSansArabic-SemiBold.ttf"
FONT_REGULAR = FONT_DIR / "IBMPlexSansArabic-Regular.ttf"

# Base letters are shaped without harakat (one-to-one for mark positioning);
# harakat are then rendered as separate glyphs anchored to their base letters.
_RESHAPER = arabic_reshaper.ArabicReshaper(
    configuration={"delete_harakat": True, "support_ligatures": False}
)
_HARAKAT_RE = re.compile("[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed]")
_BELOW_MARKS = set("\u0650\u064d\u0656\u065c\u065f\u06e3\u06ea")

PALETTES = [
    ("#041f20", "#0f5c52", "#e8c37a", "#7fe0c4"),  # emerald
    ("#070d20", "#1b3a6b", "#f4d28c", "#7aa7ff"),  # midnight
    ("#2c0f1e", "#873854", "#ffd9b0", "#ff9db8"),  # rose
    ("#110b2e", "#372a8a", "#e8c37a", "#a99bff"),  # indigo
    ("#042229", "#0e7c86", "#ffe2a8", "#7de3ea"),  # teal
    ("#351802", "#b35c12", "#ffe8b0", "#ffb45e"),  # amber
    ("#101820", "#45586b", "#f0cf8e", "#a8c2d8"),  # slate
    ("#3d2a16", "#8a6238", "#fff1d6", "#f6c98a"),  # sand
]

_AR_RE = None


def _has_arabic(text: str) -> bool:
    return any("\u0600" <= ch <= "\u06ff" or "\u0750" <= ch <= "\u077f" or "\ufb50" <= ch <= "\ufeff" for ch in text)


def _shape(text: str) -> str:
    """Shape Arabic joining (base letters, no harakat) and apply bidi order.

    Works uniformly in environments without libraqm (like the slim container
    Pillow wheels) and with it. Harakat are re-attached separately by
    ``_draw_text`` so they stay centred over their letters instead of
    colliding with glyph edges under basic layout.
    """
    text = (text or "").strip()
    if not text:
        return ""
    if not _has_arabic(text):
        return text
    try:
        reshaped = _RESHAPER.reshape(text)
        return get_display(reshaped, base_dir="R")
    except Exception:
        return text


def _bidi_visual_indices(text: str) -> list[tuple[int, str]]:
    """Return ``(logical_index, char)`` pairs in visual RTL order."""
    storage = get_empty_storage()
    storage["base_level"] = 1
    storage["base_dir"] = "R"
    get_embedding_levels(text, storage)
    for i, ch in enumerate(storage["chars"]):
        ch["idx"] = i
    explicit_embed_and_overrides(storage, False)
    resolve_weak_types(storage, False)
    resolve_neutral_types(storage, False)
    resolve_implicit_levels(storage, False)
    reorder_resolved_levels(storage, False)
    apply_mirroring(storage, False)
    return [(int(ch["idx"]), ch["ch"]) for ch in storage["chars"]]


def _split_clusters(text: str) -> list[tuple[str, list[str]]]:
    """Group every Arabic combining mark with the base character it follows."""
    clusters: list[tuple[str, list[str]]] = []
    for ch in text:
        if _HARAKAT_RE.match(ch) and clusters:
            clusters[-1][1].append(ch)
        else:
            clusters.append((ch, []))
    return clusters


def _ink_bbox(font: ImageFont.FreeTypeFont, ch: str) -> tuple[float, float, float, float] | None:
    """Actual ink bounding box of one glyph relative to the left-baseline anchor."""
    try:
        mask, offset = font.getmask2(ch, anchor="ls")
    except Exception:
        return None
    bb = mask.getbbox()
    if not bb:
        return None
    ox, oy = offset if isinstance(offset, tuple) else (0, 0)
    return (ox + bb[0], oy + bb[1], ox + bb[2], oy + bb[3])


def _visual_text_layout(text: str, font: ImageFont.FreeTypeFont) -> tuple[str, list[tuple[float, float, str]]] | None:
    """Return visual base text and precomputed harakat placements relative to
    the baseline (draw x and baseline-relative y). Returns None when the input
    cannot be mapped one-to-one (caller falls back to plain shaped drawing)."""
    if not _has_arabic(text):
        return None
    clusters = _split_clusters(text)
    if not clusters:
        return None
    base_text = "".join(base for base, _marks in clusters)
    logical_shaped = _RESHAPER.reshape(base_text)
    if len(logical_shaped) != len(clusters):
        return None
    visual = _bidi_visual_indices(logical_shaped)
    if len(visual) != len(clusters):
        return None
    visual_string = "".join(ch for _idx, ch in visual)
    if not visual_string:
        return None

    glyph_positions: list[tuple[float, float]] = []
    prev = 0.0
    for i in range(len(visual_string)):
        nxt = font.getlength(visual_string[: i + 1])
        glyph_positions.append((prev, max(0.0, nxt - prev)))
        prev = nxt

    gap = max(1.5, font.size * 0.045)
    placements: list[tuple[float, float, str]] = []
    for visual_i, (logical_idx, shaped_char) in enumerate(visual):
        marks = clusters[logical_idx][1]
        if not marks:
            continue
        x_start, advance = glyph_positions[visual_i]
        base_bbox = _ink_bbox(font, shaped_char)
        if base_bbox is None:
            continue
        ink_center = x_start + (base_bbox[0] + base_bbox[2]) / 2
        base_top = base_bbox[1]
        base_bottom = base_bbox[3]
        above_bottom = base_top - gap
        below_top = base_bottom + gap
        for mark in marks:
            mbox = _ink_bbox(font, mark)
            if mbox is None:
                continue
            mw = mbox[2] - mbox[0]
            mh = mbox[3] - mbox[1]
            draw_x = ink_center - (mbox[0] + mbox[2]) / 2
            if mark in _BELOW_MARKS:
                # Put the mark's ink top at ``below_top``.
                anchor_y = below_top - mbox[1]
                below_top += mh + gap * 0.55
            else:
                # Put the mark's ink bottom at ``above_bottom``.
                anchor_y = above_bottom - mbox[3]
                above_bottom -= mh + gap * 0.55
            placements.append((draw_x, anchor_y, mark))
    return visual_string, placements


@lru_cache(maxsize=1)
def _logo_masks() -> tuple[Image.Image, Image.Image] | None:
    """Return transparent alpha masks for the two logo color layers."""
    try:
        with Image.open(LOGO_PRIMARY_PATH) as p, Image.open(LOGO_SECONDARY_PATH) as s:
            return p.convert("L"), s.convert("L")
    except Exception:
        return None


def _draw_logo(
    layer: Image.Image,
    *,
    center_x: int,
    top: int,
    height: int,
    primary: tuple[int, int, int],
    secondary: tuple[int, int, int],
    alpha: int = 255,
) -> None:
    masks = _logo_masks()
    if masks is None:
        return
    primary_mask, secondary_mask = masks
    width = int(round(height * primary_mask.width / primary_mask.height))
    size = (width, height)
    x = int(round(center_x - width / 2))
    for mask, color in ((primary_mask, primary), (secondary_mask, secondary)):
        resized = mask.resize(size, Image.LANCZOS)
        if alpha < 255:
            resized = resized.point(lambda v: int(v * alpha / 255))
        tint = Image.new("RGBA", size, color + (0,))
        tint.putalpha(resized)
        layer.alpha_composite(tint, dest=(x, top))


_font_local = threading.local()


def _font(weight: str, size: int) -> ImageFont.FreeTypeFont:
    cache = getattr(_font_local, "cache", None)
    if cache is None:
        cache = {}
        _font_local.cache = cache
    key = (weight, size)
    font = cache.get(key)
    if font is not None:
        return font
    path = {"bold": FONT_BOLD, "semi": FONT_SEMI, "regular": FONT_REGULAR}.get(weight, FONT_REGULAR)
    try:
        font = ImageFont.truetype(str(path), size, layout_engine=ImageFont.Layout.BASIC)
    except Exception:
        font = ImageFont.truetype(str(path), size)
    cache[key] = font
    return font


def _hex_rgb(value: str) -> tuple[int, int, int]:
    value = value.lstrip("#")
    return tuple(int(value[i:i + 2], 16) for i in (0, 2, 4))


def _mix(a: tuple[int, int, int], b: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


def _gradient(size: int, c1: tuple[int, int, int], c2: tuple[int, int, int]) -> Image.Image:
    y = np.linspace(0.0, 1.0, size, dtype=np.float32)[:, None]
    x = np.linspace(0.0, 1.0, size, dtype=np.float32)[None, :]
    t = np.clip(0.30 * x + 0.70 * y, 0.0, 1.0)[..., None]
    a = np.array(c1, dtype=np.float32)
    b = np.array(c2, dtype=np.float32)
    arr = np.rint(a + (b - a) * t).astype(np.uint8)
    return Image.fromarray(arr, "RGB")


def _star_points(cx: float, cy: float, r: float, points: int = 8, inner: float = 0.45, rot: float = 0.0) -> list[tuple[float, float]]:
    pts = []
    for i in range(points * 2):
        ang = rot + i * math.pi / points
        rr = r if i % 2 == 0 else r * inner
        pts.append((cx + rr * math.cos(ang), cy + rr * math.sin(ang)))
    return pts


def _ellipsize(draw: ImageDraw.ImageDraw, text: str, font: ImageFont.FreeTypeFont, max_width: int) -> str:
    """Trim logical text with an ellipsis until its shaped width fits."""
    text = text.strip()
    if not text or draw.textlength(_shape(text), font=font) <= max_width:
        return text
    ell = "…"
    lo, hi = 0, len(text)
    best = ell
    while lo <= hi:
        mid = (lo + hi) // 2
        candidate = text[:mid].rstrip() + ell
        if draw.textlength(_shape(candidate), font=font) <= max_width:
            best = candidate
            lo = mid + 1
        else:
            hi = mid - 1
    return best


def _wrap_title(draw: ImageDraw.ImageDraw, title: str, font: ImageFont.FreeTypeFont, max_width: int, max_lines: int = 2) -> list[str]:
    words = title.split()
    if not words:
        return []
    lines: list[str] = []
    current = ""
    for word in words:
        trial = f"{current} {word}".strip()
        if draw.textlength(_shape(trial), font=font) <= max_width or not current:
            current = trial
        else:
            lines.append(current)
            current = word
    if current:
        lines.append(current)
    if len(lines) > max_lines:
        head = lines[:max_lines - 1]
        tail = _ellipsize(draw, " ".join(lines[max_lines - 1:]), font, max_width)
        return head + [tail]
    # If a single line is still too wide, ellipsize it.
    return [_ellipsize(draw, line, font, max_width) for line in lines]


def _draw_text(
    layer: ImageDraw.ImageDraw,
    xy: tuple[float, float],
    text: str,
    font: ImageFont.FreeTypeFont,
    fill: tuple[int, int, int, int],
    anchor: str = "ma",
    shadow: bool = True,
) -> None:
    cleaned = (text or "").strip()
    if not cleaned:
        return
    if anchor == "ma":
        try:
            layout = _visual_text_layout(cleaned, font)
        except Exception:
            layout = None
        if layout is not None:
            visual, placements = layout
            x_center, y_top = xy
            width = font.getlength(visual)
            x0 = x_center - width / 2
            baseline = y_top + font.getmetrics()[0]

            def paint(dy: float, color: tuple[int, int, int, int]) -> None:
                layer.text((x0, baseline + dy), visual, font=font, fill=color, anchor="ls")
                for mx, my, mark in placements:
                    layer.text((x0 + mx, baseline + dy + my), mark, font=font, fill=color, anchor="ls")

            if shadow:
                paint(2.0, (0, 0, 0, 150))
            paint(0.0, fill)
            return
    shaped = _shape(cleaned)
    if not shaped:
        return
    x, y = xy
    if shadow:
        layer.text((x, y + 2), shaped, font=font, fill=(0, 0, 0, 150), anchor=anchor)
    layer.text((x, y), shaped, font=font, fill=fill, anchor=anchor)


def generate_default_artwork(
    *,
    track_id: str,
    title: str,
    performers: list[str] | None = None,
    place: str = "",
    genre: str = "",
    recording_date: str = "",
) -> bytes:
    """Return optimized JPEG bytes for a minimal, info-rich default cover."""
    size = 800
    digest = hashlib.sha256((track_id or title or "tahbeer").encode("utf-8")).digest()
    c1_hex, c2_hex, gold_hex, glow_hex = PALETTES[digest[0] % len(PALETTES)]
    c1, c2, gold, glow = _hex_rgb(c1_hex), _hex_rgb(c2_hex), _hex_rgb(gold_hex), _hex_rgb(glow_hex)
    cream = (250, 246, 235)
    soft = (232, 226, 212)

    img = _gradient(size, c1, c2).convert("RGBA")

    # Soft radial glow behind the top ornament.
    light = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    ld = ImageDraw.Draw(light)
    ld.ellipse((230, -70, 570, 270), fill=glow + (58,))
    light = light.filter(ImageFilter.GaussianBlur(95))
    img = Image.alpha_composite(img, light)

    deco = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(deco)

    # Subtle eight-point star lattice at the top and sides.
    for row in range(0, 4):
        for col in range(-1, 6):
            cx = col * 160 + (row % 2) * 80
            cy = 36 + row * 118
            d.polygon(_star_points(cx, cy, 52, 8, 0.42, math.pi / 8), outline=gold + (22,))
    # Corner ornaments.
    for cx, cy in ((48, 48), (size - 48, 48), (48, size - 48), (size - 48, size - 48)):
        d.polygon(_star_points(cx, cy, 20, 8, 0.5, 0), outline=gold + (165,))
        d.ellipse((cx - 3, cy - 3, cx + 3, cy + 3), fill=gold + (180,))

    # Darkening panel gradient for legibility of the info block.
    shade = np.zeros((size, size, 4), dtype=np.uint8)
    ys = np.linspace(0.0, 1.0, size, dtype=np.float32)
    alpha = np.clip((ys - 0.32) / 0.55, 0.0, 1.0)
    shade[..., 0:3] = 0
    shade[..., 3] = np.rint(alpha[:, None] * 135).astype(np.uint8)
    deco = Image.alpha_composite(deco, Image.fromarray(shade, "RGBA"))
    img = Image.alpha_composite(img, deco)

    text_layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    td = ImageDraw.Draw(text_layer)
    max_w = 648
    center_x = size // 2

    # Brand wordmark at the very top.
    brand_font = _font("semi", 30)
    latin_font = _font("semi", 12)
    td.text((center_x, 54), _shape("تحبير"), font=brand_font, fill=gold + (245,), anchor="mm")
    td.text((center_x, 88), "T A H B E E R", font=latin_font, fill=gold + (205,), anchor="mm")

    # Large transparent Tahbeer logo replaces the former geometric ornament;
    # its shapes are tinted with the cover palette over the existing gradient.
    _draw_logo(text_layer, center_x=center_x, top=116, height=196, primary=glow, secondary=gold)

    # Classification pill (most-specific type).
    y = 338
    if genre:
        g_font = _font("semi", 23)
        g_text = _ellipsize(td, genre, g_font, 300)
        g_w = td.textlength(_shape(g_text), font=g_font)
        pill_w = min(430, int(g_w + 46))
        pill = (center_x - pill_w // 2, y, center_x + pill_w // 2, y + 42)
        td.rounded_rectangle(pill, radius=21, fill=gold + (42,), outline=gold + (190,), width=2)
        _draw_text(td, (center_x, y + 7), g_text, g_font, cream + (250,), anchor="ma", shadow=False)
        y += 66

    # Without performer/place info the title moves slightly lower to balance
    # the empty area below the classification pill.
    perf_text = "، ".join([p.strip() for p in (performers or []) if p and p.strip()])
    has_meta = bool(perf_text or place)
    if not has_meta:
        y += 44

    # Title (up to two lines, auto-shrinking).
    title_clean = (title or "").strip() or "تسجيل صوتي"
    title_lines: list[str] = []
    title_font = _font("bold", 54)
    for size_pt in (54, 48, 43, 38, 34):
        title_font = _font("bold", size_pt)
        title_lines = _wrap_title(td, title_clean, title_font, max_w, 2)
        if len(title_lines) <= 2 and all(td.textlength(_shape(line), font=title_font) <= max_w for line in title_lines):
            break
    line_h = int(title_font.size * 1.5)
    for line in title_lines[:2]:
        _draw_text(td, (center_x, y), line, title_font, cream + (255,), anchor="ma")
        y += line_h

    # Performers + place + optional recording date, minimal and centered.
    # Divider ornament sits only between the title and performer/place info,
    # slightly lower than before; it is omitted when both are empty.
    if has_meta:
        y += 22
        td.line((center_x - 82, y, center_x - 14, y), fill=gold + (165,), width=2)
        td.line((center_x + 14, y, center_x + 82, y), fill=gold + (165,), width=2)
        td.polygon(_star_points(center_x, y, 7, 4, 0.42, math.pi / 4), fill=gold + (230,))
        y += 26
    elif recording_date:
        y += 10

    if perf_text:
        p_font = _font("semi", 28)
        p_line = _ellipsize(td, perf_text, p_font, max_w)
        _draw_text(td, (center_x, y), p_line, p_font, soft + (245,), anchor="ma")
        y += 44
    if place:
        pl_font = _font("regular", 22)
        pl_line = _ellipsize(td, place, pl_font, max_w)
        _draw_text(td, (center_x, y), pl_line, pl_font, glow + (235,))
        y += 34
    if recording_date:
        rd_font = _font("regular", 18)
        _draw_text(td, (center_x, min(y, 748)), recording_date, rd_font, soft + (190,), shadow=False)

    img = Image.alpha_composite(img, text_layer)
    buf = io.BytesIO()
    img.convert("RGB").save(buf, "JPEG", quality=86, optimize=True, progressive=True, subsampling=1)
    return buf.getvalue()
