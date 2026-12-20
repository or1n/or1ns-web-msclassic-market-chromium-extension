// MSClassic extension, cozy.markets page readers (ROADMAP D7): when YOU open one of these pages, the fields it shows go to the hub as inert data.
//  /items/<id>   -> where the item comes from (the page's own /api/items/<id>/sources) and its daily history (the page's own /trade-api/history/items/<id>?days=365)
//  /items/<id> also -> the chart on the page: the chart library's own data (Chart.js, Highcharts, ECharts, ApexCharts, Plotly, SVG last), read by inject.js in the page on request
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

  // The chart reader lives in the page (inject.js, MAIN world). It is asked on the per-load-secret channel (core.js) and answers on it; asked again every 1.5 s until the chart has drawn.
  let waiter = null;
  MSC.pageChannel.on((e) => { const j = e.data && e.data.json; if (!waiter || !j || j.msc !== "charts") return; const c = P.parseCharts(j); if (c.length) waiter(c); });
  const readPageCharts = (timeoutMs = 9000) => new Promise((resolve) => {
    const t0 = Date.now(), ask = () => document.dispatchEvent(new CustomEvent("msc-" + MSC.pageChannel.nonce + "-read"));
    const stop = (c) => { if (waiter === stop) waiter = null; clearInterval(iv); resolve(c); };
    waiter = stop; ask();
    const iv = setInterval(() => { if (Date.now() - t0 > timeoutMs) stop([]); else ask(); }, 1500);
  });
  // chart of the open item page -> the hub, under the item (the hub resolves the site id through the item identity layer); returns the number of series sent
  async function readItemCharts(id) {
    const charts = await readPageCharts();
    if (!charts.length) return 0;
    const res = await sendToHub("/api/site/item-charts", { item: id, charts });
    const n = charts.reduce((a, c) => a + c.series.length, 0);
    log("ok", `cozy.markets item ${id}: ${n} chart series read (${res?.filed || 0} new or changed, ${res?.kept || 0} unchanged${res?.unmatched ? ", item unknown to the hub" : ""})`);
    return n;
  }
  Object.defineProperties(MSC, { readItemCharts: { get: () => readItemCharts, enumerable: true } });

  async function readItem(id) {
    const src = P.parseSources(await getJson(`/api/items/${id}/sources`));
    if (src.length) await sendToHub("/api/site/item-sources", { item: id, sources: src });
    const days = P.parseHistory(await getJson(`/trade-api/history/items/${id}?days=365`));
    if (days.length) await sendToHub("/api/site/item-history", { item: id, days });
    log("ok", `cozy.markets item ${id}: ${src.length} source(s), ${days.length} day(s) sent`);
    if (!MSC.jobBanner) await readItemCharts(id);   // a running job reads the chart itself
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
