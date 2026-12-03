// g2g.com: the real-money price of 1000 mesos on the MapleStory Classic World Windia offer list (cheapest first).
// Reads what the page shows (the first "Unit price" or "Price" with a currency), sends it to the local hub once per page view,
// and finishes an app job (#msc-job=<id>) when one opened the page. One read per page, nothing else.
(() => {
  if (!/maplestory-classic-world-mesos/.test(location.pathname)) return;
  const HUB = "http://127.0.0.1:8770";
  const q = new URLSearchParams(location.search);
  const read = () => {
    const t = document.body.innerText;
    const m = /(?:Unit price|Price)\s*\n?\s*([0-9]+[.,][0-9]+)\s*([A-Z]{3})/i.exec(t);
    if (!m) return null;
    return { per_1k: Number(m[1].replace(",", ".")), currency: m[2].toUpperCase() };
  };
  const hash = /msc-job=([0-9a-f]{10})/.exec(location.hash);
  let tries = 0;
  const tick = async () => {
    const v = read();
    if (!v && ++tries < 12) return setTimeout(tick, 1000);
    try {
      if (v) await fetch(HUB + "/api/meso-prices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source: "g2g.com", server: (q.get("q") || "").toLowerCase(), sort: q.get("sort") || "", url: location.origin + location.pathname, ...v }) });
      if (hash) await fetch(HUB + "/api/jobs/" + hash[1], { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(v ? { status: "done", progress: "done", result: { count: 1, ...v } } : { status: "failed", progress: "failed", result: { error: "no price found on the page" } }) });
    } catch { /* hub off */ }
  };
  setTimeout(tick, 2500);
})();
