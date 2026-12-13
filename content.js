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
  const HUB = chrome.runtime.getManifest().host_permissions.find((h) => /^http:\/\/[^/]+:8770\/\*$/.test(h)).slice(0, -2);   // one place: manifest.json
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

  // item pages go through the same learned pace as the data calls, and a "slow down" (429/503) waits (Retry-After, else longer
  // each time, up to 2 minutes) and tries the same page again: a scan that hit the limit used to skip every item left in a second
  // A fetch that gives up after 30 s: a request the site never answers must not freeze a scan (pause/resume cannot reach it).
  function tfetch(url, opts = {}, ms = 30000) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
    if (opts.signal) opts.signal.addEventListener("abort", () => ac.abort(), { once: true });
    return fetch(url, { ...opts, signal: ac.signal }).catch((e) => { if (e?.name === "AbortError" && !opts.signal?.aborted) { const x = new Error(`no answer in ${ms / 1000} s`); x.name = "TimeoutError"; throw x; } throw e; }).finally(() => clearTimeout(t));
  }
  async function fetchItemPage(id) {
    let resp, backoff = 5000;
    for (let attempt = 1; attempt <= 8; attempt++) {
      await gate();
      try { resp = await tfetch(`/items/${id}`, { credentials: "same-origin" }); }
      catch (e) { if (e?.name === "TimeoutError") { resp = { status: "timeout", ok: false, headers: new Headers() }; log("warn", `item page ${id}: no answer in 30 s, trying again (attempt ${attempt} of 8)`); continue; } resp = { status: 429, ok: false, headers: new Headers() }; }   /* blocked (Cloudflare 1015): treat as a slow-down */
      if (resp.status !== 429 && resp.status !== 503 && resp.status !== 403) { paceEvent(resp.ok ? "ok" : "error", resp.status, `/items/${id}`); break; }
      const ra = Number(resp.headers.get("retry-after")), wait = Number.isFinite(ra) && ra > 0 ? ra * 1000 : Math.max(backoff, 300000);
      paceEvent("limit", resp.status, `/items/${id}`, wait); noticeRate(wait, `/items/${id}`);
      log("warn", `item page ${id}: site said slow down (${resp.status}), waiting ${Math.round(wait / 1000)} s (attempt ${attempt} of 8)`);
      backoff = Math.min(backoff * 2, 120000); await rateWait(wait + Math.random() * 1000, Number.isFinite(ra) && ra > 0 ? `the site said to wait ${ra} s (Retry-After)` : `HTTP ${resp.status}, no wait time given, so our rule waits ${Math.round(wait / 60000)} min`);
    }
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
  const newItem = (x) => ({ id: x.id, name: x.name || `Item ${x.id}`, category: x.category || guessCategory(x.name || ""), favorite: !!x.favorite, last_scanned: x.last_scanned || null, lowest: x.lowest ?? null, listings: x.listings ?? null, game_id: x.game_id ?? null });
  // Equipment can be gender-locked: tops 1040 / 1041, overalls 1050 / 1051, bottoms 1060 / 1061 are male / female (same rule as the web apps).
  const genderOfId = (gid) => { const p = Math.floor(Number(gid) / 1000); return [1040, 1050, 1060].includes(p) ? "male" : [1041, 1051, 1061].includes(p) ? "female" : null; };

  // ---- listings ----
  // One shared gate keeps every request to the site at least DELAY_MS apart, however many run at once.
  // ---- live console: everything the extension does, as it happens (open it with the MSC console button) ----
  const LOGS = [];
  // errors are kept across page loads (the last 200), so a failure from earlier is still there to read
  const ERRKEY = "msc.errors.v1";
  // the extension's own storage (chrome.storage.local): the site's localStorage is readable by the site's scripts, so nothing of ours goes there
  const xstore = {
    get: (k) => new Promise((ok) => { try { chrome.storage.local.get(k, (o) => ok(o?.[k] ?? null)); } catch { ok(null); } }),
    set: (k, v) => { try { chrome.storage.local.set({ [k]: v }); } catch { /* extension reloaded */ } },
  };
  // older versions wrote these into the site's own storage: take them over once, then remove them there
  for (const k of [ERRKEY, "msc.dock.pos"]) { try { const v = localStorage.getItem(k); if (v != null) { xstore.get(k).then((have) => { if (have == null) xstore.set(k, JSON.parse(v)); }); localStorage.removeItem(k); } } catch { /* blocked */ } }
  try { for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); if (k?.startsWith("msc.pos.")) { const v = localStorage.getItem(k); xstore.set(k, JSON.parse(v)); localStorage.removeItem(k); } } } catch { /* blocked */ }
  let savedErrors = [];
  xstore.get(ERRKEY).then((old) => { savedErrors = Array.isArray(old) ? old : []; for (const e of savedErrors) LOGS.unshift({ t: new Date(e.t), level: "error", msg: String(e.msg) }); });
  let conOpenState = false;
  // Lines wait here and go to the hub every 3 s (and when the page is hidden), so the full log is on disk to read.
  const SHIP = []; let shipT = null;
  function ship(e, data) {
    SHIP.push({ t: e.t.toISOString(), level: e.level, msg: e.msg, host: location.hostname, page: location.pathname + location.search, step: CUR_STEP || null, data: data ?? undefined, v: EXT_VERSION });
    if (SHIP.length > 5000) SHIP.splice(0, SHIP.length - 5000);
    if (!shipT) shipT = setTimeout(flushLog, 3000);
  }
  async function flushLog() {
    shipT = null; if (!SHIP.length) return;
    const lines = SHIP.splice(0, 1000);
    try { const r = await hubCall("/api/ext-log", "POST", { lines }); if (!r?.ok) SHIP.unshift(...lines); } catch { SHIP.unshift(...lines); }
    if (SHIP.length && !shipT) shipT = setTimeout(flushLog, 3000);
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushLog(); });
  let CUR_STEP = "";
  const EXT_VERSION = (() => { try { return chrome.runtime.getManifest().version; } catch { return "?"; } })();
  /** Runs one step of a job with its name, time taken and outcome in the log (start, done or failed with the error and stack). */
  async function step(name, fn, info) {
    const prev = CUR_STEP; CUR_STEP = name; const t0 = performance.now();
    log("debug", `▶ ${name}${info ? " " + JSON.stringify(info).slice(0, 300) : ""}`);
    try { const r = await fn(); log("debug", `✔ ${name} (${Math.round(performance.now() - t0)} ms)`); return r; }
    catch (e) { log("error", `✖ ${name} failed after ${Math.round(performance.now() - t0)} ms: ${e?.message || e}`, { stack: String(e?.stack || "").slice(0, 1500) }); throw e; }
    finally { CUR_STEP = prev; }
  }
  function log(level, msg, data) {
    const e = { t: new Date(), level, msg: String(msg).slice(0, 400) };
    ship({ ...e, msg: String(msg).slice(0, 4000) }, data);
    LOGS.push(e); if (LOGS.length > 600) LOGS.shift();
    if (level === "error") { savedErrors.push({ t: e.t.toISOString(), msg: e.msg }); savedErrors = savedErrors.slice(-200); xstore.set(ERRKEY, savedErrors); }
    try { (level === "error" ? console.error : console.log)("[MSClassic]", e.msg); } catch { /* ignore */ }
    paintConsole();
    if (level === "error") openConsole(true);
  }
  document.addEventListener("msc-log", (ev) => { try { log(ev.detail?.level || "info", ev.detail?.msg || ""); } catch { /* ignore */ } });
  // The console is part of the dock now: its log opens inside the same card (one place for everything the extension says).
  function ensureConsole() { if (!bannerHost && document.documentElement) dockBuild(); }
  const fmtLine = (e) => `${e.t.toLocaleTimeString("en-GB")} ${e.level.toUpperCase().padEnd(5)} ${e.msg}`;
  function openConsole(on) { ensureConsole(); if (!dock) return; conOpenState = !!on; dock.lgBox.hidden = !on; paintConsole(); }
  function paintConsole() {
    ensureConsole(); if (!dock) return;
    dock.logBtn.textContent = `Log (${LOGS.length})`;
    dock.pz.textContent = ctl.paused ? "Resume" : "Pause";
    if (!conOpenState) return;
    const lg = dock.lg, atEnd = lg.scrollTop + lg.clientHeight >= lg.scrollHeight - 30;
    put(lg, LOGS.slice(-250).map((e) => h`<div class="${e.level}">${fmtLine(e)}</div>`));
    if (atEnd) lg.scrollTop = lg.scrollHeight;
    if (dock.st) dock.st.textContent = ctl.stopped ? "stopping" : ctl.paused ? "paused" : "";
  }
  // Pause / resume / stop for a running job: what was read so far is always kept and saved.
  const ctl = { paused: false, stopped: false };
  async function checkpoint() { while (ctl.paused && !ctl.stopped) await sleep(300); return ctl.stopped; }
  let nextSlot = 0;
  let extraDelay = 0;
  const rateLimit = { hits: 0, lastAt: null, waitedMs: 0 };
  // A rate-limit wait you can watch: a live countdown in the panel (every second) and in the app that asked (every 10 s), with why it waits that long.
  let JOB_SAY = null;   /* set while a job runs: sends a line to the app's progress */
  async function rateWait(ms, why) {
    if (ms >= 60000) try { chrome.runtime.sendMessage({ type: "msc-ban", host: location.hostname, until: Date.now() + ms }); } catch { /* extension reloading */ }   /* every tab holds too */
    const end = Date.now() + ms, at = new Date(end).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    let lastPost = 0;
    while (Date.now() < end) {
      const left = Math.max(0, Math.ceil((end - Date.now()) / 1000)), mm = Math.floor(left / 60), ss = String(left % 60).padStart(2, "0");
      const t = `Rate limited by ${location.hostname}: ${why}. Trying again in ${mm}:${ss} (at ${at}).`;
      try { banner(`MSClassic: ${t}`, { kind: "warn" }); } catch { /* panel not ready */ }
      if (JOB_SAY && Date.now() - lastPost > 10000) { lastPost = Date.now(); try { JOB_SAY(t); } catch { /* hub off */ } }
      await sleep(Math.min(1000, end - Date.now()));
    }
  }
  const noticeRate = (waitMs, url) => { rateLimit.hits++; rateLimit.lastAt = new Date().toISOString(); rateLimit.waitedMs += waitMs; try { /* the live countdown (rateWait) shows the wait */ } catch { /* banner not ready */ } try { sendToHub("/api/rate-limits", { host: location.hostname, path: String(url).split("?")[0], wait_ms: waitMs, at: rateLimit.lastAt }); } catch { /* hub off */ } };          // grows after a 429 (too many requests), shrinks again while all is well
  // While any scan runs (panel or app job) a small bar offers Pause and Stop; it goes away when the reading is idle.
  let barTimer = null, jobBanner = false;
  function touchBar() {
    if (jobBanner) return;
    try { banner(ctl.paused ? "MSClassic: paused" : "MSClassic: reading the site…", { actions: [{ label: ctl.paused ? "Resume" : "Pause", run: () => { ctl.paused = !ctl.paused; touchBar(); } }, { label: "Stop and keep what was read", run: () => { ctl.stopped = true; ctl.paused = false; hideBanner(); } }] }); } catch { /* banner not ready */ }
    clearTimeout(barTimer);
    barTimer = setTimeout(() => { if (!ctl.paused) { try { hideBanner(); } catch { /* ignore */ } ctl.stopped = false; } }, 4000);
  }
  // The pace (gap between requests) is learned in the hub (lib/pace.mjs, /api/pace): every answer is reported, the hub sends back
  // the new gap. Without the hub the old fixed gap with a small back-off is used.
  let PACE = null;
  async function loadPace() {
    if (PACE) return PACE;
    try { const r = await hubCall("/api/pace?host=" + encodeURIComponent(location.hostname)); PACE = (r?.json || r?.data || r)?.pace || null; } catch { /* hub off */ }
    if (!PACE) { PACE = { delay: DELAY_MS, local: true }; log("warn", `pace: hub not reached, fixed ${DELAY_MS} ms gap with back-off`); }
    else log("info", `pace for ${location.hostname}: ${PACE.delay} ms between requests${PACE.limitAt ? `; slowed down before at ${PACE.limitAt} ms (${PACE.limitAtTs})` : ""}; ${PACE.hits || 0} slow-downs in ${PACE.total || 0} requests`, { pace: PACE });
    return PACE;
  }
  async function paceEvent(kind, status, url, waitMs = 0) {
    if (kind === "error" && status >= 400 && status < 500 && status !== 403 && status !== 429) kind = "ok";   /* 404 and the like: the site answered fine, the item just is not there */
    if (!PACE || PACE.local) { extraDelay = kind === "ok" ? Math.max(0, extraDelay - 5) : Math.min(1500, extraDelay + 150); if (PACE) PACE.delay = DELAY_MS + extraDelay; return; }
    const before = PACE.delay;
    try { const r = await hubCall("/api/pace", "POST", { host: location.hostname, kind, status, wait_ms: waitMs }); const np = (r?.json || r?.data || r)?.pace; if (np) PACE = np; } catch { /* keep the last pace */ }
    if (PACE.delay !== before) log(kind === "ok" ? "info" : "warn", `pace ${before} → ${PACE.delay} ms: ${PACE.history?.at(-1)?.why || kind}${url ? " (" + String(url).split("?")[0] + ")" : ""}`, { pace: { delay: PACE.delay, limitAt: PACE.limitAt, hits: PACE.hits, okRun: PACE.okRun, statuses: PACE.statuses } });
  }
  // Every request to a site goes through here (or getJson / fetchItemPage, which do the same): the extension decides the speed from what
  // it learned for that site (hub /api/pace), whatever app or button asked. A slow-down answer is reported with its Retry-After.
  async function siteFetch(url, opts = {}) {
    await gate();
    let r;
    try { r = await tfetch(url, opts); }
    catch (e) { if (e?.name !== "AbortError" && e?.name !== "TimeoutError") paceEvent("limit", "blocked", String(url), 300000); throw e; }
    const slow = r.status === 429 || r.status === 503 || r.status === 403, ra = Number(r.headers.get("retry-after"));
    paceEvent(slow ? "limit" : r.ok ? "ok" : "error", r.status, String(url), slow && Number.isFinite(ra) && ra > 0 ? ra * 1000 : 0);
    return r;
  }
  async function gate() {
    touchBar();
    await loadPace();
    // the slot comes from the extension's one clock per site (background.js), shared by every tab; this tab's own clock only if that is unreachable
    let wait = null;
    try { wait = (await chrome.runtime.sendMessage({ type: "msc-slot", host: location.hostname, delay: PACE.delay }))?.wait; } catch { /* extension reloading */ }
    if (!Number.isFinite(wait)) { const now = Date.now(); wait = Math.max(0, nextSlot - now); nextSlot = Math.max(now, nextSlot) + PACE.delay; }
    if (wait > 1500) log("info", `waiting ${Math.round(wait / 1000)} s for this site's shared slot (another tab is using it, or a block is running)`);
    if (wait) await sleep(wait);
  }
  // A polite GET: honours Retry-After on 429/503, backs off exponentially, and slows every later request down a little.
  async function getJson(url, tries = 6) {
    let backoff = 2000;
    for (let attempt = 1; ; attempt++) {
      await gate();
      const t0 = performance.now();
      let resp;
      try { resp = await tfetch(url, { credentials: "same-origin" }); }
      catch (e) {
        if (e?.name === "TimeoutError" && attempt < tries) { log("warn", `GET ${url.split("?")[0]}: no answer in 30 s, asking again (attempt ${attempt} of ${tries})`); continue; }
        // the request never got an answer (site down, blocked, offline, or a challenge page): say so, wait and try again
        log("error", `GET ${url.split("?")[0]} got no answer (${e.message}). Page title: "${document.title}", online: ${navigator.onLine}, attempt ${attempt} of ${tries}`, { name: e?.name, stack: String(e?.stack || "").slice(0, 800) });
        /* "Failed to fetch" on a site that answers pages is Cloudflare's block (error 1015, no CORS headers): a slow-down, and
           retrying every few seconds only makes the ban longer; wait for it to lift (5 min, then 10, 20, up to 40) */
        const w = Math.min(300000 * 2 ** (attempt - 1), 2400000); paceEvent("limit", "blocked", url, w);
        if (attempt < tries) { noticeRate(w, url); log("warn", `blocked by ${location.hostname} (rate limit): waiting ${Math.round(w / 60000)} min before trying again`); await rateWait(w, `blocked, the site gives no wait time, so our rule waits ${Math.round(w / 60000)} min (5, then 10, 20, 40)`); continue; }
        throw new Error(`${location.hostname} did not answer (network error or blocked). Open ${location.origin} in this tab and check it loads, then try again.`);
      }
      // what the site said: status, time, size and the headers that tell about limits, caching and bot checks
      const H = {}; for (const k of ["retry-after", "x-ratelimit-limit", "x-ratelimit-remaining", "x-ratelimit-reset", "ratelimit-limit", "ratelimit-remaining", "ratelimit-reset", "content-type", "content-length", "cf-ray", "cf-cache-status", "age", "server"]) { const v = resp.headers.get(k); if (v) H[k] = v; }
      const ms = Math.round(performance.now() - t0);
      log(resp.ok ? "info" : "warn", `GET ${url} -> ${resp.status} (${ms} ms, gap ${PACE?.delay ?? DELAY_MS} ms, attempt ${attempt})`, { status: resp.status, ms, headers: H, attempt });
      // a site that is about to limit us says so in its headers: slow down before the 429
      const left = Number(H["x-ratelimit-remaining"] ?? H["ratelimit-remaining"]);
      if (Number.isFinite(left) && left <= 2) { log("warn", `only ${left} requests left in this window (headers): slowing down first`, { headers: H }); paceEvent("limit", "remaining-" + left, url); }
      if (resp.ok) {
        // a challenge or login page instead of the data: the request was not really answered
        if (!/json/i.test(H["content-type"] || "json")) { const txt = await resp.text(); log("error", `expected JSON from ${url.split("?")[0]} but got ${H["content-type"]} (${txt.length} chars): "${txt.replace(/\s+/g, " ").slice(0, 300)}"`, { headers: H }); paceEvent("limit", "challenge", url); if (attempt < tries) { await sleep(PACE?.delay * 4 || 3000); continue; } throw new Error(`${location.hostname} answered with a page instead of data (bot check or login?). Open ${location.origin} in this tab, then try again.`); }
        paceEvent("ok", resp.status, url); return resp.json();
      }
      if ((resp.status === 429 || resp.status === 503 || (resp.status === 403 && attempt <= 3)) && attempt < tries) {   // 403 is often a short bot-check or rate block: wait and retry a few times, politely (no disguise); if it stays, the error says so
        const ra = Number(resp.headers.get("retry-after")), given = Number.isFinite(ra) && ra > 0;
        // a 403 here is Cloudflare's block (error 1015) already starting: asking again in seconds only makes it longer, so it waits like a block
        const blockWait = Math.min(300000 * 2 ** (attempt - 1), 2400000);
        const wait = given ? ra * 1000 : resp.status === 403 ? blockWait : backoff;
        paceEvent("limit", resp.status, url, wait);
        noticeRate(wait, url);
        log("warn", `site said slow down (${resp.status}): waiting ${Math.round(wait / 1000)} s, attempt ${attempt} of ${tries}`);
        backoff = Math.min(backoff * 2, 60000);
        await rateWait(wait + Math.random() * 500, given ? `the site said to wait ${ra} s (Retry-After)` : resp.status === 403 ? `HTTP 403 (a block), no wait time given, so our rule waits ${Math.round(wait / 60000)} min (5, then 10, 20, 40)` : `HTTP ${resp.status}, no wait time given, so our rule waits ${Math.round(wait / 1000)} s (doubling each time)`);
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

  // Market history for one item, from the site's own data: today's market numbers (listed, sold, medians, volume) and the sales of the last
  // 7 days with who sold, shop name, channel, room and price. Saved to the hub (one row per sale, never twice), so every item builds a history.
  async function captureHistory(id, onStatus = () => {}) {
    const d = await getJson(`/api/items/${id}`);
    if (d && d.stats) await sendToHub("/api/market-snapshot", { item_id: id, stats: d.stats, source: location.hostname });
    const rows = [];
    for (let page = 1; page <= 3; page++) {
      onStatus(`${id}: sales page ${page}`);
      const j = await getJson(`/api/items/${id}/sightings?page=${page}&size=100&sort=price&dir=asc&within=604800&show=sold&group=1`);
      for (const r of j.rows || []) if (r.sold) rows.push({ sold_at: new Date(r.at * 1000).toISOString(), price: Number.isFinite(r.unit_price) ? r.unit_price : r.price, qty: r.qty ?? 1, shop: r.shop ?? null, shop_title: r.shop_title ?? null, channel: r.channel ?? null, room: r.fm_room ?? null, map_name: r.map_name ?? r.map ?? null, stats: r.stats || null });
      if (page >= (j.pages || 1)) break;
    }
    if (rows.length) await sendToHub("/api/sales", { item_id: id, rows });
    return rows.length;
  }

  // An item the hub has no cozy.markets id for (its own number, 5,000,000 and up, or a page that answered 404): find it with the
  // site's own search by its exact name, tell the hub its real id (the hub moves the item there), and return that id; null if the site has no such item.
  const normName = (t) => String(t || "").toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ").trim();
  async function cozyIdFor(hubId) {
    let it = null;
    try { it = (await getHub(`/api/items/${hubId}`))?.item; } catch { /* hub off */ }
    return it?.name ? findByName(it.name, it.site_category, hubId) : null;
  }
  // The site's id for an item name (exact match, any category, the given one first); hubId: the hub's item to move to it.
  async function findByName(name, firstCat, hubId = null) {
    const want = normName(name), it = { site_category: firstCat };
    // the search needs a category: the one the hub knows first, then every other one
    for (const cat of [...new Set([it.site_category, "Equip", "Use", "Etc", "Setup", "Cash"].filter((c) => ["Equip", "Use", "Etc", "Setup", "Cash"].includes(c)))]) {
      if (await checkpoint()) return null;
      const q = new URLSearchParams({ cat, q: name, size: "100" });
      let rows = [];
      try { rows = (await getJson(`/api/items?${q}`)).rows || []; } catch { continue; }
      const hit = rows.find((r) => normName(r.name) === want);
      if (hit) {
        log("ok", `found "${name}" on ${location.hostname} with its search: id ${hit.id} (hub had ${hubId})`);
        if (hubId && Number(hit.id) !== Number(hubId)) try { await sendToHub("/api/items/relink", { from: hubId, to: hit.id }); } catch { /* hub off: next scan finds it again */ }
        return Number(hit.id);
      }
    }
    log("warn", `"${name}"${hubId ? ` (hub ${hubId})` : ""} is not on ${location.hostname}: its search has no item with that exact name`);
    return null;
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
    // remember where every item sits in the game (category, sub category, class, level) for the hub's item database
    try { await sendToHub("/api/item-places", { rows: arr.map((r) => ({ id: r.id, cat: r.cat ?? null, sub: r.sub ?? null, job: r.job ?? null, lvl: Number.isFinite(r.lvl) ? r.lvl : null })) }); } catch { /* hub off */ }
    return arr;
  }

  // Base stats, level, stat ranges and the game's item id for one item (the site's item data).
  async function itemDetail(id) {
    const d = await getJson(`/api/items/${id}?chart=cols`);
    const info = d.info || {};
    return { id, name: d.name, type: info.type ?? null, subtype: info.subtype ?? null, level: info.levelReq ?? null, game_id: info.iconKey ? Number(info.iconKey) : null, base_stats: info.stats || {}, stat_ranges: d.stat_ranges || {}, market: d.stats || null, captured_at: new Date().toISOString() };
  }

  // Run tasks with limited parallelism; the gate above still spaces the requests.
  captureListings = ((f) => (id, ...a) => step(`captureListings ${id}`, () => f(id, ...a)))(captureListings);
  captureHistory = ((f) => (id, ...a) => step(`captureHistory ${id}`, () => f(id, ...a)))(captureHistory);
  listItems = ((f) => (params, ...a) => step("listItems", () => f(params, ...a), params))(listItems);
  itemDetail = ((f) => (id) => step(`itemDetail ${id}`, () => f(id)))(itemDetail);
  // anything that breaks without being caught still reaches the log
  window.addEventListener("error", (ev) => log("error", `page error: ${ev.message} at ${ev.filename}:${ev.lineno}`, { stack: String(ev.error?.stack || "").slice(0, 1500) }));
  window.addEventListener("unhandledrejection", (ev) => log("error", `unhandled: ${ev.reason?.message || ev.reason}`, { stack: String(ev.reason?.stack || "").slice(0, 1500) }));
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
    /* Same tokens as the web apps (web-apps/shared/design/tokens.css): square corners, gold accent, 4px grid. */
    .panel { --bg:#151718; --bg2:#1b1e20; --panel:#202325; --panel2:#272b2e; --line:#3a4048; --fg:#e6e3de; --muted:#9aa2ae; --accent:#f0952e; --accent-fg:#1a1206; --link:#87b1d7; --ok:#96c79c; --warn:#c7b073; --bad:#db9393;
      position:fixed; right:12px; bottom:12px; z-index:2147483647; width:min(420px, calc(100vw - 24px)); max-height:86vh; display:flex; flex-direction:column;
      background:var(--bg); color:var(--fg); border:1px solid var(--line); box-shadow:0 8px 24px rgba(0,0,0,.45);
      font:13px/1.4 "Segoe UI Variable","Segoe UI",system-ui,-apple-system,sans-serif; zoom:var(--scale,1); }
    @media (prefers-color-scheme: light) { .panel.auto { --bg:#f3e7cf; --bg2:#ead9b8; --panel:#fffaf0; --panel2:#f6ebd3; --line:#d9b98a; --fg:#3b2410; --muted:#7a5d3c; --accent:#e0761f; --accent-fg:#fff; --link:#456d92; --ok:#366341; --warn:#6b592f; --bad:#9e5151; box-shadow:0 4px 12px rgba(0,0,0,.18); } }
    .panel.light { --bg:#f3e7cf; --bg2:#ead9b8; --panel:#fffaf0; --panel2:#f6ebd3; --line:#d9b98a; --fg:#3b2410; --muted:#7a5d3c; --accent:#e0761f; --accent-fg:#fff; --link:#456d92; --ok:#366341; --warn:#6b592f; --bad:#9e5151; box-shadow:0 4px 12px rgba(0,0,0,.18); }
    header { display:flex; align-items:center; gap:6px; padding:8px 10px; background:var(--bg2); border-bottom:1px solid var(--line); }
    .brand { flex:1; min-width:0; }
    header h1 { font-size:14px; margin:0; letter-spacing:.02em; }
    header small { display:block; color:var(--muted); font-size:11px; }
    .chips { display:flex; flex-wrap:wrap; gap:4px; } .chipbox { display:inline-flex; align-items:center; gap:4px; padding:2px 8px; border:1px solid var(--line); border-radius:99px; cursor:pointer; background:var(--panel); } .chipbox:has(input:checked) { background:var(--accent); color:var(--accent-fg); border-color:var(--accent); } .chipbox input { accent-color:var(--accent); } .chipbox--any { border-style:dashed; }
    .trash { background:transparent; border:1px solid var(--line); color:var(--fg); border-radius:6px; cursor:pointer; padding:2px 7px; } .trash:hover:not(:disabled) { border-color:#c44; color:#e66; } .trash:disabled { opacity:.35; cursor:default; }
    .slotsrow { margin:4px 0; padding:6px 8px; border:1px solid var(--accent); border-radius:8px; background:color-mix(in srgb, var(--accent) 10%, transparent); } .slotsfield select { font-weight:700; }
    .body { overflow:auto; display:flex; flex-direction:column; min-height:0; flex:1; }
    .tabs { display:flex; gap:0; background:var(--bg2); border-bottom:1px solid var(--line); position:sticky; top:0; z-index:1; }
    .tabs button { flex:1; background:none; border:0; border-bottom:2px solid transparent; color:var(--muted); padding:8px 6px; font-weight:600; min-height:0; }
    .tabs button:hover { color:var(--fg); border-color:var(--line); }
    .tabs button[aria-selected=true] { color:var(--accent); border-bottom-color:var(--accent); }
    .panes { padding:8px 10px; display:grid; gap:8px; }
    .pane { display:none; gap:8px; } .pane.on { display:grid; }
    .card { background:var(--panel); border:1px solid var(--line); padding:8px; display:grid; gap:6px; }
    .card h2 { margin:0; font-size:12px; text-transform:uppercase; letter-spacing:.06em; color:var(--muted); display:flex; align-items:center; gap:6px; }
    .card p { margin:0; }
    .step { display:inline-grid; place-items:center; width:16px; height:16px; background:var(--accent); color:var(--accent-fg); font-size:11px; font-weight:700; letter-spacing:0; }
    .row { display:flex; gap:6px; align-items:center; flex-wrap:wrap; }
    .field { display:flex; flex-direction:column; gap:2px; font-size:11px; color:var(--muted); }
    .field input[type=number] { width:4.5em; }
    input[type=text], input[type=search], input[type=number], select { background:var(--bg); color:var(--fg); border:1px solid var(--line); padding:5px 8px; font:inherit; min-height:30px; box-sizing:border-box; }
    input[type=text], input[type=search] { flex:1; min-width:0; }
    select { appearance:none; padding-right:26px; background-image:linear-gradient(45deg, transparent 50%, var(--muted) 50%), linear-gradient(135deg, var(--muted) 50%, transparent 50%); background-position:calc(100% - 14px) 55%, calc(100% - 9px) 55%; background-size:5px 5px, 5px 5px; background-repeat:no-repeat; cursor:pointer; }
    select:hover, input:hover { border-color:var(--accent); }
    input[type=number] { appearance:textfield; -moz-appearance:textfield; text-align:center; }
    input[type=number]::-webkit-outer-spin-button, input[type=number]::-webkit-inner-spin-button { appearance:none; margin:0; }
    .field select, .field input { width:100%; }
    button { background:var(--panel2); color:var(--fg); border:1px solid var(--line); padding:5px 10px; font:inherit; min-height:30px; cursor:pointer; }
    button:hover { border-color:var(--accent); }
    button:focus-visible, input:focus-visible, select:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
    button.primary { background:var(--accent); color:var(--accent-fg); border-color:var(--accent); font-weight:700; }
    button.wide { flex:1; }
    button:disabled { opacity:.5; cursor:not-allowed; }
    .list { max-height:34vh; overflow:auto; border:1px solid var(--line); background:var(--bg); }
    .grp { position:sticky; top:0; background:var(--bg2); color:var(--accent); font-size:11px; font-weight:700; letter-spacing:.06em; text-transform:uppercase; padding:3px 8px; border-bottom:1px solid var(--line); }
    .item { display:grid; grid-template-columns:auto auto 1fr auto; gap:6px; align-items:center; padding:6px 8px; border-bottom:1px solid var(--line); }
    .item:last-child { border-bottom:0; }
    .item:hover { background:var(--panel); }
    .name { font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .meta { color:var(--muted); font-size:12px; }
    .star { background:none; border:0; padding:0; min-height:0; font-size:16px; color:var(--muted); }
    .star.on { color:var(--accent); }
    .stale { color:var(--warn); } .fresh { color:var(--ok); } .never { color:var(--bad); }
    .chip { display:inline-block; font-size:11px; padding:0 6px; background:var(--panel2); border:1px solid var(--line); color:var(--muted); }
    .chip.good { color:var(--ok); border-color:var(--ok); }
    .seg2 { display:flex; flex-wrap:wrap; gap:4px; } .seg2 button { border:1px solid var(--line); background:transparent; color:var(--fg); border-radius:999px; padding:3px 10px; cursor:pointer; font:inherit; }
    .seg2 button.on { background:var(--accent); color:var(--accent-fg); border-color:var(--accent); font-weight:700; }
    .hits { width:100%; border-collapse:collapse; font-size:11.5px; table-layout:auto; }
    .hits th { text-align:left; font-weight:600; color:var(--muted); padding:4px 6px; border-bottom:1px solid var(--line); white-space:nowrap; }
    .hits td { padding:4px 6px; border-bottom:1px solid var(--line); vertical-align:top; }
    .hits td.price { white-space:nowrap; font-weight:700; } .hits .stats .chip { white-space:nowrap; }
    .hit { padding:6px 8px; border-bottom:1px solid var(--line); display:grid; gap:2px; }
    .hit:last-child { border-bottom:0; }
    .hit__top { display:flex; gap:8px; align-items:baseline; }
    .hit__top .name { flex:1; min-width:0; }
    .hit .price { color:var(--accent); font-variant-numeric:tabular-nums; }
    .hit a { color:var(--link); text-decoration:none; } .hit a:hover { text-decoration:underline; }
    .mini { min-height:0; padding:1px 6px; font-size:11px; text-transform:none; letter-spacing:0; margin-left:auto; }
    .grow { flex:1; min-width:6em; } .grow input { width:100%; box-sizing:border-box; }
    .prow { display:grid; grid-template-columns:auto 1fr auto auto auto; gap:6px; align-items:center; padding:5px 8px; border-bottom:1px solid var(--line); }
    .prow:last-child { border-bottom:0; }
    .srow { display:flex; gap:6px; align-items:center; margin-bottom:4px; }
    .srow select { flex:1; min-width:0; } .srow input { width:4em; }
    #toolsBox summary { cursor:pointer; color:var(--muted); font-size:12px; } #toolsBox[open] summary { margin-bottom:6px; }
    .big { font-size:15px; font-weight:700; padding:4px 0; }
    #foot { border-top:1px solid var(--line); background:var(--bg2); padding:6px 10px; }
    .status { min-height:1.4em; font-size:12px; color:var(--muted); white-space:pre-wrap; }
    .status.ok { color:var(--ok); } .status.warn { color:var(--warn); } .status.bad { color:var(--bad); }
    progress { width:100%; height:6px; accent-color:var(--accent); }
    .hidden, [hidden] { display:none !important; }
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
      const r = await getHub("/api/items?limit=20000&fields=name,category,favorite,last_scanned,lowest,listings,game_id");
      hubOn = true;
      try { const g = (await getHub("/api/prefs?keys=gender")).prefs?.gender?.value; if (g === "male" || g === "female" || g === "any") prefs.gender = g; } catch { /* hub older than this setting */ }
      for (const h of r.items) {
        const have = catalog.find((c) => c.id === h.id);
        if (have) have.game_id = have.game_id ?? h.game_id ?? null;
        else catalog.push(newItem({ id: h.id, name: h.name, category: h.category, favorite: !!h.favorite, last_scanned: h.last_scanned, lowest: h.lowest, listings: h.listings, game_id: h.game_id }));
      }
      await setKey(CATALOG_KEY, catalog);
    } catch { /* hub off: the local list is used */ }

    const host = document.createElement("div");
    host.id = "msc-panel-host";
    const root = host.attachShadow({ mode: "open" });
    put(root, h`<style>${STYLE}</style>
      <div class="panel ${prefs.theme}" style="--scale:${prefs.scale}">
        <header>
          <div class="brand"><h1>MSClassic Market</h1><small id="ver"></small> <small id="verCheck" class="meta"></small> <button id="verRefresh" class="mini" type="button" title="Check the hub's version again">Refresh</button> <button id="getIcons" class="mini" type="button" title="Save every missing skill and item icon in the hub now">Get icons</button> <small id="iconsLeft" class="meta"></small></div>
          <button id="theme" title="Theme: match browser, dark or light" aria-label="Change theme">◐</button>
          <select id="scale" title="Text size" aria-label="Text size">
            <option value="0.9">A−</option><option value="1">A</option><option value="1.15">A+</option><option value="1.3">A++</option>
          </select>
          <button id="min" title="Minimise" aria-label="Minimise panel">–</button>
        </header>
        <div class="body" id="body">
          <nav class="tabs" id="tabs" role="tablist" aria-label="Sections"></nav>
          <div class="panes">

            <section class="pane" data-pane="items" role="tabpanel">
              <div class="card">
                <h2>Lists <span class="meta">saved filters: show them, scan them</span></h2>
                <div class="row">
                  <button id="favScan" class="primary" title="Scan every item of all your starred lists, one after another">★ Scan favourite lists</button>
                  <button id="favShow" title="Show the items of all starred lists together">Show them</button>
                </div>
                <div class="list" id="presets" role="list"></div>
                <div class="row"><button id="presetSave" title="Save the name filter and type chosen below as a new list">+ Save current filter as a list</button></div>
              </div>
              <div class="card">
                <h2><span class="step">1</span> Add items</h2>
                <div class="row">
                  <input id="q" type="search" placeholder="Name, ID or item URL…" aria-label="Add item by name, ID or URL">
                  <button id="add" class="primary">Add</button>
                </div>
                <div class="row">
                  <button id="pageAdd" title="Add every item link on this page">+ Items on this page</button>
                  <button id="listAll" title="Walk every page of this list (pager) and add all items with their usual price">Add whole list</button>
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
                <h2><span class="step">1</span> Which items <button id="hFromPage" class="mini" title="Copy type, class, level and name from the list open in this tab">Use this page's list</button></h2>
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
                <h2><span class="step">2</span> Stats it must have <button type="button" id="hAddStat" class="mini" title="Add another stat">+ Add stat</button>
                  <select id="hMatch" class="mini" aria-label="How the stats combine"><option value="all">all of these</option><option value="any">any of these</option></select></h2>
                <div class="row slotsrow"><label class="field grow slotsfield">Upgrade slots <select id="hSlots" aria-label="Upgrade slots left"><option value="">any number</option><option value="clean">clean (all slots free)</option><option value="1">at least 1</option><option value="2">at least 2</option><option value="3">at least 3</option><option value="4">at least 4</option><option value="5">at least 5</option><option value="6">at least 6</option><option value="7">at least 7</option></select></label></div>
                <div id="hStats"></div>
              </div>
              <div class="card">
                <h2><span class="step">3</span> Scan and sort</h2>
                <div class="row">
                  <label class="field">Listed within <select id="hWin" aria-label="Listed within">
                    <option value="1800">30 min</option><option value="3600" selected>1 hour</option><option value="21600">6 hours</option><option value="86400">24 hours</option>
                  </select></label>
                  
                  <label class="field">Sort <select id="hSort" aria-label="Sort">
                    <option value="price">Cheapest first</option><option value="newest">Newest first</option><option value="stat">Highest stats first</option>
                  </select></label>
                </div>
                <div class="row">
                  <button id="hGo" class="primary wide">Scan these items</button>
                  <button id="hAgain" title="Change the numbers above and press this: the saved scan is filtered again, nothing is requested from the site">Filter saved scan</button>
                </div>
                <progress id="hProg" value="0" max="1" class="hidden"></progress>
                <div class="status" id="hStatus" role="status"></div>
              </div>
              <div class="list" id="hResults"></div>
            </section>

            <section class="pane" data-pane="prices" role="tabpanel">
              <div class="card">
                <h2>meso.watch prices</h2>
                <p class="meta">Nothing to click: the table data this page loads is read and saved to the hub, no scrolling needed.</p>
                <label class="meta"><input type="checkbox" id="autoSave"> Save prices automatically</label>
                <div class="big" id="mesoBox">Waiting for the page's data…</div>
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
              <button id="capture" title="Save this page and what the site calls, for learning">Capture this page</button>
              <button id="places" title="Read the site's category lists once so the hub knows every item's category and sub category">Save item categories</button>
            </div>
            <div class="status" id="alerts-box" role="status"></div>
          </details>
          <progress id="prog" value="0" max="1" class="hidden"></progress>
          <div class="status" id="status" role="status" aria-live="polite"></div>
        </footer>
      </div>`);
    document.documentElement.appendChild(host);
    try { mscMovable(root.querySelector(".panel"), root.querySelector("header"), "panel"); } catch { /* fixed place */ }
    // the mouse wheel over a number box or a dropdown changes its value (the page does not scroll while you do)
    root.addEventListener("wheel", (e) => {
      const t = e.target; if (!t || !t.matches) return;
      if (t.matches("input[type=number]")) { e.preventDefault(); const st = Number(t.step) || 1, v = Number(t.value) || 0, lo = t.min === "" ? -Infinity : Number(t.min), hi = t.max === "" ? Infinity : Number(t.max); t.value = String(Math.min(hi, Math.max(lo, v + (e.deltaY < 0 ? st : -st)))); t.dispatchEvent(new Event("input", { bubbles: true })); t.dispatchEvent(new Event("change", { bubbles: true })); }
      else if (t.matches("select")) { e.preventDefault(); const i = t.selectedIndex + (e.deltaY > 0 ? 1 : -1); if (i >= 0 && i < t.options.length) { t.selectedIndex = i; t.dispatchEvent(new Event("change", { bubbles: true })); } }
    }, { passive: false });
    const $ = (sel) => root.querySelector(sel);
    const status = (text, kind = "") => { const s = $("#status"); s.textContent = text; s.className = "status " + kind; try { if (kind === "bad" || kind === "warn" || kind === "ok") { log(kind === "bad" ? "error" : kind, text); if (!jobBanner) banner(String(text), { kind: kind === "bad" ? "bad" : kind }); } /* a running job keeps the dock for its own progress */ } catch { /* the dock is optional */ } };   // the result also shows in the dock, the one card
    const siteName = /meso\.watch$/.test(location.hostname) ? "meso.watch reader" : /cozy\.markets$/.test(location.hostname) ? "cozy.markets reader" : location.hostname;
    $("#ver").textContent = `v${chrome.runtime.getManifest().version} · ${siteName} · hub ${hubOn ? "on" : "off"}`;
    // version check: is the hub's extension newer than the one running here? (Refresh checks again.)
    const checkVersion = async () => { const out = $("#verCheck"); if (!out) return; out.textContent = "checking…"; try { const h = await getHub("/api/extension/build"); const mine = chrome.runtime.getManifest().version; out.textContent = h.version === mine ? `up to date (v${mine})` : `new version v${h.version} is on the hub: reload the extension at chrome://extensions`; out.className = "meta " + (h.version === mine ? "ok" : "warn"); } catch { out.textContent = "could not reach the hub to check"; } };
    $("#verRefresh")?.addEventListener("click", checkVersion); checkVersion();
    // icons: how many are still missing in the hub; the button fetches them all (the same as clicking the toolbar button)
    const iconsLeftNow = async () => { try { const r = await chrome.runtime.sendMessage({ type: "msc-icons-left" }); const el = $("#iconsLeft"); if (el) el.textContent = r?.n == null ? "hub not running" : r.n ? `${r.n} icons missing${r.running ? ", fetching…" : ""}` : "all icons saved"; return r; } catch { return null; } };
    $("#getIcons")?.addEventListener("click", async () => { try { await chrome.runtime.sendMessage({ type: "msc-get-icons" }); } catch { /* reloading */ } const t = setInterval(async () => { const r = await iconsLeftNow(); if (!r?.running) clearInterval(t); }, 3000); iconsLeftNow(); });
    iconsLeftNow();
    // Sections: only the ones that make sense on this site, so each site shows its own clear set.
    const mode = /meso\.watch$/.test(location.hostname) ? "meso" : /cozy\.markets$/.test(location.hostname) ? "cozy" : "other";
    const TABS = { cozy: [["items", "Items"], ["hunt", "Hunt"]], meso: [["prices", "Prices"]], other: [] }[mode];   // Tools live in the footer on every site
    const showTab = (id) => {
      if (!TABS.length) return;
      if (!TABS.some(([k]) => k === id)) id = TABS[0][0];
      prefs.tab = id; savePrefs();
      root.querySelectorAll(".pane").forEach((p) => p.classList.toggle("on", p.dataset.pane === id));
      root.querySelectorAll("#tabs button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === id)));
    };
    if (!TABS.length) { $("#tabs").hidden = true; $("#toolsBox").open = true; }
    put($("#tabs"), TABS.map(([k, label]) => h`<button type="button" role="tab" data-tab="${k}">${label}</button>`));
    $("#tabs").addEventListener("click", (e) => { const b = e.target.closest("[data-tab]"); if (b) showTab(b.dataset.tab); });
    if (mode === "meso") {
      const seen = new Set();
      const box = $("#mesoBox");
      $("#autoSave").checked = prefs.autoSave !== false;
      $("#autoSave").addEventListener("change", (e) => { prefs.autoSave = e.target.checked; savePrefs(); });
      document.addEventListener("msc-meso-saved", (e) => { for (const n of e.detail.names) seen.add(n); box.textContent = `${seen.size} items saved · last at ${new Date().toLocaleTimeString()}`; status("meso.watch prices saved to the hub.", "ok"); });
      status("meso.watch: open the price table; its data is read and saved automatically.");
    }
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
    $("#favScan").addEventListener("click", () => runScan(favItems().map((i) => i.id)));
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

    function render() {
      const rows = shown();
      let lastGroup = null;
      put($("#list"), rows.length ? rows.map((it) => h`${prefs.sort === "category" && it.category !== lastGroup ? h`<div class="grp">${(lastGroup = it.category) || "Other"}</div>` : ""}
        <div class="item" role="listitem" data-id="${it.id}">
          <input type="checkbox" data-sel="${it.id}" aria-label="Select ${it.name}" ?checked=${selected.has(it.id)}>
          <button class="star ${it.favorite ? "on" : ""}" data-fav="${it.id}" title="Favourite" aria-label="Favourite">★</button>
          <div style="min-width:0">
            <div class="name" title="${it.name}">${it.name}</div>
            <div class="meta"><span class="chip">${it.category}</span> ID ${it.id} · <span class="${freshClass(it)}">scanned ${ago(it.last_scanned)}</span>${it.lowest ? ` · low ${it.lowest.toLocaleString("en-US")}` : ""}</div>
          </div>
          <div class="row" style="gap:4px">
            <select data-cat="${it.id}" aria-label="Category for ${it.name}">${CATEGORIES.map((c) => h`<option ?selected=${c === it.category}>${c}</option>`)}</select>
            <button data-del="${it.id}" title="Remove from list" aria-label="Remove ${it.name}">×</button>
          </div>
        </div>`) : h`<div class="empty">Nothing here yet. Open an item list on cozy.markets and press “+ Items on this page”, or type an ID.</div>`);
      $("#nfCount").textContent = `${rows.length} shown`;
      $("#selCount").textContent = `${selected.size} selected`;
      $("#pageCount").textContent = `${itemsOnThisPage().length} item links on this page`;
      $("#scan").textContent = selected.size ? `Scan ${selected.size} selected` : "Scan selected";
      fillCats(); renderPresets();
    }

    $("#nf").value = prefs.nameFilter || "";
    $("#nf").addEventListener("input", (e) => { prefs.nameFilter = e.target.value; savePrefs(); render(); });
    $("#cat").addEventListener("change", (e) => { prefs.filter = e.target.value; savePrefs(); render(); });
    $("#sort").addEventListener("change", (e) => { prefs.sort = e.target.value; savePrefs(); render(); });
    $("#favs").addEventListener("change", (e) => { prefs.favsOnly = e.target.checked; savePrefs(); render(); });
    $("#gender").addEventListener("change", (e) => { prefs.gender = e.target.value; savePrefs(); $("#hGender").value = prefs.gender; render(); });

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

    // One found listing, with everything needed to walk to it: price, how long ago, where (channel, room, map), who and the shop name.
    const whereOf = (r) => [r.channel != null ? `Ch ${r.channel}` : null, r.room != null ? `Room ${r.room}` : null, /^free market\s*<\d+>$/i.test(String(r.map_name || "").trim()) ? null : r.map_name].filter(Boolean).join(" \u00b7 ");   // the room is already said: no second "Free Market <n>"
    // One listing = one table row (compact: the list is a table, the columns are the things you compare). Rows are wrapped by hitTable().
    const hitHtml = ({ name, lvl, href, r, line }) => h`
      <tr class="hit" role="row">
        <td class="price">${fmt(r.price)}</td>
        <td><span class="name" title="${name}">${name}</span>${lvl != null ? h` <span class="meta">Lv ${lvl}</span>` : ""}</td>
        <td class="stats">${line || ""}</td>
        <td class="meta">${r.listed_at ? (ago(r.listed_at)) : "unknown"}</td>
        <td class="meta">${whereOf(r) || "unknown"}</td>
        <td class="meta">${r.shop ? (r.shop) : "unknown"}${r.shop_title ? h`<br>“${r.shop_title}”` : ""}</td>
        <td>${href ? h`<a href="${href}">open</a>` : ""}</td>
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
      $("#scan").disabled = busy; $("#capture").disabled = busy; $("#prog").classList.toggle("hidden", !busy);
    }
    // icons the hub does not have yet are read from the site's own icon address and saved to the hub (the web apps show them)
    async function uploadMissingIcons(ids) {
      try {
        const missing = new Set((await getHub("/api/icons/missing?limit=3000")).ids);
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
    $("#scan").addEventListener("click", () => runScan([...selected]));

    // Learning: save this page (HTML, scripts, styles) and the network and click log to the hub.
    $("#capture").addEventListener("click", async () => {
      setBusy(true);
      try {
        const resources = [
          ...[...document.scripts].map((s) => ({ kind: "script", src: s.src || null, inline: s.src ? null : s.textContent.length })),
          ...[...document.querySelectorAll('link[rel="stylesheet"],link[rel="modulepreload"],link[rel="preload"]')].map((l) => ({ kind: l.rel, href: l.href })),
        ];
        // everything the page loaded (scripts and stylesheets, from the browser's own cache) and its visible text: more than a screenshot could show
        const sources = [];
        const urls = [...new Set([...document.scripts].map((s) => s.src).filter(Boolean).concat([...document.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.href)))].filter((u) => u.startsWith(location.origin));
        for (const u of urls.slice(0, 60)) { try { const r = await siteFetch(u, { credentials: "same-origin" }); if (!r.ok) continue; const t = await r.text(); if (t.length < 4e6) sources.push({ url: u, kind: u.split("?")[0].endsWith(".css") ? "style" : "script", text: t }); } catch { /* cross-origin or gone */ } }
        const net = await getKey(NET_KEY, netBuffer);
        const res = await sendToHub("/api/research/capture", {
          site: location.hostname, url: location.href, title: document.title, reason: "manual",
          html: "<!doctype html>\n" + document.documentElement.outerHTML, net, resources, sources, text: document.body ? document.body.innerText : "",
        });
        status(`Captured this page for learning: ${res.saved}`, "ok");
      } catch (err) {
        status(`Could not save the capture (${err.message}). Start the hub first.`, "bad");
      } finally {
        setBusy(false);
      }
    });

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
        <label class="meta">at least +<input data-f="min" type="number" min="0" step="1" value="${r.min}" aria-label="Minimum ${i + 1}"></label>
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

    function renderHunt() {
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
    $("#hAgain").addEventListener("click", () => {
      if (!hunt) return hs("Nothing scanned yet: press Scan these items first.", "warn");
      renderHunt();
    });
    for (const id of ["#hWin", "#hSort"]) $(id).addEventListener("change", renderHunt);

    $("#hGo").addEventListener("click", async () => {
      const lists = huntParams();
      const windowSec = Number($("#hWin").value);
      const base = lists[0];
      const lo = Number(hf.lvMin) || 0, hi = Number(hf.lvMax) || 0;
      setBusy(true);
      $("#hProg").classList.remove("hidden");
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
        const prog = $("#hProg"); prog.max = items.length; prog.value = 0;
        hunt = { items: [], windowSec, scannedAt: new Date().toISOString(), params: base };

        // 2) every item's listings for the window, 4 at a time (the gate keeps requests 100 ms apart)
        let done = 0;
        await pool(items, 4, async (row) => {
          const rows = await captureListings(row.id, () => {}, windowSec);
          hunt.items.push({ id: row.id, name: row.name, game_id: row.game_id ?? null, lvl: row.lvl, sub: row.sub, cat: row.cat, usual: row.fm, rows, list: row });
          prog.value = ++done;
          hs(`Scanning ${done}/${items.length}: ${row.name}`);
        });

        // 3) save everything to the hub: scans (all listings), price points (the list's usual prices), item data, icons
        const stamp = new Date().toISOString();
        const label = windowSec >= 86400 ? `${windowSec / 3600} hours` : windowSec >= 3600 ? `${windowSec / 3600} hour${windowSec === 3600 ? "" : "s"}` : `${windowSec / 60} min`;
        let saved = "saved to the hub";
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
            hs(`Reading item data ${++n}/${need.length}: ${h.name}`);
            try { const d = await itemDetail(h.id); await sendToHub("/api/item-detail", d); seen[h.id] = Date.now(); } catch { /* next scan retries */ }
          });
          await setKey("msc.detail.v1", seen);
          // icons the hub does not have yet
          const missing = new Set((await getHub("/api/icons/missing?limit=1000")).ids);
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
    $("#places").addEventListener("click", async () => {
      setBusy(true);
      try { for (const cat of ["Equip", "Use", "Setup", "Etc", "Cash"]) { status(`Categories: ${cat}`); await listItems({ cat }, (t) => status(`${cat}: ${t}`)); } status("Item categories saved to the hub.", "ok"); }
      catch (err) { status(`Stopped: ${err.message}`, "bad"); } finally { setBusy(false); }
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

    render(); showTab(prefs.tab || TABS[0]?.[0]);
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
  // ---- the dock: ONE card for everything the extension tells you (progress, results, warnings). Drag it by its title, hide it, collapse it;
  // it remembers where you put it and always stays fully inside the window, also after the window is resized. ----
  // One behaviour for every surface the extension draws (the status bar, the console, the panel, the dock): drag by the title, the place is remembered per
  // site kind, and the surface always stays fully inside the window, also when the window is resized or the surface grows.
  function mscMovable(el, handle, key) {
    if (!el || !handle || el.dataset.mscMovable) return; el.dataset.mscMovable = "1";
    const K = "msc.pos." + key, M = 8;
    // a surface drawn with CSS zoom (the panel's size setting) has its left/top scaled too: screen places are divided by the zoom
    // before they are written back, or each check pushed it a little further (it crept to the bottom-right corner)
    const Z = () => Number(getComputedStyle(el).zoom) || 1;
    const clamp = () => { fitInside(el, M); const r = el.getBoundingClientRect(); if (!r.width) return; const x = Math.min(Math.max(M, r.left), Math.max(M, innerWidth - r.width - M)), y = Math.min(Math.max(M, r.top), Math.max(M, innerHeight - r.height - M)); if (Math.abs(x - r.left) > 0.5 || Math.abs(y - r.top) > 0.5) { const z = Z(); el.style.left = x / z + "px"; el.style.top = y / z + "px"; el.style.right = "auto"; el.style.bottom = "auto"; el.style.transform = "none"; } };
    xstore.get(K).then((p) => { if (p && !drag) { const z = Z(); el.style.left = p.x / z + "px"; el.style.top = p.y / z + "px"; el.style.right = "auto"; el.style.bottom = "auto"; el.style.transform = "none"; clamp(); } });
    handle.style.cursor = "grab"; handle.style.touchAction = "none";
    let drag = null;
    handle.addEventListener("pointerdown", (e) => { if (e.button || e.target.closest("button, select, input, a")) return; const r = el.getBoundingClientRect(); drag = { dx: e.clientX - r.left, dy: e.clientY - r.top }; try { handle.setPointerCapture(e.pointerId); } catch { /* ignore */ } handle.style.cursor = "grabbing"; });
    handle.addEventListener("pointermove", (e) => { if (!drag) return; { const z = Z(); el.style.left = (e.clientX - drag.dx) / z + "px"; el.style.top = (e.clientY - drag.dy) / z + "px"; } el.style.right = "auto"; el.style.bottom = "auto"; el.style.transform = "none"; clamp(); });
    handle.addEventListener("pointerup", () => { if (!drag) return; drag = null; handle.style.cursor = "grab"; clamp(); const r = el.getBoundingClientRect(); xstore.set(K, { x: Math.round(r.left), y: Math.round(r.top) }); });
    addEventListener("resize", clamp); visualViewport?.addEventListener("resize", clamp); try { new ResizeObserver(clamp).observe(el); } catch { /* old browser */ }
    requestAnimationFrame(clamp); setInterval(clamp, 2000);   // a safety net: whatever moved it (zoom, a page script, a saved place from a bigger window), it comes back inside
  }
  // never bigger than the window: a surface taller or wider than the window scrolls inside instead of hanging off the edge
  function fitInside(el, m) { const z = Number(getComputedStyle(el).zoom) || 1; el.style.maxWidth = `${(innerWidth - 2 * m) / z}px`; el.style.maxHeight = `${(innerHeight - 2 * m) / z}px`; if (!el.style.overflow) el.style.overflow = "auto"; el.style.boxSizing = "border-box"; }
  let bannerHost = null, dock = null;
  const DOCK_KEY = "msc.dock.pos";
  const dockStats = { total: 0, t0: 0, last: 0 };
  function dockClamp() {
    if (!dock) return; fitInside(dock.box, 8); const r = dock.box.getBoundingClientRect(), w = innerWidth, h = innerHeight, m = 8;
    let x = Math.min(Math.max(m, r.left), Math.max(m, w - r.width - m)), y = Math.min(Math.max(m, r.top), Math.max(m, h - r.height - m));
    dock.box.style.left = x + "px"; dock.box.style.top = y + "px"; dock.box.style.right = "auto"; dock.box.style.bottom = "auto";
  }
  function dockBuild() {
    bannerHost = document.createElement("div"); bannerHost.id = "msc-banner-host"; bannerHost.attachShadow({ mode: "open" }); document.documentElement.appendChild(bannerHost);
    const root = bannerHost.shadowRoot;
    put(root, h`<style>
      .box{position:fixed;right:16px;bottom:16px;z-index:2147483646;width:min(380px,calc(100vw - 16px));color:#fff;font:13px/1.45 system-ui,"Segoe UI",sans-serif;border-radius:12px;box-shadow:0 8px 30px #0009;overflow:hidden;background:#2e5fa8;border:1px solid #fff3}
      .box.ok{background:#1f7a4a}.box.bad{background:#a83232}.box.warn{background:#8a6a12}
      .bar{display:flex;align-items:center;gap:8px;padding:6px 8px 6px 12px;cursor:grab;user-select:none;background:#0003;touch-action:none}
      .bar:active{cursor:grabbing}.ttl{flex:1;font-weight:700;letter-spacing:.02em}
      .ib{all:unset;cursor:pointer;padding:2px 8px;border-radius:6px;background:#fff2}.ib:hover{background:#fff4}.ib:focus-visible{outline:2px solid #fff}
      .body{padding:10px 12px;display:grid;gap:8px}.box.min .body{display:none}
      .msg{word-break:break-word}.prog{height:8px;border-radius:99px;background:#0004;overflow:hidden}.prog>i{display:block;height:100%;width:0;background:#fff;transition:width .25s}
      .meta{display:flex;justify-content:space-between;gap:8px;font-size:12px;opacity:.9;font-variant-numeric:tabular-nums}
      .acts{display:flex;gap:6px;flex-wrap:wrap}.acts button{font:inherit;background:#fff3;color:#fff;border:1px solid #fff6;border-radius:8px;padding:3px 10px;cursor:pointer}.acts button:hover{background:#fff5}
      .chip{position:fixed;right:16px;bottom:16px;z-index:2147483646;font:12px system-ui;background:#2e5fa8;color:#fff;border:1px solid #fff4;border-radius:99px;padding:4px 12px;cursor:pointer;display:none;box-shadow:0 4px 14px #0008}
      .lgbox{display:grid;gap:6px}.lgbox[hidden]{display:none}.lg{margin:0;padding:8px;height:220px;overflow:auto;white-space:pre-wrap;word-break:break-word;background:#0003;border-radius:8px;font:11.5px/1.4 ui-monospace,Consolas,monospace}.lg .warn{color:#ffe08a}.lg .ok{color:#b7f5c9}.lg .error{color:#ffc2bd}.lg .dim{opacity:.7}
      @media (prefers-reduced-motion:reduce){.prog>i{transition:none}}</style>
      <div class="box" id="box" role="status" aria-live="polite"><div class="bar" id="bar"><span class="ttl">MSClassic</span><button class="ib" id="min" title="Collapse or expand" aria-label="Collapse or expand">–</button><button class="ib" id="hide" title="Hide (a small button stays)" aria-label="Hide">×</button></div>
      <div class="body"><div class="msg" id="msg"></div><div class="prog" id="prog" hidden><i id="fill"></i></div><div class="meta" id="meta" hidden><span id="pc"></span><span id="sp"></span><span id="eta"></span></div><div class="acts" id="acts"></div>
      <div class="acts"><button id="logbtn" aria-expanded="false">Log (0)</button><span id="siteActs" class="acts"></span></div>
      <div class="lgbox" id="lgbox" hidden><div class="acts"><span id="dst" class="meta"></span><button id="dpz">Pause</button><button id="dsp">Stop</button><button id="dcp">Copy</button><button id="dcl">Clear</button></div><pre class="lg" id="lg"></pre></div></div></div>
      <button class="chip" id="chip">MSClassic</button>`);
    const box = root.getElementById("box"), bar = root.getElementById("bar"), chip = root.getElementById("chip");
    dock = { root, box, msg: root.getElementById("msg"), prog: root.getElementById("prog"), fill: root.getElementById("fill"), meta: root.getElementById("meta"), pc: root.getElementById("pc"), sp: root.getElementById("sp"), eta: root.getElementById("eta"), acts: root.getElementById("acts"), chip, hidden: false };
    xstore.get(DOCK_KEY).then((p) => { if (p) { box.style.left = p.x + "px"; box.style.top = p.y + "px"; box.style.right = "auto"; box.style.bottom = "auto"; if (p.min) box.classList.add("min"); } });
    const save = () => { const r = box.getBoundingClientRect(); xstore.set(DOCK_KEY, { x: Math.round(r.left), y: Math.round(r.top), min: box.classList.contains("min") }); };
    let drag = null;
    bar.addEventListener("pointerdown", (e) => { if (e.target.closest("button")) return; const r = box.getBoundingClientRect(); drag = { dx: e.clientX - r.left, dy: e.clientY - r.top }; bar.setPointerCapture(e.pointerId); });
    bar.addEventListener("pointermove", (e) => { if (!drag) return; box.style.left = e.clientX - drag.dx + "px"; box.style.top = e.clientY - drag.dy + "px"; box.style.right = "auto"; box.style.bottom = "auto"; dockClamp(); });
    bar.addEventListener("pointerup", () => { if (drag) { drag = null; dockClamp(); save(); } });
    root.getElementById("min").addEventListener("click", () => { box.classList.toggle("min"); dockClamp(); save(); });
    root.getElementById("hide").addEventListener("click", () => { dock.hidden = true; box.style.display = "none"; chip.style.display = "block"; });
    dock.logBtn = root.getElementById("logbtn"); dock.lgBox = root.getElementById("lgbox"); dock.lg = root.getElementById("lg"); dock.pz = root.getElementById("dpz"); dock.st = root.getElementById("dst");
    dock.logBtn.onclick = () => openConsole(!conOpenState);
    // the page actions that used to be on the blue bar: here, in the one dock
    const sa = root.getElementById("siteActs");
    const mk = (label, title, run) => { const b = document.createElement("button"); b.textContent = label; b.title = title; b.onclick = () => { try { run(); } catch (e) { log("error", e.message); } }; sa.append(b); };
    if (location.hostname === "meowdb.com" || location.hostname === "cozy.markets" || location.hostname === "meso.watch") {
      mk("Capture + expand all", "Open every collapsed part of this page, read every tab, then save it", () => grabPage({ expand: true, reason: "manual-expand", force: true }));
      mk("Walk links", "Visit the pages this page links to in the same section, one after the other, and capture each", () => startWalk());
      mk("Stop walk", "Stop the walk (what was read is kept)", () => stopWalk());
    }
    if (location.hostname === "meowdb.com") {
      mk("Scan next crate", "Capture the meowdb page of every item of the next crate that is not done yet", async () => { const r = await hubCall("/api/crate-queue", "GET"); const c = r.ok && r.json.crates.find((x) => !x.complete && x.todo > 0); if (c) await crateWalk(c.i, false); else statusBar.idle("Every crate is DONE: nothing to scan", "ok"); });
      mk("Scan all missing", "Capture the price history of every item still missing, in every crate", () => crateAll());
    }
    root.getElementById("dsp").onclick = () => { ctl.stopped = true; ctl.paused = false; log("warn", "stop requested: what was read so far is kept"); };
    root.getElementById("dpz").onclick = () => { ctl.paused = !ctl.paused; log("warn", ctl.paused ? "paused by you" : "resumed"); };
    root.getElementById("dcl").onclick = () => { LOGS.length = 0; paintConsole(); };
    root.getElementById("dcp").onclick = () => { navigator.clipboard?.writeText(LOGS.map(fmtLine).join(String.fromCharCode(10))); log("info", "copied the log to the clipboard"); };
    chip.addEventListener("click", () => { dock.hidden = false; box.style.display = ""; chip.style.display = "none"; dockClamp(); });
    addEventListener("resize", dockClamp); visualViewport?.addEventListener("resize", dockClamp); try { new ResizeObserver(dockClamp).observe(box); } catch { /* old browser */ } setInterval(dockClamp, 2000);
  }
  const fmtDur = (ms) => (ms < 60000 ? Math.round(ms / 1000) + " s" : Math.floor(ms / 60000) + " min " + Math.round((ms % 60000) / 1000) + " s");
  function banner(text, { kind = "info", actions = [] } = {}) {
    if (!bannerHost) dockBuild();
    const d = dock, clean = String(text || "").replace(/^MSClassic:\s*/, "");
    d.box.classList.remove("ok", "bad", "warn"); if (kind === "ok") d.box.classList.add("ok"); else if (kind === "bad") d.box.classList.add("bad"); else if (kind === "warn") d.box.classList.add("warn");
    d.msg.textContent = clean;
    // progress: "scanned 12 of 40: Name", "History 12 of 300", "List page 2 of 5": a bar, the rate and the time left
    const m = /(\d[\d,]*)\s+of\s+(\d[\d,]*)/i.exec(clean);
    if (m && kind === "info") {
      const n = Number(m[1].replace(/,/g, "")), tot = Number(m[2].replace(/,/g, "")), now = Date.now();
      if (tot !== dockStats.total || n < dockStats.last) { dockStats.total = tot; dockStats.t0 = now; }
      dockStats.last = n; const el = Math.max(1, now - dockStats.t0), rate = n / (el / 1000), left = rate > 0 ? ((tot - n) / rate) * 1000 : 0;
      d.prog.hidden = false; d.meta.hidden = false; d.fill.style.width = Math.min(100, (n / tot) * 100).toFixed(1) + "%";
      d.pc.textContent = Math.round((n / tot) * 100) + "% (" + n + " of " + tot + ")"; d.sp.textContent = n > 1 ? rate.toFixed(rate < 1 ? 2 : 1) + " per s" : ""; d.eta.textContent = n > 1 && n < tot ? "about " + fmtDur(left) + " left" : n >= tot ? "done" : "";
    } else if (kind !== "info") { d.prog.hidden = true; d.meta.hidden = true; dockStats.total = 0; }
    put(d.acts, actions.map((a, i) => h`<button data-a="${i}">${a.label}</button>`));
    d.acts.querySelectorAll("button[data-a]").forEach((b) => b.addEventListener("click", () => actions[Number(b.dataset.a)].run()));
    if (!d.hidden) { d.box.style.display = ""; dockClamp(); }
  }
  const hideBanner = () => { if (dock) { dock.msg.textContent = ""; dock.prog.hidden = true; dock.meta.hidden = true; put(dock.acts, ""); if (!dock.hidden) dock.box.style.display = "none"; } };

  async function postJob(id, body) { try { await sendToHub(`/api/jobs/${id}`, body); } catch { /* hub off: the page still works */ } }

  async function runJob(job) {
    const p = job.params || {};
    ctl.paused = false; ctl.stopped = false; jobBanner = true;
    openConsole(true); log("info", `job ${job.id} (${job.kind}) started`);
    const awake = (on) => { try { chrome.runtime.sendMessage({ type: "msc-keep-awake", on }); } catch { /* old browser */ } };
    awake(true);
    log("info", `page: "${document.title}" (${document.readyState}), ${location.host}, online: ${navigator.onLine}`);
    const progress = (t) => {
      log("info", t);
      const label = ctl.stopped ? "stopping…" : ctl.paused ? "paused" : t;
      banner(`MSClassic: ${label}`, { actions: ctl.stopped ? [] : [{ label: ctl.paused ? "Resume" : "Pause", run: () => { ctl.paused = !ctl.paused; progress(t); } }, { label: "Stop and keep what was read", run: () => { ctl.stopped = true; ctl.paused = false; progress(t); } }] });
      postJob(job.id, { progress: ctl.paused ? "paused: " + t : t });
    };
    JOB_SAY = (t) => postJob(job.id, { progress: t });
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
        // items asked for by name (e.g. a scroll the hub has never seen): the site's search gives their ids
        for (const nm of (p.names || []).filter(Boolean)) { if (await checkpoint()) break; const id = await findByName(nm.name || nm, nm.cat || "Use"); if (id && !ids.includes(id)) ids.push(id); }
        const windowSec = Number(p.window_seconds) || WINDOW_SECONDS;
        const items = [];
        let n = 0;
        const failed = [];
        await pool(ids, 1, async (id) => {   // one page at a time: the pace decides the speed
          if (await checkpoint()) return;
          try {
            // the hub's own numbers (5,000,000 and up) are no cozy.markets page: find the real id with the site's search first
            let cid = id >= 5000000 ? await cozyIdFor(id) : id, page;
            if (!cid) throw new Error("not on cozy.markets (its search has no item with this name)");
            try { page = await fetchItemPage(cid); }
            catch (e) { if (!/HTTP 404/.test(e.message)) throw e; const alt = await cozyIdFor(id); if (!alt || alt === cid) throw e; cid = alt; page = await fetchItemPage(cid); }
            const rows = await captureListings(cid, () => {}, windowSec, Number(p.max_pages) || MAX_PAGES);
            items.push({ ...page, listings_window: "scan", captured_listings: rows.length, listings: rows });
            progress(`scanned ${++n} of ${ids.length}: ${page.item_name}`);
          } catch (err) { failed.push(id); progress(`skipped item ${id} (${err.message}); ${++n} of ${ids.length}`); }
        });
        await sendToHub("/api/ingest", { format: "msclassic-market-v3", source: "cozy.markets", window: windowSec >= 86400 ? `${windowSec / 3600} hours` : `${windowSec / 60} min`, window_seconds: windowSec, captured_at: new Date().toISOString(), items });
        result = { rate_limited: rateLimit.hits, count: items.length, listings: items.reduce((a, b) => a + b.listings.length, 0), skipped: typeof failed !== "undefined" ? failed : [] };
      } else if (job.kind === "cozy-history") {
        // Per item: the all-time market numbers (ever listed, ever sold, medians, volume) and the sales of the last 7 days with their stats.
        // Two at a time, paced by the gate; one item failing never stops the rest.
        const ids = (p.ids || []).map(Number).filter(Boolean), off = Number(p.offset) || 0;
        let n = off, sales = 0; const failed = [];
        await pool(ids, 2, async (id) => {
          if (await checkpoint()) return;
          try { sales += await captureHistory(id); } catch { failed.push(id); }
          progress(`history ${++n} of ${off + ids.length} (${sales} sales)`);
        });
        result = { count: ids.length - failed.length, sales, failed: failed.slice(0, 50), rate_limited: rateLimit.hits };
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
              const blob = await (await siteFetch(`/api/icons/${id}.png`, { credentials: "same-origin" })).blob();
              const b64 = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(",")[1]); fr.readAsDataURL(blob); });
              await sendToHub(`/api/icons/${id}`, { data_base64: b64, source_url: `https://cozy.markets/api/icons/${id}.png` });
            } catch { /* icon is optional */ }
          }
        } catch { /* icons optional */ }
        result = { count: ids.length, subs, jobs, max_level: maxLevel };
      } else if (job.kind === "mesowatch-scan") {
        // Per item from meso.watch: the live listings and the daily history, from the same data files the item page loads. One item at a time, paced.
        if (location.hostname !== "meso.watch") throw new Error("open this job on meso.watch");
        const gids = (p.game_ids || []).map(Number).filter(Boolean); let n = 0, ok = 0, rows = 0, days = 0; const failed = [];
        for (const g of gids) {
          if (await checkpoint()) break;
          const id = "basil:" + String(g).padStart(8, "0"); let live = null, hist = null;
          try { const r = await siteFetch("/data/live-item/Classic%20World/" + encodeURIComponent(id) + ".json"); if (r.ok) live = await r.json(); } catch { /* none */ }
          if (p.history !== false) { try { const r = await siteFetch("/data/markets/Classic%20World/item/" + id.replace(":", "_") + ".json"); if (r.ok) hist = (await r.json()).history || null; } catch { /* none */ } }
          if (live || hist) { try { const res = await sendToHub("/api/mesowatch/item", { id, rows: live?.rows || null, history: hist }); if (res && res.matched) { ok++; rows += res.listings || 0; days += res.days || 0; } } catch { failed.push(g); } } else failed.push(g);
          progress(`meso.watch ${++n} of ${gids.length}`); await sleep(900);
        }
        result = { count: ok, asked: gids.length, listings: rows, days, failed: failed.slice(0, 30) };
      } else if (job.kind === "card-scan") {
        // The item card (category, type, level, class, game id, icon) of many items from meowdb: the page's own HTML, one at a time, 3 at once.
        if (location.hostname !== "meowdb.com") throw new Error("open this job on meowdb.com");
        const mids = (p.meowdb_ids || []).map(Number).filter(Boolean);
        let n = 0, saved = 0; const failed = [];
        // Several at once, each start spaced by meowdb's learned gap (the hub's pace, like cozy.markets); a slow-down is tried again later,
        // never counted as failed.
        // Every request has a 20 s time limit, so one hanging page can no longer stop the whole run.
        const why = {};
        const one = async (id) => {
          for (let attempt = 0; attempt < 4; attempt++) {
            const ac = new AbortController(), t = setTimeout(() => ac.abort(), 20000);
            try {
              const r = await siteFetch("/msclassic/item-db/" + id, { credentials: "include", signal: ac.signal });
              if (r.status === 429 || r.status === 503 || r.status === 403) { const ra = Number(r.headers.get("retry-after")); await sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 : Math.max(5000, (PACE?.delay || 1000) * 5)); continue; }
              if (!r.ok) return "HTTP " + r.status;
              const html = await r.text();
              const res = await sendToHub("/api/meowdb/card", { html, url: location.origin + "/msclassic/item-db/" + id });
              if (res && res.ok) return true;
              return res?.error || "hub did not save";
            } catch (e) { if (attempt === 3) return e?.name === "AbortError" ? "time-out" : (e?.message || "error"); await sleep(e?.name === "AbortError" ? 1000 : 300000); }
            finally { clearTimeout(t); }
          }
          return "rate limited";
        };
        const t0 = Date.now();
        await pool(mids, 6, async (id) => {
          if (await checkpoint()) return;
          const ok = await one(id);
          if (ok === true) saved++; else { failed.push(id); why[ok] = (why[ok] || 0) + 1; }
          const rate = ++n / Math.max(1, (Date.now() - t0) / 1000);
          progress(`cards ${n} of ${mids.length} · ${saved} saved · ${rate.toFixed(1)}/s · gap ${PACE?.delay ?? "?"} ms`);
        });
        result = { count: saved, asked: mids.length, failed_count: failed.length, why, failed: failed.slice(0, 30) };
      } else if (job.kind === "history-scan") {
        // The whole price history of many items from meowdb (run on a meowdb page, logged in): the same call as the crate scan, one item at a time, 4 at once.
        if (location.hostname !== "meowdb.com") throw new Error("open this job on meowdb.com");
        const mids = (p.meowdb_ids || []).map(Number).filter(Boolean);
        let n = 0, filed = 0; const failed = [];
        // one item failing must never stop the rest (that is how a run ended at 212 of 222): each item is tried on its own, the failed ones get a second try at the end
        const one = async (id) => {
          try { const r = await fullHistory(String(id), true); if (r && (r.saved || r.points || r.item_found)) { filed++; return true; } return fullHistory.lastError || "no data"; }
          catch (e) { return e?.message || "error"; }
        };
        const todo = [];
        await pool(mids, 4, async (id) => {
          if (await checkpoint()) return;
          const why = await one(id);
          if (why !== true) todo.push({ id, why });
          progress(`history ${++n} of ${mids.length} · gap ${PACE?.delay ?? "?"} ms`);
        });
        const retried = todo.length;
        for (const t of todo.splice(0)) {
          if (await checkpoint()) break;
          await sleep(1500);
          const why = await one(t.id);
          if (why === true) continue;
          failed.push({ id: t.id, why });
        }
        result = { count: filed, asked: mids.length, failed: failed.slice(0, 30), retried };
      } else {
        throw new Error(`this extension does not know the job "${job.kind}"`);
      }
      if (ctl.stopped) result = { ...result, stopped: true };
      jobBanner = false; awake(false);
      log("ok", `job ${job.id} finished${ctl.stopped ? " (stopped, data kept)" : ""}: ${JSON.stringify(result).slice(0, 200)}`);
      await postJob(job.id, { status: "done", progress: ctl.stopped ? "stopped (data kept)" : "done", result });
      const back = job.return_url;
      let cancelled = false;
      const go = () => { if (cancelled || !back) return; try { chrome.runtime.sendMessage({ type: "msc-close-tab", back }); } catch { location.href = back; } };   // the worker closes this tab when the asking page is open elsewhere, else brings this tab back to it
      banner(`MSClassic: saved ${result.count} items to the hub.${back ? " Going back…" : ""}`, { kind: "ok", actions: back ? [{ label: "Stay here", run: () => { cancelled = true; banner(`MSClassic: saved ${result.count} items to the hub.`, { kind: "ok" }); } }, { label: "Back now", run: go }] : [] });
      if (back) setTimeout(go, 3500);
    } catch (err) {
      jobBanner = false; awake(false);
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
    // a history job cut off (extension reloaded, tab closed or suspended) carries on from the item it reached
    if (job && job.status === "running" && job.kind === "cozy-history") {
      const done = Number((/history (\d+) of/.exec(job.progress || "") || [])[1] || 0), skip = Math.max(0, done - 2);   // two ran at once: redo the last two
      job.params = { ...job.params, offset: (job.params.offset || 0) + skip, ids: (job.params.ids || []).slice(skip) };
      log("info", `job ${job.id} was cut off at ${done}: carrying on`); await sleep(800); runJob(job); return;
    }
    if (!job || job.status !== "pending") { log("warn", `job ${m[1]} is ${job ? job.status : "unknown to the hub"}: nothing to run`); return; }
    // wait for the page's own script to settle, then run (the site is a single-page app)
    await sleep(800);
    runJob(job);
  }

  // Passive reading: what a list page shows is saved to the hub as you browse it (no extra requests).
  let lastSig = "";
  let passiveTimer = null;
  // meso.watch: only the table you have open is read (its robots.txt forbids crawling, so nothing is requested).
  // It has no item ids; the hub matches by name, so the same item gets prices from both sites.
  function readMesoRows() {
    const tbl = document.querySelector("table");
    if (!tbl) return [];
    const heads = [...tbl.querySelectorAll("thead th")].map((th) => th.textContent.replace(/[◆▲▼]/g, "").trim().toLowerCase());
    const col = (name) => heads.findIndex((h) => h.startsWith(name));
    const iT = col("typical"), iS = col("sales"), iTr = col("trend");
    if (iT < 0) return [];
    const out = [];
    for (const tr of tbl.querySelectorAll("tbody tr")) {
      const c = [...tr.children];
      const cell = c[0];
      if (!cell) continue;
      const nameEl = cell.querySelector("a, b, strong, [class*=name]");
      const name = clean(nameEl ? nameEl.textContent : cell.textContent).replace(/(Cash Shop|Scam watch|⚠).*$/i, "").trim();
      const usual = parseMesos(c[iT] && c[iT].textContent);
      if (!name || usual == null) continue;
      out.push({ name, usual, sold: iS >= 0 ? parseCount(c[iS] && c[iS].textContent) : null, trend: iTr >= 0 ? parsePct(c[iTr] && c[iTr].textContent) : null, last_seen: null });
    }
    return out;
  }
  // meso.watch data the page loaded for you (whole list at once, no scrolling needed). Found by shape, not by a fixed address.
  const pick = (o, keys) => { for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k]; return undefined; };
  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" ? parseMesos(v) : null);
  function biggestRows(j, depth = 0) {
    let best = [];
    if (Array.isArray(j)) { if (j.length > best.length && j.some((x) => x && typeof x === "object" && !Array.isArray(x))) best = j; for (const x of j.slice(0, 3)) { const s = depth < 3 ? biggestRows(x, depth + 1) : []; if (s.length > best.length) best = s; } }
    else if (j && typeof j === "object" && depth < 4) for (const v of Object.values(j)) { const s = biggestRows(v, depth + 1); if (s.length > best.length) best = s; }
    return best;
  }
  const mesoSeen = new Set();
  window.addEventListener("message", async (e) => {
    if (e.source === window && e.data && e.data.__mscdata && location.hostname === "meowdb.com") {      // meowdb price history: handed to the hub as it is, the hub files it per world (Windia only)
      if (/item-price-history/.test(e.data.url)) return;      // the page's own chart call may be a short range: the full history is fetched below (fullHistory)
      try { await sendToHub("/api/meowdb/api-capture", { url: e.data.url, page: location.href, json: e.data.json }); } catch { /* hub off */ }
      return;
    }
    if (e.source !== window || !e.data || !e.data.__mscdata || !/(^|\.)meso\.watch$/.test(location.hostname)) return;
    if ((await getKey(PREFS_KEY, {})).autoSave === false) return;
    const readRow = (r) => {
      if (!r || typeof r !== "object") return null;
      const name = pick(r, ["name", "item", "item_name", "itemName", "title"]);
      const usual = num(pick(r, ["price", "typical", "typical_price", "typicalPrice", "usual", "median", "med", "fm"]));
      if (typeof name !== "string" || usual == null) return null;
      const h = Array.isArray(r.history) ? r.history.filter((p) => p && Number.isFinite(p.median)) : [];
      const trend = h.length >= 2 && h[0].median > 0 ? Math.round(((h[h.length - 1].median - h[0].median) / h[0].median) * 100) : num(pick(r, ["trend7", "trend_7d", "trend", "week"]));
      return { name: clean(name), usual, sold: num(pick(r, ["sold", "sales", "count", "n"])), trend, last_seen: typeof r.lastSold === "string" ? r.lastSold : null };
    };
    // every list in the file; the one whose rows read best is the item table (a file can also hold a longer list of sales)
    let arr = [], pts = [];
    const scan = (j, d = 0) => {
      if (Array.isArray(j)) { if (j.length >= 5) { const p = j.map(readRow).filter(Boolean); if (p.length > pts.length) { arr = j; pts = p; } } if (d < 3) for (const x of j.slice(0, 2)) scan(x, d + 1); }
      else if (j && typeof j === "object" && d < 4) for (const v of Object.values(j)) scan(v, d + 1);
    };
    scan(e.data.json);
    if (!arr.length) arr = biggestRows(e.data.json);
    if (arr.length < 5) return;
    const path = (() => { try { return new URL(e.data.url).pathname; } catch { return String(e.data.url); } })();
    log("info", `meso.watch data ${path}: ${arr.length} rows, ${pts.length} readable (fields: ${Object.keys(arr[0] || {}).join(", ").slice(0, 160)})`);
    if (!mesoSeen.has(path)) { mesoSeen.add(path); try { await sendToHub("/api/research/capture", { site: "meso.watch", url: e.data.url, title: "data sample", reason: "meso-data", html: JSON.stringify(arr.slice(0, 40), null, 1), net: [], resources: [] }); } catch { /* hub off */ } }
    if (!pts.length) return;
    try {
      const res = await sendToHub("/api/price-points", { source: "meso.watch", captured_at: new Date().toISOString(), context: { url: location.href, complete: pts.length >= 200 }, points: pts });
      document.dispatchEvent(new CustomEvent("msc-meso-saved", { detail: { names: pts.map((x) => x.name) } }));
      banner(`MSClassic: ${res.saved} meso.watch prices saved from what the page loaded${res.unmatched ? ` (${res.unmatched} not matched to a known item)` : ""}.`, { kind: "ok" }); setTimeout(hideBanner, 3000);
    } catch { /* hub off */ }
  });

  async function passiveSave() {
    const meso = /(^|\.)meso\.watch$/.test(location.hostname);
    const cozy = /cozy\.markets$/.test(location.hostname) && location.pathname === "/items";
    if (!meso && !cozy) return;
    if ((await getKey(PREFS_KEY, {})).autoSave === false) return;
    const rows = meso ? readMesoRows() : readListRows();
    const source = meso ? "meso.watch" : "cozy.markets";
    const sig = location.pathname + location.search + "|" + rows.map((r) => `${r.id ?? r.name}:${r.usual}`).join(",");
    if (!rows.length || sig === lastSig) return;
    lastSig = sig;
    const p = listParams();
    try {
      const res = await sendToHub("/api/price-points", { source, captured_at: new Date().toISOString(), context: { category: p.cat ?? null, sub: p.sub ?? null, job: p.job ?? null, crate: p.crate ?? null, url: location.href, complete: false }, points: rows });
      if (meso) document.dispatchEvent(new CustomEvent("msc-meso-saved", { detail: { names: rows.map((r) => r.name) } }));
      if (meso) { banner(`MSClassic: ${res.saved} meso.watch prices saved${res.unmatched ? ` (${res.unmatched} not matched to a known item)` : ""}.`, { kind: "ok" }); setTimeout(hideBanner, 2500); }
    } catch { /* hub off */ }
  }
  function startPassive() {
    const kick = () => { clearTimeout(passiveTimer); passiveTimer = setTimeout(passiveSave, /meso\.watch$/.test(location.hostname) ? 120 : 1800); };
    new MutationObserver(kick).observe(document.documentElement, { childList: true, subtree: true });
    kick();
  }

  // The whole price history (days=all: every day since launch, available while you are signed in to meowdb) of the item page you have open, for the world your account is on.
  // Only Windia is kept: when the account is on another world nothing is sent. The page's own buttons (1d..ALL) are not touched.
  let worldText = null;
  async function fullHistory(givenId, quiet) {
    const id = givenId || (location.pathname.match(/\/item-db\/(\d+)/) || [])[1]; if (!id) return null;
    try {
      if (worldText === null) { const wr = await siteFetch("/msclassic/api/me/market-world", { credentials: "include" }); worldText = wr.ok ? await wr.text() : ""; }
      const wt = worldText;
      if (/zenith/i.test(wt) && !/windia/i.test(wt)) { if (!quiet) statusBar.log("Account is on Zenith: price history skipped (Windia only)"); return null; }
      const world = /windia/i.test(wt) ? "Windia" : null;
      let r = null;
      for (let t = 0; t < 4; t++) {      // slow down and try again when meowdb says "too many requests" or has a hiccup
        try { r = await siteFetch(`/msclassic/api/item-price-history?itemId=${id}&condition=clean&days=all&interval=day&source=split`, { credentials: "include" }); }
        catch { await sleep(300000); continue; }
        const slow = r.status === 429 || r.status === 503 || r.status === 403;
        if (r.ok || (r.status < 500 && !slow)) break;
        await sleep(Math.max(5000, (PACE?.delay || 1000) * 5) * (t + 1));
      }
      if (!r.ok) { fullHistory.lastError = `meowdb answered HTTP ${r.status} for item ${id}`; return null; }
      const json = await r.json();
      const name = givenId ? null : (document.querySelector("h1") || {}).textContent;
      const res = await sendToHub("/api/meowdb/api-capture", { url: r.url, page: location.href, json, name: name ? name.trim() : null, world });
      const first = json.points && json.points[0] && json.points[0].day;
      if (!quiet) statusBar.log(`Price history ${first || "?"} to today: ${res.filed || 0} days filed${res.item_found ? "" : " (item not in the hub list yet)"}`);
      if (res && res.skipped) fullHistory.lastError = res.skipped;
      else if (res && !res.item_found) fullHistory.lastError = `item ${id} is not in the hub list`;
      return res;
    } catch (err) { fullHistory.lastError = `item ${id}: ${err.message}`; return null; /* hub off or not signed in */ }
  }

  // meowdb item pages you open: the card is saved to the hub (stats, requirements, icon).
  async function autoCard() {
    if (!/meowdb\.com$/.test(location.hostname) || !/\/item-db\/\d+/.test(location.pathname)) return;
    if ((await getKey(PREFS_KEY, {})).autoSave === false) return;
    if (/msc-job=/.test(location.hash) || jobBanner) return;   // a job page: the job does the reading
    await sleep(1800);
    await fullHistory();
    try {
      const res = await sendToHub("/api/meowdb/card", { html: "<!doctype html>\n" + document.documentElement.outerHTML, url: location.href });
      banner(`MSClassic: saved item card ${res.name || res.item_id} to the hub.`, { kind: "ok" });
      setTimeout(hideBanner, 2500);
    } catch { /* hub off */ }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Browsing is learning. Every page you open on a site this extension runs on is read once, and read again when its content changes.
  // A banner at the top centre says exactly what it is doing (with a percentage), what it did, and when the page was captured before.
  // ---------------------------------------------------------------------------------------------------------------
  const AUTO_KEY = "msc.autocapture.v2", WALK_KEY = "msc.walk.v1", WALK_GAP = 100;   // a page is captured as soon as it has loaded, the next one 100 ms later
  const NL = String.fromCharCode(10);
  const agoText = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
  const hashOf = (str) => { let h = 2166136261; for (let i = 0; i < str.length; i += 3) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36) + ":" + str.length; };

  // ---- the banner ----
  // One place for everything the extension says: the dock. (The separate blue status bar is gone.)
  const statusBar = {
    show(text, pct, tone) { if (pct != null && !/d+s+ofs+d+/.test(text)) text = text + " " + Math.round(pct) + "%"; banner(String(text), { kind: tone === "bad" ? "bad" : tone === "ok" ? "ok" : "info" }); },
    log(text, bad) { log(bad ? "error" : "info", String(text)); },
    clear() { },
    walkButtons() { },
    idle(text, tone = "ok") { banner(String(text), { kind: tone === "bad" ? "bad" : tone === "ok" ? "ok" : "info" }); },
    get busy() { return false; },
  };

  // ---- expand everything on the page and read every tab ----
  // Only the page's own content is opened: never the site header, the side menu (jump to a game, music, coffee, log in), footers or pop-up menus.
  const PAGE_PARTS = () => document.querySelector("main") || document.querySelector("article") || document.body;
  const IS_CHROME = (el) => !!el.closest('header, nav, aside, footer, [role="navigation"], [role="menu"], [role="dialog"], [data-slot*="sidebar"], [class*="sidebar"], [id^="msc-"], [id^="msclassic-"]') || /^(menu|dialog)$/.test(el.getAttribute("aria-haspopup") || "");
  const inPage = (list) => [...list].filter((el) => PAGE_PARTS().contains(el) && !IS_CHROME(el));
  async function expandAll(onStep) {
    let opened = 0;
    for (let round = 0; round < 4; round++) {
      let n = 0;
      for (const d of inPage(document.querySelectorAll("details:not([open])"))) { d.open = true; n++; }
      for (const b of inPage(document.querySelectorAll('[aria-expanded="false"]')).slice(0, 120)) { try { b.click(); n++; } catch { /* not clickable */ } }
      for (const b of inPage(document.querySelectorAll("button,a[role=button],[role=button]")).filter((x) => /^(show|load|view|see)\s+(more|all)\b|^expand( all)?$|^more$/i.test((x.textContent || "").trim())).slice(0, 25)) { try { b.click(); n++; } catch { /* skip */ } }
      opened += n; onStep(`Expanded ${opened} collapsed part(s) (round ${round + 1})`);
      if (!n) break; await sleep(500);
    }
    // every tab: click it and keep what it shows
    const tabs = inPage(document.querySelectorAll('[role="tab"]')).slice(0, 30), seen = [];
    for (let i = 0; i < tabs.length; i++) { try { tabs[i].click(); await sleep(350); seen.push("## Tab: " + (tabs[i].textContent || "").trim() + NL + (document.querySelector("main") || document.body).innerText); onStep(`Read tab ${i + 1} of ${tabs.length}: ${(tabs[i].textContent || "").trim().slice(0, 30)}`); } catch { /* skip */ } }
    // every choice of a drop-down (e.g. the beauty periods): open it, pick each option, read the page and its tabs
    for (const trig of inPage(document.querySelectorAll('[role="combobox"], [data-slot="select-trigger"]')).slice(0, 4)) {
      try {
        trig.click(); await sleep(350);
        const n = document.querySelectorAll('[role="option"]').length;
        for (let i = 0; i < Math.min(n, 12); i++) {
          if (!document.querySelectorAll('[role="option"]')[i]) { trig.click(); await sleep(350); }
          const opt = document.querySelectorAll('[role="option"]')[i]; if (!opt) continue;
          const label = (opt.innerText || "").replace(/\s+/g, " ").trim();
          opt.click(); await sleep(600);
          let txt = "## Choice: " + label + NL + (document.querySelector("main") || document.body).innerText;
          for (const tb of inPage(document.querySelectorAll('button')).filter((b) => /^(Hair|Face)$/.test((b.textContent || "").trim()))) { tb.click(); await sleep(250); txt += NL + (document.querySelector("main") || document.body).innerText; }
          seen.push(txt); onStep(`Read choice ${i + 1} of ${n}: ${label.slice(0, 40)}`);
          if (i < n - 1) { trig.click(); await sleep(350); }
        }
      } catch { /* skip this drop-down */ }
    }
    return { opened, tabText: seen.join(NL) };
  }

  // ---- reading and saving one page, step by step ----
  let grabbing = false;
  async function grabPage({ expand = false, reason = "auto", force = false } = {}) {
    if (grabbing) return; grabbing = true;
    const here = location.origin + location.pathname + location.search;
    const step = (t, pct, tone = "busy") => { statusBar.show(t, pct, tone); statusBar.log(t); };
    statusBar.clear();
    try {
      step("Starting: reading this page", 3);
      let extra = "";
      if (expand) { const e = await expandAll((t) => step(t, 12)); extra = e.tabText; step(`Expanded ${e.opened} parts, read ${extra ? "all tabs" : "no tabs"}`, 25); }
      const text = (document.body ? document.body.innerText : "") + (extra ? NL + extra : "");
      const html = "<!doctype html>" + NL + document.documentElement.outerHTML;
      step(`Read the HTML (${Math.round(html.length / 1024)} KB) and the visible text (${Math.round(text.length / 1024)} KB)`, 35);
      const hash = hashOf(text);
      const seen = await getKey(AUTO_KEY, {});
      const was = seen[here];
      if (!force && was && was.h === hash) { statusBar.idle(`Already captured ${agoText(was.t)}: nothing changed since`, "ok"); statusBar.log(`Already captured ${agoText(was.t)}, same content: nothing to save`); return; }
      if (was) step(was.h === hash ? "Captured before, saving a fresh copy" : `Content changed since ${agoText(was.t)}: saving the new version`, 40);
      // the page's own scripts and styles (read from the browser's cache)
      // the page's own scripts and styles, and every one the page loaded later (lazy chunks, found in the browser's resource list)
      const urls = [...new Set([...document.scripts].map((s) => s.src).filter(Boolean).concat([...document.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.href)).concat(performance.getEntriesByType("resource").filter((r) => /\.(js|css)(\?|$)/.test(r.name)).map((r) => r.name)))].filter((u) => u.startsWith(location.origin));
      const sources = [];
      for (let i = 0; i < Math.min(urls.length, 120); i++) {
        const u = urls[i]; step(`Reading ${u.split("?")[0].endsWith(".css") ? "stylesheet" : "script"} ${i + 1} of ${Math.min(urls.length, 120)}: ${u.split("/").pop().slice(0, 40)}`, 40 + 30 * ((i + 1) / Math.min(urls.length, 120)));
        try { const r = await siteFetch(u, { credentials: "same-origin" }); if (!r.ok) continue; const t = await r.text(); if (t.length < 4e6) sources.push({ url: u, kind: u.split("?")[0].endsWith(".css") ? "style" : "script", text: t }); } catch { /* cross-origin or gone */ }
      }
      step(`Read ${sources.length} script and style files`, 72);
      const net = await getKey(NET_KEY, netBuffer);
      step("Saving to the hub (page, files, network log)", 80);
      const res = await sendToHub("/api/research/capture", { site: location.hostname, url: location.href, title: document.title, reason, html, net, resources: [], sources, text });
      step(`Saved in ${res.saved}`, 90);
      for (const line of res.report || []) { statusBar.log(line); }
      seen[here] = { t: Date.now(), h: hash }; for (const k of Object.keys(seen)) if (Date.now() - seen[k].t > 7 * 864e5) delete seen[k];
      await setKey(AUTO_KEY, seen);
      statusBar.idle(`Done: captured and understood by the hub (${(res.report || []).length} steps)`, "ok"); statusBar.show(`Done: captured and understood by the hub`, 100, "ok");
    } catch (err) {
      statusBar.show(`Could not save: ${err.message}. Is the hub running?`, null, "bad"); statusBar.log(`Could not save: ${err.message}`, true);
    } finally { grabbing = false; }
  }

  // ---- walking a section: the links of this page, one page every 11 seconds ----
  async function startWalk() {
    const base = location.pathname.split("/").slice(0, 3).join("/");
    const here = location.href.split("#")[0];
    const scope = document.querySelector("main") || document.body;
    const links = [...new Set([...scope.querySelectorAll("a[href]")].filter((a) => !a.closest("nav, aside, header, footer, [role=navigation], #msc-status")).map((a) => a.href.split("#")[0]).filter((u) => { try { const x = new URL(u); return x.origin === location.origin && x.pathname.startsWith(base) && (location.hostname !== "meowdb.com" || x.pathname.startsWith("/msclassic")) && u !== here; } catch { return false; } }))].slice(0, 400);
    const seen = await getKey(AUTO_KEY, {});
    const todo = links.filter((u) => { const k = new URL(u); const key = k.origin + k.pathname + k.search; return !seen[key]; });
    statusBar.clear(); statusBar.log(`${links.length} linked pages in this section, ${links.length - todo.length} already captured, ${todo.length} to visit`);
    if (!todo.length) { statusBar.idle("Nothing to walk: every linked page is already captured", "ok"); return; }
    await setKey(WALK_KEY, { queue: todo, total: todo.length, active: true });
    statusBar.walkButtons(true); await grabPage({ expand: true, reason: "walk", force: false }); walkNext();
  }
  // One cash shop crate at a time: the hub lists the meowdb page of each of its items; every page is captured (its price chart goes to the hub, which files it as daily prices)
  // One crate: the price history of every item is requested from this one page (4 at a time, no tabs opened), signed-in meowdb account, Windia only.
  let fillCrates = () => {};
  // every crate that is not complete yet, one after another (finished items are skipped)
  async function crateAll() {
    const r = await hubCall("/api/crate-queue", "GET");
    if (!r.ok) return statusBar.show("Scan all missing: the hub has no crate list yet", null, "bad");
    const todo = r.json.crates.filter((c) => !c.complete && c.todo > 0);
    if (!todo.length) return statusBar.idle("Every crate is DONE: nothing missing", "ok");
    for (const [n, c] of todo.entries()) { statusBar.clear(); statusBar.log(`Crate ${n + 1} of ${todo.length}: ${c.crate}`); await crateWalk(c.i); await sleep(500); }
    statusBar.idle(`All missing crate items scanned (${todo.length} crates)`, "ok");
  }
  async function crateWalk(index, force) {
    try {
      if (index == null || index === "") throw new Error("pick a crate in the list first");
      const q = await hubCall("/api/crate-queue?i=" + Number(index) + (force ? "&all=1" : ""), "GET");
      if (q.ok && !q.json.urls.length && q.json.skipped) { statusBar.idle(`${q.json.crate}: already done (${q.json.skipped} items). Shift+click to scan again`, "ok"); return; }
      if (!q.ok || !q.json.urls.length) throw new Error("no item pages known for this crate yet: capture meowdb.com/msclassic/item-db/all first");
      const ids = q.json.urls.map((u) => u.split("item-db/")[1]).filter(Boolean);
      statusBar.clear(); statusBar.log(`${q.json.crate}: price history of ${ids.length} items${q.json.skipped ? ` (${q.json.skipped} already done, skipped)` : ""}${q.json.missing.length ? `, ${q.json.missing.length} items without a meowdb page yet` : ""}`);
      let next = 0, done = 0, filed = 0, empty = 0, stop = false;
      const worker = async () => { while (!stop && next < ids.length) { const id = ids[next++]; const r = await fullHistory(id, true); if (r && r.filed) filed++; else empty++; done++; statusBar.show(`History: ${done} of ${ids.length} items (${filed} filed)`, 100 * done / ids.length, "busy"); await sleep(250); } };
      await Promise.all([worker(), worker(), worker(), worker()]);
      statusBar.idle(`Crate done: ${filed} items filed, ${empty} not filed${empty && fullHistory.lastError ? ` (last problem: ${fullHistory.lastError})` : ""}`, empty ? "warn" : "ok"); fillCrates();
    } catch (err) { statusBar.show("Crate prices: " + err.message, null, "bad"); }
  }
  async function stopWalk() { await setKey(WALK_KEY, { queue: [], active: false }); statusBar.walkButtons(false); statusBar.idle("Walk stopped", "ok"); }
  async function walkNext() {
    const w = await getKey(WALK_KEY, null); if (!w || !w.active) return;
    if (!w.queue.length) { await setKey(WALK_KEY, { queue: [], active: false }); statusBar.walkButtons(false); statusBar.idle("Walk finished: every page captured", "ok"); return; }
    statusBar.walkButtons(true);
    const next = w.queue[0], done = w.total - w.queue.length;
    { const cur = await getKey(WALK_KEY, null); if (!cur || !cur.active) return; statusBar.show(`Walk: ${done} of ${w.total} captured. Opening the next page`, 100 * done / w.total, "busy"); await sleep(WALK_GAP); }
    w.queue.shift(); await setKey(WALK_KEY, w); location.href = next;
  }

  // ---- automatic: when you open a page, when its address changes, and when its content changes ----
  function startAutoCapture() {
    if (!["cozy.markets", "meso.watch", "meowdb.com", "kerning.gg", "msclassicfashion.com", "www.g2g.com", "www.nexon.com"].includes(location.hostname)) return;
    if (location.hostname === "www.nexon.com" && !location.pathname.startsWith("/maplestory")) return;   // only the MapleStory pages of nexon.com
    if (location.hostname === "meowdb.com" && !location.pathname.startsWith("/msclassic")) return;   // meowdb also hosts other games: they are never captured
    statusBar.idle("MSClassic: watching this page", "ok");
    let last = "", stableSince = 0, lastHash = "";
    setInterval(async () => {
      if (grabbing || jobBanner || /msc-job=/.test(location.hash)) return;   // a batch job reads the site's API: the page itself was read once already
      const here = location.origin + location.pathname + location.search;
      if (here !== last) { last = here; stableSince = Date.now(); lastHash = ""; return; }
      if (document.readyState !== "complete" || !document.body || document.body.innerText.length < 400) return;
      const now = hashOf(document.body.innerText);
      if (stableSince && Date.now() - stableSince >= 1200) {      // the page has settled: read it once
        stableSince = 0; lastHash = now;
        const w = await getKey(WALK_KEY, null);
        await grabPage({ expand: !!(w && w.active), reason: w && w.active ? "walk" : "auto" });
        if (w && w.active) walkNext();
      } else if (!stableSince && lastHash && now !== lastHash) { // the same page, new content (refresh, filter, table loaded): look once more
        lastHash = now; statusBar.show("This page changed: checking for new data", null, "busy"); await sleep(2500);
        if (hashOf(document.body.innerText) === now) await grabPage({ reason: "changed" });
      }
    }, 1500);
  }

  function startSiteFeatures() {
    runJobFromHash();
    startPassive();
    autoCard();
    startAutoCapture();
  }

  const EXTRA_SITES = new Set(["kerning.gg", "msclassicfashion.com", "www.g2g.com", "www.nexon.com"]);   // read and saved like the main sites, without the market panel
  const startAll = () => { if (EXTRA_SITES.has(location.hostname)) { startAutoCapture(); return; } startSiteFeatures(); initPanel(); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startAll);
  else startAll();
})();
