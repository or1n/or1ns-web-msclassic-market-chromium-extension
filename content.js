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
  // On the local apps (127.0.0.1 / localhost) the extension only marks the page, so an app can tell it is installed.
  if (location.hostname === "127.0.0.1" || location.hostname === "localhost") {
    const version = chrome.runtime.getManifest().version;
    document.documentElement.dataset.mscExtension = version;
    window.addEventListener("message", (e) => {
      if (e.source === window && e.data && e.data.type === "msc:ping") window.postMessage({ type: "msc:pong", version }, "*");
    });
    return;
  }
  const HUB = "http://127.0.0.1:8770";
  const MAX_PAGES = 200;
  const DELAY_MS = 200;   // cozy.markets answered 429 at 100 ms with 4 parallel; 200 ms with 2 parallel and back-off on 429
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
  // One shared gate keeps every request to the site at least DELAY_MS apart, however many run at once.
  // ---- live console: everything the extension does, as it happens (open it with the MSC console button) ----
  const LOGS = [];
  let conHost = null, conRoot = null, conOpenState = false;
  function log(level, msg) {
    const e = { t: new Date(), level, msg: String(msg).slice(0, 400) };
    LOGS.push(e); if (LOGS.length > 600) LOGS.shift();
    try { (level === "error" ? console.error : console.log)("[MSClassic]", e.msg); } catch { /* ignore */ }
    paintConsole();
    if (level === "error") openConsole(true);
  }
  document.addEventListener("msc-log", (ev) => { try { log(ev.detail?.level || "info", ev.detail?.msg || ""); } catch { /* ignore */ } });
  function ensureConsole() {
    if (conHost || !document.documentElement) return;
    conHost = document.createElement("div"); conHost.id = "msc-console-host";
    conRoot = conHost.attachShadow({ mode: "open" });
    conRoot.innerHTML = `<style>
      .wrap{position:fixed;left:12px;bottom:12px;z-index:2147483646;font:12px/1.4 ui-monospace,Consolas,monospace;color:#e6e3de}
      button{font:inherit;background:#2a2e33;color:#e6e3de;border:1px solid #4a525c;border-radius:6px;padding:3px 9px;cursor:pointer}
      button:hover{border-color:#f0952e}
      #pn{width:min(560px,92vw);background:#15181a;border:1px solid #4a525c;border-radius:8px;margin-bottom:6px;box-shadow:0 8px 24px #0009}
      .bar{display:flex;gap:6px;align-items:center;padding:6px;border-bottom:1px solid #3a4048;flex-wrap:wrap}.bar b{margin-right:auto}
      pre{margin:0;padding:8px;height:230px;overflow:auto;white-space:pre-wrap;word-break:break-word}
      .info{color:#cfd3d8}.ok{color:#7ee787}.warn{color:#e3b341}.error{color:#ff8b82}.dim{color:#8b949e}
    </style><div class="wrap"><div id="pn" hidden><div class="bar"><b>MSClassic console</b><span id="st" class="dim"></span><button id="pz">Pause</button><button id="sp">Stop</button><button id="cp">Copy</button><button id="cl">Clear</button><button id="x" aria-label="Close">×</button></div><pre id="lg"></pre></div><button id="tg">MSC console (0)</button></div>`;
    document.documentElement.appendChild(conHost);
    conRoot.getElementById("tg").onclick = () => openConsole(!conOpenState);
    conRoot.getElementById("x").onclick = () => openConsole(false);
    conRoot.getElementById("cl").onclick = () => { LOGS.length = 0; paintConsole(); };
    conRoot.getElementById("cp").onclick = () => { navigator.clipboard?.writeText(LOGS.map(fmtLine).join(String.fromCharCode(10))); log("info", "copied the log to the clipboard"); };
    conRoot.getElementById("pz").onclick = () => { ctl.paused = !ctl.paused; log("warn", ctl.paused ? "paused by you" : "resumed"); };
    conRoot.getElementById("sp").onclick = () => { ctl.stopped = true; ctl.paused = false; log("warn", "stop requested: what was read so far is kept"); };
  }
  const fmtLine = (e) => `${e.t.toLocaleTimeString("en-GB")} ${e.level.toUpperCase().padEnd(5)} ${e.msg}`;
  function openConsole(on) { ensureConsole(); if (!conRoot) return; conOpenState = !!on; conRoot.getElementById("pn").hidden = !on; paintConsole(); }
  function paintConsole() {
    ensureConsole(); if (!conRoot) return;
    conRoot.getElementById("tg").textContent = `MSC console (${LOGS.length})`;
    conRoot.getElementById("pz").textContent = ctl.paused ? "Resume" : "Pause";
    if (!conOpenState) return;
    const lg = conRoot.getElementById("lg"), atEnd = lg.scrollTop + lg.clientHeight >= lg.scrollHeight - 30;
    lg.innerHTML = LOGS.slice(-250).map((e) => `<div class="${e.level}">${fmtLine(e).replace(/[&<>]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[ch]))}</div>`).join("");
    if (atEnd) lg.scrollTop = lg.scrollHeight;
    conRoot.getElementById("st").textContent = ctl.stopped ? "stopping" : ctl.paused ? "paused" : "";
  }
  // Pause / resume / stop for a running job: what was read so far is always kept and saved.
  const ctl = { paused: false, stopped: false };
  async function checkpoint() { while (ctl.paused && !ctl.stopped) await sleep(300); return ctl.stopped; }
  let nextSlot = 0;
  let extraDelay = 0;
  const rateLimit = { hits: 0, lastAt: null, waitedMs: 0 };
  const noticeRate = (waitMs, url) => { rateLimit.hits++; rateLimit.lastAt = new Date().toISOString(); rateLimit.waitedMs += waitMs; try { banner(`MSClassic: the site asked us to slow down (429, #${rateLimit.hits}). Waiting ${Math.round(waitMs / 1000)} s, then continuing slower.`, { kind: "warn" }); } catch { /* banner not ready */ } try { sendToHub("/api/rate-limits", { host: location.hostname, path: String(url).split("?")[0], wait_ms: waitMs, at: rateLimit.lastAt }); } catch { /* hub off */ } };          // grows after a 429 (too many requests), shrinks again while all is well
  // While any scan runs (panel or app job) a small bar offers Pause and Stop; it goes away when the reading is idle.
  let barTimer = null, jobBanner = false;
  function touchBar() {
    if (jobBanner) return;
    try { banner(ctl.paused ? "MSClassic: paused" : "MSClassic: reading the site…", { actions: [{ label: ctl.paused ? "Resume" : "Pause", run: () => { ctl.paused = !ctl.paused; touchBar(); } }, { label: "Stop and keep what was read", run: () => { ctl.stopped = true; ctl.paused = false; hideBanner(); } }] }); } catch { /* banner not ready */ }
    clearTimeout(barTimer);
    barTimer = setTimeout(() => { if (!ctl.paused) { try { hideBanner(); } catch { /* ignore */ } ctl.stopped = false; } }, 4000);
  }
  async function gate() {
    touchBar();
    const now = Date.now();
    const wait = Math.max(0, nextSlot - now);
    nextSlot = Math.max(now, nextSlot) + DELAY_MS + extraDelay;
    if (wait) await sleep(wait);
  }
  // A polite GET: honours Retry-After on 429/503, backs off exponentially, and slows every later request down a little.
  async function getJson(url, tries = 6) {
    let backoff = 2000;
    for (let attempt = 1; ; attempt++) {
      await gate();
      const t0 = performance.now();
      let resp;
      try { resp = await fetch(url, { credentials: "same-origin" }); }
      catch (e) {
        // the request never got an answer (site down, blocked, offline, or a challenge page): say so, wait and try again
        log("error", `GET ${url.split("?")[0]} got no answer (${e.message}). Page title: "${document.title}", online: ${navigator.onLine}, attempt ${attempt} of ${tries}`);
        if (attempt < tries) { await sleep(Math.min(3000 * attempt, 12000)); continue; }
        throw new Error(`${location.hostname} did not answer (network error or blocked). Open ${location.origin} in this tab and check it loads, then try again.`);
      }
      log(resp.ok ? "info" : "warn", `GET ${url.split("?")[0]} -> ${resp.status} (${Math.round(performance.now() - t0)} ms)`);
      if (resp.ok) { extraDelay = Math.max(0, extraDelay - 5); return resp.json(); }
      if ((resp.status === 429 || resp.status === 503) && attempt < tries) {
        const ra = Number(resp.headers.get("retry-after"));
        const wait = Number.isFinite(ra) && ra > 0 ? ra * 1000 : backoff;
        extraDelay = Math.min(1500, extraDelay + 150);
        noticeRate(wait, url);
        log("warn", `site said slow down (${resp.status}): waiting ${Math.round(wait / 1000)} s, attempt ${attempt} of ${tries}`);
        backoff = Math.min(backoff * 2, 60000);
        await sleep(wait + Math.random() * 500);
        continue;
      }
      throw new Error(`${url.split("?")[0]}: HTTP ${resp.status}`);
    }
  }

  // One listing as the site's API gives it: price each (unit_price), when it was listed (at), every stat shown.
  const toRow = (row) => {
    const s = row.stats || {};
    return {
      price: Number.isFinite(row.unit_price) ? row.unit_price : row.price,
      qty: row.qty ?? 1, stock: row.stock ?? null,
      listed_at: Number.isFinite(row.at) ? new Date(row.at * 1000).toISOString() : null,
      vs_fm: Number.isFinite(row.vs_fm) ? row.vs_fm : null,
      channel: row.channel ?? null, room: row.fm_room ?? null,
      shop: row.shop ?? null, shop_title: row.shop_title ?? null, map_name: row.map_name ?? row.map ?? null, was: Number.isFinite(row.was) ? row.was : null,
      stats: Object.fromEntries(Object.entries(s).filter(([, v]) => typeof v === "number" && Number.isFinite(v))),
      watk: Number.isFinite(s.watk) ? s.watk : null,
      slots: Number.isFinite(s.slots) ? s.slots : null,
      max_slots: Number.isFinite(s.max_slots) ? s.max_slots : null,
      sold: row.sold === true, confirmed: row.confirmed === true,
    };
  };
  async function captureListings(id, onStatus, windowSeconds = WINDOW_SECONDS, maxPages = MAX_PAGES) {
    const rows = [];
    let page = 1, pages = 1;
    do {
      if (await checkpoint()) { if (page === 1) throw new Error("stopped"); break; }   // stopped before anything was read: record nothing, not an empty scan
      onStatus(`${id}: listings page ${page}${pages > 1 ? " of " + pages : ""}`);
      const json = await getJson(`/api/items/${id}/sightings?page=${page}&size=50&sort=price&dir=asc&within=${windowSeconds}&show=listed&group=1`);
      for (const r of json.rows || []) rows.push(toRow(r));
      pages = Math.min(json.pages || 1, maxPages);
      page++;
    } while (page <= pages);
    return rows;
  }

  // The site's own item list (the same data its list page shows): every page of a filter such as cat=Equip&job=Any&sub=Earring.
  // Each row: id, name, lvl (level), fm (usual price), low, median, count (listed), sold, last_at, trend7, sub, job, cat.
  async function listItems(params, onStatus = () => {}) {
    const out = new Map();
    let classes = null;
    let page = 1, pages = 1;
    do {
      if (await checkpoint()) break;
      const q = new URLSearchParams(params);
      q.set("page", String(page)); q.set("size", "100");
      const json = await getJson(`/api/items?${q}`);
      classes = classes || json.classes || null;
      for (const r of json.rows || []) out.set(r.id, r);
      pages = Math.min(json.pages || 1, 60);
      onStatus(`List page ${page} of ${pages}: ${out.size} items`);
      page++;
    } while (page <= pages);
    const arr = [...out.values()];
    arr.classes = classes;
    return arr;
  }

  // Base stats, level, stat ranges and the game's item id for one item (the site's item data).
  async function itemDetail(id) {
    const d = await getJson(`/api/items/${id}?chart=cols`);
    const info = d.info || {};
    return { id, name: d.name, type: info.type ?? null, subtype: info.subtype ?? null, level: info.levelReq ?? null, game_id: info.iconKey ? Number(info.iconKey) : null, base_stats: info.stats || {}, stat_ranges: d.stat_ranges || {}, market: d.stats || null, captured_at: new Date().toISOString() };
  }

  // Run tasks with limited parallelism; the gate above still spaces the requests.
  async function pool(items, size, worker) {
    let i = 0;
    const lanes = Array.from({ length: Math.min(size, items.length) }, async () => {
      while (i < items.length) { const mine = items[i++]; await worker(mine); }
    });
    await Promise.all(lanes);
  }

  function download(name, text) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  // One way to reach the hub: through the extension worker first (always allowed), directly only as a fallback.
  async function hubCall(path, method = "GET", body) {
    try {
      const r = await chrome.runtime.sendMessage({ type: "msc-hub", path, method, body });
      if (r) return r;
    } catch { /* worker asleep or messaging unavailable: try directly */ }
    try {
      const resp = await fetch(HUB + path, { method, headers: { "Content-Type": "application/json" }, body: body !== undefined ? JSON.stringify(body) : undefined, cache: "no-store" });
      let json = null; try { json = await resp.json(); } catch { /* no body */ }
      return { ok: resp.ok, status: resp.status, json };
    } catch (e) { return { ok: false, status: 0, error: String(e) }; }
  }
  async function getHub(path) {
    const r = await hubCall(path);
    if (!r.ok) { log("error", `hub GET ${path} failed (${r.status || r.error || "no answer"}): is the hub running on 8770?`); throw new Error(`hub answered HTTP ${r.status}`); }
    return r.json;
  }
  async function sendToHub(path, body) {
    const r = await hubCall(path, "POST", body);
    log(r.ok ? "ok" : "error", `hub POST ${path} -> ${r.status || r.error || "no answer"}`);
    if (!r.ok) throw new Error(`hub answered HTTP ${r.status}`);
    return r.json;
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
            <input id="nf" type="search" placeholder="Show only… e.g. luk   or   claw attack   (comma = or)" aria-label="Show only items whose name contains these words">
            <span class="meta" id="nfCount"></span>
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
          <section class="filter" aria-label="Hunt: scan this list and find the cheapest items with a stat">
            <div class="row"><b>Hunt (this list)</b> <span class="meta" id="hList"></span></div>
            <div class="row">
              <select id="hStat" aria-label="Stat">
                <option value="luk">LUK</option><option value="dex">DEX</option><option value="str">STR</option><option value="int">INT</option>
                <option value="watk">W.ATT</option><option value="matk">M.ATT</option><option value="critDamage">Crit damage</option><option value="critRate">Crit rate</option>
                <option value="acc">Accuracy</option><option value="avoid">Avoid</option><option value="speed">Speed</option><option value="jump">Jump</option>
              </select>
              <label class="meta">at least +<input id="hMin" type="number" min="0" step="1" value="1" style="width:3.2em" aria-label="Minimum stat value"></label>
              <label class="meta">up to level <input id="hLvl" type="number" min="0" max="250" step="1" value="50" style="width:3.4em" aria-label="Highest level"></label>
            </div>
            <div class="row">
              <select id="hWin" aria-label="Listed within">
                <option value="1800">Last 30 min</option><option value="3600" selected>Last 1 hour</option><option value="21600">Last 6 hours</option><option value="86400">Last 24 hours</option>
              </select>
              <select id="hSort" aria-label="Sort">
                <option value="price">Cheapest first</option><option value="newest">Newest first</option><option value="stat">Highest stat first</option>
              </select>
              <label class="meta" title="Also read the thief-only list when this list is 'Any job'"><input id="hThief" type="checkbox" checked> + Thief</label>
            </div>
            <div class="row">
              <button id="hGo" class="primary">Scan this list</button>
              <button id="hAgain" title="Change the numbers above and press this: the saved scan is filtered again, nothing is requested from the site">Filter saved scan</button>
            </div>
            <progress id="hProg" value="0" max="1" class="hidden"></progress>
            <div class="status" id="hStatus" role="status"></div>
            <div class="list" id="hResults"></div>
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

    // Name filter: every word must appear in the name; a comma separates alternatives ("luk, dex" = luk OR dex).
    function nameMatch(it) {
      const q = (prefs.nameFilter || "").toLowerCase().trim();
      if (!q) return true;
      const n = it.name.toLowerCase();
      return q.split(",").some((alt) => alt.trim().split(/s+/).filter(Boolean).every((w) => n.includes(w)));
    }
    function shown() {
      return sorted(catalog.filter((it) => (prefs.filter === "All" || it.category === prefs.filter) && (!prefs.favsOnly || it.favorite) && nameMatch(it)));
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
      $("#nfCount").textContent = `${rows.length} shown`;
      $("#pageCount").textContent = `${itemsOnThisPage().length} item links on this page`;
      $("#scan").textContent = selected.size ? `Scan ${selected.size} selected` : "Scan selected";
      fillCats();
    }

    $("#nf").value = prefs.nameFilter || "";
    $("#nf").addEventListener("input", (e) => { prefs.nameFilter = e.target.value; savePrefs(); render(); });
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
    $("#all").addEventListener("click", () => { shown().forEach((it) => selected.add(it.id)); render(); });   // only what the filters show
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

    // ---- Hunt: scan every item of the list you are viewing, keep it all, find the cheapest with a stat ----
    // Uses the same data the site's list and item pages use, one request at a time at least 100 ms apart (4 items in flight).
    // Everything read is saved to the hub (listings with stats and listing time, item levels, base stats, ranges, icons),
    // so every app can use it, and the numbers above can be changed and applied to the saved scan without scanning again.
    let hunt = null; // { items: [{ id, name, lvl, sub, rows }], windowSec, scannedAt, params }
    const hs = (t, k) => { $("#hStatus").textContent = t; $("#hStatus").className = "status " + (k || ""); };
    const pageParams = () => {
      const u = new URL(location.href);
      const p = {};
      for (const k of ["cat", "job", "sub", "crate"]) if (u.searchParams.get(k)) p[k] = u.searchParams.get(k);
      return p;
    };
    const describe = (p) => [p.cat, p.sub, p.job && p.job !== "Any" ? p.job : "any job", p.crate].filter(Boolean).join(" · ");
    $("#hList").textContent = location.pathname === "/items" ? describe(pageParams()) : "open an item list first";

    function renderHunt() {
      if (!hunt) { $("#hResults").innerHTML = ""; return; }
      const stat = $("#hStat").value, min = Number($("#hMin").value) || 0, maxLvl = Number($("#hLvl").value);
      const winMs = Number($("#hWin").value) * 1000, sort = $("#hSort").value;
      const cutoff = Date.now() - winMs;
      const hits = [];
      let noStat = 0;
      for (const it of hunt.items) {
        if (Number.isFinite(it.lvl) && Number.isFinite(maxLvl) && maxLvl > 0 && it.lvl > maxLvl) continue;
        for (const r of it.rows) {
          if (r.listed_at && Date.parse(r.listed_at) < cutoff) continue;
          const v = r.stats ? r.stats[stat] : undefined;
          if (!Number.isFinite(v)) { noStat++; continue; }
          if (v >= min) hits.push({ it, r, v });
        }
      }
      if (sort === "price") hits.sort((a, b) => a.r.price - b.r.price);
      if (sort === "stat") hits.sort((a, b) => b.v - a.v || a.r.price - b.r.price);
      if (sort === "newest") hits.sort((a, b) => Date.parse(b.r.listed_at || 0) - Date.parse(a.r.listed_at || 0) || a.r.price - b.r.price);
      const q = new URLSearchParams(hunt.params).toString();
      $("#hResults").innerHTML = hits.length ? hits.slice(0, 100).map(({ it, r, v }) => `
        <div class="item" role="listitem">
          <span></span><span></span>
          <div style="min-width:0"><div class="name">${esc(it.name)} <span class="meta">Lv ${it.lvl ?? "?"}</span></div>
            <div class="meta"><b>${r.price.toLocaleString("en-US")}</b> · ${esc(stat)} +${v} · ${r.slots ?? "?"} slots left${r.listed_at ? " · listed " + esc(ago(r.listed_at)) : ""}${r.qty > 1 ? " · ×" + r.qty : ""}</div></div>
          <a href="https://cozy.markets/items/${it.id}?${esc(q)}" style="color:var(--accent)">open</a>
        </div>`).join("") : `<div class="empty">No listing with ${esc(stat)} ≥ +${min} in the last ${winMs / 60000} min. Lower the number or widen the time.</div>`;
      const scannedWin = hunt.windowSec / 60;
      hs(`${hits.length} match(es) · ${hunt.items.length} items scanned (last ${scannedWin} min, ${ago(hunt.scannedAt)})${noStat ? ` · ${noStat} listings do not show ${stat}` : ""}${winMs / 60000 > scannedWin ? " · widen the scan window to see older listings: scan again" : ""}`, hits.length ? "ok" : "warn");
    }
    $("#hAgain").addEventListener("click", () => {
      if (!hunt) return hs("Nothing scanned yet: press Scan this list first.", "warn");
      renderHunt();
    });
    for (const id of ["#hStat", "#hMin", "#hLvl", "#hWin", "#hSort"]) $(id).addEventListener("change", renderHunt);

    $("#hGo").addEventListener("click", async () => {
      const base = pageParams();
      if (location.pathname !== "/items" || !base.cat) return hs("Open an item list first, for example cozy.markets/items?cat=Equip&sub=Earring.", "warn");
      const windowSec = Number($("#hWin").value);
      setBusy(true);
      $("#hProg").classList.remove("hidden");
      try {
        // 1) the list (also the thief-only list when this one is "Any job")
        const lists = [base];
        if ($("#hThief").checked && (!base.job || base.job === "Any")) lists.push({ ...base, job: "Thief" });
        const found = new Map();
        for (const p of lists) for (const row of await listItems(p, (t) => hs(t))) found.set(row.id, row);
        const maxLvl = Number($("#hLvl").value);
        const items = [...found.values()].filter((x) => !(Number.isFinite(x.lvl) && maxLvl > 0 && x.lvl > maxLvl));
        const prog = $("#hProg"); prog.max = items.length; prog.value = 0;
        hunt = { items: [], windowSec, scannedAt: new Date().toISOString(), params: base };

        // 2) every item's listings for the window, 4 at a time (the gate keeps requests 100 ms apart)
        let done = 0;
        await pool(items, 4, async (row) => {
          const rows = await captureListings(row.id, () => {}, windowSec);
          hunt.items.push({ id: row.id, name: row.name, lvl: row.lvl, sub: row.sub, cat: row.cat, usual: row.fm, rows, list: row });
          prog.value = ++done;
          hs(`Scanning ${done}/${items.length}: ${row.name}`);
        });

        // 3) save everything to the hub: scans (all listings), price points (the list's usual prices), item data, icons
        const stamp = new Date().toISOString();
        const label = windowSec >= 86400 ? `${windowSec / 3600} hours` : windowSec >= 3600 ? `${windowSec / 3600} hour${windowSec === 3600 ? "" : "s"}` : `${windowSec / 60} min`;
        let saved = "saved to the hub";
        try {
          await sendToHub("/api/ingest", {
            format: "msclassic-market-v3", source: "cozy.markets", window: label, window_seconds: windowSec, captured_at: stamp, filter: { list: base, max_level: maxLvl || null },
            items: hunt.items.map((h) => ({ item_id: h.id, item_name: h.name, category: null, site_category: h.cat, site_sub: h.sub, level: h.lvl, listings: h.rows })),
          });
          await sendToHub("/api/price-points", {
            source: "cozy.markets", captured_at: stamp, context: { ...{ category: base.cat, sub: base.sub, job: base.job, crate: base.crate }, url: location.href, complete: true },
            points: hunt.items.map((h) => ({ id: h.id, name: h.name, usual: h.list.fm ?? null, listed: h.list.count ?? null, sold: h.list.sold ?? null, trend: h.list.trend7 != null ? Math.round(h.list.trend7 * 1000) / 10 : null, last_seen: h.list.last_at ? ago(new Date(h.list.last_at * 1000).toISOString()) : null, icon: `https://cozy.markets/api/icons/${h.id}.png` })),
          });
          // item data (base stats, level, ranges, game id) once per item per week
          const seen = await getKey("msc.detail.v1", {});
          const need = hunt.items.filter((h) => !seen[h.id] || Date.now() - seen[h.id] > 7 * 86400000);
          let n = 0;
          await pool(need, 4, async (h) => {
            hs(`Reading item data ${++n}/${need.length}: ${h.name}`);
            try { const d = await itemDetail(h.id); await sendToHub("/api/item-detail", d); seen[h.id] = Date.now(); } catch { /* next scan retries */ }
          });
          await setKey("msc.detail.v1", seen);
          // icons the hub does not have yet
          const missing = new Set((await getHub("/api/icons/missing?limit=1000")).ids);
          for (const h of hunt.items.filter((x) => missing.has(x.id))) {
            try {
              await gate();
              const blob = await (await fetch(`/api/icons/${h.id}.png`, { credentials: "same-origin" })).blob();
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
      } catch (err) {
        hs(`Stopped: ${err.message}`, "bad");
      } finally {
        $("#hProg").classList.add("hidden");
        setBusy(false);
      }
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

  // ================= Jobs, passive reading and the app bridge =================
  const describe = (p) => [p.cat, p.sub, p.job && p.job !== "Any" ? p.job : "any job", p.crate].filter(Boolean).join(" · ");
  const parseMesos = (t) => {
    const s = String(t || "").replace(/[~,\s]/g, "");
    const m = /^([\d.]+)([kKmMbB]?)$/.exec(s);
    if (!m) return null;
    return Math.round(parseFloat(m[1]) * ({ "": 1, k: 1e3, m: 1e6, b: 1e9 })[m[2].toLowerCase()]);
  };
  const parseCount = (t) => { const n = Number(String(t || "").replace(/[^\d]/g, "")); return String(t || "").match(/\d/) ? n : null; };
  const parsePct = (t) => {
    const m = /([▲▼+\-−–])?\s*(\d+(?:\.\d+)?)\s*%/.exec(String(t || ""));
    if (!m) return null;
    return (/[▼\-−–]/.test(m[1] || "") ? -1 : 1) * parseFloat(m[2]);
  };

  // What the list page shows right now (table rows): the item id comes from the row's icon. No request is made.
  function readListRows() {
    const tbl = document.querySelector("table");
    if (!tbl) return [];
    const heads = [...tbl.querySelectorAll("thead th")].map((th) => th.textContent.replace(/[◆▲▼]/g, "").trim().toLowerCase());
    const col = (name) => heads.findIndex((h) => h.startsWith(name));
    const iU = col("usual"), iL = col("listed"), iS = col("sold"), iT = col("trend"), iSeen = col("last seen");
    const out = [];
    for (const tr of tbl.querySelectorAll("tbody tr")) {
      const img = tr.querySelector('img[src*="/api/icons/"]');
      const id = img ? Number((/\/api\/icons\/(\d+)\./.exec(img.src) || [])[1]) : null;
      if (!id) continue;
      const c = [...tr.children];
      out.push({ id, name: clean(c[0] && c[0].textContent), usual: parseMesos(c[iU] && c[iU].textContent), listed: parseCount(c[iL] && c[iL].textContent), sold: parseCount(c[iS] && c[iS].textContent), trend: parsePct(c[iT] && c[iT].textContent), last_seen: clean(c[iSeen] && c[iSeen].textContent) || null, icon: `https://cozy.markets/api/icons/${id}.png` });
    }
    return out;
  }
  const listParams = (url = location.href) => {
    const u = new URL(url);
    const p = {};
    for (const k of ["cat", "job", "sub", "crate"]) if (u.searchParams.get(k)) p[k] = u.searchParams.get(k);
    return p;
  };
  const toPoint = (r, crate) => ({ id: r.id, name: r.name, usual: r.fm ?? null, listed: r.count ?? null, sold: r.sold ?? null, trend: r.trend7 != null ? Math.round(r.trend7 * 1000) / 10 : null, last_seen: r.last_at ? ago(new Date(r.last_at * 1000).toISOString()) : null, icon: `https://cozy.markets/api/icons/${r.id}.png`, crate: crate ?? null });

  // A small banner on top of the site page while a job runs or when something was saved.
  let bannerHost = null;
  function banner(text, { kind = "info", actions = [] } = {}) {
    if (!bannerHost) {
      bannerHost = document.createElement("div");
      bannerHost.id = "msc-banner-host";
      bannerHost.attachShadow({ mode: "open" });
      document.documentElement.appendChild(bannerHost);
    }
    const colors = { info: "#2e5fa8", ok: "#1f7a4a", bad: "#a83232" };
    bannerHost.shadowRoot.innerHTML = `<div style="position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:2147483646;max-width:min(560px,94vw);background:${colors[kind] || colors.info};color:#fff;font:13px/1.4 system-ui,sans-serif;padding:8px 14px;border-radius:10px;box-shadow:0 6px 24px #0007;display:flex;gap:10px;align-items:center">
      <span>${esc(text)}</span>${actions.map((a, i) => `<button data-a="${i}" style="font:inherit;background:#fff3;color:#fff;border:1px solid #fff6;border-radius:8px;padding:2px 10px;cursor:pointer">${esc(a.label)}</button>`).join("")}</div>`;
    bannerHost.shadowRoot.querySelectorAll("button[data-a]").forEach((b) => b.addEventListener("click", () => actions[Number(b.dataset.a)].run()));
  }
  const hideBanner = () => { if (bannerHost) bannerHost.shadowRoot.innerHTML = ""; };

  async function postJob(id, body) { try { await sendToHub(`/api/jobs/${id}`, body); } catch { /* hub off: the page still works */ } }

  async function runJob(job) {
    const p = job.params || {};
    ctl.paused = false; ctl.stopped = false; jobBanner = true;
    openConsole(true); log("info", `job ${job.id} (${job.kind}) started`);
    log("info", `page: "${document.title}" (${document.readyState}), ${location.host}, online: ${navigator.onLine}`);
    const progress = (t) => {
      log("info", t);
      const label = ctl.stopped ? "stopping…" : ctl.paused ? "paused" : t;
      banner(`MSClassic: ${label}`, { actions: ctl.stopped ? [] : [{ label: ctl.paused ? "Resume" : "Pause", run: () => { ctl.paused = !ctl.paused; progress(t); } }, { label: "Stop and keep what was read", run: () => { ctl.stopped = true; ctl.paused = false; progress(t); } }] });
      postJob(job.id, { progress: ctl.paused ? "paused: " + t : t });
    };
    await postJob(job.id, { status: "running", progress: "started" });
    try {
      let result;
      if (job.kind === "list-prices") {
        const params = listParams(p.url);
        if (!params.cat) throw new Error("the list address has no category (cat=...)");
        progress(`reading the list (${describe(params)})`);
        const rows = await listItems(params, (t) => progress(t));
        const tag = new Map();
        if (p.crates && rows.classes && rows.classes.crates) {
          // one list per crate tells which crate each item belongs to
          for (const c of rows.classes.crates) {
            progress(`crate ${c.name}`);
            for (const r of await listItems({ ...params, crate: c.key })) tag.set(r.id, c.key);
          }
        }
        const stamp = new Date().toISOString();
        await sendToHub("/api/price-points", { source: "cozy.markets", captured_at: stamp, job_id: job.id, context: { category: params.cat, sub: params.sub ?? null, job: params.job ?? null, crate: params.crate ?? null, url: p.url, complete: true }, points: rows.map((r) => toPoint(r, tag.get(r.id) ?? params.crate)) });
        result = { count: rows.length, category: params.cat, crate: params.crate ?? null, captured_at: stamp };
      } else if (job.kind === "items-scan") {
        const ids = (p.ids || []).map(Number).filter(Boolean);
        const windowSec = Number(p.window_seconds) || WINDOW_SECONDS;
        const items = [];
        let n = 0;
        const failed = [];
        await pool(ids, 2, async (id) => {
          if (await checkpoint()) return;
          try {
            const page = await fetchItemPage(id);
            const rows = await captureListings(id, () => {}, windowSec, Number(p.max_pages) || MAX_PAGES);
            items.push({ ...page, listings_window: "scan", captured_listings: rows.length, listings: rows });
            progress(`scanned ${++n} of ${ids.length}: ${page.item_name}`);
          } catch (err) { failed.push(id); progress(`skipped item ${id} (${err.message}); ${++n} of ${ids.length}`); }
        });
        await sendToHub("/api/ingest", { format: "msclassic-market-v3", source: "cozy.markets", window: windowSec >= 86400 ? "24 hours" : `${windowSec / 60} min`, window_seconds: windowSec, captured_at: new Date().toISOString(), items });
        result = { rate_limited: rateLimit.hits, count: items.length, listings: items.reduce((a, b) => a + b.listings.length, 0), skipped: typeof failed !== "undefined" ? failed : [] };
      } else if (job.kind === "equip-db") {
        // Every equipment item up to a level, per sub category (Claw, Hat, ...): prices, base stats with ranges, icons.
        const subs = p.subs && p.subs.length ? p.subs : ["Claw", "Gloves", "Cape", "Earring", "Hat", "Top", "Bottom", "Overall", "Shoes"];
        const jobs = p.jobs && p.jobs.length ? p.jobs : ["Thief", "Any"];
        const maxLevel = Number(p.max_level) || 60;
        const found = new Map();
        for (const sub of subs) for (const j of jobs) {
          progress(`list ${sub} / ${j}`);
          const rows = (await listItems({ cat: "Equip", job: j, sub, sort: "level" })).filter((r) => r.lvl == null || r.lvl <= maxLevel);
          const stamp = new Date().toISOString();
          await sendToHub("/api/price-points", { source: "cozy.markets", captured_at: stamp, job_id: job.id, context: { category: "Equip", sub, job: j, url: p.url ?? null, complete: true }, points: rows.map((r) => toPoint(r)) });
          for (const r of rows) found.set(r.id, r);
        }
        const ids = [...found.keys()];
        let n = 0;
        await pool(ids, 4, async (id) => {
          if (await checkpoint()) return;
          try { await sendToHub("/api/item-detail", await itemDetail(id)); } catch { /* next run retries */ }
          progress(`details ${++n} of ${ids.length}`);
        });
        try {
          const missing = new Set((await getHub("/api/icons/missing?limit=2000")).ids);
          for (const id of ids.filter((i) => missing.has(i))) {
            try {
              const blob = await (await fetch(`/api/icons/${id}.png`, { credentials: "same-origin" })).blob();
              const b64 = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(",")[1]); fr.readAsDataURL(blob); });
              await sendToHub(`/api/icons/${id}`, { data_base64: b64, source_url: `https://cozy.markets/api/icons/${id}.png` });
            } catch { /* icon is optional */ }
          }
        } catch { /* icons optional */ }
        result = { count: ids.length, subs, jobs, max_level: maxLevel };
      } else {
        throw new Error(`this extension does not know the job "${job.kind}"`);
      }
      if (ctl.stopped) result = { ...result, stopped: true };
      jobBanner = false;
      log("ok", `job ${job.id} finished${ctl.stopped ? " (stopped, data kept)" : ""}: ${JSON.stringify(result).slice(0, 200)}`);
      await postJob(job.id, { status: "done", progress: ctl.stopped ? "stopped (data kept)" : "done", result });
      const back = job.return_url;
      let cancelled = false;
      const go = () => { if (!cancelled && back) location.href = back; };
      banner(`MSClassic: saved ${result.count} items to the hub.${back ? " Going back to your app…" : ""}`, { kind: "ok", actions: back ? [{ label: "Stay here", run: () => { cancelled = true; banner(`MSClassic: saved ${result.count} items to the hub.`, { kind: "ok" }); } }, { label: "Back now", run: go }] : [] });
      if (back) setTimeout(go, 3500);
    } catch (err) {
      jobBanner = false;
      log("error", `job ${job.id} failed: ${err.message}`);
      await postJob(job.id, { status: "failed", progress: "failed", result: { error: err.message } });
      banner(`MSClassic: the job stopped (${err.message})`, { kind: "bad" });
    }
  }

  // A page opened by an app carries #msc-job=<id>; run that job once.
  async function runJobFromHash() {
    const m = /msc-job=([0-9a-f]{10})/.exec(location.hash) || /msc-job=([0-9a-f]{10})/.exec(sessionStorage.getItem("msc.job") || "");
    if (!m) return;
    log("info", `job address found (#msc-job=${m[1]}), asking the hub for it…`);
    try { sessionStorage.setItem("msc.job", `msc-job=${m[1]}`); } catch { /* storage blocked */ }
    let job;
    try { job = (await getHub(`/api/jobs/${m[1]}`)).job; } catch { return; }
    if (!job || job.status !== "pending") { log("warn", `job ${m[1]} is ${job ? job.status : "unknown to the hub"}: nothing to run`); return; }
    // wait for the page's own script to settle, then run (the site is a single-page app)
    await sleep(800);
    runJob(job);
  }

  // Passive reading: what a list page shows is saved to the hub as you browse it (no extra requests).
  let lastSig = "";
  let passiveTimer = null;
  async function passiveSave() {
    if (!/cozy\.markets$/.test(location.hostname) || location.pathname !== "/items") return;
    if ((await getKey(PREFS_KEY, {})).autoSave === false) return;
    const rows = readListRows();
    const sig = location.search + "|" + rows.map((r) => `${r.id}:${r.usual}`).join(",");
    if (!rows.length || sig === lastSig) return;
    lastSig = sig;
    const p = listParams();
    try {
      await sendToHub("/api/price-points", { source: "cozy.markets", captured_at: new Date().toISOString(), context: { category: p.cat ?? null, sub: p.sub ?? null, job: p.job ?? null, crate: p.crate ?? null, url: location.href, complete: false }, points: rows });
    } catch { /* hub off */ }
  }
  function startPassive() {
    const kick = () => { clearTimeout(passiveTimer); passiveTimer = setTimeout(passiveSave, 1800); };
    new MutationObserver(kick).observe(document.documentElement, { childList: true, subtree: true });
    kick();
  }

  // meowdb item pages you open: the card is saved to the hub (stats, requirements, icon).
  async function autoCard() {
    if (!/meowdb\.com$/.test(location.hostname) || !/\/item-db\/\d+/.test(location.pathname)) return;
    if ((await getKey(PREFS_KEY, {})).autoSave === false) return;
    await sleep(1800);
    try {
      const res = await sendToHub("/api/meowdb/card", { html: "<!doctype html>\n" + document.documentElement.outerHTML, url: location.href });
      banner(`MSClassic: saved item card ${res.name || res.item_id} to the hub.`, { kind: "ok" });
      setTimeout(hideBanner, 2500);
    } catch { /* hub off */ }
  }

  function startSiteFeatures() {
    runJobFromHash();
    startPassive();
    autoCard();
  }

  const startAll = () => { startSiteFeatures(); initPanel(); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startAll);
  else startAll();
})();
