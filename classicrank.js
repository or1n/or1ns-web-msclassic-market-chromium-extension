// classicrank.com/fashion: how many characters wear each Cash Shop item (a worn item can never be traded again).
// Opening the page sends it to the local hub once, which reads the "every Cash Shop item" list for the world and window
// shown. A job (#msc-job=) or the panel's "Read now" reads every world and window, one paced request each.
// The last read is kept in the extension's storage (msc.classicrank.v1) for the panel's status line.
(() => {
  if (location.pathname !== "/fashion") return;
  const KEY = "msc.classicrank.v1", log = (l, m) => { try { globalThis.MSC?.log?.(l, m); } catch { /* console not up */ } };
  const WORLDS = ["windia", "zenith", "all"], WINDOWS = ["", "30d", "14d", "7d", "1d"];   // "" = lifetime
  const PAGES = WORLDS.flatMap((world) => WINDOWS.map((w) => `/fashion?world=${world}${w ? `&w=${w}` : ""}`));
  const hubPost = async (path, body) => { try { const r = await chrome.runtime.sendMessage({ type: "msc-hub", path, method: "POST", body }); if (r) return r; } catch { /* fall through */ } return { ok: false }; };
  const hash = /msc-job=([0-9a-f]{10})/.exec(location.hash);
  const keep = (ok, result) => { try { chrome.storage.local.set({ [KEY]: { at: Date.now(), ok, url: location.pathname + location.search, result } }); } catch { /* extension reloaded */ } };
  const readNow = async () => {
    const r = await hubPost("/api/classicrank/page", { url: location.href, html: document.documentElement.outerHTML });
    const result = r.ok && r.json && typeof r.json === "object" ? r.json : null;
    keep(!!r.ok, result);
    log(r.ok ? "ok" : "warn", r.ok ? `classicrank.com: ${result?.saved ?? 0} worn amounts saved` : "classicrank.com: the hub did not take the page");
    return { r };
  };
  /** Every world and window. Returns { r: { ok }, pages, saved, empty: [paths], failed: [paths] }. */
  const readAll = async (progress = () => {}) => {
    let saved = 0, n = 0; const empty = [], failed = [];
    for (const path of PAGES) {
      try {
        const res = await globalThis.MSC.siteFetch(path, { credentials: "same-origin" }, { cls: 1 });
        if (!res.ok) { failed.push(path); continue; }
        const r = await hubPost("/api/classicrank/page", { url: location.origin + path, html: await res.text() });
        if (!r.ok) failed.push(path); else if (r.json?.saved) saved += r.json.saved; else empty.push(path);
      } catch (e) { failed.push(path); log("warn", `${path}: ${e.message}`); if (e.blocked) break; }
      await progress(`classicrank.com ${++n} of ${PAGES.length} pages (${saved} worn amounts)`);
    }
    const out = { pages: PAGES.length, saved, empty, failed };
    keep(saved > 0, out);
    log(saved ? "ok" : "warn", `classicrank.com: ${saved} worn amounts from ${PAGES.length - failed.length - empty.length} of ${PAGES.length} pages`);
    return { r: { ok: saved > 0 }, ...out };
  };
  if (globalThis.MSC) Object.defineProperties(globalThis.MSC, { classicrankRead: { get: () => readAll, enumerable: true }, classicrankKey: { get: () => KEY, enumerable: true } });
  setTimeout(async () => {
    if (!hash) return void readNow();
    const job = "/api/jobs/" + hash[1], x = await readAll((t) => hubPost(job, { progress: t }));
    const { r, ...result } = x;
    await hubPost(job, r.ok ? { status: "done", progress: "done", result } : { status: "failed", progress: "failed", result: { error: "no worn amounts were read", ...result } });
  }, 1000);
})();
