// Audit fixes of 2026-12-25: the worker's relay and timers, and the pure rules of the content scripts. No browser needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (f) => readFileSync(join(dir, f), "utf8");
const plain = (x) => JSON.parse(JSON.stringify(x));
const tick = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 20; i++) await tick(); };

// ---- background.js in a sandbox ----
const memStore = () => { const q = { queue: [], dead: [] }; let n = 0; return { q, add: async (s, e) => { q[s].push({ ...e, n: ++n }); }, first: async (s) => (q[s][0] ? { ...q[s][0] } : null), put: async (s, e) => { q[s] = q[s].map((x) => (x.n === e.n ? { ...e } : x)); }, del: async (s, k) => { q[s] = q[s].filter((x) => x.n !== k); }, count: async (s) => q[s].length, bytes: async (s) => q[s].reduce((a, e) => a + e.bytes, 0) }; };
function worker({ alarms = {}, session = {}, local = {}, hub = () => ({}) } = {}) {
  const on = { message: [], alarm: [] }, calls = { fetch: [], created: [], reload: 0 };
  const area = (data) => ({ get: async (k) => (k in data ? { [k]: data[k] } : {}), set: async (o) => { Object.assign(data, plain(o)); }, remove: async (k) => { delete data[k]; } });
  const event = () => ({ addListener() {} });
  const chrome = {
    runtime: { id: "me", getManifest: () => JSON.parse(src("manifest.json")), onMessage: { addListener: (f) => on.message.push(f) }, onInstalled: event(), onStartup: event(), reload: () => { calls.reload++; }, getURL: (p) => p },
    storage: { local: area(local), session: area(session) },
    alarms: { get: async (n) => alarms[n], create: (n, o) => { calls.created.push(n); alarms[n] = o; }, clear() {}, onAlarm: { addListener: (f) => on.alarm.push(f) } },
    tabs: { query: async () => [], get: async (id) => ({ id }), reload: async () => {}, update: async () => {}, remove: async () => {} },
    action: { onClicked: event(), setBadgeText() {}, setBadgeBackgroundColor() {}, setTitle() {} },
  };
  const fetch = async (url, opts = {}) => { calls.fetch.push({ url: String(url), method: opts.method || "GET" }); const body = hub(String(url)); return { ok: true, status: 200, json: async () => body }; };
  let ids = 0;
  const ctx = { chrome, fetch, console, URL, AbortSignal, setTimeout, clearTimeout, setInterval, clearInterval, crypto: { randomUUID: () => "id" + ++ids }, Uint8Array, btoa, MSC_OUTBOX_STORE: memStore() };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  ctx.importScripts = (...files) => { for (const f of files) vm.runInContext(src(f), ctx); };
  vm.runInContext(src("background.js"), ctx);
  const send = (msg, tab) => new Promise((ok) => { let waiting = false; for (const f of on.message) if (f(msg, { id: "me", tab }, ok) === true) waiting = true; if (!waiting) setImmediate(() => ok(undefined)); });
  return { calls, send, alarm: async (name) => { for (const f of on.alarm) await f({ name }); await settle(); } };
}
const relay = async (w, path, method = "GET") => (await w.send({ type: "msc-hub", path, method, ...(method === "GET" ? {} : { body: {} }) })).status;

test("X1: the relay forwards every hub path the content scripts call, the three chart and recent routes included", async () => {
  const w = worker();
  assert.equal(await relay(w, "/api/site/charts/plan?limit=50"), 200);
  assert.equal(await relay(w, "/api/site/item-charts", "POST"), 200);
  assert.equal(await relay(w, "/api/mesowatch/recent", "POST"), 200);
  const found = new Map();
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".js") && x !== "background.js" && !x.startsWith("ui."))) {
    for (const m of src(f).matchAll(/(hubCall|getHub|sendToHub|hubPost|relay)\(\s*["'`](\/api\/[^"'`$?]*)(["'`$?])(?:[^)\n]*?"(GET|POST|PUT)")?/g)) {
      const method = m[4] || (m[1] === "getHub" || m[1] === "hubCall" ? "GET" : "POST");
      const path = m[2].endsWith("/") ? m[2] + "1" : m[2];
      found.set(method + " " + path, f);
    }
  }
  assert.ok(found.size > 25, `only ${found.size} calls found`);
  for (const [call, file] of found) {
    const [method, path] = call.split(" ");
    assert.notEqual(await relay(w, path, method), 403, `${call} (${file})`);
  }
});

test("X1/X8: nothing else passes, and no path can climb out of an allowed route", async () => {
  const w = worker();
  for (const [path, method] of [
    ["/api/ingest/../ext/allow", "POST"], ["/api/storage-x?a=/api/megaphone", "POST"], ["/api/ingest/%2e%2e/ext/allow", "POST"], ["/api/ingest\\..\\ext\\allow", "POST"],
    ["/api/jobs/../ext/allow", "POST"], ["/api/items/..", "GET"], ["/api/items/%2E%2E/ext", "GET"], ["/api/ext/allow", "POST"], ["/api/ext/allow?x=/api/megaphone", "POST"],
    ["/api/megaphone/../ext/allow", "POST"], ["/api/classicrank/page/x", "POST"], ["/api/ingestx", "POST"], ["/api/site/charts/plan/x", "GET"], ["/api/site/item-charts", "GET"],
    ["/api/mesowatch/recent", "PUT"], ["/x?/api/ingest", "POST"],
  ]) assert.equal(await relay(w, path, method), 403, `${method} ${path}`);
  assert.equal(await relay(w, "/api/need?site=a..b"), 200);   // dots in the query are only data
});

test("X6/X7: a worker restart keeps the alarm that is there and starts no timers of its own", async () => {
  const fresh = worker(); await settle();
  assert.deepEqual(fresh.calls.created.sort(), ["build-check", "icon-sync"]);
  const again = worker({ alarms: { "icon-sync": { periodInMinutes: 360 }, "build-check": { periodInMinutes: 2 } } }); await settle();
  assert.deepEqual(again.calls.created, []);
  assert.doesNotMatch(src("background.js"), /setTimeout\((badge|syncSkillIcons)|syncMeowdbIcons\(false\), 60000/);
});

test("X7: a skill icon that failed is not asked again before its back-off ends", async () => {
  const local = { skillFail: { 1: { n: 3, until: Date.now() + 3600000 } } };
  const w = worker({ local, hub: (u) => (u.endsWith("/api/icons/skills-needed") ? { items: [{ id: 1, url: "https://meowdb.com/s1.png" }] } : u.includes("/api/pace") ? { pace: { delay: 1 } } : {}) });
  await w.alarm("icon-sync");
  assert.ok(!w.calls.fetch.some((c) => c.url === "https://meowdb.com/s1.png"));
});

test("X15: a new build waits while a scan says it is running", async () => {
  const hub = (u) => (u.endsWith("/api/extension/build") ? { build: "new", version: "2" } : {});
  const busy = worker({ local: { build: "old" }, hub });
  await busy.send({ type: "msc-busy", on: true }, { id: 7 });
  await busy.alarm("build-check");
  assert.equal(busy.calls.reload, 0);
  await busy.send({ type: "msc-busy", on: false }, { id: 7 });
  await busy.alarm("build-check");
  assert.equal(busy.calls.reload, 1);
  const stale = worker({ local: { build: "old" }, session: { busy: { 7: Date.now() - 600000 } }, hub });
  await stale.alarm("build-check");
  assert.equal(stale.calls.reload, 1);
});

test("X22: a cool-down outlives the worker, and a block sends nothing", async () => {
  const local = {};
  const first = worker({ local });
  const g = await first.send({ type: "msc-slot", host: "cozy.markets" });
  await first.send({ type: "msc-done", host: "cozy.markets", lease: g.lease, answer: { status: 429, retryAfter: "600" } });
  const next = worker({ local });
  const r = await next.send({ type: "msc-slot", host: "cozy.markets" });
  assert.equal(r.banned, true);
  assert.ok(r.wait > 500000);
  const h = await next.send({ type: "msc-slot", host: "meso.watch" });
  await next.send({ type: "msc-done", host: "meso.watch", lease: h.lease, answer: { status: 403 } });
  const b = await next.send({ type: "msc-slot", host: "meso.watch" });
  assert.ok(b.blocked > Date.now() + 25 * 60000 && !b.lease);
});

test("X21: no idle gate that needs a permission the extension does not have", () => {
  assert.doesNotMatch(src("background.js"), /chrome\.idle/);
});

// ---- the shared pure rules (core.js) ----
function core(hostname = "cozy.markets") {
  const ctx = {
    console, Date, Set, Map, JSON, Object, Array, Uint8Array, URL,
    crypto: { getRandomValues: (a) => a }, location: { hostname }, chrome: { runtime: { getManifest: () => ({ host_permissions: ["http://127.0.0.1:8770/*"], version: "1" }) } },
    document: { documentElement: { dataset: {} }, addEventListener() {}, dispatchEvent: () => true },
    CustomEvent: class { constructor(n, i) { this.type = n; this.detail = i?.detail; } },
  };
  ctx.globalThis = ctx; ctx.window = ctx;
  vm.runInNewContext(src("core.js"), ctx);
  return ctx.MSC;
}
const L = core().logic;

test("X2: list rows are filed under their own category, sub category and class", () => {
  const g = plain(L.listGroups([{ id: 1, cat: "Equip", sub: "Claw", job: "Thief" }, { id: 2, cat: "Equip", sub: "Claw", job: "Any" }, { id: 3, cat: "Use", sub: "Scroll" }, { id: 4, cat: "Equip", sub: "Claw", job: "Thief" }]));
  assert.deepEqual(g.map((x) => [x.category, x.sub, x.job, x.rows.map((r) => r.id)]), [["Equip", "Claw", "Thief", [1, 4]], ["Equip", "Claw", "Any", [2]], ["Use", "Scroll", null, [3]]]);
});

test("X3: only changed rows and fields are posted", () => {
  const rows = [{ id: 1, name: "A", category: "Claw", favorite: false, lowest: 5, listings: 1, last_scanned: "2026-12-01", usual: null }, { id: 2, name: "B", category: "Cape", favorite: false }];
  const base = new Map(rows.map((r) => [r.id, L.catSnap(r)]));
  rows[0].favorite = true;
  const pending = { 1: L.catChanged(base.get(1), rows[0]) };
  assert.deepEqual(plain(L.catPayload(rows, pending, "cozy.markets")), [{ id: 1, favorite: true }]);
  assert.deepEqual(plain(L.catPayload(rows, { 1: ["lowest"] }, "cozy.markets")), [{ id: 1, last_scanned: "2026-12-01", lowest: 5, listings: 1, source: "cozy.markets" }]);
  assert.equal(L.catPayload(rows, {}, "x").length, 0);
});

test("X3: hub values reach existing rows, pending local changes stay, and another tab's save is kept", () => {
  const row = { id: 1, name: "Old", category: "Claw", favorite: true, last_scanned: "2026-12-01T00:00:00Z", lowest: 9 };
  L.catFromHub(row, { name: "New", category: "Other", favorite: 0, last_scanned: "2026-12-02T00:00:00Z", lowest: 4, listings: 2 }, new Set(["favorite"]));
  assert.deepEqual([row.name, row.category, row.favorite, row.lowest, row.listings], ["New", "Claw", true, 4, 2]);
  const mine = [{ id: 1, name: "A", favorite: false, category: "Claw" }];
  const base = new Map([[1, L.catSnap(mine[0])]]);
  mine[0].category = "Hat";
  const merged = L.catSync(mine, [{ id: 1, name: "A", favorite: true, category: "Claw" }, { id: 2, name: "B" }], base, new Set());
  assert.equal(merged[0], mine[0]);
  assert.deepEqual([merged[0].favorite, merged[0].category, merged.length], [true, "Hat", 2]);
});

test("X12: a removed id stays out, from this tab and from the stored list", () => {
  const out = L.catSync([{ id: 1 }, { id: 2 }], [{ id: 2 }, { id: 3 }], new Map(), new Set([2]));
  assert.deepEqual(out.map((r) => r.id), [1, 3]);
  assert.match(src("panel-store.js"), /if \(removed\.has\(h\.id\)\) continue;/);
});

test("X14: a large scan is split below the relay cap", () => {
  const list = Array.from({ length: 10 }, (_, i) => ({ i, pad: "x".repeat(100) }));
  const parts = L.chunkBySize(list, 350);
  assert.ok(parts.length > 1 && parts.every((p) => JSON.stringify(p).length <= 360));
  assert.equal(parts.flat().length, 10);
  assert.equal(L.chunkBySize([{ pad: "x".repeat(1000) }], 10).length, 1);
  assert.equal(L.chunkBySize([], 10).length, 0);
});

test("X20: the offline Hunt filter applies the operator", () => {
  assert.deepEqual([">=", "<=", "=", ">", "<", undefined].map((op) => L.statOk(5, op, 5)), [true, true, true, false, false, true]);
  assert.equal(L.statOk(4, "<=", 5), true);
  assert.equal(L.statOk(undefined, "<=", 5), false);
});

test("X25: a chart item that never arrives is skipped after two tries", () => {
  const tries = {};
  assert.equal(L.nextChart([10, 11], 0, tries), 0);
  assert.equal(L.nextChart([10, 11], 0, tries), 0);
  assert.equal(L.nextChart([10, 11], 0, tries), 1);
  assert.equal(L.nextChart([10, 11], 1, tries), 1);
  assert.equal(L.nextChart([10, 11], 1, tries), 2);
});

test("X19: cdn.meowdb.com has no panel and the start is skipped there", () => {
  assert.equal(core("cdn.meowdb.com").siteLayout.hasPanel, false);
  assert.equal(core("meowdb.com").siteLayout.id, "meowdb");
  assert.match(src("banner.js"), /!MSC\.siteLayout\.hasPanel\) return;/);
});

// ---- fetch.js: Stop ends a wait ----
test("X9/X10: a Stop pressed during a wait ends it; a stale Stop does not, and idle never clears it", async () => {
  const ctl = { paused: false, stopped: false };
  const MSC = { ctl, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), DELAY_MS: 200 };
  const ctx = { MSC, console, Date, Math, Map, URL, setTimeout, clearTimeout, setInterval, clearInterval, Object, Promise };
  ctx.globalThis = ctx;
  vm.runInNewContext(src("fetch.js"), ctx);
  const waiting = MSC.nap(60000);
  setTimeout(() => { ctl.stopped = true; }, 20);
  await assert.rejects(waiting, /stopped/);
  await MSC.nap(10);   // stopped before this wait began: it runs out
  assert.doesNotMatch(src("fetch.js"), /ctl\.stopped = false/);
  assert.match(src("panel-scan.js"), /MSC\.checkpoint\(\)\) break;/);
});

// ---- source rules ----
test("X13: every --x colour of the console style sheet is defined by console.js", () => {
  const defined = new Set(JSON.parse(src("console.js").match(/const DOCK_COLOURS = (\[[^\]]*\])/)[1]));
  const used = [...src("console.css").matchAll(/var\(--x([0-9a-f]{6})\b/g)].map((m) => m[1]);
  assert.ok(used.length > 0);
  assert.deepEqual(used.filter((x) => !defined.has(x)), []);
});

test("X5/X11: partial reads are never ingested as whole", () => {
  assert.match(src("site-cozy.js"), /rows\.partial = partial;/);
  assert.match(src("site-cozy.js"), /arr\.partial = partial;/);
  assert.match(src("jobs.js"), /if \(cut\) break;/);
  assert.match(src("panel-hunt.js"), /filter\(\(h\) => !h\.partial\)/);
  assert.match(src("panel-scan.js"), /if \(rows\.partial\) break;/);
});

test("X26/X27/X29: saved errors keep their order, no page event writes the log, no request recorder", () => {
  assert.match(src("console.js"), /LOGS\.unshift\(\.\.\.savedErrors\.map/);
  assert.doesNotMatch(src("console.js"), /msc-log/);
  assert.doesNotMatch(src("inject.js"), /kind: "net"/);
});
