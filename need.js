// MSClassic extension: what the hub already has.
// MARKET DATA (prices, listings, sold, sales, averages, snapshots, price history, megaphone rows, meso rates, worn amounts) is ALWAYS read when it is on the page
// or being scanned. Nothing is skipped. The hub gives a watermark per item (MSC.marks: newest time + newest row signature) so only NEWER rows are sent;
// average-type prices (average, usual, median, p25/p75, trend) are sent only when the hub's newest one is at least AVG_REFRESH_S old. The hub drops exact repeats.
// STATIC data (meowdb cards, icons, item places, saved nexon posts) still uses MSC.need(site): n.skip(ds, id) is true only for a static id the hub already holds;
// market datasets have no fresh list, so n.skip is false for them.  n.have(ds) -> [count, newest]   n.line() -> "hub has X, still needs Y"
// The pure helpers (no browser, no storage) are on globalThis.MSCPure so node tests can run them.
(() => {
  const AVG_REFRESH_S = 3600, OVERLAP_DAYS = 2, OVERLAP_HOURS = 2, DAY_MS = 86400000;   // same numbers as lib/need.mjs
  // a time as milliseconds: a number (seconds below 1e11), a digit string, or a date text; anything else null
  const ms = (v) => {
    if (typeof v === "string" && /^\d{9,13}$/.test(v)) v = Number(v);
    if (typeof v === "number") return Number.isFinite(v) ? (v < 1e11 ? v * 1000 : v) : null;
    if (typeof v !== "string" || !v) return null;
    const t = Date.parse(v); return Number.isFinite(t) ? t : null;
  };
  /** One signature for a row, joined the way the hub signs sales: sold_at|price|shop|channel|room. */
  const rowSig = (...parts) => parts.map((p) => (p == null ? "" : String(p))).join("|");
  /** True when an average-type price must be read and sent: no mark, or the hub's newest is at least refreshS old (exactly one hour counts as old). */
  const avgDue = (markTs, nowMs = Date.now(), refreshS = AVG_REFRESH_S) => { const t = ms(markTs); return t == null || nowMs - t >= refreshS * 1000; };
  /** A point with its average-type fields (usual, trend) emptied when the hub's newest is still under an hour old; listed, sold and last seen are always kept. */
  const pointFor = (pt, markTs, nowMs) => (avgDue(markTs, nowMs) ? pt : { ...pt, usual: null, trend: null });
  /**
   * Rows newer than the watermark. mark = { ts, sig } | null; rows are newest first; tsOf(row) -> ms | ISO | null; sigOf(row) -> string.
   * Timestamp mode (mark.ts set and every row has a time): rows at or after the mark time, so equal times are kept. Signature mode (no usable time): rows up to and
   * including the row that carries the mark signature (the overlap). Signature not found, or no mark: every row.
   */
  function rowsSince(rows, mark, { tsOf = () => null, sigOf = () => null } = {}) {
    if (!mark || (mark.ts == null && !mark.sig)) return rows.slice();
    const mt = ms(mark.ts);
    if (mt != null && rows.every((r) => ms(tsOf(r)) != null)) return rows.filter((r) => ms(tsOf(r)) >= mt);
    if (mark.sig) { const i = rows.findIndex((r) => sigOf(r) === mark.sig); return i < 0 ? rows.slice() : rows.slice(0, i + 1); }
    return rows.slice();
  }
  /** For a newest-first list read page by page: true when the page just read is the last one needed (everything on it is older than the mark, or it holds the mark signature). */
  function pageDone(pageRows, mark, { tsOf = () => null, sigOf = () => null } = {}) {
    if (!pageRows.length) return true;
    if (!mark || (mark.ts == null && !mark.sig)) return false;
    const mt = ms(mark.ts);
    if (mt != null && pageRows.every((r) => ms(tsOf(r)) != null)) return pageRows.every((r) => ms(tsOf(r)) < mt);   // strictly older: a page of equal times is read on
    return !!mark.sig && pageRows.some((r) => sigOf(r) === mark.sig);
  }
  /** First day to ask a daily history for: the hub's newest day minus the overlap (YYYY-MM-DD); null when the hub has none (ask for everything). */
  const sinceDay = (markDay) => { const t = ms(markDay); return t == null ? null : new Date(t - OVERLAP_DAYS * DAY_MS).toISOString().slice(0, 10); };
  /** Same for intraday points: the hub's newest time minus the overlap (ISO). */
  const sinceTs = (markTs) => { const t = ms(markTs); return t == null ? null : new Date(t - OVERLAP_HOURS * 3600000).toISOString(); };
  /** Number of days to ask for (the "days" parameter of meowdb's price history) from the newest day, with the overlap; null = ask for "all". */
  const daysBack = (markDay, nowMs = Date.now()) => { const t = ms(markDay); return t == null ? null : Math.max(1, Math.ceil((nowMs - t) / DAY_MS) + OVERLAP_DAYS); };
  // cozy.markets /trade-api/history/items/<id>?days=N: daily aggregates in days.all (rows {day, s50, sales, volume}, as an array or keyed by day).
  // The ledger price of a day is its sold median (s50), whole number, and only for days inside the hub's missing ranges ([from, to] pairs).
  const nxDays = (json, need) => {
    const all = json && json.days && json.days.all, rows = Array.isArray(all) ? all : all && typeof all === "object" ? Object.entries(all).map(([day, r]) => ({ day, ...(r || {}) })) : [];
    const want = (day) => !Array.isArray(need) || need.some((r) => Array.isArray(r) && day >= r[0] && day <= r[1]);
    const out = [];
    for (const r of rows) {
      const day = typeof r?.day === "string" ? r.day.slice(0, 10) : "", price = Math.round(Number(r?.s50));
      if (/^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(price) && price >= 1 && want(day)) out.push({ day, price, sales: Math.max(0, Math.round(Number(r.sales)) || 0), volume: Math.max(0, Math.round(Number(r.volume)) || 0) });
    }
    return out.slice(0, 400);
  };
  /** A Retry-After header (seconds or an HTTP date) in seconds; 0 when absent. */
  const retryAfterS = (v, now = Date.now()) => { if (!v) return 0; const s = /^\d+$/.test(String(v).trim()) ? Number(v) : (Date.parse(v) - now) / 1000; return Number.isFinite(s) && s > 0 ? s : 0; };
  globalThis.MSCPure = { retryAfterS, nxDays, AVG_REFRESH_S, OVERLAP_DAYS, OVERLAP_HOURS, avgDue, pointFor, rowsSince, pageDone, rowSig, sinceDay, sinceTs, daysBack };
  const MSC = globalThis.MSC;
  if (!MSC) return;
  const KEY = "msc.need.v1.", MAX_PAGES = 6, memo = new Map();
  const dsOf = { cozy: "cozy.markets", mesowatch: "meso.watch", meowdb: "meowdb.com", kerning: "kerning.gg", g2g: "g2g", classicrank: "classicrank", nexon: "nexon" };
  const MARKET = new Set(["prices", "sales", "listings", "snapshots", "history", "megaphone", "meso", "worn"]);
  const idKey = (id) => (Array.isArray(id) ? id.join(":") : String(id));

  function lookup(data) {
    const fresh = {}, need = {};
    for (const ds of Object.keys(data.fresh || {})) fresh[ds] = new Set(data.fresh[ds].map(idKey));
    for (const ds of Object.keys(data.need || {})) need[ds] = new Set(data.need[ds].map((e) => idKey(Array.isArray(e) ? e[0] : e)));
    const more = data.more || {};
    return {
      data,
      skip: (ds, id) => !MARKET.has(ds) && !!fresh[ds] && fresh[ds].has(idKey(id)),   // static ids the hub listed as held; market data is never skipped
      needs: (ds, id) => !!need[ds] && need[ds].has(idKey(id)),
      list: (ds) => data.need?.[ds] || [],
      have: (ds) => data.have?.[ds] || [0, null],
      complete: (ds) => !more[ds],
      line() {
        let have = 0, miss = 0;
        for (const ds of Object.keys(data.have || {})) { have += data.have[ds][0] || 0; miss += (data.need?.[ds] || []).length; }
        const more2 = Object.keys(more).length ? "+" : "";
        return `hub has ${have}, still needs ${miss}${more2}`;
      },
    };
  }
  const empty = () => lookup({ have: {}, need: {}, fresh: {}, more: {}, fresh_until: {} });

  async function fetchAll(site, prev) {
    const merged = { site, have: {}, need: {}, fresh: {}, more: {}, fresh_until: {}, stamp: null };
    let after = 0, pages = 0;
    for (;;) {
      const r = await MSC.hubCall(`/api/need?site=${encodeURIComponent(site)}${pages === 0 && prev?.stamp ? "&since=" + encodeURIComponent(prev.stamp) : ""}${after ? "&after=" + after : ""}`);
      if (!r.ok || !r.json) throw new Error("need " + (r.status || r.error));
      if (r.json.same) return { ...prev, same: true };
      const d = r.json; merged.stamp = merged.stamp || d.stamp; Object.assign(merged.have, d.have); Object.assign(merged.fresh_until, d.fresh_until);
      for (const ds of Object.keys(d.need || {})) merged.need[ds] = (merged.need[ds] || []).concat(d.need[ds]);
      for (const ds of Object.keys(d.fresh || {})) merged.fresh[ds] = (merged.fresh[ds] || []).concat(d.fresh[ds]);
      const nexts = Object.values(d.more || {}).filter((v) => typeof v === "number");
      merged.more = {};
      for (const ds of Object.keys(d.more || {})) merged.more[ds] = d.more[ds];
      if (!nexts.length || ++pages >= MAX_PAGES) break;
      after = Math.min(...nexts);
    }
    return merged;
  }

  /** The lookup for a site ("cozy", "mesowatch", "meowdb", "kerning", "g2g", "classicrank", "nexon" or the host name). Never throws: an unreachable hub gives an empty lookup, so nothing is skipped. */
  async function need(site, { force = false } = {}) {
    const name = dsOf[site] || site;
    if (!force && memo.has(name) && Date.now() < memo.get(name).until) return memo.get(name).n;
    let saved = null; try { saved = await MSC.getKey(KEY + name, null); } catch { /* none */ }
    const ttl = (d) => Math.min(...Object.values(d?.fresh_until || { x: 60 }).map(Number).filter(Number.isFinite), 900) * 1000;
    if (!force && saved?.data && Date.now() - saved.at < ttl(saved.data)) { const n = lookup(saved.data); memo.set(name, { n, until: saved.at + ttl(saved.data) }); return n; }
    try {
      const d = await fetchAll(name, saved?.data);
      const rec = { at: Date.now(), data: d };
      const { same, ...clean } = d; rec.data = clean;
      try { await MSC.setKey(KEY + name, rec); } catch { /* storage full: still usable now */ }
      const n = lookup(rec.data); memo.set(name, { n, until: Date.now() + ttl(rec.data) });
      return n;
    } catch { return saved?.data ? lookup(saved.data) : empty(); }
  }
  /** Drop the kept answer after the extension wrote to the hub, so the next ask sees it. */
  const forget = (site) => { mmemo.clear(); const name = dsOf[site] || site; memo.delete(name); try { MSC.setKey(KEY + name, null); } catch { /* nothing kept */ } };
  // Watermarks per item: MSC.marks(site, ds) -> Map id -> { ts, sig }. Asked from the hub (GET /api/need?marks=1), kept in memory for a minute and in chrome.storage as a fallback;
  // an unreachable hub gives an empty map, so every row is read and sent (the hub drops repeats). An item without a mark is read in full.
  const MKEY = "msc.marks.v1.", mmemo = new Map();
  async function marks(site, ds) {
    const name = dsOf[site] || site, k = name + "|" + ds, hit = mmemo.get(k);
    if (hit && Date.now() - hit.at < 60000) return hit.map;
    const map = new Map();
    try {
      let after = 0;
      for (let pg = 0; pg < 40; pg++) {
        const r = await MSC.hubCall(`/api/need?site=${encodeURIComponent(name)}&marks=1&ds=${ds}${after ? "&after=" + after : ""}`);
        if (!r.ok || !r.json || !Array.isArray(r.json.marks)) throw new Error("marks " + (r.status || r.error));
        for (const [id, ts, sig] of r.json.marks) map.set(String(id), { ts, sig: sig || null });
        if (typeof r.json.more !== "number") break;
        after = r.json.more;
      }
      try { await MSC.setKey(MKEY + k, { at: Date.now(), marks: [...map] }); } catch { /* storage full */ }
    } catch {
      let saved = null; try { saved = await MSC.getKey(MKEY + k, null); } catch { /* none */ }
      if (saved?.marks) for (const [id, v] of saved.marks) map.set(id, v);
    }
    mmemo.set(k, { at: Date.now(), map });
    return map;
  }
  const forgetMarks = () => mmemo.clear();
  Object.defineProperties(MSC, { marks: { get: () => marks, enumerable: true }, forgetMarks: { get: () => forgetMarks, enumerable: true }, pure: { get: () => globalThis.MSCPure, enumerable: true }, need: { get: () => need, enumerable: true }, needForget: { get: () => forget, enumerable: true } });
})();
