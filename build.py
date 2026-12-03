"""Build store packages for Chrome and Firefox.

    python build.py            validate, then write dist/*.zip
    python build.py --check    validate only

The extension has no build step: the zips contain the source files as they
are in the repository. The only difference between the two packages is the
manifest. Firefox gets browser_specific_settings (add-on id, minimum version,
data collection declaration) and loses the Chrome-only keys.
"""
import copy
import json
import os
import sys
import zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
DIST = os.path.join(ROOT, 'dist')
sys.path.insert(0, os.path.join(ROOT, 'tests'))

from validate import validate  # noqa: E402

GECKO_ID = 'seo-inspector@doruva.com'
GECKO_MIN = '140.0'
CHROME_ONLY_KEYS = ('minimum_chrome_version',)

# Everything that ships. Paths are relative to ROOT; directories are walked.
INCLUDE = ['manifest.json', 'popup.html', 'LICENSE', 'src', 'styles', 'icons', '_locales']
FIXED_TIME = (2026, 1, 1, 0, 0, 0)


def load_manifest():
    with open(os.path.join(ROOT, 'manifest.json'), encoding='utf-8') as f:
        return json.load(f)


def firefox_manifest(chrome):
    m = copy.deepcopy(chrome)
    for k in CHROME_ONLY_KEYS:
        m.pop(k, None)
    m['browser_specific_settings'] = {
        'gecko': {
            'id': GECKO_ID,
            'strict_min_version': GECKO_MIN,
            'data_collection_permissions': {'required': ['none']},
        }
    }
    return m


def collect_files():
    files = []
    for entry in INCLUDE:
        path = os.path.join(ROOT, entry)
        if os.path.isdir(path):
            for base, dirs, names in os.walk(path):
                dirs.sort()
                for n in sorted(names):
                    if n.startswith('.') or n.endswith(('.pyc', '.map')):
                        continue
                    full = os.path.join(base, n)
                    files.append(os.path.relpath(full, ROOT).replace(os.sep, '/'))
        elif os.path.isfile(path):
            files.append(entry)
        else:
            raise SystemExit('missing file: ' + entry)
    return files


def write_zip(target, manifest, files):
    os.makedirs(DIST, exist_ok=True)
    out = os.path.join(DIST, 'doruva-seo-inspector-%s-%s.zip' % (target, manifest['version']))
    if os.path.exists(out):
        os.remove(out)
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for rel in files:
            info = zipfile.ZipInfo(rel, FIXED_TIME)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            if rel == 'manifest.json':
                data = (json.dumps(manifest, indent=2, ensure_ascii=False) + '\n').encode('utf-8')
            else:
                with open(os.path.join(ROOT, rel), 'rb') as f:
                    data = f.read()
            z.writestr(info, data)
    return out


def main():
    chrome = load_manifest()
    firefox = firefox_manifest(chrome)
    problems = validate(ROOT, {'chrome': chrome, 'firefox': firefox})
    if problems:
        print('Validation failed:')
        for p in problems:
            print('  -', p)
        sys.exit(1)
    print('Validation passed for chrome and firefox manifests.')
    if '--check' in sys.argv:
        return
    files = collect_files()
    for target, manifest in (('chrome', chrome), ('firefox', firefox)):
        path = write_zip(target, manifest, files)
        print('%-8s %s (%d files, %.1f KB)' % (target, os.path.relpath(path, ROOT), len(files), os.path.getsize(path) / 1024))


if __name__ == '__main__':
    main()
