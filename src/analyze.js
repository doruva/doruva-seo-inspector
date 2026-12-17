/*
 * Turns the raw collector output into findings: checks, schema validation,
 * robots directives and the overall indexability verdict.
 *
 * Everything here is a pure function of the report, so it can run in the
 * popup and in the test harness alike. Messages are returned as i18n keys
 * with substitutions; the UI layer translates them.
 */

import { checkRobots, checkAiCrawlers } from './robots.js';

export const TITLE_MAX_PX = 580;
export const DESC_MAX_PX = 920;
export const TITLE_FONT = '20px Arial';
export const DESC_FONT = '14px Arial';

// ------------------------------------------------------------- helpers ---

function normaliseUrl(u, base) {
  try {
    const url = new URL(u, base);
    url.hash = '';
    return url.href;
  } catch (e) {
    return null;
  }
}

function hasValue(v) {
  if (v == null) return false;
  if (typeof v === 'string') return v.trim().length > 0;
  if (Array.isArray(v)) return v.some(hasValue);
  if (typeof v === 'object') return Object.keys(v).length > 0;
  return true;
}

function asArray(v) {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

// ----------------------------------------------------- robots directives ---

const VALUE_DIRECTIVES = ['max-snippet', 'max-image-preview', 'max-video-preview', 'unavailable_after'];

/**
 * Parse a robots directive string ("noindex, nofollow") or an X-Robots-Tag
 * header value that may carry user-agent prefixes ("googlebot: noindex").
 * @returns {{all: string[], byAgent: Object<string, string[]>}}
 */
export function parseDirectives(value) {
  const out = { all: [], byAgent: {} };
  if (!value) return out;
  let agent = null;
  for (const rawPart of String(value).split(',')) {
    let part = rawPart.trim().toLowerCase();
    if (!part) continue;
    const colon = part.indexOf(':');
    if (colon > 0) {
      const head = part.slice(0, colon).trim();
      if (!VALUE_DIRECTIVES.includes(head)) {
        agent = head;
        part = part.slice(colon + 1).trim();
        if (!part) continue;
      }
    }
    const target = agent ? (out.byAgent[agent] = out.byAgent[agent] || []) : out.all;
    target.push(part.replace(/\s+/g, ''));
  }
  return out;
}

function directivesFor(parsed, agent) {
  return parsed.all.concat(parsed.byAgent[agent] || []);
}

const isNoindex = (list) => list.some((d) => d === 'noindex' || d === 'none');
const isNofollow = (list) => list.some((d) => d === 'nofollow' || d === 'none');

// ------------------------------------------------------- schema checks ---

const ARTICLE_TYPES = new Set(['Article', 'BlogPosting', 'NewsArticle', 'TechArticle', 'ScholarlyArticle', 'Report',
  'LiveBlogPosting', 'AnalysisNewsArticle', 'OpinionNewsArticle', 'ReportageNewsArticle', 'ReviewNewsArticle',
  'BackgroundNewsArticle', 'AskPublicNewsArticle', 'SatiricalArticle', 'SocialMediaPosting', 'DiscussionForumPosting']);
const PRODUCT_TYPES = new Set(['Product', 'IndividualProduct', 'ProductModel', 'SomeProducts', 'ProductGroup', 'Vehicle', 'Car', 'Motorcycle']);
const ORG_TYPES = new Set(['Organization', 'Corporation', 'NGO', 'EducationalOrganization', 'GovernmentOrganization',
  'NewsMediaOrganization', 'OnlineBusiness', 'OnlineStore', 'SportsOrganization', 'MedicalOrganization',
  'PerformingGroup', 'Project', 'ResearchOrganization', 'Airline', 'Consortium', 'LibrarySystem', 'WorkersUnion',
  'CollegeOrUniversity', 'School', 'Hospital']);
const LOCAL_TYPES = new Set(['LocalBusiness', 'Restaurant', 'CafeOrCoffeeShop', 'Bakery', 'BarOrPub', 'FastFoodRestaurant',
  'FoodEstablishment', 'Store', 'ClothingStore', 'ElectronicsStore', 'FurnitureStore', 'GroceryStore', 'HardwareStore',
  'BookStore', 'JewelryStore', 'ShoeStore', 'SportingGoodsStore', 'ToyStore', 'PetStore', 'Florist', 'HomeGoodsStore',
  'Dentist', 'MedicalClinic', 'Physician', 'Pharmacy', 'Optician', 'VeterinaryCare', 'Hotel', 'LodgingBusiness', 'Motel',
  'BedAndBreakfast', 'Hostel', 'Resort', 'AutoRepair', 'AutoDealer', 'AutomotiveBusiness', 'GasStation', 'BeautySalon',
  'HairSalon', 'DaySpa', 'NailSalon', 'HealthAndBeautyBusiness', 'HealthClub', 'ExerciseGym', 'SportsActivityLocation',
  'HomeAndConstructionBusiness', 'Plumber', 'Electrician', 'HVACBusiness', 'RoofingContractor', 'GeneralContractor',
  'HousePainter', 'Locksmith', 'MovingCompany', 'LegalService', 'Attorney', 'Notary', 'RealEstateAgent',
  'ProfessionalService', 'FinancialService', 'AccountingService', 'BankOrCreditUnion', 'InsuranceAgency',
  'TravelAgency', 'ChildCare', 'DryCleaningOrLaundry', 'EntertainmentBusiness', 'NightClub', 'EmploymentAgency',
  'Library', 'ShoppingCenter', 'TouristInformationCenter', 'SelfStorage', 'RecyclingCenter', 'InternetCafe',
  'EmergencyService', 'GovernmentOffice', 'RadioStation', 'TelevisionStation']);

function typeNames(node) {
  return asArray(node && node['@type'])
    .filter((t) => typeof t === 'string')
    .map((t) => t.replace(/^https?:\/\/schema\.org\//i, '').replace(/^schema:/i, ''));
}

/** Top-level entities of a JSON-LD document, expanding @graph. */
export function schemaNodes(data) {
  const nodes = [];
  const visit = (d) => {
    if (Array.isArray(d)) {
      d.forEach(visit);
      return;
    }
    if (!d || typeof d !== 'object') return;
    if (Array.isArray(d['@graph'])) {
      if (d['@type']) nodes.push(d);
      d['@graph'].forEach(visit);
      return;
    }
    nodes.push(d);
  };
  visit(data);
  return nodes;
}

function priceOf(offer) {
  if (!offer || typeof offer !== 'object') return false;
  if (hasValue(offer.price) || hasValue(offer.lowPrice)) return true;
  return asArray(offer.priceSpecification).some((p) => p && hasValue(p.price));
}

/**
 * Validate one entity. Returns a list of { level, key, subs }.
 */
export function checkSchemaNode(node) {
  const out = [];
  const types = typeNames(node);
  const need = (prop, level, key) => {
    if (!hasValue(node[prop])) out.push({ level: level || 'error', key: key || 'schema_missing_prop', subs: [prop] });
  };
  const is = (set) => types.some((t) => set.has(t));

  if (!types.length && !node['@id']) out.push({ level: 'warning', key: 'schema_missing_type', subs: [] });

  if (is(ARTICLE_TYPES)) {
    need('headline');
    need('author');
    need('image', 'warning', 'schema_recommended_prop');
    need('datePublished', 'warning', 'schema_recommended_prop');
  }
  if (is(PRODUCT_TYPES) && !types.includes('ProductGroup')) {
    need('name');
    if (!hasValue(node.offers) && !hasValue(node.review) && !hasValue(node.aggregateRating)) {
      out.push({ level: 'error', key: 'schema_missing_prop', subs: ['offers'] });
    } else if (hasValue(node.offers)) {
      const offers = asArray(node.offers).filter((o) => o && typeof o === 'object');
      const refOnly = offers.length > 0 && offers.every((o) => Object.keys(o).length === 1 && o['@id']);
      if (!refOnly && !offers.some(priceOf)) out.push({ level: 'error', key: 'schema_missing_prop', subs: ['offers.price'] });
      if (!refOnly && !offers.some((o) => hasValue(o.priceCurrency) || asArray(o.priceSpecification).some((p) => p && hasValue(p.priceCurrency)))) {
        out.push({ level: 'warning', key: 'schema_recommended_prop', subs: ['offers.priceCurrency'] });
      }
    }
    need('image', 'warning', 'schema_recommended_prop');
  }
  if (is(LOCAL_TYPES)) {
    need('name');
    need('address');
    need('telephone', 'warning', 'schema_recommended_prop');
  } else if (is(ORG_TYPES)) {
    need('name');
    if (!hasValue(node.url) && !hasValue(node.address)) out.push({ level: 'error', key: 'schema_missing_prop', subs: ['url | address'] });
    need('logo', 'warning', 'schema_recommended_prop');
  }
  if (types.includes('BreadcrumbList')) {
    const items = asArray(node.itemListElement);
    if (!items.length) {
      out.push({ level: 'error', key: 'schema_missing_prop', subs: ['itemListElement'] });
    } else {
      items.forEach((it, i) => {
        if (!it || typeof it !== 'object') return;
        if (!hasValue(it.position)) out.push({ level: 'error', key: 'schema_item_missing', subs: [String(i + 1), 'position'] });
        const named = hasValue(it.name) || (it.item && typeof it.item === 'object' && hasValue(it.item.name));
        if (!named) out.push({ level: 'error', key: 'schema_item_missing', subs: [String(i + 1), 'name'] });
        if (i < items.length - 1 && !hasValue(it.item)) out.push({ level: 'error', key: 'schema_item_missing', subs: [String(i + 1), 'item'] });
      });
    }
  }
  if (types.includes('FAQPage')) {
    const qs = asArray(node.mainEntity);
    if (!qs.length) {
      out.push({ level: 'error', key: 'schema_missing_prop', subs: ['mainEntity'] });
    } else {
      qs.forEach((q, i) => {
        if (!q || typeof q !== 'object' || (Object.keys(q).length === 1 && q['@id'])) return;
        if (!hasValue(q.name)) out.push({ level: 'error', key: 'schema_item_missing', subs: [String(i + 1), 'name'] });
        const ans = asArray(q.acceptedAnswer)[0];
        if (!ans || !hasValue(ans.text)) out.push({ level: 'error', key: 'schema_item_missing', subs: [String(i + 1), 'acceptedAnswer.text'] });
      });
    }
  }
  return out;
}

/** Convert "at position 123" style parser messages into line/column. */
function locateError(text, message) {
  const m = /position (\d+)/i.exec(message) || /column (\d+)/i.exec(message);
  const lm = /line (\d+) column (\d+)/i.exec(message);
  if (lm) return { line: Number(lm[1]), column: Number(lm[2]) };
  if (!m) return null;
  const pos = Number(m[1]);
  const before = text.slice(0, pos);
  const line = before.split('\n').length;
  const column = pos - before.lastIndexOf('\n');
  return { line, column };
}

export function analyzeSchema(schema) {
  const blocks = [];
  const typeCounts = {};
  let errors = 0;
  let warnings = 0;
  for (let i = 0; i < (schema.jsonld || []).length; i++) {
    const b = schema.jsonld[i];
    const block = { index: i + 1, types: [], issues: [], data: null, error: null, raw: b.text, truncated: b.truncated };
    let text = (b.text || '').trim();
    // Tolerate wrappers that some CMS output around JSON-LD.
    text = text.replace(/^<!--/, '').replace(/-->$/, '').replace(/^\/\/\s*<!\[CDATA\[/, '').replace(/\/\/\s*\]\]>$/, '').trim();
    if (!text) {
      block.error = { message: 'empty' };
      block.issues.push({ level: 'error', key: 'schema_empty_block', subs: [] });
    } else {
      try {
        block.data = JSON.parse(text);
      } catch (e) {
        const raw = String(e && e.message || e);
        // Engines differ: V8 appends "(line N column M)", others do not. The
        // position is shown separately, so drop it from the message.
        const message = raw.replace(/\s*\(line \d+ column \d+\)\s*$/i, '');
        block.error = Object.assign({ message }, locateError(text, raw) || {});
        block.issues.push({ level: 'error', key: 'schema_parse_error', subs: [message] });
      }
    }
    if (block.data != null) {
      const ctxOk = (d) => {
        const ctx = d && d['@context'];
        const s = typeof ctx === 'string' ? ctx : JSON.stringify(ctx || '');
        return /schema\.org/i.test(s);
      };
      const roots = asArray(block.data);
      if (!roots.every(ctxOk)) block.issues.push({ level: 'warning', key: 'schema_context', subs: [] });
      const nodes = schemaNodes(block.data);
      block.nodes = nodes.map((n) => {
        const types = typeNames(n);
        types.forEach((t) => { typeCounts[t] = (typeCounts[t] || 0) + 1; });
        block.types.push(...types);
        const issues = checkSchemaNode(n);
        return { types, id: typeof n['@id'] === 'string' ? n['@id'] : null, issues };
      });
      for (const n of block.nodes) block.issues.push(...n.issues.map((x) => Object.assign({ node: n.types.join(', ') || n.id || '?' }, x)));
    }
    block.types = Array.from(new Set(block.types));
    block.issues.forEach((x) => { if (x.level === 'error') errors++; else if (x.level === 'warning') warnings++; });
    blocks.push(block);
  }
  return {
    blocks,
    typeCounts,
    errors,
    warnings,
    microdata: schema.microdata,
    rdfa: schema.rdfa,
  };
}

// ------------------------------------------------------- AI visibility ---

const ENTITY_TYPES = ['Organization', 'Corporation', 'LocalBusiness', 'OnlineStore', 'NGO', 'EducationalOrganization', 'NewsMediaOrganization', 'Person', 'ProfessionalService', 'Store'];

export function analyzeLlms(f) {
  const out = { state: 'unknown', title: null, links: 0, sections: 0, url: f && f.url, problem: null };
  if (!f || f.status == null) {
    out.state = f && f.error ? 'error' : 'skipped';
    return out;
  }
  const text = String(f.text || '').replace(/^\uFEFF/, '');
  if (f.status < 200 || f.status >= 300 || !text.trim()) {
    out.state = 'missing';
    return out;
  }
  if (text.trim().charAt(0) === '<') {
    out.state = 'missing';
    out.problem = 'html';
    return out;
  }
  out.state = 'ok';
  const m = text.match(/^#\s+(.+)$/m);
  out.title = m ? m[1].trim().slice(0, 200) : null;
  out.links = (text.match(/^\s*[-*]\s*\[[^\]]+\]\(https?:\/\/[^)\s]+\)/gm) || []).length;
  out.sections = (text.match(/^##\s+.+$/gm) || []).length;
  if (!out.title || text.trim().charAt(0) !== '#') out.problem = 'title';
  return out;
}

function analyzeAi(r, schema, directives) {
  const crawlers = checkAiCrawlers(r.robotsTxt, r.path || '/');
  const llms = analyzeLlms(r.llmsTxt);
  let sameAs = 0;
  let entity = false;
  for (const b of schema.blocks) {
    if (b.data == null) continue;
    for (const n of schemaNodes(b.data)) {
      if (!typeNames(n).some((t) => ENTITY_TYPES.includes(t))) continue;
      entity = true;
      const links = asArray(n.sameAs).filter((s) => typeof s === 'string' && /^https?:/i.test(s));
      sameAs = Math.max(sameAs, links.length);
    }
  }
  const snippetsBlocked = directives.some((d) => d === 'nosnippet' || d === 'none' || d === 'noindex' || /^max-snippet\s*:\s*0$/.test(d));
  const findings = [];
  const add = (level, key, subs) => findings.push({ level, key, subs: subs || [] });
  if (crawlers.state === 'ok' || crawlers.state === 'missing') {
    if (crawlers.blockedAnswer.length) add('error', 'ai_search_blocked', [crawlers.blockedAnswer.join(', ')]);
    else if (crawlers.blockedTraining.length) add('pass', 'ai_training_only_blocked');
    else add('pass', 'ai_all_allowed');
  }
  if (snippetsBlocked) add('error', 'ai_snippets_blocked');
  if (llms.state === 'ok' && !llms.problem) add('pass', 'ai_llms_ok', [String(llms.links)]);
  else if (llms.state === 'ok') add('warning', 'ai_llms_format');
  else if (llms.state === 'missing') add('warning', 'ai_llms_missing');
  if (sameAs >= 2) add('pass', 'ai_entity_ok', [String(sameAs)]);
  else if (entity) add('warning', 'ai_entity_few');
  else add('warning', 'ai_entity_missing');
  return { crawlers, llms, entity, sameAs, snippetsBlocked, findings };
}

// ---------------------------------------------------------------- main ---

/**
 * @param {object} r collector report
 * @param {(text: string, font: string) => number} measure pixel width function
 */
export function analyze(r, measure) {
  const issues = [];
  const add = (section, level, key, subs) => issues.push({ section, level, key, subs: subs || [] });
  const px = (text, font) => (text && measure ? Math.round(measure(text, font)) : 0);

  const pageUrl = normaliseUrl(r.url);
  const head = r.head || {};

  // -- Title
  const title = head.title;
  const titleInfo = { text: title, chars: title ? [...title].length : 0, px: px(title, TITLE_FONT), maxPx: TITLE_MAX_PX, count: head.titleCount };
  if (!title) add('overview', 'error', 'issue_title_missing');
  else {
    if (titleInfo.px > TITLE_MAX_PX) add('overview', 'warning', 'issue_title_long', [String(titleInfo.px)]);
    else if (titleInfo.chars < 25) add('overview', 'warning', 'issue_title_short', [String(titleInfo.chars)]);
    else add('overview', 'pass', 'issue_title_ok');
    if (head.titleCount > 1) add('overview', 'warning', 'issue_title_multiple', [String(head.titleCount)]);
  }

  // -- Description
  const descs = head.descriptions || [];
  const desc = descs.length ? descs[0] : null;
  const descInfo = { text: desc, chars: desc ? [...desc].length : 0, px: px(desc, DESC_FONT), maxPx: DESC_MAX_PX, count: descs.length };
  if (!desc) add('overview', 'warning', 'issue_desc_missing');
  else {
    if (descInfo.px > DESC_MAX_PX) add('overview', 'warning', 'issue_desc_long', [String(descInfo.px)]);
    else if (descInfo.chars < 70) add('overview', 'warning', 'issue_desc_short', [String(descInfo.chars)]);
    else add('overview', 'pass', 'issue_desc_ok');
    if (descs.length > 1) add('overview', 'warning', 'issue_desc_multiple', [String(descs.length)]);
  }

  // -- Canonical
  const cans = r.canonical || [];
  const canonical = { status: 'missing', href: null, list: cans };
  if (cans.length) {
    const first = cans[0];
    canonical.href = first.href;
    const norm = normaliseUrl(first.href || '', r.url);
    if (cans.length > 1 && new Set(cans.map((c) => normaliseUrl(c.href || '', r.url))).size > 1) canonical.status = 'multiple';
    else if (!first.raw || !norm) canonical.status = 'invalid';
    else if (norm === pageUrl) canonical.status = 'self';
    else canonical.status = 'other';
    canonical.relative = !!first.raw && !/^https?:\/\//i.test(first.raw.trim());
    canonical.crossDomain = !!norm && new URL(norm).host !== r.host;
    canonical.inBody = cans.some((c) => !c.inHead);
  }
  if (canonical.status === 'missing') add('indexability', 'warning', 'issue_canonical_missing');
  else if (canonical.status === 'multiple') add('indexability', 'error', 'issue_canonical_multiple', [String(cans.length)]);
  else if (canonical.status === 'invalid') add('indexability', 'error', 'issue_canonical_invalid');
  else if (canonical.status === 'other') add('indexability', 'warning', 'issue_canonical_other', [canonical.href]);
  else add('indexability', 'pass', 'issue_canonical_self');
  if (canonical.relative) add('indexability', 'warning', 'issue_canonical_relative');
  if (canonical.inBody) add('indexability', 'warning', 'issue_canonical_body');

  // -- Robots directives
  const metaRobots = parseDirectives((head.robots || []).join(','));
  const googleMeta = parseDirectives(((head.botMetas || {}).googlebot || []).join(','));
  const http = r.http || {};
  const header = parseDirectives(http.xRobotsTag || '');
  const googleDirectives = Array.from(new Set([
    ...metaRobots.all,
    ...googleMeta.all,
    ...directivesFor(header, 'googlebot'),
  ]));
  const robotsInfo = {
    meta: metaRobots.all,
    googlebot: googleMeta.all,
    header: http.xRobotsTag || null,
    headerParsed: header,
    effective: googleDirectives,
    noindexMeta: isNoindex(metaRobots.all),
    noindexGooglebot: isNoindex(googleMeta.all),
    noindexHeader: isNoindex(directivesFor(header, 'googlebot')),
    nofollow: isNofollow(googleDirectives),
  };

  // -- robots.txt
  const robotsTxt = checkRobots(r.robotsTxt, r.path || '/');
  robotsTxt.fetch = r.robotsTxt || null;
  const google = robotsTxt.agents.find((a) => a.agent === 'googlebot');
  const star = robotsTxt.agents.find((a) => a.agent === '*');

  // -- hreflang
  const hl = r.hreflang || [];
  const hreflang = { items: hl, issues: [] };
  if (hl.length) {
    const codeRe = /^(x-default|[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|\d{3}))?)$/i;
    const bad = hl.filter((h) => !codeRe.test(h.lang));
    if (bad.length) add('indexability', 'warning', 'issue_hreflang_invalid', [bad.map((b) => b.lang).slice(0, 5).join(', ')]);
    if (!hl.some((h) => h.lang.toLowerCase() === 'x-default')) add('indexability', 'warning', 'issue_hreflang_xdefault');
    const selfRef = hl.some((h) => normaliseUrl(h.href) === pageUrl);
    if (!selfRef) add('indexability', 'warning', 'issue_hreflang_self');
    const seen = {};
    hl.forEach((h) => { const k = h.lang.toLowerCase(); seen[k] = (seen[k] || 0) + 1; });
    const dups = Object.keys(seen).filter((k) => seen[k] > 1);
    if (dups.length) add('indexability', 'warning', 'issue_hreflang_duplicate', [dups.join(', ')]);
    if (!bad.length && selfRef) add('indexability', 'pass', 'issue_hreflang_ok', [String(hl.length)]);
  }

  // -- Verdict
  const reasons = [];
  const notes = [];
  const isWeb = r.protocol === 'http:' || r.protocol === 'https:';
  if (!isWeb) reasons.push({ key: 'reason_not_http', subs: [r.protocol] });
  const status = http.status;
  if (status != null && (status < 200 || status >= 300)) reasons.push({ key: 'reason_status', subs: [String(status)] });
  if (robotsInfo.noindexMeta) reasons.push({ key: 'reason_noindex_meta', subs: [] });
  if (robotsInfo.noindexGooglebot) reasons.push({ key: 'reason_noindex_googlebot', subs: [] });
  if (robotsInfo.noindexHeader) reasons.push({ key: 'reason_noindex_header', subs: [http.xRobotsTag || ''] });
  if (google && !google.allowed) {
    reasons.push({ key: robotsTxt.state === 'server-error' ? 'reason_robots_5xx' : 'reason_robots_blocked', subs: [google.rule ? google.rule.path : ''] });
  }
  if (canonical.status === 'other') reasons.push({ key: 'reason_canonical_other', subs: [canonical.href || ''] });
  if (canonical.status === 'multiple') notes.push({ key: 'note_canonical_multiple', subs: [] });
  if (http.redirected && http.finalUrl && normaliseUrl(http.finalUrl) !== pageUrl) notes.push({ key: 'note_redirected', subs: [http.finalUrl] });
  if (status == null && isWeb) notes.push({ key: 'note_status_unknown', subs: [] });
  if (star && google && star.allowed !== google.allowed) notes.push({ key: star.allowed ? 'note_robots_google_only' : 'note_robots_star_only', subs: [] });
  if (robotsInfo.nofollow) notes.push({ key: 'note_nofollow', subs: [] });

  const verdict = { indexable: reasons.length === 0, reasons, notes };
  if (verdict.indexable) add('indexability', 'pass', 'issue_indexable');
  else reasons.forEach((x) => add('indexability', 'error', x.key, x.subs));
  if (robotsTxt.state === 'ok' && google && google.allowed) add('indexability', 'pass', 'issue_robots_allowed');
  if (robotsTxt.state === 'missing') add('indexability', 'pass', 'issue_robots_missing');
  if (status != null && status >= 200 && status < 300) add('indexability', 'pass', 'issue_status_ok', [String(status)]);

  // -- Basics
  if (!head.lang) add('overview', 'warning', 'issue_lang_missing');
  else add('overview', 'pass', 'issue_lang_ok', [head.lang]);
  if (!head.viewport) add('overview', 'warning', 'issue_viewport_missing');
  else if (!/width\s*=\s*device-width/i.test(head.viewport)) add('overview', 'warning', 'issue_viewport_fixed');
  else add('overview', 'pass', 'issue_viewport_ok');
  if (!head.declaredCharset) add('overview', 'warning', 'issue_charset_missing');
  else add('overview', 'pass', 'issue_charset_ok');
  const words = (r.text || {}).words || 0;
  if (words < 200) add('overview', 'warning', 'issue_thin_content', [String(words)]);
  else add('overview', 'pass', 'issue_word_count_ok', [String(words)]);

  // -- Headings
  const hItems = (r.headings || {}).items || [];
  const counts = (r.headings || {}).counts || [0, 0, 0, 0, 0, 0];
  let prev = 0;
  let skips = 0;
  let empty = 0;
  const outline = hItems.map((h) => {
    const skip = prev > 0 ? h.level > prev + 1 : h.level > 1;
    const item = Object.assign({}, h, { skip, skipFrom: prev });
    if (skip) skips++;
    if (!h.text) empty++;
    prev = h.level;
    return item;
  });
  if (counts[0] === 0) add('headings', 'error', 'issue_h1_missing');
  else if (counts[0] > 1) add('headings', 'warning', 'issue_h1_multiple', [String(counts[0])]);
  else add('headings', 'pass', 'issue_h1_ok');
  if (skips) add('headings', 'warning', 'issue_heading_skips', [String(skips)]);
  else if (hItems.length) add('headings', 'pass', 'issue_heading_order_ok');
  if (empty) add('headings', 'warning', 'issue_heading_empty', [String(empty)]);

  // -- Schema
  const schema = analyzeSchema(r.schema || {});
  const schemaParseErrors = schema.blocks.filter((b) => b.error).length;
  if (schemaParseErrors) add('schema', 'error', 'issue_schema_parse', [String(schemaParseErrors)]);
  const schemaPropErrors = schema.errors - schemaParseErrors;
  if (schemaPropErrors > 0) add('schema', 'error', 'issue_schema_props', [String(schemaPropErrors)]);
  if (schema.warnings > 0) add('schema', 'warning', 'issue_schema_recommended', [String(schema.warnings)]);
  const anyStructured = schema.blocks.length || (schema.microdata && schema.microdata.items) || (schema.rdfa && schema.rdfa.items);
  if (!anyStructured) add('schema', 'warning', 'issue_schema_none');
  else if (!schema.errors) add('schema', 'pass', 'issue_schema_ok', [String(schema.blocks.length)]);

  // -- Social
  const og = (r.social || {}).og || {};
  const tw = (r.social || {}).twitter || {};
  const missingOg = ['og:title', 'og:description', 'og:image', 'og:url', 'og:type'].filter((k) => !hasValue(og[k]));
  if (missingOg.length) add('social', 'warning', 'issue_og_missing', [missingOg.join(', ')]);
  else add('social', 'pass', 'issue_og_ok');
  if (!hasValue(tw['twitter:card'])) add('social', 'warning', 'issue_twitter_card_missing');
  else add('social', 'pass', 'issue_twitter_ok', [tw['twitter:card']]);
  const ogImage = og['og:image'] || og['og:image:url'] || og['og:image:secure_url'] || tw['twitter:image'] || tw['twitter:image:src'] || null;
  if (og['og:image'] && !/^https?:\/\//i.test(og['og:image'])) add('social', 'warning', 'issue_og_image_relative');
  const social = {
    og,
    twitter: tw,
    preview: {
      title: og['og:title'] || tw['twitter:title'] || title || '',
      description: og['og:description'] || tw['twitter:description'] || desc || '',
      image: ogImage ? normaliseUrl(ogImage, r.url) : null,
      site: og['og:site_name'] || '',
      domain: r.host || '',
      card: tw['twitter:card'] || null,
    },
    missingOg,
  };

  // -- Links
  const L = r.links || {};
  if (L.empty) add('links', 'warning', 'issue_links_empty', [String(L.empty)]);
  if (L.js) add('links', 'warning', 'issue_links_js', [String(L.js)]);
  if (!L.internal && isWeb) add('links', 'warning', 'issue_links_no_internal');
  if (!L.empty && !L.js && L.total) add('links', 'pass', 'issue_links_ok', [String(L.total)]);

  // -- Images
  const I = r.images || {};
  if (I.missingAlt) add('images', 'warning', 'issue_img_alt', [String(I.missingAlt)]);
  if (I.missingDims) add('images', 'warning', 'issue_img_dims', [String(I.missingDims)]);
  if (I.total && !I.missingAlt) add('images', 'pass', 'issue_img_alt_ok', [String(I.total)]);

  const summary = { errors: 0, warnings: 0, passed: 0 };
  for (const i of issues) {
    if (i.level === 'error') summary.errors++;
    else if (i.level === 'warning') summary.warnings++;
    else if (i.level === 'pass') summary.passed++;
  }
  const total = summary.errors + summary.warnings + summary.passed;
  summary.score = total ? Math.max(0, Math.round(((summary.passed + summary.warnings * 0.5) / total) * 100)) : 0;

  const ai = analyzeAi(r, schema, googleDirectives);

  return {
    pageUrl,
    ai,
    title: titleInfo,
    description: descInfo,
    canonical,
    robots: robotsInfo,
    robotsTxt,
    hreflang,
    verdict,
    outline,
    headingCounts: counts,
    schema,
    social,
    issues,
    summary,
  };
}
