// MSClassic extension: the live console and the dock (one card for everything the extension says), the banner and the error catchers.
(() => {
  const MSC = globalThis.MSC;
  if (!MSC) return;   // core.js stopped early (a local app page): nothing to do here
  const {
    ctl, h, hubCall, put,
  } = MSC;
  // parts that load later (or only on their own site): called through MSC when they run
  const crateAll = (...a) => MSC.crateAll(...a);
  const crateWalk = (...a) => MSC.crateWalk(...a);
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
    catch (e) { log(/HTTP 404\b/.test(String(e?.message)) ? "warn" : "error", `✖ ${name} failed after ${Math.round(performance.now() - t0)} ms: ${e?.message || e}`, { stack: String(e?.stack || "").slice(0, 1500) }); throw e; }
    finally { CUR_STEP = prev; }
  }
  function log(level, msg, data) {
    const e = { t: new Date(), level, msg: String(msg).slice(0, 400) };
    ship({ ...e, msg: String(msg).slice(0, 4000) }, data);
    LOGS.push(e); if (LOGS.length > 600) LOGS.shift();
    if (level === "error") { savedErrors.push({ t: e.t.toISOString(), msg: e.msg }); savedErrors = savedErrors.slice(-200); xstore.set(ERRKEY, savedErrors); }
    try { (level === "error" ? console.error : console.log)("[MSClassic]", e.msg); } catch { /* ignore */ }
    paintConsole();
    if (level === "error") { openConsole(true); emitChange(); }
  }
  document.addEventListener("msc-log", (ev) => { try { log(ev.detail?.level || "info", ev.detail?.msg || ""); } catch { /* ignore */ } });
  // The console is part of the dock now: its log opens inside the same card (one place for everything the extension says).
  function ensureConsole() { if (!bannerHost && document.documentElement) dockBuild(); }
  const fmtLine = (e) => `${e.t.toLocaleTimeString("en-GB")} ${e.level.toUpperCase().padEnd(5)} ${e.msg}`;
  const changeFns = new Set(), emitChange = () => changeFns.forEach((f) => { try { f(); } catch { /* gone */ } });
  ctl.onChange?.(emitChange);
  function openConsole(on) { ensureConsole(); if (!dock) return; conOpenState = !!on; queueMicrotask(emitChange); if (att) { att.open = !!on; dock.lgBox.hidden = false; placeDrawer(); } else dock.lgBox.hidden = !on; paintConsole(); }
  const RANK = { debug: 0, info: 1, ok: 1, warn: 2, error: 3 }; let lvMin = 0;
  // what this site gathers decides which lines the console leads with (SITE_LAYOUT in core.js): the reader's own lines, errors always
  const SITE = MSC.siteLayout || { label: location.hostname, gathers: "", logRe: /./, logOnly: false };
  let siteOnly = !!SITE.logOnly;
  const shownLogs = () => LOGS.filter((e) => (RANK[e.level] ?? 1) >= lvMin && (!siteOnly || e.level === "error" || SITE.logRe.test(e.msg)));
  function paintConsole() {
    ensureConsole(); if (!dock) return;
    dock.logBtn.textContent = `Log (${LOGS.length})`; if (dock.ttl) dock.ttl.textContent = att ? `Console · ${SITE.label} · ${shownLogs().length} lines · ${SITE.gathers}` : `MSClassic · ${SITE.label}`;
    if (dock.site) { dock.site.textContent = siteOnly ? `${SITE.label} only` : "All lines"; dock.site.title = siteOnly ? "Showing only the lines of this site's reader: click for every line" : `Showing every line: click for only the lines of ${SITE.label} (${SITE.gathers})`; dock.site.hidden = !SITE.logRe || SITE.logRe.source === "."; }
    dock.pz.textContent = ctl.paused ? "Resume" : "Pause";
    if (!conOpenState) return;
    const lg = dock.lg, atEnd = lg.scrollTop + lg.clientHeight >= lg.scrollHeight - 30;
    put(lg, shownLogs().slice(-250).map((e) => h`<div class="${e.level}">${fmtLine(e)}</div>`));
    if (atEnd) lg.scrollTop = lg.scrollHeight;
    if (dock.st) dock.st.textContent = ctl.stopped ? "stopping" : ctl.paused ? "paused" : "";
  }
  // anything that breaks without being caught still reaches the log
  window.addEventListener("error", (ev) => log("error", `page error: ${ev.message} at ${ev.filename}:${ev.lineno}`, { stack: String(ev.error?.stack || "").slice(0, 1500) }));
  window.addEventListener("unhandledrejection", (ev) => log("error", `unhandled: ${ev.reason?.message || ev.reason}`, { stack: String(ev.reason?.stack || "").slice(0, 1500) }));
  // A small banner on top of the site page while a job runs or when something was saved.
  // ---- the dock: ONE card for everything the extension tells you (progress, results, warnings). Drag it by its title, hide it, collapse it;
  // it remembers where you put it and always stays fully inside the window, also after the window is resized. ----
  // One behaviour for every surface the extension draws (the status bar, the console, the panel, the dock): drag by the title, the place is remembered per
  // site kind, and the surface always stays fully inside the window, also when the window is resized or the surface grows.
  function mscMovable(el, handle, key, extra) {
    if (!el || !handle || el.dataset.mscMovable) return; el.dataset.mscMovable = "1";
    const K = "msc.pos." + key, M = 8;
    let drag = null, raf = 0, nx = 0, ny = 0, justMoved = false;
    const place = (x, y) => { el.style.left = x + "px"; el.style.top = y + "px"; el.style.right = "auto"; el.style.bottom = "auto"; el.style.transform = "none"; };
    const inside = (x, y, w, h) => [Math.min(Math.max(M, x), Math.max(M, innerWidth - w - M)), Math.min(Math.max(M, y), Math.max(M, innerHeight - h - M))];
    const clamp = () => { if (drag) return; fitInside(el, M); const r = el.getBoundingClientRect(); if (!r.width) return; const [x, y] = inside(r.left, r.top, r.width, r.height); if (Math.abs(x - r.left) > 1 || Math.abs(y - r.top) > 1) place(x, y); };
    let clampQ = 0; const clampSoon = () => { if (!clampQ) clampQ = requestAnimationFrame(() => { clampQ = 0; clamp(); }); };
    xstore.get(K).then((p) => { if (p && !drag) { place(p.x, p.y); clamp(); } });
    // while dragging: one write per frame, from the size measured at the start (no layout reads), and whatever follows the surface (the console) moves in the same frame
    const frame = () => { raf = 0; if (!drag) return; const [x, y] = inside(nx - drag.dx, ny - drag.dy, drag.w, drag.h); place(x, y); try { el.__mscMove?.(); } catch { /* the follower is gone */ } };
    const bind = (hd, isBtn) => {
      hd.style.touchAction = "none"; if (!isBtn) hd.style.cursor = "grab";
      hd.addEventListener("pointerdown", (e) => { if (e.button || (!isBtn && e.target.closest("button, select, input, a"))) return; const r = el.getBoundingClientRect(); drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, sx: e.clientX, sy: e.clientY, w: r.width, h: r.height, on: !isBtn, id: e.pointerId }; try { hd.setPointerCapture(e.pointerId); } catch { /* ignore */ } });   // captured at once (also for the button): fast moves cannot leave it
      hd.addEventListener("pointermove", (e) => {
        if (!drag) return;
        if (!drag.on) { if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 5) return; drag.on = true; try { hd.setPointerCapture(drag.id); } catch { /* ignore */ } }
        nx = e.clientX; ny = e.clientY; if (!raf) raf = requestAnimationFrame(frame);
      });
      const end = () => { if (!drag) return; const was = drag.on; drag = null; if (raf) { cancelAnimationFrame(raf); raf = 0; } if (!was) return; if (isBtn) { justMoved = true; setTimeout(() => { justMoved = false; }, 0); } clamp(); try { el.__mscMove?.(); } catch { /* gone */ } const r = el.getBoundingClientRect(); xstore.set(K, { x: Math.round(r.left), y: Math.round(r.top) }); };
      hd.addEventListener("pointerup", end); hd.addEventListener("pointercancel", end);
      if (isBtn) hd.addEventListener("click", (e) => { if (justMoved) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
    };
    el.__mscClamp = () => { clamp(); requestAnimationFrame(clamp); };   // after the panel changes size (minimise, open): back inside the window at once
    bind(handle, false); if (extra) bind(extra, true);
    addEventListener("resize", clampSoon); visualViewport?.addEventListener("resize", clampSoon); try { new ResizeObserver(clampSoon).observe(el); } catch { /* old browser */ }
    requestAnimationFrame(clamp); setInterval(() => { if (!document.hidden) clampSoon(); }, 4000);   // a safety net: whatever moved it (zoom, a page script, a saved place from a bigger window), it comes back inside
  }
  // never bigger than the window: a surface taller or wider than the window scrolls inside instead of hanging off the edge (styles are written only when they change)
  function fitInside(el, m) { const w = `${innerWidth - 2 * m}px`, h = `${innerHeight - 2 * m}px`; if (el.style.maxWidth !== w) el.style.maxWidth = w; if (el.style.maxHeight !== h) el.style.maxHeight = h; if (!el.style.overflow) el.style.overflow = "auto"; if (el.style.boxSizing !== "border-box") el.style.boxSizing = "border-box"; }
  let bannerHost = null, dock = null;
  // attached: the dock is the console drawer of the panel (same height, same colours, on the side with room); null on pages without the panel
  let att = null, standaloneOk = false, placePref = "side";   // standaloneOk: the page has no panel (checked a few seconds after load), so the dock may show as its own card
  /** The one place that shows or hides the dock: attached, the drawer's own state decides; alone, only on pages without the panel. Never a loose card in between. */
  function showDock() {
    if (!dock) return;
    if (att) { placeDrawer(); return; }
    if (!standaloneOk || dock.hidden) { dock.box.style.display = "none"; return; }
    dock.box.style.display = ""; dockClamp();
  }
  const DOCK_KEY = "msc.dock.pos";
  const dockStats = { total: 0, t0: 0, last: 0 };
  function dockClamp() {
    if (!dock || att) return; fitInside(dock.box, 8); const r = dock.box.getBoundingClientRect(), w = innerWidth, h = innerHeight, m = 8;
    let x = Math.min(Math.max(m, r.left), Math.max(m, w - r.width - m)), y = Math.min(Math.max(m, r.top), Math.max(m, h - r.height - m));
    dock.box.style.left = x + "px"; dock.box.style.top = y + "px"; dock.box.style.right = "auto"; dock.box.style.bottom = "auto";
  }
  function dockBuild() {
    bannerHost = document.createElement("div"); bannerHost.id = "msc-banner-host"; bannerHost.attachShadow({ mode: "open" }); document.documentElement.appendChild(bannerHost);
    const root = bannerHost.shadowRoot; MSC.uiScale?.register(bannerHost);   // the dock scales with the panel: one setting, one variable
    put(root, h`<style>
      :host{all:initial;--u:calc(1px * var(--scale,1))}
      *{scrollbar-width:thin;scrollbar-color:var(--line) transparent}*::-webkit-scrollbar{width:calc(10 * var(--u));height:calc(10 * var(--u))}*::-webkit-scrollbar-track{background:transparent}*::-webkit-scrollbar-thumb{background:var(--line);border:2px solid transparent;background-clip:content-box;border-radius:calc(6 * var(--u))}*::-webkit-scrollbar-thumb:hover{background:var(--muted);background-clip:content-box;border:2px solid transparent}*::-webkit-scrollbar-corner{background:transparent}
      .box{color-scheme:dark;--bg:#151718;--bg2:#1b1e20;--panel:#202325;--panel2:#272b2e;--line:#3a4048;--fg:#e6e3de;--muted:#9aa2ae;--accent:#f0952e;--ok:#96c79c;--warn:#c7b073;--bad:#e07a7a;--st:var(--accent);
        position:fixed;right:calc(16 * var(--u));bottom:calc(16 * var(--u));z-index:2147483646;width:min(calc(380 * var(--u)),calc(100vw - calc(16 * var(--u))));display:flex;flex-direction:column;background:var(--bg);color:var(--fg);border:1px solid var(--line);border-left:calc(4 * var(--u)) solid var(--st);box-shadow:0 calc(8 * var(--u)) calc(24 * var(--u)) #0007;font:calc(13 * var(--u))/1.4 "Segoe UI Variable","Segoe UI",system-ui,sans-serif;overflow:hidden}
      .box.light{color-scheme:light;--bg:#f3e7cf;--bg2:#ead9b8;--panel:#fffaf0;--panel2:#f6ebd3;--line:#d9b98a;--fg:#3b2410;--muted:#7a5d3c;--accent:#e0761f;--ok:#366341;--warn:#6b592f;--bad:#a83232}
      @media (prefers-color-scheme:light){.box.auto{color-scheme:light;--bg:#f3e7cf;--bg2:#ead9b8;--panel:#fffaf0;--panel2:#f6ebd3;--line:#d9b98a;--fg:#3b2410;--muted:#7a5d3c;--accent:#e0761f;--ok:#366341;--warn:#6b592f;--bad:#a83232}}
      .box.ok{--st:var(--ok)}.box.bad{--st:var(--bad)}.box.warn{--st:var(--warn)}
      .bar{display:flex;align-items:center;gap:calc(6 * var(--u));padding:calc(6 * var(--u)) calc(8 * var(--u)) calc(6 * var(--u)) calc(10 * var(--u));cursor:grab;user-select:none;background:var(--bg2);border-bottom:1px solid var(--line);touch-action:none}
      .bar:active{cursor:grabbing}.ttl{flex:1;font-weight:700;letter-spacing:.02em}
      .ib{all:unset;cursor:pointer;padding:0 calc(8 * var(--u));line-height:calc(20 * var(--u));border:1px solid var(--line);background:var(--panel2);color:var(--fg)}.ib:hover{border-color:var(--accent)}.ib:focus-visible{outline:2px solid var(--accent)}
      .body{padding:calc(8 * var(--u)) calc(10 * var(--u));display:grid;gap:calc(8 * var(--u));overflow:auto;min-height:0}.box.min .body{display:none}
      .msg{word-break:break-word}.msg:empty{display:none}
      .prog{height:calc(6 * var(--u));background:var(--panel2);border:1px solid var(--line);overflow:hidden}.prog>i{display:block;height:100%;width:0;background:var(--st);transition:width .25s}
      .meta{display:flex;justify-content:space-between;gap:calc(8 * var(--u));font-size:calc(12 * var(--u));color:var(--muted);font-variant-numeric:tabular-nums}
      .acts{display:flex;gap:calc(6 * var(--u));flex-wrap:wrap}.acts button{font:inherit;color:var(--fg);background:var(--panel2);border:1px solid var(--line);padding:2px calc(9 * var(--u));cursor:pointer}.acts button:hover{border-color:var(--accent)}
      .reqs{border:1px solid var(--line);background:var(--panel);padding:calc(6 * var(--u)) calc(8 * var(--u));display:grid;gap:2px;font:calc(11.5 * var(--u))/1.35 ui-monospace,Consolas,monospace}.reqs[hidden]{display:none}
      .reqs .sum{color:var(--muted);font-family:inherit;white-space:normal}.reqs .row{display:flex;gap:calc(8 * var(--u))}.reqs .u{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.reqs .t{color:var(--accent);font-variant-numeric:tabular-nums}.reqs .q{color:var(--muted)}
      .chip{position:fixed;right:calc(16 * var(--u));bottom:calc(16 * var(--u));z-index:2147483646;width:calc(36 * var(--u));height:calc(36 * var(--u));display:none;place-items:center;font:800 calc(15 * var(--u)) "Segoe UI Variable","Segoe UI",system-ui,sans-serif;background:var(--accent,#f0952e);color:#1a1206;border:1px solid var(--accent,#f0952e);border-radius:0;cursor:pointer;box-shadow:0 calc(8 * var(--u)) calc(24 * var(--u)) #0007}
      .lgbox{display:grid;gap:calc(6 * var(--u));min-height:0}.lgbox[hidden]{display:none}
      .lg{margin:0;padding:calc(8 * var(--u));height:calc(220 * var(--u));overflow:auto;white-space:pre-wrap;word-break:break-word;background:var(--panel);border:1px solid var(--line);font:var(--lf,calc(11.5 * var(--u)))/1.4 ui-monospace,Consolas,monospace}
      #dlv{font:inherit;color:var(--fg);background:var(--panel2);border:1px solid var(--line);padding:2px calc(4 * var(--u))}.fs{display:flex;align-items:center;gap:calc(6 * var(--u));font-size:calc(12 * var(--u));color:var(--muted)}.fs input[type=range]{flex:1;min-width:calc(60 * var(--u));accent-color:var(--accent)}.fs input[type=number]{width:3.4em;background:var(--bg);color:var(--fg);border:1px solid var(--line);padding:1px calc(4 * var(--u));font:inherit;text-align:center;appearance:textfield}.fs input[type=number]::-webkit-inner-spin-button{appearance:none}
      .lg .warn{color:var(--warn)}.lg .error{color:var(--bad)}.lg .ok{color:var(--ok)}.lg .debug{color:var(--muted)}
      .box.attached{border-left-width:1px;border-top-color:var(--st);border-top-width:calc(3 * var(--u))}.box.attached .bar{cursor:default}.box.attached #min,.box.attached #hide,.box.attached #logbtn,.box.attached #acts{display:none}
      .pl{display:none}.box.attached .pl{display:inline-block}.pl[aria-pressed=true]{border-color:var(--accent);color:var(--accent)}.box.attached .body{display:flex;flex-direction:column;flex:1}.box.attached .lgbox{display:flex;flex-direction:column;flex:1}.box.attached .lg{height:auto;flex:1;min-height:calc(90 * var(--u))}
      @media (prefers-reduced-motion:reduce){.prog>i{transition:none}}${MSC.ui?.css || ""}</style>
      <div class="box auto" id="box" role="status" aria-live="polite"><div class="bar" id="bar"><span class="ttl" id="ttl">MSClassic</span><button class="ib" id="min" title="Collapse or expand" aria-label="Collapse or expand">–</button><button class="ib" id="hide" title="Hide (a small button stays)" aria-label="Hide">×</button><button class="ib pl" id="pl-top" title="Console above the panel" aria-label="Console above the panel">⤒</button><button class="ib pl" id="pl-side" title="Console beside the panel" aria-label="Console beside the panel">⇆</button><button class="ib pl" id="pl-bottom" title="Console below the panel" aria-label="Console below the panel">⤓</button></div>
      <div class="body"><div class="msg" id="msg"></div><div class="prog" id="prog" hidden><i id="fill"></i></div><div class="meta" id="meta" hidden><span id="pc"></span><span id="sp"></span><span id="eta"></span></div><div class="acts" id="acts"></div>
      <div class="reqs" id="reqs" hidden></div>
      <div class="acts"><button id="logbtn" aria-expanded="false">Log (0)</button><span id="siteActs" class="acts"></span></div>
      <div class="lgbox" id="lgbox" hidden><div class="acts"><span id="dst" class="meta"></span><button id="dpz">Pause</button><button id="dsp">Stop</button><button id="dcp">Copy</button><button id="dsite" title="Only this site's reader lines">All lines</button><button id="dcl">Clear</button><select id="dlv" aria-label="Show lines of this level and above" title="Show lines of this level and above"><option value="0">All</option><option value="1">Info+</option><option value="2">Warnings+</option><option value="3">Errors</option></select></div><div class="fs"><span>Text</span><input type="range" id="fsr" min="9" max="24" step="1" aria-label="Console text size"><input type="number" id="fsn" min="9" max="24" step="1" aria-label="Console text size in pixels"><span>px</span></div><pre class="lg" id="lg"></pre></div></div></div>
      <button class="chip" id="chip" title="Show the MSClassic card" aria-label="Show the MSClassic card">M</button>`);
    const box = root.getElementById("box"), bar = root.getElementById("bar"), chip = root.getElementById("chip");
    box.style.display = "none"; setTimeout(() => { standaloneOk = !att; showDock(); }, 4500);
    dock = { root, box, msg: root.getElementById("msg"), prog: root.getElementById("prog"), fill: root.getElementById("fill"), meta: root.getElementById("meta"), pc: root.getElementById("pc"), sp: root.getElementById("sp"), eta: root.getElementById("eta"), acts: root.getElementById("acts"), chip, hidden: false };
    xstore.get(DOCK_KEY).then((p) => { if (p) { box.style.left = p.x + "px"; box.style.top = p.y + "px"; box.style.right = "auto"; box.style.bottom = "auto"; if (p.min) box.classList.add("min"); } });
    const save = () => { const r = box.getBoundingClientRect(); xstore.set(DOCK_KEY, { x: Math.round(r.left), y: Math.round(r.top), min: box.classList.contains("min") }); };
    let drag = null;
    bar.addEventListener("pointerdown", (e) => { if (att || e.target.closest("button")) return; const r = box.getBoundingClientRect(); drag = { dx: e.clientX - r.left, dy: e.clientY - r.top }; bar.setPointerCapture(e.pointerId); });
    bar.addEventListener("pointermove", (e) => { if (!drag) return; box.style.left = e.clientX - drag.dx + "px"; box.style.top = e.clientY - drag.dy + "px"; box.style.right = "auto"; box.style.bottom = "auto"; dockClamp(); });
    bar.addEventListener("pointerup", () => { if (drag) { drag = null; dockClamp(); save(); } });
    root.getElementById("min").addEventListener("click", () => { box.classList.toggle("min"); dockClamp(); save(); });
    root.getElementById("hide").addEventListener("click", () => { dock.hidden = true; box.style.display = "none"; chip.style.display = "block"; });
    dock.ttl = root.getElementById("ttl"); dock.reqs = root.getElementById("reqs"); const FSK = "msc.console.font", PLK = "msc.console.place", fsr = root.getElementById("fsr"), fsn = root.getElementById("fsn");
    const setFont = (v, keep) => { v = Math.min(24, Math.max(9, Math.round(Number(v) || 12))); fsr.value = fsn.value = String(v); dock.lg.style.setProperty("--lf", `calc(${v} * var(--u))`); if (!keep) xstore.set(FSK, v); };
    fsr.addEventListener("input", () => setFont(fsr.value)); fsn.addEventListener("change", () => setFont(fsn.value));
    fsn.addEventListener("wheel", (e) => { e.preventDefault(); setFont(Number(fsn.value) + (e.deltaY < 0 ? 1 : -1)); }, { passive: false });
    fsr.addEventListener("wheel", (e) => { e.preventDefault(); setFont(Number(fsr.value) + (e.deltaY < 0 ? 1 : -1)); }, { passive: false });
    const setPlace = (p, keep) => { placePref = p; if (att) att.place = p; for (const k of ["top", "side", "bottom"]) root.getElementById("pl-" + k).setAttribute("aria-pressed", String(k === p)); if (!keep) xstore.set(PLK, p); placeDrawer(); };
    for (const k of ["top", "side", "bottom"]) root.getElementById("pl-" + k).addEventListener("click", () => setPlace(k));
    dock.setPlace = setPlace;
    root.getElementById("dlv").addEventListener("change", (e) => { lvMin = Number(e.target.value) || 0; paintConsole(); });
    dock.logBtn = root.getElementById("logbtn"); dock.lgBox = root.getElementById("lgbox"); dock.lg = root.getElementById("lg"); dock.pz = root.getElementById("dpz"); dock.site = root.getElementById("dsite"); dock.site.onclick = () => { siteOnly = !siteOnly; paintConsole(); }; dock.st = root.getElementById("dst");
    setFont(12, true); xstore.get(FSK).then((v) => { if (v) setFont(v, true); }); xstore.get(PLK).then((p) => setPlace(p === "top" || p === "bottom" ? p : "side", true));
    dock.logBtn.onclick = () => openConsole(!conOpenState);
    // the page actions that used to be on the blue bar: here, in the one dock
    const sa = root.getElementById("siteActs");
    const mk = (label, title, run) => { const b = document.createElement("button"); b.textContent = label; b.title = title; b.onclick = () => { try { run(); } catch (e) { log("error", e.message); } }; sa.append(b); };
    if (location.hostname === "meowdb.com") {
      mk("Scan next crate", "Capture the meowdb page of every item of the next crate that is not done yet", async () => { const r = await hubCall("/api/crate-queue", "GET"); const c = r.ok && r.json.crates.find((x) => !x.complete && x.todo > 0); if (c) await crateWalk(c.i, false); else MSC.statusBar.idle("Every crate is DONE: nothing to scan", "ok"); });
      mk("Scan all missing", "Capture the price history of every item still missing, in every crate", () => crateAll());
    }
    root.getElementById("dsp").onclick = () => { ctl.stopped = true; ctl.paused = false; log("warn", "stop requested: what was read so far is kept"); };
    root.getElementById("dpz").onclick = () => { ctl.paused = !ctl.paused; log("warn", ctl.paused ? "paused by you" : "resumed"); };
    root.getElementById("dcl").onclick = () => { LOGS.length = 0; savedErrors = []; xstore.set(ERRKEY, []); paintConsole(); emitChange(); };   // Clear also forgets the saved errors, so they do not come back after a reload
    root.getElementById("dcp").onclick = () => { navigator.clipboard?.writeText(LOGS.map(fmtLine).join(String.fromCharCode(10))); log("info", "copied the log to the clipboard"); };
    chip.addEventListener("click", () => { dock.hidden = false; chip.style.display = "none"; showDock(); });
    addEventListener("resize", dockClamp); visualViewport?.addEventListener("resize", dockClamp); try { new ResizeObserver(dockClamp).observe(box); } catch { /* old browser */ } setInterval(() => { if (!document.hidden) dockClamp(); }, 4000);
  }
  // ---- the console as the panel's drawer: opens beside the panel on the side that has room, as tall as the panel, in the panel's colours
  function placeDrawer() {
    if (!att || !dock) return;
    const el = att.el, r = el.getBoundingClientRect(), mini = el.classList.contains("mini"), b = dock.box.style;
    if (!att.open || mini) { if (b.display !== "none") b.display = "none"; if (!att.open) { att.dir = r.left + r.width / 2 > innerWidth / 2 ? "left" : "right"; } el.dataset.dir = att.dir; el.dataset.place = att.place; el.dataset.open = "false"; return; }
    const cls = "box attached " + (el.classList.contains("light") ? "light" : el.classList.contains("dark") ? "dark" : "auto") + (dock.kind ? " " + dock.kind : ""); if (dock.box.className !== cls) dock.box.className = cls;
    let w, h, x, y, pl = att.place;
    // above / below: as wide as the panel; falls back to the side when there is less than 140 px of room there
    const S = MSC.uiScale?.get() || 1;   // the one shared scale: the drawer's limits grow with the panel
    if (pl === "top" && r.top - 8 < 140 * S) pl = "side"; if (pl === "bottom" && innerHeight - r.bottom - 8 < 140 * S) pl = "side";
    if (pl === "top" || pl === "bottom") { w = r.width; h = Math.min(320 * S, pl === "top" ? r.top - 8 : innerHeight - r.bottom - 8); x = r.left; y = pl === "top" ? r.top - h : r.bottom; }
    else { const rl = r.left - 8, rr = innerWidth - r.right - 8; if (att.dir === "left" ? rl < 220 * S && rr > rl : rr < 220 * S && rl > rr) att.dir = att.dir === "left" ? "right" : "left";   // the side with no room: use the other one
      const room = att.dir === "left" ? r.left - 8 : innerWidth - r.right - 8; w = Math.max(220 * S, Math.min(400 * S, room)); h = r.height; y = r.top; x = att.dir === "left" ? r.left - w : r.right; }
    el.dataset.dir = att.dir; el.dataset.place = pl; el.dataset.open = "true";
    const set = (k, v) => { if (b[k] !== v) b[k] = v; };
    set("display", "flex"); set("width", w + "px"); set("height", h + "px"); set("top", y + "px"); set("left", x + "px"); set("bottom", "auto"); set("right", "auto"); set("maxWidth", "none"); set("maxHeight", "none");
  }
  /** What the extension is doing on the network right now: every request in flight and how many may run at once. */
  function paintReqs() {
    if (!dock || !dock.reqs) return; const v = MSC.requestsView?.();
    if (!v || (!v.list.length && !v.perMin)) { dock.reqs.hidden = true; return; }
    dock.reqs.hidden = false;
    const sum = v.host + " · " + v.sent + " in flight" + (v.queued ? ", " + v.queued + " waiting" : "") + " · up to " + v.allowed + " at once (the site has taken " + (v.cap ?? "?") + " without a slow-down) · gap " + (v.gap ?? "?") + " ms · answers take " + (v.avgMs ?? "?") + " ms · " + v.perMin + " requests in the last minute";
    dock.reqs.replaceChildren(); const s = document.createElement("div"); s.className = "sum"; s.textContent = sum; dock.reqs.append(s);
    for (const r of v.list.slice(0, 12)) { const d = document.createElement("div"); d.className = "row" + (r.state === "queued" ? " q" : ""); const u = document.createElement("span"); u.className = "u"; u.textContent = r.state === "queued" ? "waiting for its turn" : "GET " + r.url; const tm = document.createElement("span"); tm.className = "t"; tm.textContent = r.ms < 1000 ? r.ms + " ms" : (r.ms / 1000).toFixed(1) + " s"; d.append(u, tm); dock.reqs.append(d); }
  }
  setInterval(() => { if (!document.hidden && dock && (att ? att.open : conOpenState)) paintReqs(); }, 500);
  const dockApi = {
    attach(el) { att = { el, dir: "left", open: false, place: placePref }; el.__mscMove = placeDrawer; ensureConsole(); if (!dock) return; const pr = el.getRootNode(); if (pr instanceof ShadowRoot && bannerHost.parentNode !== pr) pr.append(bannerHost);   // one top-level host: the console lives inside the panel's own shadow root
      dock.lgBox.hidden = false; dock.box.classList.add("attached"); try { new ResizeObserver(placeDrawer).observe(el); } catch { /* old browser */ } setInterval(() => { if (!document.hidden) placeDrawer(); }, 1000); addEventListener("resize", placeDrawer); placeDrawer(); },
    onChange(f) { changeFns.add(f); },
    toggle() { openConsole(!(att?.open)); },
    setOpen(on) { openConsole(!!on); },
    isOpen: () => !!att?.open,
    refresh: () => placeDrawer(),
    errors: () => LOGS.filter((e) => e.level === "error").length,
    pausedNow: () => !!ctl.paused,
  };
  const fmtDur = (ms) => (ms < 60000 ? Math.round(ms / 1000) + " s" : Math.floor(ms / 60000) + " min " + Math.round((ms % 60000) / 1000) + " s");
  function banner(text, { kind = "info", actions = [], progress = null, busy = false, t0 = 0 } = {}) {
    if (!bannerHost) dockBuild();
    const d = dock, clean = String(text || "").replace(/^MSClassic:\s*/, "");
    d.kind = kind === "ok" || kind === "bad" || kind === "warn" ? kind : ""; d.box.classList.remove("ok", "bad", "warn"); if (kind === "ok") d.box.classList.add("ok"); else if (kind === "bad") d.box.classList.add("bad"); else if (kind === "warn") d.box.classList.add("warn");
    d.msg.textContent = clean;
    // progress: "scanned 12 of 40: Name", "History 12 of 300", "List page 2 of 5": a bar, the rate and the time left
    const m = progress ? [null, String(progress.done), String(progress.total)] : /(\d[\d,]*)\s+of\s+(\d[\d,]*)/i.exec(clean);
    d.fill.parentElement.classList.toggle("fb-ind", !!busy && !m);
    if (m && kind === "info") {
      const n = Number(m[1].replace(/,/g, "")), tot = Number(m[2].replace(/,/g, "")), now = Date.now();
      if (tot !== dockStats.total || n < dockStats.last) { dockStats.total = tot; dockStats.t0 = now; }
      dockStats.last = n; const el = Math.max(1, now - dockStats.t0), rate = n / (el / 1000), left = rate > 0 ? ((tot - n) / rate) * 1000 : 0;
      d.prog.hidden = false; d.meta.hidden = false; d.fill.style.width = Math.min(100, (n / tot) * 100).toFixed(1) + "%";
      d.pc.textContent = Math.round((n / tot) * 100) + "% (" + n + " of " + tot + ")"; d.sp.textContent = n > 1 ? rate.toFixed(rate < 1 ? 2 : 1) + " per s" : ""; d.eta.textContent = n > 1 && n < tot ? "about " + fmtDur(left) + " left" : n >= tot ? "done" : "";
    } else if (busy && kind === "info") {   // total unknown: an animated bar and the time so far
      if (!dockStats.ind || t0 !== dockStats.indT) { dockStats.ind = true; dockStats.indT = t0; } const el = Date.now() - (t0 || Date.now());
      d.prog.hidden = false; d.meta.hidden = false; d.fill.style.width = ""; d.pc.textContent = "working"; d.sp.textContent = ""; d.eta.textContent = MSC.ui?.pure ? MSC.ui.pure.fmtDuration(el) + " so far" : "";
    } else if (kind !== "info") { d.prog.hidden = true; d.meta.hidden = true; dockStats.total = 0; }
    put(d.acts, actions.map((a, i) => h`<button data-a="${i}">${a.label}</button>`));
    d.acts.querySelectorAll("button[data-a]").forEach((b) => b.addEventListener("click", () => actions[Number(b.dataset.a)].run()));
    showDock();
  }
  const hideBanner = () => { if (dock) { dock.msg.textContent = ""; dock.prog.hidden = true; dock.meta.hidden = true; put(dock.acts, ""); if (!att && !dock.hidden) dock.box.style.display = "none"; } };

  // what the other parts use
  Object.defineProperties(MSC, {
    step: { get: () => step, enumerable: true },
    log: { get: () => log, enumerable: true },
    openConsole: { get: () => openConsole, enumerable: true },
    dockApi: { get: () => dockApi, enumerable: true },
    mscMovable: { get: () => mscMovable, enumerable: true },
    banner: { get: () => banner, enumerable: true },
    hideBanner: { get: () => hideBanner, enumerable: true },
  });
})();
