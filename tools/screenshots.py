"""Capture popup screenshots from the real extension in headless Chrome.

Loads a test copy of the unpacked extension (see tests/extension.py), opens
the fixture pages and renders popup.html for them in English and Turkish,
light and dark. Writes:

  docs/popup-<panel>-<lang>-<theme>.png   plain popup images (2x)
  tests/output/page-<name>.png            the inspected page (1280x800)

Then run tools/make_assets.py to compose the store and README images.

    python tools/screenshots.py
"""
import os
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tests'))

from cdp import Browser, FixtureServer  # noqa: E402
import extension  # noqa: E402

DOCS = os.path.join(ROOT, 'docs')
OUT = os.path.join(ROOT, 'tests', 'output')
DEMO_HOST = 'kestrel-roasters.test'

# (page, panel, lang, theme)
SHOTS = [
    ('/good.html', 'overview', 'en', 'light'),
    ('/good.html', 'overview', 'en', 'dark'),
    ('/good.html', 'overview', 'tr', 'light'),
    ('/good.html', 'overview', 'tr', 'dark'),
    ('/good.html', 'schema', 'en', 'dark'),
    ('/good.html', 'social', 'en', 'light'),
    ('/good.html', 'links', 'tr', 'dark'),
    ('/good.html', 'images', 'en', 'light'),
    ('/good.html', 'indexability', 'en', 'light'),
    ('/broken-headings.html', 'headings', 'en', 'light'),
    ('/bad-schema.html', 'schema', 'tr', 'light'),
    ('/private/secret.html', 'indexability', 'tr', 'dark'),
]
PAGES = ['/good.html', '/broken-headings.html', '/bad-schema.html', '/private/secret.html']


def main():
    os.makedirs(DOCS, exist_ok=True)
    os.makedirs(OUT, exist_ok=True)
    server = FixtureServer(8765)
    ext_dir = extension.make_test_copy()
    browser = None
    try:
        # Show the demo shop under a reserved .test domain instead of 127.0.0.1.
        rules = '--host-resolver-rules=MAP %s 127.0.0.1:%d' % (DEMO_HOST, server.port)
        browser = Browser(extension_dir=ext_dir, extra_args=[rules, '--disable-features=HttpsUpgrades'])
        ext_id = browser.extension_id
        print('extension id', ext_id)
        page = browser.new_tab()
        page.set_viewport(1280, 800, 1, dark=False)
        popup = browser.new_tab()
        popup.navigate('chrome-extension://%s/popup.html' % ext_id)

        def tab_id(url):
            tabs = popup.evaluate('chrome.tabs.query({}).then(t => t.map(x => ({id: x.id, url: x.url || ""})))')
            return [t['id'] for t in tabs if t['url'] == url][0]

        page_tab_id = None
        current = None
        for path, panel, lang, theme in SHOTS:
            url = 'http://%s%s' % (DEMO_HOST, path)
            if current != path:
                page.navigate(url)
                time.sleep(0.4)
                name = path.strip('/').replace('/', '-').replace('.html', '')
                page.screenshot(os.path.join(OUT, 'page-%s.png' % name))
                page_tab_id = tab_id(url)
                current = path
            popup.set_viewport(420, 600, 2, dark=(theme == 'dark'))
            popup.navigate('chrome-extension://%s/popup.html?tab=%d&lang=%s&panel=%s' % (ext_id, page_tab_id, lang, panel))
            popup.wait_for('!!document.querySelector(".panel")', timeout=20)
            # Let preview images decode before capturing.
            popup.wait_for('[...document.images].every(i => i.complete)', timeout=10)
            time.sleep(0.3)
            out = os.path.join(DOCS, 'popup-%s-%s-%s%s.png' % (
                panel, lang, theme, '' if path == '/good.html' else '-' + path.strip('/').split('/')[-1].replace('.html', '')))
            popup.screenshot(out)
            print(os.path.relpath(out, ROOT))
    finally:
        if browser:
            browser.close()
        server.stop()


if __name__ == '__main__':
    main()
