// Runs in the page itself (MAIN world). Records WHICH network calls the site makes (method, path, status, time).
// It never records request or response bodies, cookies or headers.
(() => {
  if (window.__mscNet) return;
  window.__mscNet = true;
  const abs = (u) => { try { return new URL(String(u), location.href).href; } catch { return String(u); } };
  const post = (rec) => window.postMessage({ __msc: true, rec: { ...rec, at: Date.now(), page: location.pathname + location.search } }, "*");

  const realFetch = window.fetch;
  window.fetch = function (input, init) {
    const url = abs(typeof input === "string" ? input : input && input.url);
    const method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
    const t0 = performance.now();
    return realFetch.apply(this, arguments).then((resp) => {
      post({ type: "fetch", method, url, status: resp.status, ms: Math.round(performance.now() - t0) });
      return resp;
    }, (err) => {
      post({ type: "fetch", method, url, error: String(err && err.message || err) });
      throw err;
    });
  };

  const open = XMLHttpRequest.prototype.open;
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__msc = { method: String(method).toUpperCase(), url: abs(url) };
    return open.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    const info = this.__msc || {};
    const t0 = performance.now();
    this.addEventListener("loadend", () => {
      post({ type: "xhr", method: info.method, url: info.url, status: this.status, ms: Math.round(performance.now() - t0) });
    });
    return send.apply(this, arguments);
  };
})();
