// Pure parsers for cozy.markets pages (ROADMAP D7). They turn what a page shows or the page's own API answered into the few fields the hub declares.
// No seller, shop title or shop key is ever returned. Tested against real-shaped fixtures in tests/fixtures (parse-cozy.test.mjs).
(() => {
  const KINDS = ["monster", "crate", "npc", "shop", "quest"];
  const UNITS = { k: 1e3, m: 1e6, b: 1e9 };
  // "1,999" "15k" "~72.2k" "3m" -> whole mesos, or null
  const mesos = (t) => { const m = /^~?\s*([\d.,]+)\s*([kmb]?)$/i.exec(String(t ?? "").trim()); if (!m) return null; const v = parseFloat(m[1].replace(/,/g, "")) * (UNITS[m[2].toLowerCase()] || 1); return Number.isFinite(v) ? Math.round(v) : null; };
  const pct = (t) => { const m = /^([+\-\u2212])?(\d+(?:\.\d+)?)%$/.exec(String(t ?? "").trim()); return m ? (m[1] === "+" || !m[1] ? 1 : -1) * parseFloat(m[2]) : null; };
  const str = (v, n = 120) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);
  const fin = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

  // /api/items/<id>/sources -> [{ kind, ref, name, level, maps, score }] (only the listed kinds)
  function parseSources(json) {
    const out = [];
    for (const r of Array.isArray(json?.sources) ? json.sources : []) {
      const kind = KINDS.includes(r?.kind) ? r.kind : "other", ref = r?.ref != null ? String(r.ref) : null, name = str(r?.name);
      if (!ref || !name) continue;
      out.push({ kind, ref, name, level: Number.isInteger(r.level) ? r.level : null, score: Number.isInteger(r.score) ? r.score : null,
        maps: (Array.isArray(r.maps) ? r.maps : []).slice(0, 12).map((m) => ({ name: str(m?.name, 80), region: str(m?.region, 80) })).filter((m) => m.name) });
    }
    return out;
  }
  // /trade-api/history/items/<id>?days=365 -> [{ day, sales, volume, listings, low, listed_median, sold_median, usual }]
  function parseHistory(json) {
    const days = Array.isArray(json?.days?.all) ? json.days.all : [];
    return days.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d?.day || "")).map((d) => ({ day: d.day, sales: fin(d.sales), volume: fin(d.volume), listings: fin(d.listings), low: fin(d.low), listed_median: fin(d.l50), sold_median: fin(d.s50), usual: fin(d.usual) }));
  }
  // one /deals table row: { id (from the /items/<id> link), text (the row's innerText) } -> { item, price, usual, pct_below, channel, room, tags } or null. The seller is dropped.
  function parseDealRow(id, text) {
    const t = String(text ?? "").split(/[\n\t]+/).map((x) => x.trim()).filter(Boolean);
    const i = t.findIndex((x, k) => k >= 2 && mesos(x) != null && /^~/.test(t[k + 1] || ""));
    if (!Number.isInteger(id) || i < 0) return null;
    const price = mesos(t[i]), usual = mesos(t[i + 1]), p = pct(t[i + 2]);
    const ch = /^Ch (\d+)$/.exec(t[i + 4] || ""), rm = /^FM (\d+)$/.exec(t[i + 5] || "");
    if (!price || !usual || p == null || !ch || !rm) return null;
    return { item: id, price, usual, pct_below: Math.abs(p), channel: Number(ch[1]), room: Number(rm[1]), tags: String(t[1] || "").split("\u00b7").map((x) => x.trim()).filter(Boolean).slice(0, 12) };
  }
  // a /shops/<name> page's innerText plus the item ids of its rows (in order) -> { channel, room, rows: [{ item, qty, price, fm }] }. Title, owner and key are never read.
  function parseShop(text, ids) {
    const t = String(text ?? "").split(/[\n\t]+/).map((x) => x.trim()).filter(Boolean);
    const h = t.findIndex((x) => /^Ch \d+$/.test(x)), ch = h >= 0 ? Number(t[h].slice(3)) : null, rm = /^FM (\d+)$/.exec(t[h + 1] || "");
    const start = t.findIndex((x) => x === "SEEN");   // the last column header; small shops have no "N rows" line
    const rows = [];
    if (start >= 0) for (let i = start + 1, n = 0; i < t.length && n < ids.length; i++) {
      const qty = /^\d+$/.test(t[i + 1] || "") ? Number(t[i + 1]) : null, price = mesos(t[i + 2]), fm = mesos(t[i + 3]);
      if (!qty || !price || /^~/.test(t[i + 2] || "") || !/^~/.test(t[i + 3] || "")) continue;
      rows.push({ item: ids[n++], qty, price, fm }); i += 3;
      while (i + 1 < t.length && (/^[+\-\u2212]?\d+%$|^\u2014$|^just now$|ago$|^Report$/.test(t[i + 1]))) i++;
    }
    return { channel: ch, room: rm ? Number(rm[1]) : null, rows };
  }
  // the /market page's text -> { listings, shops, sales, deals } (today's numbers) or null
  function parsePulse(text) {
    const t = String(text ?? "").split(/[\n\t]+/).map((x) => x.trim()).filter(Boolean), pick = (label) => { const i = t.findIndex((x, k) => x.toLowerCase() === label && /^[\d,]+$/.test(t[k - 1] || "")); return i > 0 ? Number(t[i - 1].replace(/,/g, "")) : null; };
    const r = { listings: pick("listings seen"), shops: pick("shops scanned"), sales: pick("sales spotted"), deals: pick("deals under fm \u203a") ?? pick("deals under fm") };
    return Object.values(r).every((v) => v != null) ? r : null;
  }
  // what the page-side chart reader (inject.js) handed over -> the few fields the hub declares: [{ lib, title, series: [{ name, points: [[x, y]] }] }] (page data is hostile: shape and size are checked again)
  const LIBS = ["chartjs", "highcharts", "echarts", "apexcharts", "plotly", "svg"];
  function parseCharts(json) {
    const out = [];
    for (const c of Array.isArray(json?.charts) ? json.charts.slice(0, 12) : []) {
      if (!LIBS.includes(c?.lib)) continue;
      const series = [];
      for (const s of Array.isArray(c.series) ? c.series.slice(0, 12) : []) {
        const points = [];
        for (const p of Array.isArray(s?.points) ? s.points.slice(0, 1500) : []) {
          if (!Array.isArray(p) || p.length !== 2) continue;
          const x = typeof p[0] === "string" ? str(p[0], 40) : fin(p[0]), y = p[1] == null ? null : fin(p[1]);
          if (x != null && (p[1] == null || y != null)) points.push([x, y]);
        }
        if (points.filter((p) => p[1] != null).length >= 2) series.push({ name: str(s.name, 80) || "series", points });
      }
      if (series.length) out.push({ lib: c.lib, title: str(c.title, 120), series });
    }
    return out;
  }
  globalThis.MSCCozyParse = { mesos, pct, parseCharts, parseSources, parseHistory, parseDealRow, parseShop, parsePulse };
})();
