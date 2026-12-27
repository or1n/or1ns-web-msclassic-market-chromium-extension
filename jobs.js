// MSClassic extension: jobs an app asks for (#msc-job=<id>, the app bridge), with pause / stop and progress to the hub.
(() => {
  const MSC = globalThis.MSC;
  if (!MSC) return;   // core.js stopped early (a local app page): nothing to do here
  const {
    MAX_PAGES, WINDOW_SECONDS, banner, checkpoint, ctl, describe, fetchItemPage, getHub,
    listParams, log, openConsole, pool, rateLimit, sendToHub, sleep,
    toPoint,
  } = MSC;
  // parts that load later (or only on their own site): called through MSC when they run
  const captureHistory = (...a) => MSC.captureHistory(...a);
  const captureListings = (...a) => MSC.captureListings(...a);
  const cozyIdFor = (...a) => MSC.cozyIdFor(...a);
  const findByName = (...a) => MSC.findByName(...a);
  const fullHistory = (...a) => MSC.fullHistory(...a);
  const itemDetail = (...a) => MSC.itemDetail(...a);
  const listItems = (...a) => MSC.listItems(...a);
  // the hub answers every report with the job and its queue state: a Stop pressed on the hub's Jobs page arrives here (stop_requested) with the next report
  let lostJob = null;   // another runner took this job: nothing more is reported
  async function postJob(id, body) {
    if (lostJob === id) return null;
    try {
      const r = await sendToHub(`/api/jobs/${id}`, { ...body, owner: MSC.ownerId() });
      if (r?.job?.lease_lost) { lostJob = id; ctl.stopped = true; return null; }
      if (r?.job?.stop_requested && !ctl.stopped) { ctl.stopped = true; ctl.paused = false; log("warn", `job ${id}: stop asked on the hub, stopping and keeping what was read`); }
      return r?.job ?? null;
    } catch { return null; /* hub off: the page still works */ }
  }
  let running = false;   // one job at a time in this tab
  // a retry the hub scheduled for this site (its back-off is over): claimed here, so two open tabs never run it twice
  async function claimRetry() {
    if (running) return;
    try { const r = await sendToHub("/api/jobs/next", { host: location.hostname, owner: MSC.ownerId() }); if (r?.job) { log("info", `retrying job ${r.job.id} (try ${r.job.attempts} of ${r.job.max_attempts})`); startJob(r.job.id); } } catch { /* hub off */ }
  }
  // One job per site runs at a time, over all tabs; the others wait for the lock. The job is read again once we hold it: "running" with the lock free
  // means the tab that had it is gone, so it carries on from its checkpoint.
  async function startJob(id) {
    await MSC.withSiteLock(location.hostname, async () => {
      let job; try { job = (await getHub(`/api/jobs/${id}`)).job; } catch { return; }
      if (!job || (job.status !== "pending" && job.status !== "running")) { log("warn", `job ${id} is ${job ? job.status : "unknown to the hub"}: nothing to run`); setTimeout(claimRetry, 5000); return; }
      const lease = await MSC.claimLease(id, { onStop: () => { ctl.stopped = true; ctl.paused = false; }, onLost: () => { lostJob = id; ctl.stopped = true; ctl.paused = false; log("warn", `job ${id}: another runner has it now, stopping here`); } });
      if (!lease) { log("warn", `job ${id} is held by another runner: looked at again in 3 minutes`); setTimeout(() => startJob(id), 190000); return; }
      lostJob = null;
      try { await runJob(job); } finally { lease.end(); }
    }, () => postJob(id, { progress: "queued behind a job in another tab" }));
  }

  async function runJob(job) {
    const p = job.params || {};
    running = true;
    ctl.paused = false; ctl.stopped = false; MSC.jobBanner = true;
    openConsole(true); log("info", `job ${job.id} (${job.kind}) started`);
    const awake = (on) => { try { chrome.runtime.sendMessage({ type: "msc-keep-awake", on }); } catch { /* old browser */ } };
    awake(true);
    const release = MSC.holdReload();
    log("info", `page: "${document.title}" (${document.readyState}), ${location.host}, online: ${navigator.onLine}`);
    const progress = (t) => {
      log("info", t);
      const label = ctl.stopped ? "stopping…" : ctl.paused ? "paused" : t;
      banner(`MSClassic: ${label}`, { actions: ctl.stopped ? [] : [{ label: ctl.paused ? "Resume" : "Pause", run: () => { ctl.paused = !ctl.paused; progress(t); } }, { label: "Stop and keep what was read", run: () => { ctl.stopped = true; ctl.paused = false; progress(t); } }] });
      postJob(job.id, { progress: ctl.paused ? "paused: " + t : t });
    };
    MSC.JOB_SAY = (t) => postJob(job.id, { progress: t });
    await postJob(job.id, { status: "running", progress: "started" });
  // Scans the listings of cozy.markets item ids, one page at a time, and files them with the hub (items-scan and scroll-data).
  const scanIds = async (ids) => {
    const windowSec = Number(p.window_seconds) || WINDOW_SECONDS;
    let items = [], n = 0, scanned = 0, listings = 0;
    const failed = [];
    const t = MSC.tracker({ state: job.state, every: 5, save: (checkpoint) => postJob(job.id, { checkpoint }), flush: async () => {
      if (!items.length) return;
      const batch = items; items = [];
      const ack = await MSC.sendIngest({ format: "msclassic-market-v3", source: "cozy.markets", window: windowSec >= 86400 ? `${windowSec / 3600} hours` : `${windowSec / 60} min`, window_seconds: windowSec, captured_at: new Date().toISOString(), items: batch });
      for (const k of Object.keys(acks)) acks[k] += ack[k]?.length || 0;
      for (const s of ack.skipped || []) log("warn", `the hub skipped item ${s.id}: ${s.why}`);
    } });
    const acks = { failed: 0, skipped: 0, duplicate: 0 };
    if (t.size) progress(`resuming: ${t.size} item(s) were already scanned`);
    await pool(t.todo(ids), 3, async (id) => {   // several items at once: the gate decides the speed
      if (await checkpoint()) return;
      try {
        // cozyRef: the site's own id (found by name for the hub's numbers), null for an item the site does not have
        let cid = await MSC.cozyRef(id), page;
        if (!cid) throw new Error("not on cozy.markets (its search has no item with this name)");
        try { page = await fetchItemPage(cid); }
        catch (e) { if (!/HTTP 404/.test(e.message)) throw e; const alt = await cozyIdFor(id); if (!alt || alt === cid) { if (alt !== undefined) await MSC.cozyMissed(id); throw e; } cid = alt; page = await fetchItemPage(cid); }
        const rows = await captureListings(cid, () => {}, windowSec, Number(p.max_pages) || MAX_PAGES, { delta: true });
        if (rows.partial) { failed.push(id); return; }   // cut by Stop: not this item's whole set
        items.push({ ...page, listings_window: "scan", captured_listings: rows.length, listings: rows, delta: rows.delta });
        scanned++; listings += rows.length;
        progress(`scanned ${++n} of ${ids.length}: ${page.item_name}`);
        await t.mark(id);
      } catch (err) { if (err.blocked) throw err; failed.push(id); progress(`skipped item ${id} (${err.message}); ${++n} of ${ids.length}`); }
    }).finally(() => t.commit());   // also on a block or an error: what was read is filed
    return { rate_limited: rateLimit.hits, count: scanned, listings, skipped: failed, hub: acks };
  };
    try {
      let result;
      if (job.kind === "list-prices") {
        const params = listParams(p.url);
        if (!params.cat) throw new Error("the list address has no category (cat=...)");
        progress(`reading the list (${describe(params)})`);
        const rows = await listItems(params, (t) => progress(t));
        const tag = new Map();
        let cut = !!rows.partial;
        if (p.crates && rows.classes && rows.classes.crates) {
          // one list per crate tells which crate each item belongs to
          for (const c of rows.classes.crates) {
            progress(`crate ${c.name}`);
            const part = await listItems({ ...params, crate: c.key });
            cut = cut || !!part.partial;
            for (const r of part) tag.set(r.id, c.key);
          }
        }
        const stamp = new Date().toISOString();
        await sendToHub("/api/price-points", { source: "cozy.markets", captured_at: stamp, job_id: job.id, context: { category: params.cat, sub: params.sub ?? null, job: params.job ?? null, crate: params.crate ?? null, url: p.url, complete: !cut }, points: rows.map((r) => toPoint(r, tag.get(r.id) ?? params.crate)) });
        result = { count: rows.length, category: params.cat, crate: params.crate ?? null, captured_at: stamp };
      } else if (job.kind === "items-scan") {
        let ids = (p.ids || []).map(Number).filter(Boolean);
        // every selected item is scanned (market data is never skipped); only_missing no longer drops anything
        // items asked for by name (e.g. a scroll the hub has never seen): the site's search gives their ids
        for (const nm of (p.names || []).filter(Boolean)) { if (await checkpoint()) break; const id = await findByName(nm.name || nm, nm.cat || "Use"); if (id && !ids.includes(id)) ids.push(id); }
        result = await scanIds(await MSC.needOrder("cozy.markets", ids));
      } else if (job.kind === "cozy-history") {
        // Per item: the all-time market numbers (ever listed, ever sold, medians, volume) and the sales of the last 7 days with their stats.
        // Two at a time, paced by the gate; one item failing never stops the rest.
        const plan = await MSC.cozyPlan("sales", (p.ids || []).map(Number).filter(Boolean), !!p.force);
        if (plan.skipped) progress(`${plan.skipped} item(s) already fresh in the hub, not read again`);
        const t = MSC.tracker({ state: job.state, save: (c) => postJob(job.id, { checkpoint: c }) }), ids = await MSC.needOrder("cozy.markets", t.todo(plan.todo));
        let n = t.size, sales = 0; const failed = [];
        await pool(ids, 4, async (id) => {
          if (await checkpoint()) return;
          try { sales += await captureHistory(id); await t.mark(id); } catch (e) { if (e.blocked) throw e; failed.push(id); }
          progress(`history ${++n} of ${plan.todo.length} (${sales} sales)`);
        }).finally(() => t.commit());
        result = { count: ids.length - failed.length, sales, failed: failed.slice(0, 50), rate_limited: rateLimit.hits };
      } else if (job.kind === "equip-db") {
        // Every equipment item up to a level, per sub category (Claw, Hat, ...): prices, base stats with ranges, icons.
        // Options (hub Data page or the panel): subs, jobs, min_level, max_level, resume (default on: a retried job carries on from its checkpoint),
        // only_missing (read the item details only of items the hub has no stats for yet).
        const subs = p.subs && p.subs.length ? p.subs : ["Claw", "Gloves", "Cape", "Earring", "Hat", "Top", "Bottom", "Overall", "Shoes"];
        const jobs = p.jobs && p.jobs.length ? p.jobs : ["Thief", "Any"];
        const maxLevel = Number(p.max_level) || 60, minLevel = Number(p.min_level) || 0;
        const st = p.resume === false || !job.state ? {} : job.state;
        const listsDone = new Set(Array.isArray(st.lists_done) ? st.lists_done : []);
        const found = new Map((Array.isArray(st.found) ? st.found : []).map((i) => [Number(i), { id: Number(i) }]));
        const save = (extra = {}) => postJob(job.id, { checkpoint: { lists_done: [...listsDone], found: [...found.keys()], ...extra } });
        if (listsDone.size) progress(`resuming: ${listsDone.size} list(s) and ${found.size} item(s) were already read`);
        let li = 0;
        for (const sub of subs) for (const j of jobs) {
          const key = `${sub}/${j}`; li++;
          if (listsDone.has(key)) continue;
          if (await checkpoint()) break;
          progress(`list ${key} (${li} of ${subs.length * jobs.length})`);
          const list = await listItems({ cat: "Equip", job: j, sub, sort: "level" }), cut = !!list.partial;
          const rows = list.filter((r) => r.lvl == null || (r.lvl <= maxLevel && r.lvl >= minLevel));
          const stamp = new Date().toISOString();
          await sendToHub("/api/price-points", { source: "cozy.markets", captured_at: stamp, job_id: job.id, context: { category: "Equip", sub, job: j, url: p.url ?? null, complete: !cut }, points: rows.map((r) => toPoint(r)) });
          for (const r of rows) found.set(r.id, r);
          if (cut) break;   // a list cut by Stop is read again by the resumed job
          listsDone.add(key); await save();
        }
        let ids = [...found.keys()].sort((x, y) => x - y);
        if (p.only_missing && ids.length) { try { const m = await sendToHub("/api/jobs/missing-detail", { ids }); if (Array.isArray(m?.ids)) { progress(`${ids.length - m.ids.length} of ${ids.length} items already have their details: skipped`); ids = m.ids; } } catch { /* the hub cannot tell: read them all */ } }
        const from = p.only_missing || p.resume === false ? 0 : Math.min(ids.length, Number(st.details_from) || 0);
        let n = from;
        await pool(ids.slice(from), 4, async (id) => {
          if (await checkpoint()) return;
          try { await sendToHub("/api/item-detail", await itemDetail(id)); } catch (e) { if (e.blocked) throw e; /* else the next run retries */ }
          n++; progress(`details ${n} of ${ids.length}`);
          if (n % 25 === 0) save({ details_from: Math.max(0, n - 4) });   // four ran at once: redo the last four
        });
        if (!ctl.stopped) await save({ details_from: ids.length });
        if (!ctl.stopped) try {
          const missing = new Set((await MSC.need("cozy.markets")).list("icons").map((e) => e[0]));   // game-file icons are never fetched
          for (const id of ids.filter((i) => missing.has(i))) {
            if (ctl.stopped) break;
            try { await MSC.uploadIcon(id); } catch { /* icon is optional */ }
          }
        } catch { /* icons optional */ }
        result = { count: ids.length, subs, jobs, max_level: maxLevel, min_level: minLevel, only_missing: !!p.only_missing, resumed_lists: listsDone.size };
      } else if (job.kind === "nx-snapshot") {
        // The Cash shop in one pass (every page of the site's list): usual prices to the hub, then today's NX Ledger snapshot from them.
        if (location.hostname !== "cozy.markets") throw new Error("open this job on cozy.markets");
        progress("reading the Cash shop list");
        const rows = await listItems({ cat: "Cash" }, (t) => progress(t));
        const stamp = new Date().toISOString();
        await sendToHub("/api/price-points", { source: "cozy.markets", captured_at: stamp, job_id: job.id, context: { category: "Cash", sub: null, job: null, crate: null, url: p.url ?? null, complete: !rows.partial }, points: rows.map((r) => toPoint(r)) });
        const snap = rows.partial ? null : await sendToHub("/api/ledger/snapshot", {});   // no day snapshot from a list cut by Stop
        result = { count: rows.length, day: snap?.day ?? null, ledger_days_added: snap?.added ?? 0, captured_at: stamp };
      } else if (job.kind === "scroll-data") {
        // Scrolls for the Scroll Lab: every scroll of the site's list (usual price, listed, sold), then the live listings of the most traded ones.
        if (location.hostname !== "cozy.markets") throw new Error("open this job on cozy.markets");
        const params = { cat: "Use", sub: "Scroll", ...(p.job ? { job: String(p.job) } : {}) };
        progress("reading the scroll list");
        let rows = await listItems(params, (t) => progress(t));
        const stamp = new Date().toISOString();
        await sendToHub("/api/price-points", { source: "cozy.markets", captured_at: stamp, job_id: job.id, context: { category: "Use", sub: "Scroll", job: params.job ?? null, url: p.url ?? null, complete: !rows.partial }, points: rows.map((r) => toPoint(r)) });
        result = { count: rows.length, listed_scrolls: rows.length };
        if (p.scan !== false && !ctl.stopped) {
          const like = (Array.isArray(p.name_like) ? p.name_like : p.name_like ? [p.name_like] : []).map((x) => String(x).toLowerCase()).filter(Boolean);
          if (like.length) rows = rows.filter((r) => like.some((x) => String(r.name || "").toLowerCase().includes(x)));
          const pick = rows.sort((x, y) => (y.count || 0) - (x.count || 0)).slice(0, Math.max(1, Math.min(200, Number(p.max_items) || 40))).map((r) => r.id);
          progress(`scanning the listings of ${pick.length} scrolls`);
          result = { ...result, ...(await scanIds(pick)) };
        }
      } else if (job.kind === "nx-history") {
        // NX Ledger backfill (ROADMAP D4): per Cash item, the site's own daily aggregates (one call with days=365), only the days the hub still lacks.
        if (location.hostname !== "cozy.markets") throw new Error("open this job on cozy.markets");
        const plan = (await getHub("/api/ledger/plan")) || {}, items = (plan.items || []).slice(0, Math.max(1, Math.min(500, Number(p.limit) || 500)));
        const t = MSC.tracker({ state: job.state, save: (c) => postJob(job.id, { checkpoint: c }) });
        let n = t.size, filed = 0; const failed = [];
        await pool(items.filter((x) => t.todo([x.id]).length), 3, async (it) => {
          if (await checkpoint()) return;
          try {
            const cid = await MSC.cozyRef(it.id);
            if (cid) {
              const days = MSC.pure.nxDays(await MSC.getJson("/trade-api/history/items/" + encodeURIComponent(String(cid)) + "?days=365"), it.need);
              if (days.length) { const res = await sendToHub("/api/ledger/capture", { item: it.id, days }); filed += res?.filed || 0; }
            }
            await t.mark(it.id);
          } catch (e) { if (e.blocked) { await t.commit(); throw e; } failed.push(it.id); }
          progress(`ledger ${++n} of ${items.length} (${filed} days filed)`);
        });
        await t.commit();
        result = { count: n - failed.length, asked: items.length, days: filed, failed: failed.slice(0, 50) };
      } else if (job.kind === "mesowatch-scan") {
        // meso.watch's public /api/v1 (its robots.txt forbids /data/): only the items asked for, at most 100 a run, at the shared gate's pace
        if (location.hostname !== "meso.watch") throw new Error("open this job on meso.watch");
        result = await MSC.mesoApiScan((p.game_ids || []).map(Number).filter(Boolean), { progress, checkpoint, tracker: MSC.tracker({ state: job.state, every: 10, save: (c) => postJob(job.id, { checkpoint: c }) }) });
      } else if (job.kind === "card-scan") {
        // The item card (category, type, level, class, game id, icon) of many items from meowdb: the page's own HTML, one at a time, 3 at once.
        if (location.hostname !== "meowdb.com") throw new Error("open this job on meowdb.com");
        const nd = await MSC.need("meowdb.com");   // cards the hub already has are not read again (p.force = read them anyway)
        const mids = (p.meowdb_ids || []).map(Number).filter((m) => m && (p.force || !nd.skip("cards", m)));
        let n = 0, saved = 0; const failed = [];
        // Several at once, each start spaced by meowdb's learned gap (the hub's pace, like cozy.markets); a slow-down is tried again later,
        // never counted as failed.
        // Every request has a 20 s time limit, so one hanging page can no longer stop the whole run.
        const why = {};
        const one = async (id) => {
          try {
            const r = await MSC.siteFetch("/msclassic/item-db/" + id, { credentials: "include" });
            if (!r.ok) return "HTTP " + r.status;
            const res = await sendToHub("/api/meowdb/card", { html: await r.text(), url: location.origin + "/msclassic/item-db/" + id });
            return res?.ok ? true : res?.error || "hub did not save";
          } catch (e) { if (e.blocked) throw e; if (ctl.stopped) return "stopped"; return e?.name === "TimeoutError" ? "time-out" : (e?.message || "error"); }
        };
        const t = MSC.tracker({ state: job.state, every: 10, save: (c) => postJob(job.id, { checkpoint: c }) });
        const t0 = Date.now();
        await pool(t.todo(mids), 6, async (id) => {
          if (await checkpoint()) return;
          const ok = await one(id);
          if (ok === true) { saved++; await t.mark(id); }
          else { failed.push(id); why[ok] = (why[ok] || 0) + 1; }
          const rate = ++n / Math.max(1, (Date.now() - t0) / 1000);
          progress(`cards ${n} of ${mids.length} · ${saved} saved · ${rate.toFixed(1)}/s · gap ${MSC.PACE?.delay ?? "?"} ms`);
        }).finally(() => t.commit());
        result = { count: saved, asked: mids.length, failed_count: failed.length, why, failed: failed.slice(0, 30) };
      } else if (job.kind === "history-scan") {
        // The whole price history of many items from meowdb (run on a meowdb page, logged in): the same call as the crate scan, one item at a time, 4 at once.
        if (location.hostname !== "meowdb.com") throw new Error("open this job on meowdb.com");
        const mids = (p.meowdb_ids || []).map(Number).filter(Boolean);
        let n = 0, filed = 0; const failed = [];
        // one item failing must never stop the rest (that is how a run ended at 212 of 222): each item is tried on its own, the failed ones get a second try at the end
        const one = async (id) => {
          try { const r = await fullHistory(String(id), true); if (r && (r.saved || r.points || r.item_found)) { filed++; return true; } return MSC.fullHistory?.lastError || "no data"; }
          catch (e) { if (e.blocked) throw e; return e?.message || "error"; }
        };
        const todo = [], t = MSC.tracker({ state: job.state, every: 10, save: (c) => postJob(job.id, { checkpoint: c }) });
        n = t.size;
        await pool(t.todo(mids), 4, async (id) => {
          if (await checkpoint()) return;
          const why = await one(id);
          if (why !== true) todo.push({ id, why }); else await t.mark(id);
          progress(`history ${++n} of ${mids.length} · gap ${MSC.PACE?.delay ?? "?"} ms`);
        }).finally(() => t.commit());
        const retried = todo.length;
        for (const x of todo.splice(0)) {
          if (await checkpoint()) break;
          const why = await one(x.id);
          if (why === true) continue;
          failed.push({ id: x.id, why });
        }
        result = { count: filed, asked: mids.length, failed: failed.slice(0, 30), retried };
      } else if (job.kind === "chart-data") {
        // The chart of each item page, read from the chart library's data in the page (inject.js) and filed under the item. The page is loaded once per item, one every few seconds
        // (the shared pace); the hub's checkpoint carries the item list and the position across the page loads, so a stop, a reload or a closed tab loses nothing.
        if (location.hostname !== "cozy.markets") throw new Error("open this job on cozy.markets");
        if (/(^|\D)(403|429)(\D|$)|too many requests|forbidden|access denied/i.test(document.title)) throw new Error(`the site answered "${document.title}": stopped, nothing more is read`);
        const st = job.state && Array.isArray(job.state.ids) ? job.state : null;
        let ids = (st ? st.ids : p.ids || []).map(Number).filter(Boolean);
        if (!ids.length) ids = ((await getHub("/api/site/charts/plan?limit=" + Math.max(1, Math.min(100, Number(p.limit) || 50))))?.ids || []).map(Number).filter(Boolean);
        let i = st ? Number(st.i) || 0 : 0, series = st ? Number(st.series) || 0 : 0;
        const tries = st && st.tries && typeof st.tries === "object" ? { ...st.tries } : {};
        const here = Number((/^\/items\/(\d+)$/.exec(location.pathname) || [])[1]);
        if (i < ids.length && here === ids[i]) {
          await sleep(1200);
          try { series += await MSC.readItemCharts(ids[i]); } catch { /* this item is read again by the next run */ }
          i++; progress(`charts ${i} of ${ids.length} (${series} series)`);
        }
        if (!(await checkpoint())) i = MSC.logic.nextChart(ids, i, tries);   // an id that redirects elsewhere twice is skipped
        if (i < ids.length && !ctl.stopped) {
          await postJob(job.id, { checkpoint: { ids, i, series, tries } });
          await sleep(Math.max(3000, (MSC.PACE?.delay || 200) * 15));
          if (!ctl.stopped) { running = false; release(); progress(`opening item ${ids[i]} (${i} of ${ids.length} read)`); location.assign(`/items/${ids[i]}#msc-job=${job.id}`); return; }
        }
        result = { count: i, asked: ids.length, series, stopped: ctl.stopped || undefined };
      } else {
        throw Object.assign(new Error(`this extension is older than the hub and does not know the job "${job.kind}": reload the extension (one click) and try again in a minute`), { needsReload: true });
      }
      if (ctl.stopped) result = { ...result, stopped: true };
      MSC.jobBanner = false; awake(false); running = false; release();
      log("ok", `job ${job.id} finished${ctl.stopped ? " (stopped, data kept)" : ""}: ${JSON.stringify(result).slice(0, 200)}`);
      await postJob(job.id, { status: "done", progress: ctl.stopped ? "stopped (data kept)" : "done", result });
      const back = job.return_url;
      let cancelled = false;
      const go = () => { if (cancelled || !back) return; try { chrome.runtime.sendMessage({ type: "msc-close-tab", back }); } catch { location.href = back; } };   // the worker closes this tab when the asking page is open elsewhere, else brings this tab back to it
      banner(`MSClassic: saved ${result.count ?? 0} items to the hub.${back ? " Going back…" : ""}`, { kind: "ok", actions: back ? [{ label: "Stay here", run: () => { cancelled = true; banner(`MSClassic: saved ${result.count ?? 0} items to the hub.`, { kind: "ok" }); } }, { label: "Back now", run: go }] : [] });
      if (back) setTimeout(go, 3500);
    } catch (err) {
      MSC.jobBanner = false; awake(false); running = false; release();
      log("error", `job ${job.id} failed: ${err.message}`);
      const after = await postJob(job.id, { status: "failed", progress: "failed", result: { error: err.message } });
      if (!err.blocked && after && after.status === "pending" && after.retry_in_s != null) {   // the hub scheduled a retry: this tab runs it when the back-off is over
        banner(`MSClassic: the job stopped (${err.message}). Trying again in ${after.retry_in_s} s (try ${after.attempts + 1} of ${after.max_attempts}).`, { kind: "bad" });
        setTimeout(claimRetry, (after.retry_in_s + 2) * 1000);
        return;
      }
      banner(`MSClassic: the job stopped (${err.message})`, { kind: "bad" });
      // D1: an extension older than the hub offers to reload itself (the worker does it; the page then needs a refresh)
      if (err.needsReload && confirm("MSClassic: this extension is older than the hub and does not know this job.\n\nReload the extension now? Then wait a minute and start the job again.")) { try { chrome.runtime.sendMessage({ type: "msc-reload" }); } catch { /* the worker is gone: reload it at chrome://extensions */ } }
    }
  }

  // A page opened by an app carries #msc-job=<id>; run that job once.
  async function runJobFromHash() {
    const m = /msc-job=([0-9a-f]{10})/.exec(location.hash) || /msc-job=([0-9a-f]{10})/.exec(sessionStorage.getItem("msc.job") || "");
    if (!m) { setTimeout(claimRetry, 5000); return; }   // no job asked for: a retry that is due for this site may run
    log("info", `job address found (#msc-job=${m[1]}), asking the hub for it…`);
    try { sessionStorage.setItem("msc.job", `msc-job=${m[1]}`); } catch { /* storage blocked */ }
    let job;
    try { job = (await getHub(`/api/jobs/${m[1]}`)).job; } catch { return; }
    if (job && job.status !== "pending" && job.status !== "running") { log("warn", `job ${m[1]} is ${job.status}: nothing to run`); setTimeout(claimRetry, 5000); return; }
    // wait for the page's own script to settle, then run (the site is a single-page app)
    await sleep(800);
    startJob(m[1]);
  }

  // what the other parts use
  Object.defineProperties(MSC, {
    runJobFromHash: { get: () => runJobFromHash, enumerable: true },
  });
})();
