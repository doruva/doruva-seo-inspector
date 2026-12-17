# Store listing (English)

## Name
Doruva SEO Inspector

## Short description (Chrome summary, max 132 characters)
Inspect meta tags, headings, schema, social tags, links, images and indexability of any page in one click.

(106 characters. Same text as `extDescription` in `_locales/en/messages.json`.)

## Category
- Chrome Web Store: Developer Tools
- Firefox Add-ons: Web Development (secondary: Search Tools)

## Language
English (default) and Turkish

## Full description

Doruva SEO Inspector shows the SEO essentials of any web page in one click: is it indexable, what will its search snippet look like, is its structured data valid, how will it look when shared?

Click the toolbar button and you get seven tabs:

OVERVIEW
• Indexability verdict with the exact reasons (noindex, X-Robots-Tag, robots.txt, HTTP status, canonical)
• Title and meta description with character count and estimated pixel width, with a warning when they are likely to be cut off in search results
• Canonical, meta robots, language, viewport, charset, word count and H1 count
• A quick score with errors, warnings and passed checks

HEADINGS
• H1 to H6 outline, skipped levels, empty headings, missing or multiple H1s

SCHEMA
• Every JSON-LD block, parsed, with @graph support and a readable JSON view
• Parse errors with line and column
• Microdata and RDFa counts
• Checks for Article/BlogPosting, Product, Organization, LocalBusiness, BreadcrumbList and FAQPage
• One-click buttons to open Google's Rich Results Test and the Schema.org validator

SOCIAL
• Open Graph and X (Twitter) card tags with share previews and missing-tag warnings

LINKS
• Internal, external, nofollow, sponsored and ugc counts, links without text, javascript: links, and a filterable list

IMAGES
• Missing and empty alt text, missing width/height, lazy loading, thumbnails and intrinsic sizes

INDEXING
• meta robots, meta googlebot and the X-Robots-Tag header
• robots.txt matched against the current URL for all crawlers and Googlebot, with correct longest-match rules and * and $ wildcards
• AI visibility: AI search and AI training crawler access, llms.txt and entity profiles (sameAs)
• hreflang alternates and canonical analysis

Plus: copy a summary, export the full report as JSON, dark and light themes, English and Turkish.

PRIVATE BY DESIGN
The extension only runs when you click it, and only on that tab. It uses just two permissions (activeTab and scripting), has no background script, no analytics and no remote code. The only network requests are three same-origin requests to the site you are inspecting (robots.txt, llms.txt and the page itself, to read the HTTP status and headers). Nothing is sent to Doruva or anyone else.

FREE AND OPEN SOURCE
Made by Doruva, the team behind the free Doruva SEO plugin for WordPress. Licensed under GPL-2.0-or-later.

## Single purpose (Chrome review form)
Show an SEO report for the page in the current tab (meta tags, headings, structured data, social tags, links, images and indexability) when the user clicks the toolbar button.

## Permission justifications (Chrome review form)

**activeTab**
Gives the extension temporary access to the current tab only after the user clicks the toolbar button, so it can read that page's HTML to build the SEO report. No other tab is ever accessed and nothing runs without a click.

**scripting**
Used with activeTab to run the inspection function (src/collector.js) in the current tab once per click. The function reads the DOM and returns plain JSON to the popup. It also requests the site's own robots.txt, llms.txt and the page URL (same origin) to report crawl rules, AI visibility, the HTTP status and the X-Robots-Tag header.

**Host permissions**
None requested.

**Remote code**
No. All JavaScript is included in the package. No eval, no remote scripts, default Manifest V3 CSP.

## Data usage disclosures (Chrome)
- Does not collect any of the listed data types.
- Does not sell or transfer user data to third parties.
- Does not use or transfer data for purposes unrelated to the single purpose.
- Does not use or transfer data to determine creditworthiness or for lending.

Privacy policy URL: link to PRIVACY.md in the public repository.

## Firefox data collection
`data_collection_permissions: { required: ["none"] }` in the Firefox manifest.

## Assets
- Icon: icons/icon-128.png
- Screenshots (1280x800): store/screenshots/en-*.png
- Small promo tile (440x280): store/promo-small-440x280.png
