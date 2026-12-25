// MSClassic extension: panel part, the item list's storage (split from panel.js): load from the hub, save, remove.
(() => {
  const MSC = globalThis.MSC;
  if (!MSC) return;
  const { CATALOG_KEY, getHub, getKey, newItem, sendToHub, setKey } = MSC;
  MSC.panelParts = MSC.panelParts || {};
  /** ctx.catalog is the panel's list (read and replaced here). */
  MSC.panelParts.store = async (ctx) => {
    // removed ids stay removed (the hub still has them); pending = the fields the hub has not taken yet, both shared by all tabs
    const REMOVED_KEY = "msc.catalog.removed.v1", PENDING_KEY = "msc.catalog.pending.v1", L = MSC.logic;
    let removed = new Set(await getKey(REMOVED_KEY, [])), pending = await getKey(PENDING_KEY, {});
    const unremoved = new Set(), newlyRemoved = new Set();
    ctx.catalog = ctx.catalog.filter((c) => !removed.has(c.id));
    const base = new Map(ctx.catalog.map((c) => [c.id, L.catSnap(c)]));   // what is saved: a row is changed when it differs from this
    const FIELDS = "name,category,favorite,last_scanned,lowest,listings,game_id", byId = new Map(ctx.catalog.map((c) => [c.id, c]));
    // One page of the hub's items (2000 rows, by its cursor), merged by id (a Map, not a search per row). Returns the cursor of the next page, or "".
    const loadItemsPage = async (cursor) => {
      const r = await getHub("/api/items?limit=2000&fields=" + FIELDS + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""));
      for (const h of r.items) {
        if (removed.has(h.id)) continue;
        const have = byId.get(h.id);
        if (have) {
          const keep = new Set([...L.catChanged(base.get(h.id), have), ...(pending[h.id] || [])]);
          L.catFromHub(have, h, keep);
          const snap = base.get(h.id); if (snap) for (const f of L.CAT_FIELDS) if (!keep.has(f)) snap[f] = have[f] ?? null;
        } else { const n = newItem({ id: h.id, name: h.name, category: h.category, favorite: !!h.favorite, last_scanned: h.last_scanned, lowest: h.lowest, listings: h.listings, game_id: h.game_id }); ctx.catalog.push(n); byId.set(h.id, n); base.set(h.id, L.catSnap(n)); }
      }
      return r.next_cursor || "";
    };
    // saves are debounced (600 ms): the stored list is read again first (another tab may have saved), and only changed rows and fields go to the hub
    let saveT = 0, saveQ = Promise.resolve();
    const flushSave = (force = false) => (saveQ = saveQ.catch(() => {}).then(() => doSave(force)));
    const doSave = async (force) => {
      clearTimeout(saveT); saveT = 0;
      if (!force && !newlyRemoved.size && !unremoved.size && !ctx.catalog.some((x) => L.catChanged(base.get(x.id), x).length)) return;
      // every read first: from here to the new snapshot nothing waits, so an edit cannot slip in between
      const [wasRemoved, wasPending, stored] = await Promise.all([getKey(REMOVED_KEY, []), getKey(PENDING_KEY, {}), getKey(CATALOG_KEY, [])]);
      const changed = ctx.catalog.filter((x) => L.catChanged(base.get(x.id), x).length);
      for (const x of changed) if (!base.has(x.id)) unremoved.add(x.id);   // added again in this tab
      removed = new Set([...wasRemoved, ...newlyRemoved]);
      for (const id of unremoved) removed.delete(id);
      pending = wasPending;
      for (const x of changed) pending[x.id] = [...new Set([...(pending[x.id] || []), ...L.catChanged(base.get(x.id), x)])];
      for (const id of removed) delete pending[id];
      ctx.catalog = L.catSync(ctx.catalog, stored, base, removed);
      byId.clear(); base.clear(); for (const x of ctx.catalog) { byId.set(x.id, x); base.set(x.id, L.catSnap(x)); }
      newlyRemoved.clear(); unremoved.clear();
      await setKey(REMOVED_KEY, [...removed]); await setKey(PENDING_KEY, pending); await setKey(CATALOG_KEY, ctx.catalog);
      const items = L.catPayload(ctx.catalog, pending, location.hostname);
      if (!items.length) return;
      const n = items.length, job = {};
      MSC.ui.progress(job, { done: 0, total: 0, label: MSC.ui.pure.backendLabel({ action: "Saving", count: n, noun: "changed items on this PC and to the hub" }) });
      let hubOk = true;
      try {
        for (const part of L.chunkBySize(items, 4e6)) await sendToHub("/api/catalog", { items: part });
        for (const x of items) delete pending[x.id];
        await setKey(PENDING_KEY, pending);
      } catch { hubOk = false; /* hub off: kept locally, sent with the next save */ }
      finally { MSC.ui.forget(job); }
      MSC.ui.toast(hubOk ? `Saved ${n.toLocaleString("en-US")} item${n === 1 ? "" : "s"}` : `Saved ${n.toLocaleString("en-US")} item${n === 1 ? "" : "s"} on this PC (hub not reachable)`, { kind: hubOk ? "ok" : "bad", ms: 1800 });
    };
    const save = () => { clearTimeout(saveT); saveT = setTimeout(() => { flushSave().catch(() => {}); }, 600); return Promise.resolve(); };
    addEventListener("pagehide", () => { if (saveT) flushSave(); });
    const forget = (id) => { newlyRemoved.add(id); removed.add(id); unremoved.delete(id); };
    const unforget = (id) => { newlyRemoved.delete(id); removed.delete(id); unremoved.add(id); };
    return { loadItemsPage, flushSave, save, forget, unforget };
  };
})();
