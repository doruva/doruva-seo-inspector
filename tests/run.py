"""Test runner.

    python tests/run.py               everything (static checks, fixtures,
                                      performance, real sites, extension)
    python tests/run.py --offline     skip the public websites
    python tests/run.py --no-extension  skip loading the unpacked extension

Starts the fixture server and headless Chrome, injects src/collector.js into
each page through an isolated world (as scripting.executeScript does),
analyses the result with src/analyze.js inside a local page and asserts on
the output.
"""
import json
import os
import statistics
import sys
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
sys.path.insert(0, ROOT)

from cdp import Browser, FixtureServer, collector_source, CDPError  # noqa: E402
from validate import validate  # noqa: E402
from build import load_manifest, firefox_manifest  # noqa: E402
import extension  # noqa: E402

OUT = os.path.join(HERE, 'output')
REAL_SITES = ['https://wordpress.org/', 'https://developer.mozilla.org/en-US/']


class Results:
    def __init__(self):
        self.passed = 0
        self.failed = []
        self.skipped = []
        self.section = ''

    def start(self, name):
        self.section = name
        print('\n== %s' % name)

    def check(self, name, cond, detail=''):
        if cond:
            self.passed += 1
            print('  ok   %s' % name)
        else:
            self.failed.append('%s: %s %s' % (self.section, name, detail))
            print('  FAIL %s %s' % (name, detail))

    def skip(self, name, why):
        self.skipped.append('%s: %s (%s)' % (self.section, name, why))
        print('  skip %s (%s)' % (name, why))


R = Results()


# ----------------------------------------------------------------- helpers --

def collect(tab, url, network=True, navigate=True):
    if navigate:
        tab.navigate(url)
    ctx = tab.isolated_world()
    src = collector_source(ROOT)
    expr = '(async () => { %s\n return await collectPage(%s); })()' % (src, json.dumps({'network': network}))
    return tab.evaluate(expr, context_id=ctx)


def analyze(lab, report):
    expr = '''(async () => {
      const m = await import(location.origin + '/__ext/src/analyze.js');
      const c = document.createElement('canvas').getContext('2d');
      const measure = (t, f) => { c.font = f; return c.measureText(t).width; };
      return m.analyze(%s, measure);
    })()''' % json.dumps(report)
    return lab.evaluate(expr)


def issue_keys(a, level=None):
    return [i['key'] for i in a['issues'] if level is None or i['level'] == level]


def reason_keys(a):
    return [r['key'] for r in a['verdict']['reasons']]


def save(name, data):
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, name + '.json'), 'w', encoding='utf-8') as f:
        json.dump(data, f, indent=2, ensure_ascii=False)


# ------------------------------------------------------------------- tests --

def test_static():
    R.start('Static validation (manifests, locales, sources)')
    chrome = load_manifest()
    problems = validate(ROOT, {'chrome': chrome, 'firefox': firefox_manifest(chrome)})
    R.check('chrome + firefox manifests, icons, locales, security scan', not problems, '; '.join(problems))
    en = json.load(open(os.path.join(ROOT, '_locales', 'en', 'messages.json'), encoding='utf-8'))
    tr = json.load(open(os.path.join(ROOT, '_locales', 'tr', 'messages.json'), encoding='utf-8'))
    R.check('en and tr have the same %d keys' % len(en), set(en) == set(tr))
    same = [k for k in en if en[k]['message'] == tr[k]['message'] and not k.startswith('ext')]
    print('       (%d strings are identical in both languages: technical terms such as %s)' % (len(same), ', '.join(same[:6])))


def test_robots(lab):
    R.start('robots.txt matching (RFC 9309 / Google semantics)')
    cases = [
        ([('allow', '/p'), ('disallow', '/')], '/page', True),
        ([('allow', '/folder'), ('disallow', '/folder')], '/folder/page', True),
        ([('allow', '/page'), ('disallow', '/*.htm')], '/page.htm', False),
        ([('allow', '/$'), ('disallow', '/')], '/', True),
        ([('allow', '/$'), ('disallow', '/')], '/page.htm', False),
        ([('disallow', '/fish*')], '/fish.html', False),
        ([('disallow', '/fish*')], '/Fish.asp', True),
        ([('disallow', '/fish')], '/fishheads/yummy.html', False),
        ([('disallow', '/fish/')], '/fish', True),
        ([('disallow', '/fish/')], '/fish/salmon.htm', False),
        ([('disallow', '/*.php$')], '/filename.php', False),
        ([('disallow', '/*.php$')], '/filename.php?parameters', True),
        ([('disallow', '/*.php$')], '/folder/filename.php', False),
        ([('disallow', '/*.php')], '/index?f=filename.php', False),
        ([('disallow', '')], '/anything', True),
        ([('disallow', '/*?')], '/page?x=1', False),
        ([('disallow', '/*?')], '/page', True),
        ([('disallow', '/a/*/c$')], '/a/b/c', False),
        ([('disallow', '/a/*/c$')], '/a/b/c/d', True),
        ([('disallow', '/a/*/c$')], '/a/b/x/c', False),
        ([('disallow', '/café')], '/caf%C3%A9/menu', False),
        ([('disallow', '/private/'), ('allow', '/private/open-*.html$')], '/private/open-day.html', True),
        ([('disallow', '/private/'), ('allow', '/private/open-*.html$')], '/private/open-day.html?x=1', False),
        ([('disallow', '/private/'), ('allow', '/private/open-*.html$')], '/private/secret.html', False),
        ([('disallow', '/'), ('allow', '/*$')], '/x', True),
    ]
    payload = [[[{'type': t, 'path': p, 'line': i} for i, (t, p) in enumerate(rules)], path] for rules, path, _ in cases]
    got = lab.evaluate('''(async () => {
      const m = await import(location.origin + '/__ext/src/robots.js');
      return %s.map(([rules, path]) => m.evaluate(rules, path).allowed);
    })()''' % json.dumps(payload))
    for (rules, path, want), res in zip(cases, got):
        desc = ' + '.join('%s:%s' % r for r in rules)
        R.check('%-48s %-30s -> %s' % (desc, path, 'allow' if want else 'block'), res == want, '(got %s)' % res)

    text = open(os.path.join(HERE, 'fixtures', 'robots.txt'), encoding='utf-8').read()
    res = lab.evaluate('''(async () => {
      const m = await import(location.origin + '/__ext/src/robots.js');
      const p = m.parseRobots(%s);
      return {
        groups: p.groups.length,
        sitemaps: p.sitemaps,
        google: m.rulesFor(p, 'googlebot').token,
        image: m.rulesFor(p, 'googlebot-image').token,
        news: m.rulesFor(p, 'googlebot-news').token,
        bing: m.rulesFor(p, 'bingbot').token,
        r404: m.checkRobots({status: 404, text: ''}, '/x'),
        r503: m.checkRobots({status: 503, text: ''}, '/x'),
        empty: m.checkRobots({status: 200, text: ''}, '/x'),
      };
    })()''' % json.dumps(text))
    R.check('fixture robots.txt parsed into 2 groups', res['groups'] == 2, res['groups'])
    R.check('Googlebot uses its own group', res['google'] == 'googlebot', res['google'])
    R.check('Googlebot-Image matched in a multi-agent group', res['image'] == 'googlebot-image', res['image'])
    R.check('Googlebot-News falls back to the Googlebot group', res['news'] == 'googlebot', res['news'])
    R.check('Bingbot falls back to *', res['bing'] == '*', res['bing'])
    R.check('Sitemap line collected', len(res['sitemaps']) == 1)
    R.check('404 robots.txt = allow all', res['r404']['state'] == 'missing' and all(a['allowed'] for a in res['r404']['agents']))
    R.check('503 robots.txt = disallow all', res['r503']['state'] == 'server-error' and not any(a['allowed'] for a in res['r503']['agents']))
    R.check('empty robots.txt = allow all', all(a['allowed'] for a in res['empty']['agents']))

    d = lab.evaluate('''(async () => {
      const m = await import(location.origin + '/__ext/src/analyze.js');
      return [
        m.parseDirectives('googlebot: noindex, nofollow'),
        m.parseDirectives('max-snippet:20, NOINDEX'),
        m.parseDirectives('bingbot: noarchive, googlebot: none'),
      ];
    })()''')
    R.check('X-Robots-Tag with user-agent prefix', d[0]['byAgent'].get('googlebot') == ['noindex', 'nofollow'] and d[0]['all'] == [], d[0])
    R.check('value directives are not taken as user agents', d[1]['all'] == ['max-snippet:20', 'noindex'], d[1])
    R.check('several agents in one header', d[2]['byAgent'].get('googlebot') == ['none'] and d[2]['byAgent'].get('bingbot') == ['noarchive'], d[2])

    ai = lab.evaluate('''(async () => {
      const r = await import(location.origin + '/__ext/src/robots.js');
      const a = await import(location.origin + '/__ext/src/analyze.js');
      const training = 'User-agent: *\\nAllow: /\\n\\n' + r.AI_TRAINING_BOTS.map((b) => 'User-agent: ' + b).join('\\n') + '\\nDisallow: /\\n';
      return {
        open: r.checkAiCrawlers({status: 200, text: 'User-agent: *\\nDisallow: /private/\\n'}, '/'),
        training: r.checkAiCrawlers({status: 200, text: training}, '/'),
        claude: r.checkAiCrawlers({status: 200, text: 'User-agent: Claude\\nDisallow: /\\n'}, '/'),
        r404: r.checkAiCrawlers({status: 404, text: ''}, '/'),
        llms: a.analyzeLlms({status: 200, url: 'https://x.test/llms.txt', text: '# X\\n\\n> Sum\\n\\n## Pages\\n\\n- [A](https://x.test/a): a\\n- [B](https://x.test/b)\\n'}),
        soft404: a.analyzeLlms({status: 200, url: 'https://x.test/llms.txt', text: '<!doctype html><p>404</p>'}),
        none: a.analyzeLlms({status: 404, url: 'https://x.test/llms.txt', text: null}),
      };
    })()''')
    R.check('AI crawlers: nothing blocked by a * group', not ai['open']['blockedAnswer'] and not ai['open']['blockedTraining'], ai['open'])
    R.check('AI crawlers: training blocked, answer allowed', len(ai['training']['blockedTraining']) == 9 and not ai['training']['blockedAnswer'], ai['training'])
    R.check('AI crawlers: Claude-User / Claude-SearchBot obey a "Claude" group', {'Claude-SearchBot', 'Claude-User'} <= set(ai['claude']['blockedAnswer']), ai['claude'])
    R.check('AI crawlers: 404 robots.txt allows all', ai['r404']['state'] == 'missing' and not ai['r404']['blockedAnswer'])
    R.check('llms.txt parsed: title, 2 links, 1 section', ai['llms']['state'] == 'ok' and ai['llms']['title'] == 'X' and ai['llms']['links'] == 2 and ai['llms']['sections'] == 1 and not ai['llms']['problem'], ai['llms'])
    R.check('llms.txt HTML soft-404 is not an llms.txt', ai['soft404']['state'] == 'missing' and ai['soft404']['problem'] == 'html', ai['soft404'])
    R.check('llms.txt 404 = missing', ai['none']['state'] == 'missing', ai['none'])


def test_fixtures(browser, server, lab):
    R.start('Fixture pages')
    tab = browser.new_tab()
    timings = []
    try:
        # Good page.
        r = collect(tab, server.url('/good.html'))
        a = analyze(lab, r)
        save('good', {'report': r, 'analysis': a})
        timings.append(r['timing']['domMs'])
        R.check('good: indexable', a['verdict']['indexable'], reason_keys(a))
        R.check('good: HTTP 200 from navigation timing', r['http']['status'] == 200 and r['http']['statusSource'] == 'navigation', r['http'])
        R.check('good: X-Robots-Tag read from same-origin HEAD', r['http']['xRobotsTag'] == 'max-image-preview:large', r['http'].get('xRobotsTag'))
        R.check('good: canonical self', a['canonical']['status'] == 'self', a['canonical'])
        R.check('good: title measured (0 < px <= 580)', 0 < a['title']['px'] <= 580, a['title'])
        R.check('good: description measured (0 < px)', a['description']['px'] > 0 and a['description']['chars'] > 100, a['description'])
        R.check('good: one H1, no skips', r['headings']['counts'][0] == 1 and 'issue_heading_skips' not in issue_keys(a))
        R.check('good: language and viewport', r['head']['lang'] == 'en' and r['head']['viewport'])
        R.check('good: word count > 400', r['text']['words'] > 400, r['text'])
        types = set(a['schema']['typeCounts'])
        R.check('good: @graph expanded', {'Organization', 'WebSite', 'BlogPosting', 'BreadcrumbList', 'FAQPage'} <= types, types)
        R.check('good: schema has no errors', a['schema']['errors'] == 0, [b['issues'] for b in a['schema']['blocks']])
        R.check('good: Open Graph complete', not a['social']['missingOg'], a['social']['missingOg'])
        R.check('good: twitter card', r['social']['twitter'].get('twitter:card') == 'summary_large_image')
        R.check('good: 3 hreflang, consistent', len(r['hreflang']) == 3 and not [k for k in issue_keys(a) if k.startswith('issue_hreflang') and k != 'issue_hreflang_ok'])
        L = r['links']
        R.check('good: link counts', L['external'] == 3 and L['sponsored'] == 1 and L['ugc'] == 1 and L['nofollow'] == 1 and L['internal'] >= 10, {k: L[k] for k in ('total', 'internal', 'external', 'nofollow', 'sponsored', 'ugc')})
        I = r['images']
        R.check('good: images (4, no missing alt, 2 lazy)', I['total'] == 4 and I['missingAlt'] == 0 and I['lazy'] == 2 and I['missingDims'] == 0, {k: I[k] for k in ('total', 'missingAlt', 'lazy', 'missingDims')})
        R.check('good: intrinsic sizes read', any(i['naturalWidth'] == 1200 for i in I['items']))
        R.check('good: robots.txt allows Googlebot, sitemap found', a['robotsTxt']['state'] == 'ok' and all(x['allowed'] for x in a['robotsTxt']['agents']) and len(a['robotsTxt']['sitemaps']) == 1)
        R.check('good: llms.txt found with 2 links', a['ai']['llms']['state'] == 'ok' and a['ai']['llms']['links'] == 2, a['ai']['llms'])
        R.check('good: no errors in summary', a['summary']['errors'] == 0, [i for i in a['issues'] if i['level'] == 'error'])
        print('       summary: %s' % a['summary'])

        # noindex
        r = collect(tab, server.url('/noindex.html'))
        a = analyze(lab, r)
        save('noindex', {'report': r, 'analysis': a})
        timings.append(r['timing']['domMs'])
        R.check('noindex: not indexable', not a['verdict']['indexable'])
        R.check('noindex: reason is meta robots', reason_keys(a) == ['reason_noindex_meta'], reason_keys(a))
        R.check('noindex: nofollow noted', any(n['key'] == 'note_nofollow' for n in a['verdict']['notes']))

        # header noindex
        r = collect(tab, server.url('/header-noindex.html'))
        a = analyze(lab, r)
        R.check('header-noindex: X-Robots-Tag captured', 'noindex' in (r['http']['xRobotsTag'] or ''), r['http'])
        R.check('header-noindex: reason is header', reason_keys(a) == ['reason_noindex_header'], reason_keys(a))

        # bad schema
        r = collect(tab, server.url('/bad-schema.html'))
        a = analyze(lab, r)
        save('bad-schema', {'report': r, 'analysis': a})
        timings.append(r['timing']['domMs'])
        blocks = a['schema']['blocks']
        R.check('bad-schema: 5 JSON-LD blocks', len(blocks) == 5, len(blocks))
        R.check('bad-schema: trailing comma reported with line/column', blocks[0]['error'] and blocks[0]['error'].get('line'), blocks[0]['error'])
        R.check('bad-schema: empty block reported', blocks[4]['error'] is not None)
        msgs = [(i['key'], tuple(i['subs']), i.get('node')) for b in blocks for i in b['issues']]
        def has(key, sub, node=None):
            return any(k == key and sub in s and (node is None or node == n) for k, s, n in msgs)
        R.check('bad-schema: Product without offers', has('schema_missing_prop', 'offers', 'Product'))
        R.check('bad-schema: Article without author', has('schema_missing_prop', 'author', 'Article'))
        R.check('bad-schema: FAQPage without mainEntity', has('schema_missing_prop', 'mainEntity', 'FAQPage'))
        R.check('bad-schema: LocalBusiness subtype without address', has('schema_missing_prop', 'address', 'CafeOrCoffeeShop'))
        R.check('bad-schema: Offer without price', has('schema_missing_prop', 'offers.price'))
        R.check('bad-schema: breadcrumb item without position', has('schema_item_missing', 'position'))
        R.check('bad-schema: non-schema.org @context', any(i['key'] == 'schema_context' for i in blocks[3]['issues']))
        R.check('bad-schema: microdata counted (1 top-level, 2 items)', r['schema']['microdata']['topLevel'] == 1 and r['schema']['microdata']['items'] == 2, r['schema']['microdata'])
        R.check('bad-schema: RDFa counted', r['schema']['rdfa']['items'] == 1 and 'Review' in r['schema']['rdfa']['types'], r['schema']['rdfa'])
        print('       schema: %d errors, %d warnings' % (a['schema']['errors'], a['schema']['warnings']))

        # broken headings
        r = collect(tab, server.url('/broken-headings.html'))
        a = analyze(lab, r)
        save('broken-headings', {'report': r, 'analysis': a})
        timings.append(r['timing']['domMs'])
        keys = issue_keys(a)
        R.check('broken: multiple H1', 'issue_h1_multiple' in keys)
        skips = [o for o in a['outline'] if o['skip']]
        R.check('broken: 3 level skips (H2 first, H1->H4, H2->H5)', len(skips) == 3, [(o['level'], o['skipFrom']) for o in skips])
        R.check('broken: empty heading', 'issue_heading_empty' in keys)
        R.check('broken: heading text from image alt', any(o['text'] == 'Heading from image alt' for o in a['outline']))
        R.check('broken: missing lang, viewport, charset, description', all(k in keys for k in ('issue_lang_missing', 'issue_viewport_missing', 'issue_charset_missing', 'issue_desc_missing')))
        R.check('broken: relative canonical to another URL', a['canonical']['status'] == 'other' and a['canonical']['relative'] and 'reason_canonical_other' in reason_keys(a))
        L = r['links']
        R.check('broken: empty anchors (2) and javascript: links (1)', L['empty'] == 2 and L['js'] == 1, {k: L[k] for k in ('empty', 'js', 'fragment', 'other')})
        I = r['images']
        R.check('broken: images missing alt 1, empty alt 1, no size 4, lazy 2', (I['missingAlt'], I['emptyAlt'], I['missingDims'], I['lazy']) == (1, 1, 4, 2), (I['missingAlt'], I['emptyAlt'], I['missingDims'], I['lazy']))
        R.check('broken: data-src used for lazy image preview', any(i['src'].endswith('/img/og-cover.png') for i in I['items']))
        R.check('broken: OG incomplete', len(a['social']['missingOg']) == 4, a['social']['missingOg'])

        # robots.txt cases
        r = collect(tab, server.url('/private/secret.html'))
        a = analyze(lab, r)
        R.check('robots: /private/secret.html blocked for * and Googlebot', not any(x['allowed'] for x in a['robotsTxt']['agents']))
        R.check('robots: verdict reason robots.txt', reason_keys(a) == ['reason_robots_blocked'], reason_keys(a))
        r = collect(tab, server.url('/private/open-day.html'))
        a = analyze(lab, r)
        R.check('robots: longer Allow with * and $ wins', all(x['allowed'] for x in a['robotsTxt']['agents']) and a['verdict']['indexable'], a['robotsTxt']['agents'])
        r = collect(tab, server.url('/google-blocked.html'))
        a = analyze(lab, r)
        g = [x for x in a['robotsTxt']['agents'] if x['agent'] == 'googlebot'][0]
        s = [x for x in a['robotsTxt']['agents'] if x['agent'] == '*'][0]
        R.check('robots: Googlebot-only block', not g['allowed'] and s['allowed'] and g['rule']['line'] == 12, (g, s))
        R.check('robots: note about Googlebot-only block', any(n['key'] == 'note_robots_google_only' for n in a['verdict']['notes']))

        # status codes and redirects
        r = collect(tab, server.url('/gone.html'))
        a = analyze(lab, r)
        R.check('status: 410 is not indexable', r['http']['status'] == 410 and 'reason_status' in reason_keys(a), r['http'])
        r = collect(tab, server.url('/old-page'))
        R.check('redirect: navigation counted 1 redirect', r['http']['redirectCount'] == 1 and r['url'].endswith('/good.html'), r['http'])
    finally:
        tab.close()
    return timings


def test_performance(browser, server):
    R.start('Performance')
    tab = browser.new_tab()
    try:
        tab.navigate(server.url('/lab.html'))
        tab.evaluate('''(() => {
          const b = document.body;
          const frag = document.createDocumentFragment();
          for (let i = 0; i < 3000; i++) {
            const h = document.createElement('h' + (1 + (i % 6)));
            h.textContent = 'Section heading number ' + i;
            frag.appendChild(h);
            const p = document.createElement('p');
            p.textContent = 'Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua '.repeat(3);
            const a = document.createElement('a');
            a.href = (i % 3 ? '/page/' : 'https://ext.example.com/') + i;
            a.textContent = 'link ' + i;
            p.appendChild(a);
            const a2 = document.createElement('a');
            a2.href = '/other/' + i;
            p.appendChild(a2);
            frag.appendChild(p);
            if (i % 2 === 0) {
              const img = document.createElement('img');
              img.src = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
              if (i % 4) img.alt = 'image ' + i;
              frag.appendChild(img);
            }
          }
          b.appendChild(frag);
          return document.getElementsByTagName('*').length;
        })()''')
        n = tab.evaluate('document.getElementsByTagName("*").length', await_promise=False)
        runs = []
        r = None
        for _ in range(5):
            r = collect(tab, None, network=False, navigate=False)
            runs.append(r['timing']['domMs'])
        med = statistics.median(runs)
        print('       synthetic page: %d elements, %d links, %d images, %d headings, %d words' % (
            n, r['links']['total'], r['images']['total'], r['headings']['total'], r['text']['words']))
        print('       collector DOM time over 5 runs: median %.1f ms (min %.1f, max %.1f)' % (med, min(runs), max(runs)))
        R.check('huge page collected under 300 ms (median)', med < 300, med)
        R.check('lists capped (links <= 1500, images <= 400, headings <= 600)', len(r['links']['items']) == 1500 and len(r['images']['items']) == 400 and len(r['headings']['items']) == 600)
        size = len(json.dumps(r))
        print('       report size: %.0f KB' % (size / 1024))
        R.check('report stays under 2 MB', size < 2 * 1024 * 1024, size)
    finally:
        tab.close()
    return med


def online():
    try:
        urllib.request.urlopen(urllib.request.Request('https://wordpress.org/', method='HEAD'), timeout=8)
        return True
    except Exception as e:
        print('       network check failed: %s' % e)
        return False


def test_real_sites(browser, lab):
    R.start('Public websites')
    if not online():
        for u in REAL_SITES:
            R.skip(u, 'network unavailable')
        return []
    timings = []
    tab = browser.new_tab()
    try:
        for url in REAL_SITES:
            try:
                r = collect(tab, url)
            except CDPError as e:
                R.skip(url, str(e)[:120])
                continue
            a = analyze(lab, r)
            name = url.split('//')[1].split('/')[0]
            save('site-' + name, {'report': r, 'analysis': a})
            timings.append(r['timing']['domMs'])
            rt = r.get('robotsTxt') or {}
            print('       %s: status %s, title %r (%d px), %d headings, %d links, %d images, %d JSON-LD, robots.txt %s, verdict %s, %.1f ms DOM + %s ms network' % (
                name, r['http']['status'], (r['head']['title'] or '')[:50], a['title']['px'], r['headings']['total'], r['links']['total'],
                r['images']['total'], len(r['schema']['jsonld']), rt.get('status'),
                'indexable' if a['verdict']['indexable'] else 'NOT indexable ' + str(reason_keys(a)), r['timing']['domMs'], r['timing'].get('networkMs')))
            R.check('%s: title and language' % name, bool(r['head']['title']) and bool(r['head']['lang']))
            R.check('%s: HTTP 200' % name, r['http']['status'] == 200, r['http'])
            R.check('%s: robots.txt fetched same-origin' % name, rt.get('status') == 200 and a['robotsTxt']['state'] == 'ok', rt.get('status'))
            R.check('%s: headings and links found' % name, r['headings']['total'] > 0 and r['links']['total'] > 10)
            R.check('%s: indexable' % name, a['verdict']['indexable'], reason_keys(a))
            R.check('%s: collected under 300 ms' % name, r['timing']['domMs'] < 300, r['timing'])
    finally:
        tab.close()
    return timings


def test_extension(server):
    R.start('Unpacked extension in headless Chrome')
    ext_dir = extension.make_test_copy()
    browser = Browser(extension_dir=ext_dir)
    try:
        ext_id = browser.extension_id
        R.check('extension loaded with Extensions.loadUnpacked (id %s)' % ext_id, bool(ext_id))
        if not ext_id:
            return None
        page = browser.new_tab()
        page.navigate(server.url('/good.html'))
        popup = browser.new_tab('chrome-extension://%s/popup.html' % ext_id)
        popup.send('Log.enable')
        popup.wait_for('document.readyState === "complete"')
        tabs = popup.evaluate('chrome.tabs.query({}).then(t => t.map(x => ({id: x.id, url: x.url})))')
        target = [t for t in tabs if (t.get('url') or '').endswith('/good.html')]
        R.check('target tab found through chrome.tabs', bool(target), tabs)
        if not target:
            return None
        tid = target[0]['id']

        def open_popup(lang, panel='overview', tab_id=None):
            popup.navigate('chrome-extension://%s/popup.html?tab=%d&lang=%s&panel=%s' % (ext_id, tab_id or tid, lang, panel))
            popup.wait_for('!!document.querySelector(".panel, .state--info, .state--error")', timeout=20)

        open_popup('en')
        text = popup.evaluate('document.body.innerText', await_promise=False)
        R.check('popup (en) shows the Indexable verdict', 'Indexable' in text and 'Not indexable' not in text, text[:200])
        R.check('tab bar fits without scrolling (en)', popup.evaluate('(() => { const t = document.getElementById("tabs"); return t.scrollWidth <= t.clientWidth; })()', await_promise=False))
        R.check('popup has 7 tabs', popup.evaluate('document.querySelectorAll("#tabs [role=tab]").length', await_promise=False) == 7)
        R.check('popup title pixel meter rendered', popup.evaluate('!!document.querySelector(".meter")', await_promise=False))
        for panel in ('headings', 'schema', 'social', 'links', 'images', 'indexability'):
            popup.evaluate('document.querySelector(\'[data-tab="%s"]\').click()' % panel, await_promise=False)
            ok = popup.evaluate('document.querySelector(".panel") && document.querySelector(".panel").dataset.panel === "%s" && document.querySelector(".panel").children.length > 1' % panel, await_promise=False)
            R.check('panel %s renders' % panel, ok)
        n_rows = popup.evaluate('document.querySelector(\'[data-tab="links"]\').click(); document.querySelectorAll(".rows .row").length', await_promise=False)
        popup.evaluate('''(() => { const i = document.querySelector('.filter input'); i.value = 'cold'; i.dispatchEvent(new Event('input')); })()''', await_promise=False)
        n_filtered = popup.evaluate('document.querySelectorAll(".rows .row").length', await_promise=False)
        R.check('link filter narrows the list (%s -> %s)' % (n_rows, n_filtered), n_rows > n_filtered >= 1)

        open_popup('tr')
        text = popup.evaluate('document.body.innerText', await_promise=False)
        R.check('popup (tr) shows the Turkish verdict', 'Dizinlenebilir' in text, text[:200])
        R.check('tab bar fits without scrolling (tr)', popup.evaluate('(() => { const t = document.getElementById("tabs"); return t.scrollWidth <= t.clientWidth; })()', await_promise=False))
        keys = list(json.load(open(os.path.join(ROOT, '_locales', 'en', 'messages.json'), encoding='utf-8')))
        leftovers = popup.evaluate('''(() => { const keys = new Set(%s); const out = [];
          for (const p of ['overview', 'headings', 'schema', 'social', 'links', 'images', 'indexability']) {
            document.querySelector('[data-tab="' + p + '"]').click();
            const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
            let n; while ((n = w.nextNode())) { if (keys.has(n.nodeValue.trim())) out.push(n.nodeValue.trim()); }
          }
          return out; })()''' % json.dumps(keys), await_promise=False)
        R.check('no untranslated message keys visible', not leftovers, leftovers)

        # Not indexable page.
        page.navigate(server.url('/noindex.html'))
        open_popup('en')
        text = popup.evaluate('document.body.innerText', await_promise=False)
        R.check('popup shows Not indexable for noindex page', 'Not indexable' in text and 'noindex in meta robots' in text)

        # Pages that cannot be inspected.
        page.navigate('chrome://version')
        open_popup('en')
        text = popup.evaluate('document.body.innerText', await_promise=False)
        R.check('chrome:// page shows the friendly message', "can’t be inspected" in text, text[:200])

        errs = [e for e in popup.events if e['method'] in ('Runtime.exceptionThrown',) or (e['method'] == 'Log.entryAdded' and e['params']['entry']['level'] == 'error')]
        R.check('no script errors or CSP violations in the popup', not errs, [json.dumps(e)[:300] for e in errs[:3]])
        page.close()
        popup.close()
        return ext_id
    finally:
        browser.close()


def main():
    offline = '--offline' in sys.argv
    t0 = time.time()
    test_static()
    server = FixtureServer(8765)
    perf = None
    fixture_times = []
    site_times = []
    try:
        print('\nfixture server: %s' % server.origin)
        browser = Browser()
        print('chrome: %s' % browser.version().get('Browser'))
        try:
            lab = browser.new_tab()
            lab.navigate(server.url('/lab.html'))
            test_robots(lab)
            fixture_times = test_fixtures(browser, server, lab)
            perf = test_performance(browser, server)
            if offline:
                R.start('Public websites')
                for u in REAL_SITES:
                    R.skip(u, '--offline')
            else:
                site_times = test_real_sites(browser, lab)
            lab.close()
        finally:
            browser.close()
        if '--no-extension' not in sys.argv:
            test_extension(server)
    finally:
        server.stop()

    print('\n' + '=' * 60)
    if fixture_times:
        print('collector DOM time, fixtures: %s ms' % ', '.join('%.1f' % t for t in fixture_times))
    if site_times:
        print('collector DOM time, public sites: %s ms' % ', '.join('%.1f' % t for t in site_times))
    if perf is not None:
        print('collector DOM time, synthetic huge page (median): %.1f ms' % perf)
    print('passed: %d  failed: %d  skipped: %d  (%.1f s)' % (R.passed, len(R.failed), len(R.skipped), time.time() - t0))
    for f in R.failed:
        print('FAILED:', f)
    for s in R.skipped:
        print('SKIPPED:', s)
    sys.exit(1 if R.failed else 0)


if __name__ == '__main__':
    main()
