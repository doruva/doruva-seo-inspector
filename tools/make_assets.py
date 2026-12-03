"""Compose store screenshots, the promo tile and the README banner.

Inputs come from tools/screenshots.py (docs/popup-*.png and
tests/output/page-*.png). Outputs:

  store/screenshots/<lang>-<n>-<name>.png   1280x800 store screenshots
  store/promo-small-440x280.png             Chrome Web Store small promo tile
  .github/assets/social-preview.png         1280x640 README / social banner

    python tools/make_assets.py
"""
import os
import sys

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
from make_icons import render as render_mark  # noqa: E402

DOCS = os.path.join(ROOT, 'docs')
PAGES = os.path.join(ROOT, 'tests', 'output')
STORE = os.path.join(ROOT, 'store')

INK = (11, 15, 20)
GREEN = (22, 199, 132)
DEEP = (14, 122, 87)
LIME = (217, 249, 157)
PAPER = (243, 246, 244)

FONT_CANDIDATES = {
    'regular': ['C:/Windows/Fonts/segoeui.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/System/Library/Fonts/Supplemental/Arial.ttf'],
    'semibold': ['C:/Windows/Fonts/seguisb.ttf', 'C:/Windows/Fonts/segoeuib.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf'],
    'bold': ['C:/Windows/Fonts/segoeuib.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf'],
    'mono': ['C:/Windows/Fonts/consola.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf', '/System/Library/Fonts/Menlo.ttc'],
}


def font(kind, size):
    for path in FONT_CANDIDATES[kind]:
        if os.path.isfile(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def backdrop(w, h):
    img = Image.new('RGB', (w, h), INK)
    glow = Image.new('RGB', (w, h), INK)
    g = ImageDraw.Draw(glow)
    g.ellipse((-int(w * .2), -int(h * .5), int(w * .45), int(h * .65)), fill=(14, 88, 64))
    g.ellipse((int(w * .6), int(h * .4), int(w * 1.2), int(h * 1.5)), fill=(12, 60, 46))
    img = Image.blend(img, glow.filter(ImageFilter.GaussianBlur(max(w, h) // 8)), 0.9)
    grid = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    gd = ImageDraw.Draw(grid)
    for x in range(0, w, 48):
        gd.line((x, 0, x, h), fill=(255, 255, 255, 9))
    for y in range(0, h, 48):
        gd.line((0, y, w, y), fill=(255, 255, 255, 9))
    img.paste(grid, (0, 0), grid)
    return img


def shadow(img, box, radius, blur=24, alpha=170, offset=(10, 22)):
    layer = Image.new('RGBA', img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    x0, y0, x1, y1 = box
    d.rounded_rectangle((x0 + offset[0], y0 + offset[1], x1 + offset[0], y1 + offset[1]), radius, fill=(0, 0, 0, alpha))
    layer = layer.filter(ImageFilter.GaussianBlur(blur))
    img.paste(layer, (0, 0), layer)


def rounded(im, radius):
    mask = Image.new('L', im.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, im.size[0] - 1, im.size[1] - 1), radius, fill=255)
    out = im.convert('RGBA')
    out.putalpha(mask)
    return out


def browser_frame(img, shot, x, y, width, height, url):
    """Draw a simple browser window with the page screenshot inside."""
    page = shot.convert('RGB').resize((width, int(shot.height * width / shot.width)), Image.LANCZOS)
    page = page.crop((0, 0, width, min(page.height, height)))
    bar = 40
    shadow(img, (x, y, x + width, y + bar + page.height), 14)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((x, y, x + width, y + bar + page.height), 14, fill=(30, 36, 44), outline=(52, 60, 70))
    for i, c in enumerate(((255, 95, 87), (254, 188, 46), (40, 200, 64))):
        d.ellipse((x + 16 + i * 18, y + 15, x + 26 + i * 18, y + 25), fill=c)
    d.rounded_rectangle((x + 82, y + 9, x + width - 70, y + 31), 11, fill=(20, 25, 31))
    d.text((x + 98, y + 12), url, font=font('regular', 13), fill=(160, 172, 180))
    # Extension button in the toolbar, highlighted as if just clicked.
    bx = x + width - 50
    d.rounded_rectangle((bx, y + 7, bx + 28, y + 33), 7, fill=(22, 62, 48))
    icon = Image.open(os.path.join(ROOT, 'icons', 'icon-32.png')).convert('RGBA').resize((18, 18), Image.LANCZOS)
    img.paste(icon, (bx + 5, y + 11), icon)
    img.paste(page, (x + 1, y + bar))
    return (bx + 14, y + 33)


def paste_popup(img, popup_path, x, y, width):
    pop = Image.open(popup_path).convert('RGB')
    h = int(pop.height * width / pop.width)
    pop = pop.resize((width, h), Image.LANCZOS)
    shadow(img, (x, y, x + width, y + h), 12, blur=28, alpha=200, offset=(0, 18))
    pr = rounded(pop, 12)
    img.paste(pr, (x, y), pr)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((x, y, x + width - 1, y + h - 1), 12, outline=(60, 72, 82))
    return h


def wrap(d, text, f, width):
    words = text.split()
    lines, cur = [], ''
    for w in words:
        test = (cur + ' ' + w).strip()
        if d.textlength(test, font=f) <= width:
            cur = test
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def brand_row(img, x, y, size=44, label='Doruva SEO Inspector', sub=None):
    mark = render_mark(size * 2, fill=0.92).resize((size, size), Image.LANCZOS)
    img.paste(mark, (x, y), mark)
    d = ImageDraw.Draw(img)
    d.text((x + size + 14, y + size // 2 - (14 if sub else 0)), label, font=font('semibold', 21), fill=(220, 230, 226), anchor='lm')
    if sub:
        d.text((x + size + 14, y + size // 2 + 14), sub, font=font('mono', 15), fill=(130, 142, 150), anchor='lm')


def store_shot(name, lang, popup, page, title, sub, url):
    W, H = 1280, 800
    img = backdrop(W, H)
    brand_row(img, 64, 48, 40)
    d = ImageDraw.Draw(img)
    tf = font('bold', 44)
    y = 124
    for line in wrap(d, title, tf, 660):
        d.text((64, y), line, font=tf, fill=(255, 255, 255))
        y += 54
    sf = font('regular', 21)
    y += 8
    for line in wrap(d, sub, sf, 640):
        d.text((64, y), line, font=sf, fill=(178, 190, 198))
        y += 31
    frame_top = max(y + 34, 330)
    shot = Image.open(os.path.join(PAGES, page))
    browser_frame(img, shot, 64, frame_top, 740, H - frame_top - 40, url)
    paste_popup(img, os.path.join(DOCS, popup), 820, 70, 400)
    out = os.path.join(STORE, 'screenshots', '%s-%s.png' % (lang, name))
    os.makedirs(os.path.dirname(out), exist_ok=True)
    img.save(out, optimize=True)
    print(os.path.relpath(out, ROOT), img.size)


def promo_tile():
    W, H = 440, 280
    img = backdrop(W, H)
    mark = render_mark(144, fill=0.92).resize((72, 72), Image.LANCZOS)
    img.paste(mark, (34, 40), mark)
    d = ImageDraw.Draw(img)
    d.text((120, 52), 'SEO Inspector', font=font('bold', 34), fill=(255, 255, 255))
    d.text((122, 96), 'by Doruva', font=font('mono', 15), fill=(130, 142, 150))
    f = font('regular', 17)
    y = 142
    for line in ('Meta, headings, schema, links, images', 'and indexability in one click.'):
        d.text((34, y), line, font=f, fill=(196, 206, 212))
        y += 25
    x, y = 34, 212
    for label in ('Free', 'Open source', 'Private'):
        cf = font('mono', 14)
        tw = d.textlength(label, font=cf)
        d.rounded_rectangle((x, y, x + tw + 24, y + 30), 15, outline=(46, 110, 86), fill=(14, 40, 31))
        d.text((x + 12, y + 15), label, font=cf, fill=LIME, anchor='lm')
        x += tw + 34
    out = os.path.join(STORE, 'promo-small-440x280.png')
    img.save(out, optimize=True)
    print(os.path.relpath(out, ROOT), img.size)


def banner():
    W, H = 1280, 640
    img = backdrop(W, H)
    shot = Image.open(os.path.join(PAGES, 'page-good.png'))
    hot = browser_frame(img, shot, 610, 120, 780, 470, 'kestrel-roasters.test/good.html')
    paste_popup(img, os.path.join(DOCS, 'popup-overview-en-dark.png'), 900, 168, 330)
    d = ImageDraw.Draw(img)
    mark = render_mark(152, fill=0.92).resize((76, 76), Image.LANCZOS)
    img.paste(mark, (72, 96), mark)
    d.text((164, 112), 'Doruva', font=font('semibold', 30), fill=(205, 214, 220))
    d.text((164, 150), 'Browser extension', font=font('mono', 17), fill=(130, 142, 150))
    name = 'SEO Inspector'
    size = 66
    while d.textlength(name, font=font('bold', size)) > 500:
        size -= 2
    d.text((72, 226), name, font=font('bold', size), fill=(255, 255, 255))
    d.multiline_text((72, 226 + size + 26), 'Meta, headings, schema, social tags,\nlinks, images and indexability\nof any page in one click.',
                     font=font('regular', 25), fill=(178, 190, 198), spacing=10)
    x, y = 72, 500
    for label in ('Free', 'GPLv2', 'Chrome + Firefox'):
        f = font('mono', 17)
        tw = d.textlength(label, font=f)
        d.rounded_rectangle((x, y, x + tw + 28, y + 36), 18, outline=(46, 110, 86), fill=(14, 40, 31))
        d.text((x + 14, y + 18), label, font=f, fill=LIME, anchor='lm')
        x += tw + 40
    d.text((72, 566), 'doruva.com', font=font('mono', 18), fill=GREEN)
    out = os.path.join(ROOT, '.github', 'assets', 'social-preview.png')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    img.save(out, optimize=True)
    print(os.path.relpath(out, ROOT), img.size)


SHOTS = [
    # name, lang, popup image, page image, headline, subline
    ('1-overview', 'en', 'popup-overview-en-light.png', 'page-good.png',
     'An SEO check of any page, in one click',
     'Indexability verdict, title and description pixel widths, canonical, robots, language and a quick score.'),
    ('2-schema', 'en', 'popup-schema-en-dark.png', 'page-good.png',
     'Validate structured data',
     'Every JSON-LD block parsed, @graph included, plus microdata and RDFa. Checks for Article, Product, Organization, LocalBusiness, Breadcrumb and FAQ.'),
    ('3-indexability', 'en', 'popup-indexability-en-light.png', 'page-good.png',
     'Know why a page is indexable or not',
     'Meta robots, X-Robots-Tag, canonical, hreflang and robots.txt with correct longest-match Allow and Disallow rules.'),
    ('4-social', 'en', 'popup-social-en-light.png', 'page-good.png',
     'Preview how links will look when shared',
     'Open Graph and X card previews with warnings for missing tags.'),
    ('5-headings', 'en', 'popup-headings-en-light-broken-headings.png', 'page-broken-headings.png',
     'Spot heading and content problems',
     'H1 to H6 outline with skipped levels, missing or multiple H1s, empty headings, links and image alt text.'),
    ('1-genel', 'tr', 'popup-overview-tr-light.png', 'page-good.png',
     'Her sayfanın SEO kontrolü, tek tıkla',
     'Dizinlenebilirlik kararı, başlık ve açıklamanın piksel genişliği, kanonik, robots, dil ve hızlı bir puan.'),
    ('2-dizinleme', 'tr', 'popup-indexability-tr-dark-secret.png', 'page-private-secret.png',
     'Sayfa neden dizinlenmiyor?',
     'Meta robots, X-Robots-Tag, kanonik, hreflang ve en uzun eşleşme kuralıyla robots.txt denetimi.'),
    ('3-sema', 'tr', 'popup-schema-tr-light-bad-schema.png', 'page-bad-schema.png',
     'Yapılandırılmış veriyi doğrulayın',
     'Tüm JSON-LD blokları, @graph, microdata ve RDFa. Article, Product, Organization, Breadcrumb ve FAQ kontrolleri.'),
    ('4-baglantilar', 'tr', 'popup-links-tr-dark.png', 'page-good.png',
     'Bağlantıları ve görselleri tek bakışta görün',
     'İç ve dış bağlantılar, nofollow, sponsored ve ugc sayıları, metinsiz bağlantılar ve süzülebilir liste.'),
]


def main():
    for name, lang, popup, page, title, sub in SHOTS:
        page_name = page.replace('page-', '').replace('.png', '').replace('private-', 'private/')
        store_shot(name, lang, popup, page, title, sub, 'kestrel-roasters.test/%s.html' % page_name)
    promo_tile()
    banner()


if __name__ == '__main__':
    main()
