// Cookie and consent popups: clicks only the control that refuses, never one that accepts, and hides what has no such control.
// Runs on the sites the extension reads. tests/consent.test.mjs.
(() => {
  // known "refuse" buttons of the common consent tools (OneTrust, Cookiebot, Google's consent message, Didomi)
  const REJECT = ["#onetrust-reject-all-handler", "#CybotCookiebotDialogBodyButtonDecline", "#CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll", ".fc-cta-do-not-consent", "#didomi-notice-disagree-button"];
  // a popup's container: buttons are only looked for inside one of these (never in the page itself)
  const BOXES = ["#qc-cmp2-container", "#onetrust-banner-sdk", "#CybotCookiebotDialog", ".fc-consent-root", "#didomi-host", "[id^='sp_message_container']", "[class*='cookie-banner' i]", "[id*='cookie-banner' i]", "[class*='cookie-consent' i]", "[id*='cookie-consent' i]"];
  const NO = /^(reject( all)?( cookies)?|refuse( all)?|decline( all)?|disagree|do not consent|don't consent|object( all| to all)?|deny( all)?|necessary( cookies)? only|only necessary( cookies)?|use necessary cookies only|continue without accepting|alles weigeren|weigeren)$/i;
  const MORE = /^(more options|manage( options| settings| preferences)?|options|settings|privacy settings|customi[sz]e)$/i;
  const YES = /agree|accept|allow|consent|ok|got it/i;
  const label = (el) => String(el.textContent || el.value || el.getAttribute?.("aria-label") || "").replace(/\s+/g, " ").trim();

  /** The control to press among these, or null. "more" (only when allowed) opens the second layer where "reject all" lives. */
  function pick(controls, { allowMore = true } = {}) {
    const no = controls.find((c) => NO.test(label(c)));
    if (no) return { el: no, kind: "reject" };
    const more = allowMore && controls.find((c) => MORE.test(label(c)) && !YES.test(label(c)));
    return more ? { el: more, kind: "more" } : null;
  }

  function handle(doc, state) {
    for (const s of REJECT) { const b = doc.querySelector(s); if (b && !state.done.has(b)) { state.done.add(b); b.click(); return "reject"; } }
    for (const s of BOXES) {
      const box = doc.querySelector(s);
      if (!box) continue;
      const found = pick([...box.querySelectorAll("button, [role='button'], input[type='button'], a")].filter((c) => !state.done.has(c)), { allowMore: state.more < 2 });
      if (found) { state.done.add(found.el); if (found.kind === "more") state.more++; found.el.click(); return found.kind; }
    }
    return null;
  }
  // what stays on screen with nothing to refuse it (a notice with only a close or "manage" link) is hidden, and the page can scroll again
  function hide(doc) {
    let n = 0;
    for (const s of BOXES) for (const el of doc.querySelectorAll(s)) { el.style.setProperty("display", "none", "important"); n++; }
    for (const el of doc.querySelectorAll(".qc-cmp-cleanslate, .onetrust-pc-dark-filter, #CybotCookiebotDialogBodyUnderlay")) el.style.setProperty("display", "none", "important");
    if (n) for (const el of [doc.documentElement, doc.body]) el?.style?.setProperty("overflow", "auto", "important");
    return n;
  }

  globalThis.MSCConsent = { pick, handle, hide, NO };
  if (typeof document === "undefined" || !document.documentElement) return;
  const state = { done: new Set(), more: 0 };
  let rounds = 0, timer = null;
  const run = () => {
    timer = null;
    if (handle(document, state)) return soon();
    if (++rounds >= 3) hide(document);   // a few looks without a button to refuse: hide it
    else if (BOXES.some((s) => document.querySelector(s))) soon();
  };
  const soon = () => { if (!timer) timer = setTimeout(run, 600); };
  const watch = new MutationObserver(soon);
  watch.observe(document.documentElement, { childList: true, subtree: true });
  setTimeout(() => watch.disconnect(), 45000);
  soon();
})();
