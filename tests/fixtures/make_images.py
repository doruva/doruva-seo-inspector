"""Generate the illustration images used by the demo fixture pages.

    python tests/fixtures/make_images.py
"""
import math
import os

from PIL import Image, ImageDraw, ImageFilter

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'img')


def scene(w, h, top, bottom, accent, seed=0):
    img = Image.new('RGB', (w, h), top)
    d = ImageDraw.Draw(img)
    for y in range(h):
        t = y / max(1, h - 1)
        c = tuple(round(top[i] + (bottom[i] - top[i]) * t) for i in range(3))
        d.line((0, y, w, y), fill=c)
    # Rolling hills and a sun, purely decorative.
    glow = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    g = ImageDraw.Draw(glow)
    r = int(min(w, h) * 0.18)
    cx, cy = int(w * (0.68 + 0.05 * seed)), int(h * 0.34)
    g.ellipse((cx - r, cy - r, cx + r, cy + r), fill=accent + (235,))
    img.paste(glow.filter(ImageFilter.GaussianBlur(2)), (0, 0), glow.filter(ImageFilter.GaussianBlur(2)))
    d = ImageDraw.Draw(img)
    for k, (shade, off) in enumerate(((0.55, 0.62), (0.35, 0.74), (0.18, 0.86))):
        col = tuple(int(bottom[i] * shade) for i in range(3))
        pts = [(0, h)]
        for x in range(0, w + 40, 40):
            y = h * off + math.sin((x / w) * 6.28 * (1 + k * 0.4) + seed + k) * h * 0.05
            pts.append((x, y))
        pts.append((w, h))
        d.polygon(pts, fill=col)
    return img


def main():
    os.makedirs(OUT, exist_ok=True)
    specs = {
        'og-cover.png': (1200, 630, (246, 222, 186), (120, 72, 40), (255, 244, 214), 0),
        'hero.png': (1200, 600, (233, 243, 236), (32, 96, 72), (255, 236, 190), 1),
        'beans.png': (800, 533, (250, 232, 206), (92, 56, 30), (255, 214, 160), 2),
        'brew.png': (800, 533, (226, 236, 246), (40, 70, 110), (255, 240, 200), 3),
        'farm.png': (640, 640, (236, 246, 222), (56, 110, 50), (255, 250, 210), 4),
    }
    for name, (w, h, a, b, c, s) in specs.items():
        scene(w, h, a, b, c, s).save(os.path.join(OUT, name), optimize=True)
        print(name)


if __name__ == '__main__':
    main()
