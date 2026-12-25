// The shared pacer (pacer.js) and the worker's gate (gate.js): pure rules, a simulated site, and the queue order.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (f) => readFileSync(join(dir, f), "utf8");
function load(extra = {}) {
  const ctx = { console, Date, Math, Number, Object, Array, Map, Set, String, URL, setTimeout, clearTimeout, ...extra };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(src("pacer.js"), ctx);
  return ctx;
}
const P = load().MSCPacer;
const half = () => 0.5;
const answer = (status, more = {}) => ({ status, ...more });

test("Retry-After in both forms, never shortened below what the site said", () => {
  const now = Date.parse("2026-12-25T10:00:00Z");
  assert.equal(P.retryAfterMs("30", now), 30000);
  assert.equal(P.retryAfterMs("3600", now), 3600000);
  assert.equal(P.retryAfterMs("Fri, 25 Dec 2026 10:10:00 GMT", now), 600000);
  assert.equal(P.retryAfterMs("Fri, 25 Dec 2026 09:00:00 GMT", now), 0);
  assert.equal(P.retryAfterMs(null, now), 0);
  const r = P.step(P.newState("cozy.markets"), answer(429, { retryAfter: "900" }), {}, now, () => 0);
  assert.equal(r.wait, 900000);
});

test("answers are told apart; offline and our own abort change nothing", () => {
  const c = (a) => P.classify(a, 0);
  assert.deepEqual([c({ status: 200 }), c({ status: 404 }), c({ status: 429 }), c({ status: 503, retryAfter: "5" }), c({ status: 503 }), c({ status: 403 })], ["ok", "ok", "limit", "limit", "server", "block"]);
  assert.equal(c({ status: 200, cfMitigated: "challenge" }), "block");
  assert.equal(c({ status: 200, challenge: true }), "block");
  assert.equal(c({ error: "TypeError" }), "noanswer");
  assert.equal(c({ error: "TypeError", online: false }), "abort");
  assert.equal(c({ abort: true, error: "AbortError" }), "abort");
  const s = P.newState("cozy.markets"), r = P.step(s, { error: "TypeError", online: false }, {}, 1000);
  assert.equal(r.state.gap, s.gap);
});

test("five limits of one epoch cut once; a block is never retried and grows", () => {
  let s = P.newState("cozy.markets"); const gap = s.gap, epoch = s.epoch;
  for (let i = 0; i < 5; i++) s = P.step(s, answer(429), { epoch, gap }, 1000 + i, half).state;
  assert.equal(s.epoch, epoch + 1);
  assert.ok(Math.abs(s.gap - gap / 0.7) < 0.01);
  const first = P.step(P.newState("meso.watch"), answer(403), {}, 1000, () => 0);
  assert.equal(first.retry, false);
  assert.equal(first.wait, 30 * 60000);
  const second = P.step(first.state, answer(403), { epoch: first.state.epoch }, 1000 + first.wait, () => 0);
  assert.equal(second.wait, 60 * 60000);
});

test("no answer: retried twice, the third one cools down without learning a ceiling", () => {
  let s = P.newState("cozy.markets"), r;
  for (let i = 0; i < 3; i++) { r = P.step(s, { error: "TypeError", online: true }, {}, 1000, half); s = r.state; }
  assert.equal(r.retry, false);
  assert.equal(s.cool, 1000 + 600000);
  assert.equal(s.c, null);
});

test("the exact times of a limit and of its end are recorded; history is bounded", () => {
  let r = P.step(P.newState("cozy.markets"), answer(429, { retryAfter: "10" }), { sentAt: 4900, path: "/api/items?x=1", gap: 250, windows: { n10: 3 } }, 5000, () => 0);
  assert.equal(r.episode.hit_at, 5000);
  assert.equal(r.episode.path, "/api/items");
  assert.equal(r.episode.retry_after_ms, 10000);
  assert.equal(r.episode.n10, 3);
  let s = r.state;
  r = P.step(s, answer(200), {}, 17000);
  assert.equal(r.cleared.cleared_at, 17000);
  assert.equal(r.cleared.waited_ms, 12000);
  s = r.state;
  for (let i = 0; i < 80; i++) { s = P.step(s, answer(429), { epoch: s.epoch }, 20000 + i * 2, half).state; s = P.step(s, answer(200), {}, 20001 + i * 2).state; }
  assert.equal(s.history.length, 30);
});

test("against a site with a fixed limit the rate settles under it, with few hits", () => {
  // the site allows 4 requests a second; we start far too fast and run three days of answers
  const limit = 4; let s = { ...P.newState("cozy.markets"), gap: 150 }, now = 0, hits = 0, lastDayHits = 0;
  while (now < 3 * 86400000) {
    now += Math.max(s.gap, 150);
    if (s.cool > now) now = s.cool;
    const rate = 1000 / s.gap, over = rate > limit;
    const r = P.step(s, answer(over ? 429 : 200), { epoch: s.epoch, gap: s.gap }, now, half);
    s = r.state;
    if (over) { hits++; if (now > 2 * 86400000) lastDayHits++; }
  }
  const end = 1000 / s.gap;
  assert.ok(end > 0.55 * limit && end <= limit, `rate ${end}`);
  assert.ok(lastDayHits <= 3, `hits on the last day: ${lastDayHits} of ${hits}`);
});

test("queue order: a click before a job before background, oldest first, and waiting moves up", () => {
  const w = (cls, at) => ({ cls, at });
  assert.equal(P.pickNext([w(2, 0), w(1, 5), w(0, 9)], 10), 2);
  assert.equal(P.pickNext([w(1, 5), w(1, 3)], 10), 1);
  assert.equal(P.pickNext([w(1, 100000), w(2, 0)], 130000), 1);   // waited two minutes: class 0 now
});

test("gate: one queue per site, a new cool-down reaches everyone already waiting", async () => {
  const mem = {};
  const area = { get: async (k) => (k in mem ? { [k]: mem[k] } : {}), set: async (o) => Object.assign(mem, o) };
  const ctx = load({ chrome: { storage: { local: area, session: area } } });
  vm.runInContext(src("gate.js"), ctx);
  const posts = [];
  const gate = ctx.MSCGate.create({ hubGet: async () => ({ pace: { delay: 150, parallelCap: 4 } }), hubPost: async (p, b) => { posts.push([p, b]); return {}; }, rand: () => 0 });
  const a = await gate.slot("cozy.markets", 1, "/x");
  assert.ok(a.lease);
  const waiting = Promise.all([gate.slot("cozy.markets", 1), gate.slot("cozy.markets", 2)]);
  await gate.done("cozy.markets", a.lease, { status: 429, retryAfter: "120" });
  for (const r of await waiting) { assert.ok(!r.lease); assert.equal(r.banned, true); }
  await new Promise((z) => setImmediate(z));
  assert.ok(posts.some(([p, b]) => p === "/api/rate-limits" && b.host === "cozy.markets" && b.hit_at && b.wait_ms >= 120000));
  assert.ok(posts.some(([p, b]) => p === "/api/pace" && b.kind === "limit"));
  assert.equal(ctx.MSCGate.hostAllowed("https://www.nexon.com/maplestory/x", "g.nexonstatic.com"), true);
  assert.equal(ctx.MSCGate.hostAllowed("https://meso.watch/", "cozy.markets"), false);
});

test("gate: a slow pace learned by the hub cannot stall a site, and no turn is held longer than the worker lives", async () => {
  const mem = {};
  const area = { get: async (k) => (k in mem ? { [k]: mem[k] } : {}), set: async (o) => Object.assign(mem, o) };
  let t = 1e12;   // every timer runs at once and moves this clock
  const ctx = load({ chrome: { storage: { local: area, session: area } }, setTimeout: (f, ms) => setImmediate(() => { t += ms || 0; f(); }), clearTimeout() {} });
  vm.runInContext(src("gate.js"), ctx);
  const gate = ctx.MSCGate.create({ hubGet: async () => ({ pace: { delay: 30000, parallelCap: 1 } }), hubPost: async () => ({}), now: () => t, rand: () => 0 });
  const a = await gate.slot("meowdb.com", 0, "/a");
  await gate.done("meowdb.com", a.lease, { status: 200 });
  const asked = t, b = await gate.slot("meowdb.com", 0, "/b");
  assert.ok(b.lease && t - asked <= 5000, `second turn after ${t - asked} ms`);
  await gate.done("meowdb.com", b.lease, { status: 200 });
  const many = Array.from({ length: 12 }, () => gate.slot("meowdb.com", 0, "/c"));
  const r = await many[11];
  assert.deepEqual([r.held, r.lease], [true, undefined], "a turn further away than 20 s is answered 'ask again', not held");
});
