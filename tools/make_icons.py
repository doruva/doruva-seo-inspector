"""Render the extension icons (16/32/48/128 px) from the Doruva mark.

The mark's SVG paths (brand/doruva/doruva-mark.svg) are flattened to
polygons here and drawn with Pillow at 16x scale, then downsampled. The
16 px icon uses a simplified mark: the four small squares become one larger
square so it survives at that size.

Usage: python tools/make_icons.py
"""
import math
import os

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'icons')

# Path data from doruva-mark.svg (viewBox 0 0 192 192).
D_PATH = ('M50 29H110A73 67 0 0 1 110 163H56Q49 163 53.5 157.5L77 127H110'
          'A35 32 0 0 0 110 63H65L46.5 36Q43.5 29 50 29Z')
FOLD_PATH = 'M141.3 81Q164 98 169 128Q150 128 125.5 124A35 32 0 0 0 141.3 81Z'
SQUARES = [(42, 70, 24), (10, 88, 19), (67, 90, 24), (27, 108, 25)]
SQUARES_SMALL = [(12, 82, 38)]

# Gradients (x1, y1, x2, y2, stops) in mark units.
G_MAIN = (40, 30, 180, 165, [(0, (0, 232, 154)), (.55, (1, 207, 139)), (1, (1, 148, 107))])
G_FOLD = (140, 80, 165, 130, [(0, (0, 94, 75)), (1, (2, 112, 85))])
G_SQ = (10, 70, 90, 133, [(0, (2, 220, 146)), (1, (1, 199, 132))])


def tokens(d):
    out, num = [], ''
    for ch in d:
        if ch.isalpha():
            if num:
                out.append(float(num))
                num = ''
            out.append(ch)
        elif ch in ' ,':
            if num:
                out.append(float(num))
                num = ''
        elif ch == '-' and num and num[-1] not in 'eE':
            out.append(float(num))
            num = ch
        elif ch == '.' and '.' in num:
            out.append(float(num))
            num = '0.'
        else:
            num += ch
    if num:
        out.append(float(num))
    return out


def arc_points(x1, y1, rx, ry, phi, large, sweep, x2, y2, steps=96):
    """SVG elliptical arc (endpoint form) to points, per SVG 1.1 F.6.5."""
    phi = math.radians(phi)
    cp, sp = math.cos(phi), math.sin(phi)
    dx, dy = (x1 - x2) / 2, (y1 - y2) / 2
    x1p = cp * dx + sp * dy
    y1p = -sp * dx + cp * dy
    lam = (x1p ** 2) / (rx ** 2) + (y1p ** 2) / (ry ** 2)
    if lam > 1:
        rx *= math.sqrt(lam)
        ry *= math.sqrt(lam)
    num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p
    den = rx * rx * y1p * y1p + ry * ry * x1p * x1p
    coef = math.sqrt(max(0, num / den)) if den else 0
    if large == sweep:
        coef = -coef
    cxp = coef * rx * y1p / ry
    cyp = -coef * ry * x1p / rx
    cx = cp * cxp - sp * cyp + (x1 + x2) / 2
    cy = sp * cxp + cp * cyp + (y1 + y2) / 2

    def ang(ux, uy, vx, vy):
        a = math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
        return a

    t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry)
    dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry)
    if not sweep and dt > 0:
        dt -= 2 * math.pi
    elif sweep and dt < 0:
        dt += 2 * math.pi
    pts = []
    for i in range(1, steps + 1):
        t = t1 + dt * i / steps
        x = cx + rx * math.cos(t) * cp - ry * math.sin(t) * sp
        y = cy + rx * math.cos(t) * sp + ry * math.sin(t) * cp
        pts.append((x, y))
    return pts


def flatten(d):
    tk = tokens(d)
    pts = []
    i = 0
    x = y = 0.0
    cmd = None
    while i < len(tk):
        if isinstance(tk[i], str):
            cmd = tk[i]
            i += 1
        if cmd == 'M' or cmd == 'L':
            x, y = tk[i], tk[i + 1]
            i += 2
            pts.append((x, y))
        elif cmd == 'H':
            x = tk[i]
            i += 1
            pts.append((x, y))
        elif cmd == 'V':
            y = tk[i]
            i += 1
            pts.append((x, y))
        elif cmd == 'Q':
            qx, qy, ex, ey = tk[i:i + 4]
            i += 4
            for s in range(1, 25):
                t = s / 24
                px = (1 - t) ** 2 * x + 2 * (1 - t) * t * qx + t * t * ex
                py = (1 - t) ** 2 * y + 2 * (1 - t) * t * qy + t * t * ey
                pts.append((px, py))
            x, y = ex, ey
        elif cmd == 'A':
            rx, ry, rot, la, sw, ex, ey = tk[i:i + 7]
            i += 7
            pts.extend(arc_points(x, y, rx, ry, rot, int(la), int(sw), ex, ey))
            x, y = ex, ey
        elif cmd == 'Z':
            cmd = None
        else:
            raise ValueError('unsupported path command %r' % cmd)
    return pts


def gradient(size, scale, ox, oy, grad):
    x1, y1, x2, y2, stops = grad
    img = Image.new('RGB', (size, size))
    px = img.load()
    vx, vy = x2 - x1, y2 - y1
    ln = vx * vx + vy * vy
    for j in range(0, size):
        for i in range(0, size):
            mx = (i - ox) / scale
            my = (j - oy) / scale
            t = max(0.0, min(1.0, ((mx - x1) * vx + (my - y1) * vy) / ln))
            for k in range(len(stops) - 1):
                a, ca = stops[k]
                b, cb = stops[k + 1]
                if t <= b:
                    f = (t - a) / (b - a) if b > a else 0
                    px[i, j] = tuple(round(ca[c] + (cb[c] - ca[c]) * f) for c in range(3))
                    break
    return img


def render(size, simplified=False, fill=0.92):
    ss = 16 if size <= 48 else 8
    big = size * ss
    # Mark bounds: x 10..183, y 29..163.
    bx0, by0, bx1, by1 = 10, 29, 183, 163
    scale = big * fill / max(bx1 - bx0, by1 - by0)
    ox = (big - (bx1 - bx0) * scale) / 2 - bx0 * scale
    oy = (big - (by1 - by0) * scale) / 2 - by0 * scale

    def tr(points):
        return [(ox + px * scale, oy + py * scale) for px, py in points]

    canvas = Image.new('RGBA', (big, big), (0, 0, 0, 0))
    gsize = 256
    gscale = scale * gsize / big
    gox, goy = ox * gsize / big, oy * gsize / big

    def paint(mask, grad):
        g = gradient(gsize, gscale, gox, goy, grad).resize((big, big), Image.BILINEAR)
        canvas.paste(g, (0, 0), mask)

    m = Image.new('L', (big, big), 0)
    ImageDraw.Draw(m).polygon(tr(flatten(D_PATH)), fill=255)
    paint(m, G_MAIN)

    m = Image.new('L', (big, big), 0)
    ImageDraw.Draw(m).polygon(tr(flatten(FOLD_PATH)), fill=255)
    paint(m, G_FOLD)

    m = Image.new('L', (big, big), 0)
    md = ImageDraw.Draw(m)
    for (x, y, s) in (SQUARES_SMALL if simplified else SQUARES):
        r = 3 * scale
        md.rounded_rectangle((ox + x * scale, oy + y * scale, ox + (x + s) * scale, oy + (y + s) * scale), radius=r, fill=255)
    paint(m, G_SQ)

    return canvas.resize((size, size), Image.LANCZOS)


def main():
    os.makedirs(OUT, exist_ok=True)
    specs = {16: dict(simplified=True, fill=1.0), 32: dict(fill=0.97), 48: dict(fill=0.94), 128: dict(fill=0.80)}
    for size, kw in specs.items():
        img = render(size, **kw)
        path = os.path.join(OUT, 'icon-%d.png' % size)
        img.save(path, optimize=True)
        print(path, img.size)


if __name__ == '__main__':
    main()
