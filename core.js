// MSClassic extension core: the shared helpers (h`` DOM builder, storage, names) and the namespace MSC every other part adds to.
// Load order (manifest.json): core, relay, console, fetch, passive, panel, jobs, banner, then the site file (cozy, meowdb or mesowatch).
// MSClassic Market Export (cozy.markets and meso.watch). Runs in the page; it reads only what you open.
//  - Panel in a Shadow DOM (its CSS cannot clash with the site): dark / light / match browser, text size.
//  - Catalogue of item IDs with categories, favourites, last-scan time and last lowest price. Sort and filter.
//  - "Add items on this page" reads every item link on the list page you are viewing.
//  - Scan (24 h only) reads the listings API and each item page, one request at a time, 100 ms apart.
//    Results go to the local hub; if the hub is off, a file is downloaded instead.
//  - The meowdb item card and the ClassicRank fashion page are sent to the hub on this PC as page HTML; the hub parses it and does not store it.
// Shop names and usernames are NOT exported: background.js (outbox.js, scrub) removes them from every capture before it is kept or sent.
(() => {
  // On the local apps (127.0.0.1 / localhost) the extension only marks the page, so an app can tell it is installed.
  if (location.hostname === "127.0.0.1" || location.hostname === "localhost") {
    const version = chrome.runtime.getManifest().version;
    document.documentElement.dataset.mscExtension = version;
    chrome.runtime.sendMessage?.({ type: "msc-local-page" })?.catch?.(() => { /* the worker is restarting */ });
    window.addEventListener("message", (e) => {
      if (e.source === window && e.origin === location.origin && e.data && e.data.type === "msc:ping") window.postMessage({ type: "msc:pong", version }, "*");
    });
    return;
  }
  // the one namespace every part of the extension adds to (all parts run in this extension's own isolated world, in manifest order)
  const MSC = (globalThis.MSC = {});
  // G-6: data from the page-side reader (inject.js, MAIN world) arrives on a DOM event named after a per-page-load secret, never on window.postMessage,
  // which any script of the site can call. Each message is checked again here: a JSON object, kind "data" with an https URL on this very site.
  // The channel is still UNTRUSTED: page scripts that run before inject.js can wrap dispatchEvent and learn the name, so every field is shape-checked.
  MSC.pageChannel = (() => {
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    /** @type {Set<(e: any) => any>} */
    const handlers = new Set();
    const site = (h) => h.split(".").slice(-2).join(".");   // meso.watch and its sub-domains count as one site
    const accept = (detail) => {
      if (typeof detail !== "string" || detail.length > 13e6) return null;
      let m; try { m = JSON.parse(detail); } catch { return null; }
      if (!m || typeof m !== "object" || m.kind !== "data" || typeof m.url !== "string" || m.url.length > 2000 || !m.json || typeof m.json !== "object") return null;
      try { const u = new URL(m.url); if (u.protocol !== "https:" || site(u.hostname) !== site(location.hostname)) return null; } catch { return null; }
      return { source: window, data: { __mscdata: true, url: m.url, json: m.json } };
    };
    document.addEventListener("msc-" + nonce, (ev) => { const e = accept(/** @type {any} */ (ev).detail); if (e) for (const fn of handlers) fn(e); });
    // inject.js (MAIN world, document_start) says "msc-ready"; whichever of the two runs first, the secret reaches it before any page script runs
    const hello = () => document.dispatchEvent(new CustomEvent("msc-hs", { detail: nonce }));
    document.addEventListener("msc-ready", hello, { once: true });
    hello();
    return { nonce, accept, on: (fn) => { handlers.add(fn); } };
  })();
  // 8770, or the port the hub was found on (hub-find.js keeps it in storage)
  const DEFAULT_HUB = chrome.runtime.getManifest().host_permissions.find((h) => /^http:\/\/127\.0\.0\.1:\d+\/\*$/.test(h)).slice(0, -2);   // one place: manifest.json
  let HUB = DEFAULT_HUB;
  const useHubPort = (p) => { if (Number.isInteger(p) && p >= 1024 && p <= 65535) HUB = DEFAULT_HUB.replace(/\d+$/, String(p)); };
  chrome.storage?.local?.get("hubPort")?.then((s) => useHubPort(s?.hubPort), () => {});
  chrome.storage?.onChanged?.addListener((c, area) => { if (area === "local" && c.hubPort) useHubPort(c.hubPort.newValue); });
  const MAX_PAGES = 200;
  const DELAY_MS = 200;   // cozy.markets answered 429 at 100 ms with 4 parallel; 200 ms with 2 parallel and back-off on 429
  const WINDOW_SECONDS = 86400;
  const CATALOG_KEY = "msc.catalog.v2";
  const PREFS_KEY = "msc.prefs.v1";
  const CATEGORIES = ["Claw", "Gloves", "Cape", "Earring", "Hat", "Overall", "Top", "Bottom", "Shoes", "Stars", "Scrolls", "Pet", "Cash", "Other"];
  const SEED = [
    { id: 85, name: "Earring LUK Scroll: Chaos", category: "Scrolls", favorite: false },
    { id: 91, name: "Earring LUK Scroll: Greater", category: "Scrolls", favorite: false },
    { id: 97, name: "Earring LUK Scroll: Intermediate", category: "Scrolls", favorite: false },
    { id: 699, name: "Steel Slain", category: "Claw", favorite: true },
    { id: 1296, name: "Brown China Pants", category: "Bottom", favorite: false },
  ];

  // In a hidden tab Chrome stretches chained page timers to one a minute: there the service worker does the waiting.
  async function sleep(ms) {
    const timer = (t) => new Promise((r) => setTimeout(r, t));
    for (let left = ms; left > 0 && globalThis.document?.hidden; left -= 20000) {
      let r = null; try { r = await chrome.runtime.sendMessage({ type: "msc-sleep", ms: Math.min(20000, left) }); } catch { /* extension reloaded */ }
      if (!r?.ok) return timer(left);
      if (left <= 20000) return;
    }
    if (!globalThis.document?.hidden) return timer(ms);
  }
  const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  // ---- h`…`: builds DOM from a template written in this file, with createElement / textContent only ----
  // Values are never parsed as markup: in text they become text nodes (or the nodes / arrays of nodes they are), in an
  // attribute they become its text. ?name=${bool} sets or leaves out an attribute; name=${null | false} leaves it out.
  // put(el, h`…`) replaces what el holds. The static parts are parsed once per template and kept.
  const H_VOID = new Set(["area", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
  const H_RAW = new Set(["style", "script", "textarea", "title"]);
  const H_ENT = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " ", middot: "·", times: "×", hellip: "…", mdash: "—", ndash: "–", rarr: "→", larr: "←" };
  const hDecode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e) => (e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : H_ENT[e] ?? m));
  const H_MARK = "\u0001";
  const hCache = new WeakMap();
  // parse: a tree of { t: tag, a: [[name, parts]], c: [...] } | { x: parts } (text) where parts mix strings and value indexes
  function hParse(strings) {
    let src = strings[0];
    for (let i = 1; i < strings.length; i++) src += H_MARK + (i - 1) + H_MARK + strings[i];
    const parts = (s) => { const out = []; const re = /\u0001(\d+)\u0001/g; let last = 0, m; while ((m = re.exec(s))) { if (m.index > last) out.push(hDecode(s.slice(last, m.index))); out.push(Number(m[1])); last = re.lastIndex; } if (last < s.length) out.push(hDecode(s.slice(last))); return out; };
    const root = { c: [] }, stack = [root]; let i = 0;
    const text = (s) => { if (s) stack[stack.length - 1].c.push({ x: parts(s) }); };
    while (i < src.length) {
      const lt = src.indexOf("<", i);
      if (lt < 0) { text(src.slice(i)); break; }
      text(src.slice(i, lt));
      if (src.startsWith("<!--", lt)) { i = src.indexOf("-->", lt) + 3; continue; }
      if (src.startsWith("<!", lt)) { i = src.indexOf(">", lt) + 1; continue; }
      if (src[lt + 1] === "/") { const gt = src.indexOf(">", lt); const tag = src.slice(lt + 2, gt).trim().toLowerCase(); for (let k = stack.length - 1; k > 0; k--) if (stack[k].t === tag) { stack.length = k; break; } i = gt + 1; continue; }
      const m = /^<([a-zA-Z][\w:-]*)/.exec(src.slice(lt));
      if (!m) { text("<"); i = lt + 1; continue; }
      const node = { t: m[1].toLowerCase(), raw: m[1], a: [], c: [] }; let j = lt + m[0].length;
      for (;;) {
        while (/\s/.test(src[j])) j++;
        if (src[j] === ">" || src[j] === "/" && src[j + 1] === ">" || j >= src.length) break;
        const an = /^[^\s=>\/]+/.exec(src.slice(j))[0]; j += an.length;
        while (/\s/.test(src[j])) j++;
        let val = null;
        if (src[j] === "=") { j++; while (/\s/.test(src[j])) j++; const q = src[j]; if (q === '"' || q === "'") { const e = src.indexOf(q, j + 1); val = src.slice(j + 1, e); j = e + 1; } else { const v = /^[^\s>]+/.exec(src.slice(j))[0]; val = v; j += v.length; } }
        node.a.push([an, val == null ? null : parts(val)]);
      }
      const selfClose = src[j] === "/"; i = src.indexOf(">", j) + 1;
      stack[stack.length - 1].c.push(node);
      if (H_RAW.has(node.t)) { const end = src.toLowerCase().indexOf(`</${node.t}`, i); node.c.push({ x: parts(src.slice(i, end)), rawText: true }); i = src.indexOf(">", end) + 1; continue; }
      if (!selfClose && !H_VOID.has(node.t)) stack.push(node);
    }
    return root.c;
  }
  const hText = (v) => (v == null || v === false ? "" : Array.isArray(v) ? v.map(hText).join("") : v instanceof Node ? v.textContent : String(v));
  function hAdd(parent, v) {
    if (v == null || v === false || v === true) return;
    if (Array.isArray(v)) { for (const x of v) hAdd(parent, x); return; }
    if (v instanceof Node) { parent.appendChild(v); return; }
    parent.appendChild(document.createTextNode(String(v)));
  }
  function hBuild(nodes, values, parent, ns) {
    for (const n of nodes) {
      if (n.x) { for (const p of n.x) hAdd(parent, typeof p === "number" ? values[p] : p); continue; }
      const myNs = n.t === "svg" ? "http://www.w3.org/2000/svg" : ns;
      const el = myNs ? document.createElementNS(myNs, n.raw) : document.createElement(n.t);
      for (const [name, val] of n.a) {
        if (name[0] === "?") { const v = val && val.length === 1 && typeof val[0] === "number" ? values[val[0]] : true; if (v) el.setAttribute(name.slice(1), ""); continue; }
        if (val == null) { el.setAttribute(name, ""); continue; }
        if (val.length === 1 && typeof val[0] === "number" && (values[val[0]] == null || values[val[0]] === false)) continue;
        el.setAttribute(name, val.map((p) => (typeof p === "number" ? hText(values[p]) : p)).join(""));
      }
      if (n.t === "textarea") el.value = n.c.map((c) => c.x.map((p) => (typeof p === "number" ? hText(values[p]) : p)).join("")).join("");
      else if (n.c.length && n.c[0].rawText) el.textContent = n.c[0].x.map((p) => (typeof p === "number" ? hText(values[p]) : p)).join("");
      else hBuild(n.c, values, el, n.t === "foreignobject" ? null : myNs);
      parent.appendChild(el);
    }
  }
  const h = (strings, ...values) => {
    let tree = hCache.get(strings); if (!tree) { tree = hParse(strings); hCache.set(strings, tree); }
    const f = document.createDocumentFragment(); hBuild(tree, values, f, null); return f;
  };
  const put = (el, content) => { if (!el) return; el.replaceChildren(); hAdd(el, content); };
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
  // ---- storage (per browser) ----
  async function getKey(key, fallback) {
    try { const got = await chrome.storage.local.get(key); if (got[key] !== undefined) return got[key]; } catch { /* blocked */ }
    return fallback;
  }
  async function setKey(key, value) {
    try { await chrome.storage.local.set({ [key]: value }); } catch (e) { MSC.log?.("warn", `not saved in the extension storage (${key}): ${e?.message}`); }
  }
  const newItem = (x) => ({ id: x.id, name: x.name || `Item ${x.id}`, category: x.category || guessCategory(x.name || ""), favorite: !!x.favorite, last_scanned: x.last_scanned || null, lowest: x.lowest ?? null, listings: x.listings ?? null, game_id: x.game_id ?? null });
  // Equipment can be gender-locked: tops 1040 / 1041, overalls 1050 / 1051, bottoms 1060 / 1061 are male / female (same rule as the web apps).
  const genderOfId = (gid) => { const p = Math.floor(Number(gid) / 1000); return [1040, 1050, 1060].includes(p) ? "male" : [1041, 1051, 1061].includes(p) ? "female" : null; };
  // Pause / resume / stop for a running job: what was read so far is always kept and saved.
  // pause and stop tell whoever listens (the panel's buttons) when they change: nothing has to ask on a timer
  const ctlState = { paused: false, stopped: false }, ctlListeners = new Set();
  const ctl = {
    get paused() { return ctlState.paused; }, set paused(v) { v = !!v; if (v !== ctlState.paused) { ctlState.paused = v; ctlListeners.forEach((f) => { try { f(); } catch { /* a listener is gone */ } }); } },
    get stopped() { return ctlState.stopped; }, set stopped(v) { v = !!v; if (v !== ctlState.stopped) { ctlState.stopped = v; ctlListeners.forEach((f) => { try { f(); } catch { /* a listener is gone */ } }); } },
    onChange(f) { ctlListeners.add(f); },
  };

  // Pure rules the other parts share (tested in tests/audit-fixes.test.mjs): no DOM, no storage, no network.
  const CAT_FIELDS = ["name", "category", "favorite", "last_scanned", "lowest", "listings", "usual", "crate"];
  const SCAN_FIELDS = ["last_scanned", "lowest", "listings"];
  const catSnap = (row) => Object.fromEntries(CAT_FIELDS.map((f) => [f, row[f] ?? null]));
  /** Fields of a row that differ from its snapshot; a row without a snapshot is new: every field. */
  const catChanged = (snap, row) => (snap ? CAT_FIELDS.filter((f) => (row[f] ?? null) !== snap[f]) : [...CAT_FIELDS]);
  const logic = {
    CAT_FIELDS,
    /** The rows of a site answer that have the expected shape, and a drift warning when fewer than 80 % do or none of a non-empty payload. */
    shape(rows, ok) {
      const all = Array.isArray(rows) ? rows : [], good = all.filter((r) => r && typeof r === "object" && ok(r));
      const bad = rows !== undefined && !Array.isArray(rows);
      return { rows: good, drift: bad || (all.length > 0 && good.length < all.length * 0.8) ? `${good.length} of ${bad ? "a non-list payload" : all.length + " rows"} have the expected shape` : null };
    },
    catSnap,
    catChanged,
    /** What goes to /api/catalog: only the rows with pending fields, and only those fields (the scan numbers travel together). */
    catPayload(rows, pending, source) {
      const out = [];
      for (const row of rows) {
        const want = new Set(pending[row.id] || []); if (!want.size) continue;
        const scan = SCAN_FIELDS.some((f) => want.has(f));
        if (scan) for (const f of SCAN_FIELDS) want.add(f);
        const item = { id: row.id };
        for (const f of CAT_FIELDS) if (want.has(f)) item[f] = row[f] ?? null;
        if (scan || want.size === CAT_FIELDS.length) item.source = source;
        out.push(item);
      }
      return out;
    },
    /** Takes what another tab saved into this tab's rows (in place), except the fields this tab changed; drops removed ids. */
    catSync(rows, stored, base, removed) {
      const out = rows.filter((r) => !removed.has(r.id)), byId = new Map(out.map((r) => [r.id, r]));
      for (const s of Array.isArray(stored) ? stored : []) {
        if (!s || removed.has(s.id)) continue;
        const mine = byId.get(s.id);
        if (!mine) { const copy = { ...s }; out.push(copy); byId.set(s.id, copy); continue; }
        const keep = new Set(catChanged(base.get(s.id), mine));
        for (const f of [...CAT_FIELDS, "game_id"]) if (!keep.has(f) && s[f] !== undefined) mine[f] = s[f];
      }
      return out;
    },
    /** The hub's row into a local one, except the fields in keep (local changes the hub has not taken yet). */
    catFromHub(row, hub, keep) {
      const take = (f, v) => { if (!keep.has(f)) row[f] = v; };
      if (hub.name && !/^(item \d+|meowdb|cozy market.*)$/i.test(hub.name)) take("name", hub.name);
      if (hub.category && hub.category !== "Other") take("category", hub.category);
      if (hub.favorite != null) take("favorite", !!hub.favorite);
      if (hub.last_scanned && !(Date.parse(row.last_scanned) >= Date.parse(hub.last_scanned)) && !SCAN_FIELDS.some((f) => keep.has(f))) for (const f of SCAN_FIELDS) row[f] = hub[f] ?? null;
      row.game_id = row.game_id ?? hub.game_id ?? null;
      return row;
    },
    /** A listing value against a rule of the Hunt form; op defaults to "at least". */
    statOk(value, op, min) {
      if (!Number.isFinite(value)) return false;
      const n = Number(min) || 0;
      return op === "<=" ? value <= n : op === "=" ? value === n : op === ">" ? value > n : op === "<" ? value < n : value >= n;
    },
    /** Splits a list so that the summed size of each part stays under max (one oversized entry travels alone). */
    chunkBySize(list, max, sizeOf = (x) => JSON.stringify(x).length) {
      const out = []; let part = [], size = 0;
      for (const x of list) {
        const n = sizeOf(x) + 1;
        if (part.length && size + n > max) { out.push(part); part = []; size = 0; }
        part.push(x); size += n;
      }
      if (part.length) out.push(part);
      return out;
    },
    /** List rows grouped by their own category, sub category and job (never by the first list asked for). */
    listGroups(rows) {
      const groups = new Map();
      for (const r of rows) {
        const g = { category: r.cat ?? null, sub: r.sub ?? null, job: r.job ?? null }, k = JSON.stringify(g);
        if (!groups.has(k)) groups.set(k, { ...g, rows: [] });
        groups.get(k).rows.push(r);
      }
      return [...groups.values()];
    },
    /** The next chart item to open: one that was already opened max times without arriving is skipped. */
    nextChart(ids, i, tries, max = 2) {
      while (i < ids.length && (tries[ids[i]] || 0) >= max) i++;
      if (i < ids.length) tries[ids[i]] = (tries[ids[i]] || 0) + 1;
      return i;
    },
  };

  // checked rows of a site's answer; a changed site is said out loud instead of quietly giving nothing
  const shape = (label, rows, ok) => { const r = logic.shape(rows, ok); if (r.drift) MSC.log?.("warn", `${label}: the site's data may have changed (${r.drift})`); return r.rows; };
  // what the page itself already loaded (inject.js), by path and query, used instead of asking the site again while it is fresh
  const PAGE = new Map(), PAGE_MS = 60000;
  const pageCache = {
    put(url, json, now = Date.now()) { try { const u = new URL(url, location.href); PAGE.set(u.pathname + u.search, { json, at: now }); if (PAGE.size > 40) PAGE.delete(PAGE.keys().next().value); } catch { /* not a URL */ } },
    take(url, now = Date.now()) { try { const u = new URL(url, location.href), k = u.pathname + u.search, hit = PAGE.get(k); PAGE.delete(k); return hit && now - hit.at < PAGE_MS ? hit.json : null; } catch { return null; } },
  };
  MSC.pageChannel.on((e) => { if (e.data?.__mscdata && /(^|\.)cozy\.markets$/.test(location.hostname) && !e.data.json.msc) pageCache.put(e.data.url, e.data.json); });

  // ONE table: what each website gets in the panel and the console. Decided from location.hostname; to support a new site add a row.
  //  tabs     [id, label] of the panel panes shown there (panes live in panel.js); "site" is the reader-status pane (kind decides its content)
  //  tools    footer buttons that make sense there (alerts, gaps, card, places)
  //  logRe    the log lines of that site's reader (the console can show only those); logOnly = that filter is on by default
  //  hasPanel false: the page keeps only the console dock
  const SITE_LAYOUT = [
    { id: "cozy", host: /(^|\.)cozy\.markets$/, label: "cozy.markets", gathers: "listings, stats and price history", use: "Free-market listings for MapleStory Classic items: scan them by category, keep the cheapest and the history.",
      readers: [{ key: "msc.cozy.poll.v1", label: "Public list reader (30 min)", sum: (s) => `${s.last?.pages ?? 0} page(s), ${s.last?.rows ?? 0} changed, ${s.last?.filed ?? 0} filed${s.error ? ", " + s.error : ""}` }],
      tabs: [["quick", "Quick scan"], ["lists", "Lists"], ["items", "Items"], ["hunt", "Hunt"]], tools: ["alerts", "gaps", "places"], logRe: /./, logOnly: false, hasPanel: true },
    { id: "meso", host: /(^|\.)meso\.watch$/, label: "meso.watch", gathers: "prices, sold lists and price history", use: "Price table and sold lists: whatever list you open is saved to the hub as you browse.",
      readers: [{ key: "msc.mesolist.v1", label: "World list reader", sum: (s) => `${s.world}: ${s.filed} of ${s.rows} items filed${s.unmatched ? ", " + s.unmatched + " not matched" : ""}` }],
      tabs: [["prices", "Prices"]], tools: ["alerts", "gaps"], logRe: /./, logOnly: false, hasPanel: true },
    { id: "cdn", host: /(^|\.)cdn\.meowdb\.com$/, label: "cdn.meowdb.com", gathers: "item icons", use: "Item pictures only.", tabs: [], tools: [], logRe: /./, logOnly: false, hasPanel: false },
    { id: "meowdb", host: /(^|\.)meowdb\.com$/, label: "meowdb.com", gathers: "item cards, drop rates and long market history", use: "The game database: item cards, drop rates, and the full market history of crate items.",
      tabs: [["meow", "Item and crates"]], tools: ["card", "gaps"], logRe: /./, logOnly: false, hasPanel: true },
    { id: "nexon", host: /(^|\.)nexon\.com$/, label: "nexon.com/maplestory", gathers: "Classic World news, crate rates and dyeable lists", use: "Official news: cash shop updates, crate drop rates and dyeable lists, read from the site's public post feed.",
      tabs: [["site", "News reader"]], tools: [], logRe: /nexon/i, logOnly: true, hasPanel: true, kind: "nexon" },
    { id: "g2g", host: /(^|\.)g2g\.com$/, label: "g2g.com", gathers: "the real-money price of 1k mesos", use: "Meso sellers: the price of 1000 mesos in EUR and USD, saved so the apps can show meso value in money.",
      tabs: [["site", "Meso price"]], tools: [], logRe: /g2g|meso price/i, logOnly: true, hasPanel: true, kind: "g2g" },
    { id: "kerning", host: /(^|\.)kerning\.gg$/, label: "kerning.gg", gathers: "megaphone price medians", use: "Megaphone (Super Megaphone) trade prices: open an item and its 7-day medians are saved next to the free-market price.",
      readers: [{ key: "msc.kerning.feed.v1", label: "Megaphone feed reader", sum: (s) => `${s.rows} shouts read, ${s.added ?? "?"} new` }],
      tabs: [["site", "Megaphone"]], tools: [], logRe: /kerning|megaphone/i, logOnly: true, hasPanel: true, kind: "kerning" },
    { id: "classicrank", host: /(^|\.)classicrank\.com$/, label: "classicrank.com", gathers: "how many characters wear each cash item", use: "Worn amounts per Cash Shop item (a worn item can never be traded again), read from the fashion page.",
      tabs: [["site", "Worn amounts"]], tools: [], logRe: /classicrank|worn/i, logOnly: true, hasPanel: true, kind: "classicrank" },
  ];
  const siteLayout = SITE_LAYOUT.find((s) => s.host.test(location.hostname)) || { id: "other", label: location.hostname, gathers: "nothing", use: "", tabs: [], tools: [], logRe: /./, logOnly: false, hasPanel: false };

  // what the other parts use
  Object.defineProperties(MSC, {
    SITE_LAYOUT: { get: () => SITE_LAYOUT, enumerable: true },
    siteLayout: { get: () => siteLayout, enumerable: true },
    HUB: { get: () => HUB, enumerable: true },
    MAX_PAGES: { get: () => MAX_PAGES, enumerable: true },
    DELAY_MS: { get: () => DELAY_MS, enumerable: true },
    WINDOW_SECONDS: { get: () => WINDOW_SECONDS, enumerable: true },
    CATALOG_KEY: { get: () => CATALOG_KEY, enumerable: true },
    PREFS_KEY: { get: () => PREFS_KEY, enumerable: true },
    CATEGORIES: { get: () => CATEGORIES, enumerable: true },
    SEED: { get: () => SEED, enumerable: true },
    sleep: { get: () => sleep, enumerable: true },
    clean: { get: () => clean, enumerable: true },
    h: { get: () => h, enumerable: true },
    put: { get: () => put, enumerable: true },
    slug: { get: () => slug, enumerable: true },
    itemIdOf: { get: () => itemIdOf, enumerable: true },
    ago: { get: () => ago, enumerable: true },
    guessCategory: { get: () => guessCategory, enumerable: true },
    getKey: { get: () => getKey, enumerable: true },
    setKey: { get: () => setKey, enumerable: true },
    newItem: { get: () => newItem, enumerable: true },
    genderOfId: { get: () => genderOfId, enumerable: true },
    ctl: { get: () => ctl, enumerable: true },
    logic: { get: () => logic, enumerable: true },
    shape: { get: () => shape, enumerable: true },
    pageCache: { get: () => pageCache, enumerable: true },
  });
})();
