import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

// kerning.js row reader, run without a browser: rows as the live page showed them on 2026-12-22 (labels, "· seller", "8% under"),
// the world comes from the selected Windia / Zenith button, never from the row text.
const dir = join(dirname(fileURLToPath(import.meta.url)), "..");
const sel = { text: "Windia" };
const doc = { hidden: true, querySelectorAll: () => [{ innerText: sel.text }] };
const ctx = { MSC: { log() {} }, document: doc, chrome: { runtime: { sendMessage: async () => ({}) }, storage: { local: { set() {}, get: async () => ({}) } } }, setInterval() {}, Date, Number, Math, String, Array, Set, Map, RegExp, Promise, JSON };
ctx.globalThis = ctx;
vm.runInNewContext(readFileSync(join(dir, "kerning.js"), "utf8"), ctx);
const parse = ctx.MSC.kerningParseRow, now = Date.parse("2026-12-22T09:20:00Z");

test("a priced shout with a label and a '· seller' line", () => {
  const r = parse("Blue Calas\n(+6)\nSELLING\nFREE MEGAPHONE\n16 INT · +1 M.DEF\n · ShySeal\n280k\n1m ago", now);
  assert.equal(r.name, "Blue Calas"); assert.equal(r.level, 6); assert.equal(r.side, "SELLING"); assert.equal(r.price, 280000);
  assert.equal(r.seller, "ShySeal"); assert.equal(r.stat_line, "16 INT · +1 M.DEF"); assert.equal(r.world, "Windia");
});
test("'8% under' is a vs-recent figure, not a world or seller", () => {
  const r = parse("White Choco Bunny\nSELLING\nBOMAYE\n8% under\n1.1m\n9m ago", now);
  assert.equal(r.vs_recent, -8); assert.equal(r.price, 1100000); assert.equal(r.seller, "BOMAYE");
});
test("an offer row has no price and is not filed; the world follows the selected button", () => {
  assert.equal(parse("Tania Sword\nSELLING\nzZim\nOffer\n5m ago", now), null);
  sel.text = "Zenith";
  assert.equal(parse("Work Gloves\nSELLING\ndoochill\n35k\n11m ago", now).world, "Zenith");
});
