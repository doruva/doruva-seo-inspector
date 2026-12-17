# Privacy policy

*Doruva SEO Inspector, version 1.0.0. Last updated 3 December 2026.*

Doruva SEO Inspector does not collect, store or transmit any personal data. Doruva has no server that the extension talks to.

## What the extension can access

The extension requests two permissions:

* **activeTab**: gives temporary access to the tab you are looking at, and only after you click the extension's toolbar button. It does not give access to other tabs or to your browsing history.
* **scripting**: lets the popup run the inspection script in that tab.

It has no host permissions, no content scripts that run automatically and no background script. If you never click the button, the extension never runs on any page.

## What happens when you click the button

1. The inspection script reads the page you are on: title, meta tags, headings, links, images, structured data and similar SEO information.
2. From inside that page, it makes three requests **to the same website** (same origin):
   * `/robots.txt`, to check whether search engines and AI crawlers may crawl the page;
   * `/llms.txt`, to check whether the site offers an overview for AI assistants;
   * one `HEAD` request for the page URL (or `GET` if the server rejects `HEAD`), to read the HTTP status and the `X-Robots-Tag` header.

   These requests go only to the site you are already visiting, are made like the page's own requests, and their results are shown to you and then discarded.
3. The results are displayed in the popup. When the popup closes, they are gone.

## What the extension never does

* No analytics, telemetry, crash reporting or tracking.
* No requests to Doruva or any third party.
* No remote code: all code, fonts and images are inside the package. The popup uses the default Manifest V3 content security policy.
* No storage of the pages you inspect.

## Things you choose to do

* **Image previews.** The Images and Social tabs show thumbnails of images that the inspected page itself references. Your browser loads them from their original addresses, usually from its cache. You can turn previews off in the popup settings.
* **Rich Results Test and Schema.org validator buttons** open those websites in a new tab with the page URL, only when you click them. From then on, those sites' own privacy policies apply.
* **Copy and Export** put a report on your clipboard or save a JSON file to your computer. Nothing is uploaded.
* **Language and image preview settings** are kept in the extension's local storage on your device.

## Contact

Questions about privacy: [doruva.com](https://doruva.com).
