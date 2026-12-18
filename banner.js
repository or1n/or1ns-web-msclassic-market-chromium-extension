// MSClassic extension: browse and learn (every page you open is read and saved, walks, expand all) and the start of everything.
(() => {
  const MSC = globalThis.MSC;
  if (!MSC) return;   // core.js stopped early (a local app page): nothing to do here
  const {
    NET_KEY, banner, getKey, log, sendToHub, setKey,
    siteFetch, sleep, startPassive,
  } = MSC;
  // the panel and the job runner load when the page is idle (a second content script), so they are looked up when used
  const initPanel = (...a) => MSC.initPanel(...a);
  const runJobFromHash = (...a) => MSC.runJobFromHash(...a);
  // parts that load later (or only on their own site): called through MSC when they run
  const autoCard = () => MSC.autoCard?.();   // only meowdb.js has it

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
      const net = await getKey(NET_KEY, MSC.netBuffer);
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
      if (grabbing || MSC.jobBanner || /msc-job=/.test(location.hash)) return;   // a batch job reads the site's API: the page itself was read once already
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


  // what the other parts use
  Object.defineProperties(MSC, {
    statusBar: { get: () => statusBar, enumerable: true },
    grabPage: { get: () => grabPage, enumerable: true },
    startWalk: { get: () => startWalk, enumerable: true },
    stopWalk: { get: () => stopWalk, enumerable: true },
  });

  const EXTRA_SITES = new Set(["kerning.gg", "msclassicfashion.com", "www.g2g.com", "www.nexon.com"]);   // read and saved like the main sites, without the market panel
  let waited = 0;
  const startAll = () => {
    if (EXTRA_SITES.has(location.hostname)) { startAutoCapture(); return; }
    if (!(MSC.initPanel && MSC.runJobFromHash) && waited++ < 100) { setTimeout(startAll, 100); return; }   // panel.js and jobs.js come at document_idle
    startSiteFeatures(); initPanel();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startAll);
  else setTimeout(startAll, 0);   // after the site file of this page has loaded too
})();
