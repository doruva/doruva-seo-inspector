/*
 * Small DOM helpers. Page content is untrusted, so everything is built with
 * createElement/textContent; there is no HTML string parsing anywhere.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * h('div', { class: 'x', text: 'hello', title: '...' }, child, 'text', ...)
 * Supported props: class, text, title, dataset, style (object), on (object of
 * listeners), and plain attributes (string values). href/src go through
 * safeUrl() so only http(s) and data:image URLs are ever assigned.
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = String(v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'style') {
        for (const [sk, sv] of Object.entries(v)) el.style.setProperty(sk, sv);
      } else if (k === 'on') {
        for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
      } else if (k === 'href' || k === 'src') {
        const safe = safeUrl(v, k === 'src');
        if (safe) el.setAttribute(k, safe);
      } else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
  }
  append(el, children);
  return el;
}

export function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

export function safeUrl(u, allowDataImage) {
  if (!u) return null;
  try {
    const url = new URL(u);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
    if (allowDataImage && url.protocol === 'data:' && /^data:image\/(png|jpe?g|gif|webp|avif|svg\+xml)[;,]/i.test(u)) return u;
  } catch (e) {
    return null;
  }
  return null;
}

/** Icon from a fixed set of path data; never from page input. */
export function icon(name) {
  const paths = {
    check: 'M4 10.5l3.5 3.5L16 6',
    warn: 'M10 3l7.5 13h-15L10 3zm0 5v3.5m0 2.5v.01',
    error: 'M10 2.5a7.5 7.5 0 1 1 0 15 7.5 7.5 0 0 1 0-15zM7 7l6 6m0-6l-6 6',
    info: 'M10 2.5a7.5 7.5 0 1 1 0 15 7.5 7.5 0 0 1 0-15zM10 9v5m0-7.5v.01',
    external: 'M8 4H4.5v11.5H16V12M11 3.5h5.5V9M16.5 3.5L9 11',
    chevron: 'M7 5l5 5-5 5',
  };
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'ico ico--' + name);
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute('d', paths[name] || paths.info);
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', '1.8');
  p.setAttribute('stroke-linecap', 'round');
  p.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(p);
  return svg;
}

/** Pretty JSON with token colouring, built from text nodes and spans. */
export function jsonView(value, maxChars) {
  let text;
  try {
    text = JSON.stringify(value, null, 2);
  } catch (e) {
    text = String(value);
  }
  const pre = h('pre', { class: 'json' });
  const limit = maxChars || 80000;
  if (text.length > limit) {
    pre.textContent = text.slice(0, limit) + '\n\u2026';
    return pre;
  }
  const re = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
  let last = 0;
  let m;
  const frag = document.createDocumentFragment();
  while ((m = re.exec(text))) {
    if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
    let cls = 'j-num';
    if (m[1]) cls = m[2] ? 'j-key' : 'j-str';
    else if (m[3]) cls = 'j-lit';
    const span = document.createElement('span');
    span.className = cls;
    span.textContent = m[1] || m[0];
    frag.appendChild(span);
    if (m[2]) frag.appendChild(document.createTextNode(m[2]));
    last = re.lastIndex;
  }
  if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
  pre.appendChild(frag);
  return pre;
}
