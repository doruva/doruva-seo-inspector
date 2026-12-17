/*
 * Doruva SEO Inspector - page collector.
 *
 * collectPage() is injected into the inspected tab with
 * scripting.executeScript({ func: collectPage }). The browser serialises the
 * function source, so it must stay self-contained: no imports and no
 * references to anything outside its own body.
 *
 * It reads the DOM once, makes at most three same-origin requests (robots.txt,
 * llms.txt and the current URL) and returns plain JSON. Interpretation of the data
 * (checks, robots.txt matching, schema validation) happens in analyze.js.
 */

export async function collectPage(options) {
  const opts = Object.assign({
    network: true,
    maxLinks: 1500,
    maxImages: 400,
    maxHeadings: 600,
    maxJsonLdChars: 200000,
    maxRobotsChars: 512000,
    timeoutMs: 5000,
  }, options || {});

  const t0 = performance.now();
  const doc = document;
  const loc = window.location;

  const clean = (s, max) => {
    if (s == null) return '';
    let out = String(s).replace(/\s+/g, ' ').trim();
    if (max && out.length > max) out = out.slice(0, max) + '…';
    return out;
  };
  const attr = (el, name) => (el && el.hasAttribute(name) ? el.getAttribute(name) : null);

  const report = {
    schemaVersion: 1,
    collectedAt: new Date().toISOString(),
    url: loc.href,
    origin: loc.origin,
    protocol: loc.protocol,
    host: loc.host,
    path: loc.pathname + loc.search,
    contentType: doc.contentType || '',
  };

  // Non-HTML documents (PDF viewer, images, plain text) have nothing useful to inspect.
  if (!/html|xml/i.test(report.contentType)) {
    report.unsupported = 'content-type';
    return report;
  }

  // ---------------------------------------------------------------- head ---
  const head = doc.head || doc.documentElement;
  const metas = Array.from(doc.querySelectorAll('meta'));
  const metaByName = {};
  const og = {};
  const twitter = {};
  let charset = '';
  let viewport = null;
  const robots = [];
  const botMetas = {};
  const descriptions = [];

  for (const m of metas) {
    const name = (attr(m, 'name') || '').trim().toLowerCase();
    const prop = (attr(m, 'property') || '').trim().toLowerCase();
    const content = clean(attr(m, 'content'), 2000);
    if (m.hasAttribute('charset')) charset = m.getAttribute('charset');
    const httpEquiv = (attr(m, 'http-equiv') || '').toLowerCase();
    if (httpEquiv === 'content-type' && !charset) {
      const mm = /charset=([^;\s]+)/i.exec(attr(m, 'content') || '');
      if (mm) charset = mm[1];
    }
    if (name === 'viewport') viewport = content;
    if (name === 'description') descriptions.push(content);
    if (name === 'robots') robots.push(content);
    if (name && /^(googlebot|googlebot-news|bingbot|google)$/.test(name)) {
      (botMetas[name] = botMetas[name] || []).push(content);
    }
    if (name && !(name in metaByName) && name.length < 60) metaByName[name] = content;
    const key = prop || name;
    if (key.startsWith('og:') || key.startsWith('article:') || key.startsWith('product:')) {
      if (!(key in og)) og[key] = content;
    }
    if (key.startsWith('twitter:')) {
      if (!(key in twitter)) twitter[key] = content;
    }
  }

  const titles = Array.from(doc.querySelectorAll('title')).filter((t) => !t.closest('svg'));
  report.head = {
    title: titles.length ? clean(titles[0].textContent, 1000) : null,
    titleCount: titles.length,
    descriptions,
    robots,
    botMetas,
    viewport,
    charset: charset || doc.characterSet || '',
    declaredCharset: charset || null,
    lang: attr(doc.documentElement, 'lang'),
    contentLanguage: metaByName['content-language'] || null,
    generator: metaByName.generator || null,
    keywords: metaByName.keywords || null,
    themeColor: metaByName['theme-color'] || null,
    doctype: doc.doctype ? doc.doctype.name : null,
    favicon: null,
  };

  const canonicals = [];
  const hreflang = [];
  const relLinks = Array.from(doc.querySelectorAll('link[rel]'));
  for (const l of relLinks) {
    const rel = (l.getAttribute('rel') || '').toLowerCase().split(/\s+/);
    const raw = l.getAttribute('href');
    if (rel.includes('canonical')) {
      canonicals.push({ raw: raw, href: raw != null ? l.href : null, inHead: head.contains(l) });
    }
    if (rel.includes('alternate') && l.hasAttribute('hreflang')) {
      hreflang.push({ lang: clean(l.getAttribute('hreflang'), 40), href: l.href, raw: raw });
    }
    if ((rel.includes('icon') || rel.includes('apple-touch-icon')) && !report.head.favicon) {
      report.head.favicon = l.href;
    }
    if (rel.includes('prev') || rel.includes('next')) {
      (report.head.pagination = report.head.pagination || []).push({ rel: rel.includes('prev') ? 'prev' : 'next', href: l.href });
    }
    if (hreflang.length > 300) break;
  }
  report.canonical = canonicals.slice(0, 10);
  report.hreflang = hreflang;
  report.social = { og, twitter };

  // ------------------------------------------------------------ headings ---
  const hEls = doc.querySelectorAll('h1, h2, h3, h4, h5, h6');
  const headings = [];
  const headingCounts = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < hEls.length; i++) {
    const el = hEls[i];
    const level = Number(el.tagName.charAt(1));
    headingCounts[level - 1]++;
    if (headings.length < opts.maxHeadings) {
      let text = clean(el.textContent, 200);
      if (!text) {
        const img = el.querySelector('img[alt]');
        if (img) text = clean(img.getAttribute('alt'), 200);
      }
      headings.push({ level, text, hidden: el.hidden || !!el.closest('[hidden],template') });
    }
  }
  report.headings = { items: headings, total: hEls.length, counts: headingCounts };

  // ---------------------------------------------------------- word count ---
  // Walk text nodes instead of reading innerText, which forces a layout pass.
  let words = 0;
  let chars = 0;
  if (doc.body) {
    const skip = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, SVG: 1, svg: 1, IFRAME: 1, CANVAS: 1, TEXTAREA: 1 };
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType === 1) return skip[node.nodeName] ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const wordRe = /[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu;
    let n;
    while ((n = walker.nextNode())) {
      const v = n.nodeValue;
      if (!v || v.length < 1) continue;
      chars += v.length;
      const m = v.match(wordRe);
      if (m) words += m.length;
      if (chars > 5000000) break;
    }
  }
  report.text = { words, chars };

  // --------------------------------------------------------------- links ---
  const pageHost = loc.hostname.replace(/^www\./i, '').toLowerCase();
  const linkEls = doc.links;
  const links = {
    total: linkEls.length,
    internal: 0, external: 0, other: 0, js: 0, fragment: 0,
    nofollow: 0, sponsored: 0, ugc: 0, empty: 0, blank: 0,
    items: [],
  };
  for (let i = 0; i < linkEls.length; i++) {
    const a = linkEls[i];
    const raw = a.getAttribute('href') || '';
    const href = a.href;
    let kind = 'other';
    const lower = raw.trim().toLowerCase();
    if (lower.startsWith('javascript:')) {
      kind = 'js';
      links.js++;
    } else if (lower.startsWith('#')) {
      kind = 'fragment';
      links.fragment++;
      links.internal++;
    } else {
      let u = null;
      try { u = new URL(href); } catch (e) { u = null; }
      if (u && (u.protocol === 'http:' || u.protocol === 'https:')) {
        const h = u.hostname.replace(/^www\./i, '').toLowerCase();
        if (h === pageHost) { kind = 'internal'; links.internal++; } else { kind = 'external'; links.external++; }
      } else {
        links.other++;
      }
    }
    const relAttr = (a.getAttribute('rel') || '').toLowerCase();
    const rel = relAttr ? relAttr.split(/\s+/).filter(Boolean) : [];
    if (rel.includes('nofollow')) links.nofollow++;
    if (rel.includes('sponsored')) links.sponsored++;
    if (rel.includes('ugc')) links.ugc++;
    if ((a.getAttribute('target') || '') === '_blank') links.blank++;

    let text = clean(a.textContent, 160);
    let textSource = 'text';
    if (!text) {
      const img = a.querySelector('img[alt]');
      const alt = img ? clean(img.getAttribute('alt'), 160) : '';
      if (alt) { text = alt; textSource = 'alt'; }
      else if (a.getAttribute('aria-label')) { text = clean(a.getAttribute('aria-label'), 160); textSource = 'aria'; }
      else if (a.getAttribute('title')) { text = clean(a.getAttribute('title'), 160); textSource = 'title'; }
      else textSource = 'none';
    }
    if (!text) links.empty++;
    if (links.items.length < opts.maxLinks) {
      links.items.push({ href: kind === 'js' ? raw.slice(0, 300) : href.slice(0, 2000), text, textSource, rel, kind });
    }
  }
  report.links = links;

  // -------------------------------------------------------------- images ---
  const imgEls = doc.images;
  const images = { total: imgEls.length, missingAlt: 0, emptyAlt: 0, missingDims: 0, lazy: 0, items: [] };
  for (let i = 0; i < imgEls.length; i++) {
    const img = imgEls[i];
    const hasAlt = img.hasAttribute('alt');
    const alt = hasAlt ? clean(img.getAttribute('alt'), 300) : null;
    if (!hasAlt) images.missingAlt++;
    else if (!alt) images.emptyAlt++;
    const wAttr = img.getAttribute('width');
    const hAttr = img.getAttribute('height');
    if (!wAttr || !hAttr) images.missingDims++;
    const loading = (img.getAttribute('loading') || '').toLowerCase();
    const lazyData = img.hasAttribute('data-src') || img.hasAttribute('data-lazy-src') || img.hasAttribute('data-srcset');
    if (loading === 'lazy' || lazyData) images.lazy++;
    if (images.items.length < opts.maxImages) {
      let src = img.currentSrc || img.src || '';
      if ((!src || src.startsWith('data:')) && lazyData) {
        const ds = img.getAttribute('data-src') || img.getAttribute('data-lazy-src');
        if (ds) { try { src = new URL(ds, loc.href).href; } catch (e) { /* keep original */ } }
      }
      images.items.push({
        src: src.length > 2000 ? src.slice(0, 2000) : src,
        alt,
        width: wAttr,
        height: hAttr,
        naturalWidth: img.complete ? img.naturalWidth : 0,
        naturalHeight: img.complete ? img.naturalHeight : 0,
        loading: loading || (lazyData ? 'data-src' : ''),
      });
    }
  }
  report.images = images;

  // ------------------------------------------------------ structured data ---
  const jsonld = [];
  const ldScripts = doc.querySelectorAll('script[type]');
  for (const s of ldScripts) {
    const type = (s.getAttribute('type') || '').trim().toLowerCase();
    if (type !== 'application/ld+json') continue;
    const text = s.textContent || '';
    jsonld.push({
      text: text.length > opts.maxJsonLdChars ? text.slice(0, opts.maxJsonLdChars) : text,
      truncated: text.length > opts.maxJsonLdChars,
      inHead: head.contains(s),
    });
    if (jsonld.length >= 50) break;
  }
  const scopes = doc.querySelectorAll('[itemscope]');
  const microTypes = {};
  let microTop = 0;
  for (const el of scopes) {
    if (el.parentElement && el.parentElement.closest('[itemscope]')) continue;
    microTop++;
    const t = (el.getAttribute('itemtype') || '(untyped)').trim().split(/\s+/)[0].replace(/^https?:\/\/schema\.org\//i, '');
    microTypes[t] = (microTypes[t] || 0) + 1;
  }
  const rdfaEls = doc.querySelectorAll('[typeof]');
  const rdfaTypes = {};
  for (const el of rdfaEls) {
    const t = (el.getAttribute('typeof') || '').trim().split(/\s+/)[0] || '(untyped)';
    rdfaTypes[t] = (rdfaTypes[t] || 0) + 1;
  }
  const rdfaProps = doc.querySelectorAll('[property]:not(meta)').length;
  report.schema = {
    jsonld,
    microdata: { items: scopes.length, topLevel: microTop, types: microTypes },
    rdfa: { items: rdfaEls.length, properties: rdfaProps, types: rdfaTypes },
  };

  report.timing = { domMs: Math.round((performance.now() - t0) * 10) / 10 };

  // ----------------------------------------------------- navigation data ---
  const nav = performance.getEntriesByType ? performance.getEntriesByType('navigation')[0] : null;
  report.http = {
    status: nav && typeof nav.responseStatus === 'number' && nav.responseStatus > 0 ? nav.responseStatus : null,
    statusSource: nav && nav.responseStatus > 0 ? 'navigation' : null,
    navigationType: nav ? nav.type : null,
    redirectCount: nav ? nav.redirectCount : 0,
    xRobotsTag: null,
    headerSource: null,
  };

  // ------------------------------------------------- same-origin requests ---
  const isHttp = loc.protocol === 'http:' || loc.protocol === 'https:';
  if (!opts.network || !isHttp) {
    report.robotsTxt = { skipped: true };
    return report;
  }

  const timed = (url, init) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs);
    return fetch(url, Object.assign({ signal: ctrl.signal, credentials: 'same-origin', cache: 'no-store' }, init))
      .finally(() => clearTimeout(timer));
  };

  const t1 = performance.now();
  const pageUrl = loc.href.split('#')[0];

  const headReq = (async () => {
    try {
      let res = await timed(pageUrl, { method: 'HEAD', redirect: 'follow' });
      let method = 'HEAD';
      if (res.status === 405 || res.status === 501) {
        res = await timed(pageUrl, { method: 'GET', redirect: 'follow' });
        method = 'GET';
        try { res.body && res.body.cancel(); } catch (e) { /* ignore */ }
      }
      report.http.fetchStatus = res.status;
      report.http.fetchMethod = method;
      report.http.redirected = res.redirected;
      report.http.finalUrl = res.url;
      report.http.xRobotsTag = res.headers.get('x-robots-tag');
      report.http.contentTypeHeader = res.headers.get('content-type');
      report.http.linkHeader = (res.headers.get('link') || '').slice(0, 2000) || null;
      report.http.headerSource = method;
      if (report.http.status == null) {
        report.http.status = res.status;
        report.http.statusSource = 'fetch';
      }
    } catch (e) {
      report.http.error = String(e && e.name === 'AbortError' ? 'timeout' : (e && e.message) || e);
    }
  })();

  const robotsUrl = loc.origin + '/robots.txt';
  const robotsReq = (async () => {
    const r = { url: robotsUrl, status: null, text: null, error: null, redirected: false };
    try {
      const res = await timed(robotsUrl, { method: 'GET', redirect: 'follow' });
      r.status = res.status;
      r.redirected = res.redirected;
      r.finalUrl = res.url;
      r.contentType = res.headers.get('content-type');
      if (res.ok) {
        const text = await res.text();
        r.size = text.length;
        r.text = text.length > opts.maxRobotsChars ? text.slice(0, opts.maxRobotsChars) : text;
        r.truncated = text.length > opts.maxRobotsChars;
      }
    } catch (e) {
      r.error = String(e && e.name === 'AbortError' ? 'timeout' : (e && e.message) || e);
    }
    report.robotsTxt = r;
  })();

  const llmsUrl = loc.origin + '/llms.txt';
  const llmsReq = (async () => {
    const r = { url: llmsUrl, status: null, text: null, error: null, contentType: null };
    try {
      const res = await timed(llmsUrl, { method: 'GET', redirect: 'follow' });
      r.status = res.status;
      r.contentType = res.headers.get('content-type');
      if (res.ok) {
        const text = await res.text();
        r.size = text.length;
        r.text = text.slice(0, 60000);
      } else {
        try { res.body && res.body.cancel(); } catch (e) { /* ignore */ }
      }
    } catch (e) {
      r.error = String(e && e.name === 'AbortError' ? 'timeout' : (e && e.message) || e);
    }
    report.llmsTxt = r;
  })();

  await Promise.all([headReq, robotsReq, llmsReq]);
  report.timing.networkMs = Math.round(performance.now() - t1);
  return report;
}
