// Background service worker. Two jobs:
//  1. Auto reload: every minute, ask the hub for this extension's build number. When the files on disk change,
//     the build changes and the extension reloads itself (Chrome does not do this for unpacked extensions).
//  2. Keeps the build number in storage, so a reload is only triggered by a real change.
importScripts("hub-find.js", "pacer.js", "gate.js", "outbox.js");
// The hub's address: port 8770, or the port the user moved it to (hub-find.js). HUB follows it.
const DEFAULT_HUB = chrome.runtime.getManifest().host_permissions.find((h) => /^http:\/\/127\.0\.0\.1:\d+\/\*$/.test(h)).slice(0, -2);   // the default port lives in one place: manifest.json
const hubFinder = globalThis.MSCHub.create({ defaultOrigin: DEFAULT_HUB, store: chrome.storage.local, fetcher: (url) => fetch(url, { cache: "no-store", signal: AbortSignal.timeout(4000) }) });
let HUB = hubFinder.origin();
hubFinder.ready.then(() => { HUB = hubFinder.origin(); });
// Every site this worker reads goes at the speed the extension learned for that site (hub /api/pace),
// one request at a time per site, like the pages' own requests; each answer is reported so the pace keeps learning.
// ---- this device's write token: every write the worker sends to the hub carries it (X-Hub-Token). The hub issues it once per browser start to this
// extension only; it lives in chrome.storage.session (memory, gone when the browser closes), never in the pages. A revoked device is refused a new one.
let TOKEN = null, enrolling = null, tokenError = null;
async function deviceId() { const s = await chrome.storage.local.get("deviceId"); if (s.deviceId) return s.deviceId; const id = crypto.randomUUID(); await chrome.storage.local.set({ deviceId: id }); return id; }
async function hubToken(fresh = false) {
  if (!fresh) { if (TOKEN) return TOKEN; try { const s = await chrome.storage.session.get("hubToken"); if (s.hubToken) return (TOKEN = s.hubToken); } catch { /* no session storage */ } }
  enrolling ||= (async () => {
    try {
      const r = await hubTimed(`${HUB}/api/ext/token`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ device: await deviceId(), name: `Chrome extension ${chrome.runtime.getManifest().version}` }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.token) { TOKEN = j.token; tokenError = null; try { await chrome.storage.session.set({ hubToken: TOKEN }); } catch { /* memory only */ } return TOKEN; }
      tokenError = j.error || `HTTP ${r.status}`; return null;
    } catch (e) { tokenError = String(e); return null; } finally { enrolling = null; }
  })();
  return enrolling;
}
// a hub call that never answers must not outlive the worker (Chrome kills it after 30 s)
const hubTimed = async (url, opts = {}) => { await hubFinder.ready; return fetch(hubFinder.at(url), { ...opts, signal: AbortSignal.timeout(25000) }); };
/** fetch to the hub: reads as they are, writes with the token (one new enrolment and one retry when the hub says 401). */
async function hubFetch(url, opts = {}) {
  const m = String(opts.method || "GET").toUpperCase(); if (m === "GET" || m === "HEAD") return hubTimed(url, opts);
  const go = async (fresh) => { const tok = await hubToken(fresh); return hubTimed(url, { ...opts, headers: { ...(opts.headers || {}), ...(tok ? { "X-Hub-Token": tok } : {}) } }); };
  let r = await go(false);
  if (r.status === 401) { TOKEN = null; try { await chrome.storage.session.remove("hubToken"); } catch { /* none */ } r = await go(true); }
  return r;
}
// ---- one gate for every request to a site, every tab and this worker (gate.js): shared pace, priorities, cool-downs that survive a restart ----
const gate = globalThis.MSCGate.create({
  hubPost: async (path, body) => (await hubFetch(HUB + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json(),
});
// ---- captures wait here while the hub is off (outbox.js) ----
const outbox = globalThis.MSCOutbox.create({
  store: globalThis.MSC_OUTBOX_STORE || globalThis.MSCOutbox.idbStore(),   // tests give a store in memory
  send: async (path, body, key) => {
    const r = await hubFetch(HUB + path, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body, cache: "no-store" });
    let json = null; try { json = await r.json(); } catch { /* no body */ }
    return { status: r.status, json };
  },
  wake: (on) => { if (on) chrome.alarms.create("outbox", { delayInMinutes: 0.5, periodInMinutes: 1 }); else chrome.alarms.clear("outbox"); },
});
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "outbox") outbox.drain(); });
outbox.drain().catch(() => {});

// Only this extension's own pages and content scripts may message the worker.
const fromSelf = (sender) => sender?.id === chrome.runtime.id;
chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (!fromSelf(sender)) return;
  if (msg?.type === "msc-reload") { send({ ok: true }); setTimeout(() => chrome.runtime.reload(), 200); return; }   // D1: an old extension reloads itself on one click
  if ((msg?.type === "msc-slot" || msg?.type === "msc-done") && typeof msg.host === "string") {
    if (!globalThis.MSCGate.hostAllowed(sender.url, msg.host)) { send({ error: "not this page's site" }); return; }
    const run = msg.type === "msc-slot" ? gate.slot(msg.host, Math.max(0, Math.min(2, Number(msg.cls) || 0)), String(msg.path || "").slice(0, 200)) : gate.done(msg.host, String(msg.lease), msg.answer || {});
    run.then(send, (e) => send({ error: String(e) }));
    return true;
  }
  if (msg?.type === "msc-sleep") { setTimeout(() => send({ ok: true }), Math.max(0, Math.min(20000, Number(msg.ms) || 0))); return true; }   // a hidden page's wait
  if (msg?.type === "msc-token-state") { send({ ok: !!TOKEN, error: tokenError }); return; }
});
// A scan or job holds off the automatic reload: its tab says so every 30 s ("msc-busy"); a mark older than 3 minutes (a closed or reloaded tab) no longer counts.
const BUSY_MS = 3 * 60000;
let busyQueue = Promise.resolve();
const busyTabs = async () => { try { return (await chrome.storage.session.get("busy")).busy || {}; } catch { return {}; } };
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!fromSelf(sender) || msg?.type !== "msc-busy" || sender.tab?.id == null) return;
  busyQueue = busyQueue.then(async () => { const busy = await busyTabs(); if (msg.on) busy[sender.tab.id] = Date.now(); else delete busy[sender.tab.id]; try { await chrome.storage.session.set({ busy }); } catch { /* memory only */ } });
});
async function scanRunning() {
  await busyQueue;
  for (const [id, at] of Object.entries(await busyTabs())) {
    if (Date.now() - at > BUSY_MS) continue;
    try { await chrome.tabs.get(Number(id)); return true; } catch { /* the tab is closed */ }
  }
  return false;
}
const CHECK_MINUTES = 2;   // was 1: the build check only matters while developing, and each one is a hub request

async function checkBuild() {
  try {
    const resp = await hubTimed(`${HUB}/api/extension/build`, { cache: "no-store" });
    if (!resp.ok) return;
    const info = await resp.json();
    const got = await chrome.storage.local.get("build");
    if (!got.build) {
      await chrome.storage.local.set({ build: info.build });
      return;
    }
    if (got.build !== info.build) {
      if (await scanRunning()) return;   // a reload would cut the running scan or job: the next check tries again
      await chrome.storage.local.set({ build: info.build, lastReload: Date.now(), lastVersion: info.version });
      chrome.runtime.reload();
    }
  } catch {
    // The hub is not running: nothing to do until it starts.
  }
}

function schedule() {
  chrome.alarms.create("build-check", { periodInMinutes: CHECK_MINUTES });
}

// a lost alarm would stay lost: looked for at every worker start, not only on install
(async () => { try { if (!(await chrome.alarms.get("build-check"))) schedule(); } catch { /* the next start tries again */ } })();

// After a reload the old page scripts in open tabs are cut off: reload those tabs so they run the new code at once.
const SITES = ["https://cozy.markets/*", "https://meowdb.com/*", "https://meso.watch/*"];
async function refreshTabs() {
  try { await hubFinder.ready; HUB = hubFinder.origin(); for (const t of await chrome.tabs.query({ url: [...SITES, `${HUB}/*`] })) if (t.id != null && !t.discarded) chrome.tabs.reload(t.id).catch(() => {}); } catch { /* no tabs */ }
}
chrome.runtime.onInstalled.addListener((d) => { schedule(); checkBuild(); if (d.reason === "update") refreshTabs(); });
chrome.runtime.onStartup.addListener(() => { schedule(); checkBuild(); });
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === "build-check") { checkBuild(); sweepRules().catch(() => {}); } });

// The pages (cozy.markets and others) talk to the local hub THROUGH this worker: Chrome can block a public https page from
// calling 127.0.0.1 directly (local network access), but the extension itself is allowed.
// A page on this PC was opened: when the hub is not where it was, look there. A new hub needs a new write token.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!(fromSelf(sender) && msg && msg.type === "msc-local-page" && sender.tab)) return;
  hubFinder.seen(String(sender.url || "")).then(async (moved) => {
    if (!moved) return;
    HUB = hubFinder.origin(); TOKEN = null;
    try { await chrome.storage.session.remove("hubToken"); } catch { /* none */ }
  }).catch(() => { /* the next page tries again */ });
});

// A finished job closes the tab it was opened in, so you land back on the page that asked for it.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!(fromSelf(sender) && msg && msg.type === "msc-close-tab" && sender.tab && sender.tab.id != null)) return;
  // Close the job tab only when the page that asked is still open in ANOTHER tab (focus that one); otherwise this tab
  // was the asking page itself (it navigated here), so take it back to that page instead of closing it.
  const id = sender.tab.id, back = [HUB, HUB.replace("127.0.0.1", "localhost")].some((o) => String(msg.back || "").startsWith(o + "/")) ? msg.back : "";   // only ever back to the hub's own pages
  (async () => {
    const base = back.split("#")[0];
    const all = base ? await chrome.tabs.query({}) : [];
    const other = all.find((t) => t.id !== id && t.url && t.url.split("#")[0] === base) || (sender.tab.openerTabId != null ? all.find((t) => t.id === sender.tab.openerTabId) : null);
    if (other) { await chrome.tabs.update(other.id, { active: true }).catch(() => {}); await chrome.tabs.remove(id).catch(() => {}); }
    else if (back) await chrome.tabs.update(id, { url: back }).catch(() => {});
  })();
});

// While a job runs its tab is pinned and kept from being discarded: tab suspenders and Chrome's memory saver leave pinned tabs alone,
// so a long job keeps going in the background. Unpinned again when the job ends.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!fromSelf(sender) || msg?.type !== "msc-keep-awake" || sender.tab?.id == null) return;
  chrome.tabs.update(sender.tab.id, { pinned: !!msg.on, autoDiscardable: !msg.on }).catch(() => {});
  lighten(sender.tab.id, !!msg.on);
});

// A job tab reads data only: its pictures, fonts and video are not loaded. One session rule per job tab (rule id = tab id), taken away when
// the job ends or the tab closes; other tabs, and the same site browsed normally, are never touched.
function lighten(tabId, on) {
  const rules = chrome.declarativeNetRequest;
  if (!rules?.updateSessionRules) return;
  const add = on ? [{ id: tabId, priority: 1, action: { type: "block" }, condition: { tabIds: [tabId], resourceTypes: ["image", "font", "media"] } }] : [];
  rules.updateSessionRules({ removeRuleIds: [tabId], addRules: add }).catch((e) => console.warn("block rule not set", e));
}
chrome.tabs.onUpdated?.addListener((tabId, info) => { if (info.status === "loading" && /#msc-job=[0-9a-f]{10}/.test(info.url || "")) lighten(tabId, true); });
chrome.tabs.onRemoved?.addListener((tabId) => lighten(tabId, false));
/** Rules whose tab has not said it is busy for a while (a job that died) are removed. */
async function sweepRules() {
  if (!chrome.declarativeNetRequest?.getSessionRules) return;
  const busy = await busyTabs();
  for (const r of await chrome.declarativeNetRequest.getSessionRules()) if (!(Date.now() - (busy[r.id] || 0) < BUSY_MS)) lighten(r.id, false);
}

// The dock's style sheet (console.css): a content script cannot read an extension file that is not web accessible, so the worker reads it (only this one file)
// and the page adopts it as a constructed stylesheet.
chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (!msg || msg.type !== "msc-css" || sender.id !== chrome.runtime.id) return;
  if (msg.name !== "console.css") { send({ css: null }); return; }
  fetch(chrome.runtime.getURL("console.css")).then((r) => r.text()).then((css) => send({ css }), () => send({ css: null }));
  return true;
});

// The hub relay forwards only what the content scripts really send: these paths and methods, from this extension, with a size cap.
const RELAY = {
  PUT: /^\/api\/saved-filters(\?[^#]*)?$/,   // the Hunt tab's saved filters, shared with Sin Builder and Market
  GET: /^\/api\/(listings-base|game\/status|alerts|data-gaps|extension\/build|need|site\/charts\/plan|items|items\/\d+|hunt-stats|prefs|jobs\/[\w-]+|ledger\/plan|crate-queue|saved-filters|meso-prices|megaphone|source-state)(\?[^#]*)?$/,
  POST: /^\/api\/(game\/extract|catalog|ingest|item-detail|item-places|items\/relink|market-snapshot|meowdb\/api-capture|meowdb\/card|mesowatch\/item|mesowatch\/sold|mesowatch\/list|nexon\/post|ledger\/capture|ledger\/snapshot|site\/item-sources|site\/item-history|site\/deals|site\/shop|site\/pulse|site\/item-charts|mesowatch\/recent|price-points|sales|icons\/\d+|jobs\/[\w-]+|crate-queue|ext-log|item-poll|listing-flags|source-state)$/,
  POST_OTHER: /^\/api\/(jobs\/[\w-]+\/claim|jobs\/[\w-]+\/heartbeat|jobs\/[\w-]+\/requeue|classicrank\/page|external-ids|meso-prices|megaphone|megaphone\/feed)$/,   // classicrank.js, ids.js, g2g.js, kerning.js
};
// both halves keep their own ^ and $: a path must be one of the listed routes as a whole
RELAY.POST = new RegExp(RELAY.POST.source + "|" + RELAY.POST_OTHER.source);
delete RELAY.POST_OTHER;
const RELAY_MAX_BYTES = 8 * 1024 * 1024;
// no "..", encoded dot or backslash before the query: fetch would resolve them to another route
const plainPath = (p) => !/\.\.|%2e|\\/i.test(p.split("?")[0]);
const relayAllowed = (msg, sender) => sender.id === chrome.runtime.id && typeof msg.path === "string" && msg.path.length <= 2048 && plainPath(msg.path)
  && RELAY[msg.method || "GET"]?.test(msg.path) === true && !((msg.method || "GET") === "GET" && msg.body !== undefined);

chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (!msg || msg.type !== "msc-hub") return;
  if (!relayAllowed(msg, sender)) { send({ ok: false, status: 403, error: "not an allowed hub call" }); return; }
  if ((msg.method || "GET") === "POST" && globalThis.MSCOutbox.CAPTURE.test(msg.path)) {
    if (JSON.stringify(msg.body ?? null).length > 32e6) { send({ ok: false, status: 413, error: "body too large" }); return; }
    outbox.post(msg.path, msg.body).then(send, (e) => send({ ok: false, status: 0, error: String(e) }));
    return true;
  }
  const body = msg.body !== undefined ? JSON.stringify(msg.body) : undefined;
  if (body && body.length > RELAY_MAX_BYTES) { send({ ok: false, status: 413, error: "body too large" }); return; }
  (async () => {
    try {
      const r = await hubFetch(HUB + msg.path, { method: msg.method || "GET", headers: { "Content-Type": "application/json" }, body, cache: "no-store" });
      let json = null; try { json = await r.json(); } catch { /* no body */ }
      send({ ok: r.ok, status: r.status, json });
    } catch (e) { send({ ok: false, status: 0, error: String(e) }); }
  })();
  return true;
});
