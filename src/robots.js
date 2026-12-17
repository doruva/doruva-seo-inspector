/*
 * robots.txt parsing and matching.
 *
 * Follows RFC 9309 and Google's documented behaviour:
 *  - A crawler obeys the group(s) whose user-agent token matches it most
 *    specifically; groups with the same token are merged. If none matches,
 *    the "*" group applies.
 *  - Within the chosen rules, the longest matching path wins. When an Allow
 *    and a Disallow rule match with the same length, Allow wins.
 *  - "*" matches any sequence of characters and "$" anchors the end.
 *  - An empty Disallow value matches nothing.
 */

const MAX_RULES = 5000;

/**
 * Parse robots.txt text into groups.
 * @param {string} text
 * @returns {{groups: Array<{agents: string[], rules: Array<{type: string, path: string, line: number}>}>, sitemaps: string[], invalidLines: number}}
 */
export function parseRobots(text) {
  const groups = [];
  const sitemaps = [];
  let current = null;
  let lastWasAgent = false;
  let invalidLines = 0;
  let ruleCount = 0;
  const lines = String(text || '').replace(/^﻿/, '').split(/\r\n|\r|\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx < 1) {
      invalidLines++;
      continue;
    }
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();

    if (key === 'user-agent' || key === 'useragent' || key === 'user agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      // Only the product token counts: "Googlebot/2.1 (compatible)" -> "googlebot".
      const token = value.split(/[\/\s]/)[0].toLowerCase();
      if (token) current.agents.push(token);
      lastWasAgent = true;
    } else if (key === 'allow' || key === 'disallow') {
      lastWasAgent = false;
      if (!current) {
        invalidLines++;
        continue;
      }
      if (ruleCount++ < MAX_RULES) current.rules.push({ type: key, path: value, line: i + 1 });
    } else if (key === 'sitemap' || key === 'site-map') {
      if (value) sitemaps.push(value);
    } else {
      // crawl-delay, host, clean-param and unknown keys end the agent run too.
      if (key === 'crawl-delay' || key === 'host' || key === 'clean-param') lastWasAgent = false;
      else invalidLines++;
    }
  }
  return { groups, sitemaps, invalidLines };
}

/**
 * Pick the rules that apply to a crawler.
 * @param {ReturnType<typeof parseRobots>} parsed
 * @param {string} agent product token, e.g. "googlebot" or "*"
 */
export function rulesFor(parsed, agent) {
  const want = String(agent || '*').toLowerCase();
  let best = null;
  let bestLen = -1;
  // Most specific match: an exact token, or the longest token that the
  // crawler name starts with (googlebot-news obeys "googlebot" if no own group).
  for (const g of parsed.groups) {
    for (const a of g.agents) {
      if (a === '*') continue;
      if (want === a || (want.startsWith(a) && want.charAt(a.length) === '-')) {
        if (a.length > bestLen) {
          bestLen = a.length;
          best = a;
        }
      }
    }
  }
  const token = best || '*';
  const rules = [];
  let matchedGroup = false;
  for (const g of parsed.groups) {
    if (g.agents.includes(token)) {
      matchedGroup = true;
      rules.push(...g.rules);
    }
  }
  return { token: matchedGroup ? token : null, rules };
}

/** Percent-encode characters that a browser would encode, leaving existing escapes intact. */
function normalisePath(p) {
  let out = '';
  for (const ch of String(p)) {
    const code = ch.codePointAt(0);
    if (code > 0x7e || code < 0x21) {
      out += encodeURIComponent(ch);
    } else {
      out += ch;
    }
  }
  // Upper-case escape sequences so %2f and %2F compare equal.
  return out.replace(/%[0-9a-f]{2}/gi, (m) => m.toUpperCase());
}

/**
 * Does a robots.txt path pattern match the given path?
 * Returns the pattern length used for precedence, or -1 for no match.
 */
export function matchPattern(pattern, path) {
  if (!pattern) return -1;
  const pat = normalisePath(pattern);
  const target = normalisePath(path);
  const anchored = pat.endsWith('$');
  const body = anchored ? pat.slice(0, -1) : pat;
  const parts = body.split('*');

  // Wildcard matching without building a RegExp from untrusted text.
  // Leftmost matching of each literal is enough because every gap is "*".
  if (parts.length === 1) {
    if (anchored) return target === body ? pat.length : -1;
    return target.startsWith(body) ? pat.length : -1;
  }
  if (!target.startsWith(parts[0])) return -1;
  let pos = parts[0].length;
  for (let i = 1; i < parts.length - 1; i++) {
    const found = target.indexOf(parts[i], pos);
    if (found === -1) return -1;
    pos = found + parts[i].length;
  }
  const last = parts[parts.length - 1];
  if (anchored) {
    if (!target.endsWith(last) || target.length - last.length < pos) return -1;
  } else if (target.indexOf(last, pos) === -1) {
    return -1;
  }
  return pat.length;
}

/**
 * Evaluate a path (pathname + search) against a rule list.
 * @returns {{allowed: boolean, rule: object|null}}
 */
export function evaluate(rules, path) {
  let best = null;
  let bestLen = -1;
  for (const r of rules) {
    if (!r.path) continue; // "Disallow:" with no value allows everything.
    const len = matchPattern(r.path, path);
    if (len < 0) continue;
    if (len > bestLen || (len === bestLen && r.type === 'allow' && best && best.type !== 'allow')) {
      best = r;
      bestLen = len;
    }
  }
  return { allowed: !best || best.type === 'allow', rule: best };
}

/**
 * Full check for the agents shown in the UI.
 * @param {{status:number|null, text:string|null, error:string|null}} fetchResult
 * @param {string} path pathname + search of the page
 */
export function checkRobots(fetchResult, path) {
  const out = { state: 'unknown', agents: [], sitemaps: [], invalidLines: 0 };
  if (!fetchResult || fetchResult.skipped) {
    out.state = 'skipped';
    return out;
  }
  if (fetchResult.error || fetchResult.status == null) {
    out.state = 'error';
    return out;
  }
  const st = fetchResult.status;
  if (st >= 400 && st < 500) {
    // Google: a 4xx robots.txt means no restrictions.
    out.state = 'missing';
    for (const a of ['*', 'googlebot']) out.agents.push({ agent: a, allowed: true, rule: null, token: null });
    return out;
  }
  if (st >= 500) {
    // Google: a server error is treated as a full disallow for the time being.
    out.state = 'server-error';
    for (const a of ['*', 'googlebot']) out.agents.push({ agent: a, allowed: false, rule: null, token: null });
    return out;
  }
  const parsed = parseRobots(fetchResult.text || '');
  out.state = 'ok';
  out.sitemaps = parsed.sitemaps.slice(0, 50);
  out.invalidLines = parsed.invalidLines;
  out.groupCount = parsed.groups.length;
  for (const a of ['*', 'googlebot']) {
    const { token, rules } = rulesFor(parsed, a);
    const res = evaluate(rules, path);
    out.agents.push({ agent: a, token, allowed: res.allowed, rule: res.rule, ruleCount: rules.length });
  }
  return out;
}

// AI crawlers, the same lists as the Doruva SEO WordPress plugin. Answer
// crawlers fetch pages to answer a user or show them in AI search (usually
// with a link); training crawlers collect content for model training.
export const AI_ANSWER_BOTS = ['OAI-SearchBot', 'ChatGPT-User', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot', 'Perplexity-User', 'MistralAI-User'];
export const AI_TRAINING_BOTS = ['GPTBot', 'ClaudeBot', 'Google-Extended', 'Applebot-Extended', 'CCBot', 'Meta-ExternalAgent', 'Bytespider', 'cohere-training-data-crawler', 'Amazonbot'];

export function checkAiCrawlers(fetchResult, path) {
  const out = { state: 'unknown', answer: [], training: [], blockedAnswer: [], blockedTraining: [] };
  if (!fetchResult || fetchResult.skipped) {
    out.state = 'skipped';
    return out;
  }
  if (fetchResult.error || fetchResult.status == null) {
    out.state = 'error';
    return out;
  }
  const st = fetchResult.status;
  const parsed = st >= 200 && st < 300 ? parseRobots(fetchResult.text || '') : null;
  out.state = parsed ? 'ok' : (st >= 500 ? 'server-error' : 'missing');
  const verdict = (bot) => {
    if (!parsed) return { agent: bot, allowed: st < 500, token: null };
    const { token, rules } = rulesFor(parsed, bot);
    return { agent: bot, allowed: evaluate(rules, path).allowed, token };
  };
  out.answer = AI_ANSWER_BOTS.map(verdict);
  out.training = AI_TRAINING_BOTS.map(verdict);
  out.blockedAnswer = out.answer.filter((v) => !v.allowed).map((v) => v.agent);
  out.blockedTraining = out.training.filter((v) => !v.allowed).map((v) => v.agent);
  return out;
}
