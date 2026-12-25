// Waits in a hidden tab: Chrome stretches page timers to a minute, so the service worker does the waiting.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..");
class CustomEvent { constructor(name, init) { this.type = name; this.detail = init && init.detail; } }

test("hidden tab: a wait is slept in the worker in pieces of at most 20 s, not on a page timer", async () => {
  const sent = [];
  const window = { addEventListener() {} };
  const ctx = {
    window, console, CustomEvent, Array, Uint8Array, JSON, URL, Set, Object, Math, Promise,
    setTimeout: () => {},   // a throttled page timer: never fires in this test
    crypto: { getRandomValues: (a) => a }, location: { hostname: "meowdb.com" },
    chrome: { runtime: { getManifest: () => ({ host_permissions: ["http://127.0.0.1:8770/*"], version: "1" }), sendMessage: async (m) => { sent.push(m); return { ok: true }; } } },
    document: { hidden: true, documentElement: { dataset: {} }, addEventListener() {}, dispatchEvent: () => true },
  };
  ctx.globalThis = ctx; window.window = window;
  try { vm.runInNewContext(readFileSync(join(dir, "core.js"), "utf8"), ctx); } catch { /* later parts need the browser */ }
  const done = await Promise.race([ctx.MSC.sleep(45000).then(() => true), new Promise((z) => setTimeout(() => z(false), 500))]);
  assert.equal(done, true);
  assert.deepEqual(sent.map((m) => [m.type, m.ms]), [["msc-sleep", 20000], ["msc-sleep", 20000], ["msc-sleep", 5000]]);
});
