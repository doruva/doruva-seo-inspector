# Notes for Firefox Add-ons (AMO) reviewers

**Add-on:** Doruva SEO Inspector 1.0.0
**Add-on ID:** `seo-inspector@doruva.com`
**License:** GPL-2.0-or-later

## Source code

The submitted package contains the original, human-readable source. Nothing is minified, transpiled, bundled or concatenated, and there is no build transformation: every `.js`, `.html` and `.css` file in the zip is byte-for-byte the file from the repository.

`build.py` only zips the files and writes a Firefox variant of `manifest.json` (adds `browser_specific_settings.gecko` and removes the Chrome-only `minimum_chrome_version`). No third-party libraries are included.

To reproduce the package: `python build.py` (Python 3.9+ and Pillow, used only to validate icon sizes). Output: `dist/doruva-seo-inspector-firefox-1.0.0.zip`.

## What the add-on does

When the user clicks the toolbar button, the popup (`popup.html`, `src/popup.js`) calls `scripting.executeScript` with the function `collectPage` from `src/collector.js` on the active tab. That function reads the DOM and returns plain JSON (title, meta tags, headings, links, images, JSON-LD text, and so on). The popup analyses it (`src/analyze.js`, `src/robots.js`) and renders the report.

## Permissions

* `activeTab`: access to the current tab, only after the user clicks the button.
* `scripting`: to run `collectPage` in that tab.

No host permissions, no content scripts, no background script.

## Network

From inside the inspected page, `collectPage` makes two same-origin requests: `GET /robots.txt` and a `HEAD` request (falling back to `GET` if the server answers 405/501) for the page URL, to read the HTTP status and the `X-Robots-Tag` header. No other requests are made. No analytics or remote code.

The popup can display images that the inspected page references (thumbnails and Open Graph image); users can turn this off in the popup settings. The "Rich Results Test" and "Schema.org validator" buttons call `tabs.create` with those public tools' URLs only when clicked.

## Security

* No `eval`, `new Function`, `innerHTML`, `outerHTML`, `insertAdjacentHTML` or `document.write`. All page-derived content is inserted with `textContent` and `createElement` (see `src/dom.js`). Links and image sources from the page are only used when they are `http:`/`https:` (or `data:image/...` for images).
* Default Manifest V3 content security policy.
* `data_collection_permissions` is declared as `none`.

## Testing

1. Load the zip via `about:debugging` → *This Firefox* → *Load Temporary Add-on*.
2. Open any normal website, for example https://wordpress.org/, and click the toolbar button.
3. On `about:` pages or addons.mozilla.org, the popup shows a message that the page cannot be inspected.
