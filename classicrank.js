// classicrank.com/fashion: how many characters wear each Cash Shop item (a worn item can never be traded again).
// When you open the fashion page, its HTML goes to the local hub once, which reads the "every Cash Shop item" list for the
// world and window the page shows (?world=windia, ?w=7d ...; no w = lifetime). One read per page view, nothing else.
(() => {
  if (location.pathname !== "/fashion") return;
  const hubPost = async (path, body) => { try { const r = await chrome.runtime.sendMessage({ type: "msc-hub", path, method: "POST", body }); if (r) return r; } catch { /* fall through */ } return { ok: false }; };
  const hash = /msc-job=([0-9a-f]{10})/.exec(location.hash);
  setTimeout(async () => {
    const html = document.documentElement.outerHTML;
    const r = await hubPost("/api/classicrank/page", { url: location.href, html });
    if (hash) await hubPost("/api/jobs/" + hash[1], r.ok ? { status: "done", progress: "done", result: r.json } : { status: "failed", progress: "failed", result: { error: "hub did not take the page" } });
  }, 2000);
})();
