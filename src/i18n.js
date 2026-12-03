/*
 * Translations. Strings live in _locales/<lang>/messages.json so the store
 * listing and manifest use the same files. They are loaded directly (from the
 * extension package, not the network) so the user can switch language in the
 * popup without changing the browser language.
 *
 * Substitutions use {1}, {2}, ... in the message text.
 */
import { api } from './browser.js';

export const LANGUAGES = ['en', 'tr'];
let current = 'en';
let messages = {};
let fallback = {};

async function load(lang) {
  const res = await fetch(api.runtime.getURL(`_locales/${lang}/messages.json`));
  return res.json();
}

export function detectLanguage() {
  let ui = 'en';
  try {
    ui = (api.i18n && api.i18n.getUILanguage && api.i18n.getUILanguage()) || navigator.language || 'en';
  } catch (e) {
    ui = navigator.language || 'en';
  }
  const base = ui.toLowerCase().split(/[-_]/)[0];
  return LANGUAGES.includes(base) ? base : 'en';
}

export async function initI18n(pref) {
  current = pref && LANGUAGES.includes(pref) ? pref : detectLanguage();
  fallback = await load('en');
  messages = current === 'en' ? fallback : await load(current);
  document.documentElement.lang = current;
  return current;
}

export function lang() {
  return current;
}

export function t(key, subs) {
  const entry = messages[key] || fallback[key];
  let text = entry ? entry.message : key;
  if (subs && subs.length) {
    text = text.replace(/\{(\d)\}/g, (m, n) => {
      const v = subs[Number(n) - 1];
      return v == null ? '' : String(v);
    });
  }
  return text;
}

export function has(key) {
  return !!(messages[key] || fallback[key]);
}

/** Apply data-i18n (text) and data-i18n-title (title + aria-label) attributes. */
export function translateDom(root) {
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.getAttribute('data-i18n'));
  for (const el of root.querySelectorAll('[data-i18n-title]')) {
    const v = t(el.getAttribute('data-i18n-title'));
    el.title = v;
    el.setAttribute('aria-label', v);
  }
}

export function formatNumber(n) {
  try {
    return new Intl.NumberFormat(current).format(n);
  } catch (e) {
    return String(n);
  }
}
