// Runs in the page itself (MAIN world). Records WHICH network calls the site makes (method, path, status, time).
// It never records request or response bodies, cookies or headers.
(() => {
  if (window.__mscNet) return;
  // G-6: the extension starts this file with a one-time secret on its own script tag. Everything goes out on a DOM event whose NAME holds that secret,
  // so a page script that does not know it can neither read the traffic nor forge data (a window.postMessage from the page is ignored by the extension).
  const me = document.currentScript, NONCE = me && me.dataset ? me.dataset.mscNonce : "";
  if (me && me.removeAttribute) me.removeAttribute("data-msc-nonce");
  if (!NONCE) return;
  window.__mscNet = true;
  const emit = (msg) => { try { document.dispatchEvent(new CustomEvent("msc-" + NONCE, { detail: JSON.stringify(msg) })); } catch { /* too large or blocked */ } };
  const abs = (u) => { try { return new URL(String(u), location.href).href; } catch { return String(u); } };
  const post = (rec) => emit({ kind: "net", rec: { ...rec, at: Date.now(), page: location.pathname + location.search } });

  // meso.watch only: the JSON the page itself loads for you is handed to the extension (no extra request is made).
  const MESO = /(^|\.)meso\.watch$/.test(location.hostname);
  // meowdb: the price history and market summary JSON of an item page (the page asks for it itself; nothing extra is requested)
  const MEOW = /(^|\.)meowdb\.com$/.test(location.hostname), MEOW_API = /[/]msclassic[/]api[/](item-price-history|item-market-summary)/;
  const share = (url, text) => { if (!(MESO || (MEOW && MEOW_API.test(url))) || !text || text.length > 12e6) return; try { emit({ kind: "data", url, json: JSON.parse(text) }); } catch { /* not JSON */ } };

  const realFetch = window.fetch;
  window.fetch = function (input, init) {
    const url = abs(typeof input === "string" ? input : input && input.url);
    const method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
    const t0 = performance.now();
    return realFetch.apply(this, arguments).then((resp) => {
      post({ type: "fetch", method, url, status: resp.status, ms: Math.round(performance.now() - t0) });
      if ((MESO || (MEOW && MEOW_API.test(url))) && resp.ok) { try { resp.clone().text().then((t) => share(url, t)).catch(() => {}); } catch { /* ignore */ } }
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
      if (MESO && this.status === 200 && (this.responseType === "" || this.responseType === "text")) share(info.url, this.responseText);
    });
    return send.apply(this, arguments);
  };
})();
