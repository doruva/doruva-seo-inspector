/*
 * WebExtension namespace shim. Firefox exposes `browser` (and `chrome`),
 * Chrome only `chrome`. In Manifest V3 both return promises from the APIs
 * used here, so no callback wrapping is needed.
 */
export const api = globalThis.browser && globalThis.browser.runtime ? globalThis.browser : globalThis.chrome;
