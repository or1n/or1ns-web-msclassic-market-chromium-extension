// G-6: the extension takes page data only from the secret-named DOM event, and only well-formed data for the page's own site.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..");
class CustomEvent { constructor(name, init) { this.type = name; this.detail = init && init.detail; } }
function load(hostname) {
  const listeners = {};
  const window = { addEventListener() {} };
  const ctx = {
    window, console, CustomEvent, Array, Uint8Array, JSON, URL, Set, Object,
    crypto: { getRandomValues: (a) => { for (let i = 0; i < a.length; i++) a[i] = (i * 37 + 11) & 255; return a; } },
    location: { hostname }, chrome: { runtime: { getManifest: () => ({ host_permissions: ["http://127.0.0.1:8770/*"], version: "1" }) } },
    document: { documentElement: { dataset: {} }, addEventListener: (n, f) => { listeners[n] = f; }, dispatchEvent: () => true },
  };
  ctx.globalThis = ctx; window.window = window;
  try { vm.runInNewContext(readFileSync(join(dir, "core.js"), "utf8"), ctx); } catch { /* later parts need the browser; the channel is built first */ }
  return { MSC: ctx.MSC, listeners };
}

test("data on the secret event reaches the handlers, same site only", () => {
  const { MSC, listeners } = load("meso.watch");
  const got = [];
  MSC.pageChannel.on((e) => got.push(e.data));
  const fire = (detail) => listeners["msc-" + MSC.pageChannel.nonce]({ detail });
  fire(JSON.stringify({ kind: "data", url: "https://meso.watch/api/x.json", json: { a: 1 } }));
  fire(JSON.stringify({ kind: "data", url: "https://data.meso.watch/x.json", json: [1] }));
  assert.equal(got.length, 2);
  fire(JSON.stringify({ kind: "data", url: "https://evil.example/x.json", json: { a: 1 } }));   // another site
  fire(JSON.stringify({ kind: "data", url: "http://meso.watch/x.json", json: { a: 1 } }));       // not https
  fire(JSON.stringify({ kind: "net", rec: {} }));                                                // not data
  fire(JSON.stringify({ kind: "data", url: "https://meso.watch/x", json: "text" }));             // json must be an object or list
  fire("not json"); fire({ kind: "data" }); fire(undefined);
  assert.equal(got.length, 2);
});
test("the secret is long and a forged window message has no way in", () => {
  const { MSC } = load("meowdb.com");
  assert.match(MSC.pageChannel.nonce, /^[0-9a-f]{32}$/);
  assert.equal(MSC.pageChannel.accept(JSON.stringify({ __mscdata: true, url: "https://meowdb.com/a", json: {} })), null);   // the old window.postMessage shape
});
