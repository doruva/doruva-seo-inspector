<p align="center"><a href="https://doruva.com"><img src=".github/assets/social-preview.png" alt="Doruva SEO Inspector" width="100%"></a></p>

<h1 align="center"><img src="icons/icon-48.png" alt="" width="40" height="40" align="top"> Doruva SEO Inspector</h1>

<p align="center">Inspect the meta tags, headings, structured data, social tags, links, images and indexability of any web page in one click. Free, open source and private.</p>

<p align="center"><img alt="version 1.1.0" src="https://img.shields.io/badge/version-1.1.0-0e7a57?style=flat-square"> <img alt="Chrome 110+" src="https://img.shields.io/badge/Chrome-110%2B-4285f4?style=flat-square"> <img alt="Firefox 140+" src="https://img.shields.io/badge/Firefox-140%2B-ff7139?style=flat-square"> <img alt="Manifest V3" src="https://img.shields.io/badge/Manifest-V3-555?style=flat-square"> <a href="LICENSE"><img alt="license GPLv2+" src="https://img.shields.io/badge/license-GPLv2%2B-0b0f14?style=flat-square"></a></p>

<p align="center">Chrome Web Store (coming soon) · Firefox Add-ons (coming soon) · Made by <a href="https://doruva.com">Doruva</a></p>

## Features

Click the toolbar button on any page. The extension reads the page once, makes three small same-origin requests and shows the results in seven tabs.

**Overview**
* Indexability verdict at the top: *Indexable* or *Not indexable*, with the reasons.
* URL, HTTP status and language.
* Title and meta description with character count and an estimated pixel width (measured with Arial 20 px and 14 px, close to Google's results page), with a warning above about 580 px and 920 px.
* Canonical (self, other, missing, multiple), meta robots, viewport, charset, word count and H1 count.
* A score with the number of errors, warnings and passed checks.

**Headings**: H1 to H6 outline, skipped levels, empty headings, missing or multiple H1s.

**Schema**
* Every JSON-LD block, parsed, with its `@type`s, a collapsible pretty JSON view and parse errors with line and column. `@graph` is supported.
* Microdata (`itemscope`/`itemtype`) and RDFa counts and types.
* Checks for common types: Article/BlogPosting (headline, author), Product (name, offers with price), Organization (name, url), LocalBusiness and its subtypes (name, address), BreadcrumbList and FAQPage.
* Buttons that open the page in Google's Rich Results Test and the Schema.org validator.

**Social**: Open Graph and X (Twitter) card tags, a rendered share preview and an X card preview, with warnings for missing tags.

**Links**: total, internal and external counts, nofollow/sponsored/ugc, links without anchor text and `javascript:` links, plus a filterable list.

**Images**: count, missing alt, empty (decorative) alt, missing width/height, lazy loading, and a list with thumbnails and intrinsic sizes.

**Indexing**
* `meta robots` and `meta googlebot`.
* The `X-Robots-Tag` header, read with a same-origin request.
* Canonical analysis and hreflang alternates (x-default, self reference, invalid or duplicate codes).
* `robots.txt`, fetched from the same origin and matched against the current path for `User-agent: *` and Googlebot, with longest-match Allow/Disallow precedence and `*` and `$` wildcards (RFC 9309).
* **AI visibility**: robots.txt access for AI search crawlers (OAI-SearchBot, ChatGPT-User, Claude-SearchBot, PerplexityBot…) and AI training crawlers (GPTBot, ClaudeBot, Google-Extended, CCBot…), the site's `llms.txt`, the Organization/Person `sameAs` profiles and `nosnippet` / `max-snippet:0`.
* The final verdict.

**Also**: copy a text summary, export the full report as JSON, light and dark themes that follow the system, English and Turkish (switchable in the popup settings). Lists are capped so very large pages stay fast; collection usually takes a few milliseconds.

Pages that browsers do not let extensions read (`chrome://`, `about:`, extension stores, the PDF viewer) show a short explanation instead.

## Screenshots

<p align="center">
  <img src="docs/popup-overview-en-light.png" alt="Overview tab" width="280">
  <img src="docs/popup-schema-en-dark.png" alt="Schema tab in dark mode" width="280">
  <img src="docs/popup-indexability-en-light.png" alt="Indexing tab" width="280">
</p>
<p align="center">
  <img src="docs/popup-headings-en-light-broken-headings.png" alt="Heading outline with problems" width="280">
  <img src="docs/popup-social-en-light.png" alt="Social previews" width="280">
  <img src="docs/popup-overview-tr-dark.png" alt="Turkish interface in dark mode" width="280">
</p>

The demo pages in the screenshots are test fixtures from `tests/fixtures/`, served under the reserved `.test` domain.

## Install

**From the stores**

* Chrome Web Store: coming soon
* Firefox Add-ons: coming soon

**Load unpacked (Chrome, Edge, Brave)**

1. Download or clone this repository.
2. Open `chrome://extensions` and turn on *Developer mode*.
3. Click *Load unpacked* and select the repository folder (the one with `manifest.json`).

**Temporary add-on (Firefox)**

1. Run `python build.py` and unzip `dist/doruva-seo-inspector-firefox-1.1.0.zip`, or use the zip directly.
2. Open `about:debugging#/runtime/this-firefox` and click *Load Temporary Add-on…*.
3. Select the `manifest.json` from the unzipped folder (or the zip).

The repository's own `manifest.json` is the Chrome variant; Firefox needs the variant that `build.py` writes into the Firefox zip.

## Privacy

The extension has no servers, no analytics and no remote code. It asks only for `activeTab` and `scripting`, so it can read a page only when you click its button, and only that tab. When you do, it sends three requests to the site you are looking at (its `robots.txt`, its `llms.txt` and the page URL, to read the status and `X-Robots-Tag`), from inside that page. Nothing is sent anywhere else. See [PRIVACY.md](PRIVACY.md).

## Development

The extension is plain JavaScript modules, HTML and CSS: no framework, no bundler, no build transformation. What is in the repository is what ships.

```
manifest.json          Chrome manifest (the Firefox one is derived in build.py)
popup.html             popup markup
src/collector.js       collectPage(): runs in the page, returns plain JSON
src/analyze.js         checks, schema validation and the indexability verdict
src/robots.js          robots.txt parser and matcher
src/popup.js           popup controller and rendering
src/dom.js, i18n.js    DOM helpers (no innerHTML), translations
src/browser.js         chrome/browser namespace shim
styles/popup.css       styles, light and dark
_locales/{en,tr}       all UI strings
build.py               validation and store zips
tests/                 fixtures, fixture server, CDP test runner
tools/                 icon, screenshot and store image generators
```

Requirements for the scripts: Python 3.9+, Pillow, `websocket-client` and Google Chrome.

```sh
python build.py              # validate and write dist/*-chrome-1.1.0.zip and dist/*-firefox-1.1.0.zip
python build.py --check      # validate only
python tests/run.py          # full test suite (add --offline to skip public sites)
python tests/firefox.py      # end-to-end check of the Firefox zip in headless Firefox (needs selenium)
python tools/make_icons.py   # icons from the Doruva mark
python tools/screenshots.py  # popup screenshots into docs/
python tools/make_assets.py  # store screenshots, promo tile and banner
```

`tests/run.py` starts a small fixture server (based on `http.server`), launches headless Chrome, injects `src/collector.js` into each fixture page through an isolated world, runs `src/analyze.js` on the result and checks the output. It also inspects two public sites, measures collection time on a synthetic page with about 13,000 elements, and loads the unpacked extension to check the popup end to end. Recent Chrome builds ignore `--load-extension`, so the tests load the extension with the DevTools command `Extensions.loadUnpacked` over a pipe connection. Because headless Chrome has no toolbar to click, that test copy also gets `host_permissions`; the shipped manifest does not.

`tests/firefox.py` installs the built Firefox zip as a temporary add-on in headless Firefox through geckodriver (again with a test-only `host_permissions` entry), then checks every panel, the Turkish UI, Copy and Export, a noindex page and an `about:` page.

## License

GPL-2.0-or-later. See [LICENSE](LICENSE). Copyright Doruva.
