from __future__ import annotations
import math
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

OUT = Path(__file__).resolve().parents[1] / "frontend" / "public"
OUT.mkdir(parents=True, exist_ok=True)


def star(cx, cy, r, points=8, inner=0.46, rot=0.0):
    return [(cx + (r if i % 2 == 0 else r * inner) * math.cos(rot + i * math.pi / points),
             cy + (r if i % 2 == 0 else r * inner) * math.sin(rot + i * math.pi / points)) for i in range(points * 2)]


def make_icon(S: int, path: Path):
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # rounded tile
    d.rounded_rectangle((0, 0, S - 1, S - 1), radius=int(S * 0.24), fill=(7, 34, 36, 255))
    # subtle inner gradient
    for y in range(S):
        a = int(34 * (1 - y / S))
        d.line((int(S * 0.12), y, int(S * 0.88), y), fill=(20, 110, 100, a))
    # gold arch
    gold = (232, 195, 122)
    for inset, alpha in ((0.23, 210), (0.30, 150), (0.37, 105)):
        x0 = int(S * inset)
        x1 = S - x0
        top = int(S * (inset + 0.04))
        w = x1 - x0
        d.arc((x0, top, x1, top + int(w * 0.9)), 180, 360, fill=gold + (alpha,), width=max(2, S // 110))
        d.line((x0, top + int(w * 0.45), x0, int(S * 0.82)), fill=gold + (alpha,), width=max(2, S // 110))
        d.line((x1, top + int(w * 0.45), x1, int(S * 0.82)), fill=gold + (alpha,), width=max(2, S // 110))
    # star rosette
    cx, cy = S / 2, S * 0.51
    d.polygon(star(cx, cy, S * 0.185, 8, 0.45, 0), fill=(15, 92, 82, 180), outline=gold + (255,))
    d.line(star(cx, cy, S * 0.185, 8, 0.45, 0) + [star(cx, cy, S * 0.185, 8, 0.45, 0)[0]], fill=gold + (255,), width=max(2, S // 90), joint="curve")
    d.ellipse((cx - S * 0.034, cy - S * 0.034, cx + S * 0.034, cy + S * 0.034), fill=(232, 195, 122, 255))
    # soundwaves under star
    for i, y in enumerate((0.71, 0.755, 0.80)):
        pts = []
        for x in range(int(S * 0.26), int(S * 0.75), max(2, S // 90)):
            wave = math.sin((x / S) * 2 * math.pi * 3.0 + i * 0.9) * S * (0.045 - i * 0.009)
            pts.append((x, S * y + wave))
        d.line(pts, fill=(*(gold if i != 1 else (125, 224, 196)), 200 - i * 35), width=max(2, S // 95), joint="curve")
    img.resize((S, S), Image.LANCZOS).save(path, "PNG")


for size, name in [(192, "icon-192.png"), (512, "icon-512.png"), (180, "apple-touch-icon.png")]:
    make_icon(size, OUT / name)
print("icons generated")
