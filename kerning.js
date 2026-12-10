// kerning.gg megaphone prices: when an item panel is open (Selling / Buying 7-day median), its text goes to the local hub,
// which keeps the latest megaphone medians per item. Reading only; nothing is posted to kerning.gg.
(() => {
  let last = "";
  const tick = async () => {
    const t = document.body?.innerText || "";
    const i = t.indexOf("7-day median"); if (i < 0) return;
    const part = t.slice(Math.max(0, i - 400), i + 400); if (part === last) return; last = part;
    try { await chrome.runtime.sendMessage({ type: "msc-hub", path: "/api/megaphone", method: "POST", body: { url: location.href, text: part } }); } catch { /* hub off */ }
  };
  setInterval(tick, 3000);
})();
