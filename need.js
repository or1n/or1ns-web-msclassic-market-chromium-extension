// MSClassic extension: what the hub still needs. MSC.need(site) asks GET /api/need once, keeps the answer in chrome.storage until its
// fresh_until time ends (then asks again with ?since=<stamp>, which the hub answers with { same: true } when nothing changed), and returns a lookup.
//   n.skip(ds, id)  true when the hub already has this id fresh: do not read it again. Never true when the answer for ds is unknown or incomplete.
//   n.needs(ds, id) true when the hub lists this id as missing or stale.   n.have(ds) -> [count, newest]   n.line() -> "hub has X, still needs Y"
(() => {
  const MSC = globalThis.MSC;
  if (!MSC) return;
  const KEY = "msc.need.v1.", MAX_PAGES = 6, memo = new Map();
  const dsOf = { cozy: "cozy.markets", mesowatch: "meso.watch", meowdb: "meowdb.com", kerning: "kerning.gg", g2g: "g2g", classicrank: "classicrank", nexon: "nexon" };
  const idKey = (id) => (Array.isArray(id) ? id.join(":") : String(id));

  function lookup(data) {
    const fresh = {}, need = {};
    for (const ds of Object.keys(data.fresh || {})) fresh[ds] = new Set(data.fresh[ds].map(idKey));
    for (const ds of Object.keys(data.need || {})) need[ds] = new Set(data.need[ds].map((e) => idKey(Array.isArray(e) ? e[0] : e)));
    const more = data.more || {};
    return {
      data,
      skip: (ds, id) => !!fresh[ds] && fresh[ds].has(idKey(id)),   // only ids the hub listed as fresh; unknown ids are always read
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
  const forget = (site) => { const name = dsOf[site] || site; memo.delete(name); try { MSC.setKey(KEY + name, null); } catch { /* nothing kept */ } };
  Object.defineProperties(MSC, { need: { get: () => need, enumerable: true }, needForget: { get: () => forget, enumerable: true } });
})();
