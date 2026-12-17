/*
 * Popup controller: injects the collector into the active tab on open,
 * analyses the result and renders the panels.
 *
 * Query parameters (used for development and the screenshot tests only):
 *   tab=<id>    inspect this tab instead of the active one
 *   panel=<id>  open this panel first
 *   lang=en|tr  override the language for this view
 */
import { api } from './browser.js';
import { collectPage } from './collector.js';
import { analyze, TITLE_FONT, DESC_FONT } from './analyze.js';
import { initI18n, t, translateDom, formatNumber, lang } from './i18n.js';
import { h, clear, icon, jsonView, safeUrl } from './dom.js';

const VERSION = api.runtime.getManifest().version;
const PANELS = ['overview', 'headings', 'schema', 'social', 'links', 'images', 'indexability'];
const LIST_LIMIT = 200;
const IMAGE_LIMIT = 150;

const params = new URLSearchParams(location.search);
const state = {
  tab: null,
  report: null,
  analysis: null,
  panel: PANELS.includes(params.get('panel')) ? params.get('panel') : 'overview',
  linkFilter: { q: '', kind: 'all' },
  imageFilter: 'all',
  prefs: loadPrefs(),
};

const $ = (id) => document.getElementById(id);
const view = $('view');

// --------------------------------------------------------------- prefs ---

function loadPrefs() {
  const d = { lang: 'auto', images: true };
  try {
    return Object.assign(d, JSON.parse(localStorage.getItem('dsi-prefs') || '{}'));
  } catch (e) {
    return d;
  }
}

function savePrefs() {
  try {
    localStorage.setItem('dsi-prefs', JSON.stringify(state.prefs));
  } catch (e) {
    /* storage can be unavailable in private windows; preferences are optional */
  }
}

// ------------------------------------------------------------- measure ---

const canvas = document.createElement('canvas');
const ctx2d = canvas.getContext('2d');
function measure(text, font) {
  ctx2d.font = font;
  return ctx2d.measureText(text).width;
}

// ------------------------------------------------------------- helpers ---

const fmt = (n) => formatNumber(n || 0);

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.hidden = true; }, 1800);
}

function badge(text, kind) {
  return h('span', { class: 'badge badge--' + (kind || 'neutral'), text });
}

function card(title, ...body) {
  return h('section', { class: 'card' }, title ? h('h2', { class: 'card__title', text: title }) : null, ...body);
}

function kv(label, value, extra) {
  return h('div', { class: 'kv' },
    h('span', { class: 'kv__k', text: label }),
    h('span', { class: 'kv__v' + (extra && extra.mono ? ' mono' : '') }, value == null || value === '' ? h('span', { class: 'muted', text: t('value_none') }) : value));
}

function stat(label, value, kind) {
  return h('div', { class: 'stat' + (kind ? ' stat--' + kind : '') },
    h('span', { class: 'stat__v', text: typeof value === 'number' ? fmt(value) : value }),
    h('span', { class: 'stat__k', text: label }));
}

function extLink(url, label) {
  const safe = safeUrl(url);
  if (!safe) return h('span', { class: 'mono break', text: url || '' });
  return h('a', { href: safe, target: '_blank', rel: 'noopener noreferrer', class: 'link break', title: safe }, label || safe);
}

function issueRow(issue) {
  const ico = issue.level === 'error' ? 'error' : issue.level === 'warning' ? 'warn' : issue.level === 'pass' ? 'check' : 'info';
  return h('li', { class: 'issue issue--' + issue.level }, icon(ico), h('span', { text: t(issue.key, issue.subs) }));
}

function issueList(issues, opts) {
  const o = opts || {};
  const order = { error: 0, warning: 1, info: 2, pass: 3 };
  const sorted = issues.slice().sort((a, b) => order[a.level] - order[b.level]);
  const main = sorted.filter((i) => i.level !== 'pass');
  const passed = sorted.filter((i) => i.level === 'pass');
  const wrap = h('div', { class: 'issues' });
  if (main.length) wrap.appendChild(h('ul', { class: 'issue-list' }, main.map(issueRow)));
  if (passed.length) {
    if (o.passedOpen) wrap.appendChild(h('ul', { class: 'issue-list' }, passed.map(issueRow)));
    else {
      wrap.appendChild(h('details', { class: 'passed' },
        h('summary', { text: t('passed_checks', [fmt(passed.length)]) }),
        h('ul', { class: 'issue-list' }, passed.map(issueRow))));
    }
  }
  if (!main.length && !passed.length) wrap.appendChild(h('p', { class: 'muted', text: t('no_findings') }));
  return wrap;
}

function sectionIssues(section) {
  return state.analysis.issues.filter((i) => i.section === section);
}

function lengthMeter(info, warnKey) {
  const pct = info.maxPx ? Math.min(100, Math.round((info.px / info.maxPx) * 100)) : 0;
  const over = info.px > info.maxPx;
  return h('div', { class: 'meter' + (over ? ' meter--over' : '') },
    h('div', { class: 'meter__bar' }, h('span', { style: { width: pct + '%' } })),
    h('div', { class: 'meter__label' },
      h('span', { text: t('chars_count', [fmt(info.chars)]) }),
      h('span', { text: t('px_count', [fmt(info.px), fmt(info.maxPx)]) }),
      over ? h('span', { class: 'warn-text', text: t(warnKey) }) : null));
}

// ------------------------------------------------------------- verdict ---

function verdictCard(a) {
  const ok = a.verdict.indexable;
  return h('section', { class: 'verdict ' + (ok ? 'verdict--ok' : 'verdict--bad') },
    h('div', { class: 'verdict__head' },
      icon(ok ? 'check' : 'error'),
      h('div', null,
        h('strong', { text: ok ? t('verdict_indexable') : t('verdict_not_indexable') }),
        h('span', { class: 'verdict__sub', text: ok ? t('verdict_indexable_sub') : t('verdict_not_indexable_sub') }))),
    a.verdict.reasons.length ? h('ul', { class: 'verdict__list' }, a.verdict.reasons.map((r) => h('li', { text: t(r.key, r.subs) }))) : null,
    a.verdict.notes.length ? h('ul', { class: 'verdict__notes' }, a.verdict.notes.map((r) => h('li', { text: t(r.key, r.subs) }))) : null);
}

function scoreRow(summary) {
  const ring = h('div', { class: 'ring', style: { '--p': String(summary.score) } },
    h('span', { text: String(summary.score) }));
  return h('div', { class: 'score' },
    ring,
    h('div', { class: 'score__stats' },
      stat(t('summary_errors'), summary.errors, summary.errors ? 'error' : null),
      stat(t('summary_warnings'), summary.warnings, summary.warnings ? 'warning' : null),
      stat(t('summary_passed'), summary.passed, 'pass')));
}

// ------------------------------------------------------------ overview ---

function renderOverview() {
  const r = state.report;
  const a = state.analysis;
  const http = r.http || {};
  const statusVal = http.status != null
    ? h('span', null, badge(String(http.status), http.status >= 200 && http.status < 300 ? 'ok' : 'error'),
      ' ', h('span', { class: 'muted small', text: http.statusSource === 'navigation' ? t('status_source_navigation') : t('status_source_fetch') }))
    : h('span', { class: 'muted', text: t('value_unknown') });

  const canonicalBadge = {
    self: badge(t('canonical_self'), 'ok'),
    other: badge(t('canonical_other'), 'warning'),
    missing: badge(t('canonical_missing'), 'warning'),
    multiple: badge(t('canonical_multiple'), 'error'),
    invalid: badge(t('canonical_invalid'), 'error'),
  }[a.canonical.status];

  const robotsMeta = (r.head.robots || []).join(', ');

  return [
    verdictCard(a),
    scoreRow(a.summary),
    card(null,
      kv(t('label_url'), h('span', { class: 'mono break', text: r.url })),
      kv(t('label_status'), statusVal),
      kv(t('label_language'), r.head.lang || r.head.contentLanguage || '')),
    card(t('label_title'),
      r.head.title ? h('p', { class: 'snippet-title', text: r.head.title }) : h('p', { class: 'missing', text: t('value_missing') }),
      r.head.title ? lengthMeter(a.title, 'title_too_long') : null),
    card(t('label_description'),
      a.description.text ? h('p', { class: 'snippet-desc', text: a.description.text }) : h('p', { class: 'missing', text: t('value_missing') }),
      a.description.text ? lengthMeter(a.description, 'desc_too_long') : null),
    card(null,
      kv(t('label_canonical'), h('span', { class: 'stack' }, canonicalBadge, a.canonical.href ? h('span', { class: 'mono break small', text: a.canonical.href }) : null)),
      kv(t('label_meta_robots'), robotsMeta ? h('span', { class: 'mono', text: robotsMeta }) : h('span', { class: 'muted', text: t('robots_default') }))),
    h('div', { class: 'grid4' },
      stat(t('label_viewport'), r.head.viewport ? t('value_yes') : t('value_no'), r.head.viewport ? null : 'warning'),
      stat(t('label_charset'), (r.head.charset || '?').toUpperCase(), r.head.declaredCharset ? null : 'warning'),
      stat(t('label_words'), r.text.words, r.text.words < 200 ? 'warning' : null),
      stat(t('label_h1'), r.headings.counts[0], r.headings.counts[0] === 1 ? null : r.headings.counts[0] ? 'warning' : 'error')),
    card(t('label_findings'), issueList(a.issues)),
  ];
}

// ------------------------------------------------------------ headings ---

function renderHeadings() {
  const a = state.analysis;
  const counts = a.headingCounts;
  const chips = h('div', { class: 'hcounts' }, counts.map((c, i) =>
    h('div', { class: 'hcount' + (i === 0 && c !== 1 ? ' hcount--warn' : '') },
      h('span', { class: 'hcount__tag', text: 'H' + (i + 1) }), h('span', { class: 'hcount__n', text: fmt(c) }))));

  const list = h('ol', { class: 'outline' });
  const items = a.outline;
  for (const item of items) {
    const li = h('li', { class: 'outline__item lvl-' + item.level + (item.skip ? ' is-skip' : '') + (!item.text ? ' is-empty' : ''), style: { '--lvl': String(item.level - 1) } },
      h('span', { class: 'outline__tag', text: 'H' + item.level }),
      h('span', { class: 'outline__text', text: item.text || t('heading_empty') }),
      item.skip ? h('span', { class: 'outline__flag', title: t('heading_skip_hint', ['H' + (item.skipFrom || 0), 'H' + item.level]), text: t('heading_skip') }) : null);
    list.appendChild(li);
  }
  const total = state.report.headings.total;
  return [
    chips,
    card(t('label_findings'), issueList(sectionIssues('headings'), { passedOpen: true })),
    card(t('headings_outline'),
      items.length ? list : h('p', { class: 'muted', text: t('headings_none') }),
      total > items.length ? h('p', { class: 'muted small', text: t('list_capped', [fmt(items.length), fmt(total)]) }) : null),
  ];
}

// -------------------------------------------------------------- schema ---

function renderSchema() {
  const r = state.report;
  const s = state.analysis.schema;
  const isWeb = /^https?:/.test(r.url);
  const rrt = 'https://search.google.com/test/rich-results?url=' + encodeURIComponent(r.url);
  const sov = 'https://validator.schema.org/#url=' + encodeURIComponent(r.url);
  const tools = h('div', { class: 'btn-row' },
    h('button', { type: 'button', class: 'btn', disabled: !isWeb, on: { click: () => api.tabs.create({ url: rrt }) } }, icon('external'), t('schema_rich_results')),
    h('button', { type: 'button', class: 'btn', disabled: !isWeb, on: { click: () => api.tabs.create({ url: sov }) } }, icon('external'), t('schema_validator')));

  const typeChips = Object.keys(s.typeCounts).length
    ? h('div', { class: 'chips' }, Object.entries(s.typeCounts).map(([k, v]) => h('span', { class: 'chip', text: v > 1 ? `${k} ×${v}` : k })))
    : null;

  const blocks = s.blocks.map((b) => {
    const errs = b.issues.filter((i) => i.level === 'error').length;
    const warns = b.issues.filter((i) => i.level === 'warning').length;
    const status = b.error ? badge(t('schema_invalid_json'), 'error')
      : errs ? badge(t('schema_errors_n', [fmt(errs)]), 'error')
        : warns ? badge(t('schema_warnings_n', [fmt(warns)]), 'warning')
          : badge(t('schema_valid'), 'ok');
    const body = [];
    if (b.error) {
      body.push(h('p', { class: 'error-text', text: b.error.line ? t('schema_parse_at', [b.error.message, fmt(b.error.line), fmt(b.error.column)]) : b.error.message }));
      body.push(h('details', { class: 'json-wrap' }, h('summary', { text: t('schema_show_source') }), h('pre', { class: 'json', text: (b.raw || '').slice(0, 20000) })));
    } else {
      const issues = b.issues.map((i) => h('li', { class: 'issue issue--' + i.level }, icon(i.level === 'error' ? 'error' : 'warn'),
        h('span', null, i.node ? h('strong', { text: i.node + ': ' }) : null, t(i.key, i.subs))));
      if (issues.length) body.push(h('ul', { class: 'issue-list' }, issues));
      body.push(h('details', { class: 'json-wrap' }, h('summary', { text: t('schema_show_json') }), jsonView(b.data)));
    }
    return h('section', { class: 'card schema-block' },
      h('div', { class: 'schema-block__head' },
        h('span', { class: 'schema-block__n', text: '#' + b.index }),
        h('span', { class: 'schema-block__types', text: b.error ? 'JSON-LD' : b.types.length ? b.types.join(', ') : t('schema_no_type') }),
        status),
      body);
  });

  const md = s.microdata || {};
  const rd = s.rdfa || {};
  const typeList = (obj) => {
    const e = Object.entries(obj || {});
    return e.length ? h('span', { class: 'chips' }, e.slice(0, 20).map(([k, v]) => h('span', { class: 'chip', text: v > 1 ? `${k} ×${v}` : k }))) : null;
  };

  return [
    h('div', { class: 'grid3' },
      stat(t('schema_jsonld_blocks'), s.blocks.length),
      stat(t('schema_microdata'), md.topLevel || 0),
      stat(t('schema_rdfa'), rd.items || 0)),
    tools,
    typeChips ? card(t('schema_types_found'), typeChips) : null,
    card(t('label_findings'), issueList(sectionIssues('schema'), { passedOpen: true })),
    blocks.length ? blocks : card(null, h('p', { class: 'muted', text: t('schema_no_jsonld') })),
    (md.items || rd.items) ? card(t('schema_other_formats'),
      kv(t('schema_microdata'), h('span', { class: 'stack' }, h('span', { text: t('schema_items_n', [fmt(md.items || 0)]) }), typeList(md.types))),
      kv(t('schema_rdfa'), h('span', { class: 'stack' }, h('span', { text: t('schema_items_n', [fmt(rd.items || 0)]) }), typeList(rd.types)))) : null,
  ];
}

// -------------------------------------------------------------- social ---

function previewImage(url, cls) {
  const safe = safeUrl(url, true);
  if (!safe || !state.prefs.images) {
    return h('div', { class: cls + ' img-placeholder' }, h('span', { text: safe ? t('image_preview_off') : t('social_no_image') }));
  }
  const img = h('img', { class: cls, src: safe, alt: '', referrerpolicy: 'no-referrer', loading: 'lazy', decoding: 'async' });
  img.addEventListener('error', () => {
    img.replaceWith(h('div', { class: cls + ' img-placeholder' }, h('span', { text: t('social_image_failed') })));
  });
  return img;
}

function renderSocial() {
  const s = state.analysis.social;
  const p = s.preview;
  const large = !p.card || p.card === 'summary_large_image';
  const ogCard = h('div', { class: 'share' },
    previewImage(p.image, 'share__img'),
    h('div', { class: 'share__body' },
      h('span', { class: 'share__domain', text: (p.domain || '').toUpperCase() }),
      h('strong', { class: 'share__title', text: p.title || t('value_missing') }),
      h('span', { class: 'share__desc', text: p.description || '' })));
  const xCard = h('div', { class: 'xcard' + (large ? '' : ' xcard--small') },
    previewImage(p.image, 'xcard__img'),
    h('div', { class: 'xcard__body' },
      h('span', { class: 'xcard__domain', text: p.domain }),
      h('strong', { class: 'xcard__title', text: p.title || t('value_missing') }),
      large ? null : h('span', { class: 'xcard__desc', text: p.description || '' })));

  const tagTable = (obj, wanted) => {
    const keys = Array.from(new Set(wanted.concat(Object.keys(obj))));
    return h('div', { class: 'tags' }, keys.map((k) => {
      const v = obj[k];
      return h('div', { class: 'tag-row' + (v ? '' : ' tag-row--missing') },
        h('span', { class: 'tag-row__k mono', text: k }),
        v ? h('span', { class: 'tag-row__v break', text: v }) : h('span', { class: 'tag-row__v missing', text: t('value_missing') }));
    }));
  };

  return [
    card(t('label_findings'), issueList(sectionIssues('social'), { passedOpen: true })),
    card(t('social_preview_og'), ogCard),
    card(t('social_preview_x'), xCard),
    card(t('social_og_tags'), tagTable(s.og, ['og:title', 'og:description', 'og:image', 'og:url', 'og:type', 'og:site_name', 'og:locale'])),
    card(t('social_twitter_tags'), tagTable(s.twitter, ['twitter:card', 'twitter:title', 'twitter:description', 'twitter:image', 'twitter:site'])),
  ];
}

// --------------------------------------------------------------- links ---

function renderLinks() {
  const L = state.report.links;
  const list = h('ul', { class: 'rows' });
  const note = h('p', { class: 'muted small' });
  const input = h('input', { type: 'search', class: 'input', placeholder: t('links_filter_placeholder'), value: state.linkFilter.q });
  const select = h('select', { class: 'select' },
    ['all', 'internal', 'external', 'nofollow', 'problems'].map((k) => h('option', { value: k, text: t('links_kind_' + k) })));
  select.value = state.linkFilter.kind;

  const draw = () => {
    clear(list);
    const q = state.linkFilter.q.toLowerCase();
    const kind = state.linkFilter.kind;
    let shown = 0;
    let matched = 0;
    for (const l of L.items) {
      if (kind === 'internal' && !(l.kind === 'internal' || l.kind === 'fragment')) continue;
      if (kind === 'external' && l.kind !== 'external') continue;
      if (kind === 'nofollow' && !l.rel.some((x) => x === 'nofollow' || x === 'sponsored' || x === 'ugc')) continue;
      if (kind === 'problems' && !(l.kind === 'js' || !l.text)) continue;
      if (q && !(l.href.toLowerCase().includes(q) || (l.text || '').toLowerCase().includes(q))) continue;
      matched++;
      if (shown >= LIST_LIMIT) continue;
      shown++;
      list.appendChild(h('li', { class: 'row' },
        h('div', { class: 'row__main' },
          l.text ? h('span', { class: 'row__title', text: l.text }) : h('span', { class: 'row__title missing', text: t('links_no_text') }),
          l.textSource !== 'text' && l.text ? h('span', { class: 'badge badge--neutral', text: t('links_text_from_' + l.textSource) }) : null),
        h('div', { class: 'row__sub' },
          l.kind === 'js' ? h('span', { class: 'mono break error-text', text: l.href }) : extLink(l.href, l.href)),
        h('div', { class: 'row__tags' },
          badge(t('links_type_' + l.kind), l.kind === 'external' ? 'info' : l.kind === 'js' ? 'error' : 'neutral'),
          l.rel.map((x) => badge(x, ['nofollow', 'sponsored', 'ugc'].includes(x) ? 'warning' : 'neutral')))));
    }
    note.textContent = matched > shown ? t('list_capped', [fmt(shown), fmt(matched)]) : t('list_count', [fmt(matched)]);
  };
  input.addEventListener('input', () => { state.linkFilter.q = input.value; draw(); });
  select.addEventListener('change', () => { state.linkFilter.kind = select.value; draw(); });
  draw();

  return [
    h('div', { class: 'grid4' },
      stat(t('links_total'), L.total),
      stat(t('links_internal'), L.internal),
      stat(t('links_external'), L.external),
      stat(t('links_nofollow'), L.nofollow, L.nofollow ? 'warning' : null),
      stat(t('links_sponsored'), L.sponsored),
      stat(t('links_ugc'), L.ugc),
      stat(t('links_empty'), L.empty, L.empty ? 'warning' : null),
      stat(t('links_js'), L.js, L.js ? 'warning' : null)),
    card(t('label_findings'), issueList(sectionIssues('links'), { passedOpen: true })),
    h('div', { class: 'filter' }, input, select),
    note,
    list,
    L.total > L.items.length ? h('p', { class: 'muted small', text: t('links_collect_capped', [fmt(L.items.length), fmt(L.total)]) }) : null,
  ];
}

// -------------------------------------------------------------- images ---

function fileName(src) {
  if (!src) return '';
  if (src.startsWith('data:')) return 'data:' + src.slice(5, src.indexOf(';') > 0 ? src.indexOf(';') : 20);
  try {
    const u = new URL(src);
    const last = u.pathname.split('/').filter(Boolean).pop() || u.hostname;
    return decodeURIComponent(last).slice(0, 80);
  } catch (e) {
    return src.slice(0, 80);
  }
}

function renderImages() {
  const I = state.report.images;
  const list = h('ul', { class: 'rows' });
  const note = h('p', { class: 'muted small' });
  const select = h('select', { class: 'select' },
    ['all', 'missing_alt', 'empty_alt', 'missing_dims', 'lazy'].map((k) => h('option', { value: k, text: t('images_filter_' + k) })));
  select.value = state.imageFilter;

  const draw = () => {
    clear(list);
    const f = state.imageFilter;
    let shown = 0;
    let matched = 0;
    for (const img of I.items) {
      if (f === 'missing_alt' && img.alt !== null) continue;
      if (f === 'empty_alt' && img.alt !== '') continue;
      if (f === 'missing_dims' && img.width && img.height) continue;
      if (f === 'lazy' && !img.loading) continue;
      matched++;
      if (shown >= IMAGE_LIMIT) continue;
      shown++;
      const sizes = [];
      if (img.naturalWidth) sizes.push(t('images_intrinsic', [fmt(img.naturalWidth), fmt(img.naturalHeight)]));
      sizes.push(img.width && img.height ? t('images_attr_size', [img.width, img.height]) : t('images_no_dims'));
      list.appendChild(h('li', { class: 'row row--img' },
        previewImage(img.src, 'thumb'),
        h('div', { class: 'row__body' },
          img.alt === null ? h('span', { class: 'row__title missing', text: t('images_alt_missing') })
            : img.alt === '' ? h('span', { class: 'row__title muted', text: t('images_alt_empty') })
              : h('span', { class: 'row__title', text: img.alt }),
          h('div', { class: 'row__sub' }, extLink(img.src, fileName(img.src))),
          h('div', { class: 'row__tags' },
            sizes.map((s) => badge(s, s === t('images_no_dims') ? 'warning' : 'neutral')),
            img.loading ? badge(img.loading === 'lazy' ? t('images_lazy') : img.loading, 'info') : null))));
    }
    note.textContent = matched > shown ? t('list_capped', [fmt(shown), fmt(matched)]) : t('list_count', [fmt(matched)]);
  };
  select.addEventListener('change', () => { state.imageFilter = select.value; draw(); });
  draw();

  return [
    h('div', { class: 'grid4' },
      stat(t('images_total'), I.total),
      stat(t('images_missing_alt'), I.missingAlt, I.missingAlt ? 'warning' : null),
      stat(t('images_empty_alt'), I.emptyAlt),
      stat(t('images_missing_dims'), I.missingDims, I.missingDims ? 'warning' : null)),
    h('p', { class: 'muted small', text: t('images_lazy_count', [fmt(I.lazy), fmt(I.total)]) }),
    card(t('label_findings'), issueList(sectionIssues('images'), { passedOpen: true })),
    h('div', { class: 'filter' }, select),
    note,
    list,
    I.total > I.items.length ? h('p', { class: 'muted small', text: t('images_collect_capped', [fmt(I.items.length), fmt(I.total)]) }) : null,
  ];
}

// -------------------------------------------------------- indexability ---

function renderIndexability() {
  const r = state.report;
  const a = state.analysis;
  const http = r.http || {};
  const rt = a.robotsTxt;
  const fetchInfo = rt.fetch || {};

  const directive = (list) => (list && list.length ? h('span', { class: 'mono', text: list.join(', ') }) : h('span', { class: 'muted', text: t('value_not_set') }));

  const robotsState = {
    ok: badge(t('robots_state_ok', [String(fetchInfo.status)]), 'ok'),
    missing: badge(t('robots_state_missing', [String(fetchInfo.status)]), 'neutral'),
    'server-error': badge(t('robots_state_5xx', [String(fetchInfo.status)]), 'error'),
    error: badge(t('robots_state_error'), 'error'),
    skipped: badge(t('robots_state_skipped'), 'neutral'),
    unknown: badge(t('value_unknown'), 'neutral'),
  }[rt.state];

  const agentRows = rt.agents.map((ag) => h('div', { class: 'agent' },
    h('div', { class: 'agent__head' },
      h('strong', { text: ag.agent === '*' ? t('robots_agent_all') : 'Googlebot' }),
      badge(ag.allowed ? t('robots_allowed') : t('robots_blocked'), ag.allowed ? 'ok' : 'error')),
    h('div', { class: 'agent__sub muted small' },
      rt.state === 'ok' ? (ag.token ? t('robots_group_used', [ag.token]) : t('robots_no_group')) : null),
    ag.rule ? h('div', { class: 'agent__rule mono' }, `${ag.rule.type === 'allow' ? 'Allow' : 'Disallow'}: ${ag.rule.path}`,
      h('span', { class: 'muted', text: '  ' + t('robots_line', [fmt(ag.rule.line)]) })) : (rt.state === 'ok' ? h('div', { class: 'agent__rule muted small', text: t('robots_no_rule') }) : null)));

  const robotsCard = card(t('robots_title'),
    kv(t('label_status'), robotsState),
    fetchInfo.url ? kv('URL', extLink(fetchInfo.url)) : null,
    kv(t('robots_path_tested'), h('span', { class: 'mono break', text: r.path || '/' })),
    agentRows,
    rt.sitemaps && rt.sitemaps.length ? h('details', { class: 'plain' },
      h('summary', { text: t('robots_sitemaps', [fmt(rt.sitemaps.length)]) }),
      h('ul', { class: 'plain-list' }, rt.sitemaps.map((s) => h('li', null, extLink(s))))) : null,
    fetchInfo.text ? h('details', { class: 'json-wrap' }, h('summary', { text: t('robots_show') }),
      h('pre', { class: 'json', text: fetchInfo.text.slice(0, 30000) })) : null);

  const headerVal = http.xRobotsTag
    ? h('span', { class: 'mono', text: http.xRobotsTag })
    : http.error ? h('span', { class: 'muted', text: t('header_unavailable', [http.error]) })
      : http.headerSource ? h('span', { class: 'muted', text: t('value_not_set') }) : h('span', { class: 'muted', text: t('value_unknown') });

  const canonicalText = {
    self: t('canonical_self_long'),
    other: t('canonical_other_long'),
    missing: t('canonical_missing_long'),
    multiple: t('canonical_multiple_long'),
    invalid: t('canonical_invalid_long'),
  }[a.canonical.status];

  const ai = a.ai;
  const aiCount = (blocked) => (blocked.length ? badge(t('ai_blocked_n', [fmt(blocked.length)]), 'error') : badge(t('ai_allowed_all'), 'ok'));
  const aiKnown = ai.crawlers.state === 'ok' || ai.crawlers.state === 'missing';
  const aiCard = card(t('ai_title'),
    h('p', { class: 'muted small', text: t('ai_intro') }),
    aiKnown ? kv(t('ai_answer_crawlers'), aiCount(ai.crawlers.blockedAnswer)) : null,
    aiKnown ? kv(t('ai_training_crawlers'), aiCount(ai.crawlers.blockedTraining)) : null,
    kv(t('ai_llms'), ai.llms.state === 'ok'
      ? h('span', null, badge(t('ai_llms_found', [fmt(ai.llms.links)]), ai.llms.problem ? 'warning' : 'ok'), ' ', extLink(ai.llms.url, 'llms.txt'))
      : badge(t('ai_llms_none'), 'neutral')),
    kv(t('ai_entity'), badge(fmt(ai.sameAs), ai.sameAs >= 2 ? 'ok' : 'warning')),
    issueList(ai.findings, { passedOpen: true }));

  const hl = a.hreflang.items;
  const hreflangCard = card(t('hreflang_title', [fmt(hl.length)]),
    hl.length ? h('div', { class: 'tags' }, hl.slice(0, 200).map((x) => h('div', { class: 'tag-row' },
      h('span', { class: 'tag-row__k mono', text: x.lang }),
      h('span', { class: 'tag-row__v' }, extLink(x.href))))) : h('p', { class: 'muted', text: t('hreflang_none') }));

  return [
    verdictCard(a),
    card(t('label_findings'), issueList(sectionIssues('indexability'), { passedOpen: true })),
    card(t('directives_title'),
      kv('meta robots', directive(a.robots.meta)),
      kv('meta googlebot', directive(a.robots.googlebot)),
      kv('X-Robots-Tag', headerVal),
      kv(t('label_status'), http.status != null ? h('span', null, badge(String(http.status), http.status < 300 ? 'ok' : 'error'),
        ' ', h('span', { class: 'muted small', text: http.statusSource === 'navigation' ? t('status_source_navigation') : t('status_source_fetch') })) : h('span', { class: 'muted', text: t('value_unknown') })),
      http.redirectCount ? kv(t('label_redirects'), String(http.redirectCount)) : null,
      http.redirected && http.finalUrl ? kv(t('label_final_url'), h('span', { class: 'mono break', text: http.finalUrl })) : null),
    card(t('label_canonical'),
      h('p', { text: canonicalText }),
      a.canonical.list.map((c) => h('div', { class: 'mono break small', text: c.href || c.raw || '' }))),
    robotsCard,
    aiCard,
    hreflangCard,
    h('p', { class: 'muted small', text: t('network_note') }),
  ];
}

// -------------------------------------------------------------- render ---

const RENDERERS = {
  overview: renderOverview,
  headings: renderHeadings,
  schema: renderSchema,
  social: renderSocial,
  links: renderLinks,
  images: renderImages,
  indexability: renderIndexability,
};

function renderTabs() {
  for (const btn of document.querySelectorAll('#tabs [data-tab]')) {
    const on = btn.dataset.tab === state.panel;
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
    btn.tabIndex = on ? 0 : -1;
    const sec = btn.dataset.tab;
    const errs = state.analysis ? state.analysis.issues.filter((i) => i.section === sec && i.level === 'error').length : 0;
    const warns = state.analysis ? state.analysis.issues.filter((i) => i.section === sec && i.level === 'warning').length : 0;
    btn.classList.toggle('has-error', errs > 0);
    btn.classList.toggle('has-warning', !errs && warns > 0);
  }
}

function render() {
  renderTabs();
  if (!state.analysis) return;
  clear(view);
  const panel = h('div', { class: 'panel', role: 'tabpanel', 'data-panel': state.panel });
  for (const node of RENDERERS[state.panel]().flat(Infinity)) {
    if (node) panel.appendChild(node);
  }
  view.appendChild(panel);
  view.scrollTop = 0;
}

function showState(kind, titleKey, bodyKey, subs) {
  clear(view);
  const iconName = kind === 'error' ? 'error' : 'info';
  view.appendChild(h('div', { class: 'state state--' + kind },
    h('div', { class: 'state__icon' }, icon(iconName)),
    h('strong', { text: t(titleKey) }),
    bodyKey ? h('p', { text: t(bodyKey, subs) }) : null));
  document.body.classList.add('no-report');
}

// ------------------------------------------------------------- collect ---

const RESTRICTED = [
  /^(chrome|edge|brave|opera|vivaldi|about|moz-extension|chrome-extension|view-source|devtools|chrome-search|resource|jar):/i,
  /^https:\/\/chrome\.google\.com\/webstore/i,
  /^https:\/\/chromewebstore\.google\.com/i,
  /^https:\/\/microsoftedge\.microsoft\.com\/addons/i,
  /^https:\/\/addons\.mozilla\.org/i,
  /^https:\/\/accounts-static\.cdn\.mozilla\.net/i,
];

async function getTab() {
  const id = Number(params.get('tab'));
  if (id) return api.tabs.get(id);
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function inspect() {
  document.body.classList.remove('no-report');
  clear(view);
  view.appendChild(h('div', { class: 'state' }, h('div', { class: 'spinner', 'aria-hidden': 'true' }), h('p', { text: t('state_loading') })));
  $('btn-refresh').disabled = true;

  let tab;
  try {
    tab = await getTab();
  } catch (e) {
    showState('error', 'state_error_title', 'state_error_body', [String(e && e.message || e)]);
    return;
  }
  state.tab = tab;
  const url = (tab && (tab.url || tab.pendingUrl)) || '';
  if (url) {
    try { $('host').textContent = new URL(url).host || url.slice(0, 40); } catch (e) { $('host').textContent = ''; }
  }

  if (url && RESTRICTED.some((re) => re.test(url))) {
    showState('info', 'state_restricted_title', 'state_restricted_body');
    return;
  }
  if (/\.pdf($|[?#])/i.test(url)) {
    showState('info', 'state_pdf_title', 'state_pdf_body');
    return;
  }

  let report;
  try {
    const results = await api.scripting.executeScript({ target: { tabId: tab.id }, func: collectPage, args: [{ network: true }] });
    report = results && results[0] && results[0].result;
  } catch (e) {
    const msg = String(e && e.message || e);
    $('btn-refresh').disabled = false;
    if (/^file:/i.test(url)) showState('info', 'state_file_title', 'state_file_body');
    else if (/cannot (access|be scripted)|gallery|missing host permission|permission|restricted|not allowed/i.test(msg)) showState('info', 'state_restricted_title', 'state_restricted_body');
    else showState('error', 'state_error_title', 'state_error_body', [msg]);
    return;
  }
  $('btn-refresh').disabled = false;
  if (!report) {
    showState('error', 'state_error_title', 'state_error_body', ['no result']);
    return;
  }
  if (report.unsupported) {
    showState('info', /pdf/i.test(report.contentType) ? 'state_pdf_title' : 'state_nonhtml_title', /pdf/i.test(report.contentType) ? 'state_pdf_body' : 'state_nonhtml_body', [report.contentType]);
    return;
  }
  setReport(report);
}

function setReport(report) {
  state.report = report;
  state.analysis = analyze(report, measure);
  try { $('host').textContent = new URL(report.url).host || report.url; } catch (e) { /* keep previous */ }
  for (const id of ['btn-copy', 'btn-export', 'btn-refresh']) $(id).disabled = false;
  document.body.classList.remove('no-report');
  render();
}

// -------------------------------------------------------- copy / export ---

function textReport() {
  const r = state.report;
  const a = state.analysis;
  const lines = [];
  const line = (k, v) => lines.push(`${k}: ${v == null || v === '' ? '-' : v}`);
  lines.push(`Doruva SEO Inspector ${VERSION} - ${r.collectedAt}`);
  line('URL', r.url);
  line(t('label_status'), r.http && r.http.status);
  line(t('tab_indexability'), a.verdict.indexable ? t('verdict_indexable') : t('verdict_not_indexable'));
  for (const x of a.verdict.reasons) lines.push('  - ' + t(x.key, x.subs));
  line(t('label_title'), `${r.head.title || ''} (${a.title.chars} / ${a.title.px}px)`);
  line(t('label_description'), `${a.description.text || ''} (${a.description.chars} / ${a.description.px}px)`);
  line(t('label_canonical'), `${a.canonical.status} ${a.canonical.href || ''}`.trim());
  line('meta robots', (r.head.robots || []).join(', '));
  line('X-Robots-Tag', r.http && r.http.xRobotsTag);
  line(t('label_language'), r.head.lang);
  line(t('label_words'), r.text.words);
  line('H1-H6', a.headingCounts.join(' / '));
  line(t('schema_types_found'), Object.keys(a.schema.typeCounts).join(', '));
  line(t('links_total'), `${r.links.total} (${t('links_internal')} ${r.links.internal}, ${t('links_external')} ${r.links.external}, nofollow ${r.links.nofollow})`);
  line(t('images_total'), `${r.images.total} (${t('images_missing_alt')} ${r.images.missingAlt})`);
  for (const ag of a.robotsTxt.agents) line(`robots.txt ${ag.agent}`, ag.allowed ? t('robots_allowed') : t('robots_blocked'));
  lines.push('');
  lines.push(`${t('summary_errors')}: ${a.summary.errors}  ${t('summary_warnings')}: ${a.summary.warnings}  ${t('summary_passed')}: ${a.summary.passed}`);
  for (const i of a.issues.filter((x) => x.level !== 'pass')) lines.push(`[${i.level}] ${t(i.key, i.subs)}`);
  return lines.join('\n');
}

async function copyReport() {
  if (!state.report) return;
  try {
    await navigator.clipboard.writeText(textReport());
    toast(t('toast_copied'));
  } catch (e) {
    toast(t('toast_copy_failed'));
  }
}

function exportReport() {
  if (!state.report) return;
  const a = state.analysis;
  const data = {
    generator: `Doruva SEO Inspector ${VERSION}`,
    language: lang(),
    report: state.report,
    analysis: {
      verdict: a.verdict,
      summary: a.summary,
      title: a.title,
      description: a.description,
      canonical: a.canonical,
      robots: a.robots,
      robotsTxt: { state: a.robotsTxt.state, agents: a.robotsTxt.agents, sitemaps: a.robotsTxt.sitemaps },
      schema: { typeCounts: a.schema.typeCounts, blocks: a.schema.blocks.map((b) => ({ index: b.index, types: b.types, issues: b.issues, error: b.error })) },
      issues: a.issues.map((i) => Object.assign({ message: t(i.key, i.subs) }, i)),
    },
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const href = URL.createObjectURL(blob);
  let host = 'page';
  try { host = new URL(state.report.url).hostname.replace(/[^a-z0-9.-]/gi, '_'); } catch (e) { /* default name */ }
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const a2 = document.createElement('a');
  a2.href = href;
  a2.download = `seo-inspector-${host}-${stamp}.json`;
  document.body.appendChild(a2);
  a2.click();
  a2.remove();
  setTimeout(() => URL.revokeObjectURL(href), 30000);
  toast(t('toast_exported'));
}

// ---------------------------------------------------------------- init ---

function bindUi() {
  const tabs = $('tabs');
  tabs.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tab]');
    if (!btn) return;
    state.panel = btn.dataset.tab;
    render();
  });
  tabs.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = PANELS.indexOf(state.panel);
    state.panel = PANELS[(i + (e.key === 'ArrowRight' ? 1 : PANELS.length - 1)) % PANELS.length];
    render();
    const b = tabs.querySelector(`[data-tab="${state.panel}"]`);
    b.focus();
    b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  $('btn-refresh').addEventListener('click', inspect);
  $('btn-copy').addEventListener('click', copyReport);
  $('btn-export').addEventListener('click', exportReport);
  $('btn-settings').addEventListener('click', () => {
    const s = $('settings');
    s.hidden = !s.hidden;
    $('btn-settings').setAttribute('aria-expanded', s.hidden ? 'false' : 'true');
  });
  const langSel = $('set-lang');
  langSel.value = state.prefs.lang;
  langSel.addEventListener('change', async () => {
    state.prefs.lang = langSel.value;
    savePrefs();
    await initI18n(state.prefs.lang === 'auto' ? null : state.prefs.lang);
    translateDom(document);
    if (state.report) setReport(state.report);
  });
  const imgBox = $('set-images');
  imgBox.checked = !!state.prefs.images;
  imgBox.addEventListener('change', () => {
    state.prefs.images = imgBox.checked;
    savePrefs();
    render();
  });
}

async function main() {
  const forced = params.get('lang');
  await initI18n(forced || (state.prefs.lang === 'auto' ? null : state.prefs.lang));
  translateDom(document);
  bindUi();
  renderTabs();
  await inspect();
}

main();
