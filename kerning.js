// kerning.gg megaphone prices: when an item panel is open (Selling / Buying 7-day median), its text goes to the local hub,
// which keeps the latest megaphone medians per item. Reading only; nothing is posted to kerning.gg.
// The last read is kept in the extension's storage (msc.kerning.v1) for the panel's status line.
(() => {
  const KEY = "msc.kerning.v1", log = (l, m) => { try { globalThis.MSC?.log?.(l, m); } catch { /* console not up */ } };
  let last = "", reads = 0;
  const tick = async () => {
    const t = document.body?.innerText || "";
    const i = t.indexOf("7-day median"); if (i < 0) return;
    const part = t.slice(Math.max(0, i - 400), i + 400); if (part === last) return; last = part;
    try {
      const r = await chrome.runtime.sendMessage({ type: "msc-hub", path: "/api/megaphone", method: "POST", body: { url: location.href, text: part } });
      reads++;
      const st = { at: Date.now(), ok: !!r?.ok, reads, url: location.pathname + location.search };
      chrome.storage.local.set({ [KEY]: st });
      log(r?.ok ? "ok" : "warn", r?.ok ? "kerning.gg: megaphone medians saved" : "kerning.gg: the hub did not take the megaphone read");
    } catch { /* hub off */ }
  };
  setInterval(tick, 3000);
  if (globalThis.MSC) Object.defineProperties(globalThis.MSC, { kerningKey: { get: () => KEY, enumerable: true } });
})();
