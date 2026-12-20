// Runs in the page itself (MAIN world). Records WHICH network calls the site makes (method, path, status, time).
// It never records request or response bodies, cookies or headers.
(() => {
  if (window.__mscNet) return;
  // G-6: the extension starts this file with a one-time secret on its own script tag. Everything goes out on a DOM event whose NAME holds that secret,
  // so a page script that does not know it can neither read the traffic nor forge data (a window.postMessage from the page is ignored by the extension).
  const me = document.currentScript, NONCE = me && me.dataset ? me.dataset.mscNonce : "";
  if (me && me.removeAttribute) me.removeAttribute("data-msc-nonce");
  if (!NONCE) return;
  window.__mscNet = true;
  const emit = (msg) => { try { document.dispatchEvent(new CustomEvent("msc-" + NONCE, { detail: JSON.stringify(msg) })); } catch { /* too large or blocked */ } };
  const abs = (u) => { try { return new URL(String(u), location.href).href; } catch { return String(u); } };
  const post = (rec) => emit({ kind: "net", rec: { ...rec, at: Date.now(), page: location.pathname + location.search } });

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
  document.addEventListener("msc-" + NONCE + "-read", () => {
    let charts = []; try { charts = readCharts(window, document); } catch { /* nothing readable */ }
    emit({ kind: "data", url: location.href, json: { msc: "charts", charts } });
  });

  // meso.watch only: the JSON the page itself loads for you is handed to the extension (no extra request is made).
  const MESO = /(^|\.)meso\.watch$/.test(location.hostname);
  // meowdb: the price history and market summary JSON of an item page (the page asks for it itself; nothing extra is requested)
  const MEOW = /(^|\.)meowdb\.com$/.test(location.hostname), MEOW_API = /[/]msclassic[/]api[/](item-price-history|item-market-summary)/;
  const share = (url, text) => { if (!(MESO || (MEOW && MEOW_API.test(url))) || !text || text.length > 12e6) return; try { emit({ kind: "data", url, json: JSON.parse(text) }); } catch { /* not JSON */ } };

  const realFetch = window.fetch;
  window.fetch = function (input, init) {
    const url = abs(typeof input === "string" ? input : input && input.url);
    const method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
    const t0 = performance.now();
    return realFetch.apply(this, arguments).then((resp) => {
      post({ type: "fetch", method, url, status: resp.status, ms: Math.round(performance.now() - t0) });
      if ((MESO || (MEOW && MEOW_API.test(url))) && resp.ok) { try { resp.clone().text().then((t) => share(url, t)).catch(() => {}); } catch { /* ignore */ } }
      return resp;
    }, (err) => {
      post({ type: "fetch", method, url, error: String(err && err.message || err) });
      throw err;
    });
  };

  const open = XMLHttpRequest.prototype.open;
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__msc = { method: String(method).toUpperCase(), url: abs(url) };
    return open.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    const info = this.__msc || {};
    const t0 = performance.now();
    this.addEventListener("loadend", () => {
      post({ type: "xhr", method: info.method, url: info.url, status: this.status, ms: Math.round(performance.now() - t0) });
      if (MESO && this.status === 200 && (this.responseType === "" || this.responseType === "text")) share(info.url, this.responseText);
    });
    return send.apply(this, arguments);
  };
})();
