// MSClassic extension: the hub relay (only through background.js, which keeps captures while the hub is off) and the file download fallback.
(() => {
  const MSC = globalThis.MSC;
  if (!MSC) return;   // core.js stopped early (a local app page): nothing to do here
  // parts that load later (or only on their own site): called through MSC when they run
  const log = (...a) => MSC.log(...a);

  function download(name, text) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  // One way to reach the hub: the extension worker. No direct fetch from a public page (CORS, local network access, no token, a POST could go twice);
  // a read is asked once more when the worker was just waking.
  async function hubCall(path, method = "GET", body) {
    let error = "no answer from the extension";
    for (let attempt = 0; attempt < (method === "GET" ? 2 : 1); attempt++) {
      try { const r = await chrome.runtime.sendMessage({ type: "msc-hub", path, method, body }); if (r) return r; }
      catch (e) { error = String(e); }
    }
    return { ok: false, status: 0, error };
  }
  async function getHub(path) {
    const r = await hubCall(path);
    if (!r.ok) { log("error", `hub GET ${path} failed (${r.status || r.error || "no answer"}): is the hub running, on the port in manifest.json?`); throw new Error(`hub answered HTTP ${r.status}`); }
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
