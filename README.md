# MSClassic Market Export (Chrome extension)

<!-- shared:begin -->
> **How this is made.** I'm a software developer (or1n). I build and learn in the open and use AI coding assistants, mainly Claude (Anthropic), to draft, review and explain code. I design, test and decide every change myself. This is stated openly.
<!-- shared:end -->

<!-- credits:begin -->
## Thanks and credits

Open source, and no credit is taken for any dataset. The apps only gather what players can already see, to help players and to learn. Data and art belong to their makers: [cozy.markets](https://cozy.markets/), meso.watch, [meowdb](https://meowdb.com/msclassic), msclassicfashion.com, [maplestory.io](https://maplestory.io/), kerning.gg, henesys.gg, [OSMLib](https://osmlib.com/), and MapleStory by Nexon. Thank you.
<!-- credits:end -->

> Reads the public market and database pages you browse (cozy.markets, meso.watch, meowdb) with your own browser session and sends them to the local hub. Nothing leaves your PC.

Part of [or1n's web hub](https://github.com/or1n/or1ns-web-hub) · repo `or1ns-web-msclassic-market-chromium-extension` · tool

## What it does

- Items and Hunt tabs: scan listings, presets, multi-stat hunt, history capture (sales and market snapshots).
- Automatic capture: every page you open is saved when it opens and again whenever its content changes (a status banner at the top shows each step); "Capture + expand all" opens every collapsed part first, "Walk links" captures a whole section.
- Reads meowdb item cards and the site's category lists into the hub.

## Run

Chrome: `chrome://extensions`, Developer mode, Load unpacked, pick this folder. Start the hub first.

## Built with

Manifest V3, plain JavaScript.

## Related repos

| Repo | Relation |
| --- | --- |
| [or1ns-web-hub](https://github.com/or1n/or1ns-web-hub) | umbrella: links every repo as a submodule |
| [or1ns-web-msclassic-hub](https://github.com/or1n/or1ns-web-msclassic-hub) | used by this repo |

## Thanks and credits
Open source. This project takes no credit for any dataset: it only gathers what players can already see, to help players and to learn. Thanks to [cozy.markets](https://cozy.markets/), [meso.watch](https://meso.watch/), [meowdb](https://meowdb.com/msclassic), [msclassicfashion.com](https://msclassicfashion.com/), [maplestory.io](https://maplestory.io/), [kerning.gg](https://kerning.gg/), [henesys.gg](https://henesys.gg/) and [OSMLib](https://osmlib.com/), and to Nexon for MapleStory.

## Data and privacy

This repo holds methods (code, algorithms, parsers, tests). Personal data (saved profiles, holdings, databases, raw captures of other sites) stays on the PC and is never committed.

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
- Capture messages do not replace a running job's progress in the dock.

## cozy.markets names (checked on the live site, December 2026)
- Categories (`cat`): Equip, Use, Setup, Etc, Cash.
- Equip subs (`sub`): Bottom, Bow, Cape, Claw, Crossbow, Dagger, Earring, Gloves, Hat, One-Handed Axe, One-Handed Blunt Weapon, One-Handed Sword, Overall, Polearm, Shield, Shoes, Spear, Staff, Top, Two-Handed Axe, Two-Handed Blunt Weapon, Two-Handed Sword, Wand.
- Use subs: Arrow, Box, Buff, Food, Meso Pouch, Other, Pet Food, Potion, Return Scroll, Scroll, Summoning Sack, Throwing Star.
- Cash subs: Bottom, Cape, Coupon, Earring, Eye Accessory, Face Accessory, Gloves, Hat, Megaphone, Other, Overall, Pet, Pet Equip, Pet Skill, Ring, Scroll, Shoes, Storage, Store Permit, Top, Weapon, Weather Effect.
- Setup subs: Other. Etc subs: Crafting Material, Gem, Misc, Monster Drop, Ore & Mineral, Other, Quest Item, Stimulator.
- Classes (`job`): Warrior, Mage, Bowman, Thief, Any. Mage is the class (Magician is its first job, like Rogue is for Thief); Pirate is not out yet. Items can list several classes (for example "Warrior/Thief").
- Levels (`lvl`, bracket start): 0, 10, 20, 30, 40, 50 (50 = 50 and up).
- Crates (`crate`, under Cash): dec2, blackfriday, nov18, nov4, halloween, launch, founders, aurora.
