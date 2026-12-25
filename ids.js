// Game ids from other sites. On kerning.gg the extension reads the site's own public item index once a day (one request)
// while you browse, and keeps it in the local hub under that site's name, so one item can carry every site's id. Nothing else is read here.
(() => {
  const hubPost = async (path, body) => { try { const r = await chrome.runtime.sendMessage({ type: "msc-hub", path, method: "POST", body }); if (r) return r; } catch { /* fall through */ } return { ok: false }; };
  const host = location.hostname.replace(/^www\./, "");
  const SOURCES = {
    "kerning.gg": { path: "/game/item-index.json", parse: (j) => (Array.isArray(j) ? j : []).map((a) => ({ id: a[0], name: a[1], category: a[2] })) },
  };
  const src = SOURCES[host];
  if (!src) return;
  const KEY = `msc.ids2.${host}`;
  (async () => {
    try {
      const got = await chrome.storage.local.get(KEY);
      if (got[KEY] && Date.now() - got[KEY] < 24 * 3600 * 1000) return;     // once a day
      const resp = await globalThis.MSC.siteFetch(src.path, { credentials: "same-origin" }, { cls: 2 });
      if (!resp.ok) return;
      const rows = src.parse(await resp.json()).filter((r) => r.id != null);
      if (!rows.length) return;
      const out = await hubPost("/api/external-ids", { source: host, rows });
      if (out.ok) await chrome.storage.local.set({ [KEY]: Date.now() });
    } catch { /* hub off or site changed: try again next visit */ }
  })();
})();
