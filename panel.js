// MSClassic extension: the panel in a Shadow DOM (catalogue, scans, settings).
(() => {
  const MSC = globalThis.MSC;
  if (!MSC) return;   // core.js stopped early (a local app page): nothing to do here
  const {
    CATALOG_KEY, CATEGORIES, DELAY_MS, PREFS_KEY, SEED, WINDOW_SECONDS, ago,
    banner, download, fetchItemPage, fmt, gate, genderOfId, getHub, getKey,
    guessCategory, h, itemIdOf, itemsOnThisPage, log, mscMovable, newItem, pool,
    put, sendToHub, setKey, siteFetch, sleep, slug, usualOf, walkListPages,
  } = MSC;
  // parts that load later (or only on their own site): called through MSC when they run
  const captureHistory = (...a) => MSC.captureHistory(...a);
  const captureListings = (...a) => MSC.captureListings(...a);
  const itemDetail = (...a) => MSC.itemDetail(...a);
  const listItems = (...a) => MSC.listItems(...a);
  // ---- panel (Shadow DOM) ----
  const STYLE = `
    :host { all: initial; }
    /* slim scrollbars in the panel's own colours, for every scrolling part (the colour scheme follows the theme, so nothing is light on a dark theme) */
    * { scrollbar-width:thin; scrollbar-color:var(--line) transparent; }
    *::-webkit-scrollbar { width:calc(10 * var(--u)); height:calc(10 * var(--u)); } *::-webkit-scrollbar-track { background:transparent; }
    *::-webkit-scrollbar-thumb { background:var(--line); border:2px solid transparent; background-clip:content-box; border-radius:0; } *::-webkit-scrollbar-thumb:hover { background:var(--muted); background-clip:content-box; }
    *::-webkit-scrollbar-corner { background:transparent; }
    /* Same tokens as the web apps (web-apps/shared/design/tokens.css): square corners, gold accent, calc(4 * var(--u)) grid. */
    .panel { --u:calc(1px * var(--scale,1)); color-scheme:dark; position:fixed; right:calc(12 * var(--u)); bottom:calc(12 * var(--u)); z-index:2147483647; width:min(calc(420 * var(--u)), calc(100vw - calc(24 * var(--u)))); max-height:86vh; display:flex; flex-direction:row;
      background:var(--bg); color:var(--fg); border:1px solid var(--line); box-shadow:0 calc(8 * var(--u)) calc(24 * var(--u)) rgba(0,0,0,.45);
      font:calc(13 * var(--u))/1.4 "Segoe UI Variable","Segoe UI",system-ui,-apple-system,sans-serif; }
    @media (prefers-color-scheme: light) { .panel.auto { color-scheme:light; box-shadow:0 calc(4 * var(--u)) calc(12 * var(--u)) rgba(0,0,0,.18); } }
    .panel.light { color-scheme:light; box-shadow:0 calc(4 * var(--u)) calc(12 * var(--u)) rgba(0,0,0,.18); }
    .main { flex:1; min-width:0; min-height:0; display:flex; flex-direction:column; overflow:hidden; }
    /* the rail: the console's flyout button and the reading controls, on the side the console opens to (the side with room) */
    .rail { order:-1; width:calc(30 * var(--u)); flex:none; display:flex; flex-direction:column; align-items:center; gap:calc(6 * var(--u)); padding:calc(6 * var(--u)) calc(3 * var(--u)); background:var(--bg2); border-right:1px solid var(--line); }
    .panel[data-dir=right] .rail { order:2; border-right:0; border-left:1px solid var(--line); }
    .rail button { width:calc(24 * var(--u)); height:calc(24 * var(--u)); min-height:0; padding:0; display:grid; place-items:center; background:var(--panel2); border:1px solid var(--line); color:var(--fg); cursor:pointer; font-size:calc(12 * var(--u)); line-height:1; border-radius:0; }
    .rail button:hover { border-color:var(--accent); } .rail button:focus-visible { outline:2px solid var(--accent); outline-offset:1px; }
    .rail .tog { color:var(--accent); font-weight:700; font-size:calc(17 * var(--u)); }
    .panel[data-dir=left][data-open=false] .tog::before, .panel[data-dir=right][data-open=true] .tog::before { content:"‹"; }
    .panel[data-dir=left][data-open=true] .tog::before, .panel[data-dir=right][data-open=false] .tog::before { content:"›"; }
    .rail .badge { min-width:calc(18 * var(--u)); padding:0 calc(3 * var(--u)); text-align:center; font-size:calc(10 * var(--u)); font-weight:700; background:var(--bad,#c44); color:#fff; border-radius:0; } .rail .badge[hidden] { display:none; }
    .panel[data-place=top][data-open=true] .tog::before { content:"˅"; } .panel[data-place=bottom][data-open=true] .tog::before { content:"˄"; }
    .panel[data-place=top][data-open=false] .tog::before { content:"˄"; } .panel[data-place=bottom][data-open=false] .tog::before { content:"˅"; }
    /* minimised: one small square button in the same colours and font, movable like the panel */
    .mini-icon { display:none; }
    .panel.mini { padding:0; margin:0; min-height:0; width:auto; max-height:none; background:var(--accent); border-color:var(--accent); --u:1px; }
    .panel.mini .main, .panel.mini .rail { display:none; }
    .panel.mini .mini-icon { display:grid; place-items:center; width:calc(36 * var(--u)); height:calc(36 * var(--u)); min-height:0; padding:0; border:0; border-radius:0; background:var(--accent); color:var(--accent-fg); font:800 calc(15 * var(--u))/1 "Segoe UI Variable","Segoe UI",system-ui,sans-serif; cursor:grab; touch-action:none; }
    .panel.mini .mini-icon:focus-visible { outline:2px solid var(--fg); outline-offset:2px; }
    header { display:flex; align-items:center; gap:calc(6 * var(--u)); padding:calc(8 * var(--u)) calc(10 * var(--u)); background:var(--bg2); border-bottom:1px solid var(--line); }
    .brand { flex:1; min-width:0; }
    header h1 { font-size:calc(14 * var(--u)); margin:0; letter-spacing:.02em; }
    header small { display:block; color:var(--muted); font-size:calc(11 * var(--u)); }
    .chips { display:flex; flex-wrap:wrap; gap:calc(4 * var(--u)); } .chipbox { display:inline-flex; align-items:center; gap:calc(4 * var(--u)); padding:2px calc(8 * var(--u)); border:1px solid var(--line); border-radius:0; cursor:pointer; background:var(--panel); } .chipbox:has(input:checked) { background:var(--accent); color:var(--accent-fg); border-color:var(--accent); } .chipbox input { accent-color:var(--accent); } .chipbox--any { border-style:dashed; }
    .trash { background:transparent; border:1px solid var(--line); color:var(--fg); border-radius:0; cursor:pointer; padding:2px calc(7 * var(--u)); } .trash:hover:not(:disabled) { border-color:#c44; color:#e66; } .trash:disabled { opacity:.35; cursor:default; }
    .slotsrow { margin:calc(4 * var(--u)) 0; padding:calc(6 * var(--u)) calc(8 * var(--u)); border:1px solid var(--accent); border-radius:0; background:color-mix(in srgb, var(--accent) 10%, transparent); } .slotsfield select { font-weight:700; }
    .body { overflow:auto; display:flex; flex-direction:column; min-height:0; flex:1; }
    .tabs { display:flex; gap:0; overflow-x:auto; scrollbar-width:none; background:var(--bg2); border-bottom:1px solid var(--line); position:sticky; top:0; z-index:1; }
    .tabs button { flex:1 0 auto; background:none; border:0; border-bottom:2px solid transparent; color:var(--muted); padding:calc(8 * var(--u)) calc(6 * var(--u)); font-weight:600; min-height:0; }
    .tabs button:hover { color:var(--fg); border-color:var(--line); }
    .tabs button[aria-selected=true] { color:var(--accent); border-bottom-color:var(--accent); }
    .panes { padding:calc(8 * var(--u)) calc(10 * var(--u)); display:grid; gap:calc(8 * var(--u)); }
    .pane { display:none; gap:calc(8 * var(--u)); } .pane.on { display:grid; }
    .card { background:var(--panel); border:1px solid var(--line); padding:calc(8 * var(--u)); display:grid; gap:calc(6 * var(--u)); }
    .card h2 { margin:0; font-size:calc(12 * var(--u)); text-transform:uppercase; letter-spacing:.06em; color:var(--muted); display:flex; align-items:center; gap:calc(6 * var(--u)); }
    .card p { margin:0; }
    .step { display:inline-grid; place-items:center; width:calc(16 * var(--u)); height:calc(16 * var(--u)); background:var(--accent); color:var(--accent-fg); font-size:calc(11 * var(--u)); font-weight:700; letter-spacing:0; }
    .row { display:flex; gap:calc(6 * var(--u)); align-items:center; flex-wrap:wrap; }
    .field { display:flex; flex-direction:column; gap:2px; font-size:calc(11 * var(--u)); color:var(--muted); }
    .field input[type=number] { width:4.5em; }
    input[type=text], input[type=search], input[type=number], select { background:var(--bg); color:var(--fg); border:1px solid var(--line); padding:calc(5 * var(--u)) calc(8 * var(--u)); font:inherit; min-height:calc(30 * var(--u)); box-sizing:border-box; }
    input[type=text], input[type=search] { flex:1; min-width:0; }
    select { appearance:none; padding-right:calc(26 * var(--u)); background-image:linear-gradient(45deg, transparent 50%, var(--muted) 50%), linear-gradient(135deg, var(--muted) 50%, transparent 50%); background-position:calc(100% - calc(14 * var(--u))) 55%, calc(100% - calc(9 * var(--u))) 55%; background-size:calc(5 * var(--u)) calc(5 * var(--u)), calc(5 * var(--u)) calc(5 * var(--u)); background-repeat:no-repeat; cursor:pointer; }
    select:hover, input:hover { border-color:var(--accent); }
    input[type=number] { appearance:textfield; -moz-appearance:textfield; text-align:center; }
    input[type=number]::-webkit-outer-spin-button, input[type=number]::-webkit-inner-spin-button { appearance:none; margin:0; }
    .field select, .field input { width:100%; }
    button { background:var(--panel2); color:var(--fg); border:1px solid var(--line); padding:calc(5 * var(--u)) calc(10 * var(--u)); font:inherit; min-height:calc(30 * var(--u)); cursor:pointer; }
    button:hover { border-color:var(--accent); }
    button:focus-visible, input:focus-visible, select:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
    button.primary { background:var(--accent); color:var(--accent-fg); border-color:var(--accent); font-weight:700; }
    button.wide { flex:1; }
    button:disabled { opacity:.5; cursor:not-allowed; }
    .list { max-height:34vh; overflow:auto; border:1px solid var(--line); background:var(--bg); }
    .grp { position:sticky; top:0; background:var(--bg2); color:var(--accent); font-size:calc(11 * var(--u)); font-weight:700; letter-spacing:.06em; text-transform:uppercase; padding:calc(3 * var(--u)) calc(8 * var(--u)); border-bottom:1px solid var(--line); }
    .item { display:grid; grid-template-columns:auto auto 1fr auto; gap:calc(6 * var(--u)); align-items:center; padding:calc(6 * var(--u)) calc(8 * var(--u)); border-bottom:1px solid var(--line); }
    .item:last-child { border-bottom:0; }
    .item:hover { background:var(--panel); }
    .name { font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .meta { color:var(--muted); font-size:calc(12 * var(--u)); }
    .star { background:none; border:0; padding:0; min-height:0; font-size:calc(16 * var(--u)); color:var(--muted); }
    .star.on { color:var(--accent); }
    .stale { color:var(--warn); } .fresh { color:var(--ok); } .never { color:var(--bad); }
    .chip { display:inline-block; font-size:calc(11 * var(--u)); padding:0 calc(6 * var(--u)); background:var(--panel2); border:1px solid var(--line); color:var(--muted); }
    .chip.good { color:var(--ok); border-color:var(--ok); }
    .seg2 { display:flex; flex-wrap:wrap; gap:calc(4 * var(--u)); } .seg2 button { border:1px solid var(--line); background:transparent; color:var(--fg); border-radius:0; padding:calc(3 * var(--u)) calc(10 * var(--u)); cursor:pointer; font:inherit; }
    .seg2 button.on { background:var(--accent); color:var(--accent-fg); border-color:var(--accent); font-weight:700; }
    .hits { width:100%; border-collapse:collapse; font-size:calc(11.5 * var(--u)); table-layout:auto; }
    .hits th { text-align:left; font-weight:600; color:var(--muted); padding:calc(4 * var(--u)) calc(6 * var(--u)); border-bottom:1px solid var(--line); white-space:nowrap; }
    .hits td { padding:calc(4 * var(--u)) calc(6 * var(--u)); border-bottom:1px solid var(--line); vertical-align:top; }
    .hits td.price { white-space:nowrap; font-weight:700; } .hits .stats .chip { white-space:nowrap; }
    .hit { padding:calc(6 * var(--u)) calc(8 * var(--u)); border-bottom:1px solid var(--line); display:grid; gap:2px; }
    .hit:last-child { border-bottom:0; }
    .hit__top { display:flex; gap:calc(8 * var(--u)); align-items:baseline; }
    .hit__top .name { flex:1; min-width:0; }
    .hit .price { color:var(--accent); font-variant-numeric:tabular-nums; }
    .hit a { color:var(--link); text-decoration:none; } .hit a:hover { text-decoration:underline; }
    .mini { min-height:0; padding:1px calc(6 * var(--u)); font-size:calc(11 * var(--u)); text-transform:none; letter-spacing:0; margin-left:auto; }
    .grow { flex:1; min-width:6em; } .grow input { width:100%; box-sizing:border-box; }
    .prow { display:grid; grid-template-columns:auto 1fr auto auto auto; gap:calc(6 * var(--u)); align-items:center; padding:calc(5 * var(--u)) calc(8 * var(--u)); border-bottom:1px solid var(--line); }
    .prow:last-child { border-bottom:0; }
    .srow { display:flex; gap:calc(6 * var(--u)); align-items:center; margin-bottom:calc(4 * var(--u)); }
    .srow select { flex:1; min-width:0; } .srow input { width:4em; }
    #toolsBox summary { cursor:pointer; color:var(--muted); font-size:calc(12 * var(--u)); } #toolsBox[open] summary { margin-bottom:calc(6 * var(--u)); }
    .big { font-size:calc(15 * var(--u)); font-weight:700; padding:calc(4 * var(--u)) 0; }
    .sz { display:inline-flex; align-items:center; gap:calc(4 * var(--u)); color:var(--muted); font-size:calc(11 * var(--u)); } .sz input[type=range] { width:calc(64 * var(--u)); accent-color:var(--accent); } .sz input[type=number] { width:3.4em; min-height:0; padding:1px 2px; }
    #topbar { padding:calc(6 * var(--u)) calc(10 * var(--u)); background:var(--bg2); border-bottom:1px solid var(--line); display:grid; gap:calc(4 * var(--u)); } #topbar:has(.status:empty):has(progress.hidden) { display:none; }
    #foot { border-top:1px solid var(--line); background:var(--bg2); padding:calc(6 * var(--u)) calc(10 * var(--u)); }
    .status { min-height:0; font-size:calc(12 * var(--u)); color:var(--muted); white-space:pre-wrap; }
    .status.ok { color:var(--ok); } .status.warn { color:var(--warn); } .status.bad { color:var(--bad); }
    progress { width:100%; height:calc(6 * var(--u)); accent-color:var(--accent); }
    .hidden, [hidden] { display:none !important; }
    .empty { color:var(--muted); padding:calc(12 * var(--u)); text-align:center; }
    .item:has(input[type=checkbox]:checked) { background:color-mix(in srgb, var(--accent) 12%, transparent); box-shadow:inset calc(3 * var(--u)) 0 var(--accent); }
    button:disabled { opacity:.5; cursor:not-allowed; } button[aria-pressed=true], .seg2 button[aria-selected=true] { border-color:var(--accent); color:var(--accent); } .star.on { color:var(--accent); }
    .tabsub { margin:0 0 calc(2 * var(--u)); }
    @media (prefers-reduced-motion: reduce) { * { transition:none !important; animation:none !important; } }
    ${MSC.ui?.css || ""}
  `;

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
    put(root, h`<style>${STYLE}</style>
      <div class="panel ${prefs.theme}${prefs.mini ? " mini" : ""}" style="--scale:${MSC.uiScale.get()}" data-dir="left" data-open="false">
        <div class="main">
        <header>
          <div class="brand"><h1>MSClassic Market</h1><small id="ver"></small> <small id="verCheck" class="meta"></small> <button id="verRefresh" class="mini" type="button" title="Check the hub's version again">Refresh</button> <button id="getIcons" class="mini" type="button" title="Save every missing skill and item icon in the hub now">Get icons</button> <small id="iconsLeft" class="meta"></small></div>
          <button id="theme" title="Theme: match browser, dark or light" aria-label="Change theme">◐</button>
          <span class="sz" id="szMount" title="Size of everything the extension draws"></span>
          <button id="min" title="Minimise" aria-label="Minimise panel">–</button>
        </header>
        <div id="topbar"><progress id="prog" value="0" max="1" class="hidden"></progress><div class="status" id="status" role="status" aria-live="polite"></div><div class="row" id="retryBox" hidden><button id="retryBtn" type="button" class="mini" title="Run the same step again">Retry</button></div><div class="meta" id="needLine"></div></div>
        <div class="meta" id="readerBox" role="status" hidden></div>
        <div class="meta caption" id="caption"></div>
        <div class="body" id="body">
          <nav class="tabs" id="tabs" role="tablist" aria-label="Sections"></nav>
          <div class="panes">
            <div class="fb-sub tabsub" id="tabSub" aria-live="polite"></div>

            <section class="pane" data-pane="quick" role="tabpanel">
              <div class="card">
                <h2>Scan by category <span class="meta" id="qCount"></span></h2>
                <div class="row">
                  <label class="field">Category <select id="qCat" aria-label="Item category"></select></label>
                  <label class="field grow">Name contains<input id="qName" type="search" placeholder="e.g. Emerald (comma = or)" aria-label="Item name search"></label>
                </div>
                <div class="row">
                  <label class="field">Lowest price from<input id="qMin" type="number" min="0" step="1" placeholder="0" aria-label="Lowest price from"></label>
                  <label class="field">to<input id="qMax" type="number" min="0" step="1" placeholder="any" aria-label="Lowest price up to"></label>
                </div>
                <div class="row">
                  <label class="meta"><input type="checkbox" id="qMissing"> only missing (never scanned, no price)</label>
                  <label class="meta"><input type="checkbox" id="qStale"> not scanned today</label>
                  <label class="meta"><input type="checkbox" id="qFav"> ★ only</label>
                </div>
                <p class="meta">Sub category, class and level range: <button type="button" class="mini" data-goto="hunt">open Hunt</button></p>
              </div>
              <div class="card">
                <h2>Rows <span class="meta" id="qSel"></span></h2>
                <div class="row"><button id="qAll">Select shown</button><button id="qNone">Clear</button></div>
                <div class="list" id="qList" role="list"></div>
                <div class="row">
                  <button id="qScan" class="primary wide">Scan selected</button>
                  <button id="qPage" class="wide" title="Add every item of the list open in this tab and scan them now">Scan what I am looking at</button>
                </div>
              </div>
            </section>

            <section class="pane" data-pane="meow" role="tabpanel">
              <div class="card">
                <h2>This item page</h2>
                <p class="meta" id="mwState"></p>
                <div class="row">
                  <button id="mwCard" class="primary" title="Save the item card (stats, requirements, drop rates) of the open page">Read item card and drops</button>
                  <button id="mwHist" title="Fetch the whole market history of the open item (signed in, Windia only)">Full market history</button>
                </div>
              </div>
              <div class="card">
                <h2>Crates <span class="meta" id="mwCrates"></span></h2>
                <div class="row"><button id="mwNext">Scan next crate</button><button id="mwAll">Scan all missing</button><button id="mwRefresh" title="Ask the hub which crate items still miss a history">Refresh</button></div>
                <div class="list" id="mwList" role="list"></div>
              </div>
            </section>

            <section class="pane" data-pane="site" role="tabpanel">
              <div class="card">
                <h2 id="siteTitle"></h2>
                <div class="big" id="siteBox" role="status">Reading the status…</div>
                <div class="row"><button id="siteNow" class="primary">Read now</button><button id="siteRefresh">Refresh</button></div>
                <div class="meta" id="siteNote"></div>
              </div>
            </section>

            <section class="pane" data-pane="lists" role="tabpanel">
              <div class="card">
                <h2>Lists <span class="meta">saved filters: show them, scan them</span></h2>
                <div class="row">
                  <button id="favScan" class="primary" title="Scan every item of all your starred lists, one after another">★ Scan favourite lists</button>
                  <button id="favShow" title="Show the items of all starred lists together">Show them</button>
                </div>
                <div class="list" id="presets" role="list"></div>
                <div class="row"><button id="presetSave" title="Save the name filter and type chosen below as a new list">+ Save current filter as a list</button></div>
              </div>
            </section>
            <section class="pane" data-pane="items" role="tabpanel">
              <div class="card">
                <h2><span class="step">1</span> Add items</h2>
                <div class="row">
                  <input id="q" type="search" placeholder="Name, ID or item URL…" aria-label="Add item by name, ID or URL">
                  <button id="add" class="primary">Add</button>
                </div>
                <div class="row">
                  <button id="pageAdd" title="Add the items of this list page (read through the site's list data, with names and usual prices)">+ Items on this page</button>
                  <button id="listAll" title="Read every page of this list through the site's list data and add all items with their usual price">Scan all pages</button>
                  <span class="meta" id="pageCount"></span>
                </div>
              </div>
              <div class="card">
                <h2><span class="step">2</span> Choose what to show <span class="meta" id="nfCount"></span></h2>
                <div class="row">
                  <input id="nf" type="search" placeholder="Name contains… e.g. luk  or  claw attack  (comma = or)" aria-label="Show only items whose name contains these words">
                </div>
                <div class="row">
                  <label class="field">Type <select id="cat" aria-label="Filter by type"></select></label>
                  <label class="field">Sort <select id="sort" aria-label="Sort">
                    <option value="category">Type, then name</option>
                    <option value="name">Name A–Z</option>
                    <option value="stale">Oldest scan first</option>
                    <option value="recent">Newest scan first</option>
                    <option value="price">Lowest price</option>
                  </select></label>
                  <label class="field">Gender <select id="gender" aria-label="Gender">
                    <option value="any">Any</option><option value="male">Male</option><option value="female">Female</option>
                  </select></label>
                  <label class="meta"><input type="checkbox" id="favs"> ★ only</label>
                </div>
              </div>
              <div class="card">
                <h2><span class="step">3</span> Select and scan <span class="meta" id="selCount"></span></h2>
                <div class="row">
                  <button id="all">Select shown</button>
                  <button id="staleSel" title="Select items not scanned in the last 24 hours">Select not scanned today</button>
                  <button id="none">Clear</button>
                </div>
                <div class="list" id="list" role="list"></div>
                <div class="row"><button id="scan" class="primary wide">Scan selected</button></div>
              </div>
              <div class="card" id="cheapCard" hidden>
                <h2>Cheapest found <span class="meta" id="cheapMeta"></span></h2>
                <div class="list" id="cheapList" role="list"></div>
              </div>
            </section>

            <section class="pane" data-pane="hunt" role="tabpanel">
              <div class="card">
                <div class="seg2" id="hTabs" role="tablist" aria-label="What to scan">
                  <button type="button" data-htab="equip" role="tab">Equips</button>
                  <button type="button" data-htab="weapon" role="tab">Weapons</button>
                  <button type="button" data-htab="scroll" role="tab">Scrolls</button>
                  <button type="button" data-htab="cash" role="tab">Cash shop</button>
                  <button type="button" data-htab="crate" role="tab">Crates</button>
                  <button type="button" data-htab="use" role="tab">Use items</button>
                  <button type="button" data-htab="all" role="tab">Scan all</button>
                </div>
                <label class="field" id="hCrateRow" hidden>Crate<select id="hCrate" aria-label="Crate"><option value="">Every crate</option><option value="dec2">Dec 2 Mystery Fashion Crate</option><option value="blackfriday">Black Friday Mystery Fashion Crate</option><option value="nov18">Nov 18 Mystery Fashion Crate</option><option value="nov4">Nov 4 Mystery Fashion Crate</option><option value="halloween">Halloween Mystery Fashion Crate</option><option value="launch">Launch Mystery Fashion Crate</option><option value="founders">Founder&#39;s Mystery Fashion Crate</option><option value="aurora">Aurora Mystery Fashion Crate</option></select></label>
              </div>
              <div class="card">
                <h2>1. Which items <button id="hFromPage" class="mini" title="Copy type, class, level and name from the list open in this tab">Use this page's list</button></h2>
                <!-- row 1: class and gender -->
                <div class="row">
                  <div class="field grow jobs" id="hJobs" role="group" aria-label="Classes"><span>Class (only what that class can wear)</span><div class="chips"><label class="chipbox"><input type="checkbox" data-job="Warrior"> Warrior</label><label class="chipbox"><input type="checkbox" data-job="Mage"> Mage</label><label class="chipbox"><input type="checkbox" data-job="Bowman"> Bowman</label><label class="chipbox"><input type="checkbox" data-job="Thief"> Thief</label><label class="chipbox chipbox--any" title="Gear any class can wear: hats, a work glove, earrings"><input type="checkbox" data-job="Any"> Any class</label></div></div>
                  <label class="field">Gender <select id="hGender" aria-label="Gender of the item"><option value="any">Any</option><option value="male">Male</option><option value="female">Female</option></select></label>
                </div>
                <!-- row 2: kind and type -->
                <div class="row">
                  <label class="field grow">Kind <select id="hKind" aria-label="Weapons or clothes and gear"><option value="gear">Clothes and gear</option><option value="weapon">Weapons</option></select></label>
                  <label class="field grow">Type <select id="hSub" aria-label="Equip type"></select></label>
                </div>
                <!-- row 3: level range and name -->
                <div class="row">
                  <label class="field">Level from<input id="hLvMin" type="number" min="0" max="250" step="1" placeholder="0" aria-label="Lowest item level"></label>
                  <label class="field">to<input id="hLvMax" type="number" min="0" max="250" step="1" placeholder="any" aria-label="Highest item level"></label>
                  <label class="field grow">Name contains<input id="hName" type="search" placeholder="e.g. Emerald" aria-label="Item name search"></label>
                </div>
                <p class="meta" id="hList"></p>
              </div>
              <div class="card">
                <h2>2. Stats it must have <button type="button" id="hAddStat" class="mini" title="Add another stat">+ Add stat</button>
                  <select id="hMatch" class="mini" aria-label="How the stats combine"><option value="all">all of these</option><option value="any">any of these</option></select></h2>
                <div class="row slotsrow"><label class="field grow slotsfield">Upgrade slots <select id="hSlots" aria-label="Upgrade slots left"><option value="">any number</option><option value="clean">clean (all slots free)</option><option value="1">at least 1</option><option value="2">at least 2</option><option value="3">at least 3</option><option value="4">at least 4</option><option value="5">at least 5</option><option value="6">at least 6</option><option value="7">at least 7</option></select></label></div>
                <div id="hStats"></div>
              </div>
  <div class="card">
                <h2>3. Start hunt <span class="meta">reads the listings of the items above, keeps those with your stats</span></h2>
                <div class="row">
                  <label class="field">Listed within <select id="hWin" aria-label="Listed within">
                    <option value="1800">30 min</option><option value="3600" selected>1 hour</option><option value="21600">6 hours</option><option value="86400">24 hours</option>
                  </select></label>
                  
                  <label class="field">Sort <select id="hSort" aria-label="Sort">
                    <option value="price">Cheapest first</option><option value="newest">Newest first</option><option value="stat">Highest stats first</option>
                  </select></label>
                </div>
                <div class="row">
                  <button id="hGo" class="primary wide" title="Read the listings of the chosen items on cozy.markets and show the ones with your stats">Start hunt</button>
                  <button id="hStop" disabled title="Stop reading (what was read is kept and shown)">Stop</button>
                  <button id="hAgain" title="Change the numbers above and press this: the saved scan is filtered again, nothing is requested from the site">Filter again</button>
                </div>
                <progress id="hProg" value="0" max="1" class="hidden"></progress>
                <div class="status" id="hStatus" role="status" aria-live="polite">Press Start hunt.</div>
              </div>
              <div class="meta" id="hFlagBar" role="status"></div>
              <div class="list" id="hResults"></div>
            </section>
            <section class="pane" data-pane="prices" role="tabpanel">
              <div class="card">
                <h2>meso.watch prices</h2>
                <p class="meta">Nothing to click: the table data this page loads is read and saved to the hub, no scrolling needed.</p>
                <label class="meta"><input type="checkbox" id="autoSave"> Save what I browse (prices on list pages)</label>
                <div class="big" id="mesoBox">Waiting for the page's data…</div>
                <div class="row"><button id="mesoNow" class="primary" title="Save the price rows this page shows right now">Scan what I am looking at</button><span class="meta" id="mesoRows"></span></div>
              </div>
            </section>

          </div>
        </div>
        <footer id="foot">
          <details id="toolsBox"><summary>Tools</summary>
            <div class="row">
              <button id="alerts" title="Ask the hub which listings match your per-stat rules">Check alerts</button>
              <button id="gaps" title="What data is still missing for your items">Data gaps</button>
              <button id="card" title="On a meowdb item page: save its item card (stats, requirements) for the planner">Read item card (meowdb)</button>
              <button id="places" title="Read the site's category lists once so the hub knows every item's category and sub category">Save item categories</button>
            </div>
            <div class="status" id="alerts-box" role="status"></div>
          </details>
        </footer>
        </div>
        <div id="toasts"></div>
        <aside class="rail" aria-label="Console and reading controls">
          <button class="tog" id="tog" type="button" title="Open or close the console (what the extension is doing, request by request)" aria-label="Open or close the console" aria-expanded="false"></button>
          <button id="rp" type="button" title="Pause or resume the reading" aria-label="Pause or resume">⏸</button>
          <button id="rs" type="button" title="Stop (what was read is kept)" aria-label="Stop">■</button>
          <span class="badge" id="rerr" hidden title="Errors in the log"></span>
        </aside>
        <button class="mini-icon" id="expand" type="button" title="Open MSClassic Market (drag to move)" aria-label="Open MSClassic Market">M</button>
      </div>`);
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
    const setMini = (on) => {
      const pn = root.querySelector(".panel"), o = pn.getBoundingClientRect(), keepRight = o.left + o.width / 2 > innerWidth / 2;
      prefs.mini = !!on; pn.classList.toggle("mini", !!on); if (on) MSC.dockApi?.setOpen?.(false);
      // placed in the same frame: no wait, no jump
      const n = pn.getBoundingClientRect();
      if (pn.style.left && pn.style.left !== "auto") pn.style.left = (keepRight ? o.right - n.width : o.left) + "px";
      MSC.dockApi?.refresh?.(); pn.__mscClamp?.(); setTimeout(() => pn.__mscClamp?.(), 120);
      savePrefs();
    };
    $("#min").addEventListener("click", () => setMini(true));
    $("#expand").addEventListener("click", () => setMini(false));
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
    async function addIds(ids, names = {}) {
      let added = 0;
      for (const id of ids) {
        if (catalog.some((x) => x.id === id)) continue;
        let name = names[id] || "";
        if (!name) { try { name = (await fetchItemPage(id)).item_name; } catch { name = `Item ${id}`; } }
        catalog.push(newItem({ id, name, category: guessCategory(name) }));
        added++;
      }
      await save(); render();
      if (added) MSC.ui.toast(`Added ${added} item${added === 1 ? "" : "s"} to the list`);
      return added;
    }

    onClick("#add", "Adding", async () => {
      const text = $("#q").value.trim();
      if (!text) return status("Type a name, an ID or an item URL.", "warn");
      const id = itemIdOf(text);
      if (id) {
        const n = await addIds([id]);
        $("#q").value = "";
        return status(n ? `Added ${catalog.find((x) => x.id === id).name} (${id}).` : `${id} is already in the list.`, n ? "ok" : "warn");
      }
      // By name: match the item links on this page, then the list.
      const needle = text.toLowerCase();
      const hits = itemsOnThisPage().filter((x) => x.name.toLowerCase().includes(needle));
      if (!hits.length) return status(`No item named “${text}” on this page. Search on cozy.markets, open the results, then press “+ Items on this page”.`, "warn");
      const n = await addIds(hits.map((h) => h.id));
      $("#q").value = "";
      status(`Added ${n} of ${hits.length} matching items.`, n ? "ok" : "warn");
    });
    $("#q").addEventListener("keydown", (e) => { if (e.key === "Enter") $("#add").click(); });

    // Rows of the site's own list data (id, name, fm = usual price) become catalog items; an item already in the list only gets a fresher usual price.
    function addRows(rows, { cash = false, crate = "" } = {}) {
      let added = 0;
      for (const r of rows) {
        const id = Number(r.id); if (!id) continue;
        let it = catalog.find((c) => c.id === id);
        if (!it) { it = newItem({ id, name: r.name || `Item ${id}`, category: cash ? "Cash" : undefined }); catalog.push(it); added++; }
        if (r.fm != null && Number.isFinite(Number(r.fm))) it.usual = Number(r.fm);
        if (crate) it.crate = crate;
      }
      return added;
    }
    // "+ Items on this page": the rows of the list page you are looking at, asked from the list API (page and size as the page shows them); the links on the page are the fallback.
    onClick("#pageAdd", "Adding", async () => {
      const dom = itemsOnThisPage(), params = MSC.listParams();
      let rows = null;
      if (params.cat) {
        try {
          const page = Math.max(1, Number(new URL(location.href).searchParams.get("page")) || 1), size = Math.max(1, Math.min(100, dom.length || 100));
          rows = (await MSC.getJson(`/api/items?${new URLSearchParams({ ...params, page: String(page), size: String(size) })}`)).rows || [];
        } catch (e) { log("warn", `list data not read (${e.message}): using the item links on this page`); }
      }
      if (rows && rows.length) {
        const n = addRows(rows, { cash: /cash/i.test(params.cat), crate: params.crate || "" });
        await save(); render();
        if (n) MSC.ui.toast(`Added ${n} item${n === 1 ? "" : "s"} to the list`);
        return status(`Added ${n} new item(s) from this page (${rows.length} in the list data, with names and usual prices).`, n ? "ok" : "");
      }
      if (!dom.length) return status("No item links on this page.", "warn");
      const n = await addIds(dom.map((x) => x.id));
      status(`Added ${n} new item(s) from this page (${dom.length} links found).`, n ? "ok" : "");
    });

    // "Scan all pages": every page of this list through the list API (one request per 100 items, paced by the site gate), no page per item.
    onClick("#listAll", "Reading the list", async () => {
      const params = MSC.listParams();
      const cat = params.cat || "", crate = params.crate || "";
      setBusy(true);
      try {
        if (cat) {
          const rows = await listItems(params, (t) => status(t));
          const n = addRows(rows, { cash: /cash/i.test(cat), crate });
          await save(); render();
          return status(`Done: ${rows.length} items from this list (${n} new)${crate ? " (crate " + crate + ")" : ""}. Usual prices are stored; listings were not read.`, "ok");
        }
        // no list filter in the address: walk the pager as before
        const links = await walkListPages((t) => status(t));
        let n = 0;
        for (const x of links) {
          status(`Reading usual price ${n + 1}/${links.length}: ${x.name || x.id}`);
          let page = null;
          try { page = await fetchItemPage(x.id); } catch { /* keep the id; the next scan reads it */ }
          const it = catalog.find((c) => c.id === x.id) || newItem({ id: x.id, name: page ? page.item_name : x.name });
          if (page) { it.name = page.item_name; it.usual = usualOf(page); }
          if (!catalog.some((c) => c.id === x.id)) catalog.push(it);
          n++;
          await sleep(DELAY_MS);
        }
        await save(); render();
        status(`Done: ${n} items from ${links.length ? "this list" : "no list"}. Usual prices are stored; listings were not read.`, "ok");
      } catch (err) {
        status(`Stopped: ${err.message}`, "bad");
      } finally { setBusy(false); }
    });
    $("#all").addEventListener("click", () => { shown().forEach((it) => selected.add(it.id)); render(); });   // only what the filters show
    $("#none").addEventListener("click", () => { selected.clear(); render(); });
    $("#staleSel").addEventListener("click", () => {
      catalog.filter((it) => freshClass(it) !== "fresh").forEach((it) => selected.add(it.id));
      render(); status(`${selected.size} item(s) not scanned in the last 24 hours selected.`);
    });

    // One found listing, with everything needed to walk to it: price, how long ago, where (channel, room, map), who and the shop name.
    const whereOf = (r) => [r.channel != null ? `Ch ${r.channel}` : null, r.room != null ? `Room ${r.room}` : null, /^free market\s*<\d+>$/i.test(String(r.map_name || "").trim()) ? null : r.map_name].filter(Boolean).join(" \u00b7 ");   // the room is already said: no second "Free Market <n>"
    // One listing = one table row (compact: the list is a table, the columns are the things you compare). Rows are wrapped by hitTable().
    const hitHtml = ({ name, lvl, href, r, line, flag }) => h`
      <tr class="hit" role="row">
        <td class="price">${fmt(r.price)}</td>
        <td><span class="name" title="${name}">${name}</span>${lvl != null ? h` <span class="meta">Lv ${lvl}</span>` : ""}</td>
        <td class="stats">${line || ""}</td>
        <td class="meta">${r.listed_at ? (ago(r.listed_at)) : "unknown"}</td>
        <td class="meta">${whereOf(r) || "unknown"}</td>
        <td class="meta">${r.shop ? (r.shop) : "unknown"}${r.shop_title ? h`<br>“${r.shop_title}”` : ""}</td>
        <td>${href ? h`<a href="${href}">open</a>` : ""}${flag ? h` <button type="button" class="mini" data-flag="sold" data-item="${flag.item_id}" data-sig="${flag.sig}" data-price="${r.price}" title="Sold or gone: left out of this tab and every MSClassic app for good">Sold</button> <button type="button" class="mini" data-flag="hidden" data-item="${flag.item_id}" data-sig="${flag.sig}" data-price="${r.price}" title="Hide this listing everywhere (you can undo it right after)">Hide</button>` : ""}</td>
      </tr>`;
    const hitTable = (rows) => h`<table class="hits"><thead><tr><th>Price</th><th>Item</th><th>Stats</th><th>Listed</th><th>Where</th><th>Seller / shop</th><th></th></tr></thead><tbody>${rows}</tbody></table>`;
    // After "Scan selected": the cheapest listing of every scanned item, cheapest against its usual price first.
    const FRESH_MS = 30 * 60000;
    function renderCheap(found, scanned = found.length) {
      $("#cheapCard").hidden = false;
      if (!found.length) { $("#cheapMeta").textContent = "last 30 min"; put($("#cheapList"), h`<div class="empty">Nothing listed in the last 30 minutes for these ${scanned} items. Older listings are usually already taken.</div>`); return; }
      found.sort((a, b) => (a.ratio ?? 9) - (b.ratio ?? 9));
      const n = found.filter((f) => f.ratio != null && f.ratio < 0.7).length;
      $("#cheapMeta").textContent = `last 30 min · ${found.length} of ${scanned} items have one · ${n} under 70% of usual`;
      put($("#cheapList"), hitTable(found.map((f) => hitHtml({ name: f.name, href: `https://cozy.markets/items/${f.id}`, r: f.r, line: h`${f.ratio != null ? h`<span class="chip ${f.ratio < 0.7 ? "good" : ""}">${Math.round(f.ratio * 100)}% of usual ${fmt(f.usual)}</span> · ` : ""}${f.count} listings` }))));
    }

    // Scan: name and category from the item page, listings for the last 24 h, then the hub.
    function setBusy(busy) {
      $("#scan").disabled = busy; $("#prog").classList.toggle("hidden", !busy);
    }
    // icons the hub does not have yet are read from the site's own icon address and saved to the hub (the web apps show them)
    async function uploadMissingIcons(ids) {
      try {
        const missing = new Set((await MSC.need("cozy.markets")).list("icons").map((e) => e[0]));
        for (const id of ids.filter((x) => missing.has(x))) {
          try {
            await gate();
            const blob = await (await siteFetch(`/api/icons/${id}.png`, { credentials: "same-origin" })).blob();
            const b64 = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(",")[1]); fr.readAsDataURL(blob); });
            await sendToHub(`/api/icons/${id}`, { data_base64: b64, source_url: `https://cozy.markets/api/icons/${id}.png` });
          } catch { /* an icon is optional */ }
        }
      } catch { /* hub off */ }
    }
    let scanning = false;
    async function runScan(ids) {
      if (!ids.length) return status("Tick at least one item first.", "warn");
      if (scanning) return status("A scan is already running.", "warn");
      scanning = true;
      setBusy(true);
      const out = [];
      const cheap = [];
      const prog = $("#prog");
      prog.max = ids.length; prog.value = 0;
      try {
        for (const id of ids) {
          status(`${out.length + 1}/${ids.length}: reading item ${id}`);
          const page = await fetchItemPage(id);
          await sleep(DELAY_MS);
          const rows = await captureListings(id, (t) => status(t));
          const it = catalog.find((x) => x.id === id) || newItem({ id, name: page.item_name });
          const lows = rows.map((r) => r.price).filter((p) => Number.isFinite(p) && p > 0);
          Object.assign(it, { name: page.item_name, category: it.category || page.category, last_scanned: new Date().toISOString(), lowest: lows.length ? Math.min(...lows) : null, listings: rows.length });
          if (!catalog.some((x) => x.id === id)) catalog.push(it);
          it.usual = usualOf(page) ?? it.usual ?? null;
          const fresh = rows.filter((r) => Number.isFinite(r.price) && r.price > 0 && r.listed_at && Date.now() - Date.parse(r.listed_at) <= FRESH_MS);   // older than this is already sniped
          const cheapest = fresh.sort((a, b) => a.price - b.price)[0];
          if (cheapest) cheap.push({ id, name: it.name, r: cheapest, usual: it.usual, ratio: it.usual ? cheapest.price / it.usual : null, count: rows.length });
          out.push({ ...page, category: it.category, listings_window: "24 hours", captured_listings: rows.length, captured_at: new Date().toISOString(), listings: rows });
          prog.value = out.length;
          await sleep(DELAY_MS);
        }
        await save();
        selected.clear();
        renderCheap(cheap, out.length);
        render();
        const payload = { format: "msclassic-market-v3", source: location.hostname, window: "24 hours", window_seconds: WINDOW_SECONDS, captured_at: new Date().toISOString(), items: out };
        const listings = out.reduce((a, b) => a + b.listings.length, 0);
        try {
          const res = await sendToHub("/api/ingest", payload);
          status(`Saved to the hub: ${out.length} item(s), ${listings} listings (${res.saved.length} files).`, "ok");
          await uploadMissingIcons(out.map((o) => o.item_id).filter(Boolean));
          let sold = 0; for (const o of out) { try { status(`History: ${o.item_name}`); sold += await captureHistory(o.item_id); } catch { /* history is optional */ } }
          status(`Saved to the hub: ${out.length} item(s), ${listings} listings, ${sold} sales seen.`, "ok");
        } catch {
          const stamp = new Date().toISOString().replace(/[:.]/g, "-");
          download(out.length === 1 ? `cozy-${out[0].item_id}-${slug(out[0].item_name)}-24h-${stamp}.json` : `cozy-scan-${out.length}-items-24h-${stamp}.json`, JSON.stringify(payload, null, 2));
          status(`Hub not reachable, saved a file instead: ${listings} listings.`, "warn");
        }
      } catch (err) {
        status(`Stopped: ${err.message}. Items finished before this are kept.`, "bad");
        await save(); render();
      } finally {
        scanning = false;
        setBusy(false);
      }
    }
    onClick("#scan", "Scanning", () => runScan([...selected]));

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
      if (hubOn) { renderHuntHub(); return; }
      if (!hunt) { put($("#hResults"), ""); return; }
      const rules = hf.stats.filter((r) => r.stat), winMs = Number($("#hWin").value) * 1000, sort = $("#hSort").value;
      const lo = Number(hf.lvMin) || 0, hi = Number(hf.lvMax) || 0;
      const cutoff = Date.now() - winMs;
      const hits = [];
      let noStat = 0;
      for (const it of hunt.items) {
        if (Number.isFinite(it.lvl) && ((hi && it.lvl > hi) || (lo && it.lvl < lo))) continue;
        { const g = genderOfId(it.game_id ?? catalog.find((c) => c.id === it.id)?.game_id); if (g && (prefs.gender || "any") !== "any" && g !== prefs.gender) continue; }
        const maxSlots = Math.max(0, ...it.rows.map((x) => (Number.isFinite(x.slots) ? x.slots : 0)));   // the most slots any listing of this item has = its clean state
        for (const r of it.rows) {
          if (r.listed_at && Date.parse(r.listed_at) < cutoff) continue;
          if (hf.slots === "clean" ? r.slots !== maxSlots : hf.slots ? !(r.slots >= Number(hf.slots)) : false) continue;
          const vals = rules.map((x) => (r.stats ? r.stats[x.stat] : undefined));
          const ok = rules.map((x, i) => Number.isFinite(vals[i]) && vals[i] >= x.min);
          if (!vals.some(Number.isFinite)) { noStat++; continue; }
          if (!rules.length || (hf.match === "any" ? ok.some(Boolean) : ok.every(Boolean))) hits.push({ it, r, vals, total: vals.reduce((a, v) => a + (Number.isFinite(v) ? v : 0), 0) });
        }
      }
      if (sort === "price") hits.sort((a, b) => a.r.price - b.r.price);
      if (sort === "stat") hits.sort((a, b) => b.total - a.total || a.r.price - b.r.price);
      if (sort === "newest") hits.sort((a, b) => Date.parse(b.r.listed_at || 0) - Date.parse(a.r.listed_at || 0) || a.r.price - b.r.price);
      const label = (x) => STATS.find(([k]) => k === x.stat)?.[1] || x.stat;
      put($("#hResults"), hits.length ? hitTable(hits.slice(0, 100).map(({ it, r, vals }) => hitHtml({ name: it.name, lvl: it.lvl ?? "?", href: `https://cozy.markets/items/${it.id}`, r, line: h`${rules.map((x, i) => Number.isFinite(vals[i]) ? h`<span class="chip ${vals[i] >= x.min ? "good" : ""}">${label(x)} +${vals[i]}</span>` : "").filter(Boolean).flatMap((x, i) => (i ? [" ", x] : [x]))} ${r.slots ?? "?"} slots${r.qty > 1 ? " · ×" + r.qty : ""}` }))) : h`<div class="empty">No listing with ${rules.map((x) => `${(label(x))} ≥ +${x.min}`).join(hf.match === "any" ? " or " : " and ")} in the last ${winMs / 60000} min. Lower the numbers or widen the time.</div>`);
      const scannedWin = hunt.windowSec / 60;
      hs(`${hits.length} match(es) · ${hunt.items.length} items scanned (last ${scannedWin} min, ${ago(hunt.scannedAt)})${noStat ? ` · ${noStat} listings show none of these stats` : ""}${winMs / 60000 > scannedWin ? " · widen the scan window to see older listings: scan again" : ""}`, hits.length ? "ok" : "warn");
    }
    $("#hStop").addEventListener("click", () => { MSC.ctl.stopped = true; MSC.ctl.paused = false; $("#hStop").disabled = true; hs("Stopping: finishing the requests already sent…", "warn"); });
    $("#hAgain").addEventListener("click", () => {
      if (!hunt && !hubOn) return hs("Nothing scanned yet: press Scan these items first.", "warn");
      renderHunt();
    });
    for (const id of ["#hWin", "#hSort"]) $(id).addEventListener("change", renderHunt);

    $("#hGo").addEventListener("click", () => { lastRetry = () => $("#hGo").click(); });
    $("#hGo").addEventListener("click", async () => {
      const lists = huntParams();
      const windowSec = Number($("#hWin").value);
      const base = lists[0];
      const lo = Number(hf.lvMin) || 0, hi = Number(hf.lvMax) || 0;
      setBusy(true); MSC.ctl.stopped = false; $("#hGo").disabled = true; $("#hStop").disabled = false; $("#hGo").classList.add("fb-busy"); $("#hGo").setAttribute("aria-busy", "true");
      const hJob = {}, P = MSC.ui.pure;
      $("#hProg").classList.remove("hidden"); $("#hProg").removeAttribute("value");   // no total yet: moving bar
      hs(P.backendLabel({ action: "Asking cozy.markets which items match", target: "(item lists)" }));
      try {
        // 1) the lists, exactly as the site's own filters build them
        const found = new Map();
        let li = 0;
        for (const p of lists) { li++; for (const row of await listItems(p, (t) => hs(`List ${li}/${lists.length}: ${t}`))) found.set(row.id, row); }
        let items = [...found.values()].filter((x) => !(Number.isFinite(x.lvl) && ((hi && x.lvl > hi) || (lo && x.lvl < lo))));   // gender is applied below, once every item's game id is known
        // Gender: the game id of the item says who can wear it. Look it up for every item when it is not known yet (one small request each,
        // remembered), so a female top never slips through when you chose male.
        const want = prefs.gender || "any";
        if (want !== "any") {
          const gids = await getKey("msc.gid.v1", {});
          let n = 0;
          for (const x of items) {
            const c = catalog.find((q) => q.id === x.id);
            let gid = c?.game_id ?? gids[x.id];
            if (gid == null) { hs(`Checking who can wear it ${++n}: ${x.name}`); try { gid = (await itemDetail(x.id)).game_id; } catch { /* unknown stays unknown */ } }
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
          const rows = await captureListings(row.id, () => {}, windowSec);
          hunt.items.push({ id: row.id, name: row.name, game_id: row.game_id ?? null, lvl: row.lvl, sub: row.sub, cat: row.cat, usual: row.fm, rows, list: row });
          prog.value = ++done;
          { const inf = P.progressInfo({ done, total: items.length, startedAt: hT0 }); hs(`${P.backendLabel({ action: "Reading the listings of", count: items.length, noun: "items from cozy.markets" })}: ${row.name}\n${P.progressText(inf)}`); MSC.ui.progress(hJob, { done, total: items.length, label: `Hunt: reading listings, ${row.name}` }); }
        });

        // 3) save everything to the hub: scans (all listings), price points (the list's usual prices), item data, icons
        const stamp = new Date().toISOString();
        const label = windowSec >= 86400 ? `${windowSec / 3600} hours` : windowSec >= 3600 ? `${windowSec / 3600} hour${windowSec === 3600 ? "" : "s"}` : `${windowSec / 60} min`;
        let saved = "saved to the hub";
        hs(P.backendLabel({ action: "Saving", count: hunt.items.length, noun: "items with their listings to the hub" }));
        try {
          await sendToHub("/api/ingest", {
            format: "msclassic-market-v3", source: "cozy.markets", window: label, window_seconds: windowSec, captured_at: stamp, filter: { lists, max_level: hi || null },
            items: hunt.items.map((h) => ({ item_id: h.id, item_name: h.name, category: null, site_category: h.cat, site_sub: h.sub, level: h.lvl, listings: h.rows })),
          });
          await sendToHub("/api/price-points", {
            source: "cozy.markets", captured_at: stamp, context: { ...{ category: base.cat, sub: base.sub, job: base.job, crate: base.crate }, url: location.href, complete: !hf.name.trim() && !lo && !hi },
            points: hunt.items.map((h) => ({ id: h.id, name: h.name, usual: h.list.fm ?? null, listed: h.list.count ?? null, sold: h.list.sold ?? null, trend: h.list.trend7 != null ? Math.round(h.list.trend7 * 1000) / 10 : null, last_seen: h.list.last_at ? ago(new Date(h.list.last_at * 1000).toISOString()) : null, icon: `https://cozy.markets/api/icons/${h.id}.png` })),
          });
          // item data (base stats, level, ranges, game id) once per item per week
          const seen = await getKey("msc.detail.v1", {});
          const need = hunt.items.filter((h) => !seen[h.id] || Date.now() - seen[h.id] > 7 * 86400000);
          let n = 0;
          await pool(need, 4, async (h) => {
            hs(`${P.backendLabel({ action: "Reading item data for", count: need.length, noun: "items" })} (${++n} of ${need.length}): ${h.name}`);
            try { const d = await itemDetail(h.id); await sendToHub("/api/item-detail", d); seen[h.id] = Date.now(); } catch { /* next scan retries */ }
          });
          await setKey("msc.detail.v1", seen);
          // icons the hub does not have yet
          const missing = new Set((await MSC.need("cozy.markets")).list("icons").map((e) => e[0]));
          for (const h of hunt.items.filter((x) => missing.has(x.id))) {
            try {
              await gate();
              const blob = await (await siteFetch(`/api/icons/${h.id}.png`, { credentials: "same-origin" })).blob();
              const b64 = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(",")[1]); fr.readAsDataURL(blob); });
              await sendToHub(`/api/icons/${h.id}`, { data_base64: b64, source_url: `https://cozy.markets/api/icons/${h.id}.png` });
            } catch { /* icon is optional */ }
          }
        } catch (hubErr) { saved = `hub not reachable, not saved (${hubErr.message})`; }
        // the catalogue list in this panel learns the scanned items too
        for (const h of hunt.items) {
          const it = catalog.find((c) => c.id === h.id);
          if (it) { it.last_scanned = stamp; it.listings = h.rows.length; it.lowest = h.rows.length ? Math.min(...h.rows.map((r) => r.price)) : null; it.usual = h.usual ?? it.usual; }
        }
        await save(); render();
        renderHunt();
        $("#hStatus").textContent += ` · ${saved}`;
        MSC.ui.finish(hJob, `Hunt done: ${hunt.items.length} items read, ${saved}`, saved.startsWith("hub not") ? "warn" : "ok"); MSC.ui.flash($("#hResults"));
      } catch (err) {
        hs(`Stopped: ${err.message}`, "bad"); MSC.ui.finish(hJob, `Hunt stopped: ${err.message}`, "bad");
      } finally {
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
      setBusy(true);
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
        status(`${g.gaps.length} item(s) with missing data. Meowdb cards on file: ${g.cards}.`, g.gaps.length ? "warn" : "ok");
      } catch (err) { status(`Data gaps need the hub (${err.message}).`, "bad"); }
    });

    // ---- Quick scan (market sites): filter the catalogue by category, name, price and what is missing, tick rows, scan them or the list on screen ----
    const qf = () => (prefs.q ||= { cat: "All", name: "", min: "", max: "", missing: false, stale: false, fav: false });
    const quickRows = () => {
      const f = qf(), words = f.name.toLowerCase().split(",").map((x) => x.trim()).filter(Boolean), lo = Number(f.min) || 0, hi = Number(f.max) || Infinity;
      return catalog.filter((it) => (f.cat === "All" || it.category === f.cat)
        && (!words.length || words.some((w) => it.name.toLowerCase().includes(w)))
        && (!f.fav || it.favorite)
        && (!f.stale || freshClass(it) !== "fresh")
        && (!f.missing || !it.last_scanned || it.lowest == null || it.usual == null)
        && (!(lo || hi < Infinity) || (it.lowest != null && it.lowest >= lo && it.lowest <= hi)))
        .sort((a, b) => (a.category || "").localeCompare(b.category || "") || a.name.localeCompare(b.name));
    };
    function drawQuick() {
      const sel = $("#qCat"); if (!sel) return;
      const f = qf(), cats = ["All", ...CATEGORIES];
      if (sel.options.length !== cats.length) put(sel, cats.map((c) => h`<option value="${c}">${c}</option>`));
      sel.value = f.cat; if (root.activeElement !== $("#qName")) $("#qName").value = f.name;
      for (const [id, k] of [["#qMin", "min"], ["#qMax", "max"]]) if (root.activeElement !== $(id)) $(id).value = f[k];
      $("#qMissing").checked = f.missing; $("#qStale").checked = f.stale; $("#qFav").checked = f.fav;
      const rows = quickRows();
      put($("#qList"), rows.length ? rows.slice(0, 200).map((it) => h`<div class="item" role="listitem">
        <input type="checkbox" data-qsel="${it.id}" aria-label="Select ${it.name}" ?checked=${selected.has(it.id)}>
        <div style="min-width:0"><div class="name" title="${it.name}">${it.name}</div>
        <div class="meta"><span class="chip">${it.category}</span> ID ${it.id} · <span class="${freshClass(it)}">scanned ${ago(it.last_scanned)}</span>${it.lowest ? ` · low ${it.lowest.toLocaleString("en-US")}` : ""}${it.usual ? ` · usual ${it.usual.toLocaleString("en-US")}` : ""}</div></div></div>`) : h`<div class="empty">No item matches. Add items in the Items tab, or press “Scan what I am looking at”.</div>`);
      $("#qCount").textContent = `${rows.length} match${rows.length > 200 ? " (first 200 shown)" : ""}`;
      $("#qSel").textContent = `${selected.size} selected`;
      $("#qScan").textContent = selected.size ? `Scan ${selected.size} selected` : "Scan selected";
    }
    const qSet = (k, v) => { qf()[k] = v; savePrefs(); drawQuick(); };
    $("#qCat").addEventListener("change", (e) => qSet("cat", e.target.value));
    $("#qName").addEventListener("input", (e) => qSet("name", e.target.value));
    $("#qMin").addEventListener("input", (e) => qSet("min", e.target.value));
    $("#qMax").addEventListener("input", (e) => qSet("max", e.target.value));
    $("#qMissing").addEventListener("change", (e) => qSet("missing", e.target.checked));
    $("#qStale").addEventListener("change", (e) => qSet("stale", e.target.checked));
    $("#qFav").addEventListener("change", (e) => qSet("fav", e.target.checked));
    $("#qList").addEventListener("change", (e) => { const id = Number(e.target.dataset?.qsel); if (!id) return; e.target.checked ? selected.add(id) : selected.delete(id); render(); });
    $("#qAll").addEventListener("click", () => { quickRows().slice(0, 200).forEach((it) => selected.add(it.id)); render(); });
    $("#qNone").addEventListener("click", () => { selected.clear(); render(); });
    onClick("#qScan", "Scanning", () => runScan([...selected]));
    onClick("#qPage", "Adding and scanning", async () => {
      const items = itemsOnThisPage(); if (!items.length) return status("No item links on this page: open a list first.", "warn");
      await addIds(items.map((x) => x.id)); runScan(items.map((x) => x.id));
    });
    root.addEventListener("click", (e) => { const g = e.target.closest?.("[data-goto]"); if (g) showTab(g.dataset.goto); });

    // ---- meowdb: item card and crates ----
    const mwItemId = () => (location.pathname.match(/\/item-db\/(\d+)/) || [])[1] || "";
    async function drawMeow() {
      const id = mwItemId(); $("#mwState").textContent = id ? `Item page ${id} is open.` : "Open an item page (meowdb.com/msclassic/item-db/…) to read its card.";
      $("#mwCard").disabled = $("#mwHist").disabled = !id;
      const r = await MSC.hubCall("/api/crate-queue", "GET").catch(() => null), crates = r?.ok ? r.json.crates || [] : [];
      $("#mwCrates").textContent = r?.ok ? `${crates.filter((c) => c.complete).length} of ${crates.length} done` : "hub not reachable";
      put($("#mwList"), crates.map((c) => h`<div class="item" role="listitem"><div style="min-width:0"><div class="name">${c.crate}</div><div class="meta">${c.complete ? "done" : `${c.todo} item(s) still missing`}</div></div><button data-crate="${c.i}" title="Scan this crate (Shift: again, also the finished items)">Scan</button></div>`));
    }
    if (LAY.id === "meowdb") {
      $("#mwCard").addEventListener("click", () => $("#card").click());
      onClick("#mwHist", "Reading history", async () => { setBusy(true); try { const r = await MSC.fullHistory(); status(r ? `History filed: ${r.filed || 0} days.` : "History not filed: " + (MSC.fullHistory.lastError || "sign in to meowdb first"), r ? "ok" : "warn"); } finally { setBusy(false); } });
      onClick("#mwNext", "Scanning the crate", async () => { const r = await MSC.hubCall("/api/crate-queue", "GET"); const c = r.ok && r.json.crates.find((x) => !x.complete && x.todo > 0); if (c) await MSC.crateWalk(c.i, false); else status("Every crate is done.", "ok"); drawMeow(); });
      onClick("#mwAll", "Scanning the crates", async () => { await MSC.crateAll(); drawMeow(); });
      $("#mwRefresh").addEventListener("click", drawMeow);
      $("#mwList").addEventListener("click", async (e) => { const b = e.target.closest("[data-crate]"); if (b) { await MSC.crateWalk(Number(b.dataset.crate), e.shiftKey); drawMeow(); } });
      drawMeow();
    }

    // ---- readers without a page list (nexon, g2g, kerning, classicrank): last read, a Read now button ----
    const when = (ms) => (ms ? ago(new Date(ms).toISOString()) : "never");
    const SITE_PANES = {
      nexon: { title: "News reader (Classic World)", note: "Reads the public post feed, never the page around it. It runs by itself every 3 hours; Read now skips the wait.",
        async draw() { const st = (await getKey("msc.nexon.v2", null)) || { at: 0, seen: {} }, l = st.last, posts = Object.keys(st.seen || {}).filter((k) => k.startsWith("news-")).length, links = Object.keys(st.seen || {}).filter((k) => k.startsWith("general-post-")).length;
          return h`Last full run: ${when(st.at)}<br>Posts read: ${posts} news, ${links} linked posts${l ? h`<br>Last run: ${l.posts} posts and ${l.links} links, ${l.filed} new or changed, ${l.failed} failed (${when(l.at)})` : ""}`; },
        async run() { const st = await MSC.nexonRun?.(true); return st?.running ? "A read is already running." : "Read finished."; } },
      g2g: { title: "Meso price per 1k", note: "Open the Windia offer list on g2g.com; the cheapest price is read on its own once per page view.",
        async draw() { const r = await MSC.hubCall("/api/meso-prices", "GET"), rows = r?.ok ? r.json.latest || [] : [], pick = (c) => rows.filter((x) => x.currency === c).sort((a, b) => String(b.captured_at).localeCompare(String(a.captured_at)))[0];
          if (!r?.ok) return "The hub is not reachable.";
          const line = (c) => { const x = pick(c); return x ? `${c}: ${Number(x.per_1k).toLocaleString("en-US", { maximumFractionDigits: 6 })} per 1k mesos (${ago(x.captured_at)})` : `${c}: not read yet (switch g2g to ${c} and press Read now)`; };
          return h`${line("EUR")}<br>${line("USD")}`; },
        async run() { const v = await MSC.g2gRead?.(); return v ? `Saved ${v.per_1k} ${v.currency} per 1k.` : "No price on this page: open the Windia offer list."; } },
      kerning: { title: "Megaphone prices", note: "Open an item on kerning.gg; its Selling / Buying 7-day medians are saved by themselves.",
        async draw() { const st = await getKey("msc.kerning.v1", null), r = await MSC.hubCall("/api/megaphone", "GET"), items = r?.ok ? r.json.items || [] : null;
          return h`This tab: ${st ? `${st.reads} read(s), last ${when(st.at)} (${st.ok ? "saved" : "hub refused"})` : "nothing read yet"}<br>Hub: ${items ? `${items.length} items with a megaphone price, newest ${items[0] ? ago(items[0].captured_at) : "never"}` : "not reachable"}`; },
        run: null },
      classicrank: { title: "Worn amounts", note: "The fashion page is read once per page view. Change world or window on the site, or press Read now.",
        async draw() { const st = await getKey("msc.classicrank.v1", null); if (!st) return "Not read on this page yet.";
          const nums = st.result && typeof st.result === "object" ? Object.entries(st.result).filter(([, v]) => typeof v === "number").slice(0, 4).map(([k, v]) => `${k} ${v}`).join(", ") : "";
          return h`Last read ${when(st.at)}: ${st.ok ? "saved" : "the hub refused it"}${nums ? h`<br>${nums}` : ""}<br>${st.url}`; },
        async run() { const x = await MSC.classicrankRead?.(); return x?.r.ok ? "Worn amounts saved." : "The hub did not take the page."; } },
    };
    const sp = SITE_PANES[LAY.id];
    if (sp) {
      $("#siteTitle").textContent = sp.title; $("#siteNote").textContent = sp.note; $("#siteNow").hidden = !sp.run;
      const drawSite = async () => { try { put($("#siteBox"), await sp.draw()); } catch (e) { put($("#siteBox"), `Could not read the status: ${e.message}`); } };
      $("#siteRefresh").addEventListener("click", drawSite);
      $("#siteNow").addEventListener("click", async () => { $("#siteNow").disabled = true; status(`${LAY.label}: reading…`); try { const msg = await sp.run(); status(msg, /saved|finished/i.test(msg) ? "ok" : "warn"); } catch (e) { status(`Read failed: ${e.message}`, "bad"); } finally { $("#siteNow").disabled = false; drawSite(); } });
      drawSite(); setInterval(() => { if (!document.hidden) drawSite(); }, 15000);
    }

    // direct readers of this site: when each last ran and what it filed (LAY.readers in core.js; the state is in the extension's storage)
    if (LAY.readers?.length) {
      const drawReaders = async () => {
        const lines = [];
        for (const rd of LAY.readers) {
          const st = await getKey(rd.key, null);
          lines.push(st ? `${rd.label}: last run ${when(st.at)}, ${st.ok === false ? "the hub or the site refused it" : rd.sum(st)}` : `${rd.label}: not run yet`);
        }
        put($("#readerBox"), h`${lines.map((l) => h`<div>${l}</div>`)}`);
        $("#readerBox").hidden = false;
      };
      drawReaders(); setInterval(() => { if (!document.hidden) drawReaders(); }, 15000);
    }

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
