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

chrome.runtime.onInstalled.addListener(() => { schedule(); checkBuild(); });
chrome.runtime.onStartup.addListener(() => { schedule(); checkBuild(); });
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === "build-check") checkBuild(); });
