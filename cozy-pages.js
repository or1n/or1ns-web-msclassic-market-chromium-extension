// MSClassic extension, cozy.markets page readers (ROADMAP D7): when YOU open one of these pages, the fields it shows go to the hub as inert data.
//  /items/<id>   -> where the item comes from (the page's own /api/items/<id>/sources) and its daily history (the page's own /trade-api/history/items/<id>?days=365)
//  /deals        -> deal rows without the seller
//  /shops/<name> -> the stock rows and the place (channel, room); never the shop title, owner or key
//  /market       -> today's numbers
// Nothing is clicked, nothing is guessed: one read per page view of exactly what the page itself shows or asks for. Parsers: parse-cozy.js (fixture tests).
(() => {
  const MSC = globalThis.MSC, P = globalThis.MSCCozyParse;
  if (!MSC || !P) return;
  const { getJson, log, sendToHub } = MSC;
  const itemId = (href) => { const m = /^\/items\/(\d+)(?:[/?#]|$)/.exec(href || ""); return m ? Number(m[1]) : null; };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const main = () => document.querySelector("main") || document.body;
  const rowsFor = async (sel, min = 1) => { for (let i = 0; i < 12; i++) { const n = main().querySelectorAll(sel); if (n.length >= min) return [...n]; await sleep(500); } return []; };

  async function readItem(id) {
    const src = P.parseSources(await getJson(`/api/items/${id}/sources`));
    if (src.length) await sendToHub("/api/site/item-sources", { item: id, sources: src });
    const days = P.parseHistory(await getJson(`/trade-api/history/items/${id}?days=365`));
    if (days.length) await sendToHub("/api/site/item-history", { item: id, days });
    log("ok", `cozy.markets item ${id}: ${src.length} source(s), ${days.length} day(s) sent`);
  }
  async function readDeals() {
    const links = await rowsFor("a[href^='/items/']");
    const rows = [];
    for (const a of links) { const tr = a.closest("tr"); const r = tr && P.parseDealRow(itemId(a.getAttribute("href")), tr.innerText); if (r) rows.push(r); }
    if (rows.length) { const res = await sendToHub("/api/site/deals", { rows: rows.slice(0, 200) }); log("ok", `cozy.markets deals: ${rows.length} row(s) read, ${res?.filed || 0} new`); }
  }
  async function readShop() {
    const links = await rowsFor("tr a[href^='/items/']");
    const ids = links.map((a) => itemId(a.getAttribute("href"))).filter((x) => x != null);
    const s = P.parseShop(main().innerText, ids);
    if (s.rows.length) { const res = await sendToHub("/api/site/shop", { channel: s.channel ?? undefined, room: s.room ?? undefined, rows: s.rows.slice(0, 300) }); log("ok", `cozy.markets shop: ${s.rows.length} row(s) read, ${res?.filed || 0} new`); }
  }
  async function readMarket() {
    await rowsFor("main", 1); await sleep(1500);
    const p = P.parsePulse(main().innerText);
    if (p) { await sendToHub("/api/site/pulse", p); log("ok", "cozy.markets market: today's numbers sent"); }
  }

  let last = "";
  async function tick() {
    if (document.hidden) return;
    const path = location.pathname;
    if (path === last) return;
    last = path;
    try {
      const im = /^\/items\/(\d+)$/.exec(path);
      if (im) await readItem(Number(im[1]));
      else if (path === "/deals") await readDeals();
      else if (/^\/shops\/[^/]+$/.test(path)) await readShop();
      else if (path === "/market") await readMarket();
    } catch (e) { log("warn", `cozy.markets page read failed: ${String(e.message || e)}`); }
  }
  setTimeout(() => { tick(); setInterval(tick, 2000); }, 2500);
})();
