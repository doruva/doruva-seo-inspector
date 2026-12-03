"""Helpers to load the unpacked extension in headless Chrome for tests.

The popup normally works on the active tab through the activeTab
permission, which is granted when the user clicks the toolbar button. A
headless browser has no toolbar, so the tests load a temporary copy of the
extension whose manifest also has host_permissions for all URLs. That copy
lives in a temp folder and is never packaged; the shipped manifest is not
changed.

Branded Chrome no longer honours --load-extension (since version 137), so
cdp.Browser loads the copy with the DevTools command Extensions.loadUnpacked
over a --remote-debugging-pipe connection.
"""
import json
import os
import shutil
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHIP = ['manifest.json', 'popup.html', 'LICENSE', 'src', 'styles', 'icons', '_locales']


def make_test_copy():
    dest = os.path.join(tempfile.mkdtemp(prefix='dsi-ext-'), 'doruva-seo-inspector')
    os.makedirs(dest)
    for entry in SHIP:
        src = os.path.join(ROOT, entry)
        if os.path.isdir(src):
            shutil.copytree(src, os.path.join(dest, entry))
        else:
            shutil.copy2(src, os.path.join(dest, entry))
    mpath = os.path.join(dest, 'manifest.json')
    with open(mpath, encoding='utf-8') as f:
        m = json.load(f)
    m['host_permissions'] = ['<all_urls>']
    with open(mpath, 'w', encoding='utf-8') as f:
        json.dump(m, f, indent=2)
    return dest
