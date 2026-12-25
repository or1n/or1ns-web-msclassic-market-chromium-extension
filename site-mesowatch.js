// MSClassic extension, meso.watch: the table you have open and the data the page loaded, saved to the hub. Nothing is requested from the site: its
// robots.txt forbids crawling /data/. The one thing requested is its
// public /api/v1 (4 h delayed aggregates, 60 a minute, attribution required, no bulk copying), and only for the items a job asks for.
(() => {
  const MSC = globalThis.MSC;
  if (!MSC) return;   // core.js stopped early (a local app page): nothing to do here
  const {
    PREFS_KEY, banner, clean, getKey, hideBanner, log, parseCount, parseMesos,
    parsePct, sendToHub,
  } = MSC;
  // meso.watch: only the table you have open is read.
  // It has no item ids; the hub matches by name, so the same item gets prices from both sites.
  function readMesoRows() {
    const tbl = document.querySelector("table");
    if (!tbl) return [];
    const heads = [...tbl.querySelectorAll("thead th")].map((th) => th.textContent.replace(/[◆▲▼]/g, "").trim().toLowerCase());
    const col = (name) => heads.findIndex((h) => h.startsWith(name));
    const iT = col("typical"), iS = col("sales"), iTr = col("trend");
    if (iT < 0) return [];
    const out = [];
    for (const tr of tbl.querySelectorAll("tbody tr")) {
      const c = [...tr.children];
      const cell = c[0];
      if (!cell) continue;
      const nameEl = cell.querySelector("a, b, strong, [class*=name]");
      const name = clean(nameEl ? nameEl.textContent : cell.textContent).replace(/(Cash Shop|Scam watch|⚠).*$/i, "").trim();
      const usual = parseMesos(c[iT] && c[iT].textContent);
      if (!name || usual == null) continue;
      out.push({ name, usual, sold: iS >= 0 ? parseCount(c[iS] && c[iS].textContent) : null, trend: iTr >= 0 ? parsePct(c[iTr] && c[iTr].textContent) : null, last_seen: null });
    }
    return out;
  }
  // meso.watch data the page loaded for you (whole list at once, no scrolling needed). Found by shape, not by a fixed address.
  const pick = (o, keys) => { for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k]; return undefined; };
  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" ? parseMesos(v) : null);
  function biggestRows(j, depth = 0) {
    let best = [];
    if (Array.isArray(j)) { if (j.length > best.length && j.some((x) => x && typeof x === "object" && !Array.isArray(x))) best = j; for (const x of j.slice(0, 3)) { const s = depth < 3 ? biggestRows(x, depth + 1) : []; if (s.length > best.length) best = s; } }
    else if (j && typeof j === "object" && depth < 4) for (const v of Object.values(j)) { const s = biggestRows(v, depth + 1); if (s.length > best.length) best = s; }
    return best;
  }
  // The per-world market list (/data/markets/<World>/list.json): the declared fields of every item go to the hub (POST /api/mesowatch/list).
  // The page's own fetch is handed over by inject.js.
  const LIST_KEY = "msc.mesolist.v1", LIST_RE = /\/data\/markets\/([A-Za-z0-9_-]{1,40})\/list\.json$/;
  const numOrNull = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const textOrNull = (v, n) => (typeof v === "string" ? v.slice(0, n) : null);
  const listRow = (r) => {
    if (!r || typeof r !== "object" || typeof r.id !== "string") return null;
    const hist = Array.isArray(r.history) ? r.history.slice(-14).filter((p) => p && typeof p.date === "string").map((p) => ({ date: p.date.slice(0, 10), median: numOrNull(p.median), low: numOrNull(p.low), high: numOrNull(p.high), sold: numOrNull(p.sold) })) : [];
    return { id: r.id.slice(0, 40), name: textOrNull(r.name, 200), category: textOrNull(r.category, 60), price: numOrNull(r.price), p25: numOrNull(r.p25), p75: numOrNull(r.p75), low: numOrNull(r.low), high: numOrNull(r.high), trend: numOrNull(r.trend), sold: numOrNull(r.sold), askMedian: numOrNull(r.askMedian), asks: numOrNull(r.asks), sellThrough: numOrNull(r.sellThrough), lastSold: textOrNull(r.lastSold, 40), listingShops: numOrNull(r.listingShops), lowData: r.lowData === true, history: hist };
  };
  const gameIdOfRow = (r) => { const m = /^[a-z]{1,12}:0*(\d{1,10})$/i.exec(r.id); return m ? Number(m[1]) : null; };
  let listSent = "", listBusy = false;
  const hashText = (t) => { let a = 7; for (let i = 0; i < t.length; i++) a = (Math.imul(a, 31) + t.charCodeAt(i)) | 0; return t.length + "." + (a >>> 0); };
  async function fileList(world, json) {
    const arr = Array.isArray(json) ? json : biggestRows(json);
    // every row on the page is read and sent. Row by row: average-type fields (price, p25, p75, trend, askMedian) only when the hub's newest for the item is at
    // least an hour old; the live fields (low, high, sold, asks, last sold, shops) always; history days only from the hub's newest day minus the overlap.
    const P = MSC.pure; let pm = new Map(), hm = new Map();
    try { pm = await MSC.marks("meso.watch", "prices"); hm = await MSC.marks("meso.watch", "history"); } catch { /* no marks: send all */ }
    const full = MSC.shape("meso.watch list", arr, (r) => typeof r.id === "string" && typeof r.price === "number").map(listRow).filter((r) => r && r.price > 0);
    const rows = full.map((r) => {
      const gid = String(gameIdOfRow(r)), since = P.sinceDay(hm.get(gid)?.ts);
      const hist = since ? r.history.filter((p) => p.date >= since) : r.history;
      return P.avgDue(pm.get(gid)?.ts) ? { ...r, history: hist } : { ...r, history: hist, price: null, p25: null, p75: null, trend: null, askMedian: null, noAvg: true };
    });
    if (!rows.length || listBusy) return null;
    const sig = world + ":" + full.length + ":" + hashText(JSON.stringify(full));   // every sent field: a change in sold, asks or history counts
    if (sig === listSent) return null;   // the very same list again (the page reloads it): nothing new
    listBusy = true;
    try {
      let filed = 0, unmatched = 0;
      for (let i = 0; i < rows.length; i += 1000) {
        const res = await sendToHub("/api/mesowatch/list", { world, rows: rows.slice(i, i + 1000) });
        filed += res?.filed || 0; unmatched += res?.unmatched || 0;
      }
      listSent = sig; MSC.needForget("meso.watch");
      await MSC.setKey(LIST_KEY, { at: Date.now(), world, rows: rows.length, filed, unmatched, ok: true });
      log("ok", `meso.watch ${world} list: ${filed} of ${rows.length} items filed${unmatched ? `, ${unmatched} not matched to a hub item` : ""}`);
      return { filed, unmatched };
    } catch { await MSC.setKey(LIST_KEY, { at: Date.now(), world, rows: rows.length, ok: false }); return false; }
    finally { listBusy = false; }
  }
  // the hub keeps a record of when each source was last read (/api/source-state): the page's own list load is reported there
  async function notePoll(changed) {
    const call = async (path, method, body) => { try { const r = await MSC.hubCall(path, method, body); return r?.json || null; } catch { return null; } };
    const ss = await call("/api/source-state?source=meso.watch");
    if (ss && ss.ok_now === false) return;
    await call("/api/source-state", "POST", { source: "meso.watch", status: 200, changed });
  }

  const mesoSeen = new Set();
  const recentAt = new Map();  // world -> when the recent feed was last sent
  const liveSig = new Map();   // live-item id -> signature of the rows last sent
  MSC.pageChannel.on(async (e) => {
    if (e.source !== window || !e.data || !e.data.__mscdata || !/(^|\.)meso\.watch$/.test(location.hostname)) return;
    if ((await getKey(PREFS_KEY, {})).autoSave === false) return;
    const lm = (() => { try { return LIST_RE.exec(new URL(e.data.url).pathname); } catch { return null; } })();
    if (lm) { const filed = await fileList(lm[1], e.data.json); if (filed !== false) await notePoll(!!filed); }
    // an item's live listings (live-item/<world>/<type>:<game id>.json, the page re-reads it every few seconds): filed as one scan of listings, only when the rows changed
    // the world-wide recent listings (fresh/<world>.recent.json: { generated_at, rows: [{ id: "basil:<game id>", ... }] }): one batch to the hub, at most every 5 minutes
    const recent = (() => { try { return /\/fresh\/([^/]+)\.recent\.json$/i.exec(decodeURIComponent(new URL(e.data.url).pathname)); } catch { return null; } })();
    if (recent) {
      const rows = Array.isArray(e.data.json?.rows) ? e.data.json.rows.filter((r) => r && typeof r.id === "string" && Number(r.price) > 0).slice(0, 5000).map((r) => ({ id: r.id.slice(0, 30), price: Math.round(Number(r.price)), qty: Number.isFinite(Number(r.qty)) ? Number(r.qty) : 1, channel: r.channel ?? null, room: r.room ?? null, seller: typeof r.seller === "string" ? r.seller.slice(0, 40) : null, map: typeof r.map === "string" ? r.map.slice(0, 80) : null, seen: typeof r.seen === "string" ? r.seen.slice(0, 40) : null })) : [];
      if (rows.length && Date.now() - (recentAt.get(recent[1]) || 0) > 5 * 60000) {
        const before = recentAt.get(recent[1]) || 0; recentAt.set(recent[1], Date.now());
        try { const res = await sendToHub("/api/mesowatch/recent", { world: recent[1].slice(0, 40), rows }); log("ok", `meso.watch recent ${recent[1]}: ${res.listings ?? 0} listings of ${res.items ?? 0} items saved (${res.skipped ?? 0} rows skipped: not in the game files)`); } catch { recentAt.set(recent[1], before); /* hub off: sent again */ }
      }
      return;
    }
    const live = (() => { try { return /\/live-item\/[^/]+\/([a-z]+:\d+)\.json$/i.exec(decodeURIComponent(new URL(e.data.url).pathname)); } catch { return null; } })();
    if (live) {
      const src = Array.isArray(e.data.json) ? e.data.json : Array.isArray(e.data.json?.rows) ? e.data.json.rows : null;   // the file is { v, market, id, generated_at, rows } now; it used to be the bare list
      const rows = src ? src.filter((r) => r && typeof r === "object" && Number(r.price) > 0).slice(0, 500).map((r) => ({ price: Math.round(Number(r.price)), qty: Number.isFinite(Number(r.qty)) ? Number(r.qty) : 1, channel: r.channel ?? null, room: r.room ?? null, seller: typeof r.seller === "string" ? r.seller.slice(0, 40) : null, map: typeof r.map === "string" ? r.map.slice(0, 80) : null, seen: typeof r.seen === "string" ? r.seen.slice(0, 40) : null })) : [];
      const sig = rows.map((r) => [r.price, r.qty, r.channel, r.room, r.seller].join("|")).join(";");
      if (rows.length && liveSig.get(live[1]) !== sig) {
        liveSig.set(live[1], sig); if (liveSig.size > 200) liveSig.delete(liveSig.keys().next().value);
        try { const res = await sendToHub("/api/mesowatch/item", { id: live[1], rows }); log("ok", `meso.watch live ${live[1]}: ${res.listings ?? 0} listings saved${res.matched === false ? " (item not in the game files: skipped)" : ""}`); } catch { liveSig.delete(live[1]); /* hub off: sent again */ }
      }
      return;
    }
    const readRow = (r) => {
      if (!r || typeof r !== "object") return null;
      const name = pick(r, ["name", "item", "item_name", "itemName", "title"]);
      const usual = num(pick(r, ["price", "typical", "typical_price", "typicalPrice", "usual", "median", "med", "fm"]));
      if (typeof name !== "string" || usual == null) return null;
      const h = Array.isArray(r.history) ? r.history.filter((p) => p && Number.isFinite(p.median)) : [];
      const trend = h.length >= 2 && h[0].median > 0 ? Math.round(((h[h.length - 1].median - h[0].median) / h[0].median) * 100) : num(pick(r, ["trend7", "trend_7d", "trend", "week"]));
      return { name: clean(name), usual, sold: num(pick(r, ["sold", "sales", "count", "n"])), trend, last_seen: typeof r.lastSold === "string" ? r.lastSold : null };
    };
    // every list in the file; the one whose rows read best is the item table (a file can also hold a longer list of sales)
    let arr = [], pts = [];
    const scan = (j, d = 0) => {
      if (Array.isArray(j)) { if (j.length >= 5) { const p = j.map(readRow).filter(Boolean); if (p.length > pts.length) { arr = j; pts = p; } } if (d < 3) for (const x of j.slice(0, 2)) scan(x, d + 1); }
      else if (j && typeof j === "object" && d < 4) for (const v of Object.values(j)) scan(v, d + 1);
    };
    scan(e.data.json);
    if (!arr.length) arr = biggestRows(e.data.json);
    if (arr.length < 5) return;
    const path = (() => { try { return new URL(e.data.url).pathname; } catch { return String(e.data.url); } })();
    log("info", `meso.watch data ${path}: ${arr.length} rows, ${pts.length} readable (fields: ${Object.keys(arr[0] || {}).join(", ").slice(0, 160)})`);
    // an item's sold list (item/<type>_<game id>.json): the sold rows go straight into the hub's sales, once per page per visit
    const sold = /\/item\/([a-z]+_\d+)\.json$/i.exec(path);
    if (sold && !mesoSeen.has(path)) { mesoSeen.add(path); let soldMark = null; try { soldMark = (await MSC.marks("meso.watch", "sales")).get(String(Number(/_0*(\d+)$/.exec(sold[1])?.[1]))); } catch { /* none: all rows */ } try { const res = await sendToHub("/api/mesowatch/sold", { id: sold[1], rows: MSC.pure.rowsSince(arr.slice(0, 50000), soldMark, { tsOf: (r) => r && r.time, sigOf: (r) => r && "mw:" + (r.id || [r.time, r.price, r.seller].join("|")) }) }); if (res && res.added) log("ok", `meso.watch sold list ${sold[1]}: ${res.added} new sales filed`); } catch { mesoSeen.delete(path); /* hub off: sent again */ } }
    if (!pts.length) return;
    try {
      const res = await sendToHub("/api/price-points", { source: "meso.watch", captured_at: new Date().toISOString(), context: { url: location.href, complete: pts.length >= 200 }, points: pts });
      document.dispatchEvent(new CustomEvent("msc-meso-saved", { detail: { names: pts.map((x) => x.name) } }));
      banner(`MSClassic: ${res.saved} meso.watch prices saved from what the page loaded${res.unmatched ? ` (${res.unmatched} not matched to a known item)` : ""}.`, { kind: "ok" }); setTimeout(hideBanner, 3000);
    } catch { /* hub off */ }
  });

  // ---- the app job, through the public API ----
  const ATTRIBUTION = "MesoWatch, 4-hour delayed aggregate: https://meso.watch";
  const PER_RUN = 100, FRESH_MS = 4 * 3600000, SLUG_KEY = "msc.meso.slugs.v1", WEEK = 7 * 86400000;
  const slugOf = (name) => String(name || "").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const apiGet = async (path) => {
    const r = await MSC.siteFetch(path, { credentials: "omit" }, { cls: 1, expectJson: true });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`meso.watch API: HTTP ${r.status}`);
    return r.json();
  };
  /** The declared fields of GET /api/v1/item/:slug, only when it is the item asked for (its id carries the game id). */
  function apiItem(json, gameId) {
    const m = json?.market;
    if (!m || gameIdOfRow({ id: String(json.id || "") }) !== gameId || !(numOrNull(m.typical) > 0)) return null;
    const at = Date.parse(m.snapshotAt);
    return { usual: Math.round(m.typical), trend: numOrNull(m.trend7d), captured_at: Number.isFinite(at) ? new Date(at).toISOString() : null, url: /^https:\/\/meso\.watch\//.test(json.url) ? json.url : "https://meso.watch/" };
  }
  /** slug: known, else from the name, else the site's search (exact name). undefined = the API has no such item. */
  async function findItem(gameId, name, known) {
    const guess = known || slugOf(name), first = guess && apiItem(await apiGet("/api/v1/item/" + encodeURIComponent(guess)), gameId);
    if (first) return { ...first, slug: guess };
    const found = await apiGet(`/api/v1/search?q=${encodeURIComponent(name)}&locale=en`);
    const hit = (found?.results || []).find((r) => r.type === "item" && typeof r.slug === "string" && clean(r.name).toLowerCase() === clean(name).toLowerCase() && r.slug !== guess);
    const second = hit && apiItem(await apiGet("/api/v1/item/" + encodeURIComponent(hit.slug)), gameId);
    return second ? { ...second, slug: hit.slug } : undefined;
  }
  async function mesoApiScan(gameIds, { progress, checkpoint, tracker }) {
    const hub = await MSC.getHub("/api/items?fields=id,name,game_id&all=1&limit=20000");
    const byGame = new Map((hub?.items || []).filter((i) => i.game_id != null).map((i) => [Number(i.game_id), i]));
    let marks = new Map(); try { marks = await MSC.marks("meso.watch", "prices"); } catch { /* none: all are due */ }
    const slugs = (await getKey(SLUG_KEY, {})) || {};
    // due: the hub knows the item, its meso.watch price is older than the API's own delay, and the API did not lack it this week
    const due = tracker.todo(gameIds).filter((g) => byGame.has(g) && !(Date.now() - Date.parse(marks.get(String(g))?.ts) < FRESH_MS) && !(Date.now() - (slugs[g]?.missing || 0) < WEEK));
    const run = (await MSC.needOrder("meso.watch", due, (g) => byGame.get(g).id)).slice(0, PER_RUN), failed = [];
    let n = 0, ok = 0;
    for (const g of run) {
      if (await checkpoint()) break;
      const item = byGame.get(g);
      try {
        const got = await findItem(g, item.name, slugs[g]?.slug);
        if (got && Date.parse(got.captured_at) <= Date.parse(marks.get(String(g))?.ts)) { MSC.polled("meso.watch", "prices", item.id); slugs[g] = { slug: got.slug }; ok++; }   // the same snapshot the hub has
        else if (got) {
          await sendToHub("/api/price-points", { source: "meso.watch", captured_at: got.captured_at || new Date().toISOString(), context: { url: got.url, attribution: ATTRIBUTION, complete: false }, points: [{ id: item.id, name: item.name, usual: got.usual, sold: null, trend: got.trend, last_seen: null }] });
          slugs[g] = { slug: got.slug }; ok++;
        } else { slugs[g] = { missing: Date.now() }; failed.push(g); }
        await tracker.mark(g);
      } catch (e) { if (e.blocked) { await MSC.setKey(SLUG_KEY, slugs); await tracker.commit(); throw e; } failed.push(g); }
      progress(`meso.watch ${++n} of ${run.length} · source: ${ATTRIBUTION}`);
    }
    await MSC.setKey(SLUG_KEY, slugs); await tracker.commit();
    return { count: ok, asked: gameIds.length, not_due: gameIds.length - due.length, left_for_next_run: due.length - run.length, failed: failed.slice(0, 30), attribution: ATTRIBUTION };
  }

  // what the other parts use
  Object.defineProperties(MSC, {
    readMesoRows: { get: () => readMesoRows, enumerable: true },
    mesoApiScan: { get: () => mesoApiScan, enumerable: true },
  });
})();
