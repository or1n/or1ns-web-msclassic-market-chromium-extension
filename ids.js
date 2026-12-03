// Game ids from other sites. On kerning.gg and msclassicfashion.com the extension reads the site's own public item index
// once a day (one request) while you browse, and keeps it in the local hub under that site's name, so one item can carry
// every site's id. Nothing else is read here.
(() => {
  const HUB = "http://127.0.0.1:8770";
  const host = location.hostname.replace(/^www\./, "");
  const SOURCES = {
    "kerning.gg": { path: "/game/item-index.json", parse: (j) => (Array.isArray(j) ? j : []).map((a) => ({ id: a[0], name: a[1], category: a[2] })) },
    "msclassicfashion.com": {
      path: "/maple/characters/index.json",
      parse: (j) => {
        const d = j && j.data !== undefined ? j.data : j;
        const list = Array.isArray(d) ? d : d && typeof d === "object" ? Object.entries(d).map(([k, v]) => (v && typeof v === "object" ? { id: v.id ?? k, ...v } : { id: k, name: String(v) })) : [];
        return list.map((x) => (Array.isArray(x) ? { id: x[0], name: x[1], category: x[2] } : { id: x.id ?? x.itemId ?? x.code, name: x.name ?? x.n ?? null, category: x.category ?? x.type ?? x.slot ?? null, meta: x }))
          .filter((x) => x.id != null);
      },
    },
  };
  const src = SOURCES[host];
  if (!src) return;
  const KEY = `msc.ids.${host}`;
  (async () => {
    try {
      const got = await chrome.storage.local.get(KEY);
      if (got[KEY] && Date.now() - got[KEY] < 24 * 3600 * 1000) return;     // once a day
      const resp = await fetch(src.path, { credentials: "same-origin" });
      if (!resp.ok) return;
      const rows = src.parse(await resp.json()).filter((r) => r.id != null);
      if (!rows.length) return;
      const out = await fetch(`${HUB}/api/external-ids`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source: host, rows }) });
      if (out.ok) await chrome.storage.local.set({ [KEY]: Date.now() });
    } catch { /* hub off or site changed: try again next visit */ }
  })();
})();
