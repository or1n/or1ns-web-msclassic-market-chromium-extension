// The outbox (outbox.js) and the job tracker (jobq.js), with a store in memory.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..");
const load = (f, extra = {}) => { const ctx = { console, Date, Math, JSON, Object, Array, Map, Set, Promise, String, ...extra }; ctx.globalThis = ctx; vm.runInNewContext(readFileSync(join(dir, f), "utf8"), ctx); return ctx; };
const O = load("outbox.js").MSCOutbox;
const plain = (x) => JSON.parse(JSON.stringify(x));
function memStore() {
  const q = { queue: [], dead: [] }; let n = 0;
  return { q, add: async (s, e) => { q[s].push({ ...e, n: ++n }); }, first: async (s) => (q[s][0] ? { ...q[s][0] } : null), put: async (s, e) => { q[s] = q[s].map((x) => (x.n === e.n ? { ...e } : x)); }, del: async (s, k) => { q[s] = q[s].filter((x) => x.n !== k); }, count: async (s) => q[s].length, bytes: async (s) => q[s].reduce((a, e) => a + e.bytes, 0) };
}
function setup(status) {
  const store = memStore(), sent = [], hub = { status }; let t = 1000, id = 0;
  const make = () => O.create({ store, send: async (path, body, key) => { if (!hub.status) throw new Error("off"); sent.push({ path, key, body: JSON.parse(body) }); return { status: hub.status(path), json: { saved: 1 } }; }, now: () => t, newId: () => "k" + ++id });
  return { store, sent, hub, make, later: (ms) => { t += ms; } };
}

test("hub off: kept; hub back (even after a restart): sent oldest first with the same key, then deleted", async () => {
  const s = setup(null);
  const box = s.make();
  const a = await box.post("/api/sales", { item_id: 1, rows: [{ price: 5 }] });
  const b = await box.post("/api/price-points", { points: [] });
  assert.deepEqual([a.ok, a.queued, b.queued, s.store.q.queue.length], [true, true, true, 2]);
  const keys = s.store.q.queue.map((e) => e.id);
  s.hub.status = () => 200; s.later(600000);
  await s.make().drain();
  assert.deepEqual(s.sent.map((x) => x.key), keys);
  assert.equal(s.store.q.queue.length, 0);
});

test("a refused body goes to the side and does not block the rest; a server error waits", async () => {
  const s = setup((p) => (p === "/api/sales" ? 400 : 200)), box = s.make();
  const bad = await box.post("/api/sales", { rows: [] });
  assert.deepEqual([bad.ok, bad.status, s.store.q.dead.length, s.store.q.queue.length], [false, 400, 1, 0]);
  s.hub.status = () => 500;
  const kept = await box.post("/api/price-points", { points: [] });
  assert.equal(kept.queued, true);
  assert.equal(s.store.q.queue[0].tries, 1);
  assert.ok(s.store.q.queue[0].nextAt > 0);
});

test("large row lists are stored in parts and the answers added up", async () => {
  const s = setup(() => 200), rows = Array.from({ length: 900 }, (_, i) => ({ i, pad: "x".repeat(10000) }));
  const r = await s.make().post("/api/mesowatch/sold", { id: "a", rows });
  assert.equal(s.sent.length, 3);
  assert.equal(s.sent.flatMap((x) => x.body.rows).length, 900);
  assert.equal(r.json.saved, 3);
  assert.equal(O.split("/api/price-points", { points: rows }).length, 1);
});

test("no shop or user names are kept or sent", async () => {
  const s = setup(() => 200);
  await s.make().post("/api/ingest", { items: [{ item_name: "A", listings: [{ price: 1, shop: "SomeoneReal", shop_title: "Title", stats: {} }] }] });
  await s.make().post("/api/mesowatch/recent", { rows: [{ id: "basil:1", price: 1, seller: "SomeoneReal" }] });
  const dump = JSON.stringify(s.sent);
  assert.ok(!dump.includes("SomeoneReal") && !dump.includes("Title"));
  assert.equal(s.sent[0].body.items[0].listings[0].price, 1);
  assert.deepEqual(plain(O.scrub("/api/item-detail", { shop: "npc" })), { shop: "npc" });
});

test("job tracker: rows are sent before the checkpoint, and a resumed job skips what is done", async () => {
  const MSC = {}; load("jobq.js", { MSC });
  const order = [];
  const t = MSC.tracker({ state: { done: [1] }, every: 2, flush: async () => order.push("flush"), save: async (c) => order.push("save " + plain(c.done).join(",")) });
  assert.deepEqual(plain(t.todo([1, 2, 3, 4])), [2, 3, 4]);
  await t.mark(2); assert.equal(order.length, 0);
  await t.mark(3);
  assert.deepEqual(order, ["flush", "save 1,2,3"]);
});

test("one runner per site: a second job waits for the lock and says so", async () => {
  const held = new Map(), said = [];
  const locks = { request: async (name, a, b) => {
    const fn = b || a;
    if (b && a.ifAvailable && held.has(name)) return fn(null);
    while (held.has(name)) await held.get(name);
    let free; held.set(name, new Promise((r) => { free = r; }));
    try { return await fn({ name }); } finally { held.delete(name); free(); }
  } };
  const MSC = {}; load("jobq.js", { MSC, navigator: { locks } });
  const order = [];
  const one = MSC.withSiteLock("cozy.markets", async () => { await new Promise((r) => setTimeout(r, 10)); order.push(1); });
  const two = MSC.withSiteLock("cozy.markets", async () => order.push(2), () => said.push("queued"));
  await Promise.all([one, two]);
  assert.deepEqual([order, said], [[1, 2], ["queued"]]);
});

test("a scan the hub stored only partly keeps just the failed items, under a new key, and gives up after five tries", async () => {
  let clock = 1000; const s = setup(() => 500), box = O.create({ store: s.store, send: async (path, body, key) => { s.sent.push({ key, body: JSON.parse(body) }); return { status: 500, json: { ok: false, saved: ["a"], failed: [2] } }; }, now: () => clock, newId: (() => { let n = 0; return () => "key-" + ++n; })() });
  const r = await box.post("/api/ingest", { items: [{ item_id: 1 }, { item_id: 2 }] });
  assert.equal(r.queued, true);
  for (let i = 0; i < 6; i++) { clock += 1e7; await box.drain(); }
  assert.deepEqual(plain(s.sent[1].body.items), [{ item_id: 2 }]);
  assert.notEqual(s.sent[1].key, s.sent[0].key);
  assert.deepEqual([s.sent.length, s.store.q.queue.length, s.store.q.dead.length], [5, 0, 1]);
});

test("lease: a held job is not run; a lost lease and a stop are passed on; need order drops nothing", async () => {
  const calls = [], beats = [], answers = { claim: { status: 409 } };
  const MSC = { hubCall: async (path) => { calls.push(path.split("/").pop()); return answers[path.split("/").pop()] || { status: 200, json: {} }; } };
  load("jobq.js", { MSC, setInterval: (f) => { beats.push(f); return 1; }, clearInterval() {} });
  assert.equal(await MSC.claimLease("abc"), null);
  answers.claim = { status: 200 };
  const seen = [], lease = await MSC.claimLease("abc", { onStop: () => seen.push("stop"), onLost: () => seen.push("lost") });
  answers.heartbeat = { json: { stop_requested: true } }; await beats[0]();
  answers.heartbeat = { json: { lease_lost: true } }; await beats[0]();
  assert.deepEqual([seen, lease.lost()], [["stop", "lost"], true]);
  assert.deepEqual(plain(MSC.byNeed([5, 6, 7, 8], [[7, 9, ""], [6, 3, ""]])), [7, 6, 5, 8]);
});
