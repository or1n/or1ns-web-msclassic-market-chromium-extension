// Background service worker. Two jobs:
//  1. Auto reload: every minute, ask the hub for this extension's build number. When the files on disk change,
//     the build changes and the extension reloads itself (Chrome does not do this for unpacked extensions).
//  2. Keeps the build number in storage, so a reload is only triggered by a real change.
const HUB = "http://127.0.0.1:8770";
const CHECK_MINUTES = 1;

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
const SITES = ["https://cozy.markets/*", "https://meowdb.com/*", "https://meso.watch/*", "http://127.0.0.1:8770/*"];
async function refreshTabs() {
  try { for (const t of await chrome.tabs.query({ url: SITES })) if (t.id != null && !t.discarded) chrome.tabs.reload(t.id).catch(() => {}); } catch { /* no tabs */ }
}
chrome.runtime.onInstalled.addListener((d) => { schedule(); checkBuild(); if (d.reason === "update") refreshTabs(); });
chrome.runtime.onStartup.addListener(() => { schedule(); checkBuild(); });
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === "build-check") checkBuild(); });

// The pages (cozy.markets and others) talk to the local hub THROUGH this worker: Chrome can block a public https page from
// calling 127.0.0.1 directly (local network access), but the extension itself is allowed.
// A finished job closes the tab it was opened in, so you land back on the page that asked for it.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!(msg && msg.type === "msc-close-tab" && sender.tab && sender.tab.id != null)) return;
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
  if (msg?.type !== "msc-keep-awake" || sender.tab?.id == null) return;
  chrome.tabs.update(sender.tab.id, { pinned: !!msg.on, autoDiscardable: !msg.on }).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (!msg || msg.type !== "msc-hub" || typeof msg.path !== "string" || !msg.path.startsWith("/api/")) return;
  (async () => {
    try {
      const r = await fetch(HUB + msg.path, { method: msg.method || "GET", headers: { "Content-Type": "application/json" }, body: msg.body !== undefined ? JSON.stringify(msg.body) : undefined, cache: "no-store" });
      let json = null; try { json = await r.json(); } catch { /* no body */ }
      send({ ok: r.ok, status: r.status, json });
    } catch (e) { send({ ok: false, status: 0, error: String(e) }); }
  })();
  return true;
});
