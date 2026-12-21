// MSClassic extension: the panel in a Shadow DOM (catalogue, scans, settings).
(() => {
  const MSC = globalThis.MSC;
  if (!MSC) return;   // core.js stopped early (a local app page): nothing to do here
  const {
    CATALOG_KEY, CATEGORIES, PREFS_KEY, SEED, ago, banner, genderOfId, getHub, getKey, h, itemsOnThisPage,
    log, mscMovable, newItem, put, sendToHub, setKey,
  } = MSC;
  async function initPanel() {
    const cachedCatalog = await getKey(CATALOG_KEY, null);
    let catalog = cachedCatalog || SEED.map(newItem);
    await MSC.uiScale.load(null);   // the one shared scale (stored once); the old per-panel value is only the seed below
    const perfT0 = performance.now();
    const prefs = await getKey(PREFS_KEY, { theme: "auto", scale: 1, sort: "name", filter: "All", favsOnly: false });
    if (prefs.scale && prefs.scale !== 1 && MSC.uiScale.percent() === 100) MSC.uiScale.set(prefs.scale * 100);   // first run after the update: take the old setting over once
    delete prefs.scale;
    const selected = new Set();
    // The hub is the shared database: pull items it already knows, so the list is the same everywhere.
    let hubOn = false;
    const FIELDS = "name,category,favorite,last_scanned,lowest,listings,game_id", byId = new Map(catalog.map((c) => [c.id, c]));
    let restCursor = "";
    // One page of the hub's items (2000 rows, by its cursor), merged by id (a Map, not a search per row). Returns the cursor of the next page, or "".
    const loadItemsPage = async (cursor) => {
      const r = await getHub("/api/items?limit=2000&fields=" + FIELDS + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""));
      for (const h of r.items) {
        const have = byId.get(h.id);
        if (have) have.game_id = have.game_id ?? h.game_id ?? null;
        else { const n = newItem({ id: h.id, name: h.name, category: h.category, favorite: !!h.favorite, last_scanned: h.last_scanned, lowest: h.lowest, listings: h.listings, game_id: h.game_id }); catalog.push(n); byId.set(h.id, n); }
      }
      return r.next_cursor || "";
    };
    const hubFirst = async () => { try {
      restCursor = await loadItemsPage("");   // only the first page is waited for: the panel draws with it, the rest follows in the background
      hubOn = true;
      try { const g = (await getHub("/api/prefs?keys=gender")).prefs?.gender?.value; if (g === "male" || g === "female" || g === "any") prefs.gender = g; } catch { /* hub older than this setting */ }
      if (!restCursor) await setKey(CATALOG_KEY, catalog);
    } catch { /* hub off: the local list is used */ } };
    // rows saved last time are drawn at once; the hub is asked in the background (only an empty list waits for it)
    const hubFirstP = cachedCatalog ? hubFirst() : null; if (!cachedCatalog) await hubFirst();
    const host = document.createElement("div");
    host.id = "msc-panel-host";
    const root = host.attachShadow({ mode: "open" });
    try { const sheet = new CSSStyleSheet(); sheet.replaceSync((globalThis.MSC_UI?.css || "") + "\n" + (globalThis.MSC_UI_SPRITES?.css || "")); root.adoptedStyleSheets = [sheet]; } catch { /* old Chrome: the inline style below still themes the panel */ }
    put(root, MSC.panelView.markup(prefs));
    document.documentElement.appendChild(host);
    try { mscMovable(root.querySelector(".panel"), root.querySelector("header"), "panel", root.querySelector("#expand")); } catch { /* fixed place */ }
    MSC.uiScale.register(root.querySelector(".panel")); MSC.ui.setToastRoot(root.querySelector("#toasts"));
    MSC.ui.scaleSlider(root.querySelector("#szMount"), { anchorEl: root.querySelector(".panel") });   // fixed-size slider: commits on release, keeps the panel's top-left corner
    try { MSC.dockApi?.attach(root.querySelector(".panel")); } catch (e) { log("error", `console drawer: ${e.message}`); }
    // The game files are the truth about what an item is. When the game changed on this PC, or the sites showed items the files lack (the hub refuses those),
    // the console says so and offers the extract again (the same offer the web apps make); asked once per situation, again after 6 hours.
    const gameNotice = async () => {
      try {
        const r = await MSC.hubCall("/api/game/status"), st = r?.json || r?.data || r;
        if (!st?.update || st.extract?.running) return;
        const names = (st.refused?.items || []).map((i) => i.name), upd = !!st.update.available;
        if (!upd && !names.length) return;
        const sig = `${upd ? "u" : ""}${names.length}:${names.slice(0, 5).join("|")}`, seen = await getKey("msc.gameNotice.v1", null);
        if (seen && seen.sig === sig && Date.now() - seen.at < 6 * 3600e3) return;
        await setKey("msc.gameNotice.v1", { sig, at: Date.now() });
        const what = [upd ? `the game changed since the last extract (${st.update.reason})` : "", names.length ? `${names.length} item(s) the sites list are not in the game files (${names.slice(0, 4).join(", ")}${names.length > 4 ? ", …" : ""})` : ""].filter(Boolean).join("; ");
        banner(`The game files may be out of date: ${what}. Extract the latest data from the installed game? (It reads the game files only and takes a few minutes.)`, { kind: "warn", actions: [
          { label: "Extract now", run: async () => { const x = await MSC.hubCall("/api/game/extract", "POST", {}); const ok = x?.ok !== false && (x?.json?.ok ?? true); log(ok ? "info" : "error", ok ? "game extract started: the hub imports it and reports what is new, edited and removed" : `game extract could not start: ${x?.json?.error || x?.status || "the hub said no"}`); MSC.hideBanner(); } },
          { label: "Not now", run: () => MSC.hideBanner() }] });
        MSC.dockApi?.setOpen?.(true);
      } catch { /* hub off or older than this */ }
    };
    setTimeout(gameNotice, 9000); setInterval(gameNotice, 10 * 60000);
    // the mouse wheel over a number box or a dropdown changes its value (the page does not scroll while you do)
    root.addEventListener("wheel", (e) => {
      const t = e.target; if (!t || !t.matches) return;
      if (t.matches("input[type=number]")) { e.preventDefault(); const st = Number(t.step) || 1, v = Number(t.value) || 0, lo = t.min === "" ? -Infinity : Number(t.min), hi = t.max === "" ? Infinity : Number(t.max); t.value = String(Math.min(hi, Math.max(lo, v + (e.deltaY < 0 ? st : -st)))); t.dispatchEvent(new Event("input", { bubbles: true })); t.dispatchEvent(new Event("change", { bubbles: true })); }
      else if (t.matches("select")) { e.preventDefault(); const i = t.selectedIndex + (e.deltaY > 0 ? 1 : -1); if (i >= 0 && i < t.options.length) { t.selectedIndex = i; t.dispatchEvent(new Event("change", { bubbles: true })); } }
    }, { passive: false });
    const $ = (sel) => root.querySelector(sel);
    let lastRetry = null;   // the step that was started last: an error shows a Retry button that repeats exactly that step
    const status = (text, kind = "") => { const s = $("#status"); s.textContent = text; s.className = "status " + kind; { const rb = $("#retryBox"); if (rb) rb.hidden = !(kind === "bad" && lastRetry); } try { if (kind === "bad" || kind === "warn" || kind === "ok") { log(kind === "bad" ? "error" : kind, text); if (!MSC.jobBanner) banner(String(text), { kind: kind === "bad" ? "bad" : kind }); } /* a running job keeps the dock for its own progress */ } catch { /* the dock is optional */ } };   // the result also shows in the dock, the one card
    // a button that does work: busy state (disabled, spinner, "Label…") while it runs, and an error status offers Retry for the same step
    const onClick = (sel, label, fn) => { const el = $(sel); if (!el) return; el.addEventListener("click", (e) => { const run = () => MSC.ui.busy(el, () => fn(e), { label }); lastRetry = run; return run(); }); };
    $("#retryBtn")?.addEventListener("click", () => { const r = lastRetry; $("#retryBox").hidden = true; if (r) r(); });
    const LAY = MSC.siteLayout;   // one table (SITE_LAYOUT in core.js) decides the tabs, the tools, the caption and the console lines of this site
    const siteName = LAY.label + " reader";
    $("#caption").textContent = `${LAY.use}  Gathers: ${LAY.gathers}.`;
    $("#ver").textContent = `v${chrome.runtime.getManifest().version} · ${siteName} · hub ${hubOn ? "on" : "off"}`;
    // one line per site: what the hub has and what it still needs (GET /api/need, kept until its fresh_until)
    if (hubOn) { const needSite = location.hostname.replace(/^www\./, "").replace(/^g2g\.com$/, "g2g").replace(/^classicrank\.com$/, "classicrank").replace(/^nexon\.com$/, "nexon"); MSC.need(needSite).then((n) => { const el = $("#needLine"); if (el) el.textContent = n.line(); }); }
    // version check: is the hub's extension newer than the one running here? (Refresh checks again.)
    const checkVersion = async () => { const out = $("#verCheck"); if (!out) return; out.textContent = "checking…"; try { const h = await getHub("/api/extension/build"); const mine = chrome.runtime.getManifest().version; out.textContent = h.version === mine ? `up to date (v${mine})` : `new version v${h.version} is on the hub: reload the extension at chrome://extensions`; out.className = "meta " + (h.version === mine ? "ok" : "warn"); } catch { out.textContent = "could not reach the hub to check"; } };
    $("#verRefresh")?.addEventListener("click", checkVersion); checkVersion();
    // icons: how many are still missing in the hub; the button fetches them all (the same as clicking the toolbar button)
    const iconsLeftNow = async () => { try { const r = await chrome.runtime.sendMessage({ type: "msc-icons-left" }); const el = $("#iconsLeft"); if (el) el.textContent = r?.n == null ? "hub not running" : r.n ? `${r.n} icons missing${r.running ? ", fetching…" : ""}` : "all icons saved"; return r; } catch { return null; } };
    $("#getIcons")?.addEventListener("click", async () => { try { await chrome.runtime.sendMessage({ type: "msc-get-icons" }); } catch { /* reloading */ } const t = setInterval(async () => { const r = await iconsLeftNow(); if (!r?.running) clearInterval(t); }, 3000); iconsLeftNow(); });
    iconsLeftNow();
    // Sections: only the ones that make sense on this site, so each site shows its own clear set.
    const TABS = LAY.tabs;   // Tools live in the footer, only the ones this site has
    for (const id of ["alerts", "gaps", "card", "places"]) { const b = $("#" + id); if (b) b.hidden = !LAY.tools.includes(id); }
    if (!LAY.tools.length) $("#foot").hidden = true;
    // what each tab is for: a tooltip on the tab and one muted line under the tabs
    const TAB_INFO = {
      quick: "Tick items of your list by type, name and price, then scan their listings. Reads cozy.markets, saves to the hub.",
      lists: "Saved filters of your item list: show their items or scan them all in one go.",
      items: "Your item list: add items, filter and tick them, then scan the ticked ones.",
      hunt: "Find listings with the stats you want: 1 choose items, 2 set stats, 3 press Start hunt. Results appear below.",
      prices: "meso.watch: the price table of this page is read and saved to the hub.",
      meow: "meowdb: save the open item card and walk the crates that still miss a history.",
      site: "What this site's reader has read, when, and a button to read it now.",
    };
    let currentPane = "";
    const drawFor = { items: () => drawItems(), quick: () => drawQuick(), lists: () => renderPresets() };
    let stale = new Set(Object.keys(drawFor));
    const timed = (label, fn) => { const t = performance.now(); fn(); const ms = Math.round(performance.now() - t); if (ms >= 30) log("warn", `perf: ${label} took ${ms} ms`); return ms; };
    const paintPane = (id) => { if (stale.has(id)) { stale.delete(id); timed("drawing the " + id + " tab", drawFor[id]); } };
    // anything over 120 ms that blocks the page is written to the console (what ran long, right after a click)
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.duration >= 120) log("warn", `perf: the page was blocked for ${Math.round(e.duration)} ms`); }).observe({ entryTypes: ["longtask"] }); } catch { /* not supported */ }
    const nextFrame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    const showTab = async (id) => {
      if (id === "stats" || id === "scan") id = "hunt";   // the old Stats and Results tabs are part of Hunt now
      if (!TABS.length) return;
      if (!TABS.some(([k]) => k === id)) id = TABS[0][0];
      const t0 = performance.now(); currentPane = id;
      prefs.tab = id; savePrefs(true);
      root.querySelectorAll(".pane").forEach((p) => p.classList.toggle("on", p.dataset.pane === id));
      root.querySelectorAll("#tabs button").forEach((b) => { b.setAttribute("aria-selected", String(b.dataset.tab === id)); });
      const sub = $("#tabSub"); if (sub) sub.textContent = TAB_INFO[id] || "";
      if (stale.has(id)) {
        // the tab shows at once with a plain "drawing" line; the rows follow in the next frame (the browser paints first)
        const box = id === "items" ? $("#list") : id === "quick" ? $("#qList") : $("#presets");
        if (box) put(box, h`<div class="empty" role="status"><progress></progress> Drawing the list from ${catalog.length.toLocaleString("en-US")} saved items…</div>`);
        await nextFrame();
        if (currentPane === id) paintPane(id);
      }
      await nextFrame();
      log("info", `perf: ${id} tab ready ${Math.round(performance.now() - t0)} ms after the click (${catalog.length} saved items, list shows ${Math.min(listShown, catalog.length)})`);
    };
    if (!TABS.length) { $("#tabs").hidden = true; $("#toolsBox").open = true; }
    if (TABS.length < 2) $("#tabs").hidden = true;   // one tab: its card has its own heading
    put($("#tabs"), TABS.map(([k, label]) => h`<button type="button" role="tab" data-tab="${k}" title="${TAB_INFO[k] || ""}">${label}</button>`));
    $("#tabs").addEventListener("click", (e) => { const b = e.target.closest("[data-tab]"); if (b) showTab(b.dataset.tab); });
    if (LAY.id === "meso") {
      const seen = new Set();
      const box = $("#mesoBox");
      $("#autoSave").checked = prefs.autoSave !== false;
      $("#autoSave").addEventListener("change", (e) => { prefs.autoSave = e.target.checked; savePrefs(); });
      document.addEventListener("msc-meso-saved", (e) => { for (const n of e.detail.names) seen.add(n); box.textContent = `${seen.size} items saved · last at ${new Date().toLocaleTimeString()}`; status("meso.watch prices saved to the hub.", "ok"); });
      status("meso.watch: open the price table; its data is read and saved automatically.");
      const countRows = () => { try { $("#mesoRows").textContent = `${MSC.readMesoRows().length} rows on this page`; } catch { /* not ready */ } };
      countRows(); setInterval(() => { if (!document.hidden) countRows(); }, 2000);
      onClick("#mesoNow", "Saving prices", async () => {
        const rows = MSC.readMesoRows(); if (!rows.length) return status("No price rows on this page yet: open a price table.", "warn");
        const p = MSC.listParams();
        try {
          const res = await sendToHub("/api/price-points", { source: "meso.watch", captured_at: new Date().toISOString(), context: { category: p.cat ?? null, sub: p.sub ?? null, job: p.job ?? null, crate: p.crate ?? null, url: location.href, complete: false }, points: rows });
          document.dispatchEvent(new CustomEvent("msc-meso-saved", { detail: { names: rows.map((r) => r.name) } }));
          status(`${res.saved} meso.watch prices saved${res.unmatched ? ` (${res.unmatched} not matched to a known item)` : ""}.`, "ok");
        } catch (err) { status(`Could not save (${err.message}). Start the hub first.`, "bad"); }
      });
    }
    // the whole-catalog save is debounced (600 ms) and sent only when something really changed; feedback shows while it runs
    const catSig = () => catalog.map((x) => [x.id, x.name, x.category, x.favorite ? 1 : 0, x.last_scanned, x.lowest, x.listings, x.usual ?? "", x.crate ?? ""].join("|")).join("\n");
    let savedSig = catSig(), saveT = 0;
    const flushSave = async () => {
      clearTimeout(saveT); saveT = 0;
      const sig = catSig(); if (sig === savedSig) return;
      const n = catalog.length, job = {}; savedSig = sig;
      MSC.ui.progress(job, { done: 0, total: 0, label: MSC.ui.pure.backendLabel({ action: "Saving", count: n, noun: "items on this PC and to the hub" }) });
      let hubOk = true;
      try {
        await setKey(CATALOG_KEY, catalog);
        try { await sendToHub("/api/catalog", { items: catalog.map((x) => ({ id: x.id, name: x.name, category: x.category, favorite: x.favorite, last_scanned: x.last_scanned, lowest: x.lowest, listings: x.listings, usual: x.usual ?? null, crate: x.crate ?? null, source: location.hostname })) }); } catch { hubOk = false; /* hub off: kept locally */ }
      } finally { MSC.ui.forget(job); }
      MSC.ui.toast(hubOk ? `Saved ${n.toLocaleString("en-US")} items` : `Saved ${n.toLocaleString("en-US")} items on this PC (hub not reachable)`, { kind: hubOk ? "ok" : "bad", ms: 1800 });
    };
    const save = () => { clearTimeout(saveT); saveT = setTimeout(() => { flushSave().catch(() => {}); }, 600); return Promise.resolve(); };
    addEventListener("pagehide", () => { if (saveT) flushSave(); });
    let prefT = 0;
    const savePrefs = (quiet) => { clearTimeout(prefT); prefT = setTimeout(async () => { await setKey(PREFS_KEY, prefs); if (!quiet) MSC.ui.flash($("#topbar")); }, 300); };
    // Theme cycles: match browser → dark → light.
    $("#theme").addEventListener("click", () => {
      prefs.theme = prefs.theme === "auto" ? "dark" : prefs.theme === "dark" ? "light" : "auto";
      { const pn = root.querySelector(".panel"); pn.classList.remove("auto", "dark", "light"); pn.classList.add(prefs.theme); MSC.dockApi?.refresh?.(); }
      savePrefs();
      status(`Theme: ${prefs.theme === "auto" ? "match browser" : prefs.theme}`);
    });
    // the icon and the full panel share the edge that is nearer the screen side, so the icon never jumps to the middle of the page
    const setMini = (on, remember = true) => {
      const pn = root.querySelector(".panel"), o = pn.getBoundingClientRect(), keepRight = o.left + o.width / 2 > innerWidth / 2;
      prefs.mini = !!on; pn.classList.toggle("mini", !!on); if (on) MSC.dockApi?.setOpen?.(false);
      // placed in the same frame: no wait, no jump
      const n = pn.getBoundingClientRect();
      if (pn.style.left && pn.style.left !== "auto") pn.style.left = (keepRight ? o.right - n.width : o.left) + "px";
      MSC.dockApi?.refresh?.(); pn.__mscClamp?.(); setTimeout(() => pn.__mscClamp?.(), 120);
      if (remember) savePrefs();
    };
    $("#min").addEventListener("click", () => setMini(true));
    $("#expand").addEventListener("click", () => setMini(false));
    // arriving from an app button (the page opened with #msc-job=<id>): show the full panel, not the collapsed button; the saved choice is left as it was
    if (prefs.mini && /msc-job=/.test(location.hash)) setMini(false, false);
    // the rail: the console flyout (it opens on the side with room, as tall as the panel) and the reading controls
    $("#tog").addEventListener("click", () => MSC.dockApi?.toggle());
    $("#rp").addEventListener("click", () => { MSC.ctl.paused = !MSC.ctl.paused; });
    $("#rs").addEventListener("click", () => { MSC.ctl.stopped = true; MSC.ctl.paused = false; log("warn", "stop requested: what was read so far is kept"); });
    const railSync = () => { const a = MSC.dockApi; if (!a) return; $("#rp").textContent = a.pausedNow() ? "▶" : "⏸"; $("#tog").setAttribute("aria-expanded", String(a.isOpen())); const n = a.errors(); const b = $("#rerr"); b.hidden = !n; b.textContent = n > 99 ? "99+" : String(n); };
    MSC.dockApi?.onChange(railSync); railSync();   // updated when pause, the console or the error count changes, no timer
    // Categories filter, sorting and the list.
    function fillCats() {
      const used = new Set(catalog.map((x) => x.category));
      const opts = ["All", FAVCAT, ...CATEGORIES.filter((c) => used.has(c) || c === "Other")];
      put($("#cat"), opts.map((c) => h`<option ?selected=${c === prefs.filter}>${c}</option>`));
    }
    $("#sort").value = prefs.sort;
    $("#favs").checked = prefs.favsOnly;
    $("#gender").value = prefs.gender || "any";
    function sorted(list) {
      const by = {
        name: (a, b) => a.name.localeCompare(b.name),
        stale: (a, b) => (Date.parse(a.last_scanned || 0) - Date.parse(b.last_scanned || 0)),
        recent: (a, b) => (Date.parse(b.last_scanned || 0) - Date.parse(a.last_scanned || 0)),
        price: (a, b) => (a.lowest ?? Infinity) - (b.lowest ?? Infinity),
        category: (a, b) => CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category) || a.name.localeCompare(b.name),
      };
      return [...list].sort(by[prefs.sort] || by.name);
    }
    // Name filter: every word must appear in the name; a comma separates alternatives ("luk, dex" = luk OR dex).
    function nameMatchQ(it, query) {
      const q = (query || "").toLowerCase().trim();
      if (!q) return true;
      const n = it.name.toLowerCase();
      return q.split(",").some((alt) => alt.trim().split(/\s+/).filter(Boolean).every((w) => n.includes(w)));
    }
    const nameMatch = (it) => nameMatchQ(it, prefs.nameFilter);
    // ---- Lists (presets): saved name filter + type. Built in for the thief scrolls; you can save your own, star them, scan one or all starred. ----
    const FAVCAT = "★ Favourite lists";
    const BUILTIN = [
      { id: "b-gloves-atk", name: "Gloves Attack scrolls", q: "gloves attack", cat: "Scrolls" },
      { id: "b-claw-atk", name: "Claw Attack scrolls", q: "claw attack", cat: "Scrolls" },
      { id: "b-ear-dex", name: "Earring DEX scrolls", q: "earring dex", cat: "Scrolls" },
      { id: "b-ear-luk", name: "Earring LUK scrolls", q: "earring luk", cat: "Scrolls" },
      { id: "b-cape-dex", name: "Cape DEX scrolls", q: "cape dex", cat: "Scrolls" },
      { id: "b-cape-luk", name: "Cape LUK scrolls", q: "cape luk", cat: "Scrolls" },
      { id: "b-pet-sj", name: "Pet equip SPEED + JUMP scrolls", q: "pet equip speed, pet equip jump", cat: "Scrolls" },
      { id: "b-shoes-sj", name: "Shoes SPEED + JUMP scrolls", q: "shoes speed, shoes jump", cat: "Scrolls" },
      { id: "b-other", name: "Other thief scrolls", q: "gloves accuracy, gloves crit, earring crit, earring evasion, shoes evasion, overall armor luk, overall armor dex", cat: "Scrolls" },
    ];
    const allPresets = () => [...BUILTIN.filter((p) => !(prefs.hiddenLists || []).includes(p.id)), ...(prefs.presets || [])];   // every list can be deleted, the built-in ones are hidden
    const isFavList = (p) => (prefs.presetFavs || []).includes(p.id);
    const itemsOf = (p) => catalog.filter((it) => (p.cat === "All" || it.category === p.cat) && nameMatchQ(it, p.q));
    const favItems = () => { const m = new Map(); for (const p of allPresets().filter(isFavList)) for (const it of itemsOf(p)) m.set(it.id, it); return [...m.values()]; };
    function renderPresets() {
      put($("#presets"), allPresets().map((p) => {
        const its = itemsOf(p), last = its.filter((i) => i.last_scanned).map((i) => Date.parse(i.last_scanned));
        return h`<div class="prow" role="listitem"><button class="star ${isFavList(p) ? "on" : ""}" data-pfav="${p.id}" title="Star: include in “Scan favourite lists”" aria-label="Star ${p.name}" aria-pressed="${isFavList(p)}">★</button>
          <div style="min-width:0"><div class="name" title="${p.q}">${p.name}</div><div class="meta">${its.length} items${last.length ? " · " + (last.length < its.length ? (its.length - last.length) + " never scanned · " : "") + "oldest scan " + (ago(new Date(Math.min(...last)).toISOString())) : " · not scanned"}</div></div>
          <button data-pshow="${p.id}" title="Show these items in the list below">Show</button><button data-pscan="${p.id}" class="primary" title="Scan these items now">Scan</button><button data-pdel="${p.id}" title="Delete this list" aria-label="Delete ${p.name}">×</button></div>`;
      }));
      const n = allPresets().filter(isFavList).length;
      $("#favScan").textContent = `★ Scan ${n} favourite list${n === 1 ? "" : "s"}`;
      $("#favScan").disabled = !n; $("#favShow").disabled = !n;
    }
    $("#presets").addEventListener("click", (e) => {
      const g = (k) => e.target.closest(`[data-${k}]`)?.dataset[k], find = (id) => allPresets().find((p) => p.id === id);
      if (g("pfav")) { const id = g("pfav"), f = new Set(prefs.presetFavs || []); f.has(id) ? f.delete(id) : f.add(id); prefs.presetFavs = [...f]; savePrefs(); render(); }
      else if (g("pshow")) { const p = find(g("pshow")); Object.assign(prefs, { nameFilter: p.q, filter: p.cat, favsOnly: false }); savePrefs(); $("#nf").value = p.q; $("#favs").checked = false; render(); status(`${itemsOf(p).length} items of “${p.name}” shown.`); }
      else if (g("pscan")) { const p = find(g("pscan")); runScan(itemsOf(p).map((i) => i.id)); }
      else if (g("pdel")) { if (g("pdel").startsWith("b-")) prefs.hiddenLists = [...new Set([...(prefs.hiddenLists || []), g("pdel")])]; prefs.presets = (prefs.presets || []).filter((p) => p.id !== g("pdel")); prefs.presetFavs = (prefs.presetFavs || []).filter((id) => id !== g("pdel")); savePrefs(); render(); }
    });
    onClick("#favScan", "Scanning", () => runScan(favItems().map((i) => i.id)));
    $("#favShow").addEventListener("click", () => { Object.assign(prefs, { filter: FAVCAT, nameFilter: "", favsOnly: false }); savePrefs(); $("#nf").value = ""; $("#favs").checked = false; render(); status(`${favItems().length} items from your favourite lists shown.`); });
    $("#presetSave").addEventListener("click", () => {
      const name = (window.prompt("Name for this list (it saves the name filter and type chosen in step 2):", prefs.nameFilter || "") || "").trim();
      if (!name) return;
      prefs.presets = [...(prefs.presets || []), { id: "u-" + Date.now(), name, q: prefs.nameFilter || "", cat: prefs.filter === FAVCAT ? "All" : prefs.filter || "All" }];
      savePrefs(); render(); status(`Saved the list “${name}”.`, "ok");
    });
    const genderOkItem = (it) => { const w = prefs.gender || "any"; const g = genderOfId(it.game_id); return w === "any" || !g || g === w; };
    function shown() {
      const fav = prefs.filter === FAVCAT ? new Set(favItems().map((i) => i.id)) : null;
      return sorted(catalog.filter((it) => (fav ? fav.has(it.id) : prefs.filter === "All" || it.category === prefs.filter) && (!prefs.favsOnly || it.favorite) && nameMatch(it) && genderOkItem(it)));
    }
    function freshClass(it) {
      if (!it.last_scanned) return "never";
      return Date.now() - Date.parse(it.last_scanned) < 86400000 ? "fresh" : "stale";
    }
    let listShown = 60;   // rows drawn in the item list; "Show more" adds 60
    const resetPage = () => { listShown = 60; };
    function render() { stale = new Set(Object.keys(drawFor)); if (currentPane) paintPane(currentPane); }
    function drawItems() {
      const rows = shown(), win = MSC.ui.pure.pageWindow(rows.length, listShown);
      let lastGroup = null;
      put($("#list"), rows.length ? [...rows.slice(0, win.end).map((it) => h`${prefs.sort === "category" && it.category !== lastGroup ? h`<div class="grp">${(lastGroup = it.category) || "Other"}</div>` : ""}
        <div class="item" role="listitem" data-id="${it.id}">
          <input type="checkbox" data-sel="${it.id}" aria-label="Select ${it.name}" ?checked=${selected.has(it.id)}>
          <button class="star ${it.favorite ? "on" : ""}" data-fav="${it.id}" title="Favourite" aria-label="Favourite" aria-pressed="${it.favorite ? "true" : "false"}">★</button>
          <div style="min-width:0">
            <div class="name" title="${it.name}">${it.name}</div>
            <div class="meta"><span class="chip">${it.category}</span> ID ${it.id} · <span class="${freshClass(it)}">scanned ${ago(it.last_scanned)}</span>${it.lowest ? ` · low ${it.lowest.toLocaleString("en-US")}` : ""}</div>
          </div>
          <div class="row" style="gap:4px">
            <select data-cat="${it.id}" aria-label="Category for ${it.name}">${CATEGORIES.map((c) => h`<option ?selected=${c === it.category}>${c}</option>`)}</select>
            <button data-del="${it.id}" title="Remove from list" aria-label="Remove ${it.name}">×</button>
          </div>
        </div>`), win.more ? h`<div class="row"><button id="listMore" class="wide">Show ${Math.min(60, win.more)} more (${win.more.toLocaleString("en-US")} left)</button></div>` : ""] : h`<div class="empty">Nothing here yet. Open an item list on cozy.markets and press “+ Items on this page”, or type an ID.</div>`);
      $("#nfCount").textContent = `${rows.length.toLocaleString("en-US")} shown${win.more ? `, first ${win.end}` : ""}`;
      $("#selCount").textContent = `${selected.size} selected`;
      $("#pageCount").textContent = `${itemsOnThisPage().length} item links on this page`;
      $("#scan").textContent = selected.size ? `Scan ${selected.size} selected` : "Scan selected";
      fillCats();
    }
    $("#list").addEventListener("click", (e) => { if (e.target.closest("#listMore")) { listShown = MSC.ui.pure.pageWindow(shown().length, listShown).next; drawItems(); } });
    $("#nf").value = prefs.nameFilter || "";
    $("#nf").addEventListener("input", (e) => { prefs.nameFilter = e.target.value; savePrefs(); resetPage(); render(); });
    $("#cat").addEventListener("change", (e) => { prefs.filter = e.target.value; savePrefs(); resetPage(); render(); });
    $("#sort").addEventListener("change", (e) => { prefs.sort = e.target.value; savePrefs(); resetPage(); render(); });
    $("#favs").addEventListener("change", (e) => { prefs.favsOnly = e.target.checked; savePrefs(); resetPage(); render(); });
    $("#gender").addEventListener("change", (e) => { prefs.gender = e.target.value; savePrefs(); $("#hGender").value = prefs.gender; render(); });
    $("#list").addEventListener("click", async (e) => {
      const fav = e.target.closest("[data-fav]");
      const del = e.target.closest("[data-del]");
      if (fav) { const it = catalog.find((x) => x.id === Number(fav.dataset.fav)); it.favorite = !it.favorite; await save(); render(); }
      else if (del) {
        const id = Number(del.dataset.del);
        const gone = catalog.find((x) => x.id === id); catalog = catalog.filter((x) => x.id !== id); selected.delete(id);
        await save(); render(); status("Removed from the list.");
        MSC.ui.toast(`Removed ${gone?.name || id} from the list`, { undo: async () => { if (gone && !catalog.some((x) => x.id === id)) { catalog.push(gone); await save(); render(); status(`${gone.name} is back in the list.`, "ok"); } } });
      }
    });
    $("#list").addEventListener("change", (e) => {
      const cb = e.target.closest("[data-sel]");
      if (cb) { const id = Number(cb.dataset.sel); cb.checked ? selected.add(id) : selected.delete(id); render(); return; }
      const sel = e.target.closest("[data-cat]");
      if (sel) {
        const it = catalog.find((x) => x.id === Number(sel.dataset.cat));
        it.category = sel.value; save(); render(); status(`${it.name} is now in ${it.category}.`, "ok");
      }
    });
    // Adding: by ID, by URL, or by name that is on this page. Names are read from the item page.
    let addIds, hitHtml, hitTable, setBusy, runScan;   // made in panel-scan.js
    let drawQuick;   // made in panel-quick.js
    // the tabs that live in their own files (panel-scan.js, panel-hunt.js, panel-quick.js); each gets the panel's shared names through ctx
    const ctx = {
      get catalog() { return catalog; }, set catalog(v) { catalog = v; },
      get selected() { return selected; },
      get $() { return $; },
      get status() { return status; },
      get onClick() { return onClick; },
      get save() { return save; },
      get shown() { return shown; },
      get freshClass() { return freshClass; },
      get render() { return render; },
      get prefs() { return prefs; },
      get hubOn() { return hubOn; }, set hubOn(v) { hubOn = v; },
      get root() { return root; },
      get lastRetry() { return lastRetry; }, set lastRetry(v) { lastRetry = v; },
      get savePrefs() { return savePrefs; },
      get hitHtml() { return hitHtml; },
      get hitTable() { return hitTable; },
      get setBusy() { return setBusy; },
      get LAY() { return LAY; },
      get showTab() { return showTab; },
      get addIds() { return addIds; },
      get runScan() { return runScan; },
    };
    ({ addIds, hitHtml, hitTable, setBusy, runScan } = MSC.panelParts.scan(ctx));
    ({  } = MSC.panelParts.hunt(ctx));
    ({ drawQuick } = MSC.panelParts.quick(ctx));
    render(); showTab(prefs.tab || TABS[0]?.[0]);
    log("info", `perf: panel ready ${Math.round(performance.now() - perfT0)} ms after the saved rows were read (${catalog.length} rows, hub refresh ${hubFirstP ? "in the background" : "done"})`);
    (async () => {
      const job = {}, P = MSC.ui.pure, feed = (label, done, total) => {
        const info = MSC.ui.progress(job, { done, total, label }), pr = $("#prog");
        pr.classList.remove("hidden"); if (info.known) { pr.max = info.total; pr.value = info.done; } else pr.removeAttribute("value");
        const st = $("#status"); st.textContent = label + " · " + P.progressText(info); st.className = "status";
      };
      try {
        if (hubFirstP) { feed(P.backendLabel({ action: "Asking the hub for", noun: "your saved items", page: 1 }), 0, 0); await hubFirstP; $("#gender").value = prefs.gender || "any"; $("#hGender").value = prefs.gender || "any"; render(); }
        let n = 1;
        for (; restCursor && n < 40; n++) {
          feed(P.backendLabel({ action: "Asking the hub for", count: catalog.length, noun: "items so far", page: n + 1, pages: 40 }), 0, 0);
          restCursor = await loadItemsPage(restCursor);
          await new Promise((r) => setTimeout(r, 0));   // let the page draw and answer clicks between pages
        }
        if (n > 1 || hubFirstP) { feed(P.backendLabel({ action: "Saving", count: catalog.length, noun: "items on this PC" }), 0, 0); await setKey(CATALOG_KEY, catalog); }
        MSC.ui.forget?.(job); $("#prog").classList.add("hidden"); $("#status").textContent = hubOn ? `${catalog.length.toLocaleString("en-US")} items loaded from the hub.` : "Hub not running: the saved list on this PC is used."; try { MSC.hideBanner?.(); } catch { /* ignore */ }
      } catch { MSC.ui.forget?.(job); $("#prog").classList.add("hidden"); /* hub went away: what arrived is kept for this visit */ }
      render();
    })();
  }
  // what the other parts use
  Object.defineProperties(MSC, {
    initPanel: { get: () => initPanel, enumerable: true },
  });
})();
