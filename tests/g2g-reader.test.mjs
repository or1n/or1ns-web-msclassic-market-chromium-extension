import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { checkBody } from "../../../hub/lib/ingest-shapes.mjs";

// g2g.js without a browser: the category card text as the live list showed it ("From 0.019 EUR", "1,234 Sold"), then what the reader posts to the hub.
const dir = join(dirname(fileURLToPath(import.meta.url)), "..");
function run(cards, bodyText = "") {
  const posts = [];
  const ctx = {
    MSC: { log() {} }, location: { pathname: "/categories/maplestory-classic-world-mesos", search: "?q=windia&sort=lowest_price", hash: "", origin: "https://www.g2g.com" },
    document: { querySelectorAll: () => cards.map((t) => ({ innerText: t, querySelector: () => ({ getAttribute: () => "View Windia [US] Mesos" }) })), body: { innerText: bodyText } },
    chrome: { runtime: { sendMessage: async (m) => { posts.push(m); return { ok: true, json: {} }; } } },
    URLSearchParams, setTimeout: () => 0, Number, String, RegExp, Array, Math, Promise,
  };
  ctx.globalThis = ctx;
  vm.runInNewContext(readFileSync(join(dir, "g2g.js"), "utf8"), ctx);
  return { ctx, posts };
}

test("a server card gives the price of 1000 mesos, the currency and the sold count; the post fits the hub shape", async () => {
  const { ctx, posts } = run(["Windia [US]\nFrom 0.019880 EUR\n1,234 Sold"]);
  const v = await ctx.MSC.g2gRead();
  assert.deepEqual([v.per_1k, v.currency, v.sold], [0.01988, "EUR", 1234]);
  const m = posts.find((p) => p.path === "/api/meso-prices");
  assert.equal(m.method, "POST"); assert.equal(m.body.source, "g2g.com"); assert.equal(m.body.server, "windia");
  assert.equal(checkBody("/api/meso-prices", m.body).ok, true);
});

test("an offer page without cards is read from its Unit price line; a page without a price posts nothing", async () => {
  const a = run([], "Unit price 0,0181 USD per 1000");
  const v = await a.ctx.MSC.g2gRead(); assert.deepEqual([v.per_1k, v.currency], [0.0181, "USD"]);
  const b = run([], "no price here");
  assert.equal(await b.ctx.MSC.g2gRead(), null); assert.equal(b.posts.length, 0);
});
