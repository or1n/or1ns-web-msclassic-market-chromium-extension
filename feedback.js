// MSClassic extension: ONE shared UI scale and ONE feedback module for every surface the extension draws (the panel, the dock/console, the banner).
//  - Pure helpers (no browser): globalThis.MSCUiPure, tested in the hub (lib/extension-files.test.mjs and lib/ui-feedback.test.mjs). They are plain functions,
//    so the same logic can be copied to the web apps, MWatch and the tray.
//  - MSC.uiScale: the scale is stored ONCE (chrome.storage.local "msc.scale") and applied as the CSS variable --scale on every surface that registers;
//    every length of a surface is calc(N * var(--u)) with --u = calc(1px * var(--scale)), so nothing mixes zoom with px.
//  - MSC.ui: progress(), busy(), flash(), toast(), scaleSlider(). All drawn with DOM calls (no innerHTML), aria-live polite, reduced motion respected.
(() => {
  const SCALE_MIN = 50, SCALE_MAX = 300;
  const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
  /** A scale in percent: whole number, inside the allowed range (any value, not only 100/200/300). */
  const clampScale = (v, min = SCALE_MIN, max = SCALE_MAX) => Math.min(max, Math.max(min, Math.round(num(v, 100))));
  /** Slider value from the pointer position, measured against the track rectangle taken at drag start (never from the changing layout). */
  const valueFromPointer = (x, rect, min = SCALE_MIN, max = SCALE_MAX) => {
    if (!rect || !(rect.width > 0)) return clampScale(100, min, max);
    return clampScale(min + Math.min(1, Math.max(0, (x - rect.left) / rect.width)) * (max - min), min, max);
  };
  /** Keyboard: arrows 1 (Shift 10), PageUp/PageDown 10, Home, End. null when the key is not ours. */
  const keyValue = (cur, key, shift = false, min = SCALE_MIN, max = SCALE_MAX) => {
    const s = shift ? 10 : 1;
    const t = key === "ArrowRight" || key === "ArrowUp" ? cur + s : key === "ArrowLeft" || key === "ArrowDown" ? cur - s : key === "PageUp" ? cur + 10 : key === "PageDown" ? cur - 10 : key === "Home" ? min : key === "End" ? max : null;
    return t == null ? null : clampScale(t, min, max);
  };
  /** Keep the top-left corner where it was; only move it when the new size would hang out of the window. */
  const anchorClamp = (old, size, vw, vh, m = 8) => ({
    x: Math.round(Math.min(Math.max(m, old.left), Math.max(m, vw - size.width - m))),
    y: Math.round(Math.min(Math.max(m, old.top), Math.max(m, vh - size.height - m))),
  });
  const fmtDuration = (ms) => {
    ms = Math.max(0, num(ms));
    if (ms < 1000) return "under 1 s";
    const s = Math.round(ms / 1000);
    return s < 60 ? s + " s" : s < 3600 ? Math.floor(s / 60) + " min " + (s % 60) + " s" : Math.floor(s / 3600) + " h " + Math.floor((s % 3600) / 60) + " min";
  };
  /** Progress numbers: known total gives percent, rate and time left; unknown total gives only the elapsed time. */
  const progressInfo = ({ done = 0, total = 0, startedAt = 0, now = Date.now() } = {}) => {
    const el = Math.max(0, now - startedAt), known = num(total) > 0;
    if (!known) return { known: false, pct: null, rate: 0, etaMs: null, elapsedMs: el, done: num(done), total: 0 };
    const d = Math.min(num(done), total), rate = el > 0 ? d / (el / 1000) : 0;
    return { known: true, pct: Math.min(100, Math.round((d / total) * 100)), rate, etaMs: d > 0 && d < total && rate > 0 ? ((total - d) / rate) * 1000 : d >= total ? 0 : null, elapsedMs: el, done: d, total };
  };
  const nf = (n) => Number(n).toLocaleString("en-US");
  /** The one line under the bar: "40% (12 of 30) - about 18 s left" or "working, 12 s so far". */
  const progressText = (p) => (p.known
    ? `${p.pct}% (${nf(p.done)} of ${nf(p.total)})${p.done >= p.total ? " - done" : p.etaMs != null ? ` - about ${fmtDuration(p.etaMs)} left` : ""}`
    : `working, ${fmtDuration(p.elapsedMs)} so far`);
  /** What is happening in the back end, in plain words: backendLabel({ action: "Asking the hub for", count: 2000, noun: "items", page: 2, pages: 5 }). */
  const backendLabel = ({ action = "Working on", count = null, noun = "", page = 0, pages = 0, target = "" } = {}) =>
    [action, count != null && count !== "" ? nf(count) : "", noun, target].filter(Boolean).join(" ") + (pages > 1 ? ` (page ${page} of ${pages})` : "");
  /** The label of a busy button: "Save" becomes "Saving..." only when told; otherwise the given busy text. */
  const busyLabel = (text) => String(text || "Working").replace(/[.\u2026]+$/, "") + "\u2026";
  /** Paging: how many rows to draw now and whether a "show more" button is needed. */
  const pageWindow = (total, shown, step = 60) => { const end = Math.min(num(total), Math.max(step, num(shown))); return { end, more: Math.max(0, num(total) - end), next: Math.min(num(total), end + step) }; };
  /** Stale-while-revalidate: cached rows are shown at once; a refresh is due when the cache is older than maxAgeMs or missing. */
  const needRefresh = (cachedAt, now = Date.now(), maxAgeMs = 60000) => !cachedAt || now - cachedAt > maxAgeMs;

  /** Console step filter: the distinct step names of the log lines in first-seen order (at most max), and whether one line passes the chosen step ("" = every step). */
  const logSteps = (logs, max = 40) => { const seen = []; for (const e of logs || []) { const s = e && e.step; if (s && !seen.includes(s)) { seen.push(s); if (seen.length >= max) break; } } return seen; };
  const stepPasses = (e, step) => !step || (e && e.step) === step;

  const pure = { logSteps, stepPasses, SCALE_MIN, SCALE_MAX, clampScale, valueFromPointer, keyValue, anchorClamp, fmtDuration, progressInfo, progressText, backendLabel, busyLabel, pageWindow, needRefresh };
  globalThis.MSCUiPure = pure;

  const MSC = globalThis.MSC;
  if (!MSC) return;   // core.js stopped early (a local app page) or a node test: only the pure helpers

  // ---- the one scale ----
  const SKEY = "msc.scale";
  let pct = 100; const targets = new Set(), subs = new Set();
  const apply = () => { for (const el of targets) { try { el.style.setProperty("--scale", String(pct / 100)); } catch { /* gone */ } } };
  const uiScale = {
    get: () => pct / 100,
    percent: () => pct,
    /** Registers a surface (an element inside a shadow root or its host): it gets --scale now and on every change. */
    register(el) { if (el) { targets.add(el); el.style.setProperty("--scale", String(pct / 100)); } },
    /** Sets the scale. Keeps the top-left of `anchorEl` where it was and clamps it into the window. */
    set(v, { anchorEl = null, save = true } = {}) {
      const next = clampScale(v); if (next === pct) return pct;
      let old = null; if (anchorEl) { try { old = anchorEl.getBoundingClientRect(); } catch { old = null; } }
      pct = next; apply();
      if (anchorEl && old) {
        const nr = anchorEl.getBoundingClientRect(), p = anchorClamp(old, nr, innerWidth, innerHeight);
        const s = anchorEl.style; s.left = p.x + "px"; s.top = p.y + "px"; s.right = "auto"; s.bottom = "auto"; s.transform = "none";
        try { anchorEl.__mscClamp?.(); } catch { /* not movable */ }
      }
      if (save) { try { chrome.storage.local.set({ [SKEY]: pct / 100 }); } catch { /* extension reloaded */ } }
      for (const f of subs) { try { f(pct); } catch { /* ignore */ } }
      try { MSC.dockApi?.refresh?.(); } catch { /* no dock yet */ }
      return pct;
    },
    on(fn) { subs.add(fn); return () => subs.delete(fn); },
    /** Reads the stored scale once (the old per-panel prefs value is the seed); other tabs follow it when it changes. */
    load(seed) {
      return new Promise((ok) => {
        try { chrome.storage.local.get(SKEY, (o) => { const v = o?.[SKEY] ?? seed; if (v != null) { pct = clampScale(num(v, 1) * 100); apply(); } ok(pct / 100); }); } catch { ok(pct / 100); }
      });
    },
  };
  try { chrome.storage.onChanged.addListener((c, area) => { if (area === "local" && c[SKEY] && Math.round(num(c[SKEY].newValue, 1) * 100) !== pct) { pct = clampScale(num(c[SKEY].newValue, 1) * 100); apply(); for (const f of subs) { try { f(pct); } catch { /* ignore */ } } try { MSC.dockApi?.refresh?.(); } catch { /* ignore */ } } }); } catch { /* no storage */ }
  uiScale.load(null);

  // ---- shared CSS (every length scales with --u; the slider and its readout are the only fixed-pixel parts) ----
  const css = `
    .fb-busy { position:relative; cursor:progress; opacity:.85; } .fb-busy::before { content:""; display:inline-block; width:calc(10 * var(--u,1px)); height:calc(10 * var(--u,1px)); margin-right:calc(6 * var(--u,1px)); border:2px solid currentColor; border-right-color:transparent; border-radius:50%; vertical-align:-1px; animation:fb-spin .8s linear infinite; }
    @keyframes fb-spin { to { transform:rotate(360deg); } }
    .fb-flash { animation:fb-flash 1.1s ease-out; } @keyframes fb-flash { from { box-shadow:inset 0 0 0 999px color-mix(in srgb, var(--accent,#f0952e) 35%, transparent); } to { box-shadow:inset 0 0 0 999px transparent; } }
    .fb-toasts { position:absolute; left:calc(8 * var(--u,1px)); right:calc(8 * var(--u,1px)); bottom:calc(8 * var(--u,1px)); display:grid; gap:calc(4 * var(--u,1px)); pointer-events:none; z-index:5; }
    .fb-toast { pointer-events:auto; display:flex; gap:calc(8 * var(--u,1px)); align-items:center; justify-content:space-between; background:var(--panel2,#272b2e); color:var(--fg,#e6e3de); border:1px solid var(--line,#3a4048); border-left:calc(3 * var(--u,1px)) solid var(--accent,#f0952e); padding:calc(5 * var(--u,1px)) calc(8 * var(--u,1px)); font-size:calc(12 * var(--u,1px)); box-shadow:0 calc(4 * var(--u,1px)) calc(12 * var(--u,1px)) rgba(0,0,0,.4); }
    .fb-toast.ok { border-left-color:var(--ok,#96c79c); } .fb-toast.bad { border-left-color:var(--bad,#db9393); } .fb-toast button { font:inherit; cursor:pointer; }
    .fb-sub { color:var(--muted,#9aa2ae); font-size:calc(11 * var(--u,1px)); font-weight:400; text-transform:none; letter-spacing:0; }
    .fb-ind > i { width:35% !important; animation:fb-ind 1.2s ease-in-out infinite alternate; } @keyframes fb-ind { from { margin-left:0; } to { margin-left:65%; } }
    .fb-slider { --u:1px; display:inline-flex; align-items:center; gap:6px; }
    .fb-track { position:relative; width:84px; height:16px; cursor:pointer; touch-action:none; outline:none; } .fb-track::before { content:""; position:absolute; left:0; right:0; top:7px; height:3px; background:var(--line,#3a4048); }
    .fb-thumb { position:absolute; top:2px; width:10px; height:12px; margin-left:-5px; background:var(--accent,#f0952e); border:1px solid var(--line,#3a4048); } .fb-track:focus-visible .fb-thumb { outline:2px solid var(--link,#87b1d7); outline-offset:1px; }
    .fb-read { min-width:36px; text-align:right; font-variant-numeric:tabular-nums; font-size:12px; }
    @media (prefers-reduced-motion: reduce) { .fb-busy::before, .fb-flash, .fb-ind > i { animation:none !important; } }`;

  // ---- feedback calls ----
  const jobs = new WeakMap();
  /** Progress of one job on the dock banner (the existing implementation draws the bar, %, rate and time left). */
  function progress(job, { done = 0, total = 0, label = "" } = {}) {
    let t0 = jobs.get(job); if (!t0) { t0 = Date.now(); jobs.set(job, t0); }
    const info = progressInfo({ done, total, startedAt: t0 });
    MSC.banner?.(String(label), { kind: "info", progress: info.known ? { done: info.done, total: info.total } : null, busy: !info.known, t0 });
    return info;
  }
  const finish = (job, text, kind = "ok") => { jobs.delete(job); MSC.banner?.(String(text), { kind }); };
  /** A button while its work runs: disabled, spinner, "Saving...", restored afterwards (also on error). */
  async function busy(btn, work, { label = "Working" } = {}) {
    if (!btn) return typeof work === "function" ? work() : work;
    const text = btn.textContent, was = btn.disabled; btn.disabled = true; btn.setAttribute("aria-busy", "true"); btn.classList.add("fb-busy"); btn.textContent = busyLabel(label);
    try { return await (typeof work === "function" ? work() : work); } finally { if (btn.textContent === busyLabel(label)) btn.textContent = text; btn.disabled = was; btn.removeAttribute("aria-busy"); btn.classList.remove("fb-busy"); }
  }
  /** A brief highlight on an element that changed or was added; it never moves the layout. */
  function flash(el) { if (!el) return; el.classList.remove("fb-flash"); void el.offsetWidth; el.classList.add("fb-flash"); setTimeout(() => el.classList.remove("fb-flash"), 1200); }
  let toastBox = null;
  /** A short message in the panel (aria-live polite), with an Undo when the action can be reversed. */
  function toast(text, { undo = null, kind = "ok", ms = 6000 } = {}) {
    if (!toastBox) { MSC.banner?.(String(text), { kind: kind === "bad" ? "bad" : "ok" }); return; }
    const d = document.createElement("div"); d.className = "fb-toast " + kind; const s = document.createElement("span"); s.textContent = text; d.append(s);
    const kill = () => d.remove();
    if (undo) { const b = document.createElement("button"); b.type = "button"; b.textContent = "Undo"; b.addEventListener("click", () => { try { undo(); } finally { kill(); } }); d.append(b); }
    toastBox.append(d); while (toastBox.children.length > 3) toastBox.firstChild.remove(); setTimeout(kill, undo ? Math.max(ms, 8000) : ms);
  }
  const setToastRoot = (el) => { toastBox = el; if (el) { el.className = "fb-toasts"; el.setAttribute("role", "status"); el.setAttribute("aria-live", "polite"); } };

  /** The scale slider: fixed pixel size (it does not scale while you drag), pointer capture, value from the track rectangle taken at drag start,
   *  the committed scale is applied on release (the readout shows the preview), keyboard and number box keep working. */
  function scaleSlider(mount, { anchorEl, onCommit } = {}) {
    const wrap = document.createElement("span"); wrap.className = "fb-slider"; wrap.title = "Size of everything the extension draws";
    const track = document.createElement("span"); track.className = "fb-track"; track.tabIndex = 0; track.setAttribute("role", "slider"); track.setAttribute("aria-label", "Interface size");
    track.setAttribute("aria-valuemin", String(SCALE_MIN)); track.setAttribute("aria-valuemax", String(SCALE_MAX));
    const thumb = document.createElement("i"); thumb.className = "fb-thumb"; track.append(thumb);
    const box = document.createElement("input"); box.type = "number"; box.min = String(SCALE_MIN); box.max = String(SCALE_MAX); box.step = "1"; box.style.width = "52px"; box.setAttribute("aria-label", "Interface size in percent");
    const pc = document.createElement("span"); pc.className = "fb-read"; pc.textContent = "%";
    wrap.append(track, box, pc); mount.append(wrap);
    const paint = (v) => { const r = (v - SCALE_MIN) / (SCALE_MAX - SCALE_MIN); thumb.style.left = (r * 100) + "%"; track.setAttribute("aria-valuenow", String(v)); track.setAttribute("aria-valuetext", v + " percent"); if (document.activeElement !== box && wrap.getRootNode().activeElement !== box) box.value = String(v); };
    let preview = null, rect = null, pid = null, kt = 0;
    const commit = (v) => { const p = uiScale.set(v, { anchorEl }); onCommit?.(p); };
    track.addEventListener("pointerdown", (e) => { if (e.button) return; rect = track.getBoundingClientRect(); pid = e.pointerId; try { track.setPointerCapture(pid); } catch { /* ignore */ } preview = valueFromPointer(e.clientX, rect); paint(preview); box.value = String(preview); e.preventDefault(); track.focus(); });
    track.addEventListener("pointermove", (e) => { if (pid == null || e.pointerId !== pid) return; preview = valueFromPointer(e.clientX, rect); paint(preview); box.value = String(preview); });
    const end = (e) => { if (pid == null || (e && e.pointerId !== pid)) return; try { track.releasePointerCapture(pid); } catch { /* ignore */ } pid = null; rect = null; if (preview != null) commit(preview); preview = null; };
    track.addEventListener("pointerup", end); track.addEventListener("pointercancel", () => { pid = null; rect = null; preview = null; paint(uiScale.percent()); });
    track.addEventListener("keydown", (e) => { const v = keyValue(uiScale.percent(), e.key, e.shiftKey); if (v == null) return; e.preventDefault(); paint(v); box.value = String(v); clearTimeout(kt); kt = setTimeout(() => commit(v), 150); });
    box.addEventListener("change", () => commit(box.value));
    track.addEventListener("wheel", (e) => { e.preventDefault(); const v = clampScale(uiScale.percent() + (e.deltaY < 0 ? 5 : -5)); paint(v); clearTimeout(kt); kt = setTimeout(() => commit(v), 150); }, { passive: false });
    uiScale.on((v) => { if (pid == null) paint(v); }); paint(uiScale.percent());
    return wrap;
  }

  const forget = (job) => { jobs.delete(job); MSC.hideBanner?.(); };
  const ui = { css, progress, finish, forget, busy, flash, toast, setToastRoot, scaleSlider, pure };
  Object.defineProperties(MSC, { uiScale: { get: () => uiScale, enumerable: true }, ui: { get: () => ui, enumerable: true } });
})();
