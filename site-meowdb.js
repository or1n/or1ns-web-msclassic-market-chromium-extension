// MSClassic extension, meowdb.com: the price history the page loads, the full price history, item cards and the crate scans.
(() => {
  const MSC = globalThis.MSC;
  if (!MSC) return;   // core.js stopped early (a local app page): nothing to do here
  const {
    PREFS_KEY, banner, checkpoint, ctl, getKey, hideBanner, hubCall, sendToHub, siteFetch, sleep,
    statusBar,
  } = MSC;
  MSC.pageChannel.on(async (e) => {
    if (e.source === window && e.data && e.data.__mscdata && location.hostname === "meowdb.com") {      // meowdb price history: handed to the hub as it is, the hub files it per world (Windia only)
      if (/item-price-history/.test(e.data.url)) return;      // the page's own chart call may be a short range: the full history is fetched below (fullHistory)
      try { await sendToHub("/api/meowdb/api-capture", { url: e.data.url, page: location.href, json: e.data.json }); } catch { /* hub off */ }
      return;
    }
  });
  // The whole price history (days=all: every day since launch, available while you are signed in to meowdb) of the item page you have open, for the world your account is on.
  // Only Windia is kept: when the account is on another world nothing is sent. The page's own buttons (1d..ALL) are not touched.
  let worldText = null, worldAsk = null;   // one request for the account's world, however many items wait for it
  const world0 = () => (worldAsk ||= siteFetch("/msclassic/api/me/market-world", { credentials: "include" }).then(async (wr) => (worldText = wr.ok ? await wr.text() : "")).finally(() => { worldAsk = null; }));
  async function fullHistory(givenId, quiet) {
    const id = givenId || (location.pathname.match(/\/item-db\/(\d+)/) || [])[1]; if (!id) return null;
    try {
      if (worldText === null) await world0();
      const wt = worldText;
      if (/zenith/i.test(wt) && !/windia/i.test(wt)) { if (!quiet) statusBar.log("Account is on Zenith: price history skipped (Windia only)"); return null; }
      const world = /windia/i.test(wt) ? "Windia" : null;
      // ask only for the days since the hub's newest day for this item (with the overlap); the hub merges overlapping days (a newer read replaces the older); no mark: days=all
      let days = "all"; try { const m = (await MSC.marks("meowdb.com", "history")).get(String(id)); const d = MSC.pure.daysBack(m?.ts); if (d) days = String(d); } catch { /* full history */ }
      const r = await siteFetch(`/msclassic/api/item-price-history?itemId=${id}&condition=clean&days=${days}&interval=day&source=split`, { credentials: "include" });
      // signed out: every further history request would get the same answer, so the run stops here
      if (r.status === 401) throw Object.assign(new Error("sign in to meowdb.com first: the price history is only for signed-in accounts (nothing more was requested)"), { blocked: true });
      if (!r.ok) { fullHistory.lastError = `meowdb answered HTTP ${r.status} for item ${id}`; return null; }
      const json = await r.json();
      const name = givenId ? null : (document.querySelector("h1") || {}).textContent;
      const res = await sendToHub("/api/meowdb/api-capture", { url: r.url, page: location.href, json, name: name ? name.trim() : null, world });
      const first = json.points && json.points[0] && json.points[0].day;
      if (!quiet) statusBar.log(`Price history ${first || "?"} to today: ${res.filed || 0} days filed${res.item_found ? "" : " (item not in the hub list yet)"}`);
      if (res && res.skipped) fullHistory.lastError = res.skipped;
      else if (res && !res.item_found) fullHistory.lastError = `item ${id} is not in the hub list`;
      return res;
    } catch (err) { if (err.blocked) throw err; fullHistory.lastError = `item ${id}: ${err.message}`; MSC.log?.("warn", fullHistory.lastError); return null; /* hub off or not signed in */ }
  }

  // meowdb item pages you open: the card is saved to the hub (stats, requirements, icon).
  async function autoCard() {
    if (!/meowdb\.com$/.test(location.hostname) || !/\/item-db\/\d+/.test(location.pathname)) return;
    if ((await getKey(PREFS_KEY, {})).autoSave === false) return;
    if (/msc-job=/.test(location.hash) || MSC.jobBanner) return;   // a job page: the job does the reading
    await sleep(1800);
    try { await fullHistory(); } catch { return; /* blocked: nothing more is read */ }
    const mid = Number(/item-db\/(\d+)/.exec(location.pathname)?.[1]);
    if (mid && (await MSC.need("meowdb.com")).skip("cards", mid)) return;   // the hub has this card already
    try {
      const res = await sendToHub("/api/meowdb/card", { html: "<!doctype html>\n" + document.documentElement.outerHTML, url: location.href });
      banner(`MSClassic: saved item card ${res.name || res.item_id} to the hub.`, { kind: "ok" });
      setTimeout(hideBanner, 2500);
    } catch { /* hub off */ }
  }
  // One cash shop crate at a time: the hub lists the meowdb page of each of its items; every page is captured (its price chart goes to the hub, which files it as daily prices)
  // One crate: the price history of every item is requested from this one page (4 at a time, no tabs opened), signed-in meowdb account, Windia only.
  let fillCrates = () => {};
  // every crate that is not complete yet, one after another (finished items are skipped)
  async function crateAll() {
    ctl.stopped = false;
    const r = await hubCall("/api/crate-queue", "GET");
    if (!r.ok) return statusBar.show("Scan all missing: the hub has no crate list yet", null, "bad");
    const todo = r.json.crates.filter((c) => !c.complete && c.todo > 0);
    if (!todo.length) return statusBar.idle("Every crate is DONE: nothing missing", "ok");
    for (const [n, c] of todo.entries()) { if (ctl.stopped) return statusBar.idle("Stopped: what was read is kept", "warn"); statusBar.clear(); statusBar.log(`Crate ${n + 1} of ${todo.length}: ${c.crate}`); await crateWalk(c.i, false, true); await sleep(500); }
    statusBar.idle(`All missing crate items scanned (${todo.length} crates)`, "ok");
  }
  async function crateWalk(index, force, inAll = false) {
    if (!inAll) ctl.stopped = false;
    const release = MSC.holdReload();
    try {
      if (index == null || index === "") throw new Error("pick a crate in the list first");
      const q = await hubCall("/api/crate-queue?i=" + Number(index) + (force ? "&all=1" : ""), "GET");
      if (q.ok && !q.json.urls.length && q.json.skipped) { statusBar.idle(`${q.json.crate}: already done (${q.json.skipped} items). Shift+click to scan again`, "ok"); return; }
      if (!q.ok || !q.json.urls.length) throw new Error("no item pages known for this crate yet: capture meowdb.com/msclassic/item-db/all first");
      const ids = q.json.urls.map((u) => u.split("item-db/")[1]).filter(Boolean);
      statusBar.clear(); statusBar.log(`${q.json.crate}: price history of ${ids.length} items${q.json.skipped ? ` (${q.json.skipped} already done, skipped)` : ""}${q.json.missing.length ? `, ${q.json.missing.length} items without a meowdb page yet` : ""}`);
      let next = 0, done = 0, filed = 0, empty = 0;
      const worker = async () => { while (next < ids.length && !(await checkpoint())) { const id = ids[next++]; const r = await fullHistory(id, true); if (r && r.filed) filed++; else empty++; done++; statusBar.show(`History: ${done} of ${ids.length} items (${filed} filed)`, 100 * done / ids.length, "busy"); } };
      await Promise.all([worker(), worker(), worker(), worker()]);
      statusBar.idle(`Crate done: ${filed} items filed, ${empty} not filed${empty && fullHistory.lastError ? ` (last problem: ${fullHistory.lastError})` : ""}`, empty ? "warn" : "ok"); fillCrates();
    } catch (err) { statusBar.show("Crate prices: " + err.message, null, "bad"); }
    finally { release(); }
  }

  // what the other parts use
  Object.defineProperties(MSC, {
    fullHistory: { get: () => fullHistory, enumerable: true },
    autoCard: { get: () => autoCard, enumerable: true },
    crateAll: { get: () => crateAll, enumerable: true },
    crateWalk: { get: () => crateWalk, enumerable: true },
  });
})();
