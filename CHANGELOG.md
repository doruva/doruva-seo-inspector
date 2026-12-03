# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [semantic versioning](https://semver.org/).

## [1.0.0] - 2026-12-03

First public release.

### Added
- One-click inspection of the current tab with `activeTab` and `scripting` only.
- Overview: indexability verdict with reasons, HTTP status, language, title and meta description with character counts and pixel width estimates, canonical, meta robots, viewport, charset, word count, H1 count and an errors/warnings/passed summary.
- Headings: H1 to H6 outline with skipped-level, empty heading and missing or multiple H1 warnings.
- Schema: JSON-LD parsing with `@graph` support, pretty JSON view, parse errors with line and column, microdata and RDFa counts, checks for Article, Product, Organization, LocalBusiness, BreadcrumbList and FAQPage, links to the Rich Results Test and the Schema.org validator.
- Social: Open Graph and X card tags with share previews and missing-tag warnings.
- Links: counts by type and rel, empty anchors, `javascript:` links and a filterable list.
- Images: alt, dimensions and lazy-loading checks with thumbnails and intrinsic sizes.
- Indexing: meta robots, meta googlebot, `X-Robots-Tag`, canonical, hreflang and a same-origin `robots.txt` check with RFC 9309 matching.
- Copy as text and export as JSON.
- Light and dark themes following the system.
- English and Turkish interface.
- Chrome and Firefox packages from one codebase (`build.py`).
