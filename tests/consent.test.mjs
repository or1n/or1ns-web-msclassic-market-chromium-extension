// consent.js: refusing is the only thing ever clicked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ctx = { console, setTimeout, clearTimeout };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL("../consent.js", import.meta.url), "utf8"), ctx);
const C = ctx.MSCConsent;
const button = (textContent, clicked) => ({ textContent, click: () => clicked.push(textContent) });

test("reject is picked, accept never", () => {
  const clicked = [], set = (...names) => names.map((n) => button(n, clicked));
  assert.equal(C.pick(set("AGREE", "DISAGREE", "MORE OPTIONS")).el.textContent, "DISAGREE");
  assert.equal(C.pick(set("Accept all", "Reject all")).el.textContent, "Reject all");
  assert.equal(C.pick(set("Do not consent", "Consent")).el.textContent, "Do not consent");
  assert.equal(C.pick(set("AGREE", "MORE OPTIONS")).kind, "more");
  for (const only of [["AGREE"], ["Accept all", "OK", "Got it"], ["Accept and close options"], ["Save and accept"]]) assert.equal(C.pick(set(...only)), null, only.join());
});

test("buttons are only looked for inside a popup, each pressed once, and leftovers are hidden", () => {
  const clicked = [], buttons = [button("AGREE", clicked), button("MORE OPTIONS", clicked)], style = [];
  const box = { querySelectorAll: () => buttons, style: { setProperty: (k, v) => style.push(k + ":" + v) } };
  const doc = { querySelector: (s) => (s === "#qc-cmp2-container" ? box : null), querySelectorAll: (s) => (s === "#qc-cmp2-container" ? [box] : []) };
  const state = { done: new Set(), more: 0 };
  assert.equal(C.handle(doc, state), "more");
  buttons.push(button("REJECT ALL", clicked));
  assert.equal(C.handle(doc, state), "reject");
  assert.equal(C.handle(doc, state), null);
  assert.deepEqual(clicked, ["MORE OPTIONS", "REJECT ALL"]);
  assert.equal(C.hide(doc), 1);
  assert.deepEqual(style, ["display:none"]);
});
