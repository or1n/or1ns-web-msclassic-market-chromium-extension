// MSClassic extension: panel part, the Hunt tab (split from panel.js; no change in what it does).
(() => {
  const MSC = globalThis.MSC;
  if (!MSC) return;
  const { ago, genderOfId, getHub, getKey, h, pool, put, sendToHub, setKey } = MSC;
  const captureListings = (...a) => MSC.captureListings(...a);
  const itemDetail = (...a) => MSC.itemDetail(...a);
  const listItems = (...a) => MSC.listItems(...a);
  MSC.panelParts = MSC.panelParts || {};
  MSC.panelParts.hunt = (ctx) => {
    const { prefs, root, $, status, onClick, save, savePrefs, render, hitHtml, hitTable, setBusy } = ctx;
    // ---- Hunt: scan the items you describe (type, class, level, name), keep it all, find the cheapest with the stats you set ----
    // Uses the same data the site's list and item pages use, one request at a time at least 100 ms apart (4 items in flight).
    // The site's own filters are used to build the lists: sub (type), job (Thief / Any), lvl (10-level bracket) and q (name),
    // so it reads exactly what the page shows for https://cozy.markets/items?cat=Equip&sub=Bottom&job=Thief&lvl=30&q=Emerald.
    // Everything read is saved to the hub (listings with stats and listing time, item levels, base stats, ranges, icons),
    // so every app can use it, and the numbers above can be changed and applied to the saved scan without scanning again.
    let hunt = null; // { items: [{ id, name, lvl, sub, rows }], windowSec, scannedAt, params }
    const hs = (t, k) => { $("#hStatus").textContent = t; $("#hStatus").className = "status " + (k || ""); };
    const STATS = [["luk", "LUK"], ["dex", "DEX"], ["str", "STR"], ["int", "INT"], ["watk", "W.ATT"], ["matk", "M.ATT"], ["wdef", "W.DEF"], ["mdef", "M.DEF"], ["critDamage", "Crit damage"], ["critRate", "Crit rate"], ["acc", "Accuracy"], ["avoid", "Avoid"], ["speed", "Speed"], ["jump", "Jump"], ["hp", "HP"], ["mp", "MP"]];
    // the real sub-categories of cozy.markets (Equip type menu, checked live): every one of them, nothing else
    const SUBS = ["", "Bottom", "Bow", "Cape", "Claw", "Crossbow", "Dagger", "Earring", "Gloves", "Hat", "One-Handed Axe", "One-Handed Blunt Weapon", "One-Handed Sword", "Overall", "Polearm", "Shield", "Shoes", "Spear", "Staff", "Top", "Two-Handed Axe", "Two-Handed Blunt Weapon", "Two-Handed Sword", "Wand"];
    const hf = (prefs.hunt = Object.assign({ sub: "Bottom", job: "Thief", lvMin: "", lvMax: "", name: "", match: "all", stats: [{ stat: "luk", min: 1 }] }, prefs.hunt || {}));
    if (!Array.isArray(hf.stats) || !hf.stats.length) hf.stats = [{ stat: "luk", min: 1 }];
    const saveHunt = () => savePrefs();
    put($("#hSub"), SUBS.map((s) => h`<option value="${s}">${s || "All equip"}</option>`));
    function drawHuntForm() {
      $("#hGender").value = prefs.gender || "any";
      if (!hf.kind) hf.kind = WEAPON_SUBS.includes(hf.sub) ? "weapon" : "gear"; $("#hKind").value = hf.kind;
      put($("#hSub"), [h`<option value="">All of this kind</option>`, subsOfKind().map((x) => h`<option value=${x}>${x}</option>`)]); $("#hSub").value = subsOfKind().includes(hf.sub) ? hf.sub : "";
      { const on = jobsOf(); root.querySelectorAll("#hJobs [data-job]").forEach((c) => { c.checked = on.includes(c.dataset.job); }); } $("#hLvMin").value = hf.lvMin; $("#hLvMax").value = hf.lvMax; $("#hName").value = hf.name; $("#hMatch").value = hf.match; $("#hSlots").value = hf.slots || "";
      put($("#hStats"), hf.stats.map((r, i) => h`<div class="srow" data-i="${i}">
        <select data-f="stat" aria-label="Stat ${i + 1}">${STATS.map(([k, l]) => h`<option value="${k}" ?selected=${k === r.stat}>${l}</option>`)}</select>
        <select data-f="op" aria-label="Compare ${i + 1}" title="How the listing's value is compared with the number">${[[">=", "at least"], ["<=", "at most"], ["=", "exactly"], [">", "more than"], ["<", "less than"]].map(([o, l]) => h`<option value="${o}" ?selected=${o === (r.op || ">=")}>${l}</option>`)}</select>
        <label class="meta"><input data-f="min" type="number" step="1" value="${r.min}" aria-label="Value ${i + 1}"></label>
        <button type="button" class="trash" data-rm="${i}" title="Remove this stat" aria-label="Remove stat ${i + 1}" ?disabled=${hf.stats.length < 2}>🗑</button></div>`));
      $("#hList").textContent = huntSummary();
    }
    // The list pages this hunt reads: one per class and per 10-level bracket (the site's lvl filter is a bracket start, 50 = 50 and up).
    const WEAPON_SUBS = ["Claw", "Dagger", "Bow", "Crossbow", "Spear", "Polearm", "Wand", "Staff", "One-Handed Sword", "One-Handed Axe", "One-Handed Blunt Weapon", "Two-Handed Sword", "Two-Handed Axe", "Two-Handed Blunt Weapon"];
    const jobsOf = () => { const j = Array.isArray(hf.jobs) && hf.jobs.length ? hf.jobs : (hf.job === "Both" ? ["Thief", "Any"] : [hf.job || "Thief"]); return j; };
    const subsOfKind = () => (hf.kind === "weapon" ? SUBS.filter((x) => WEAPON_SUBS.includes(x)) : SUBS.filter((x) => !WEAPON_SUBS.includes(x)));
    function huntParams() {
      const jobs = jobsOf();
      const lo = Number(hf.lvMin) || 0, hi = Number(hf.lvMax) || 0;
      const brackets = hi || lo ? Array.from({ length: Math.min(5, Math.floor(Math.min(hi || 250, 50) / 10)) - Math.min(5, Math.floor(lo / 10)) + 1 }, (_, k) => Math.min(5, Math.floor(lo / 10)) * 10 + k * 10) : [null];
      const out = [];
      // the tab sets what is read: equips and weapons (site category Equip), scrolls and use items (Use), cash shop and crates (Cash), or all of them
      const cats = hf.tab === "all" ? ["Equip", "Use", "Setup", "Etc", "Cash"] : hf.tab === "use" || hf.tab === "scroll" ? ["Use"] : hf.tab === "cash" || hf.tab === "crate" ? ["Cash"] : ["Equip"];
      const qName = hf.name.trim();
      for (const cat of cats) for (const job of jobs) for (const lvl of brackets) out.push({ cat, ...(hf.tab === "scroll" ? { sub: "Scroll" } : hf.sub && cat === "Equip" ? { sub: hf.sub } : {}), ...(hf.tab === "crate" && hf.crate ? { crate: hf.crate } : {}), job, ...(lvl != null && cat === "Equip" ? { lvl: String(lvl) } : {}), ...(qName ? { q: qName } : {}) });
      return out;
    }
    function huntSummary() {
      const n = huntParams().length;
      return `${hf.sub || "All equip"} · ${jobsOf().map((j) => (j === "Any" ? "any class" : j)).join(" + ")}${hf.lvMin || hf.lvMax ? ` · Lv ${hf.lvMin || 0}–${hf.lvMax || "∞"}` : ""}${hf.name.trim() ? ` · “${hf.name.trim()}”` : ""} (${n} list page${n === 1 ? "" : "s"} on the site)`;
    }
    $("#hStats").addEventListener("click", (e) => {
      const add = e.target.closest("[data-add]"), rm = e.target.closest("[data-rm]");
      if (add) hf.stats.splice(Number(add.dataset.add) + 1, 0, { stat: STATS.find(([k]) => !hf.stats.some((r) => r.stat === k))?.[0] || "luk", min: 1 });
      else if (rm && hf.stats.length > 1) hf.stats.splice(Number(rm.dataset.rm), 1);
      else return;
      saveHunt(); drawHuntForm(); renderHunt();
    });
    $("#hStats").addEventListener("change", (e) => {
      const row = e.target.closest("[data-i]"), f = e.target.dataset.f; if (!row || !f) return;
      hf.stats[Number(row.dataset.i)][f] = f === "min" ? Number(e.target.value) || 0 : e.target.value;
      saveHunt(); renderHunt();
    });
    for (const [id, key] of [["#hSub", "sub"], ["#hLvMin", "lvMin"], ["#hLvMax", "lvMax"], ["#hName", "name"], ["#hMatch", "match"], ["#hSlots", "slots"]]) $(id).addEventListener("change", (e) => { hf[key] = e.target.value; saveHunt(); $("#hList").textContent = huntSummary(); renderHunt(); });
    $("#hKind").addEventListener("change", (e) => { hf.kind = e.target.value; hf.sub = ""; saveHunt(); drawHuntForm(); renderHunt(); });
    root.querySelector("#hJobs").addEventListener("change", () => { hf.jobs = [...root.querySelectorAll("#hJobs [data-job]")].filter((c) => c.checked).map((c) => c.dataset.job); if (!hf.jobs.length) hf.jobs = ["Thief"]; delete hf.job; saveHunt(); drawHuntForm(); renderHunt(); });
    // the tabs: each one sets what the scan reads, then the form shows it
    const drawHTabs = () => { root.querySelectorAll("#hTabs [data-htab]").forEach((b) => { const on = b.dataset.htab === (hf.tab || "equip"); b.classList.toggle("on", on); b.setAttribute("aria-selected", String(on)); }); root.querySelector("#hCrateRow").hidden = (hf.tab || "equip") !== "crate"; root.querySelector("#hCrate").value = hf.crate || ""; };
    root.querySelector("#hCrate").addEventListener("change", (e) => { hf.crate = e.target.value.trim(); saveHunt(); renderHunt(); });
    root.querySelector("#hTabs").addEventListener("click", (e) => {
      const b = e.target.closest("[data-htab]"); if (!b) return;
      hf.tab = b.dataset.htab;
      if (hf.tab === "weapon") { hf.kind = "weapon"; } else if (hf.tab === "equip") { hf.kind = "gear"; }
      saveHunt(); drawHTabs(); drawHuntForm(); $("#hList").textContent = huntSummary(); renderHunt();
    });
    drawHTabs();
    $("#hAddStat").addEventListener("click", () => { hf.stats.push({ stat: "luk", min: 1 }); saveHunt(); drawHuntForm(); renderHunt(); });
    $("#hFromPage").addEventListener("click", () => {
      const u = new URL(location.href);
      if (location.pathname !== "/items") return hs("Open an item list on cozy.markets first (for example Items → Equip → Bottom).", "warn");
      const sub = u.searchParams.get("sub") || "", job = u.searchParams.get("job") || "Thief", lvl = u.searchParams.get("lvl");
      Object.assign(hf, { sub: SUBS.includes(sub) ? sub : "", job: job === "Any" || job === "Thief" ? job : "Thief", name: u.searchParams.get("q") || "" });
      if (lvl != null && lvl !== "") { hf.lvMin = Number(lvl); hf.lvMax = Number(lvl) >= 50 ? "" : Number(lvl) + 9; }
      saveHunt(); drawHuntForm(); hs("Filled from this page's list.", "ok");
    });
    $("#hGender").addEventListener("change", (e) => { prefs.gender = e.target.value; savePrefs(); $("#gender").value = prefs.gender; render(); renderHunt(); });
    drawHuntForm();

    // Saved filters live on the hub (GET and PUT /api/saved-filters), the same list Sin Builder and Market show. The panel's rows { stat, op, min } map to the shared { stat, op, value }.
    let savedList = [];
    const toShared = () => ({ join: hf.match === "any" ? "any" : "all", rules: hf.stats.filter((r) => r.stat).map((r) => ({ stat: r.stat, op: r.op || ">=", value: Number(r.min) || 0 })) });
    async function loadSaved() {
      try { const j = await getHub("/api/saved-filters"); savedList = Array.isArray(j?.saved) ? j.saved : []; } catch { savedList = []; }
      put($("#hSaved"), [h`<option value="">Saved filters…</option>`, savedList.map((s, i) => h`<option value=${String(i)}>${s.name}</option>`)]);
    }
    $("#hSaved").addEventListener("change", (e) => {
      const s = savedList[Number(e.target.value)]; e.target.value = ""; if (!s?.filter?.rules?.length) return;
      hf.match = s.filter.join === "any" ? "any" : "all"; hf.stats = s.filter.rules.map((r) => ({ stat: r.stat, op: r.op || ">=", min: Number(r.value) || 0 }));
      saveHunt(); drawHuntForm(); renderHunt(); hs(`Loaded “${s.name}”.`, "ok");
    });
    $("#hSaveAs").addEventListener("click", async () => {
      const name = (prompt("Name for this filter:") || "").trim().slice(0, 60); if (!name) return;
      const filter = toShared(); if (!filter.rules.length) return hs("Add at least one stat first.", "warn");
      const next = [...savedList.filter((s) => s.name !== name), { name, filter }];
      const r = await MSC.hubCall("/api/saved-filters", "PUT", { saved: next });
      if (!r.ok) return hs("The hub did not keep the filter (is it running?).", "bad");
      savedList = Array.isArray(r.json?.saved) ? r.json.saved : next; await loadSaved(); hs(`Saved “${name}” on the hub.`, "ok");
    });
    loadSaved();

    // Hunt on the hub's saved scans: the hub keeps every listing's notable stats (listing_stats), so the rules run there, on the newest scan of every item,
    // whether or not this page scanned anything just now. Without the hub the old local filter below still works on what this page scanned.
    let huntSeq = 0;
    async function renderHuntHub() {
      const my = ++huntSeq, rules = hf.stats.filter((r) => r.stat), lists = huntParams();
      const cats = [...new Set(lists.map((p) => p.cat).filter(Boolean))], subs = cats.length === 1 && cats[0] === "Equip" ? [...new Set(lists.map((p) => p.sub).filter(Boolean))] : [];
      const q = new URLSearchParams({ stats: rules.map((r) => `${r.stat}${r.op || ">="}${Number(r.min) || 0}`).join(","), match: hf.match === "any" ? "any" : "all", cat: cats.join(","), job: jobsOf().join(","), sort: $("#hSort").value || "price", limit: "300", within: String(Math.round(Number($("#hWin").value) / 60)) });
      if (subs.length) q.set("sub", subs.join(",")); if (hf.lvMin) q.set("lvMin", String(hf.lvMin)); if (hf.lvMax) q.set("lvMax", String(hf.lvMax)); if (hf.name.trim()) q.set("name", hf.name.trim());
      if (hf.slots === "clean") q.set("clean", "1"); else if (hf.slots) q.set("slots", String(hf.slots));
      let r, older = false; try { r = await getHub("/api/hunt-stats?" + q); if (!r.rows.length && q.get("within") !== "0") { q.set("within", "0"); const o = await getHub("/api/hunt-stats?" + q); if (o.rows.length) { r = o; older = true; } } } catch (e) { hs(`The hub could not answer: ${e.message}`, "bad"); return; }   // nothing inside the window: the newest older matches, marked
      if (my !== huntSeq) return;   // a newer question is already on its way
      const want = prefs.gender || "any", rows = r.rows.filter((x) => { const g = genderOfId(x.game_id); return !g || want === "any" || g === want; });
      const label = (k) => STATS.find(([s]) => s === k)?.[1] || k;
      const line = (x) => h`${Object.entries(x.stats).map(([k, v]) => h`<span class="${rules.some((y) => y.stat === k) ? "on" : ""}" title="${v.lo != null ? `the game's range: ${v.lo} to ${v.hi}` : "no game range known"}">${label(k)} ${v.value}${v.lo != null && (v.value > v.hi || v.value < v.lo) ? " ⚠" : ""}</span> `)}`;
      put($("#hResults"), rows.length ? hitTable(rows.slice(0, 100).map((x) => hitHtml({ name: x.name, lvl: x.level ?? "?", href: `https://cozy.markets/items/${x.item_id}`, r: x, line: line(x), flag: { item_id: x.item_id, sig: `${x.price}|${x.listed_at}|${x.channel}|${x.room}` } }))) : "");
      hs(`${older ? "Nothing matching was listed in the chosen window: showing older saved listings. " : ""}${rows.length} match(es) from the hub's saved scans (${r.items_with_matches} items; the newest scan of each)${rows.length < r.matches ? ` · ${r.matches - rows.length} more filtered or cut` : ""}${rows.length ? "" : " · nothing saved matches: scan these items to add more"}`, rows.length ? "ok" : "warn");
    }
    // Sold / Hide: the hub keeps the flag (listing_flags), so the listing stays out of this tab and of every other app, also when a later scan brings it back.
    let lastFlag = null;
    $("#hResults").addEventListener("click", async (e) => {
      const b = e.target.closest("[data-flag]"); if (!b) return;
      const flag = { item_id: Number(b.dataset.item), sig: b.dataset.sig, price: Number(b.dataset.price), reason: b.dataset.flag };
      b.disabled = true; const r = await MSC.hubCall("/api/listing-flags", "POST", flag);
      if (!(r?.ok)) { b.disabled = false; hs(`Could not save that: ${r?.json?.error || r?.status || "the hub did not answer"}`, "bad"); return; }
      b.closest("tr")?.remove(); lastFlag = flag;
      put($("#hFlagBar"), h`Marked ${flag.reason === "sold" ? "sold" : "hidden"}: it is left out in every app. <button type="button" class="mini" id="hUndo">Undo</button>`);
      $("#hUndo").addEventListener("click", async () => { if (!lastFlag) return; await MSC.hubCall("/api/listing-flags", "POST", { ...lastFlag, restore: true }); lastFlag = null; put($("#hFlagBar"), ""); renderHunt(); });
    });
    function renderHunt() {
      if (ctx.hubOn) { renderHuntHub(); return; }
      if (!hunt) { put($("#hResults"), ""); return; }
      const rules = hf.stats.filter((r) => r.stat), winMs = Number($("#hWin").value) * 1000, sort = $("#hSort").value;
      const lo = Number(hf.lvMin) || 0, hi = Number(hf.lvMax) || 0;
      const cutoff = Date.now() - winMs;
      const hits = [];
      let noStat = 0;
      for (const it of hunt.items) {
        if (Number.isFinite(it.lvl) && ((hi && it.lvl > hi) || (lo && it.lvl < lo))) continue;
        { const g = genderOfId(it.game_id ?? ctx.catalog.find((c) => c.id === it.id)?.game_id); if (g && (prefs.gender || "any") !== "any" && g !== prefs.gender) continue; }
        const maxSlots = Math.max(0, ...it.rows.map((x) => (Number.isFinite(x.slots) ? x.slots : 0)));   // the most slots any listing of this item has = its clean state
        for (const r of it.rows) {
          if (r.listed_at && Date.parse(r.listed_at) < cutoff) continue;
          if (hf.slots === "clean" ? r.slots !== maxSlots : hf.slots ? !(r.slots >= Number(hf.slots)) : false) continue;
          const vals = rules.map((x) => (r.stats ? r.stats[x.stat] : undefined));
          const ok = rules.map((x, i) => MSC.logic.statOk(vals[i], x.op, x.min));
          if (!vals.some(Number.isFinite)) { noStat++; continue; }
          if (!rules.length || (hf.match === "any" ? ok.some(Boolean) : ok.every(Boolean))) hits.push({ it, r, vals, total: vals.reduce((a, v) => a + (Number.isFinite(v) ? v : 0), 0) });
        }
      }
      if (sort === "price") hits.sort((a, b) => a.r.price - b.r.price);
      if (sort === "stat") hits.sort((a, b) => b.total - a.total || a.r.price - b.r.price);
      if (sort === "newest") hits.sort((a, b) => Date.parse(b.r.listed_at || 0) - Date.parse(a.r.listed_at || 0) || a.r.price - b.r.price);
      const label = (x) => STATS.find(([k]) => k === x.stat)?.[1] || x.stat;
      put($("#hResults"), hits.length ? hitTable(hits.slice(0, 100).map(({ it, r, vals }) => hitHtml({ name: it.name, lvl: it.lvl ?? "?", href: `https://cozy.markets/items/${it.id}`, r, line: h`${rules.map((x, i) => Number.isFinite(vals[i]) ? h`<span class="chip ${MSC.logic.statOk(vals[i], x.op, x.min) ? "good" : ""}">${label(x)} +${vals[i]}</span>` : "").filter(Boolean).flatMap((x, i) => (i ? [" ", x] : [x]))} ${r.slots ?? "?"} slots${r.qty > 1 ? " · ×" + r.qty : ""}` }))) : h`<div class="empty">No listing with ${rules.map((x) => `${(label(x))} ${x.op || ">="} +${x.min}`).join(hf.match === "any" ? " or " : " and ")} in the last ${winMs / 60000} min. Lower the numbers or widen the time.</div>`);
      const scannedWin = hunt.windowSec / 60;
      hs(`${hits.length} match(es) · ${hunt.items.length} items scanned (last ${scannedWin} min, ${ago(hunt.scannedAt)})${noStat ? ` · ${noStat} listings show none of these stats` : ""}${winMs / 60000 > scannedWin ? " · widen the scan window to see older listings: scan again" : ""}`, hits.length ? "ok" : "warn");
    }
    $("#hStop").addEventListener("click", () => { MSC.ctl.stopped = true; MSC.ctl.paused = false; $("#hStop").disabled = true; hs("Stopping: finishing the requests already sent…", "warn"); });
    $("#hAgain").addEventListener("click", () => {
      if (!hunt && !ctx.hubOn) return hs("Nothing scanned yet: press Scan these items first.", "warn");
      renderHunt();
    });
    for (const id of ["#hWin", "#hSort"]) $(id).addEventListener("change", renderHunt);

    $("#hGo").addEventListener("click", () => { ctx.lastRetry = () => $("#hGo").click(); });
    $("#hGo").addEventListener("click", async () => {
      const lists = huntParams();
      const windowSec = Number($("#hWin").value);
      const base = lists[0];
      const lo = Number(hf.lvMin) || 0, hi = Number(hf.lvMax) || 0;
      setBusy(true); MSC.ctl.stopped = false; $("#hGo").disabled = true; $("#hStop").disabled = false; $("#hGo").classList.add("fb-busy"); $("#hGo").setAttribute("aria-busy", "true");
      const hJob = {}, P = MSC.ui.pure;
      const release = MSC.holdReload();
      $("#hProg").classList.remove("hidden"); $("#hProg").removeAttribute("value");   // no total yet: moving bar
      hs(P.backendLabel({ action: "Asking cozy.markets which items match", target: "(item lists)" }));
      try {
        // 1) the lists, exactly as the site's own filters build them
        const found = new Map();
        let li = 0, cut = false, failed = 0;
        for (const p of lists) { li++; const part = await listItems(p, (t) => hs(`List ${li}/${lists.length}: ${t}`)); cut = cut || !!part.partial; for (const row of part) found.set(row.id, row); }
        let items = [...found.values()].filter((x) => !(Number.isFinite(x.lvl) && ((hi && x.lvl > hi) || (lo && x.lvl < lo))));   // gender is applied below, once every item's game id is known
        // Gender: the game id of the item says who can wear it. Look it up for every item when it is not known yet (one small request each,
        // remembered), so a female top never slips through when you chose male.
        const want = prefs.gender || "any";
        if (want !== "any") {
          const gids = await getKey("msc.gid.v1", {});
          let n = 0;
          for (const x of items) {
            const c = ctx.catalog.find((q) => q.id === x.id);
            let gid = c?.game_id ?? gids[x.id];
            if (gid == null && !MSC.ctl.stopped) { hs(`Checking who can wear it ${++n}: ${x.name}`); try { gid = (await itemDetail(x.id)).game_id; } catch { /* unknown stays unknown */ } }
            if (gid != null) { gids[x.id] = gid; if (c) c.game_id = gid; }
            x.game_id = gid ?? null;
          }
          await setKey("msc.gid.v1", gids);
          items = items.filter((x) => { const g = genderOfId(x.game_id); return !g || g === want; });
        }
        if (!items.length) { hs("No items match this type, class, level and name on the site.", "warn"); return; }
        const prog = $("#hProg"); prog.max = items.length; prog.value = 0; const hT0 = Date.now();
        hunt = { items: [], windowSec, scannedAt: new Date().toISOString(), params: base };

        // 2) every item's listings for the window, 4 at a time (the gate keeps requests 100 ms apart)
        let done = 0;
        await pool(items, 4, async (row) => {
          if (MSC.ctl.stopped) return;   // Stop: the rest is skipped, what was read is kept and shown
          let rows;
          try { rows = await captureListings(row.id, () => {}, windowSec); }
          catch (e) { if (!MSC.ctl.stopped) { failed++; MSC.log("warn", `hunt: ${row.name} not read (${e.message})`); } prog.value = ++done; return; }
          hunt.items.push({ id: row.id, name: row.name, game_id: row.game_id ?? null, lvl: row.lvl, sub: row.sub, cat: row.cat, usual: row.fm, rows, list: row, partial: !!rows.partial });
          prog.value = ++done;
          { const inf = P.progressInfo({ done, total: items.length, startedAt: hT0 }); hs(`${P.backendLabel({ action: "Reading the listings of", count: items.length, noun: "items from cozy.markets" })}: ${row.name}\n${P.progressText(inf)}`); MSC.ui.progress(hJob, { done, total: items.length, label: `Hunt: reading listings, ${row.name}` }); }
        });

        // 3) save everything to the hub: scans (all listings), price points (the list's usual prices), item data, icons
        const stamp = new Date().toISOString();
        const label = windowSec >= 86400 ? `${windowSec / 3600} hours` : windowSec >= 3600 ? `${windowSec / 3600} hour${windowSec === 3600 ? "" : "s"}` : `${windowSec / 60} min`;
        let saved = "saved to the hub";
        hs(P.backendLabel({ action: "Saving", count: hunt.items.length, noun: "items with their listings to the hub" }));
        try {
          // a listing set cut by Stop is shown here but never sent as the item's whole set
          await MSC.sendIngest({
            format: "msclassic-market-v3", source: "cozy.markets", window: label, window_seconds: windowSec, captured_at: stamp, filter: { lists, max_level: hi || null },
            items: hunt.items.filter((h) => !h.partial).map((h) => ({ item_id: h.id, item_name: h.name, category: null, site_category: h.cat, site_sub: h.sub, level: h.lvl, listings: h.rows })),
          });
          // usual prices of every list row read, filed under its own category, sub category and class
          const groups = MSC.logic.listGroups(items);
          const complete = lists.length === 1 && groups.length === 1 && !cut && !hf.name.trim() && !lo && !hi && want === "any";
          for (const g of groups) await sendToHub("/api/price-points", {
            source: "cozy.markets", captured_at: stamp, context: { category: g.category, sub: g.sub, job: g.job, crate: base.crate ?? null, url: location.href, complete },
            points: g.rows.map((r) => ({ id: r.id, name: r.name, usual: r.fm ?? null, listed: r.count ?? null, sold: r.sold ?? null, trend: r.trend7 != null ? Math.round(r.trend7 * 1000) / 10 : null, last_seen: r.last_at ? ago(new Date(r.last_at * 1000).toISOString()) : null, icon: `https://cozy.markets/api/icons/${r.id}.png` })),
          });
          // item data (base stats, level, ranges, game id) once per item per week
          const seen = await getKey("msc.detail.v1", {});
          const need = hunt.items.filter((h) => !seen[h.id] || Date.now() - seen[h.id] > 7 * 86400000);
          let n = 0;
          await pool(need, 4, async (h) => {
            if (MSC.ctl.stopped) return;
            hs(`${P.backendLabel({ action: "Reading item data for", count: need.length, noun: "items" })} (${++n} of ${need.length}): ${h.name}`);
            try { const d = await itemDetail(h.id); await sendToHub("/api/item-detail", d); seen[h.id] = Date.now(); } catch { /* next scan retries */ }
          });
          await setKey("msc.detail.v1", seen);
          // icons the hub does not have yet
          const missing = new Set((await MSC.need("cozy.markets")).list("icons").map((e) => e[0]));
          for (const h of hunt.items.filter((x) => missing.has(x.id))) {
            if (MSC.ctl.stopped) break;
            try { await MSC.uploadIcon(h.id); } catch { /* icon is optional */ }
          }
        } catch (hubErr) { saved = `hub not reachable, not saved (${hubErr.message})`; }
        // the catalogue list in this panel learns the scanned items too
        for (const h of hunt.items.filter((x) => !x.partial)) {
          const it = ctx.catalog.find((c) => c.id === h.id);
          if (it) { it.last_scanned = stamp; it.listings = h.rows.length; it.lowest = h.rows.length ? Math.min(...h.rows.map((r) => r.price)) : null; it.usual = h.usual ?? it.usual; }
        }
        await save(); render();
        renderHunt();
        $("#hStatus").textContent += ` · ${saved}${failed ? ` · ${failed} item(s) could not be read` : ""}`;
        MSC.ui.finish(hJob, `Hunt done: ${hunt.items.length} items read, ${saved}`, saved.startsWith("hub not") ? "warn" : "ok"); MSC.ui.flash($("#hResults"));
      } catch (err) {
        hs(`Stopped: ${err.message}`, "bad"); MSC.ui.finish(hJob, `Hunt stopped: ${err.message}`, "bad");
      } finally {
        release();
        $("#hProg").classList.add("hidden");
        $("#hGo").disabled = false; $("#hStop").disabled = true; $("#hGo").classList.remove("fb-busy"); $("#hGo").removeAttribute("aria-busy");
        setBusy(false);
      }
    });

    // meowdb item card: read the page you have open and send it to the hub (no fetching from meowdb).
    onClick("#card", "Saving the item card", async () => {
      if (!/meowdb.com$/.test(location.hostname)) return status("Open a meowdb item page first (meowdb.com/msclassic/item-db/…).", "warn");
      setBusy(true);
      try {
        const res = await sendToHub("/api/meowdb/card", { html: "<!doctype html>\n" + document.documentElement.outerHTML, url: location.href });
        status(`Saved item card ${res.item_id} (${res.name}). Still missing: ${res.missing.length ? res.missing.join(", ") : "nothing"}.`, res.missing.length ? "warn" : "ok");
      } catch (err) {
        status(`Could not save the card (${err.message}). Start the hub first.`, "bad");
      } finally { setBusy(false); }
    });
    onClick("#places", "Saving categories", async () => {
      setBusy(true); MSC.ctl.stopped = false;
      try { for (const cat of ["Equip", "Use", "Setup", "Etc", "Cash"]) { status(`Categories: ${cat}`); await listItems({ cat }, (t) => status(`${cat}: ${t}`)); } status("Item categories saved to the hub.", "ok"); }
      catch (err) { status(`Stopped: ${err.message}`, "bad"); } finally { setBusy(false); }
    });
    onClick("#alerts", "Asking the hub", async () => {
      try {
        const a = await getHub("/api/alerts");
        $("#alerts").textContent = "Check alerts";
        $("#alerts").dataset.last = "1";
        $("#alerts-box").textContent = a.alerts.length
          ? a.alerts.slice(0, 12).map((x) => `${x.item}: ${x.price.toLocaleString("en-US")} (${x.share_of_usual != null ? Math.round(x.share_of_usual * 100) + "% of usual" : "usual unknown"}, ${x.stat} ${x.stat_value}, scanned ${x.scan_age_min} min ago)`).join("\n")
          : "No matches in the last hour.";
        status(`${a.alerts.length} alert(s), ${a.gaps.length} rule gap(s).`, a.alerts.length ? "ok" : "");
      } catch (err) { status(`Alerts need the hub (${err.message}).`, "bad"); }
    });
    onClick("#gaps", "Asking the hub", async () => {
      try {
        const g = await getHub("/api/data-gaps");
        $("#alerts-box").textContent = g.gaps.length
          ? g.gaps.slice(0, 15).map((x) => `${x.name} (${x.item_id}): ${x.missing.join("; ")}`).join("\n")
          : "No gaps for your list.";
        status(`${g.total ?? g.gaps.length} item(s) with missing data. Meowdb cards on file: ${g.cards}.`, g.gaps.length ? "warn" : "ok");
      } catch (err) { status(`Data gaps need the hub (${err.message}).`, "bad"); }
    });

    return {  };
  };
})();
