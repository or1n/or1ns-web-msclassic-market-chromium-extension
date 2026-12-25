// Background service worker. Two jobs:
//  1. Auto reload: every minute, ask the hub for this extension's build number. When the files on disk change,
//     the build changes and the extension reloads itself (Chrome does not do this for unpacked extensions).
//  2. Keeps the build number in storage, so a reload is only triggered by a real change.
// the hub's address lives in one place: manifest.json host_permissions (the MSClassic suite, port 8770)
const HUB = chrome.runtime.getManifest().host_permissions.find((h) => /^http:\/\/[^/]+:8770\/\*$/.test(h)).slice(0, -2);
// Every site this worker reads (meowdb's CDN, skill icons) goes at the speed the extension learned for that site (hub /api/pace),
// one request at a time per site, like the pages' own requests; each answer is reported so the pace keeps learning.
// ---- this device's write token: every write the worker sends to the hub carries it (X-Hub-Token). The hub issues it once per browser start to this
// extension only; it lives in chrome.storage.session (memory, gone when the browser closes), never in the pages. A revoked device is refused a new one.
let TOKEN = null, enrolling = null, tokenError = null;
async function deviceId() { const s = await chrome.storage.local.get("deviceId"); if (s.deviceId) return s.deviceId; const id = crypto.randomUUID(); await chrome.storage.local.set({ deviceId: id }); return id; }
async function hubToken(fresh = false) {
  if (!fresh) { if (TOKEN) return TOKEN; try { const s = await chrome.storage.session.get("hubToken"); if (s.hubToken) return (TOKEN = s.hubToken); } catch { /* no session storage */ } }
  enrolling ||= (async () => {
    try {
      const r = await fetch(`${HUB}/api/ext/token`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ device: await deviceId(), name: `Chrome extension ${chrome.runtime.getManifest().version}` }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.token) { TOKEN = j.token; tokenError = null; try { await chrome.storage.session.set({ hubToken: TOKEN }); } catch { /* memory only */ } return TOKEN; }
      tokenError = j.error || `HTTP ${r.status}`; return null;
    } catch (e) { tokenError = String(e); return null; } finally { enrolling = null; }
  })();
  return enrolling;
}
/** fetch to the hub: reads as they are, writes with the token (one new enrolment and one retry when the hub says 401). */
async function hubFetch(url, opts = {}) {
  const m = String(opts.method || "GET").toUpperCase(); if (m === "GET" || m === "HEAD") return fetch(url, opts);
  const go = async (fresh) => { const tok = await hubToken(fresh); return fetch(url, { ...opts, headers: { ...(opts.headers || {}), ...(tok ? { "X-Hub-Token": tok } : {}) } }); };
  let r = await go(false);
  if (r.status === 401) { TOKEN = null; try { await chrome.storage.session.remove("hubToken"); } catch { /* none */ } r = await go(true); }
  return r;
}
const PACES = {}, NEXT = {};
async function siteFetch(url, opts = {}) {
  const host = new URL(url).hostname;
  if (!PACES[host]) { try { PACES[host] = (await (await fetch(`${HUB}/api/pace?host=${encodeURIComponent(host)}`, { cache: "no-store" })).json()).pace; } catch { PACES[host] = { delay: 1000 }; } }
  await banReady;
  const wait = takeSlot(host, PACES[host].delay || 1000);
  if (wait) await new Promise((z) => setTimeout(z, wait));
  const report = async (kind, status, waitMs = 0) => { try { const j = await (await hubFetch(`${HUB}/api/pace`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ host, kind, status, wait_ms: waitMs }) })).json(); if (j?.pace) PACES[host] = j.pace; } catch { /* hub off: keep the last pace */ } };
  let r; try { r = await fetch(url, opts); } catch (e) { report("limit", "blocked", 300000); throw e; }
  const slow = r.status === 429 || r.status === 503 || r.status === 403, ra = Number(r.headers.get("retry-after"));
  report(slow ? "limit" : r.ok || (r.status >= 400 && r.status < 500) ? "ok" : "error", r.status, slow && ra > 0 ? ra * 1000 : 0);
  return r;
}
// One clock per site for every tab and this worker: two tabs scanning the same site share one pace instead of each going full speed
// (each tab used to keep its own, which doubled the speed and got cozy.markets to block us at ever slower gaps). A block seen by one
// tab holds every tab until it ends.
const BAN = {};
// kept in session storage too: the worker is stopped after 30 s idle and must not forget that a site blocked us
const banReady = (async () => { try { const s = await chrome.storage.session.get("ban"); for (const [host, until] of Object.entries(s.ban || {})) BAN[host] = Math.max(BAN[host] || 0, Number(until) || 0); } catch { /* memory only */ } })();
function takeSlot(host, delay) {
  const now = Date.now(), from = Math.max(now, NEXT[host] || 0, BAN[host] || 0);
  NEXT[host] = from + delay;
  return from - now;
}
// Only this extension's own pages and content scripts may message the worker.
const fromSelf = (sender) => sender?.id === chrome.runtime.id;
chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (!fromSelf(sender)) return;
  if (msg?.type === "msc-reload") { send({ ok: true }); setTimeout(() => chrome.runtime.reload(), 200); return; }   // D1: an old extension reloads itself on one click
  if (msg?.type === "msc-slot" && msg.host) { banReady.then(() => { const banned = (BAN[msg.host] || 0) > Date.now(); send({ wait: takeSlot(msg.host, Math.max(50, Number(msg.delay) || 1000)), banned }); }); return true; }
  if (msg?.type === "msc-token-state") { send({ ok: !!TOKEN, error: tokenError }); return; }
  if (msg?.type === "msc-ban" && msg.host) { banReady.then(async () => { BAN[msg.host] = Math.max(BAN[msg.host] || 0, Number(msg.until) || 0); try { await chrome.storage.session.set({ ban: { ...BAN } }); } catch { /* memory only */ } send({ ok: true }); }); return true; }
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
    const resp = await fetch(`${HUB}/api/extension/build`, { cache: "no-store" });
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

// After a reload the old page scripts in open tabs are cut off: reload those tabs so they run the new code at once.
const SITES = ["https://cozy.markets/*", "https://meowdb.com/*", "https://meso.watch/*", `${HUB}/*`];
async function refreshTabs() {
  try { for (const t of await chrome.tabs.query({ url: SITES })) if (t.id != null && !t.discarded) chrome.tabs.reload(t.id).catch(() => {}); } catch { /* no tabs */ }
}
chrome.runtime.onInstalled.addListener((d) => { schedule(); checkBuild(); badge(); if (d.reason === "update") refreshTabs(); });
chrome.runtime.onStartup.addListener(() => { schedule(); checkBuild(); badge(); });
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === "build-check") checkBuild(); });

// The pages (cozy.markets and others) talk to the local hub THROUGH this worker: Chrome can block a public https page from
// calling 127.0.0.1 directly (local network access), but the extension itself is allowed.
// A finished job closes the tab it was opened in, so you land back on the page that asked for it.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!(fromSelf(sender) && msg && msg.type === "msc-close-tab" && sender.tab && sender.tab.id != null)) return;
  // Close the job tab only when the page that asked is still open in ANOTHER tab (focus that one); otherwise this tab
  // was the asking page itself (it navigated here), so take it back to that page instead of closing it.
  const id = sender.tab.id, back = msg.back || "";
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
});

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
  GET: /^\/api\/(game\/status|alerts|data-gaps|extension\/build|need|site\/charts\/plan|items|items\/\d+|hunt-stats|prefs|jobs\/[\w-]+|ledger\/plan|crate-queue|pace|saved-filters|meso-prices|megaphone|source-state)(\?[^#]*)?$/,
  POST: /^\/api\/(game\/extract|catalog|ingest|item-detail|item-places|items\/relink|market-snapshot|meowdb\/api-capture|meowdb\/card|mesowatch\/item|mesowatch\/sold|mesowatch\/list|nexon\/post|ledger\/capture|ledger\/snapshot|site\/item-sources|site\/item-history|site\/deals|site\/shop|site\/pulse|site\/item-charts|mesowatch\/recent|price-points|rate-limits|sales|icons\/\d+|jobs\/[\w-]+|crate-queue|ext-log|pace|listing-flags|source-state)$/,
  POST_OTHER: /^\/api\/(classicrank\/page|external-ids|meso-prices|megaphone|megaphone\/feed)$/,   // classicrank.js, ids.js, g2g.js, kerning.js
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

// MSClassic's own item icons: meowdb serves the game's files on cdn.meowdb.com but refuses servers, so this worker (a browser)
// reads every icon the hub does not have yet and hands the bytes to the hub (data/icons/meowdb). MSClassic recoloured items
// (Warrior Potion is purple there), so these replace the GMS pictures. Runs one minute after the first start and then on the throttled schedule below (alarms).
async function hubLog(level, msg, data) {
  try { await hubFetch(`${HUB}/api/ext-log`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lines: [{ t: new Date().toISOString(), level, msg, host: "background", step: "icons", data }] }) }); } catch { /* hub off */ }
}
// Cheap by design (a day of the old version was 128 runs and 87 hub posts, most of them empty): a run happens only
//  - every 10 minutes (alarm "icon-batch"), 40 icons at a time (one hub request carries the whole batch),
//  - while no site tab is reading (a pinned job tab, or a request slot taken in the last 30 s),
//  - and not any more for the day after 3 runs in a row that kept nothing (hub error, empty list, or only icons meowdb does not have).
// A click on the toolbar button or the panel's "Get icons" skips these checks. One summary line per run goes to the hub log.
const ICON_BATCH = 40, ICON_EVERY_MIN = 10, ICON_MAX_EMPTY = 3, ICON_FORCE_BATCH = 120, ICON_MAX_BYTES = 64 * 1024;
const today = () => new Date().toDateString();
async function siteBusy() {
  const now = Date.now();
  for (const [host, t] of Object.entries(NEXT)) if (host !== "cdn.meowdb.com" && t > now - 30000) return true;   // a tab took a request slot lately
  try { if ((await chrome.tabs.query({ pinned: true, url: SITES })).length) return true; } catch { /* no tabs */ }   // a job tab is pinned while it runs
  return false;
}
const b64 = (b) => { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
let iconSyncRunning = false;
/** @param {boolean} [force] skip the busy and "stopped for today" checks (a click). @returns {Promise<{ ok: number, miss: number, fail: number, skipped?: string }>} */
async function syncMeowdbIcons(force = false) {
  if (iconSyncRunning) return { ok: 0, miss: 0, fail: 0, skipped: "running" };
  const sync = (await chrome.storage.local.get("iconSync")).iconSync || { empty: 0, stopDay: "" };
  if (!force) {
    const why = sync.stopDay === today() ? "stopped for today" : (await siteBusy()) ? "a site is being read" : "";
    if (why) return { ok: 0, miss: 0, fail: 0, skipped: why };   // no hub request at all
  }
  iconSyncRunning = true;
  const t0 = Date.now(); let ok = 0, miss = 0, fail = 0, gap = 120, left = 0, note = ""; const missIds = [], icons = [];
  try {
    const r = await fetch(`${HUB}/api/icons/meowdb-needed`, { cache: "no-store" });
    if (!r.ok) note = `hub said ${r.status}`;
    else {
      const J = await r.json(), all = J.ids || []; left = all.length;
      if (!left) { chrome.alarms.clear("icon-batch"); note = "none left"; }
      else {
        chrome.alarms.create("icon-batch", { periodInMinutes: ICON_EVERY_MIN });
        for (const id of all.slice(0, force ? ICON_FORCE_BATCH : ICON_BATCH)) {
          let resp;
          try { resp = await siteFetch(`https://cdn.meowdb.com/icons/${id}.png?v=2`, { cache: "no-store" }); } catch (e) { fail++; note ||= `no answer (${e.message})`; gap = Math.min(5000, gap * 2); await new Promise((z) => setTimeout(z, gap)); continue; }
          if (resp.status === 429 || resp.status === 403 || resp.status === 503) { fail++; note ||= `cdn said ${resp.status}`; break; }   // the pace learns; the next run (10 min later) tries again
          if (!resp.ok) { miss++; missIds.push(id); continue; }
          const b = new Uint8Array(await resp.arrayBuffer());
          if (!(b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) || b.length > ICON_MAX_BYTES) { miss++; missIds.push(id); continue; }   // an error page, or too big for the hub
          icons.push({ id, data_base64: b64(b) });
        }
        // the hub takes up to 40 icons and the ids meowdb does not have in one request
        for (let i = 0; i < Math.max(1, Math.ceil(icons.length / 40)); i++) {
          const chunk = icons.slice(i * 40, i * 40 + 40), body = { icons: chunk, ...(i === 0 && missIds.length ? { miss: missIds } : {}) };
          if (!chunk.length && !body.miss) break;
          const p = await hubFetch(`${HUB}/api/icons/meowdb-bulk`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
          const j = p?.ok ? await p.json().catch(() => null) : null;
          if (j) { ok += j.saved || 0; fail += (j.refused || []).length; } else fail += chunk.length;
        }
      }
    }
  } catch (e) { note ||= `stopped (${e.message})`; }
  finally {
    iconSyncRunning = false;
    // 3 runs in a row that kept nothing: no more runs today (a click or tomorrow's first run tries again)
    sync.empty = ok > 0 ? 0 : sync.empty + 1;
    if (!force && sync.empty >= ICON_MAX_EMPTY) { sync.stopDay = today(); sync.empty = 0; chrome.alarms.clear("icon-batch"); note += (note ? "; " : "") + "stopped for today"; }
    await chrome.storage.local.set({ iconSync: sync });
    await hubLog("info", `icons: ${ok} kept, ${miss} not on meowdb, ${fail} failed, ${Math.max(0, left - ok - miss)} left, ${Math.round((Date.now() - t0) / 1000)} s${note ? ` (${note})` : ""}`);
  }
  return { ok, miss, fail };
}
// Skill icons (Maple Watch, MWatch, skill builds) from meowdb.com, kept in the hub so every app and MWatch can draw them.
let skillSyncRunning = false;
const SKILL_FAIL_KEY = "skillFail", HOUR = 3600000;
/** The next mark of a skill icon that failed: 2 h, 4 h, 8 h ... at most 7 days. */
const skillBackoff = (mark, now) => { const n = (mark?.n || 0) + 1; return { n, until: now + Math.min(168, 2 ** n) * HOUR }; };
async function syncSkillIcons() {
  if (skillSyncRunning) return; skillSyncRunning = true; let ok = 0, fail = 0;
  try {
    const r = await fetch(`${HUB}/api/icons/skills-needed`, { cache: "no-store" }); if (!r.ok) return;
    const all = (await r.json()).items || []; if (!all.length) return;
    const marks = (await chrome.storage.local.get(SKILL_FAIL_KEY))[SKILL_FAIL_KEY] || {};
    const list = all.filter((x) => !(marks[x.id]?.until > Date.now())); if (!list.length) return;
    await hubLog("info", `skill icons: ${list.length} to read from meowdb.com`);
    for (const { id, url } of list) {
      const missed = async () => { fail++; marks[id] = skillBackoff(marks[id], Date.now()); await chrome.storage.local.set({ [SKILL_FAIL_KEY]: marks }); };
      try { const resp = await siteFetch(url, { cache: "no-store" }); if (!resp.ok) { await missed(); continue; } const b = new Uint8Array(await resp.arrayBuffer()); if (!(b[0] === 0x89 && b[1] === 0x50)) { await missed(); continue; }
        let s = ""; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
        const p = await hubFetch(`${HUB}/api/icons/skill/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ data_base64: btoa(s) }) }); if (p.ok) { ok++; if (marks[id]) { delete marks[id]; await chrome.storage.local.set({ [SKILL_FAIL_KEY]: marks }); } } else fail++;
      } catch { await missed(); }
    }
  } catch (e) { await hubLog("error", `skill icons: stopped (${e.message})`); }
  finally { skillSyncRunning = false; if (ok || fail) await hubLog("info", `skill icons: ${ok} kept, ${fail} failed`); }
}
// creating an alarm again replaces it, and this worker restarts every few minutes: only a missing one is created
(async () => { try { if (!(await chrome.alarms.get("icon-sync"))) chrome.alarms.create("icon-sync", { delayInMinutes: 1, periodInMinutes: 360 }); } catch { /* the next start tries again */ } })();
chrome.alarms.onAlarm.addListener(async (a) => { if (a.name !== "icon-sync" && a.name !== "icon-batch") return; if (a.name === "icon-sync") await syncSkillIcons(); await syncMeowdbIcons(false); badge(); });
chrome.runtime.onMessage.addListener((msg, sender) => { if (fromSelf(sender) && msg?.type === "msc-sync-icons") { syncSkillIcons(); syncMeowdbIcons(true); } });
// One click on the extension's toolbar button fetches every missing picture now (skills first, then items); the badge counts down what is left.
async function iconsLeft() { try { const [a, b] = await Promise.all([fetch(`${HUB}/api/icons/skills-needed`, { cache: "no-store" }).then((r) => r.json()), fetch(`${HUB}/api/icons/meowdb-needed`, { cache: "no-store" }).then((r) => r.json())]); return (a.items || []).length + (b.ids || []).length; } catch { return null; } }
async function badge() { const n = await iconsLeft(); chrome.action.setBadgeBackgroundColor({ color: n ? "#2e5fa8" : "#2a8a3a" }); chrome.action.setBadgeText({ text: n == null ? "hub?" : n ? (n > 999 ? Math.round(n / 1000) + "k" : String(n)) : "ok" }); chrome.action.setTitle({ title: n == null ? "MSClassic: the hub is not running" : n ? `MSClassic: click to fetch ${n} missing icons` : "MSClassic: all icons saved" }); return n; }
let gettingAll = false;
async function getAllIcons() {
  if (gettingAll) return; gettingAll = true; chrome.action.setBadgeText({ text: "..." }); const tick = setInterval(badge, 4000);
  try { await syncSkillIcons(); for (let i = 0; i < 200 && (await iconsLeft()); i++) { const r = await syncMeowdbIcons(true); if (!r.ok && !r.miss) break; } } finally { gettingAll = false; clearInterval(tick); badge(); }
}
chrome.action.onClicked.addListener(getAllIcons);
// the panel's "Get icons" button: start it, or ask how many are left
chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (!fromSelf(sender)) return;
  if (msg?.type === "msc-get-icons") { getAllIcons(); send({ ok: true }); return; }
  if (msg?.type === "msc-icons-left") { iconsLeft().then((n) => send({ n, running: gettingAll })); return true; }
});
