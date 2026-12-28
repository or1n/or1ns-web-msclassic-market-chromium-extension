# MSClassic Market Export

**A Chrome extension that reads public market pages into your local hub**

![Manifest V3](https://img.shields.io/badge/Manifest_V3-4285F4?style=flat-square&logo=googlechrome&logoColor=white) ![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=flat-square) ![no build step](https://img.shields.io/badge/no_build_step-555555?style=flat-square) [![Apache 2.0](https://img.shields.io/badge/licence-Apache_2.0-blue?style=flat-square)](LICENSE)

[What it does](#what-it-does) · [Features](#features) · [How it is built](#how-it-is-built) · [Run](#run) · [Security](#security) · [Credits](#credits-and-licence)

<img src="docs/screenshots/01-panel.png" width="213" alt="MSClassic Market Export">

## What it does

- Reads prices, listings and sales on the sites you visit.
- Quick scan, lists and hunting from a side dock.
- Sends declared fields to the hub on your PC (two page readers send page HTML, see Security).

Screenshots use public pages; personal data is covered; dark theme.

## Features

| Feature | What you get |
| --- | --- |
| **Quick scan** | Tick catalogue items by type, name, price, missing or stale, then scan them. |
| **Lists** | Items you track: add by ID, URL, name or page, filter, tick and scan. |
| **Hunt** | Find listings with the stats you want, by class, kind, type, level and name. |
| **Dock: progress, results and log** | One dock with percent, items and time left; errors are kept and show in the log, with a Retry button, and a version line with a Refresh button that compares the extension with the hub. |
| **Reading the sites** | Reads only the fields the hub needs; no page is stored. Works on cozy.markets, meso.watch, meowdb, kerning.gg, g2g, ClassicRank and nexon.com, each with its own panel. |
| **Item charts** | When a cozy.markets item page holds a chart, the extension reads the chart library's own data (Chart.js, Highcharts, ECharts, ApexCharts, Plotly; SVG lines only as a last resort) in the page on its secret channel and sends the series to the hub. |
| **UI scale** | One slider from 50 to 300 percent that applies to every surface. |
| **Icons and updates** | The toolbar button fetches missing item icons; the extension reloads when its files change. |

### Feature screenshots

<table>
<tr>
<td valign="top"><b>Quick scan</b><br><br><img src="docs/screenshots/03-quick-scan.png" width="213" alt="Quick scan"></td>
<td valign="top"><b>Lists</b><br><br><img src="docs/screenshots/04-lists.png" width="213" alt="Lists"></td>
<td valign="top"><b>Hunt</b><br><br><img src="docs/screenshots/05-hunt.png" width="213" alt="Hunt"></td>
</tr>
</table>

<table>
<tr>
<td valign="top"><b>Dock: progress, results and log</b><br><br><img src="docs/screenshots/02-console.png" width="204" alt="Dock: progress, results and log"></td>
<td valign="top"><b>Panel at 100 percent</b><br><br><img src="docs/screenshots/07-scale-100.png" width="236" alt="Panel at 100 percent"></td>
</tr>
</table>

**Panel at 150 percent**

<img src="docs/screenshots/08-scale-150.png" width="354" alt="Panel at 150 percent">

## How it is built

<img src="docs/diagrams/how-it-works.svg" width="900" alt="How MSClassic Market Export works">

| Layer | How |
| --- | --- |
| **Extension** | Manifest V3, content script per site plus one service worker; Shadow DOM panel; no libraries |
| **Back end** | Posts to the local MSClassic hub through an allow-listed relay |
| **Data** | Declared fields are sent (meowdb item cards and the ClassicRank page go as HTML, parsed by the hub, not stored). Market data is always read again |
| **Speed** | Reads the page's own JSON where possible; static data already held is skipped; several requests in flight under a per-site gap and count per window, timed in the worker so hidden tabs do not slow them |
| **Safety** | `storage`, `alarms` and `declarativeNetRequestWithHostAccess` permissions and the listed hosts only; per-site limits (meowdb history: 280 a day, then it stops until the next UTC day), `Retry-After` respected, a block stops; cookie popups are refused, never accepted; device token on hub calls |
| **Quality** | File and load-order checks run with every release |

The extension reaches the hub only on its default port (`shared/apps.json`); for another port, edit the entries in `manifest.json`.

### Coding notes

- **Platform**: Manifest V3, plain JavaScript content scripts and one service worker (`background.js`). No build step, no libraries.
- **Per-site panels**: `core.js` holds `SITE_LAYOUT`, so each site shows only its own panel and readers.
- **Direct readers over page scraping**: the page's own JSON, feed rows or a public API are read instead of page text; each reader posts to its own hub route and no page is stored. Every request goes through one shared, adaptive per-site gate, and a block stops the reading.
- **Static data is skipped, market data never**: `need.js` asks the hub what it already holds, and per-item watermarks send only rows newer than the hub's newest.
- **Cheap background work**: one worker relays hub calls through an allow list, icons sync rarely in bulk, timers pause in hidden tabs.
- **Job tabs only**: pictures, fonts and video of the permitted hosts are not loaded in a tab that runs a job; normal browsing is untouched.
- **Security**: permissions `storage`, `alarms` and `declarativeNetRequestWithHostAccess` plus the listed hosts only; hub calls carry a device token and pass a fixed route list; no page is stored.
- **Tests**: file and load-order checks run from the hub via `node scripts/check.mjs`.

### Shared helpers per site

What each site part takes from the shared parts (`core.js`, `fetch.js` and the rest of the `MSC` namespace; `ids.js` reads kerning.gg's item index).

| Site | Parts | Helpers used |
| --- | --- | --- |
| cozy.markets | `site-cozy.js`, `cozy-pages.js` | `MAX_PAGES`, `WINDOW_SECONDS`, `checkpoint`, `ctl`, `getHub`, `getJson`, `getKey`, `hubCall`, `jobBanner`, `log`, `marks`, `need`, `needForget`, `pageChannel`, `polled`, `pool`, `pure`, `sendToHub`, `setKey`, `shape`, `siteFetch`, `step`, `toPoint` |
| meowdb | `site-meowdb.js` | `PREFS_KEY`, `banner`, `checkpoint`, `ctl`, `getKey`, `hideBanner`, `holdReload`, `hubCall`, `jobBanner`, `log`, `marks`, `need`, `pageChannel`, `pure`, `sendToHub`, `siteFetch`, `sleep`, `statusBar` |
| meso.watch | `site-mesowatch.js` | `PREFS_KEY`, `banner`, `clean`, `getHub`, `getKey`, `hideBanner`, `hubCall`, `log`, `marks`, `needForget`, `needOrder`, `pageChannel`, `parseCount`, `parseMesos`, `parsePct`, `polled`, `pure`, `sendToHub`, `setKey`, `shape`, `siteFetch` |
| kerning.gg | `kerning.js`, `ids.js` | `siteFetch` |
| g2g | `g2g.js` | none |
| ClassicRank | `classicrank.js` | `siteFetch` |
| nexon.com | `nexon.js` | `siteFetch` |

## Run

1. Start the hub.
2. Open `chrome://extensions`, turn on **Developer mode**.
3. **Load unpacked** and pick this folder.

## Security

No personal data is kept in the repository. Two readers send page HTML to the hub on your PC: the meowdb item card (the page as you see it, signed in) and the ClassicRank fashion page. The hub parses it and does not store it.

Data handed over by the in-page reader is untrusted: a page script that runs first can learn the channel name, so every field is shape-checked.

Report a problem privately through this repository's GitHub security advisories.

## Related

**MSClassic suite:** [Hub](https://github.com/or1n/or1ns-web-msclassic-hub) · [Sin Builder](https://github.com/or1n/or1ns-web-msclassic-sin-builder) · [Scroll Lab](https://github.com/or1n/or1ns-web-msclassic-scroll-lab) · [Market](https://github.com/or1n/or1ns-web-msclassic-market) · [NX Portfolio](https://github.com/or1n/or1ns-web-msclassic-nx-portfolio) · [Maple Watch](https://github.com/or1n/or1ns-web-msclassic-maple-watch) · [MWatch](https://github.com/or1n/or1ns-web-msclassic-mwatch) · [Tray](https://github.com/or1n/or1ns-web-msclassic-tray)

[All repositories](https://github.com/or1n/or1ns-web-apps) · [Shared UI library](https://github.com/or1n/or1ns-web-shared)

## Credits and licence

MapleStory and its art, sprites, icons and game data are by **Nexon** (originally Wizet). Used non-commercially, as a fan project not affiliated with or endorsed by Nexon.

Community data comes from [cozy.markets](https://cozy.markets/), [meso.watch](https://meso.watch/), [meowdb](https://meowdb.com/msclassic), [kerning.gg](https://kerning.gg/), [g2g.com](https://www.g2g.com/), [ClassicRank](https://classicrank.com/), [nexon.com](https://www.nexon.com/maplestory/) and belongs to its makers. Thank you.

Code and design by or1n, under the [Apache License 2.0](LICENSE) ([NOTICE](NOTICE)). Third-party material is listed in [CREDITS.md](CREDITS.md) and keeps its own terms.

<!-- shared:begin -->
> [!NOTE]
> **How this is made.** I'm a software developer (or1n). I build and learn in the open and use AI coding assistants, mainly Claude (Anthropic), to draft, review and explain code. I design, test and decide every change myself.
<!-- shared:end -->
