// MSClassic extension: the hub relay (through background.js first, directly only as a fallback) and the file download fallback.
(() => {
  const MSC = globalThis.MSC;
  if (!MSC) return;   // core.js stopped early (a local app page): nothing to do here
  const {
    HUB,
  } = MSC;
  // parts that load later (or only on their own site): called through MSC when they run
  const log = (...a) => MSC.log(...a);

  function download(name, text) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  // One way to reach the hub: through the extension worker first (always allowed), directly only as a fallback.
  async function hubCall(path, method = "GET", body) {
    try {
      const r = await chrome.runtime.sendMessage({ type: "msc-hub", path, method, body });
      if (r) return r;
    } catch { /* worker asleep or messaging unavailable: try directly */ }
    try {
      const resp = await fetch(HUB + path, { method, headers: { "Content-Type": "application/json" }, body: body !== undefined ? JSON.stringify(body) : undefined, cache: "no-store" });
      let json = null; try { json = await resp.json(); } catch { /* no body */ }
      return { ok: resp.ok, status: resp.status, json };
    } catch (e) { return { ok: false, status: 0, error: String(e) }; }
  }
  async function getHub(path) {
    const r = await hubCall(path);
    if (!r.ok) { log("error", `hub GET ${path} failed (${r.status || r.error || "no answer"}): is the hub running on 8770?`); throw new Error(`hub answered HTTP ${r.status}`); }
    return r.json;
  }
  async function sendToHub(path, body) {
    const r = await hubCall(path, "POST", body);
    log(r.ok ? "ok" : "error", `hub POST ${path} -> ${r.status || r.error || "no answer"}`);
    if (r.status === 401) log("error", "the hub did not accept this extension's token (it was revoked, or the hub could not issue one). Allow this device again from the hub (POST /api/ext/allow) or restart the browser.");
    if (!r.ok) throw new Error(`hub answered HTTP ${r.status}`);
    return r.json;
  }

  // what the other parts use
  Object.defineProperties(MSC, {
    download: { get: () => download, enumerable: true },
    hubCall: { get: () => hubCall, enumerable: true },
    getHub: { get: () => getHub, enumerable: true },
    sendToHub: { get: () => sendToHub, enumerable: true },
  });
})();
