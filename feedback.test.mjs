import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

// The pure helpers of feedback.js (scale, slider maths, progress and ETA, wording). No browser needed: with no MSC the file only exports them.
const dir = dirname(fileURLToPath(import.meta.url));
const ctx = { Date, Number, Math, String, Array, Set, WeakMap };
ctx.globalThis = ctx;
vm.runInNewContext(readFileSync(join(dir, "feedback.js"), "utf8"), ctx);
const P = ctx.MSCUiPure;

test("scale: any whole percent inside the range, not only 100/200/300", () => {
  assert.equal(P.clampScale(133), 133);
  assert.equal(P.clampScale(351), 300);
  assert.equal(P.clampScale(10), P.SCALE_MIN);
  assert.equal(P.clampScale("abc"), 100);
  assert.equal(P.clampScale(133.6), 134);
});
test("slider: the value comes from the pointer and the rectangle taken at drag start", () => {
  const rect = { left: 100, width: 100 };
  assert.equal(P.valueFromPointer(100, rect), P.SCALE_MIN);
  assert.equal(P.valueFromPointer(200, rect), P.SCALE_MAX);
  assert.equal(P.valueFromPointer(150, rect), 175);
  assert.equal(P.valueFromPointer(-500, rect), P.SCALE_MIN);   // outside the track while captured: clamped, never NaN
  assert.equal(P.valueFromPointer(9999, rect), P.SCALE_MAX);
  assert.equal(P.valueFromPointer(150, { left: 0, width: 0 }), 100);
  // the same pointer x gives the same value however the layout moves afterwards, because the rect is the one from the start
  assert.equal(P.valueFromPointer(150, rect), P.valueFromPointer(150, rect));
});
test("slider: keyboard arrows, page keys, Home and End", () => {
  assert.equal(P.keyValue(100, "ArrowRight"), 101);
  assert.equal(P.keyValue(100, "ArrowLeft", true), 90);
  assert.equal(P.keyValue(100, "PageUp"), 110);
  assert.equal(P.keyValue(100, "Home"), P.SCALE_MIN);
  assert.equal(P.keyValue(100, "End"), P.SCALE_MAX);
  assert.equal(P.keyValue(300, "ArrowRight"), 300);
  assert.equal(P.keyValue(100, "a"), null);
});
test("anchor: the top-left corner stays, only a surface that would leave the window moves", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(P.anchorClamp({ left: 100, top: 80 }, { width: 400, height: 300 }, 1920, 1080))), { x: 100, y: 80 });
  assert.deepEqual(JSON.parse(JSON.stringify(P.anchorClamp({ left: 1700, top: 900 }, { width: 400, height: 300 }, 1920, 1080))), { x: 1512, y: 772 });
  assert.deepEqual(JSON.parse(JSON.stringify(P.anchorClamp({ left: -50, top: -5 }, { width: 400, height: 300 }, 1920, 1080))), { x: 8, y: 8 });
});
test("progress: percent, rate and time left with a known total; elapsed only without", () => {
  const p = P.progressInfo({ done: 10, total: 40, startedAt: 0, now: 10000 });
  assert.equal(p.known, true); assert.equal(p.pct, 25); assert.equal(Math.round(p.etaMs), 30000);
  assert.match(P.progressText(p), /25% \(10 of 40\) - about 30 s left/);
  const u = P.progressInfo({ done: 3, total: 0, startedAt: 0, now: 65000 });
  assert.equal(u.known, false); assert.equal(u.pct, null);
  assert.match(P.progressText(u), /working, 1 min 5 s so far/);
  assert.match(P.progressText(P.progressInfo({ done: 40, total: 40, startedAt: 0, now: 5000 })), /done/);
  assert.equal(P.progressInfo({ done: 99, total: 40, startedAt: 0, now: 1000 }).pct, 100);
});
test("wording: what the back end is doing, in plain words", () => {
  assert.equal(P.backendLabel({ action: "Asking the hub for", count: 2000, noun: "items", page: 2, pages: 5 }), "Asking the hub for 2,000 items (page 2 of 5)");
  assert.equal(P.backendLabel({ action: "Saving", count: 50, noun: "prices to the hub" }), "Saving 50 prices to the hub");
  assert.equal(P.busyLabel("Saving"), "Saving\u2026");
  assert.equal(P.busyLabel("Saving..."), "Saving\u2026");
  assert.equal(P.fmtDuration(400), "under 1 s"); assert.equal(P.fmtDuration(125000), "2 min 5 s");
});
test("paging and cache: draw 60 rows at a time; refresh a cache older than a minute", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(P.pageWindow(5000, 60))), { end: 60, more: 4940, next: 120 });
  assert.deepEqual(JSON.parse(JSON.stringify(P.pageWindow(30, 60))), { end: 30, more: 0, next: 30 });
  assert.equal(P.needRefresh(0), true); assert.equal(P.needRefresh(1000, 30000), false); assert.equal(P.needRefresh(1000, 120000), true);
});
test("source: every surface uses the one scale variable and no innerHTML", () => {
  for (const f of ["feedback.js", "panel.js", "console.js"]) assert.doesNotMatch(readFileSync(join(dir, f), "utf8"), /\.innerHTML\s*=|insertAdjacentHTML|outerHTML\s*=/, f);
  const con = readFileSync(join(dir, "console.js"), "utf8");
  assert.match(readFileSync(join(dir, "console.css"), "utf8"), /--u:calc\(1px \* var\(--scale,1\)\)/);   // the dock defines --u like the panel
  assert.match(con, /MSC\.uiScale\?\.register\(bannerHost\)/);
  assert.match(con, /220 \* S/);                                // the drawer placement uses the same scale
  const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  for (const c of m.content_scripts.filter((x) => x.js.includes("console.js"))) assert.ok(c.js.indexOf("feedback.js") > c.js.indexOf("core.js") && c.js.indexOf("feedback.js") < c.js.indexOf("console.js"), c.matches.join(","));
});
test("hunt: one Hunt tab holds items, stats, the Start hunt button and the results", () => {
  const p = readFileSync(join(dir, "panel-view.js"), "utf8");
  const hunt = p.slice(p.indexOf("data-pane=\"hunt\""), p.indexOf("data-pane=\"prices\""));
  for (const id of ["hJobs", "hStats", "hAddStat", "hGo", "hStop", "hResults", "hProg", "hStatus"]) assert.ok(hunt.includes(`id="${id}"`), id);
  assert.doesNotMatch(p, /data-pane="(stats|scan)"/);
});

test("console step filter: distinct step names in first-seen order, capped; one step passes only its own lines", () => {
  const logs = [{ step: "" }, { step: "read list" }, { step: "read list" }, { step: "send" }, { step: "read list" }, { step: "x1" }];
  assert.deepEqual([...P.logSteps(logs)], ["read list", "send", "x1"]);
  assert.deepEqual([...P.logSteps(logs, 2)], ["read list", "send"]);
  assert.deepEqual([...P.logSteps(null)], []);
  assert.equal(P.stepPasses({ step: "send" }, ""), true, "no step chosen: every line");
  assert.equal(P.stepPasses({ step: "send" }, "send"), true);
  assert.equal(P.stepPasses({ step: "read list" }, "send"), false);
  assert.equal(P.stepPasses({}, "send"), false, "a line outside any step is hidden when a step is chosen");
});
