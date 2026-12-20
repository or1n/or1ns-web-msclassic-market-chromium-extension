import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..");
const fx = (n) => readFileSync(join(dir, "tests", "fixtures", n), "utf8");
const ctx = { Number, Math, String, Array, Object };
ctx.globalThis = ctx;
vm.runInNewContext(readFileSync(join(dir, "parse-cozy.js"), "utf8"), ctx);
const P = ctx.MSCCozyParse; const J = (v) => JSON.parse(JSON.stringify(v));

test("mesos and percent text", () => {
  assert.equal(P.mesos("1,999"), 1999); assert.equal(P.mesos("~72.2k"), 72200); assert.equal(P.mesos("3m"), 3e6); assert.equal(P.mesos("abc"), null);
  assert.equal(P.pct("\u221297%"), -97); assert.equal(P.pct("+58%"), 58); assert.equal(P.pct("x"), null);
});
test("sources: quests and monsters keep declared fields; rows without ref or name are dropped", () => {
  const q = P.parseSources(JSON.parse(fx("cozy-sources-quest.json")));
  assert.deepEqual(J(q.map((r) => [r.kind, r.ref, r.name, r.score])), [["quest", "10635", "An Uneasy Truce", 3], ["quest", "10431", "Where Tristan Stood", 2]]);
  assert.ok(!("icon" in q[0]) && !("path" in q[0]));
  const m = P.parseSources(JSON.parse(fx("cozy-sources-monster.json")));
  assert.equal(m.length, 2); assert.equal(m[0].level, 40); assert.deepEqual(J(m[0].maps), [{ name: "Someone Else's House", region: "Hidden Street" }]);
  assert.equal(P.parseSources(null).length, 0);
});
test("history: one row per valid day, p50 fields renamed", () => {
  const h = P.parseHistory(JSON.parse(fx("cozy-history.json")));
  assert.equal(h.length, 2);
  assert.deepEqual(J(h[1]), { day: "2026-10-10", sales: 5, volume: 12, listings: 9, low: 899, listed_median: 1116, sold_median: 849, usual: 849 });
  assert.equal(h[0].usual, null);
});
test("deal row: price, usual, percent, place and tags; the seller never appears", () => {
  const d = P.parseDealRow(1441, fx("cozy-deal-row.txt"));
  assert.deepEqual(J(d), { item: 1441, price: 1999, usual: 72200, pct_below: 97, channel: 14, room: 14, tags: ["DEX +1", "W.Def +8", "Crit Rate +1", "5 slots"] });
  assert.ok(!JSON.stringify(d).includes("ExampleSeller"));
  assert.equal(P.parseDealRow(1, "nothing here"), null);
  assert.equal(P.parseDealRow(null, fx("cozy-deal-row.txt")), null);
});
test("shop page: place and stock rows; owner and title never appear", () => {
  const s = P.parseShop(fx("cozy-shop.txt"), [11, 12, 13]);
  assert.equal(s.channel, 25); assert.equal(s.room, 7);
  assert.deepEqual(J(s.rows), [{ item: 11, qty: 1, price: 150000, fm: 95000 }, { item: 12, qty: 1, price: 5999, fm: 7000 }, { item: 13, qty: 2, price: 90000, fm: 85000 }]);
  const j = JSON.stringify(s); assert.ok(!j.includes("ExampleOwner") && !j.includes("Example title"));
  assert.equal(P.parseShop("", []).rows.length, 0);
});
test("shop page without the rows line (a small shop) still reads", () => {
  const txt = fs.readFileSync(join(dir, "tests", "fixtures", "cozy-shop.txt"), "utf8").replace("24 rows\n", "");
  assert.equal(P.parseShop(txt, [11, 12, 13]).rows.length, 3);
});
test("market pulse numbers", () => {
  assert.deepEqual(J(P.parsePulse(fx("cozy-market.txt"))), { listings: 454886, shops: 75293, sales: 89922, deals: 14376 });
  assert.equal(P.parsePulse("nothing"), null);
});
