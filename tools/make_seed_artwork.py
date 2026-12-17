"""Generate original geometric cover art for demo seed tracks (800x800 PNG)."""
from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "seed_assets" / "artwork"
OUT.mkdir(parents=True, exist_ok=True)

PALETTES = {
    "emerald": ("#041f20", "#0f5c52", "#e8c37a", "#7fe0c4"),
    "midnight": ("#070d20", "#1b3a6b", "#f4d28c", "#7aa7ff"),
    "sand": ("#3d2a16", "#b07f48", "#fff1d6", "#f6c98a"),
    "rose": ("#2c0f1e", "#873854", "#ffd9b0", "#ff9db8"),
    "indigo": ("#110b2e", "#372a8a", "#e8c37a", "#a99bff"),
    "teal": ("#042229", "#0e7c86", "#ffe2a8", "#7de3ea"),
    "amber": ("#351802", "#b35c12", "#ffe8b0", "#ffb45e"),
    "slate": ("#101820", "#45586b", "#f0cf8e", "#a8c2d8"),
}


def lerp(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


def hex_rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def gradient(size, c1, c2):
    img = Image.new("RGB", (size, size))
    px = img.load()
    a, b = hex_rgb(c1), hex_rgb(c2)
    for y in range(size):
        for x in range(size):
            t = (x * 0.35 + y * 0.65) / size
            px[x, y] = lerp(a, b, t)
    return img


def star_points(cx, cy, r, points=8, inner=0.44, rot=0.0):
    pts = []
    for i in range(points * 2):
        ang = rot + i * math.pi / points
        rr = r if i % 2 == 0 else r * inner
        pts.append((cx + rr * math.cos(ang), cy + rr * math.sin(ang)))
    return pts


def make(name: str, pal):
    c1, c2, gold, glow = pal
    S = 800
    img = gradient(S, c1, c2).convert("RGBA")
    overlay = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)
    g = hex_rgb(gold)
    gl = hex_rgb(glow)

    # Soft radial light behind the central motif.
    light = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ld = ImageDraw.Draw(light)
    ld.ellipse((180, 120, 620, 560), fill=gl + (64,))
    light = light.filter(ImageFilter.GaussianBlur(110))
    img = Image.alpha_composite(img, light)

    # Repeating eight-point star lattice.
    for row in range(-1, 7):
        for col in range(-1, 7):
            cx = col * 150 + (row % 2) * 75 + 20
            cy = row * 130 + 20
            d.polygon(star_points(cx, cy, 64, 8, 0.42, math.pi / 8), outline=g + (36,))
            d.ellipse((cx - 22, cy - 22, cx + 22, cy + 22), outline=gl + (32,), width=2)

    # Mihrab-like nested arches.
    for i, inset in enumerate((120, 155, 195, 240)):
        left, right, top, bottom = inset, S - inset, inset + 60, S - inset + 30
        arch_w = right - left
        arch_h = 260
        d.arc((left, top, left + arch_w, top + arch_h), 180, 360, fill=g + (200 - i * 28,), width=3)
        d.line((left, top + arch_h // 2, left, bottom), fill=g + (200 - i * 28,), width=3)
        d.line((right, top + arch_h // 2, right, bottom), fill=g + (200 - i * 28,), width=3)
        d.line((left, bottom, right, bottom), fill=g + (200 - i * 28,), width=3)

    # Central star rosette.
    d.polygon(star_points(400, 360, 128, 8, 0.46, 0), fill=(255, 255, 255, 14), outline=g + (235,))
    d.polygon(star_points(400, 360, 128, 8, 0.46, math.pi / 8), outline=gl + (200,), width=2)
    d.polygon(star_points(400, 360, 78, 8, 0.5, 0), outline=g + (230,), width=2)
    d.ellipse((374, 334, 426, 386), outline=g + (255,), width=3)
    d.ellipse((390, 350, 410, 370), fill=g + (210,))

    # Sound-wave ripples at the base.
    for i in range(7):
        y = 640 + i * 14
        pts = []
        for x in range(60, 741, 10):
            wave = math.sin((x - 60) / 42.0 + i * 0.85) * (18 - i * 1.5)
            pts.append((x, y + wave))
        d.line(pts, fill=(gl if i % 2 else g) + (130 - i * 12,), width=3 if i % 2 else 2)

    # Corner ornaments.
    for cx, cy in ((46, 46), (S - 46, 46), (46, S - 46), (S - 46, S - 46)):
        d.polygon(star_points(cx, cy, 26, 8, 0.5, 0), outline=g + (210,), width=2)
        d.ellipse((cx - 5, cy - 5, cx + 5, cy + 5), fill=g + (220,))

    img = Image.alpha_composite(img, overlay)
    # Vignette.
    vig = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    vd = ImageDraw.Draw(vig)
    for i in range(90):
        alpha = int(90 * (i / 90.0) ** 2)
        vd.rectangle((i, i, S - i, S - i), outline=(0, 0, 0, 0), width=1)
    # Cheap radial vignette via blurred black border rectangles.
    border = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    bd = ImageDraw.Draw(border)
    bd.rectangle((0, 0, S, 26), fill=(0, 0, 0, 115))
    bd.rectangle((0, S - 26, S, S), fill=(0, 0, 0, 115))
    bd.rectangle((0, 0, 26, S), fill=(0, 0, 0, 100))
    bd.rectangle((S - 26, 0, S, S), fill=(0, 0, 0, 100))
    border = border.filter(ImageFilter.GaussianBlur(30))
    img = Image.alpha_composite(img, border)
    img.convert("RGB").save(OUT / f"{name}.png", "PNG", optimize=True)


if __name__ == "__main__":
    for name, pal in PALETTES.items():
        make(name, pal)
        print("generated", name)
