# MSClassic Market Export (Chrome extension)

> Reads the public market and database pages you browse (cozy.markets, meso.watch, meowdb) with your own browser session and sends them to the local hub. Nothing leaves your PC.

Part of [or1n's web hub](https://github.com/or1n/or1ns-web-hub) · repo `or1ns-web-hub-msclassic-market-extension` · tool

## What it does

- Items and Hunt tabs: scan listings, presets, multi-stat hunt, history capture (sales and market snapshots).
- Automatic capture: every page you open on those sites is saved once every 12 hours; the "Capture this page" button also saves scripts and styles.
- Reads meowdb item cards and the site's category lists into the hub.

## Run

Chrome: `chrome://extensions`, Developer mode, Load unpacked, pick this folder. Start the hub first.

## Built with

Manifest V3, plain JavaScript.

## Related repos

| Repo | Relation |
| --- | --- |
| [or1ns-web-hub](https://github.com/or1n/or1ns-web-hub) | umbrella: links every repo as a submodule |
| [or1ns-web-hub-msclassic-hub](https://github.com/or1n/or1ns-web-hub-msclassic-hub) | used by this repo |

## Data and privacy

This repo holds methods (code, algorithms, parsers, tests) and game data. Personal data (saved profiles, holdings, databases, raw captures of other sites) stays on the PC and is never committed.

## Saving changes

From the umbrella repo: `node scripts/sync.mjs "what changed"` checks only the changed files, runs the tests, refuses private-looking files, commits and pushes.
