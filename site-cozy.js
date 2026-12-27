// MSClassic extension, cozy.markets: listings, sales history, the item list and item details from the site's own data.
(() => {
  const MSC = globalThis.MSC;
  if (!MSC) return;   // core.js stopped early (a local app page): nothing to do here
  const {
    MAX_PAGES, WINDOW_SECONDS, checkpoint, getHub, getJson, log, sendToHub, step,
  } = MSC;
  // One listing as the site's API gives it: price each (unit_price), when it was listed (at), every stat shown.
  const toRow = (row) => {
    const s = row.stats || {};
    return {
      price: Number.isFinite(row.unit_price) ? row.unit_price : row.price,
      qty: row.qty ?? 1, stock: row.stock ?? null,
      listed_at: Number.isFinite(row.at) ? new Date(row.at * 1000).toISOString() : null,
      vs_fm: Number.isFinite(row.vs_fm) ? row.vs_fm : null,
      channel: row.channel ?? null, room: row.fm_room ?? null,
      shop: row.shop ?? null, shop_title: row.shop_title ?? null, map_name: row.map_name ?? row.map ?? null, was: Number.isFinite(row.was) ? row.was : null,
      stats: Object.fromEntries(Object.entries(s).filter(([, v]) => typeof v === "number" && Number.isFinite(v))),
      watk: Number.isFinite(s.watk) ? s.watk : null,
      slots: Number.isFinite(s.slots) ? s.slots : null,
      max_slots: Number.isFinite(s.max_slots) ? s.max_slots : null,
      sold: row.sold === true, confirmed: row.confirmed === true,
    };
  };
  // Page 1 says how many pages there are; the rest are asked for together. The gate still spaces the requests and caps how
  // many are in flight, so this only stops one slow answer from holding up the next page. Answers keep page order.
  async function readPages(url, max, onPage) {
    const first = await getJson(url(1)), total = Math.min(first.pages || 1, max), got = [first];
    let done = 1, partial = false, failure = null;
    onPage(done, total);
    if (total > 1) await MSC.pool(Array.from({ length: total - 1 }, (_, i) => i + 2), 6, async (page) => {
      if (failure || partial) return;
      if (await checkpoint()) { partial = true; return; }
      try { got[page - 1] = await getJson(url(page)); onPage(++done, total); }
      catch (e) { if (MSC.ctl.stopped) partial = true; else failure = e; }
    });
    if (failure) throw failure;
    return { pages: got.filter(Boolean), partial };
  }
  /** Newest first, page by page, until a sighting older than `since`; null when that was not reached. */
  async function readSince(id, show, windowSeconds, since, maxPages, onStatus) {
    const rows = [];
    for (let page = 1; page <= maxPages; page++) {
      if (await checkpoint()) return null;
      onStatus(`${id}: new ${show} page ${page}`);
      const j = await getJson(`/api/items/${id}/sightings?page=${page}&size=50&sort=last_at&dir=desc&within=${windowSeconds}&show=${show}&group=1`);
      const got = j.rows || [];
      rows.push(...got.filter((r) => r.at * 1000 >= since));
      if (page >= (j.pages || 1) || got.some((r) => r.at * 1000 < since)) return MSC.shape("cozy.markets listings", rows, (x) => Number.isFinite(x.unit_price ?? x.price)).map(toRow);
    }
    return null;
  }
  /** Only what changed since the hub's newest scan of this item; null when the hub wants a full read. */
  async function captureNew(id, onStatus, windowSeconds, maxPages) {
    let base = null;
    try { base = await MSC.getHub(`/api/listings-base?item_id=${id}&window=${windowSeconds}`); } catch { return null; }
    if (!base?.scan_id) return null;
    const since = Date.parse(base.newest) - 600000;   // ten minutes of overlap
    const rows = await readSince(id, "listed", windowSeconds, since, maxPages, onStatus), sold = rows && await readSince(id, "sold", windowSeconds, since, maxPages, onStatus);
    if (!sold) return null;
    rows.delta = { scan_id: base.scan_id, sold };
    return rows;
  }
  /** `delta`: the caller only sends the rows to the hub, so a partial read is enough (the hub makes the set whole). */
  async function captureListings(id, onStatus, windowSeconds = WINDOW_SECONDS, maxPages = MAX_PAGES, { delta = false } = {}) {
    // stopped before anything was read: record nothing, not an empty scan
    if (await checkpoint()) throw new Error("stopped");
    const fresh = delta ? await captureNew(id, onStatus, windowSeconds, maxPages) : null;
    if (fresh) return fresh;
    const read = await readPages((page) => `/api/items/${id}/sightings?page=${page}&size=50&sort=price&dir=asc&within=${windowSeconds}&show=listed&group=1`, maxPages,
      (n, of) => onStatus(`${id}: listings page ${n}${of > 1 ? " of " + of : ""}`));
    const rows = [];
    for (const json of read.pages) for (const r of MSC.shape("cozy.markets listings", json.rows, (x) => Number.isFinite(x.unit_price ?? x.price))) rows.push(toRow(r));
    // the listings are the item's CURRENT set (the hub stores one scan per read and treats the newest scan as what is for sale now): always sent whole.
    // Only events (sold rows, history) are sent as 'newer than the hub's newest'. A set cut by Stop is marked partial: never sent as a whole scan.
    const partial = read.partial;
    rows.partial = partial;
    return rows;
  }

  // Market history for one item, from the site's own data: today's market numbers (listed, sold, medians, volume) and the sales of the last
  // 7 days with who sold, shop name, channel, room and price. Saved to the hub (one row per sale, never twice), so every item builds a history.
  async function captureHistory(hubId, onStatus = () => {}) {
    // the hub's own numbers (5,000,000 and up) are no cozy.markets page: asking for one only answers 404
    let id = await cozyRef(hubId), d = null;
    if (!id) return 0;
    try { d = await getJson(`/api/items/${id}`); }
    catch (e) {
      if (!/HTTP 404/.test(e.message)) throw e;
      const alt = await cozyIdFor(hubId);
      if (!alt || alt === id) { if (alt !== undefined) await cozyMissed(hubId); return 0; }
      id = alt; d = await getJson(`/api/items/${id}`);
    }
    const P = MSC.pure;
    let smark = null, salemark = null;
    try { smark = (await MSC.marks("cozy.markets", "snapshots")).get(String(id)); salemark = (await MSC.marks("cozy.markets", "sales")).get(String(id)); } catch { /* no marks: read and send everything */ }
    // the snapshot holds medians (average-type): sent when the hub's newest one is at least an hour old
    if (d && d.stats && P.avgDue(smark?.ts)) await sendToHub("/api/market-snapshot", { item_id: id, stats: d.stats, source: location.hostname });
    let rows = [];
    // a date filter on the site's side: only the time since the hub's newest sale (plus the overlap), newest first, so most items answer in one small page
    const saleSince = P.sinceTs(salemark?.ts), within = saleSince ? Math.min(604800, Math.max(3600, Math.ceil((Date.now() - Date.parse(saleSince)) / 1000))) : 604800;
    for (let page = 1; page <= 3; page++) {
      onStatus(`${id}: sales page ${page}`);
      const j = await getJson(`/api/items/${id}/sightings?page=${page}&size=100&sort=last_at&dir=desc&within=${within}&show=sold&group=1`);
      for (const r of j.rows || []) if (r.sold) rows.push({ sold_at: new Date(r.at * 1000).toISOString(), price: Number.isFinite(r.unit_price) ? r.unit_price : r.price, qty: r.qty ?? 1, shop: r.shop ?? null, shop_title: r.shop_title ?? null, channel: r.channel ?? null, room: r.fm_room ?? null, map_name: r.map_name ?? r.map ?? null, stats: r.stats || null });
      if (page >= (j.pages || 1)) break;
    }
    rows = P.rowsSince(rows, salemark, { tsOf: (r) => r.sold_at, sigOf: (r) => P.rowSig(r.sold_at, r.price, r.shop, r.channel, r.room) });   // only sales newer than the hub's newest; the hub drops repeats
    if (rows.length) await sendToHub("/api/sales", { item_id: id, rows }); else MSC.polled?.("cozy.markets", "sales", id);
    return rows.length;
  }

  // Items cozy.markets does not have, remembered for a week: they are not asked for again and spend none of the rate budget.
  const MISSING_KEY = "msc.cozy.missing.v1", MISSING_MS = 7 * 86400000;
  const missingList = async () => (await MSC.getKey(MISSING_KEY, {})) || {};
  async function cozyMissed(id) {
    const all = Object.entries(await missingList()).filter(([, at]) => Date.now() - at < MISSING_MS).slice(-2000);
    await MSC.setKey(MISSING_KEY, { ...Object.fromEntries(all), [id]: Date.now() });
    log("warn", `item ${id} is not on ${location.hostname}: not asked again for a week`);
  }
  /** The site's id to ask with, or null when the site has no such item. */
  async function cozyRef(id) {
    if (Date.now() - ((await missingList())[id] || 0) < MISSING_MS) return null;
    if (id < 5000000) return id;
    const cid = await cozyIdFor(id);
    if (cid === null) await cozyMissed(id);   // undefined: could not tell (hub off, stopped, search failed)
    return cid || null;
  }

  // An item the hub has no cozy.markets id for (its own number, 5,000,000 and up, or a page that answered 404): find it with the
  // site's own search by its exact name, tell the hub its real id (the hub moves the item there), and return that id; null if the site has no such item.
  const normName = (t) => String(t || "").toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ").trim();
  async function cozyIdFor(hubId) {
    let it = null;
    try { it = (await getHub(`/api/items/${hubId}`))?.item; } catch { return undefined; /* hub off */ }
    return it?.name ? findByName(it.name, it.site_category, hubId) : null;
  }
  // The site's id for an item name (exact match, any category, the given one first); hubId: the hub's item to move to it.
  async function findByName(name, firstCat, hubId = null) {
    const want = normName(name), it = { site_category: firstCat };
    let unsure = false;
    // the search needs a category: the one the hub knows first, then every other one
    for (const cat of [...new Set([it.site_category, "Equip", "Use", "Etc", "Setup", "Cash"].filter((c) => ["Equip", "Use", "Etc", "Setup", "Cash"].includes(c)))]) {
      if (await checkpoint()) return undefined;
      const q = new URLSearchParams({ cat, q: name, size: "100" });
      let rows = [];
      try { rows = (await getJson(`/api/items?${q}`)).rows || []; } catch (e) { if (e.blocked) throw e; unsure = true; continue; }
      const hit = rows.find((r) => normName(r.name) === want);
      if (hit) {
        log("ok", `found "${name}" on ${location.hostname} with its search: id ${hit.id} (hub had ${hubId})`);
        if (hubId && Number(hit.id) !== Number(hubId)) try { await sendToHub("/api/items/relink", { from: hubId, to: hit.id }); } catch { /* hub off: next scan finds it again */ }
        return Number(hit.id);
      }
    }
    log("warn", `"${name}"${hubId ? ` (hub ${hubId})` : ""} is not on ${location.hostname}: its search has no item with that exact name`);
    return unsure ? undefined : null;
  }
  // The site's own item list (the same data its list page shows): every page of a filter such as cat=Equip&job=Any&sub=Earring.
  // Each row: id, name, lvl (level), fm (usual price), low, median, count (listed), sold, last_at, trend7, sub, job, cat.
  async function listItems(params, onStatus = () => {}) {
    const out = new Map();
    let classes = null;
    let partial = false;
    const url = (page) => { const q = new URLSearchParams(params); q.set("page", String(page)); q.set("size", "100"); return `/api/items?${q}`; };
    if (await checkpoint()) partial = true;
    else try {
      const read = await readPages(url, 60, (n, of) => onStatus(`List page ${n} of ${of}`));
      partial = read.partial;
      for (const json of read.pages) { classes = classes || json.classes || null; for (const r of json.rows || []) out.set(r.id, r); }
    } catch (e) { if (MSC.ctl.stopped) partial = true; else throw e; }
    const arr = [...out.values()];
    arr.classes = classes;
    arr.partial = partial;
    // remember where every item sits in the game (category, sub category, class, level) for the hub's item database
    try { const n = await MSC.need("cozy.markets"); const rowsNeeded = arr.filter((r) => !n.skip("places", r.id)); if (rowsNeeded.length) await sendToHub("/api/item-places", { rows: rowsNeeded.map((r) => ({ id: r.id, cat: r.cat ?? null, sub: r.sub ?? null, job: r.job ?? null, lvl: Number.isFinite(r.lvl) ? r.lvl : null })) }); } catch { /* hub off */ }
    return arr;
  }

  // Base stats, level, stat ranges and the game's item id for one item (the site's item data).
  async function itemDetail(id) {
    const d = await getJson(`/api/items/${id}?chart=cols`);
    const info = d.info || {};
    return { id, name: d.name, type: info.type ?? null, subtype: info.subtype ?? null, level: info.levelReq ?? null, game_id: info.iconKey ? Number(info.iconKey) : null, base_stats: info.stats || {}, stat_ranges: d.stat_ranges || {}, market: d.stats || null, captured_at: new Date().toISOString() };
  }

  // Market data is never skipped: every selected id is read. The plan only keeps the order the caller gave (the hub's per-item marks decide what is SENT, not what is read).
  // ds: "prices" | "sales" | "places". force is accepted for old callers.
  async function cozyPlan(ds, ids) { return { todo: ids, skipped: 0 }; }

  // Background reader of the site's public item list JSON (the owner allowed polling it): newest-changed items first, through the shared gate at the
  // lowest priority and at least 1.2 s apart, If-None-Match sent when an ETag is known, stops at the first page with nothing newer than the last run,
  // and runs at most every 30 minutes. Rows are filed through /api/price-points (usual price, listed, sold, trend, last seen), grouped by category and sub category.
  const POLL_KEY = "msc.cozy.poll.v1", POLL_GAP_MS = 1200, POLL_EVERY_MS = 30 * 60000, POLL_MAX_PAGES = 80;
  const pollSleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // The hub keeps the per-source schedule (/api/source-state): it says WHEN the next read may start and how often it pays off. It never changes what a read fetches.
  // Hub off: the fixed cadence, backoff and 1.2 s gap above are the fallback.
  const SRC = "cozy.markets";
  const srcCall = async (path, method, body) => { try { const r = await MSC.hubCall(path, method, body); const j = r?.json || r?.data || r; return j && typeof j === "object" ? j : null; } catch { return null; } };
  async function pollRun(force = false) {
    const st = (await MSC.getKey(POLL_KEY, null)) || { at: 0, newest: 0, etags: {} };
    const now = Date.now();
    if (!force && (now - st.at < (st.intervalMs || POLL_EVERY_MS) || now < (st.backoffUntil || 0))) return st;
    const ss = await srcCall("/api/source-state?source=" + encodeURIComponent(SRC));
    if (!force && ss && ss.ok_now === false) return st;   // the hub says it is too early for this source
    if (st.running && now - st.running < 10 * 60000) return st;   // another cozy tab is already running it
    st.running = now; st.etags = st.etags || {}; await MSC.setKey(POLL_KEY, st);
    const pmarks = await MSC.marks("cozy.markets", "prices");   // watermarks: average-type fields go only when the hub's newest is an hour old; nothing is dropped
    let pages = 0, rows = 0, skipped = 0, filed = 0, hits = 0, newest = st.newest || 0, error = null, notModified = false;
    let firstStatus = 0, firstEtag = null, firstModified = null, retryAfterS = 0;
    const etags = {};   // kept only when every page was filed: otherwise a 304 would hide the rows that were lost
    try {
      for (let page = 1; page <= POLL_MAX_PAGES; page++) {
        const url = `/api/items?page=${page}&size=100&sort=last_at&dir=desc`;
        const inm = st.etags[url] || (page === 1 ? ss?.etag : null), ims = page === 1 ? ss?.last_modified : null;
        const resp = await MSC.siteFetch(url, { credentials: "same-origin", headers: { ...(inm ? { "If-None-Match": inm } : {}), ...(ims && !inm ? { "If-Modified-Since": ims } : {}) } }, { cls: 2 });
        if (page === 1) { firstStatus = resp.status; firstEtag = resp.headers.get("etag"); firstModified = resp.headers.get("last-modified"); }
        if (resp.status === 429 || resp.status === 503) {   // still limited after the gate's own retries: leave this run
          hits++; retryAfterS = Math.round(globalThis.MSCPure.retryAfterS(resp.headers.get("retry-after")));
          st.backoffUntil = Date.now() + Math.max(retryAfterS * 1000, 15 * 60000); throw new Error(`the site keeps answering ${resp.status}; paused`);
        }
        if (resp.status === 304) { notModified = true; break; }   // nothing changed since the last read of this page
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const etag = resp.headers.get("etag"); if (etag) etags[url] = etag;
        const json = await resp.json(); pages++;
        const list = MSC.shape("cozy.markets list", json.rows, (r) => Number.isInteger(r.id) && typeof r.name === "string");
        const fresh = list.filter((r) => Number.isFinite(r.last_at) && r.last_at > (st.newest || 0));   // every changed row is filed
        rows += fresh.length;
        for (const r of list) if (Number.isFinite(r.last_at) && r.last_at > newest) newest = r.last_at;
        const groups = new Map();
        for (const r of fresh) { const k = `${r.cat ?? ""}|${r.sub ?? ""}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
        for (const [k, g] of groups) {
          const [category, sub] = k.split("|");
          const res = await sendToHub("/api/price-points", { source: "cozy.markets", captured_at: new Date().toISOString(), context: { category: category || null, sub: sub || null, url: location.origin + url, complete: false }, points: g.map((r) => MSC.pure.pointFor(MSC.toPoint(r), pmarks.get(String(r.id))?.ts)) });
          filed += res?.saved || 0;
        }
        if (!fresh.length || page >= (json.pages || 1)) break;   // nothing newer than the last run on this page: the rest is older
        await pollSleep(POLL_GAP_MS);
      }
      st.newest = newest;
      Object.assign(st.etags, etags);
      for (const k of Object.keys(st.etags).slice(0, -100)) delete st.etags[k];
    } catch (e) { error = String(e.message || e); if (e.blocked) st.backoffUntil = Date.now() + 15 * 60000; log("warn", `cozy.markets list read stopped: ${error}`); }
    // report this poll to the hub and use the interval it measured for the next one
    const rep = await srcCall("/api/source-state", "POST", { source: SRC, status: firstStatus || (error ? 0 : 200), etag: (!error && firstEtag) || undefined, last_modified: (!error && firstModified) || undefined, changed: rows > 0 || filed > 0, retry_after_s: retryAfterS || undefined });
    st.intervalMs = rep && Number.isFinite(rep.interval_s) ? rep.interval_s * 1000 : 0;
    if (rep?.next_ok_at && rep.ok_now === false) st.backoffUntil = Math.max(st.backoffUntil || 0, Date.parse(rep.next_ok_at) || 0);
    const out = { ...st, at: Date.now(), running: 0, ok: !error, error, pages, rows, filed, skipped, rateHits: hits, notModified, last: { pages, rows, filed } };
    await MSC.setKey(POLL_KEY, out);
    if (filed) MSC.needForget("cozy.markets");   // the hub has new prices: ask again next time
    if (!error) log("ok", `cozy.markets list: ${pages} page(s), ${rows} changed item(s), ${filed} filed${notModified ? " (not modified)" : ""}`);
    return out;
  }
  setTimeout(() => { pollRun().catch(() => {}); setInterval(() => { pollRun().catch(() => {}); }, 5 * 60000); }, 30000);

  captureListings = ((f) => (id, ...a) => step(`captureListings ${id}`, () => f(id, ...a)))(captureListings);
  captureHistory = ((f) => (id, ...a) => step(`captureHistory ${id}`, () => f(id, ...a)))(captureHistory);
  listItems = ((f) => (params, ...a) => step("listItems", () => f(params, ...a), params))(listItems);
  itemDetail = ((f) => (id) => step(`itemDetail ${id}`, () => f(id)))(itemDetail);

  // what the other parts use
  Object.defineProperties(MSC, {
    captureListings: { get: () => captureListings, enumerable: true },
    captureHistory: { get: () => captureHistory, enumerable: true },
    cozyIdFor: { get: () => cozyIdFor, enumerable: true },
    cozyRef: { get: () => cozyRef, enumerable: true },
    cozyMissed: { get: () => cozyMissed, enumerable: true },
    findByName: { get: () => findByName, enumerable: true },
    listItems: { get: () => listItems, enumerable: true },
    itemDetail: { get: () => itemDetail, enumerable: true },
    cozyPlan: { get: () => cozyPlan, enumerable: true },
    cozyPollRun: { get: () => pollRun, enumerable: true },
    cozyPollKey: { get: () => POLL_KEY, enumerable: true },
  });
})();
