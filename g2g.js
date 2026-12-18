// g2g.com: the real-money price of 1000 mesos on the MapleStory Classic World Windia offer list (cheapest first).
// Reads what the page shows (the first "Unit price" or "Price" with a currency), sends it to the local hub once per page view,
// and finishes an app job (#msc-job=<id>) when one opened the page. One read per page, nothing else.
(() => {
  const hubPost = async (path, body) => { try { const r = await chrome.runtime.sendMessage({ type: "msc-hub", path, method: "POST", body }); if (r) return r; } catch { /* fall through */ } return { ok: false }; };
  if (!/maplestory-classic-world-mesos/.test(location.pathname)) return;
  const q = new URLSearchParams(location.search);
  const num = (x) => Number(String(x).replace(",", "."));
  // 1) the category list: one card per server ("Windia [US]") with "From 0.017936 EUR" in its footer
  // 2) an offer page: "Unit price" / "Price" with a currency
  const read = () => {
    const want = (q.get("q") || "").toLowerCase();
    const cards = [...document.querySelectorAll('[aria-label="Product Card"], [role="group"]')].map((c) => {
      const t = c.innerText || "", m = /From\s*([0-9]+[.,][0-9]+)\s*([A-Z]{3})/.exec(t);
      return m ? { name: (c.querySelector("a[aria-label]")?.getAttribute("aria-label") || "").replace(/^View\s+/, "") || t.split(/\n/)[0], per_1k: num(m[1]), currency: m[2], sold: Number((/([0-9,]+)\s*Sold/.exec(t)?.[1] || "").replace(/,/g, "")) || null } : null;
    }).filter(Boolean);
    const card = cards.find((c) => want && c.name.toLowerCase().includes(want)) || cards[0];
    if (card) return { per_1k: card.per_1k, currency: card.currency, offer: card.name, sold: card.sold };
    const m = /(?:Unit price|Price|From)\s*([0-9]+[.,][0-9]+)\s*([A-Z]{3})/i.exec(document.body.innerText);
    return m ? { per_1k: num(m[1]), currency: m[2].toUpperCase() } : null;
  };
  const hash = /msc-job=([0-9a-f]{10})/.exec(location.hash);
  let tries = 0;
  const tick = async () => {
    const v = read();
    if (!v && ++tries < 12) return setTimeout(tick, 1000);
    try {
      if (v) await hubPost("/api/meso-prices", { source: "g2g.com", server: (q.get("q") || "").toLowerCase(), sort: q.get("sort") || "", url: location.origin + location.pathname, ...v });
      if (hash) await hubPost("/api/jobs/" + hash[1], v ? { status: "done", progress: "done", result: { count: 1, ...v } } : { status: "failed", progress: "failed", result: { error: "no price found on the page" } });
    } catch { /* hub off */ }
  };
  // the panel's "Read now": read what this page shows and send it, once; returns the price or null
  const readNow = async () => {
    const v = read(), log = (l, m) => { try { globalThis.MSC?.log?.(l, m); } catch { /* console not up */ } };
    if (!v) { log("warn", "g2g.com: no meso price on this page (open the Windia offer list)"); return null; }
    const r = await hubPost("/api/meso-prices", { source: "g2g.com", server: (q.get("q") || "").toLowerCase(), sort: q.get("sort") || "", url: location.origin + location.pathname, ...v });
    log(r.ok ? "ok" : "warn", r.ok ? `g2g.com: ${v.per_1k} ${v.currency} per 1k mesos saved` : "g2g.com: the hub did not take the price");
    return r.ok ? v : null;
  };
  if (globalThis.MSC) Object.defineProperties(globalThis.MSC, { g2gRead: { get: () => readNow, enumerable: true } });
  setTimeout(tick, 2500);
})();
