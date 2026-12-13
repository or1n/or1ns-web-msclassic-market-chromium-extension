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
  const grabPage = (...a) => MSC.grabPage(...a);
  const startWalk = (...a) => MSC.startWalk(...a);
  const stopWalk = (...a) => MSC.stopWalk(...a);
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
  // anything that breaks without being caught still reaches the log
  window.addEventListener("error", (ev) => log("error", `page error: ${ev.message} at ${ev.filename}:${ev.lineno}`, { stack: String(ev.error?.stack || "").slice(0, 1500) }));
  window.addEventListener("unhandledrejection", (ev) => log("error", `unhandled: ${ev.reason?.message || ev.reason}`, { stack: String(ev.reason?.stack || "").slice(0, 1500) }));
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
      mk("Scan next crate", "Capture the meowdb page of every item of the next crate that is not done yet", async () => { const r = await hubCall("/api/crate-queue", "GET"); const c = r.ok && r.json.crates.find((x) => !x.complete && x.todo > 0); if (c) await crateWalk(c.i, false); else MSC.statusBar.idle("Every crate is DONE: nothing to scan", "ok"); });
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

  // what the other parts use
  Object.defineProperties(MSC, {
    step: { get: () => step, enumerable: true },
    log: { get: () => log, enumerable: true },
    openConsole: { get: () => openConsole, enumerable: true },
    mscMovable: { get: () => mscMovable, enumerable: true },
    banner: { get: () => banner, enumerable: true },
    hideBanner: { get: () => hideBanner, enumerable: true },
  });
})();
