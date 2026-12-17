"""Static checks for the extension package.

Used by build.py and tests/run.py. Returns a list of problems (empty = ok).
Run directly to validate the working tree:  python tests/validate.py
"""
import json
import os
import re
import sys

from PIL import Image

ALLOWED_PERMISSIONS = {'activeTab', 'scripting', 'storage'}
# URLs that may appear in shipped JavaScript. Anything else is treated as a
# potential remote call and fails validation.
ALLOWED_URL_PREFIXES = (
    'http://www.w3.org/2000/svg',
    'https://search.google.com/test/rich-results',
    'https://validator.schema.org/',
    'https://chrome.google.com/webstore',
    'https://chromewebstore.google.com',
    'https://microsoftedge.microsoft.com/addons',
    'https://addons.mozilla.org',
    'https://accounts-static.cdn.mozilla.net',
    'https://schema.org/',
    'http://schema.org/',
)
FORBIDDEN_JS = [
    (r'\.innerHTML\b', 'innerHTML'),
    (r'\.outerHTML\b', 'outerHTML'),
    (r'insertAdjacentHTML', 'insertAdjacentHTML'),
    (r'document\.write', 'document.write'),
    (r'\beval\s*\(', 'eval()'),
    (r'new\s+Function\s*\(', 'new Function()'),
    (r'set(Timeout|Interval)\s*\(\s*[\'"`]', 'string timer'),
    (r'createContextualFragment', 'createContextualFragment'),
    (r'DOMParser', 'DOMParser'),
]
# Keys built at runtime from a prefix plus a fixed list of suffixes.
DYNAMIC_KEYS = {
    'links_kind_': ['all', 'internal', 'external', 'nofollow', 'problems'],
    'links_text_from_': ['alt', 'aria', 'title', 'none'],
    'links_type_': ['internal', 'external', 'fragment', 'js', 'other'],
    'images_filter_': ['all', 'missing_alt', 'empty_alt', 'missing_dims', 'lazy'],
}


def _read(path):
    with open(path, encoding='utf-8') as f:
        return f.read()


def load_locales(root):
    out = {}
    base = os.path.join(root, '_locales')
    for code in sorted(os.listdir(base)):
        p = os.path.join(base, code, 'messages.json')
        if os.path.isfile(p):
            out[code] = json.loads(_read(p))
    return out


def used_keys(root):
    keys = set()
    src = os.path.join(root, 'src')
    for name in os.listdir(src):
        if not name.endswith('.js'):
            continue
        text = _read(os.path.join(src, name))
        keys.update(re.findall(r"\bt\(\s*'([a-zA-Z0-9_]+)'", text))
        # Keys returned as data from analyze.js / robots.js.
        keys.update(re.findall(r"'((?:issue|reason|note|schema|state|canonical|robots|toast|social|images|links|heading|headings|label|value|title|desc|ai)_[a-z][a-z0-9_]*)'", text))
    html = _read(os.path.join(root, 'popup.html'))
    keys.update(re.findall(r'data-i18n(?:-title)?="([a-zA-Z0-9_]+)"', html))
    for prefix, suffixes in DYNAMIC_KEYS.items():
        keys.update(prefix + s for s in suffixes)
    # The dynamic prefixes themselves are matched by the regex above; drop them.
    keys = {k for k in keys if not k.endswith('_')}
    return keys


def check_manifest(root, target, m, locales):
    p = []
    tag = '[%s] ' % target
    try:
        json.loads(json.dumps(m))
    except Exception as e:  # pragma: no cover - defensive
        p.append(tag + 'manifest is not serialisable: %s' % e)
    for key in ('manifest_version', 'name', 'version', 'description', 'action', 'icons', 'default_locale'):
        if key not in m:
            p.append(tag + 'missing required key: ' + key)
    if m.get('manifest_version') != 3:
        p.append(tag + 'manifest_version must be 3')
    if not re.fullmatch(r'\d+(\.\d+){0,3}', str(m.get('version', ''))):
        p.append(tag + 'invalid version: %r' % m.get('version'))
    perms = set(m.get('permissions', []))
    extra = perms - ALLOWED_PERMISSIONS
    if extra:
        p.append(tag + 'unexpected permissions: %s' % sorted(extra))
    for k in ('host_permissions', 'optional_host_permissions', 'content_scripts', 'content_security_policy', 'web_accessible_resources'):
        if k in m:
            p.append(tag + 'unexpected key %s (privacy/security policy)' % k)
    if 'background' in m:
        bg = m['background']
        if target == 'chrome' and 'service_worker' not in bg:
            p.append(tag + 'Chrome background needs service_worker')
        if target == 'firefox' and 'scripts' not in bg:
            p.append(tag + 'Firefox MV3 background needs scripts')
    popup = (m.get('action') or {}).get('default_popup')
    if not popup or not os.path.isfile(os.path.join(root, popup)):
        p.append(tag + 'action.default_popup missing: %r' % popup)
    for group in (m.get('icons', {}), (m.get('action') or {}).get('default_icon', {})):
        for size, path in group.items():
            full = os.path.join(root, path)
            if not os.path.isfile(full):
                p.append(tag + 'icon not found: ' + path)
                continue
            with Image.open(full) as im:
                if im.size != (int(size), int(size)):
                    p.append(tag + 'icon %s is %sx%s, expected %s' % (path, im.size[0], im.size[1], size))
    # __MSG_ references.
    dl = m.get('default_locale')
    if dl and dl not in locales:
        p.append(tag + 'default_locale %s has no messages.json' % dl)
    for ref in re.findall(r'__MSG_([A-Za-z0-9_@]+)__', json.dumps(m)):
        for code, msgs in locales.items():
            if ref not in msgs:
                p.append(tag + '__MSG_%s__ missing in %s' % (ref, code))
    for code, msgs in locales.items():
        d = msgs.get('extDescription', {}).get('message', '')
        if len(d) > 132:
            p.append(tag + 'extDescription in %s is %d chars (max 132)' % (code, len(d)))
        n = msgs.get('extName', {}).get('message', '')
        if len(n) > 75:
            p.append(tag + 'extName in %s too long' % code)
    if target == 'firefox':
        g = (m.get('browser_specific_settings') or {}).get('gecko') or {}
        if not g.get('id'):
            p.append(tag + 'gecko.id missing')
        v = g.get('strict_min_version', '0')
        if int(v.split('.')[0]) < 115:
            p.append(tag + 'strict_min_version below 115')
        dcp = g.get('data_collection_permissions')
        if not dcp or dcp.get('required') != ['none']:
            p.append(tag + 'data_collection_permissions must declare none')
        if 'minimum_chrome_version' in m:
            p.append(tag + 'minimum_chrome_version should not ship to Firefox')
    return p


def check_locales(root, locales):
    p = []
    if 'en' not in locales or 'tr' not in locales:
        p.append('locales en and tr are required')
        return p
    ref = set(locales['en'])
    for code, msgs in locales.items():
        keys = set(msgs)
        if keys != ref:
            p.append('locale %s differs from en: missing %s, extra %s' % (code, sorted(ref - keys)[:10], sorted(keys - ref)[:10]))
        for k, v in msgs.items():
            if not isinstance(v, dict) or not isinstance(v.get('message'), str) or not v['message'].strip():
                p.append('locale %s key %s has no message' % (code, k))
                continue
            if '$' in v['message']:
                p.append('locale %s key %s uses $ (use {1} substitutions)' % (code, k))
            if code != 'en' and k in locales['en']:
                a = sorted(set(re.findall(r'\{\d\}', locales['en'][k]['message'])))
                b = sorted(set(re.findall(r'\{\d\}', v['message'])))
                if a != b:
                    p.append('locale %s key %s substitutions %s != en %s' % (code, k, b, a))
    used = used_keys(root)
    for k in sorted(used - ref):
        p.append('i18n key used in code but not defined: ' + k)
    unused = sorted(ref - used - {'extName', 'extDescription', 'extActionTitle'})
    if unused:
        p.append('unused i18n keys: %s' % unused)
    return p


def check_sources(root):
    p = []
    for base in ('src', 'styles'):
        for name in sorted(os.listdir(os.path.join(root, base))):
            path = os.path.join(root, base, name)
            text = _read(path)
            rel = base + '/' + name
            if name.endswith('.js'):
                for pat, label in FORBIDDEN_JS:
                    if re.search(pat, text):
                        p.append('%s uses %s' % (rel, label))
            for url in re.findall(r'https?://[^\s\'"`)\\]+', text):
                if not url.startswith(ALLOWED_URL_PREFIXES):
                    p.append('%s references external URL %s' % (rel, url))
            if name.endswith('.css') and re.search(r'@import|url\(\s*[\'"]?https?:', text):
                p.append('%s loads remote CSS resources' % rel)
    html = _read(os.path.join(root, 'popup.html'))
    if re.search(r'(src|href)="https?:', html):
        p.append('popup.html loads a remote resource')
    if re.search(r'<script(?![^>]*\bsrc=)[^>]*>', html):
        p.append('popup.html has an inline script (blocked by the MV3 CSP)')
    if re.search(r'\son[a-z]+="', html):
        p.append('popup.html has inline event handlers')
    return p


def validate(root, manifests):
    locales = load_locales(root)
    problems = []
    for target, m in manifests.items():
        problems += check_manifest(root, target, m, locales)
    problems += check_locales(root, locales)
    problems += check_sources(root)
    return problems


if __name__ == '__main__':
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    sys.path.insert(0, here)
    from build import load_manifest, firefox_manifest  # noqa: E402
    chrome = load_manifest()
    res = validate(here, {'chrome': chrome, 'firefox': firefox_manifest(chrome)})
    for r in res:
        print('-', r)
    print('OK' if not res else '%d problem(s)' % len(res))
    sys.exit(1 if res else 0)
