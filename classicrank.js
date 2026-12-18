// classicrank.com/fashion: how many characters wear each Cash Shop item (a worn item can never be traded again).
// When you open the fashion page, its HTML goes to the local hub once, which reads the "every Cash Shop item" list for the
// world and window the page shows (?world=windia, ?w=7d ...; no w = lifetime). One read per page view, nothing else.
// The last read is kept in the extension's storage (msc.classicrank.v1) for the panel's status line; the panel's "Read now" runs it again.
(() => {
  if (location.pathname !== "/fashion") return;
  const KEY = "msc.classicrank.v1", log = (l, m) => { try { globalThis.MSC?.log?.(l, m); } catch { /* console not up */ } };
  const hubPost = async (path, body) => { try { const r = await chrome.runtime.sendMessage({ type: "msc-hub", path, method: "POST", body }); if (r) return r; } catch { /* fall through */ } return { ok: false }; };
  const hash = /msc-job=([0-9a-f]{10})/.exec(location.hash);
  const readNow = async () => {
    const html = document.documentElement.outerHTML;
    const r = await hubPost("/api/classicrank/page", { url: location.href, html });
    const st = { at: Date.now(), ok: !!r.ok, url: location.pathname + location.search, result: r.ok && r.json && typeof r.json === "object" ? r.json : null };
    try { chrome.storage.local.set({ [KEY]: st }); } catch { /* extension reloaded */ }
    log(r.ok ? "ok" : "warn", r.ok ? "classicrank.com: worn amounts saved" : "classicrank.com: the hub did not take the page");
    return { r, st };
  };
  if (globalThis.MSC) Object.defineProperties(globalThis.MSC, { classicrankRead: { get: () => readNow, enumerable: true }, classicrankKey: { get: () => KEY, enumerable: true } });
  setTimeout(async () => {
    const { r } = await readNow();
    if (hash) await hubPost("/api/jobs/" + hash[1], r.ok ? { status: "done", progress: "done", result: r.json } : { status: "failed", progress: "failed", result: { error: "hub did not take the page" } });
  }, 2000);
})();
