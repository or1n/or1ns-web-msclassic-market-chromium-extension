// MSClassic Market Export (cozy.markets and meso.watch). Runs in the page; it reads only what you open.
//  - Panel in a Shadow DOM (its CSS cannot clash with the site): dark / light / match browser, text size.
//  - Catalogue of item IDs with categories, favourites, last-scan time and last lowest price. Sort and filter.
//  - "Add items on this page" reads every item link on the list page you are viewing.
//  - Scan (24 h only) reads the listings API and each item page, one request at a time, 100 ms apart.
//    Results go to the local hub; if the hub is off, a file is downloaded instead.
//  - Learning: records which network calls the page makes and which clicks you make (no bodies, no cookies),
//    and "Capture page" saves the page HTML, scripts, styles and that log to the hub for later reading.
// Shop names and usernames are NOT exported.
(() => {
  const HUB = "http://127.0.0.1:8770";
  const MAX_PAGES = 200;
  const DELAY_MS = 100;
  const WINDOW_SECONDS = 86400;
  const CATALOG_KEY = "msc.catalog.v2";
  const PREFS_KEY = "msc.prefs.v1";
  const NET_KEY = "msc.net.v1";
  const NET_MAX = 800;
  const CATEGORIES = ["Claw", "Gloves", "Cape", "Earring", "Hat", "Overall", "Top", "Bottom", "Shoes", "Stars", "Scrolls", "Pet", "Cash", "Other"];
  const SEED = [
    { id: 85, name: "Earring LUK Scroll: Chaos", category: "Scrolls", favorite: false },
    { id: 91, name: "Earring LUK Scroll: Greater", category: "Scrolls", favorite: false },
    { id: 97, name: "Earring LUK Scroll: Intermediate", category: "Scrolls", favorite: false },
    { id: 699, name: "Steel Slain", category: "Claw", favorite: true },
    { id: 1296, name: "Brown China Pants", category: "Bottom", favorite: false },
  ];

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const slug = (s) => clean(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "item";
  const itemIdOf = (text) => {
    const m = /\/items\/(\d+)/.exec(text) || /^\s*(\d+)\s*$/.exec(text);
    return m ? Number(m[1]) : null;
  };
  const ago = (iso) => {
    if (!iso) return "never";
    const m = Math.floor((Date.now() - Date.parse(iso)) / 60000);
    if (m < 1) return "just now";
    if (m < 60) return `${m} min ago`;
    if (m < 1440) return `${Math.floor(m / 60)} h ago`;
    return `${Math.floor(m / 1440)} d ago`;
  };

  // Category guess from the name. You can always change it in the list.
  function guessCategory(name) {
    const n = name.toLowerCase();
    if (/\b(wolbi|icicle|kumbi|mokbi|tobi|steely|star)\b/.test(n)) return "Stars";
    if (/scroll/.test(n)) return "Scrolls";
    if (/claw|slain|cleave/.test(n)) return "Claw";
    if (/glove/.test(n)) return "Gloves";
    if (/cape|napoleon/.test(n)) return "Cape";
    if (/earring|pansy|emerald|maple leaf|skull|red-hearted/.test(n)) return "Earring";
    if (/hat|sonata/.test(n)) return "Hat";
    if (/overall/.test(n)) return "Overall";
    if (/pants|bottom/.test(n)) return "Bottom";
    if (/\btop\b|china top/.test(n)) return "Top";
    if (/shoe|goni/.test(n)) return "Shoes";
    if (/pet/.test(n)) return "Pet";
    if (/crate|cash|nx\b/.test(n)) return "Cash";
    return "Other";
  }

  // ---- item page: name, category and facts (works on the live page and on a fetched copy) ----
  // The site logo is also an h1 on the live page, so the name comes from the title first.
  function readItemPage(doc, id) {
    const cut = (t) => clean(t).replace(/\s*price\b.*$/i, "").replace(/\s*·.*$/, "").trim();
    const ogTitle = cut(doc.querySelector('meta[property="og:title"]')?.content);
    const titleTag = cut(doc.title);
    const mainH1 = clean(doc.querySelector("main h1")?.textContent).replace(/\s*price\b.*$/i, "").trim();
    const bad = (t) => !t || /cozy market/i.test(t);
    const name = [ogTitle, titleTag, mainH1].find((t) => !bad(t)) || `Item ${id}`;
    const facts = {};
    for (const div of doc.querySelectorAll("dl.pre-facts > div")) {
      const dt = clean(div.querySelector("dt")?.textContent);
      const dd = div.querySelector("dd");
      if (!dt || !dd) continue;
      const note = clean(dd.querySelector("small")?.textContent);
      facts[dt] = { value: clean(dd.textContent).replace(note, "").trim(), note: note || null };
    }
    const siteCat = clean(doc.querySelector(".pre-what")?.textContent) || null;
    return {
      item_id: id,
      item_name: name,
      site_category: siteCat,
      category: siteCat && /cash/i.test(siteCat) ? "Cash" : guessCategory(name),
      description: clean(doc.querySelector('meta[name="description"]')?.content) || null,
      canonical_url: doc.querySelector('link[rel="canonical"]')?.href || null,
      facts,
    };
  }

  async function fetchItemPage(id) {
    const resp = await fetch(`/items/${id}`, { credentials: "same-origin" });
    if (!resp.ok) throw new Error(`item page ${id}: HTTP ${resp.status}`);
    return readItemPage(new DOMParser().parseFromString(await resp.text(), "text/html"), id);
  }

  // "FM usual" from the item page facts, as a number of mesos (e.g. "~330,000 mesos" -> 330000).
  const usualOf = (page) => {
    const v = page && page.facts && page.facts["FM usual"] ? page.facts["FM usual"].value : "";
    const n = Number(String(v).replace(/[^0-9]/g, ""));
    return n > 0 ? n : null;
  };
  const fmt = (n) => (Number.isFinite(n) ? n.toLocaleString("en-US") : "n/a");
  const linkSig = () => [...document.querySelectorAll('a[href*="/items/"]')].map((a) => a.getAttribute("href")).join("|");
  function waitForChange(before, ms) {
    return new Promise((resolve) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        if (linkSig() !== before || Date.now() - t0 > ms) { clearInterval(iv); resolve(); }
      }, 150);
    });
  }
  // Walks the pager ("›") of the list you are viewing and returns every item id on it.
  async function walkListPages(onStatus) {
    const found = new Map();
    let pageNo = 1;
    for (;;) {
      for (const x of itemsOnThisPage()) if (!found.has(x.id)) found.set(x.id, x);
      onStatus(`Page ${pageNo}: ${found.size} items so far`);
      const next = [...document.querySelectorAll("button, a")].find((b) => /next page/i.test(b.getAttribute("aria-label") || "") || clean(b.textContent) === "›");
      if (!next || next.disabled || pageNo >= 200) break;
      const before = linkSig();
      next.click();
      await waitForChange(before, 4000);
      await sleep(DELAY_MS);
      pageNo++;
    }
    return [...found.values()];
  }

  // Item links on the list page you are viewing: { id, name }.
  function itemsOnThisPage() {
    const seen = new Map();
    for (const a of document.querySelectorAll('a[href*="/items/"]')) {
      const id = itemIdOf(a.getAttribute("href") || "");
      if (!id) continue;
      const name = clean(a.textContent) || clean(a.getAttribute("title")) || "";
      if (!seen.has(id) || (!seen.get(id) && name)) seen.set(id, name);
    }
    return [...seen].map(([id, name]) => ({ id, name }));
  }

  // ---- storage (per browser) ----
  async function getKey(key, fallback) {
    try { const got = await chrome.storage.local.get(key); if (got[key] !== undefined) return got[key]; } catch { /* blocked */ }
    return fallback;
  }
  async function setKey(key, value) {
    try { await chrome.storage.local.set({ [key]: value }); } catch { /* not saved */ }
  }
  const newItem = (x) => ({ id: x.id, name: x.name || `Item ${x.id}`, category: x.category || guessCategory(x.name || ""), favorite: !!x.favorite, last_scanned: x.last_scanned || null, lowest: x.lowest ?? null, listings: x.listings ?? null });

  // ---- listings ----
  const toRow = (row) => {
    const s = row.stats || {};
    return {
      price: row.price, qty: row.qty ?? 1,
      stats: Object.fromEntries(Object.entries(s).filter(([, v]) => typeof v === "number" && Number.isFinite(v))),
      watk: Number.isFinite(s.watk) ? s.watk : null,
      slots: Number.isFinite(s.slots) ? s.slots : null,
      max_slots: Number.isFinite(s.max_slots) ? s.max_slots : 7,
      sold: row.sold === true, confirmed: row.confirmed === true,
    };
  };
  async function captureListings(id, onStatus, windowSeconds = WINDOW_SECONDS) {
    const rows = [];
    let page = 1, pages = 1;
    do {
      onStatus(`${id}: listings page ${page}${pages > 1 ? " of " + pages : ""}`);
      const url = `/api/items/${id}/sightings?page=${page}&size=50&sort=price&dir=asc&within=${windowSeconds}&show=listed&group=1`;
      const resp = await fetch(url, { credentials: "same-origin" });
      if (!resp.ok) throw new Error(`item ${id}, page ${page}: HTTP ${resp.status}`);
      const json = await resp.json();
      for (const r of json.rows || []) rows.push(toRow(r));
      pages = Math.min(json.pages || 1, MAX_PAGES);
      page++;
      if (page <= pages) await sleep(DELAY_MS);
    } while (page <= pages);
    return rows;
  }

  function download(name, text) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  async function getHub(path) {
    const resp = await fetch(`${HUB}${path}`, { cache: "no-store" });
    if (!resp.ok) throw new Error(`hub answered HTTP ${resp.status}`);
    return resp.json();
  }

  async function sendToHub(path, body) {
    const resp = await fetch(`${HUB}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!resp.ok) throw new Error(`hub answered HTTP ${resp.status}`);
    return resp.json();
  }

  // ---- learning: network log and clicks ----
  let netBuffer = [];
  let netFlush = null;
  function recordNet(rec) {
    netBuffer.push(rec);
    if (netBuffer.length > NET_MAX) netBuffer = netBuffer.slice(-NET_MAX);
    clearTimeout(netFlush);
    netFlush = setTimeout(() => setKey(NET_KEY, netBuffer), 400);
  }
  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || !e.data.__msc) return;
    recordNet(e.data.rec);
  });
  document.addEventListener("click", (e) => {
    const el = e.target.closest && e.target.closest("a,button,[role=button],input,select,summary,li,td");
    if (!el || el.closest("#msc-panel-host")) return;
    recordNet({ type: "click", tag: el.tagName.toLowerCase(), text: clean(el.textContent).slice(0, 80), href: el.getAttribute("href") || null, page: location.pathname + location.search, at: Date.now() });
  }, true);

  // Network recorder runs in the page itself (MAIN world), so it sees the site's own calls.
  try {
    const s = document.createElement("script");
    s.src = chrome.runtime.getURL("inject.js");
    (document.documentElement || document.head).appendChild(s);
    s.remove();
  } catch { /* extension context gone */ }

  // ---- panel (Shadow DOM) ----
  const STYLE = `
    :host { all: initial; }
    .panel { --bg:#ffffff; --fg:#1b1f27; --muted:#5b6370; --panel:#f5f7fa; --line:#d7dce3; --accent:#2e7dd7; --accent-fg:#ffffff; --ok:#1f8a4c; --warn:#a46a00; --bad:#c23b3b; --star:#c48a00;
      position:fixed; right:12px; bottom:12px; z-index:2147483647; width:min(380px, calc(100vw - 24px)); max-height:78vh; display:flex; flex-direction:column;
      background:var(--bg); color:var(--fg); border:1px solid var(--line); border-radius:12px; box-shadow:0 10px 30px rgba(0,0,0,.25);
      font:13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; zoom:var(--scale,1); }
    @media (prefers-color-scheme: dark) { .panel.auto { --bg:#1d212a; --fg:#eef1f6; --muted:#a6afbd; --panel:#262c37; --line:#3a4150; --accent:#63a8ff; --accent-fg:#0b1220; --ok:#5fd38f; --warn:#f0c24a; --bad:#ff8585; --star:#f5c542; } }
    .panel.dark { --bg:#1d212a; --fg:#eef1f6; --muted:#a6afbd; --panel:#262c37; --line:#3a4150; --accent:#63a8ff; --accent-fg:#0b1220; --ok:#5fd38f; --warn:#f0c24a; --bad:#ff8585; --star:#f5c542; }
    .panel.light { --bg:#ffffff; --fg:#1b1f27; --muted:#5b6370; --panel:#f5f7fa; --line:#d7dce3; --accent:#2e7dd7; --accent-fg:#ffffff; --ok:#1f8a4c; --warn:#8a5a00; --bad:#b42323; --star:#b07800; }
    header { display:flex; align-items:center; gap:8px; padding:10px 12px; border-bottom:1px solid var(--line); }
    header h1 { font-size:14px; margin:0; flex:1; }
    header small { color:var(--muted); }
    .body { overflow:auto; padding:10px 12px; display:grid; gap:8px; }
    .row { display:flex; gap:6px; align-items:center; flex-wrap:wrap; }
    input[type=text], input[type=search], select { background:var(--panel); color:var(--fg); border:1px solid var(--line); border-radius:8px; padding:6px 8px; font:inherit; min-height:30px; box-sizing:border-box; }
    input[type=text], input[type=search] { flex:1; min-width:0; }
    button { background:var(--panel); color:var(--fg); border:1px solid var(--line); border-radius:8px; padding:5px 10px; font:inherit; min-height:30px; cursor:pointer; }
    button:hover { border-color:var(--accent); }
    button:focus-visible, input:focus-visible, select:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
    button.primary { background:var(--accent); color:var(--accent-fg); border-color:var(--accent); font-weight:700; }
    button:disabled { opacity:.5; cursor:not-allowed; }
    .list { max-height:38vh; overflow:auto; border:1px solid var(--line); border-radius:8px; }
    .item { display:grid; grid-template-columns:auto auto 1fr auto; gap:6px; align-items:center; padding:6px 8px; border-bottom:1px solid var(--line); }
    .item:last-child { border-bottom:0; }
    .item:hover { background:var(--panel); }
    .name { font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .meta { color:var(--muted); font-size:12px; }
    .star { background:none; border:0; padding:0; min-height:0; font-size:16px; color:var(--muted); }
    .star.on { color:var(--star); }
    .stale { color:var(--warn); } .fresh { color:var(--ok); } .never { color:var(--bad); }
    .chip { display:inline-block; font-size:11px; padding:1px 6px; border-radius:999px; background:var(--panel); border:1px solid var(--line); color:var(--muted); }
    .status { min-height:1.4em; font-size:12px; color:var(--muted); white-space:pre-wrap; }
    .status.ok { color:var(--ok); } .status.warn { color:var(--warn); } .status.bad { color:var(--bad); }
    progress { width:100%; height:6px; accent-color:var(--accent); }
    .hidden { display:none !important; }
    .empty { color:var(--muted); padding:12px; text-align:center; }
    @media (prefers-reduced-motion: reduce) { * { transition:none !important; animation:none !important; } }
  `;

  async function initPanel() {
    let catalog = (await getKey(CATALOG_KEY, null)) || SEED.map(newItem);
    const prefs = await getKey(PREFS_KEY, { theme: "auto", scale: 1, sort: "name", filter: "All", favsOnly: false });
    const selected = new Set();

    // The hub is the shared database: pull items it already knows, so the list is the same everywhere.
    let hubOn = false;
    try {
      const r = await getHub("/api/items?limit=1000");
      hubOn = true;
      for (const h of r.items) {
        if (!catalog.some((c) => c.id === h.id)) catalog.push(newItem({ id: h.id, name: h.name, category: h.category, favorite: !!h.favorite, last_scanned: h.last_scanned, lowest: h.lowest, listings: h.listings }));
      }
      await setKey(CATALOG_KEY, catalog);
    } catch { /* hub off: the local list is used */ }

    const host = document.createElement("div");
    host.id = "msc-panel-host";
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${STYLE}</style>
      <div class="panel ${prefs.theme}" style="--scale:${prefs.scale}">
        <header>
          <h1>MSClassic Market Export <small id="ver"></small></h1>
          <button id="theme" title="Theme: match browser, dark or light" aria-label="Change theme">◐</button>
          <select id="scale" title="Text size" aria-label="Text size">
            <option value="0.9">A−</option><option value="1">A</option><option value="1.15">A+</option><option value="1.3">A++</option>
          </select>
          <button id="min" title="Minimise" aria-label="Minimise panel">–</button>
        </header>
        <div class="body" id="body">
          <div class="row">
            <input id="q" type="search" placeholder="Type a name, ID or URL to add…" aria-label="Add item by name, ID or URL">
            <button id="add" class="primary">Add</button>
          </div>
          <div class="row">
            <button id="pageAdd" title="Add every item link on this page">+ Items on this page</button>
            <button id="listAll" title="Walk every page of this list (pager) and add all items with their usual price">Scan all pages of this list</button>
            <span class="meta" id="pageCount"></span>
          </div>
          <div class="row">
            <select id="cat" aria-label="Filter by category"></select>
            <select id="sort" aria-label="Sort">
              <option value="name">Name A–Z</option>
              <option value="stale">Oldest scan first</option>
              <option value="recent">Newest scan first</option>
              <option value="price">Lowest price</option>
              <option value="category">Category</option>
            </select>
            <label class="meta"><input type="checkbox" id="favs"> ★ only</label>
          </div>
          <div class="row">
            <button id="all">Select shown</button>
            <button id="none">Clear</button>
            <button id="staleSel" title="Select items not scanned in the last 24 hours">Select stale (24 h)</button>
          </div>
          <section class="filter" aria-label="Filtered scan of this list">
            <div class="row"><b>Filtered scan of this list</b></div>
            <div class="row">
              <select id="fWin" aria-label="Time window">
                <option value="1800">Last 30 min</option>
                <option value="3600" selected>Last 1 h</option>
                <option value="86400">Last 24 h</option>
              </select>
              <select id="fStat" aria-label="Stat to check">
                <option value="luk">LUK</option>
                <option value="dex">DEX</option>
                <option value="str">STR</option>
                <option value="watk">W.ATT</option>
                <option value="crit_dmg">Crit damage</option>
                <option value="crit_rate">Crit rate</option>
              </select>
              <input id="fMin" type="number" min="0" step="1" value="1" aria-label="Minimum value">
            </div>
            <div class="row">
              <select id="fSort" aria-label="Sort results">
                <option value="price">Cheapest first</option>
                <option value="stat">Highest stat first</option>
                <option value="newest">Newest first</option>
              </select>
              <button id="fGo" class="primary">Scan with filter</button>
            </div>
            <div class="status" id="fStatus" role="status"></div>
            <div class="list" id="fResults"></div>
          </section>
          <div class="status" id="alerts-box" role="status" style="white-space:pre-wrap"></div>
          <div class="list" id="list" role="list"></div>
          <div class="row">
            <button id="scan" class="primary">Scan selected</button>
            <button id="capture" title="Save this page and what the site calls, for learning">Capture page</button>
          </div>
          <div class="row">
            <button id="card" title="On a meowdb item page: save its item card (stats, requirements) for the planner">Read item card</button>
            <button id="alerts" title="Ask the hub which listings match your per-stat rules">Check alerts</button>
            <button id="gaps" title="What data is still missing for your items">Data gaps</button>
          </div>
          <progress id="prog" value="0" max="1" class="hidden"></progress>
          <div class="status" id="status" role="status" aria-live="polite"></div>
        </div>
      </div>`;
    document.documentElement.appendChild(host);
    const $ = (sel) => root.querySelector(sel);
    const status = (text, kind = "") => { const s = $("#status"); s.textContent = text; s.className = "status " + kind; };
    $("#ver").textContent = `v${chrome.runtime.getManifest().version} · hub ${hubOn ? "on" : "off"}`;
    $("#scale").value = String(prefs.scale);

    const save = async () => {
      await setKey(CATALOG_KEY, catalog);
      try { await sendToHub("/api/catalog", { items: catalog.map((x) => ({ id: x.id, name: x.name, category: x.category, favorite: x.favorite, last_scanned: x.last_scanned, lowest: x.lowest, listings: x.listings, usual: x.usual ?? null, crate: x.crate ?? null, source: location.hostname })) }); } catch { /* hub off: kept locally */ }
    };
    const savePrefs = () => setKey(PREFS_KEY, prefs);

    // Theme cycles: match browser → dark → light.
    $("#theme").addEventListener("click", () => {
      prefs.theme = prefs.theme === "auto" ? "dark" : prefs.theme === "dark" ? "light" : "auto";
      root.querySelector(".panel").className = `panel ${prefs.theme}`;
      savePrefs();
      status(`Theme: ${prefs.theme === "auto" ? "match browser" : prefs.theme}`);
    });
    $("#scale").addEventListener("change", (e) => {
      prefs.scale = Number(e.target.value);
      root.querySelector(".panel").style.setProperty("--scale", String(prefs.scale));
      savePrefs();
    });
    $("#min").addEventListener("click", () => {
      const b = $("#body");
      b.classList.toggle("hidden");
    });

    // Categories filter, sorting and the list.
    function fillCats() {
      const used = new Set(catalog.map((x) => x.category));
      const opts = ["All", ...CATEGORIES.filter((c) => used.has(c) || c === "Other")];
      $("#cat").innerHTML = opts.map((c) => `<option ${c === prefs.filter ? "selected" : ""}>${esc(c)}</option>`).join("");
    }
    $("#sort").value = prefs.sort;
    $("#favs").checked = prefs.favsOnly;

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

    function shown() {
      return sorted(catalog.filter((it) => (prefs.filter === "All" || it.category === prefs.filter) && (!prefs.favsOnly || it.favorite)));
    }

    function freshClass(it) {
      if (!it.last_scanned) return "never";
      return Date.now() - Date.parse(it.last_scanned) < 86400000 ? "fresh" : "stale";
    }

    function render() {
      const rows = shown();
      $("#list").innerHTML = rows.length ? rows.map((it) => `
        <div class="item" role="listitem" data-id="${it.id}">
          <input type="checkbox" data-sel="${it.id}" aria-label="Select ${esc(it.name)}" ${selected.has(it.id) ? "checked" : ""}>
          <button class="star ${it.favorite ? "on" : ""}" data-fav="${it.id}" title="Favourite" aria-label="Favourite">★</button>
          <div style="min-width:0">
            <div class="name" title="${esc(it.name)}">${esc(it.name)}</div>
            <div class="meta"><span class="chip">${esc(it.category)}</span> ID ${it.id} · <span class="${freshClass(it)}">scanned ${esc(ago(it.last_scanned))}</span>${it.lowest ? ` · low ${it.lowest.toLocaleString("en-US")}` : ""}</div>
          </div>
          <div class="row" style="gap:4px">
            <select data-cat="${it.id}" aria-label="Category for ${esc(it.name)}">${CATEGORIES.map((c) => `<option ${c === it.category ? "selected" : ""}>${c}</option>`).join("")}</select>
            <button data-del="${it.id}" title="Remove from list" aria-label="Remove ${esc(it.name)}">×</button>
          </div>
        </div>`).join("") : `<div class="empty">Nothing here yet. Open an item list on cozy.markets and press “+ Items on this page”, or type an ID.</div>`;
      $("#pageCount").textContent = `${itemsOnThisPage().length} item links on this page`;
      $("#scan").textContent = selected.size ? `Scan ${selected.size} selected` : "Scan selected";
      fillCats();
    }

    $("#cat").addEventListener("change", (e) => { prefs.filter = e.target.value; savePrefs(); render(); });
    $("#sort").addEventListener("change", (e) => { prefs.sort = e.target.value; savePrefs(); render(); });
    $("#favs").addEventListener("change", (e) => { prefs.favsOnly = e.target.checked; savePrefs(); render(); });

    $("#list").addEventListener("click", async (e) => {
      const fav = e.target.closest("[data-fav]");
      const del = e.target.closest("[data-del]");
      if (fav) { const it = catalog.find((x) => x.id === Number(fav.dataset.fav)); it.favorite = !it.favorite; await save(); render(); }
      else if (del) {
        const id = Number(del.dataset.del);
        catalog = catalog.filter((x) => x.id !== id); selected.delete(id);
        await save(); render(); status("Removed from the list.");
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
      return added;
    }

    $("#add").addEventListener("click", async () => {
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

    $("#pageAdd").addEventListener("click", async () => {
      const items = itemsOnThisPage();
      if (!items.length) return status("No item links on this page.", "warn");
      const n = await addIds(items.map((x) => x.id));
      status(`Added ${n} new item(s) from this page (${items.length} links found).`, n ? "ok" : "");
    });

    $("#listAll").addEventListener("click", async () => {
      const u = new URL(location.href);
      const cat = u.searchParams.get("cat") || "";
      const crate = u.searchParams.get("crate") || "";
      setBusy(true);
      try {
        const links = await walkListPages((t) => status(t));
        const isCash = /cash/i.test(cat);
        let n = 0;
        for (const x of links) {
          status(`Reading usual price ${n + 1}/${links.length}: ${x.name || x.id}`);
          let page = null;
          try { page = await fetchItemPage(x.id); } catch { /* keep the id; the next scan reads it */ }
          const it = catalog.find((c) => c.id === x.id) || newItem({ id: x.id, name: page ? page.item_name : x.name });
          if (page) { it.name = page.item_name; it.usual = usualOf(page); it.category = isCash ? "Cash" : it.category; }
          if (crate) it.crate = crate;
          if (!catalog.some((c) => c.id === x.id)) catalog.push(it);
          n++;
          await sleep(DELAY_MS);
        }
        await save(); render();
        status(`Done: ${n} items from ${links.length ? "this list" : "no list"}${crate ? " (crate " + crate + ")" : ""}. Usual prices are stored; listings were not read.`, "ok");
      } catch (err) {
        status(`Stopped: ${err.message}`, "bad");
      } finally { setBusy(false); }
    });
    $("#all").addEventListener("click", () => { shown().forEach((it) => selected.add(it.id)); render(); });
    $("#none").addEventListener("click", () => { selected.clear(); render(); });
    $("#staleSel").addEventListener("click", () => {
      catalog.filter((it) => freshClass(it) !== "fresh").forEach((it) => selected.add(it.id));
      render(); status(`${selected.size} item(s) not scanned in the last 24 hours selected.`);
    });

    // Scan: name and category from the item page, listings for the last 24 h, then the hub.
    function setBusy(busy) {
      $("#scan").disabled = busy; $("#capture").disabled = busy; $("#prog").classList.toggle("hidden", !busy);
    }
    $("#scan").addEventListener("click", async () => {
      const ids = [...selected];
      if (!ids.length) return status("Tick at least one item first.", "warn");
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
          if (it.usual && lows.length && Math.min(...lows) < it.usual * 0.7) cheap.push(`${it.name}: ${fmt(Math.min(...lows))} (usual ${fmt(it.usual)})`);
          out.push({ ...page, category: it.category, listings_window: "24 hours", captured_listings: rows.length, captured_at: new Date().toISOString(), listings: rows });
          prog.value = out.length;
          await sleep(DELAY_MS);
        }
        await save();
        selected.clear();
        $("#alerts").textContent = cheap.length ? ["Cheap now (under 70% of usual):", ...cheap].join("\n") : "";
        $("#alerts").className = cheap.length ? "status ok" : "status";
        render();
        const payload = { format: "msclassic-market-v3", source: location.hostname, window: "24 hours", window_seconds: WINDOW_SECONDS, captured_at: new Date().toISOString(), items: out };
        const listings = out.reduce((a, b) => a + b.listings.length, 0);
        try {
          const res = await sendToHub("/api/ingest", payload);
          status(`Saved to the hub: ${out.length} item(s), ${listings} listings (${res.saved.length} files).`, "ok");
        } catch (hubErr) {
          const stamp = new Date().toISOString().replace(/[:.]/g, "-");
          download(out.length === 1 ? `cozy-${out[0].item_id}-${slug(out[0].item_name)}-24h-${stamp}.json` : `cozy-scan-${out.length}-items-24h-${stamp}.json`, JSON.stringify(payload, null, 2));
          status(`Hub not reachable, saved a file instead: ${listings} listings.`, "warn");
        }
      } catch (err) {
        status(`Stopped: ${err.message}. Items finished before this are kept.`, "bad");
        await save(); render();
      } finally {
        setBusy(false);
      }
    });

    // Learning: save this page (HTML, scripts, styles) and the network and click log to the hub.
    $("#capture").addEventListener("click", async () => {
      setBusy(true);
      try {
        const resources = [
          ...[...document.scripts].map((s) => ({ kind: "script", src: s.src || null, inline: s.src ? null : s.textContent.length })),
          ...[...document.querySelectorAll('link[rel="stylesheet"],link[rel="modulepreload"],link[rel="preload"]')].map((l) => ({ kind: l.rel, href: l.href })),
        ];
        const net = await getKey(NET_KEY, netBuffer);
        const res = await sendToHub("/api/research/capture", {
          site: location.hostname, url: location.href, title: document.title, reason: "manual",
          html: "<!doctype html>\n" + document.documentElement.outerHTML, net, resources,
        });
        status(`Captured this page for learning: ${res.saved}`, "ok");
      } catch (err) {
        status(`Could not save the capture (${err.message}). Start the hub first.`, "bad");
      } finally {
        setBusy(false);
      }
    });

    // Filtered scan: walks this list, reads every item's listings for the chosen window, keeps the listings
    // whose chosen stat is at least the minimum. A listing without that stat is counted, never guessed.
    $("#fGo").addEventListener("click", async () => {
      const windowSec = Number($("#fWin").value);
      const stat = $("#fStat").value;
      const min = Number($("#fMin").value) || 0;
      const sort = $("#fSort").value;
      const fs = (t, k) => { $("#fStatus").textContent = t; $("#fStatus").className = "status " + (k || ""); };
      setBusy(true);
      try {
        const ids = await walkListPages((t) => fs(t));
        const hits = [];
        let noStat = 0, scanned = 0;
        for (const x of ids) {
          scanned++;
          fs(`Scanning ${scanned}/${ids.length}: item ${x.id} (last ${windowSec / 60} min)`);
          const rows = await captureListings(x.id, () => {}, windowSec);
          for (const r of rows) {
            const v = r.stats && Number.isFinite(r.stats[stat]) ? r.stats[stat] : null;
            if (v === null) { noStat++; continue; }
            if (v >= min) hits.push({ item_id: x.id, price: r.price, stat, value: v, slots: r.slots, listed_at: r.listed_at || null, stats: r.stats });
          }
          await sleep(DELAY_MS);
        }
        // Names only for the items that matched (from their own item pages, never link text).
        const names = new Map();
        for (const id of [...new Set(hits.map((h) => h.item_id))]) {
          try { names.set(id, (await fetchItemPage(id)).item_name); } catch { names.set(id, `Item ${id}`); }
          await sleep(DELAY_MS);
        }
        for (const h of hits) h.item = names.get(h.item_id);
        if (sort === "price") hits.sort((a, b) => a.price - b.price);
        if (sort === "stat") hits.sort((a, b) => b.value - a.value || a.price - b.price);
        if (sort === "newest") hits.sort((a, b) => Date.parse(b.listed_at || 0) - Date.parse(a.listed_at || 0) || a.price - b.price);
        $("#fResults").innerHTML = hits.length ? hits.slice(0, 200).map((h) => `
          <div class="item" role="listitem">
            <span></span><span></span>
            <div style="min-width:0"><div class="name">${esc(h.item)}</div>
              <div class="meta">${h.price.toLocaleString("en-US")} · ${esc(stat)} +${h.value} · ${h.slots ?? "?"} slots${h.listed_at ? " · listed " + esc(ago(h.listed_at)) : ""}</div></div>
            <a href="https://cozy.markets/items/${h.item_id}" style="color:var(--accent)">open</a>
          </div>`).join("") : `<div class="empty">No listings matched. Try a lower minimum or a longer window.</div>`;
        const payload = { format: "msclassic-market-v3", source: "cozy.markets", window: `filter: last ${windowSec / 60} min`, window_seconds: windowSec, captured_at: new Date().toISOString(), filter: { stat, min, sort, list_url: location.href }, items: [...new Set(hits.map((h) => h.item_id))].map((id) => ({ item_id: id, item_name: names.get(id), listings: hits.filter((h) => h.item_id === id).map((h) => ({ price: h.price, slots: h.slots, stats: h.stats, listed_at: h.listed_at })) })) };
        let saved = "not saved";
        try { await sendToHub("/api/ingest", payload); saved = "saved to the hub"; } catch { saved = "hub not reachable, not saved"; }
        fs(`${hits.length} match(es) for ${stat} ≥ ${min} in the last ${windowSec / 60} min (${scanned} items). ${noStat} listings had no ${stat} value: ${noStat ? "the stat is missing in the data" : "none"}. ${saved}.`, hits.length ? "ok" : "warn");
      } catch (err) {
        fs(`Stopped: ${err.message}`, "bad");
      } finally { setBusy(false); }
    });

    // meowdb item card: read the page you have open and send it to the hub (no fetching from meowdb).
    $("#card").addEventListener("click", async () => {
      if (!/meowdb.com$/.test(location.hostname)) return status("Open a meowdb item page first (meowdb.com/msclassic/item-db/…).", "warn");
      setBusy(true);
      try {
        const res = await sendToHub("/api/meowdb/card", { html: "<!doctype html>\n" + document.documentElement.outerHTML, url: location.href });
        status(`Saved item card ${res.item_id} (${res.name}). Still missing: ${res.missing.length ? res.missing.join(", ") : "nothing"}.`, res.missing.length ? "warn" : "ok");
      } catch (err) {
        status(`Could not save the card (${err.message}). Start the hub first.`, "bad");
      } finally { setBusy(false); }
    });
    $("#alerts").addEventListener("click", async () => {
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
    $("#gaps").addEventListener("click", async () => {
      try {
        const g = await getHub("/api/data-gaps");
        $("#alerts-box").textContent = g.gaps.length
          ? g.gaps.slice(0, 15).map((x) => `${x.name} (${x.item_id}): ${x.missing.join("; ")}`).join("\n")
          : "No gaps for your list.";
        status(`${g.gaps.length} item(s) with missing data. Meowdb cards on file: ${g.cards}.`, g.gaps.length ? "warn" : "ok");
      } catch (err) { status(`Data gaps need the hub (${err.message}).`, "bad"); }
    });

    render();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initPanel);
  else initPanel();
})();
