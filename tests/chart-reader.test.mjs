// The chart reader: inject.js (MAIN world) reads the chart library's data object on request and answers on the secret-named event; parse-cozy.js checks it again.
// One fixture per library (Chart.js, Highcharts, ECharts, ApexCharts, Plotly) and the SVG path last resort, run against a fake page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..");
const parse = { Number, Math, String, Array, Object }; parse.globalThis = parse;
vm.runInNewContext(readFileSync(join(dir, "parse-cozy.js"), "utf8"), parse);
const P = parse.MSCCozyParse, J = (v) => JSON.parse(JSON.stringify(v));

/** Runs inject.js on a fake cozy.markets page that holds `libs` and `els`, asks for the charts and returns what it answered. */
function ask({ libs = {}, els = {}, nonce = "0123456789abcdef0123456789abcdef" } = {}) {
  const listeners = {}, sent = [];
  class CustomEvent { constructor(name, init) { this.type = name; this.detail = init && init.detail; } }
  const document = {
    addEventListener: (n, f) => { listeners[n] = f; },
    removeEventListener: (n) => { delete listeners[n]; },
    dispatchEvent: (e) => { sent.push(e); return true; },
    querySelectorAll: (sel) => els[sel] || [],
  };
  const XMLHttpRequest = function () {}; XMLHttpRequest.prototype = { open() {}, send() {} };
  const ctx = { ...libs, document, CustomEvent, XMLHttpRequest, JSON, Number, Math, String, Array, Object, Date, URL, Promise, Set, Infinity, isFinite,
    location: { hostname: "cozy.markets", href: "https://cozy.markets/items/274", pathname: "/items/274", search: "" }, performance: { now: () => 0 }, fetch: () => Promise.resolve({}) };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.runInNewContext(readFileSync(join(dir, "inject.js"), "utf8"), ctx);
  listeners["msc-hs"]({ detail: nonce });   // core.js hands the secret over
  const before = sent.length;
  assert.equal(typeof listeners["msc-" + nonce + "-read"], "function", "the reader listens on the secret event name");
  listeners["msc-" + nonce + "-read"]();
  const e = sent.slice(before).find((x) => x.type === "msc-" + nonce);
  const m = JSON.parse(e.detail);
  assert.equal(m.kind, "data"); assert.equal(m.json.msc, "charts");
  return m.json;
}
const day = (n) => "2026-10-" + String(n).padStart(2, "0");

test("Chart.js: labels and datasets, a gap stays null", () => {
  const charts = P.parseCharts(ask({ libs: { Chart: { instances: { 0: { data: { labels: [day(10), day(11), day(12)], datasets: [{ label: "Median", data: [849, null, 900] }, { label: "Sales", data: [{ x: day(10), y: 5 }, { x: day(11), y: 7 }] }] }, options: { plugins: { title: { text: "Price history" } } } } } } } }));
  assert.equal(charts.length, 1); assert.equal(charts[0].lib, "chartjs"); assert.equal(charts[0].title, "Price history");
  assert.deepEqual(J(charts[0].series[0]), { name: "Median", points: [[day(10), 849], [day(11), null], [day(12), 900]] });
  assert.deepEqual(J(charts[0].series[1].points), [[day(10), 5], [day(11), 7]]);
});
test("Highcharts: x and y arrays, and category axes", () => {
  const charts = P.parseCharts(ask({ libs: { Highcharts: { charts: [undefined, { title: { textStr: "Sold" }, series: [{ name: "Median", xData: [1760000000000, 1760086400000], yData: [849, 900] }, { name: "Volume", xAxis: { categories: ["a", "b", "c"] }, options: { data: [1, 2, 3] } }] }] } } }));
  assert.equal(charts[0].lib, "highcharts"); assert.equal(charts[0].title, "Sold");
  assert.deepEqual(J(charts[0].series[0].points), [[1760000000000, 849], [1760086400000, 900]]);
  assert.deepEqual(J(charts[0].series[1].points), [["a", 1], ["b", 2], ["c", 3]]);
});
test("ECharts: instance of each element, category x axis, [x, y] pairs", () => {
  const el1 = {}, el2 = {};
  const opts = new Map([[el1, { title: [{ text: "Price" }], xAxis: [{ data: [day(1), day(2), day(3)] }], series: [{ name: "Usual", data: [10, 20, 30] }] }], [el2, { series: [{ name: "Pairs", data: [[1, 5], [2, 6], [3, 8]] }, { name: "Objects", data: [{ value: 4 }, { value: 9 }] }] }]]);
  const charts = P.parseCharts(ask({ libs: { echarts: { getInstanceByDom: (el) => ({ getOption: () => opts.get(el) }) } }, els: { "[_echarts_instance_]": [el1, el2] } }));
  assert.equal(charts.length, 2); assert.equal(charts[0].lib, "echarts");
  assert.deepEqual(J(charts[0].series[0].points), [[day(1), 10], [day(2), 20], [day(3), 30]]);
  assert.deepEqual(J(charts[1].series.map((s) => s.name)), ["Pairs", "Objects"]);
  assert.deepEqual(J(charts[1].series[1].points), [[0, 4], [1, 9]]);
});
test("ApexCharts: config series with the chart's labels", () => {
  const chart = { w: { config: { title: { text: "Listings" }, series: [{ name: "Count", data: [3, 4, 5] }, 7] }, globals: { labels: ["Mon", "Tue", "Wed"] } } };
  const charts = P.parseCharts(ask({ libs: { Apex: { _chartInstances: [{ id: "x", chart }] } } }));
  assert.equal(charts[0].lib, "apexcharts"); assert.equal(charts[0].series.length, 1);
  assert.deepEqual(J(charts[0].series[0].points), [["Mon", 3], ["Tue", 4], ["Wed", 5]]);
});
test("Plotly: traces of every .js-plotly-plot element", () => {
  const el = { data: [{ name: "Median", x: [day(1), day(2), day(3)], y: [1, 2, 4] }, { name: "no y" }], layout: { title: { text: "History" } } };
  const charts = P.parseCharts(ask({ els: { ".js-plotly-plot": [el, {}] } }));
  assert.equal(charts.length, 1); assert.equal(charts[0].lib, "plotly"); assert.equal(charts[0].title, "History");
  assert.deepEqual(J(charts[0].series[0].points), [[day(1), 1], [day(2), 2], [day(3), 4]]);
});
test("SVG paths are the last resort: only used when no library chart is found", () => {
  const path = (d, fill = "none") => ({ getAttribute: (n) => (n === "d" ? d : n === "stroke" ? "#7fb3e0" : n === "fill" ? fill : null) });
  const big = { width: 400, height: 160 };
  const svg = { getBoundingClientRect: () => big, getAttribute: () => "Price line", querySelectorAll: () => [path("M0,10 L10,12 L20,9 L30,14 L40,13 L50,11 L60,8 L70,9"), path("M0,0 L5,5")] };
  const only = P.parseCharts(ask({ els: { svg: [svg] } }));
  assert.equal(only.length, 1); assert.equal(only[0].lib, "svg"); assert.equal(only[0].series.length, 1); assert.equal(only[0].series[0].points.length, 8);
  const sprite = { getBoundingClientRect: () => ({ width: 24, height: 24 }), getAttribute: () => null, querySelectorAll: () => [path("M0,10 L10,12 L20,9 L30,14 L40,13 L50,11 L60,8 L70,9")] };
  const filled = { getBoundingClientRect: () => big, getAttribute: () => null, querySelectorAll: () => [path("M0,10 L10,12 L20,9 L30,14 L40,13 L50,11 L60,8 L70,9", "#fff")] };
  assert.deepEqual(J(ask({ els: { svg: [sprite, filled] } }).charts), [], "icons and filled shapes are not charts");
  const both = P.parseCharts(ask({ libs: { Chart: { instances: { 0: { data: { labels: [1, 2], datasets: [{ label: "a", data: [1, 2] }] } } } } }, els: { svg: [svg] } }));
  assert.deepEqual(J(both.map((c) => c.lib)), ["chartjs"]);
});
test("a page without a chart answers an empty list; a library that throws does not stop the others", () => {
  assert.deepEqual(J(ask({}).charts), []);
  const bad = { Chart: { get instances() { throw new Error("changed shape"); } }, Highcharts: { charts: [{ series: [{ name: "ok", xData: [1, 2], yData: [3, 4] }] }] } };
  assert.equal(P.parseCharts(ask({ libs: bad }))[0].lib, "highcharts");
});
test("parseCharts drops what the hub does not declare: unknown libs, bad points, long text, too many", () => {
  const long = "x".repeat(500);
  const out = P.parseCharts({ charts: [{ lib: "evil", series: [{ name: "a", points: [[1, 2], [2, 3]] }] }, { lib: "plotly", title: long, secret: "no", series: [{ name: long, token: "no", points: [[1, 2], ["a", "b"], [2, Infinity], [3, 4], { x: 1 }] }, { name: "one point", points: [[1, 2]] }] }] });
  assert.equal(out.length, 1); assert.equal(out[0].title.length, 120); assert.equal(out[0].series.length, 1); assert.equal(out[0].series[0].name.length, 80);
  assert.deepEqual(J(out[0].series[0].points), [[1, 2], [3, 4]]);
  assert.deepEqual(Object.keys(out[0]).sort(), ["lib", "series", "title"]);
  const many = P.parseCharts({ charts: Array.from({ length: 30 }, () => ({ lib: "chartjs", series: Array.from({ length: 30 }, () => ({ name: "s", points: Array.from({ length: 3000 }, (_, i) => [i, i]) })) })) });
  assert.equal(many.length, 12); assert.equal(many[0].series.length, 12); assert.equal(many[0].series[0].points.length, 1500);
});
test("the reader answers only on the event named with the load secret", () => {
  const r = ask({ nonce: "f".repeat(32), libs: { Chart: { instances: { 0: { data: { labels: [1, 2], datasets: [{ label: "a", data: [1, 2] }] } } } } } });
  assert.equal(r.charts.length, 1);
});
