# MSClassic Market Export (Chrome extension)

Reads the public market pages you browse (cozy.markets, meso.watch, meowdb, g2g) with your own browser session and sends what it reads to the
local MSClassic hub (`http://127.0.0.1:8770`). Nothing leaves your PC.

- Items tab: lists (presets), scan selected items, cheapest listing from the last 30 minutes with seller, shop, channel and room.
- Hunt tab: type / class / gender / level / name filters, several stats at once, scans the site's own lists.
- History: every scan saves the market numbers and the sales seen (who sold, shop, channel, room, price, time).
- Capture page: saves the page's HTML, visible text, network calls, scripts and styles to the hub for study.

Private data is never in this repository: it only holds the code that reads and sends it.
