// kerning.gg megaphone prices. Two readers, both reading only fields (never a whole page) and posting them to the local hub:
//  1. the item panel (Selling / Buying 7-day median): a short text around "7-day median" goes to /api/megaphone, which keeps medians per item;
//  2. the megaphone feed: one row per shout (item, scroll level, stat line, side, price, vs recent %, seller, time, world) goes to /api/megaphone/feed (at most 300 rows per post).
// Nothing is posted to kerning.gg. Last read of each is kept in the extension's storage (msc.kerning.v1, msc.kerning.feed.v1) for the panel.
(() => {
  const KEY = "msc.kerning.v1", FEED_KEY = "msc.kerning.feed.v1", MAX_ROWS = 300;
  const log = (l, m) => { try { globalThis.MSC?.log?.(l, m); } catch { /* console not up */ } };
  const relay = (path, body) => chrome.runtime.sendMessage({ type: "msc-hub", path, method: "POST", body });

  // "1.5m" / "900k" / "2,500,000" -> mesos, or null
  const mesos = (s) => { const m = /^([\d.,]+)\s*([kmb]?)(?:\s*mesos?)?$/i.exec(String(s).trim()); if (!m) return null; const v = parseFloat(m[1].replace(/,/g, "")) * ({ k: 1e3, m: 1e6, b: 1e9 }[m[2].toLowerCase()] || 1); return Number.isFinite(v) && v > 0 ? Math.round(v) : null; };
  // "5m ago", "2 hours ago", "just now" -> an ISO time rounded so the same shout reads the same on every pass (5 min for minutes, an hour for hours, a day for days)
  function shoutedAt(t, now = Date.now()) {
    if (/just now/i.test(t)) return new Date(Math.floor(now / 3e5) * 3e5).toISOString();
    const m = /(\d+)\s*(s|sec|secs|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?)\s*ago/i.exec(t); if (!m) return null;
    const u = m[2][0].toLowerCase(), n = Number(m[1]), unit = u === "s" ? 1e3 : u === "m" ? 6e4 : u === "h" ? 36e5 : 864e5, bucket = u === "d" ? 864e5 : u === "h" ? 36e5 : 3e5;
    return new Date(Math.floor((now - n * unit) / bucket) * bucket).toISOString();
  }
  // The world the page shows (the selected Windia / Zenith button): the rows do not carry it.
  const pageWorld = () => { const b = [...document.querySelectorAll("button[aria-selected=true], [role=tab][aria-selected=true]")].map((e) => (e.innerText || "").trim()).find((t) => /^(Windia|Zenith)$/.test(t)); return b || ""; };
  // One row element's text (cells or lines) -> { name, level, stat_line, side, price, vs_recent, seller, shouted_at, world }, or null when it is not a shout.
  // Order-independent: each part is recognised by its own look, the leftovers are seller then world.
  function parseRow(text, now = Date.now()) {
    const parts = String(text).split(/\n+|\s{3,}|\t+/).map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean);
    let seller = "", lvl = null, side = null, price = null, vs = null, at = null; const rest = [];
    for (let p of parts) {
      const dot = /^[\u00b7\u2022]/.test(p); p = p.replace(/^[\u00b7\u2022]\s*/, "").trim(); if (!p) continue;
      if (dot && !seller) { seller = p; continue; }   // the seller shows as "· Name"
      if (/^(selling|buying)$/i.test(p)) { side = p.toUpperCase(); continue; }
      const lv = /^\(\+(\d{1,2})\)$/.exec(p); if (lv) { lvl = Number(lv[1]); continue; }   // the scroll level on its own line
      if (/^(free megaphone|offer|c\/o\b.*)$/i.test(p)) continue;   // labels, not data
      const ud = /^(\d+(?:\.\d+)?)\s*%\s*(under|over)$/i.exec(p); if (ud) { vs = (ud[2].toLowerCase() === "under" ? -1 : 1) * Number(ud[1]); continue; }
      const pct = /^([+-]?\d+(?:\.\d+)?)\s*%(?:\s*vs\.?\s*recent)?$/i.exec(p) || /^vs\.?\s*recent:?\s*([+-]?\d+(?:\.\d+)?)\s*%$/i.exec(p);
      if (pct) { vs = Number(pct[1]); continue; }
      const t = shoutedAt(p, now); if (t) { at = t; continue; }
      if (price == null) { const v = mesos(p); if (v != null) { price = v; continue; } }
      rest.push(p);
    }
    if (!side || price == null || !at || !rest.length) return null;
    const nm = /^(.*?)\s*\(\+(\d{1,2})\)\s*$/.exec(rest[0]);
    const name = (nm ? nm[1] : rest[0]).slice(0, 200), level = nm ? Number(nm[2]) : lvl;
    if (!name) return null;
    const stat = rest.slice(1).find((p) => /[A-Za-z]{2,}\s*[+-]\s*\d|\d\s*[A-Z][A-Z.]+/.test(p)) || null;
    const others = rest.slice(1).filter((p) => p !== stat);
    return { name, level, stat_line: stat ? stat.slice(0, 300) : null, side, price, vs_recent: vs, seller: (seller || others[0] || "").slice(0, 60), shouted_at: at, world: pageWorld() };
  }
  // The row elements: the smallest elements whose text holds SELLING or BUYING and a "ago" time (so a list or the page itself is never taken as one row).
  function feedRows() {
    // textContent first (no layout): only the few elements that can be a shout are measured with innerText
    const cand = [...document.querySelectorAll("tr, li, [role=row], article, div")].filter((el) => { const raw = el.textContent || ""; if (raw.length > 1000 || !/selling|buying/i.test(raw)) return false; const t = el.innerText || ""; return t.length < 500 && /\b(SELLING|BUYING)\b/.test(t) && /(ago|just now)/i.test(t); });
    const all = new Set(cand), outer = new Set();
    for (const el of cand) for (let p = el.parentElement; p && !outer.has(p); p = p.parentElement) if (all.has(p)) outer.add(p);
    const leaf = cand.filter((el) => !outer.has(el));
    const rows = [];
    for (const el of leaf) { const r = parseRow(el.innerText); if (r) rows.push(r); if (rows.length >= MAX_ROWS) break; }
    return rows;
  }

  let last = "", reads = 0, lastFeed = "", feedReads = 0;
  // nothing is read again until the page changed (or a send failed)
  let dirty = true, feedDirty = true;
  if (typeof MutationObserver === "function") new MutationObserver(() => { dirty = feedDirty = true; }).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["aria-selected"] });
  const tick = async () => {
    if (!dirty) return; dirty = false;
    const t = document.body?.innerText || "";
    const i = t.indexOf("7-day median"); if (i < 0) return;
    const part = t.slice(Math.max(0, i - 400), i + 400); if (part === last) return; last = part;
    const retry = () => { if (last === part) { last = ""; dirty = true; } };
    try {
      const r = await relay("/api/megaphone", { url: location.href, text: part });
      reads++;
      chrome.storage.local.set({ [KEY]: { at: Date.now(), ok: !!r?.ok, reads, url: location.pathname + location.search } });
      log(r?.ok ? "ok" : "warn", r?.ok ? "kerning.gg: megaphone medians saved" : "kerning.gg: the hub did not take the megaphone read");
      if (!r?.ok) retry();
    } catch { retry(); /* hub off */ }
  };
  // The hub's newest shout time per world (GET /api/need?marks=1): only shouts at or after it are sent (equal times are kept; the hub drops repeats). No mark for a world: all its rows.
  let wmarks = { at: 0, map: new Map() };
  async function worldMarks() {
    if (Date.now() - wmarks.at < 30000) return wmarks.map;
    try {
      const r = await chrome.runtime.sendMessage({ type: "msc-hub", path: "/api/need?site=kerning.gg&marks=1&ds=megaphone", method: "GET" });
      const map = new Map(); for (const m of r?.json?.marks || []) map.set(String(m[0]), Date.parse(m[1]));
      wmarks = { at: Date.now(), map };
    } catch { wmarks = { at: Date.now(), map: new Map() }; }
    return wmarks.map;
  }
  const newerShouts = (rows, map) => rows.filter((r) => { const m = map.get(String(r.world)); const t = Date.parse(r.shouted_at); return !(Number.isFinite(m) && Number.isFinite(t)) || t >= m; });
  const feedTick = async () => {
    if (document.hidden || !feedDirty) return; feedDirty = false;
    const rows = feedRows(); if (!rows.length) return;
    const sig = rows.length + ":" + rows.map((r) => r.price + r.shouted_at).join("|"); if (sig === lastFeed) return; lastFeed = sig;
    const retry = () => { if (lastFeed === sig) { lastFeed = ""; feedDirty = true; } };
    try {
      const send = newerShouts(rows, await worldMarks());
      if (!send.length) return;
      const r = await relay("/api/megaphone/feed", { rows: send });
      feedReads++;
      chrome.storage.local.set({ [FEED_KEY]: { at: Date.now(), ok: !!r?.ok, reads: feedReads, rows: rows.length, added: r?.json?.added ?? null, url: location.pathname + location.search } });
      log(r?.ok ? "ok" : "warn", r?.ok ? `kerning.gg: ${rows.length} megaphone shouts read, ${r.json?.added ?? 0} new` : "kerning.gg: the hub did not take the megaphone feed");
      if (!r?.ok) retry();
    } catch { retry(); /* hub off */ }
  };
  setInterval(() => { if (!document.hidden) tick(); }, 5000);   // was 3 s, and also ran in hidden tabs
  setInterval(feedTick, 8000);                                  // was 5 s (it already skipped hidden tabs); it posts only when the rows changed
  if (globalThis.MSC) Object.defineProperties(globalThis.MSC, { kerningKey: { get: () => KEY, enumerable: true }, kerningFeedKey: { get: () => FEED_KEY, enumerable: true }, kerningParseRow: { get: () => parseRow, enumerable: true } });
})();
