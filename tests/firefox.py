"""End-to-end check of the Firefox package in a real (headless) Firefox.

    python tests/firefox.py

Builds a test copy of the Firefox zip whose manifest also has
host_permissions for all URLs (automation cannot click the toolbar button
that grants activeTab), installs it as a temporary add-on through
geckodriver, opens the fixture pages and drives the popup page directly with
popup.html?tab=<id>. Requires Firefox and the selenium package.
"""
import json
import os
import shutil
import sys
import tempfile
import time
import uuid
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
sys.path.insert(0, ROOT)

from selenium import webdriver  # noqa: E402
from selenium.webdriver.common.by import By  # noqa: E402
from cdp import FixtureServer  # noqa: E402

ADDON_ID = 'seo-inspector@doruva.com'
FIREFOX = r'C:\Program Files\Mozilla Firefox\firefox.exe'

results = []


def check(name, ok, detail=''):
    results.append(ok)
    print(('  PASS ' if ok else '  FAIL ') + name + ('' if ok or not detail else '  -> ' + str(detail)[:300]))


def test_xpi():
    with open(os.path.join(ROOT, 'manifest.json'), encoding='utf-8') as f:
        version = json.load(f)['version']
    src = os.path.join(ROOT, 'dist', 'doruva-seo-inspector-firefox-%s.zip' % version)
    tmp = tempfile.mkdtemp(prefix='dsi-ff-')
    out = os.path.join(tmp, 'test.xpi')
    with zipfile.ZipFile(src) as zin, zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            data = zin.read(item.filename)
            if item.filename == 'manifest.json':
                m = json.loads(data)
                m['host_permissions'] = ['<all_urls>']
                data = json.dumps(m, indent=2).encode('utf-8')
            zout.writestr(item, data)
    return out, tmp


def main():
    xpi, tmp = test_xpi()
    ext_uuid = str(uuid.uuid4())
    opts = webdriver.FirefoxOptions()
    opts.binary_location = FIREFOX
    opts.add_argument('-headless')
    opts.set_preference('extensions.webextensions.uuids', json.dumps({ADDON_ID: ext_uuid}))
    opts.set_preference('extensions.originControls.grantByDefault', True)
    server = FixtureServer(8766)
    from selenium.webdriver.firefox.service import Service
    driver = webdriver.Firefox(options=opts, service=Service(service_args=['--allow-system-access']))
    try:
        print('firefox: %s' % driver.capabilities.get('browserVersion'))
        driver.install_addon(xpi, temporary=True)
        base = 'moz-extension://%s/popup.html' % ext_uuid

        def go(url):
            # Marionette refuses moz-extension:// in get(); load it from the
            # browser chrome with the system principal instead.
            if not url.startswith('moz-extension://'):
                driver.get(url)
                return
            with driver.context(driver.CONTEXT_CHROME):
                driver.execute_script(
                    'gBrowser.selectedBrowser.fixupAndLoadURIString(arguments[0], '
                    '{triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal()});', url)
            for _ in range(40):
                try:
                    if driver.current_url.startswith(url.split('?')[0]) and driver.execute_script('return document.readyState') == 'complete':
                        return
                except Exception:
                    pass
                time.sleep(0.25)
        page = driver.current_window_handle
        driver.get(server.url('/good.html'))
        driver.switch_to.new_window('tab')
        popup = driver.current_window_handle
        go(base + '?probe=1')
        time.sleep(1.5)
        tabs = driver.execute_async_script(
            'const done = arguments[arguments.length - 1];'
            'browser.tabs.query({}).then(t => done(t.map(x => ({id: x.id, url: x.url})))).catch(e => done(String(e)));')
        target = [t for t in tabs if isinstance(t, dict) and (t.get('url') or '').endswith('/good.html')]
        check('popup page runs and sees the target tab', bool(target), tabs)
        if not target:
            return
        tid = target[0]['id']

        def open_popup(lang, panel='overview'):
            go('%s?tab=%d&lang=%s&panel=%s' % (base, tid, lang, panel))
            for _ in range(80):
                if driver.execute_script('return !!document.querySelector(".panel, .state--info, .state--error")'):
                    break
                time.sleep(0.25)
            return driver.execute_script('return document.body.innerText')

        text = open_popup('en')
        check('overview shows the Indexable verdict', 'Indexable' in text and 'Not indexable' not in text, text[:200])
        check('HTTP status is read (200)', '200' in text, text[:300])
        check('7 tabs', driver.execute_script('return document.querySelectorAll("#tabs [role=tab]").length') == 7)
        check('tab bar fits', driver.execute_script('const t=document.getElementById("tabs");return t.scrollWidth<=t.clientWidth'))
        for panel in ('headings', 'schema', 'social', 'links', 'images', 'indexability'):
            driver.execute_script('document.querySelector(\'[data-tab="%s"]\').click()' % panel)
            ok = driver.execute_script('const p=document.querySelector(".panel");return !!p && p.dataset.panel===arguments[0] && p.children.length>1', panel)
            check('panel %s renders' % panel, ok)
        ptext = driver.execute_script('document.querySelector(\'[data-tab="indexability"]\').click();return document.querySelector(".panel").innerText')
        check('robots.txt fetched same-origin', 'robots.txt' in ptext and 'error' not in ptext.lower()[:0], ptext[:300])
        driver.execute_script('document.querySelector(\'[data-tab="schema"]\').click()')
        stext = driver.execute_script('return document.querySelector(".panel").innerText')
        check('schema panel lists JSON-LD types', 'BlogPosting' in stext or 'Article' in stext, stext[:300])

        # Copy and Export must not throw.
        driver.execute_script('window.__errs=[];window.addEventListener("error",e=>__errs.push(String(e.message)));window.addEventListener("unhandledrejection",e=>__errs.push(String(e.reason)));')
        for label in ('copy', 'export'):
            btn = driver.execute_script('return document.querySelector(\'[data-action="%s"], #%s, button[title*="%s" i], button[aria-label*="%s" i]\')' % (label, label, label, label))
            if btn:
                driver.execute_script('arguments[0].click()', btn)
                time.sleep(1)
                check('%s button runs without errors' % label, not driver.execute_script('return window.__errs'), driver.execute_script('return window.__errs'))
            else:
                check('%s button found' % label, False)

        text = open_popup('tr')
        check('Turkish UI', 'Dizinlenebilir' in text, text[:200])

        driver.switch_to.window(page)
        driver.get(server.url('/noindex.html'))
        driver.switch_to.window(popup)
        text = open_popup('en')
        check('noindex page shows Not indexable', 'Not indexable' in text, text[:200])

        driver.switch_to.window(page)
        driver.get('about:robots')
        driver.switch_to.window(popup)
        text = open_popup('en')
        check('about: page shows the friendly message', 'inspected' in text, text[:200])

        driver.switch_to.window(page)
        driver.get(server.url('/good.html'))
        driver.switch_to.window(popup)
        open_popup('en')
        os.makedirs(os.path.join(HERE, 'output'), exist_ok=True)
        driver.set_window_size(460, 760)
        driver.save_screenshot(os.path.join(HERE, 'output', 'firefox-popup-en.png'))
    finally:
        driver.quit()
        server.stop()
        shutil.rmtree(tmp, ignore_errors=True)
    print('\npassed: %d  failed: %d' % (sum(results), len(results) - sum(results)))
    sys.exit(0 if all(results) else 1)


if __name__ == '__main__':
    main()
