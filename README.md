# MSClassic Market Export, Chrome extension (or1ns-web-msclassic-market-chromium-extension)

**A Chrome extension that reads public market pages into the local hub**

<!-- shared:begin -->
> **How this is made.** I'm a software developer (or1n). I build and learn in the open and use AI coding assistants, mainly Claude (Anthropic), to draft, review and explain code. I design, test and decide every change myself. This is stated openly.
<!-- shared:end -->

<!-- showcase:begin -->

[![Open repo](https://img.shields.io/badge/Open%20repo-or1ns--web--msclassic--market--chromium--extension-2ea043?style=for-the-badge&logo=github)](https://github.com/or1n/or1ns-web-msclassic-market-chromium-extension)

**MSClassic:** [Hub (Wiki)](https://github.com/or1n/or1ns-web-msclassic-hub) · [Sin Builder](https://github.com/or1n/or1ns-web-msclassic-sin-builder) · [Scroll Lab](https://github.com/or1n/or1ns-web-msclassic-scroll-lab) · [Market](https://github.com/or1n/or1ns-web-msclassic-market) · [NX Portfolio](https://github.com/or1n/or1ns-web-msclassic-nx-portfolio) · [Chrome extension](https://github.com/or1n/or1ns-web-msclassic-market-chromium-extension) · [Tray](https://github.com/or1n/or1ns-web-msclassic-tray)  
**Personal:** [Planner](https://github.com/or1n/or1ns-web-personal-planner) · [Resume Builder](https://github.com/or1n/or1ns-web-personal-resume) · [Invoices](https://github.com/or1n/or1ns-web-personal-invoices) · [Expense Splitter](https://github.com/or1n/or1ns-web-personal-splitter) · [App Inventory](https://github.com/or1n/or1ns-web-personal-app-inventory) · [Tray](https://github.com/or1n/or1ns-web-personal-tray)  
**Monoframe:** [Monoframe site](https://github.com/or1n/or1ns-web-monoframe)  
**Shared base:** [Shared UI/UX library](https://github.com/or1n/or1ns-web-shared)

**Theme.** The pixel-art MapleStory style, used only by the MapleStory Classic web apps, MWatch and the Chrome extension. It has a pixel loading bar with percent and time left.

### How the extension works

![How the extension works](docs/diagrams/how-it-works.svg)

<img src="docs/screenshots/01-panel.png" width="210" alt="The extension side panel">

**Stack.** Chrome extension (Manifest V3): a content script per site reads public market pages, and a side panel shows the results. It posts only declared fields to the hub (port 8770). Pixel-art theme.

**Coding methods.** Manifest V3 readers per site, a Shadow DOM panel loaded only on sites that need it (a second content script at document_idle), polite pollers, jobs that resume from a checkpoint, and an allow-listed relay to the hub.

<!-- showcase:end -->

## Features

### Quick scan
Tick catalogue items by type, name, price, missing or stale, then scan them.

<img src="docs/screenshots/03-quick-scan.png" width="216" alt="Quick scan tab">

### Lists
Items you track: add by ID, URL, name or page, filter, tick and scan.

<img src="docs/screenshots/04-lists.png" width="216" alt="Lists tab">

### Hunt
Find listings with the stats you want, by class, kind, type, level and name.

<img src="docs/screenshots/05-hunt.png" width="216" alt="Hunt tab">

### Dock: progress, results and log
One dock with percent, items and time left; errors are kept and show in the log, with a Retry button, and a version line with a Refresh button that compares the extension with the hub. The log has two filters: a level select (All, Info+, Warnings+, Errors) and a step select (every line, or only the lines of one job step, listed as the steps appear).

<img src="docs/screenshots/02-console.png" width="216" alt="Console drawer with the live log">

<img src="docs/screenshots/06-dock.png" width="216" alt="Dock header">

### Reading the sites
Reads only the fields the hub needs and never saves whole pages. Works on cozy.markets, meso.watch, meowdb, kerning.gg, g2g, ClassicRank and nexon.com, each with its own panel. Polite polling: one request per 1.2 seconds, backoff on 429 and 503, a poll at most every 30 minutes, and only what is newer than the hub already holds.

### Item charts
When a cozy.markets item page holds a chart, the extension reads the chart library's own data (Chart.js, Highcharts, ECharts, ApexCharts, Plotly; SVG lines only as a last resort) in the page on its secret channel and files the series under the item at the hub (`POST /api/site/item-charts`, table `item_chart_series`). No picture is taken. Opening an item page does it once; the hub job **Item charts** (`chart-data`) does it for items without a chart, one page every few seconds, with progress, Stop and Retry on the Jobs page. A page without such a chart sends nothing.

### UI scale
One slider from 50 to 300 percent that applies to every surface.

<img src="docs/screenshots/07-scale-100.png" width="251" alt="Panel at 100 % scale">

<img src="docs/screenshots/08-scale-150.png" width="316" alt="Panel at 150 % scale">

<!-- credits:begin -->

## Thanks and credits

MapleStory and all its art, sprites, icons and game data are by Nexon (originally Wizet). The game art and data used here were extracted from the MapleStory Classic client at `C:/Nexon/Library/maplestorycw` (client version 779, extracted 13 Dec 2026), with our own extractor, `msclassic/apps/hub/tools/wz` (a PKG1 `.wz` reader and an encrypted `.ms` pack reader; `ms-file.mjs` is ported from [WzComparerR2](https://github.com/Kagamia/WzComparerR2), MIT), by or1n. Used non-commercially; all rights belong to Nexon.

Open source, and no credit is taken for any dataset. What the game client does not hold comes from players' sites, which belong to their makers. The extension reads public pages of [cozy.markets](https://cozy.markets/) (item sources and daily history, deals, shop stock without any shop or player name, market numbers; its Data API is not used), [meso.watch](https://meso.watch/), [meowdb](https://meowdb.com/msclassic), [kerning.gg](https://kerning.gg/), [g2g.com](https://www.g2g.com/), [ClassicRank](https://classicrank.com/) and [nexon.com](https://www.nexon.com/maplestory/) and sends only the declared fields to the hub. Thank you.
<!-- credits:end -->



## How it is built

- **Platform**: Manifest V3, plain JavaScript content scripts and one service worker (`background.js`). No build step, no libraries.
- **Per-site panels**: `core.js` holds `SITE_LAYOUT`, so each site shows only its own panel and readers.
- **Direct readers over page scraping**: the page's own JSON, feed rows or a public API are read (rate-limited: 1.2 s apart, ETag, `Retry-After` backoff) instead of page text. Each reader posts only declared fields to its own hub route; whole pages are never saved.
- **Static data is skipped, market data never**: `need.js` asks the hub what it already holds, and per-item watermarks send only rows newer than the hub's newest.
- **Cheap background work**: one worker relays hub calls through an allow list, icons sync rarely in bulk, timers pause in hidden tabs.
- **Security**: permissions `storage` and `alarms` plus the listed hosts only; hub calls carry a device token; no page text is saved or sent.
- **Tests**: file and load-order checks run from the hub via `node scripts/check.mjs`.

More in [docs/DEVELOPER.md](docs/DEVELOPER.md).

## What each part uses from the shared helpers

`core.js` creates the `MSC` namespace (DOM builder `h`, `put`, storage `getKey`/`setKey`, names and ids `clean`, `slug`, `itemIdOf`, constants). `fetch.js` adds the polite fetching (`siteFetch`, `getJson`, `gate`, `pool`, item and list page readers). `ids.js` is not a library: it runs only on kerning.gg, reads that site's public item index once a day and posts it to the hub with its own call, so no other part uses it. Only the names a part reads from `core.js` and `fetch.js` are listed (the hub relay, console, passive and need helpers have their own files). Parts that list none read through the other helpers or stand alone.

| Part | From `core.js` | From `fetch.js` | From `ids.js` |
| --- | --- | --- | --- |
| `site-cozy.js` | `MAX_PAGES`, `WINDOW_SECONDS`, `getKey`, `setKey` | `checkpoint`, `getJson` | no |
| `site-meowdb.js` | `PREFS_KEY`, `getKey`, `sleep` | `PACE`, `jobBanner`, `siteFetch` | no |
| `site-mesowatch.js` | `PREFS_KEY`, `clean`, `getKey`, `setKey` | none | no |
| `jobs.js` | `MAX_PAGES`, `WINDOW_SECONDS`, `ctl`, `sleep` | `JOB_SAY`, `PACE`, `checkpoint`, `fetchItemPage`, `getJson`, `jobBanner`, `pool`, `rateLimit`, `siteFetch` | no |
| `passive.js` | `PREFS_KEY`, `ago`, `clean`, `getKey` | none | no |
| `banner.js` | `siteLayout` | none | no |
| `panel.js` | `CATALOG_KEY`, `CATEGORIES`, `PREFS_KEY`, `SEED`, `ago`, `ctl`, `genderOfId`, `getKey`, `h`, `newItem`, `put`, `setKey`, `siteLayout` | `itemsOnThisPage`, `jobBanner` | no |
| `panel-scan.js` | `DELAY_MS`, `WINDOW_SECONDS`, `ago`, `guessCategory`, `h`, `itemIdOf`, `newItem`, `put`, `sleep`, `slug` | `fetchItemPage`, `fmt`, `gate`, `getJson`, `itemsOnThisPage`, `siteFetch`, `usualOf`, `walkListPages` | no |
| `panel-hunt.js` | `ago`, `ctl`, `genderOfId`, `getKey`, `h`, `put`, `setKey` | `gate`, `pool`, `siteFetch` | no |
| `panel-quick.js` | `CATEGORIES`, `ago`, `getKey`, `h`, `put` | `itemsOnThisPage` | no |
| `panel-view.js` | `h` | none | no |
| `console.js` | `ctl`, `h`, `put`, `siteLayout` | `requestsView` | no |
| `cozy-pages.js` | none | `getJson`, `jobBanner` | no |
| `need.js` | `getKey`, `setKey` | none | no |
| `feedback.js` | none | none | no |
| `relay.js` | `HUB` | none | no |
| `fetch.js` | `DELAY_MS`, `clean`, `ctl`, `guessCategory`, `itemIdOf`, `sleep` | none | no |
| `ids.js` | none | none | itself (own hub call) |
| `kerning.js` | none | none | no |
| `g2g.js` | none | none | no |
| `nexon.js` | none | none | no |
| `classicrank.js` | none | none | no |

## Run

Chrome: `chrome://extensions`, Developer mode, Load unpacked, pick this folder. Start the hub first.

## Related repos

| Repo | Relation |
| --- | --- |
| [or1ns-web-apps](https://github.com/or1n/or1ns-web-apps) | umbrella: links every repo |
| [or1ns-web-msclassic-hub](https://github.com/or1n/or1ns-web-msclassic-hub) | receives what the extension reads |

## Security and licence

Personal data stays on the PC and is never committed. Code is (c) or1n under the Attribution License in [LICENSE](LICENSE).

## Rules for changes
Captured data is hostile, permissions stay minimal and every save to the hub is keyed by the game item id with its source link: see this folder's `AGENTS.md` and [`shared/UI-RULES.md`](../../../../shared/UI-RULES.md).
