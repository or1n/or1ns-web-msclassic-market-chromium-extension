// Runs in the page itself (MAIN world, document_start: see manifest.json). Hands the extension the chart data it asks for and the JSON the page loads
// itself. Nothing else is watched or recorded; no cookies or headers are read.
(() => {
  if (window.__mscNet) return;
  window.__mscNet = true;
  // G-6: everything goes out on a DOM event whose NAME holds a secret made by core.js, handed over once before the page's scripts run (a
  // window.postMessage from the page is ignored). Not a trust boundary: the extension treats all data from here as untrusted.
  let NONCE = "";
  const early = [];
  const send = (msg) => { try { document.dispatchEvent(new CustomEvent("msc-" + NONCE, { detail: JSON.stringify(msg) })); } catch { /* too large or blocked */ } };
  const emit = (msg) => { if (NONCE) send(msg); else if (early.length < 20) early.push(msg); };
  const abs = (u) => { try { return new URL(String(u), location.href).href; } catch { return String(u); } };
  const onSecret = (ev) => {
    if (NONCE || typeof ev.detail !== "string" || !/^[0-9a-f]{32}$/.test(ev.detail)) return;
    NONCE = ev.detail;
    document.removeEventListener("msc-hs", onSecret);
    document.addEventListener("msc-" + NONCE + "-read", () => {
      let charts = []; try { charts = readCharts(window, document); } catch { /* nothing readable */ }
      emit({ kind: "data", url: location.href, json: { msc: "charts", charts } });
    });
    for (const m of early.splice(0)) send(m);
  };
  document.addEventListener("msc-hs", onSecret);
  document.dispatchEvent(new CustomEvent("msc-ready"));

  // Chart reader (cozy.markets item pages): when the extension asks (a DOM event named with the same secret), the data object of every chart library on the page is read
  // (Chart.js, Highcharts, ECharts, ApexCharts, Plotly; SVG paths only when no library chart is found) and handed back as { charts: [{ lib, title, series: [{ name, points }] }] }.
  // Nothing is requested, nothing is clicked, no picture is taken. Points are numbers (or a short label for a category) and null for a gap; sizes are capped here and again by the hub.
  const CAP = { charts: 12, series: 12, points: 1500 };
  const num = (v) => { const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };
  const lab = (v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 40) : null);
  const xOf = (v) => (v instanceof Date ? v.getTime() : num(v) ?? lab(v));
  // a data entry (number, [x, y], { x, y }, { value }, { name, value }) at position i -> [x, y]
  const pointOf = (d, i, cats) => {
    let x = cats && cats[i] != null ? xOf(cats[i]) : i, y;
    if (d == null) y = null;
    else if (Array.isArray(d)) { if (d.length >= 2) { x = xOf(d[0]) ?? x; y = d[1]; } else y = d[0]; }
    else if (typeof d === "object") { if (d.x != null) x = xOf(d.x) ?? x; else if (d.name != null && !cats) x = lab(d.name) ?? x; y = d.y !== undefined ? d.y : d.value !== undefined ? (Array.isArray(d.value) ? d.value[d.value.length - 1] : d.value) : null; if (Array.isArray(d.value) && d.value.length >= 2 && d.x == null) x = xOf(d.value[0]) ?? x; }
    else y = d;
    return x == null ? null : [x, y == null ? null : num(y)];
  };
  const series = (name, data, cats) => {
    const pts = [];
    for (let i = 0; i < data.length && pts.length < CAP.points; i++) { const p = pointOf(data[i], i, cats); if (p) pts.push(p); }
    return pts.filter((p) => p[1] != null).length >= 2 ? { name: lab(name) || "series", points: pts } : null;
  };
  const txt = (t) => (typeof t === "string" ? t : t && typeof t === "object" ? t.text ?? t.textStr ?? null : null);
  const fromChartJs = (w) => {
    const C = w.Chart; if (!C) return [];
    const list = C.instances ? Object.values(C.instances) : [];
    return list.map((c) => {
      const cats = Array.isArray(c?.data?.labels) ? c.data.labels : null;
      return { lib: "chartjs", title: lab(txt(c?.options?.plugins?.title?.text ?? c?.options?.title?.text)), series: (c?.data?.datasets || []).map((d) => series(d.label, Array.isArray(d.data) ? d.data : [], cats)) };
    });
  };
  const fromHighcharts = (w) => (w.Highcharts && Array.isArray(w.Highcharts.charts) ? w.Highcharts.charts : []).filter(Boolean).map((c) => ({
    lib: "highcharts", title: lab(txt(c.title)),
    series: (c.series || []).map((s) => { const cats = s.xAxis?.categories?.length ? s.xAxis.categories : null; const data = s.xData && s.yData ? Array.from(s.yData, (y, i) => [s.xData[i], y]) : (s.options?.data || []); return series(s.name, data, cats && !(s.xData && s.yData) ? cats : null); }),
  }));
  const fromECharts = (w, d) => {
    if (!w.echarts || typeof w.echarts.getInstanceByDom !== "function") return [];
    const out = [];
    for (const el of d.querySelectorAll("[_echarts_instance_]")) {
      const inst = w.echarts.getInstanceByDom(el), o = inst && inst.getOption && inst.getOption(); if (!o) continue;
      const x0 = Array.isArray(o.xAxis) ? o.xAxis[0] : o.xAxis, cats = x0 && Array.isArray(x0.data) ? x0.data : null;
      out.push({ lib: "echarts", title: lab(txt(Array.isArray(o.title) ? o.title[0] : o.title)), series: (o.series || []).map((s) => series(s.name, Array.isArray(s.data) ? s.data : [], cats)) });
    }
    return out;
  };
  const fromApex = (w) => (w.Apex && Array.isArray(w.Apex._chartInstances) ? w.Apex._chartInstances : []).map((r) => r && r.chart).filter(Boolean).map((c) => {
    const cfg = c.w?.config || {}, cats = c.w?.globals?.labels?.length ? c.w.globals.labels : null;
    return { lib: "apexcharts", title: lab(txt(cfg.title)), series: (cfg.series || []).map((s) => (typeof s === "number" ? null : series(s.name, Array.isArray(s.data) ? s.data : [], cats))) };
  });
  const fromPlotly = (d) => [...d.querySelectorAll(".js-plotly-plot")].filter((el) => Array.isArray(el.data)).map((el) => ({
    lib: "plotly", title: lab(txt(el.layout && el.layout.title)),
    series: el.data.map((t) => (Array.isArray(t.y) ? series(t.name, t.y.map((y, i) => [Array.isArray(t.x) ? t.x[i] : i, y])) : null)),
  }));
  // last resort: the line of an SVG chart. Its numbers are drawing coordinates (not prices), so the series is named "path" and the hub keeps it apart as lib "svg".
  const fromSvg = (d) => {
    const out = [];
    for (const svg of d.querySelectorAll("svg")) {
      const box = svg.getBoundingClientRect ? svg.getBoundingClientRect() : null;
      if (!box || box.width < 200 || box.height < 80) continue;   // icons and sprites are small; a chart is not
      const ss = [...svg.querySelectorAll("path[d]")].map((p, i) => {
        const fill = p.getAttribute("fill"), stroke = p.getAttribute("stroke");
        if (!stroke || stroke === "none" || (fill && fill !== "none")) return null;   // a line, not a filled shape
        const nums = (p.getAttribute("d").match(/-?\d+(?:\.\d+)?/g) || []).map(Number), pts = [];
        for (let k = 0; k + 1 < nums.length && pts.length < CAP.points; k += 2) pts.push([nums[k], nums[k + 1]]);
        return pts.length >= 8 ? { name: "path " + (i + 1), points: pts } : null;
      });
      if (ss.some(Boolean)) out.push({ lib: "svg", title: lab(svg.getAttribute("aria-label")), series: ss });
    }
    return out;
  };
  const readCharts = (w, d) => {
    const found = [];
    for (const f of [() => fromChartJs(w), () => fromHighcharts(w), () => fromECharts(w, d), () => fromApex(w), () => fromPlotly(d)]) { try { found.push(...f()); } catch { /* a library that changed shape: the others still count */ } }
    if (!found.some((c) => c.series.some(Boolean))) { try { found.push(...fromSvg(d)); } catch { /* none */ } }
    return found.map((c) => ({ ...c, series: c.series.filter(Boolean).slice(0, CAP.series) })).filter((c) => c.series.length).slice(0, CAP.charts);
  };
  // What is handed over: only JSON the page asked for itself, on these paths. No extra request is made.
  const host = location.hostname.replace(/^www[.]/, "");
  const WANT = /(^|[.])cozy[.]markets$/.test(host) ? /^[/](api[/]items[/]\d+[/]sources|trade-api[/]history[/]items[/]\d+)$/
    : /(^|[.])meso[.]watch$/.test(host) ? /[.]json$/
    : /(^|[.])meowdb[.]com$/.test(host) ? /[/]msclassic[/]api[/](item-price-history|item-market-summary)/ : null;
  if (!WANT) return;
  const wanted = (url) => { try { return WANT.test(new URL(url).pathname); } catch { return false; } };
  const share = (url, text) => { if (!wanted(url) || !text || text.length > 12e6) return; try { emit({ kind: "data", url, json: JSON.parse(text) }); } catch { /* not JSON */ } };

  const realFetch = window.fetch;
  window.fetch = function (input) {
    const url = abs(typeof input === "string" ? input : input && input.url);
    return realFetch.apply(this, arguments).then((resp) => {
      if (resp.ok && wanted(url)) { try { resp.clone().text().then((t) => share(url, t)).catch(() => {}); } catch { /* ignore */ } }
      return resp;
    });
  };
  const open = XMLHttpRequest.prototype.open, xsend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__mscUrl = abs(url);
    return open.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    this.addEventListener("loadend", () => {
      if (this.status === 200 && (this.responseType === "" || this.responseType === "text")) share(this.__mscUrl, this.responseText);
    });
    return xsend.apply(this, arguments);
  };
})();
