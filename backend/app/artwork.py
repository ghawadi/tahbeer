"""Default cover artwork generator.

Every recording without uploaded artwork gets a generated 800x800 JPEG cover
that carries a minimal, readable summary of the track: type, title, performer(s)
and recording place, on a jewel-tone manuscript-inspired background. Text is
shaped explicitly and rendered with Pillow's basic layout engine so Arabic
never gets reversed twice on systems whose Pillow builds include Raqm.
"""
from __future__ import annotations

import hashlib
import io
import math
import threading
from pathlib import Path

import arabic_reshaper
import numpy as np
from bidi.algorithm import get_display
from PIL import Image, ImageDraw, ImageFilter, ImageFont

FONT_DIR = Path(__file__).resolve().parent / "assets" / "fonts"
FONT_BOLD = FONT_DIR / "IBMPlexSansArabic-Bold.ttf"
FONT_SEMI = FONT_DIR / "IBMPlexSansArabic-SemiBold.ttf"
FONT_REGULAR = FONT_DIR / "IBMPlexSansArabic-Regular.ttf"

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
    """Shape Arabic joining and apply bidi ordering for Pillow's basic layout.

    Works uniformly in environments without libraqm (like the slim container
    Pillow wheels) and with it.
    """
    text = (text or "").strip()
    if not text:
        return ""
    if not _has_arabic(text):
        return text
    try:
        reshaped = arabic_reshaper.reshape(text)
        return get_display(reshaped, base_dir="R")
    except Exception:
        return text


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
    shaped = _shape(text)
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

    # Mihrab arch + rosette ornament in the upper third.
    for i, inset in enumerate((266, 286, 306)):
        left, right, top = inset, size - inset, 86 + i * 8
        arch_h = 132
        d.arc((left, top, right, top + (right - left)), 180, 360, fill=gold + (170 - i * 38,), width=2)
        d.line((left, top + (right - left) // 2, left, top + (right - left) // 2 + 54), fill=gold + (170 - i * 38,), width=2)
        d.line((right, top + (right - left) // 2, right, top + (right - left) // 2 + 54), fill=gold + (170 - i * 38,), width=2)
    cx, cy = size / 2, 176
    d.polygon(_star_points(cx, cy, 54, 8, 0.46, 0), fill=glow + (26,), outline=gold + (225,))
    d.polygon(_star_points(cx, cy, 54, 8, 0.46, math.pi / 8), outline=glow + (190,))
    d.polygon(_star_points(cx, cy, 31, 8, 0.5, 0), outline=gold + (205,))
    d.ellipse((cx - 7, cy - 7, cx + 7, cy + 7), fill=gold + (220,))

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
    brand_font = _font("semi", 22)
    _draw_text(td, (center_x, 42), "تحبير", brand_font, gold + (235,), anchor="ma", shadow=False)
    latin = "T A H B E E R"
    td.text((center_x, 76), latin, font=_font("semi", 13), fill=gold + (190,), anchor="ma")

    # Classification pill (most-specific type).
    y = 352
    if genre:
        g_font = _font("semi", 23)
        g_text = _ellipsize(td, genre, g_font, 300)
        g_w = td.textlength(_shape(g_text), font=g_font)
        pill_w = min(430, int(g_w + 46))
        pill = (center_x - pill_w // 2, y, center_x + pill_w // 2, y + 42)
        td.rounded_rectangle(pill, radius=21, fill=gold + (42,), outline=gold + (190,), width=2)
        _draw_text(td, (center_x, y + 7), g_text, g_font, cream + (250,), anchor="ma", shadow=False)
        y += 66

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

    # Divider ornament.
    y += 8
    td.line((center_x - 82, y, center_x - 14, y), fill=gold + (165,), width=2)
    td.line((center_x + 14, y, center_x + 82, y), fill=gold + (165,), width=2)
    td.polygon(_star_points(center_x, y, 7, 4, 0.42, math.pi / 4), fill=gold + (230,))
    y += 24

    # Performers + place + optional recording date, minimal and centered.
    perf_text = "، ".join([p.strip() for p in (performers or []) if p and p.strip()])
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
