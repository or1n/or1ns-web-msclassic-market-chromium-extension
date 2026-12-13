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
  async function captureListings(id, onStatus, windowSeconds = WINDOW_SECONDS, maxPages = MAX_PAGES) {
    const rows = [];
    let page = 1, pages = 1;
    do {
      if (await checkpoint()) { if (page === 1) throw new Error("stopped"); break; }   // stopped before anything was read: record nothing, not an empty scan
      onStatus(`${id}: listings page ${page}${pages > 1 ? " of " + pages : ""}`);
      const json = await getJson(`/api/items/${id}/sightings?page=${page}&size=50&sort=price&dir=asc&within=${windowSeconds}&show=listed&group=1`);
      for (const r of json.rows || []) rows.push(toRow(r));
      pages = Math.min(json.pages || 1, maxPages);
      page++;
    } while (page <= pages);
    return rows;
  }

  // Market history for one item, from the site's own data: today's market numbers (listed, sold, medians, volume) and the sales of the last
  // 7 days with who sold, shop name, channel, room and price. Saved to the hub (one row per sale, never twice), so every item builds a history.
  async function captureHistory(id, onStatus = () => {}) {
    const d = await getJson(`/api/items/${id}`);
    if (d && d.stats) await sendToHub("/api/market-snapshot", { item_id: id, stats: d.stats, source: location.hostname });
    const rows = [];
    for (let page = 1; page <= 3; page++) {
      onStatus(`${id}: sales page ${page}`);
      const j = await getJson(`/api/items/${id}/sightings?page=${page}&size=100&sort=price&dir=asc&within=604800&show=sold&group=1`);
      for (const r of j.rows || []) if (r.sold) rows.push({ sold_at: new Date(r.at * 1000).toISOString(), price: Number.isFinite(r.unit_price) ? r.unit_price : r.price, qty: r.qty ?? 1, shop: r.shop ?? null, shop_title: r.shop_title ?? null, channel: r.channel ?? null, room: r.fm_room ?? null, map_name: r.map_name ?? r.map ?? null, stats: r.stats || null });
      if (page >= (j.pages || 1)) break;
    }
    if (rows.length) await sendToHub("/api/sales", { item_id: id, rows });
    return rows.length;
  }

  // An item the hub has no cozy.markets id for (its own number, 5,000,000 and up, or a page that answered 404): find it with the
  // site's own search by its exact name, tell the hub its real id (the hub moves the item there), and return that id; null if the site has no such item.
  const normName = (t) => String(t || "").toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ").trim();
  async function cozyIdFor(hubId) {
    let it = null;
    try { it = (await getHub(`/api/items/${hubId}`))?.item; } catch { /* hub off */ }
    return it?.name ? findByName(it.name, it.site_category, hubId) : null;
  }
  // The site's id for an item name (exact match, any category, the given one first); hubId: the hub's item to move to it.
  async function findByName(name, firstCat, hubId = null) {
    const want = normName(name), it = { site_category: firstCat };
    // the search needs a category: the one the hub knows first, then every other one
    for (const cat of [...new Set([it.site_category, "Equip", "Use", "Etc", "Setup", "Cash"].filter((c) => ["Equip", "Use", "Etc", "Setup", "Cash"].includes(c)))]) {
      if (await checkpoint()) return null;
      const q = new URLSearchParams({ cat, q: name, size: "100" });
      let rows = [];
      try { rows = (await getJson(`/api/items?${q}`)).rows || []; } catch { continue; }
      const hit = rows.find((r) => normName(r.name) === want);
      if (hit) {
        log("ok", `found "${name}" on ${location.hostname} with its search: id ${hit.id} (hub had ${hubId})`);
        if (hubId && Number(hit.id) !== Number(hubId)) try { await sendToHub("/api/items/relink", { from: hubId, to: hit.id }); } catch { /* hub off: next scan finds it again */ }
        return Number(hit.id);
      }
    }
    log("warn", `"${name}"${hubId ? ` (hub ${hubId})` : ""} is not on ${location.hostname}: its search has no item with that exact name`);
    return null;
  }
  // The site's own item list (the same data its list page shows): every page of a filter such as cat=Equip&job=Any&sub=Earring.
  // Each row: id, name, lvl (level), fm (usual price), low, median, count (listed), sold, last_at, trend7, sub, job, cat.
  async function listItems(params, onStatus = () => {}) {
    const out = new Map();
    let classes = null;
    let page = 1, pages = 1;
    do {
      if (await checkpoint()) break;
      const q = new URLSearchParams(params);
      q.set("page", String(page)); q.set("size", "100");
      const json = await getJson(`/api/items?${q}`);
      classes = classes || json.classes || null;
      for (const r of json.rows || []) out.set(r.id, r);
      pages = Math.min(json.pages || 1, 60);
      onStatus(`List page ${page} of ${pages}: ${out.size} items`);
      page++;
    } while (page <= pages);
    const arr = [...out.values()];
    arr.classes = classes;
    // remember where every item sits in the game (category, sub category, class, level) for the hub's item database
    try { await sendToHub("/api/item-places", { rows: arr.map((r) => ({ id: r.id, cat: r.cat ?? null, sub: r.sub ?? null, job: r.job ?? null, lvl: Number.isFinite(r.lvl) ? r.lvl : null })) }); } catch { /* hub off */ }
    return arr;
  }

  // Base stats, level, stat ranges and the game's item id for one item (the site's item data).
  async function itemDetail(id) {
    const d = await getJson(`/api/items/${id}?chart=cols`);
    const info = d.info || {};
    return { id, name: d.name, type: info.type ?? null, subtype: info.subtype ?? null, level: info.levelReq ?? null, game_id: info.iconKey ? Number(info.iconKey) : null, base_stats: info.stats || {}, stat_ranges: d.stat_ranges || {}, market: d.stats || null, captured_at: new Date().toISOString() };
  }

  captureListings = ((f) => (id, ...a) => step(`captureListings ${id}`, () => f(id, ...a)))(captureListings);
  captureHistory = ((f) => (id, ...a) => step(`captureHistory ${id}`, () => f(id, ...a)))(captureHistory);
  listItems = ((f) => (params, ...a) => step("listItems", () => f(params, ...a), params))(listItems);
  itemDetail = ((f) => (id) => step(`itemDetail ${id}`, () => f(id)))(itemDetail);

  // what the other parts use
  Object.defineProperties(MSC, {
    captureListings: { get: () => captureListings, enumerable: true },
    captureHistory: { get: () => captureHistory, enumerable: true },
    cozyIdFor: { get: () => cozyIdFor, enumerable: true },
    findByName: { get: () => findByName, enumerable: true },
    listItems: { get: () => listItems, enumerable: true },
    itemDetail: { get: () => itemDetail, enumerable: true },
  });
})();
