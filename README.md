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

### Screenshots

**Stack.** Chrome extension (Manifest V3): a content script per site reads public market pages, and a side panel shows the results. It posts only declared fields to the hub (port 8770). Pixel-art theme.

#### Side panel

The extension panel on a market page: scan status, lists and the Hunt view.

<img src="docs/screenshots/01-panel.png" width="210" alt="Side panel">

#### Console drawer with the live log

The drawer under the panel with the live log of reads, retries and the hub's answers.

<img src="docs/screenshots/02-console.png" width="216" alt="Console drawer with the live log">

#### Dock header: status, log controls, text size

The dock header: connection status, log controls and the text-size setting.

<img src="docs/screenshots/06-dock.png" width="216" alt="Dock header: status, log controls, text size">

#### Panel at 100 % scale

The panel at normal size.

<img src="docs/screenshots/07-scale-100.png" width="251" alt="Panel at 100 % scale">

#### Panel at 150 % scale

The same panel at 150 %, with the layout and the pixel text kept sharp.

<img src="docs/screenshots/08-scale-150.png" width="316" alt="Panel at 150 % scale">

#### Light theme

The panel in the light theme.

<img src="docs/screenshots/99-light.png" width="226" alt="Light theme">

Dark theme, transparent PNG, one isolated element, rounded corners, tight crop; one light-theme shot per repo.

![Quick scan tab](docs/screenshots/03-quick-scan.png)
![Lists tab](docs/screenshots/04-lists.png)
![Hunt tab](docs/screenshots/05-hunt.png)

<!-- showcase:end -->

## Features

### Panel tabs
- Quick scan, Lists, Items and Hunt, each with a one-line purpose under the tab bar.
- Quick scan: tick catalogue items by type, name, price, missing or stale, then scan them.
- Items: add by ID, URL, name or page, filter, tick and scan.
- Hunt: find listings with the stats you want, by class, kind, type, level and name.

### Reading the sites
- Reads only the fields the hub needs and never saves whole pages.
- Works on cozy.markets, meso.watch, meowdb, kerning.gg, g2g, ClassicRank and nexon.com, each with its own panel.
- Polite polling: one request per 1.2 seconds, backoff on 429 and 503, and a poll at most every 30 minutes.
- Sends only what is newer than the hub already holds.

### Progress and feedback
- One dock with progress, results and a log.
- Progress shows percent, items and time left; errors are kept and show in the log, with a Retry button.
- Version line with a Refresh button that compares the extension with the hub.

### Look
- One UI scale slider from 50 to 300 percent that applies to every surface.
- Light theme.

<!-- credits:begin -->

## Thanks and credits

MapleStory and all its art, sprites, icons and game data are by Nexon (originally Wizet). The game art and data used here were extracted from the MapleStory Classic client at `C:/Nexon/Library/maplestorycw` (client version 779, extracted 13 Dec 2026), with our own extractor, `msclassic/apps/hub/tools/wz` (a PKG1 `.wz` reader and an encrypted `.ms` pack reader; `ms-file.mjs` is ported from [WzComparerR2](https://github.com/Kagamia/WzComparerR2), MIT), by or1n. Used non-commercially; all rights belong to Nexon.

Open source, and no credit is taken for any dataset. What the game client does not hold comes from players' sites, which belong to their makers. The extension reads public pages of [cozy.markets](https://cozy.markets/), [meso.watch](https://meso.watch/), [meowdb](https://meowdb.com/msclassic), [kerning.gg](https://kerning.gg/), [g2g.com](https://www.g2g.com/), [ClassicRank](https://classicrank.com/) and [nexon.com](https://www.nexon.com/maplestory/) and sends only the declared fields to the hub. Thank you.
<!-- credits:end -->

> Reads the public market and database pages you browse (cozy.markets, meso.watch, meowdb) with your own browser session and sends them to the local hub. Nothing leaves your PC.

Part of [or1n's web apps](https://github.com/or1n/or1ns-web-apps) · repo `or1ns-web-msclassic-market-chromium-extension` · tool

## What it does

- Tabs (cozy.markets): Quick scan, Lists, Items and Hunt (see "Tabs and results"); every tab has a one-line purpose under the tab bar and as its tooltip.
- Reading, not saving pages: every site part reads only the fields the hub needs (prices, sold lists, listings, drop rates, megaphone medians, meso rates, worn counts, nexon.com news and crate posts) and sends them to the matching hub route. Whole pages are never saved. The panel and the console follow the site they run on (SITE_LAYOUT in core.js).
- Reads meowdb item cards and the site's category lists into the hub.
- Direct readers (December 2026), each posting declared fields and showing its last run in the panel:
  - **meso.watch**: the per-world `/data/markets/<World>/list.json` the page itself loads (handed over by `inject.js`; fetched once from the page origin if the page did not load it) goes to `POST /api/mesowatch/list`, in chunks of 1000 items.
  - **kerning.gg**: the megaphone feed is read row by row (item, scroll level, stat line, side, price, vs recent %, seller, time, world) and posted to `POST /api/megaphone/feed` (max 300 rows per post); the item panel's 7-day medians still go to `POST /api/megaphone`.
  - **cozy.markets**: the public JSON `/api/items?page=&size=100&sort=last_at&dir=desc` is read from the page origin, politely: one request per 1.2 s, `429`/`503` and `Retry-After` honoured with backoff, `If-None-Match` sent when an ETag is known, stop at the first page with nothing newer than the last run, at most every 30 minutes. Rows go to `POST /api/price-points`.

## Run

Chrome: `chrome://extensions`, Developer mode, Load unpacked, pick this folder. Start the hub first.

## Built with

Manifest V3, plain JavaScript content scripts and one service worker (`background.js`), no build step and no libraries.
- **Per-site panels**: `core.js` holds `SITE_LAYOUT`, so each site (cozy.markets, meso.watch, meowdb, kerning.gg, g2g, ClassicRank, nexon.com) shows only its own panel and readers (`site-*.js`, `kerning.js`, `g2g.js`, `classicrank.js`, `nexon.js`).
- **Direct readers over page scraping**: the page's own JSON (meso.watch `list.json`, passed by `inject.js`), feed rows (kerning.gg) or the public API (cozy.markets, rate-limited) are read instead of the page text; each posts only declared fields to its hub route.
- **Static data is skipped, market data never**: `need.js` asks `GET /api/need` (ETag, `since`) and skips only STATIC ids the hub holds (meowdb cards, icons, item places, saved nexon posts). Market data (prices, listings, sold, sales, averages, snapshots, price history, megaphone rows, meso rates, worn amounts) is always read whenever it is on the page or being scanned; only what is SENT is trimmed by per-item watermarks (below).
- **cozy.markets**: the 30 min list poller files every changed row it pages (no row is dropped, no early stop because the hub is fresh; still 1.2 s apart, ETag, Retry-After backoff, stop at the first page nothing newer than the last run). `cozy-history` and `items-scan` scan every selected item (`only_missing`, `force` and `MSC.cozyPlan` no longer drop anything). `item-places` are posted only for items the hub has no place for (static).
- **Cheap background work**: one worker relays hub calls (`relay.js` allow list), icons sync rarely and in bulk (40 per run, alarm `icon-batch`), timers pause in hidden tabs.
- **Tests**: file and load-order checks run from the hub (`lib/extension-files.test.mjs`) via `node scripts/check.mjs`.
- **Security**: permissions `storage` and `alarms` only plus the listed hosts; calls to the hub carry a device token (`X-Hub-Token`); no page text is ever saved or sent.

## Related repos

| Repo | Relation |
| --- | --- |
| [or1ns-web-apps](https://github.com/or1n/or1ns-web-apps) | umbrella: links every repo as a submodule |
| [or1ns-web-msclassic-hub](https://github.com/or1n/or1ns-web-msclassic-hub) | used by this repo |

## Data and privacy

This repo holds methods (code, algorithms, parsers, tests). Personal data (saved profiles, holdings, databases, downloaded copies of other sites) stays on the PC and is never committed.

## Saving changes

From the umbrella repo: `node scripts/sync.mjs "what changed"` checks only the changed files, runs the tests, refuses private-looking files, commits and pushes.

## Hunt (December 2026)
Classes are chips (Warrior, Mage, Bowman, Thief and "Any class" for gear every class can wear), Kind is Weapons or Clothes and gear, upgrade slots sit at the top of the stats card, each stat row has a trash bin and one "+ Add stat" button, the mouse wheel changes a number or dropdown under the pointer, a place reads "Ch X Room X". Job kinds: `list-prices`, `items-scan`, `equip-db`, `history-scan`, `card-scan`, `mesowatch-scan`; a finished job closes its tab.

## What changed (December 2026)
- One dock: progress, results and the log (Log button) are in one card; the old separate console is gone.
- Errors are kept across page loads (last 200) and show in the Log.
- Version line with a Refresh button: compares this extension with the hub's build.
- Meowdb history runs try each item on its own and retry the failed ones once, so one failure no longer ends a run early.
- Hunt: class and gender, kind and type, and level range and name each on their own row; tabs for Equips, Weapons, Scrolls, Cash shop, Crates, Use items and Scan all (the Crates tab takes a crate name).
- Results are tables (one listing per row).

## cozy.markets names (checked on the live site, December 2026)
- Categories (`cat`): Equip, Use, Setup, Etc, Cash.
- Equip subs (`sub`): Bottom, Bow, Cape, Claw, Crossbow, Dagger, Earring, Gloves, Hat, One-Handed Axe, One-Handed Blunt Weapon, One-Handed Sword, Overall, Polearm, Shield, Shoes, Spear, Staff, Top, Two-Handed Axe, Two-Handed Blunt Weapon, Two-Handed Sword, Wand.
- Use subs: Arrow, Box, Buff, Food, Meso Pouch, Other, Pet Food, Potion, Return Scroll, Scroll, Summoning Sack, Throwing Star.
- Cash subs: Bottom, Cape, Coupon, Earring, Eye Accessory, Face Accessory, Gloves, Hat, Megaphone, Other, Overall, Pet, Pet Equip, Pet Skill, Ring, Scroll, Shoes, Storage, Store Permit, Top, Weapon, Weather Effect.
- Setup subs: Other. Etc subs: Crafting Material, Gem, Misc, Monster Drop, Ore & Mineral, Other, Quest Item, Stimulator.
- Classes (`job`): Warrior, Mage, Bowman, Thief, Any. Mage is the class (Magician is its first job, like Rogue is for Thief); Pirate is not out yet. Items can list several classes (for example "Warrior/Thief").
- Levels (`lvl`, bracket start): 0, 10, 20, 30, 40, 50 (50 = 50 and up).
- Crates (`crate`, under Cash): dec2, blackfriday, nov18, nov4, halloween, launch, founders, aurora.

## Background work (kept cheap)
- Permissions: `storage` and `alarms` (no new host permission). The icon sync waits for a quiet moment by itself; it does not use the `idle` permission.
- Item icons from cdn.meowdb.com: one run every 10 minutes (alarm `icon-batch`), 40 icons per run, sent to the hub in one request (`POST /api/icons/meowdb-bulk`). A run is skipped, with no request at all, while the browser is in use (chrome.idle, 60 s), while a site tab is reading (a pinned job tab or a request slot taken in the last 30 s), and for the rest of the day after 3 runs in a row that kept nothing. The toolbar button and the panel's "Get icons" skip these checks. One summary line per run goes to the hub log.
- The build check (auto reload) runs every 2 minutes, not every minute.
- Page timers: the passive list reader waits for a burst of page changes to end (400 ms on meso.watch, 1.8 s on cozy.markets) and does nothing in a hidden tab; the kerning.gg readers run every 5 s and 8 s and only in a visible tab; the console clamp timers skip hidden tabs.
- The relay now also allows `GET /api/game/status` and `POST /api/game/extract` (the panel's game card).

## What the hub still needs (December 2026)
**Watermarks (incremental market reads).** `MSC.marks(site, ds)` asks `GET /api/need?site=..&marks=1&ds=..` (paged 2000, kept 60 s in memory and in `chrome.storage` as a fallback) and returns a Map id -> { ts, sig }: the hub's newest time and newest row signature per item (cozy: hub item id; meso.watch: game id; meowdb: meowdb id; megaphone: world). An item with no mark, or an unreachable hub, means read and send everything. Pure helpers are on `MSC.pure` (`globalThis.MSCPure`, in `need.js`, tested in `lib/extension-files.test.mjs`): `rowsSince(rows, mark, {tsOf, sigOf})` keeps rows at or after the mark time (equal times are kept; the hub drops repeats by signature), or in signature mode (no usable time) rows up to and including the row with the mark signature, or all rows when the signature is not found; `pageDone(pageRows, mark, ..)` ends a newest-first read at the first page that is all strictly older (or holds the signature), so one overlap page is always read; `avgDue(markTs, now)` is true when the hub's newest value is an hour old or older (`AVG_REFRESH_S = 3600`, same constant in `lib/need.mjs`), or has no mark; `pointFor` empties usual and trend when not due; `sinceDay`, `sinceTs`, `daysBack` build the history request (`OVERLAP_DAYS = 2`, `OVERLAP_HOURS = 2`). Rules applied: average-type prices (usual, median, p25/p75, trend, ask median, snapshot) are sent only when due; listings (only newer, the lowest price is always kept), sold/sales rows, megaphone shouts (per world) and history days (from the newest day minus the overlap; meowdb `days=N` instead of `all`, meso.watch history filtered, meso.watch sold lists filtered) are sent only when newer. The meso.watch list reader and the cozy poller decide per row. Reading is never skipped.

**Listings are a snapshot, not events.** The hub stores one scan per read and treats the newest scan as what is for sale now, so an item's current listings are always sent whole. Only events (sold rows, history points, megaphone shouts) are sent as "newer than the hub's newest".

`need.js` adds `MSC.need(site)`: it asks the hub (`GET /api/need`, relayed by the worker) once, keeps the answer in `chrome.storage` until its `fresh_until` ends, then asks again with `?since=<stamp>` (the hub answers `{ same: true }` when nothing changed). The lookup has `skip(dataset, id)` (true only for static datasets: market datasets have no `fresh` list), `needs`, `list`, `have` and `line()`. If the hub cannot be reached nothing is skipped. Used by: the meowdb card job and card auto-save (skip cards the hub holds), the cozy detail/icon jobs and the Hunt icon upload (only icons the game files and hub lack), and the nexon reader (skips saved posts, except the newest sale posts that are edited in place). Each panel shows `hub has X, still needs Y`. Not tried in Chrome yet.

**Date filter on the site's side (cozy sold rows).** The sightings read asks for `sort=last_at&dir=desc&within=<seconds since the hub's newest sale plus the 2 h overlap>` (at most 7 days), so an item that sold nothing new answers with an empty first page. Listings stay a whole snapshot.

**Scheduled polling (hub `/api/source-state`).** Before a poll the cozy list poller and the meso.watch list read ask the hub for the source's state: they skip while `ok_now` is false, send `If-None-Match` / `If-Modified-Since` from the stored validators, report the status, validators, `changed` and `Retry-After` after the poll, and use the returned `interval_s` for the next one (cozy.markets). If the hub is off the fixed 30 min cadence, the 1.2 s gap and the 429 backoff apply as before. kerning.gg megaphone reads the open page only (no request of its own), so there is nothing to schedule there. The relay allow-list gained exactly `source-state` (GET and POST); no manifest permission changed.

## Tabs and results
One Hunt tab: 1 Which items (kind chips, classes, gender, type, level, name), 2 Stats it must have (multi-stat, all/any, upgrade slots), 3 Start hunt (window, sort, **Start hunt**, **Stop**, Filter again) with a live progress line (percent, items, time left) and the results table below. The old Stats and Results tabs are part of it; saved presets and stat rules are unchanged.

| Tab | Purpose | Reads | Writes to the hub |
| --- | --- | --- | --- |
| Quick scan | tick catalogue items by type, name, price, missing, stale; scan them | cozy.markets listings | scans, price points |
| Lists | saved filters and favourite lists: show or scan | the catalogue | scans |
| Items | the catalogue: add by ID, URL, name or page; filter; tick; scan | item pages, listings | `/api/catalog`, scans |
| Hunt | find listings with the wanted stats | item lists, listings, item details, icons | `/api/ingest`, price points, item detail, icons |
| Prices, Item and crates, reader panes | meso.watch table, meowdb card and crates, nexon, g2g, kerning, ClassicRank | the page | their own hub routes |

The tabs are views over shared state (catalogue, selection, prefs) and one request gate (`fetch.js`) with one pause/stop (`MSC.ctl`), so only one job reads at a time. Results go to the hub (SQLite) which serves the web apps; the extension keeps only the catalogue and its prefs in `chrome.storage.local`. The hunt table is rebuilt from the last scan or the hub.

## One UI scale and the slider
`feedback.js` holds `MSC.uiScale`: the scale (50 to 300 %, any whole percent) is stored once (`msc.scale`), applied as `--scale` on every surface (panel, dock, console drawer, banner; other tabs follow through `storage.onChanged`) and every length is `calc(N * var(--u))` with `--u: calc(1px * var(--scale))`. The drawer placement uses the same scale. The slider is drawn at a fixed pixel size (it does not scale while you drag it), uses pointer capture, reads the value from the track rectangle measured at drag start, previews the value and applies the scale on release (arrow keys, PageUp/PageDown, Home/End, wheel and the number box work; `aria-valuenow`). The panel keeps its top-left corner and is clamped into the window.

## Feedback module
`MSC.ui` (`feedback.js`): `progress(job, {done,total,label})` (the dock banner: bar, percent, rate, time left; moving bar plus elapsed time when the total is unknown), `finish`, `forget`, `busy(button, work, {label})` (disabled, spinner, "Saving…", restored), `flash(el)`, `toast(text, {undo})`, `scaleSlider`. Every action button of the panel runs through `busy`; an error status shows a **Retry** that repeats the same step; saves of the catalogue (debounced 600 ms, sent only when something changed, "Saving N items…" then a Saved toast) and prefs flash a confirmation without moving the layout. The pure helpers (`clampScale`, `valueFromPointer`, `keyValue`, `anchorClamp`, `progressInfo`, `progressText`, `fmtDuration`, `backendLabel`, `busyLabel`, `pageWindow`, `needRefresh`) are on `globalThis.MSCUiPure`, tested in `feedback.test.mjs`, and can be copied to the web apps, MWatch and the tray.

## Items tab speed
Saved rows are drawn first and the hub is refreshed in the background; only the visible tab is drawn; the item list shows 60 rows with "Show more"; a tab not drawn yet shows a "Drawing the list" line first; the hub load yields between pages. Console lines (`perf: ...`) show the tab-ready time after each click, draws over 30 ms and page blocks over 120 ms.
