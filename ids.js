// Game ids from other sites. On kerning.gg and msclassicfashion.com the extension reads the site's own public item index
// once a day (one request) while you browse, and keeps it in the local hub under that site's name, so one item can carry
// every site's id. Nothing else is read here.
(() => {
  const hubPost = async (path, body) => { try { const r = await chrome.runtime.sendMessage({ type: "msc-hub", path, method: "POST", body }); if (r) return r; } catch { /* fall through */ } return { ok: false }; };
  const HUB = "http://127.0.0.1:8770";
  const host = location.hostname.replace(/^www\./, "");
  const SOURCES = {
    "kerning.gg": { path: "/game/item-index.json", parse: (j) => (Array.isArray(j) ? j : []).map((a) => ({ id: a[0], name: a[1], category: a[2] })) },
    "msclassicfashion.com": {
      path: "/maple/characters/index.json",
      // index.json: { data: { version, source, zmap, smap, items: { "<game id>": "<path of that item's sprite data>" } } }
      parse: (j) => {
        const items = j && j.data && j.data.items;
        if (!items || typeof items !== "object") return [];
        return Object.entries(items).map(([id, file]) => ({ id, name: null, category: null, meta: { file } }));
      },
    },
  };
  const src = SOURCES[host];
  if (!src) return;
  const KEY = `msc.ids2.${host}`;
  (async () => {
    try {
      const got = await chrome.storage.local.get(KEY);
      if (got[KEY] && Date.now() - got[KEY] < 24 * 3600 * 1000) return;     // once a day
      const resp = await fetch(src.path, { credentials: "same-origin" });
      if (!resp.ok) return;
      const rows = src.parse(await resp.json()).filter((r) => r.id != null);
      if (!rows.length) return;
      const out = await hubPost("/api/external-ids", { source: host, rows });
      if (out.ok) await chrome.storage.local.set({ [KEY]: Date.now() });
    } catch { /* hub off or site changed: try again next visit */ }
  })();
})();
