// The meso.watch API job (site-mesowatch.js) and cozy.markets ids (site-cozy.js), with the site and the hub faked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..");
function load(file, MSC, hostname) {
  const ctx = { MSC, console, Date, Math, JSON, Object, Array, Map, Set, String, URL, URLSearchParams, Promise, encodeURIComponent, location: { hostname, origin: "https://" + hostname }, document: { hidden: false }, setTimeout: () => 0, setInterval: () => 0 };
  ctx.globalThis = ctx;
  vm.runInNewContext(readFileSync(join(dir, file), "utf8"), ctx);
  return MSC;
}
const store = () => { const kept = {}; return { kept, getKey: async (k, d) => kept[k] ?? d, setKey: async (k, v) => { kept[k] = v; } }; };
const res = (status, body) => ({ status, ok: status < 300, json: async () => body });

test("meso.watch job: only /api/v1, only what the hub knows and needs, checked by game id, with attribution", async () => {
  const asked = [], sent = [];
  const api = (slug, id) => ({ id, slug, market: { typical: 1200, trend7d: -3, snapshotAt: "2026-12-25T12:00:00.000Z" }, url: "https://meso.watch/item/" + slug });
  const MSC = load("site-mesowatch.js", {
    ...store(), clean: (s) => String(s ?? "").trim(), parseMesos: () => null, pageChannel: { on() {} },
    needOrder: async (_s, ids) => ids, polled() {},
    getHub: async () => ({ items: [{ id: 7, name: "Steely Throwing Knives", game_id: 2070005 }, { id: 8, name: "Fresh", game_id: 1 }, { id: 9, name: "Gone", game_id: 2 }] }),
    marks: async () => new Map([["1", { ts: new Date().toISOString() }]]),
    siteFetch: async (path) => { asked.push(path); return path === "/api/v1/item/steely-throwing-knives" ? res(200, api("steely-throwing-knives", "basil:02070005")) : path.startsWith("/api/v1/search") ? res(200, { results: [] }) : res(404, {}); },
    sendToHub: async (path, body) => { sent.push([path, body]); return {}; },
  }, "meso.watch");
  const tracker = { todo: (x) => x, mark: async () => {}, commit: async () => {} };
  const run = () => MSC.mesoApiScan([2070005, 1, 2, 3], { progress() {}, checkpoint: async () => false, tracker });
  const r = await run();
  assert.ok(asked.every((p) => p.startsWith("/api/v1/")), asked.join());
  assert.deepEqual([r.count, r.not_due, sent.length], [1, 2, 1]);
  assert.deepEqual([sent[0][0], sent[0][1].points[0].id, sent[0][1].points[0].usual], ["/api/price-points", 7, 1200]);
  assert.match(sent[0][1].context.attribution, /MesoWatch/);
  const before = asked.length; await run();
  assert.ok(!asked.slice(before).some((p) => p.includes("gone")), "an item the API lacks is not asked again this week");
});

test("cozy.markets: the hub's own numbers are never put in the address, and a missing item is asked about once", async () => {
  const asked = [];
  const MSC = load("site-cozy.js", {
    ...store(), MAX_PAGES: 5, WINDOW_SECONDS: 60, checkpoint: async () => false, log() {}, step: (_n, f) => f(), sendToHub: async () => ({}),
    getHub: async () => ({ item: { name: "Nothing Like It" } }),
    getJson: async (url) => { asked.push(url); if (url.startsWith("/api/items?")) return { rows: [] }; throw new Error(url + ": HTTP 404"); },
    pure: {},
  }, "cozy.markets");
  assert.equal(await MSC.captureHistory(105502015), 0);
  assert.ok(!asked.some((u) => u.startsWith("/api/items/")), asked.join());
  const n = asked.length;
  assert.equal(await MSC.captureHistory(105502015), 0);
  assert.equal(asked.length, n, "no second search");
  assert.equal(await MSC.captureHistory(4321), 0);   // a real-looking id that answers 404
  const m = asked.length;
  await MSC.captureHistory(4321);
  assert.equal(asked.length, m, "a 404 is not asked again");
});

test("cozy.markets: after page 1 the other pages are asked for together, and the rows keep page order", async () => {
  let live = 0, most = 0;
  const MSC = load("site-cozy.js", {
    ...store(), MAX_PAGES: 5, WINDOW_SECONDS: 60, ctl: {}, checkpoint: async () => false, log() {}, step: (_n, f) => f(), sendToHub: async () => ({}),
    need: async () => ({ skip: () => true }), shape: (_n, rows) => rows, getHub: async () => ({}), pure: {},
    pool: async (items, size, worker) => { let i = 0; await Promise.all(Array.from({ length: size }, async () => { while (i < items.length) await worker(items[i++]); })); },
    getJson: async (url) => {
      const page = Number(new URL(url, "https://cozy.markets").searchParams.get("page"));
      most = Math.max(most, ++live);
      await new Promise((r) => setTimeout(r, (6 - page) * 3));   // later pages answer first
      live--;
      return { pages: 5, rows: [{ id: page, price: page }] };
    },
  }, "cozy.markets");
  const list = await MSC.listItems({ cat: "Use" });
  assert.deepEqual([...list.map((r) => r.id)], [1, 2, 3, 4, 5]);
  assert.ok(most >= 4, `list pages in flight at once: ${most}`);
  most = 0;
  const rows = await MSC.captureListings(9, () => {}, 60, 5);
  assert.deepEqual([...rows.map((r) => r.price)], [1, 2, 3, 4, 5]);
  assert.ok(most >= 4, `listing pages in flight at once: ${most}`);
});
