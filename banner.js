// MSClassic extension: the status line (the dock) and the start of everything on a page.
// Pages are never saved whole: each site part reads only the fields the hub needs and sends them to the matching hub route.
(() => {
  const MSC = globalThis.MSC;
  if (!MSC) return;   // core.js stopped early (a local app page): nothing to do here
  const { banner, log, startPassive } = MSC;
  // the panel and the job runner load when the page is idle (a second content script), so they are looked up when used
  const initPanel = (...a) => MSC.initPanel(...a);
  const runJobFromHash = (...a) => MSC.runJobFromHash(...a);
  const autoCard = () => MSC.autoCard?.();   // only the meowdb part has it

  // One place for everything the extension says: the dock.
  const tone = (t) => (t === "bad" ? "bad" : t === "ok" ? "ok" : "info");
  const statusBar = {
    show(text, pct, t) { if (pct != null) text = text + " " + Math.round(pct) + "%"; banner(String(text), { kind: tone(t) }); },
    log(text, bad) { log(bad ? "error" : "info", String(text)); },
    clear() { },
    idle(text, t = "ok") { banner(String(text), { kind: tone(t) }); },
    get busy() { return false; },
  };

  function startSiteFeatures() {
    runJobFromHash();
    startPassive();
    autoCard();
  }

  Object.defineProperties(MSC, { statusBar: { get: () => statusBar, enumerable: true } });

  // sites that run without the market panel read what they need in their own part (g2g.js, kerning.js, nexon.js, ...)
  // they get the panel (a status pane for their reader, see SITE_LAYOUT in core.js) but no jobs and no passive list reading
  const EXTRA_SITES = new Set(["kerning.gg", "www.g2g.com", "www.nexon.com", "classicrank.com"]);
  let waited = 0;
  const startAll = () => {
    if (MSC.siteLayout && !MSC.siteLayout.hasPanel) return;   // a host without a panel: no panel, jobs or passive reading is loaded there
    if (EXTRA_SITES.has(location.hostname)) {
      if (!MSC.initPanel && waited++ < 100) { setTimeout(startAll, 100); return; }
      if (MSC.siteLayout?.hasPanel) initPanel();
      return;
    }
    if (!(MSC.initPanel && MSC.runJobFromHash) && waited++ < 100) { setTimeout(startAll, 100); return; }   // panel.js and jobs.js come at document_idle
    startSiteFeatures(); initPanel();
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", startAll);
  else setTimeout(startAll, 0);   // after the site file of this page has loaded too
})();
