// MSClassic extension: the panel's look (STYLE) and its markup, split from panel.js; no change in what they do.
(() => {
  const MSC = globalThis.MSC;
  if (!MSC) return;
  const { h } = MSC;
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
  // the panel's HTML for the saved preferences (theme, mini)
  const markup = (prefs) => h`<style>${STYLE}</style>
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
                <div class="row"><label class="field grow">Saved <select id="hSaved" aria-label="Saved filters from the hub"><option value="">Saved filters…</option></select></label> <button type="button" id="hSaveAs" class="mini" title="Save these stats as a named filter on the hub (also shown in Sin Builder and Market)">Save as</button></div>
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
      </div>`;
  MSC.panelView = { STYLE, markup };
})();
