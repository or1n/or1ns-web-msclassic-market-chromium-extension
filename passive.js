// MSClassic extension: passive reading (what a list page shows is saved as you browse) and the network / click recorder.
(() => {
  const MSC = globalThis.MSC;
  if (!MSC) return;   // core.js stopped early (a local app page): nothing to do here
  const {
    NET_KEY, NET_MAX, PREFS_KEY, ago, banner, clean, getKey, hideBanner,
    sendToHub, setKey,
  } = MSC;
  // parts that load later (or only on their own site): called through MSC when they run
  const readMesoRows = (...a) => MSC.readMesoRows(...a);
  // ---- learning: network log and clicks ----
  let netBuffer = [];
  let netFlush = null;
  function recordNet(rec) {
    netBuffer.push(rec);
    if (netBuffer.length > NET_MAX) netBuffer = netBuffer.slice(-NET_MAX);
    clearTimeout(netFlush);
    netFlush = setTimeout(() => setKey(NET_KEY, netBuffer), 400);
  }
  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || !e.data.__msc) return;
    recordNet(e.data.rec);
  });
  document.addEventListener("click", (e) => {
    const el = e.target.closest && e.target.closest("a,button,[role=button],input,select,summary,li,td");
    if (!el || el.closest("#msc-panel-host")) return;
    recordNet({ type: "click", tag: el.tagName.toLowerCase(), text: clean(el.textContent).slice(0, 80), href: el.getAttribute("href") || null, page: location.pathname + location.search, at: Date.now() });
  }, true);

  // Network recorder runs in the page itself (MAIN world), so it sees the site's own calls.
  try {
    const s = document.createElement("script");
    s.src = chrome.runtime.getURL("inject.js");
    (document.documentElement || document.head).appendChild(s);
    s.remove();
  } catch { /* extension context gone */ }
  // ================= Jobs, passive reading and the app bridge =================
  const describe = (p) => [p.cat, p.sub, p.job && p.job !== "Any" ? p.job : "any job", p.crate].filter(Boolean).join(" · ");
  const parseMesos = (t) => {
    const s = String(t || "").replace(/[~,\s]/g, "");
    const m = /^([\d.]+)([kKmMbB]?)$/.exec(s);
    if (!m) return null;
    return Math.round(parseFloat(m[1]) * ({ "": 1, k: 1e3, m: 1e6, b: 1e9 })[m[2].toLowerCase()]);
  };
  const parseCount = (t) => { const n = Number(String(t || "").replace(/[^\d]/g, "")); return String(t || "").match(/\d/) ? n : null; };
  const parsePct = (t) => {
    const m = /([▲▼+\-−–])?\s*(\d+(?:\.\d+)?)\s*%/.exec(String(t || ""));
    if (!m) return null;
    return (/[▼\-−–]/.test(m[1] || "") ? -1 : 1) * parseFloat(m[2]);
  };

  // What the list page shows right now (table rows): the item id comes from the row's icon. No request is made.
  function readListRows() {
    const tbl = document.querySelector("table");
    if (!tbl) return [];
    const heads = [...tbl.querySelectorAll("thead th")].map((th) => th.textContent.replace(/[◆▲▼]/g, "").trim().toLowerCase());
    const col = (name) => heads.findIndex((h) => h.startsWith(name));
    const iU = col("usual"), iL = col("listed"), iS = col("sold"), iT = col("trend"), iSeen = col("last seen");
    const out = [];
    for (const tr of tbl.querySelectorAll("tbody tr")) {
      const img = tr.querySelector('img[src*="/api/icons/"]');
      const id = img ? Number((/\/api\/icons\/(\d+)\./.exec(img.src) || [])[1]) : null;
      if (!id) continue;
      const c = [...tr.children];
      out.push({ id, name: clean(c[0] && c[0].textContent), usual: parseMesos(c[iU] && c[iU].textContent), listed: parseCount(c[iL] && c[iL].textContent), sold: parseCount(c[iS] && c[iS].textContent), trend: parsePct(c[iT] && c[iT].textContent), last_seen: clean(c[iSeen] && c[iSeen].textContent) || null, icon: `https://cozy.markets/api/icons/${id}.png` });
    }
    return out;
  }
  const listParams = (url = location.href) => {
    const u = new URL(url);
    const p = {};
    for (const k of ["cat", "job", "sub", "crate"]) if (u.searchParams.get(k)) p[k] = u.searchParams.get(k);
    return p;
  };
  const toPoint = (r, crate) => ({ id: r.id, name: r.name, usual: r.fm ?? null, listed: r.count ?? null, sold: r.sold ?? null, trend: r.trend7 != null ? Math.round(r.trend7 * 1000) / 10 : null, last_seen: r.last_at ? ago(new Date(r.last_at * 1000).toISOString()) : null, icon: `https://cozy.markets/api/icons/${r.id}.png`, crate: crate ?? null });
  // Passive reading: what a list page shows is saved to the hub as you browse it (no extra requests).
  let lastSig = "";
  let passiveTimer = null;

  async function passiveSave() {
    const meso = /(^|\.)meso\.watch$/.test(location.hostname);
    const cozy = /cozy\.markets$/.test(location.hostname) && location.pathname === "/items";
    if (!meso && !cozy) return;
    if ((await getKey(PREFS_KEY, {})).autoSave === false) return;
    const rows = meso ? readMesoRows() : readListRows();
    const source = meso ? "meso.watch" : "cozy.markets";
    const sig = location.pathname + location.search + "|" + rows.map((r) => `${r.id ?? r.name}:${r.usual}`).join(",");
    if (!rows.length || sig === lastSig) return;
    lastSig = sig;
    const p = listParams();
    try {
      const res = await sendToHub("/api/price-points", { source, captured_at: new Date().toISOString(), context: { category: p.cat ?? null, sub: p.sub ?? null, job: p.job ?? null, crate: p.crate ?? null, url: location.href, complete: false }, points: rows });
      if (meso) document.dispatchEvent(new CustomEvent("msc-meso-saved", { detail: { names: rows.map((r) => r.name) } }));
      if (meso) { banner(`MSClassic: ${res.saved} meso.watch prices saved${res.unmatched ? ` (${res.unmatched} not matched to a known item)` : ""}.`, { kind: "ok" }); setTimeout(hideBanner, 2500); }
    } catch { /* hub off */ }
  }
  function startPassive() {
    const kick = () => { clearTimeout(passiveTimer); passiveTimer = setTimeout(passiveSave, /meso\.watch$/.test(location.hostname) ? 120 : 1800); };
    new MutationObserver(kick).observe(document.documentElement, { childList: true, subtree: true });
    kick();
  }

  // what the other parts use
  Object.defineProperties(MSC, {
    netBuffer: { get: () => netBuffer, set: (v) => { netBuffer = v; }, enumerable: true },
    describe: { get: () => describe, enumerable: true },
    parseMesos: { get: () => parseMesos, enumerable: true },
    parseCount: { get: () => parseCount, enumerable: true },
    parsePct: { get: () => parsePct, enumerable: true },
    listParams: { get: () => listParams, enumerable: true },
    toPoint: { get: () => toPoint, enumerable: true },
    startPassive: { get: () => startPassive, enumerable: true },
  });
})();
