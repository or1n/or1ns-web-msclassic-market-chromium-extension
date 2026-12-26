// MSClassic extension: polite fetching. One paced gate per site, rate-limit waits you can watch, item pages and list pages.
(() => {
  const MSC = globalThis.MSC;
  if (!MSC) return;   // core.js stopped early (a local app page): nothing to do here
  const {
    DELAY_MS, banner, clean, ctl, guessCategory, hideBanner, itemIdOf,
    log, sendToHub, sleep,
  } = MSC;
  // A wait that Stop ends: only a Stop pressed after `was` was taken (a stale flag from an earlier run never cuts a wait short).
  async function nap(ms, was = ctl.stopped) {
    const end = Date.now() + ms;
    for (;;) {
      if (ctl.stopped && !was) throw new Error("stopped");
      const left = end - Date.now(); if (left <= 0) return;
      await sleep(Math.min(250, left));
    }
  }
  // While a scan or job runs, the worker is told (every 30 s) so it does not reload the extension under it.
  function holdReload() {
    const say = (on) => { try { chrome.runtime.sendMessage({ type: "msc-busy", on })?.catch?.(() => {}); } catch { /* extension reloading */ } };
    say(true); const t = setInterval(() => say(true), 30000);
    return () => { clearInterval(t); say(false); };
  }
  // The site's own icon of an item, to the hub (siteFetch waits for its turn itself).
  async function uploadIcon(id) {
    const r = await siteFetch(`/api/icons/${id}.png`, { credentials: "same-origin" });
    if (!r.ok) return;
    const blob = await r.blob();
    const data = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(",")[1]); fr.readAsDataURL(blob); });
    await sendToHub(`/api/icons/${id}`, { data_base64: data, source_url: `https://cozy.markets/api/icons/${id}.png` });
  }
  // A scan goes to the hub in parts below the relay's 8 MB cap.
  async function sendIngest(payload) {
    const all = { saved: [], failed: [], skipped: [], duplicate: [], queued: false };   // the hub's per-item answer
    for (const items of MSC.logic.chunkBySize(payload.items, 4e6)) {
      const r = await sendToHub("/api/ingest", { ...payload, items });
      for (const k of ["saved", "failed", "skipped", "duplicate"]) all[k].push(...(r?.[k] || []));
      all.queued ||= !!r?.queued;
    }
    return all;
  }
  // ---- item page: name, category and facts (works on the live page and on a fetched copy) ----
  // The site logo is also an h1 on the live page, so the name comes from the title first.
  function readItemPage(doc, id) {
    const cut = (t) => clean(t).replace(/\s*price\b.*$/i, "").replace(/\s*·.*$/, "").trim();
    const ogTitle = cut(doc.querySelector('meta[property="og:title"]')?.content);
    const titleTag = cut(doc.title);
    const mainH1 = clean(doc.querySelector("main h1")?.textContent).replace(/\s*price\b.*$/i, "").trim();
    const bad = (t) => !t || /cozy market/i.test(t);
    const name = [ogTitle, titleTag, mainH1].find((t) => !bad(t)) || `Item ${id}`;
    const facts = {};
    for (const div of doc.querySelectorAll("dl.pre-facts > div")) {
      const dt = clean(div.querySelector("dt")?.textContent);
      const dd = div.querySelector("dd");
      if (!dt || !dd) continue;
      const note = clean(dd.querySelector("small")?.textContent);
      facts[dt] = { value: clean(dd.textContent).replace(note, "").trim(), note: note || null };
    }
    const siteCat = clean(doc.querySelector(".pre-what")?.textContent) || null;
    return {
      item_id: id,
      item_name: name,
      site_category: siteCat,
      category: siteCat && /cash/i.test(siteCat) ? "Cash" : guessCategory(name),
      description: clean(doc.querySelector('meta[name="description"]')?.content) || null,
      canonical_url: doc.querySelector('link[rel="canonical"]')?.href || null,
      facts,
    };
  }

  // A fetch that gives up after 30 s: a request the site never answers must not freeze a scan (pause/resume cannot reach it).
  // ---- a live view of the requests: each one in flight (what it is, how long it has run), the ones lined up for their turn, how long answers take
  const INFLIGHT = new Map(), RECENT = []; let reqSeq = 0;
  const shortUrl = (u) => { try { const x = new URL(u, location.href); return x.pathname + (x.search ? "?…" : ""); } catch { return String(u).slice(0, 60); } };
  const sentNow = () => { let n = 0; for (const r of INFLIGHT.values()) if (r.state === "sent") n++; return n; };
  const avgMs = () => { const l = RECENT.slice(-20); return l.length >= 3 ? Math.round(l.reduce((a, r) => a + r.ms, 0) / l.length) : null; };
  /** How many requests may run at once now: enough to keep the site's clock busy (answer time / gap, plus one), never more than the cap learned for the site (hub). */
  function parallelAllowed(size) { const cap = PACE?.parallelCap ?? size, ms = avgMs() ?? PACE?.avgMs, delay = Math.max(50, PACE?.delay || DELAY_MS); return Math.max(1, Math.min(size, cap, ms ? Math.ceil(ms / delay) + 1 : 2)); }
  function requestsView() {
    const now = Date.now(), list = [...INFLIGHT.values()].sort((a, b) => a.id - b.id).map((r) => ({ id: r.id, state: r.state, url: r.url, ms: now - r.t0 }));
    const lastMin = RECENT.filter((r) => now - r.at < 60000).length;
    return { host: location.hostname, list, sent: sentNow(), queued: list.length - sentNow(), allowed: parallelAllowed(PARALLEL_WANTED), cap: PACE?.parallelCap ?? null, gap: PACE?.delay ?? null, avgMs: avgMs(), perMin: lastMin, learnedAvgMs: PACE?.avgMs ?? null };
  }
  let PARALLEL_WANTED = 4;
  function tfetch(url, opts = {}, ms = 30000) {
    const id = ++reqSeq, t0 = performance.now(), parallel = sentNow() + 1;
    INFLIGHT.set(id, { id, url: shortUrl(url), t0: Date.now(), state: "sent" });
    return tfetchRaw(url, opts, ms).then((resp) => { const took = Math.round(performance.now() - t0); INFLIGHT.delete(id); RECENT.push({ ms: took, ok: resp.ok, at: Date.now() }); if (RECENT.length > 200) RECENT.shift(); try { resp._msc = { ms: took, parallel }; } catch { /* frozen */ } return resp; }, (e) => { INFLIGHT.delete(id); throw e; });
  }
  function tfetchRaw(url, opts = {}, ms = 30000) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
    if (opts.signal) opts.signal.addEventListener("abort", () => ac.abort(), { once: true });
    return fetch(url, { ...opts, signal: ac.signal }).catch((e) => { if (e?.name === "AbortError" && !opts.signal?.aborted) { const x = new Error(`no answer in ${ms / 1000} s`); x.name = "TimeoutError"; throw x; } throw e; }).finally(() => clearTimeout(t));
  }
  async function fetchItemPage(id) {
    const resp = await siteFetch(`/items/${id}`, { credentials: "same-origin" });
    if (!resp.ok) throw new Error(`item page ${id}: HTTP ${resp.status}`);
    return readItemPage(new DOMParser().parseFromString(await resp.text(), "text/html"), id);
  }

  // "FM usual" from the item page facts, as a number of mesos (e.g. "~330,000 mesos" -> 330000).
  const usualOf = (page) => {
    const v = page && page.facts && page.facts["FM usual"] ? page.facts["FM usual"].value : "";
    const n = Number(String(v).replace(/[^0-9]/g, ""));
    return n > 0 ? n : null;
  };
  const fmt = (n) => (Number.isFinite(n) ? n.toLocaleString("en-US") : "n/a");
  const linkSig = () => [...document.querySelectorAll('a[href*="/items/"]')].map((a) => a.getAttribute("href")).join("|");
  function waitForChange(before, ms) {
    return new Promise((resolve) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        if (linkSig() !== before || Date.now() - t0 > ms) { clearInterval(iv); resolve(); }
      }, 150);
    });
  }
  // Walks the pager ("›") of the list you are viewing and returns every item id on it.
  async function walkListPages(onStatus) {
    const found = new Map();
    let pageNo = 1;
    for (;;) {
      for (const x of itemsOnThisPage()) if (!found.has(x.id)) found.set(x.id, x);
      onStatus(`Page ${pageNo}: ${found.size} items so far`);
      const next = [...document.querySelectorAll("button, a")].find((b) => /next page/i.test(b.getAttribute("aria-label") || "") || clean(b.textContent) === "›");
      if (!next || next.disabled || pageNo >= 200) break;
      const before = linkSig();
      next.click();
      await waitForChange(before, 4000);
      await sleep(DELAY_MS);
      pageNo++;
    }
    return [...found.values()];
  }

  // Item links on the list page you are viewing: { id, name }.
  function itemsOnThisPage() {
    const seen = new Map();
    for (const a of document.querySelectorAll('a[href*="/items/"]')) {
      const id = itemIdOf(a.getAttribute("href") || "");
      if (!id) continue;
      const name = clean(a.textContent) || clean(a.getAttribute("title")) || "";
      if (!seen.has(id) || (!seen.get(id) && name)) seen.set(id, name);
    }
    return [...seen].map(([id, name]) => ({ id, name }));
  }

  async function checkpoint() { while (ctl.paused && !ctl.stopped) await sleep(300); return ctl.stopped; }
  const rateLimit = { hits: 0, lastAt: null, waitedMs: 0 };
  // A rate-limit wait you can watch: a live countdown in the panel (every second) and in the app that asked (every 10 s), with why it waits that long.
  let JOB_SAY = null;   /* set while a job runs: sends a line to the app's progress */
  async function rateWait(ms, why, was = ctl.stopped) {
    const end = Date.now() + ms, at = new Date(end).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    let lastPost = 0;
    while (Date.now() < end) {
      const left = Math.max(0, Math.ceil((end - Date.now()) / 1000)), h = Math.floor(left / 3600), mm = (h ? `${h}:` : "") + String(Math.floor(left / 60) % 60).padStart(h ? 2 : 1, "0"), ss = String(left % 60).padStart(2, "0");
      const t = `Rate limited by ${location.hostname}: ${why}. Trying again in ${mm}:${ss} (at ${at}).`;
      try { banner(`MSClassic: ${t}`, { kind: "warn" }); } catch { /* panel not ready */ }
      if (JOB_SAY && Date.now() - lastPost > 10000) { lastPost = Date.now(); try { JOB_SAY(t); } catch { /* hub off */ } }
      await nap(Math.min(1000, end - Date.now()), was);
    }
  }
  // While any scan runs (panel or app job) a small bar offers Pause and Stop; it goes away when the reading is idle.
  let barTimer = null, jobBanner = false;
  function touchBar() {
    if (jobBanner) return;
    try { banner(ctl.paused ? "MSClassic: paused" : `MSClassic: reading ${location.hostname}: ${(() => { const v = requestsView(); return `${v.sent} request${v.sent === 1 ? "" : "s"} in flight${v.queued ? `, ${v.queued} waiting` : ""}, ${v.perMin} in the last minute`; })()}`, { actions: [{ label: ctl.paused ? "Resume" : "Pause", run: () => { ctl.paused = !ctl.paused; touchBar(); } }, { label: "Stop and keep what was read", run: () => { ctl.stopped = true; ctl.paused = false; hideBanner(); } }] }); } catch { /* banner not ready */ }
    clearTimeout(barTimer);
    barTimer = setTimeout(() => { if (!ctl.paused) { try { hideBanner(); } catch { /* ignore */ } } }, 4000);
  }
  // Every request to a site goes through siteFetch: the worker (gate.js) gives the turn, one queue per site for every tab, and is told what came back.
  // It keeps the pace, the cool-downs and the record of every limit; this side only waits, retries what may be retried and stops on a block.
  let PACE = null;
  /** The answer of a blocked site: nothing more is sent, callers end what they do. */
  const blockedError = (host, until, daily) => { const at = new Date(until).toLocaleTimeString(), e = new Error(daily ? `${host}: today's limit is used up. Run it again after ${at}; what was read is kept.` : `${host} blocked us: nothing is sent until ${at}`); e.blocked = true; return e; };
  let lastBlock = 0;
  let saidWaiting = 0;
  async function ask(msg) {
    let r = null;
    try { r = await chrome.runtime.sendMessage(msg); } catch { /* handled below */ }
    if (!r || r.error) throw new Error(r?.error || "the extension was reloaded: refresh this page");   // without the shared gate nothing is sent
    return r;
  }
  async function gate(host = location.hostname, cls = MSC.jobBanner ? 1 : 0, path = "") {
    const was = ctl.stopped, qid = ++reqSeq; INFLIGHT.set(qid, { id: qid, url: "waiting for its turn", t0: Date.now(), state: "queued" });
    try {
      touchBar();
      for (;;) {
        if (ctl.stopped && !was) throw new Error("stopped");
        const g = await ask({ type: "msc-slot", host, cls, path });
        if (g.blocked) { lastBlock = Date.now(); throw blockedError(host, g.blocked, g.daily); }
        if (g.lease) { PACE = g.pace || PACE; return g.lease; }
        if (g.held) {   // the worker already did the waiting
          if (Date.now() - saidWaiting > 60000) { saidWaiting = Date.now(); log("info", `waiting for ${host}'s turn: one request every ${Math.round((g.pace?.delay || 0) / 100) / 10} s, about ${Math.round(g.ahead / 1000)} s in line`); }
          continue;
        }
        if (g.banned && g.wait > 1500) await rateWait(g.wait, "the site asked us to slow down", was);
        else await nap(Math.min(g.wait || 500, 15000), was);
      }
    } finally { INFLIGHT.delete(qid); }
  }
  /** fetch behind the gate. cls: 0 a click, 1 a job, 2 background. expectJson: an HTML challenge page instead of data counts as a block. */
  async function siteFetch(url, opts = {}, { cls, expectJson = false } = {}) {
    const u = new URL(url, location.href), host = u.hostname, path = u.pathname;
    for (let attempt = 1; ; attempt++) {
      const was = ctl.stopped, lease = await gate(host, cls, path);
      let r;
      try { r = await tfetch(url, opts); }
      catch (e) {
        const after = await ask({ type: "msc-done", host, lease, answer: { error: e?.name || "Error", abort: !!opts.signal?.aborted, online: navigator.onLine, path } });
        PACE = after.pace || PACE;
        log("warn", `${path}: no answer (${e?.message})`);
        if (after.retry && attempt < 3) { await nap(after.wait, was); continue; }
        throw e;
      }
      const head = (k) => r.headers?.get(k) ?? null, type = head("content-type") || "";
      let challenge = false;
      if (expectJson && r.ok && type && !/json/i.test(type)) challenge = /just a moment|challenge|captcha|attention required|sign ?in|log ?in/i.test((await r.clone().text()).slice(0, 4000));
      const after = await ask({ type: "msc-done", host, lease, answer: { status: r.status, retryAfter: head("retry-after"), cfMitigated: head("cf-mitigated"), remaining: head("x-ratelimit-remaining") ?? head("ratelimit-remaining"), reset: head("x-ratelimit-reset") ?? head("ratelimit-reset"), challenge, ms: r._msc?.ms, path } });
      PACE = after.pace || PACE;
      if (after.kind === "limit" || after.kind === "block") { rateLimit.hits++; rateLimit.lastAt = new Date().toISOString(); rateLimit.waitedMs += after.wait; }
      if (after.kind === "block") { lastBlock = Date.now(); log("error", `${host} answered ${r.status}: a block. Stopping.`); throw blockedError(host, after.blocked); }
      if (after.retry && attempt < 3) {
        log("warn", `${path}: HTTP ${r.status}, trying again (attempt ${attempt + 1} of 3)`);
        if (after.kind === "server") await nap(after.wait, was);   // a limit's wait is the gate's: the next turn comes when it ends
        continue;
      }
      return r;
    }
  }
  // A polite JSON GET. What the page itself already loaded (inject.js) is used instead of asking again.
  async function getJson(url) {
    const seen = MSC.pageCache?.take(url);
    if (seen) return seen;
    const t0 = performance.now(), resp = await siteFetch(url, { credentials: "same-origin" }, { expectJson: true });
    log(resp.ok ? "info" : "warn", `GET ${url} -> ${resp.status} (${Math.round(performance.now() - t0)} ms, gap ${PACE?.delay ?? "?"} ms)`);
    if (!resp.ok) throw new Error(`${url.split("?")[0]}: HTTP ${resp.status}`);
    if (!/json/i.test(resp.headers.get("content-type") || "json")) throw new Error(`${location.hostname} answered with a page instead of data. Open ${location.origin} in this tab, then try again.`);
    return resp.json();
  }
  // Run tasks with limited parallelism; the gate above still spaces the requests.
  // The number of lanes that really run is decided as it goes (parallelAllowed): enough to keep the site's one clock busy, never more than the hub learned the site tolerates.
  async function pool(items, size, worker) {
    let i = 0, active = 0, shown = 0; PARALLEL_WANTED = size;
    const lanes = Array.from({ length: Math.min(size, items.length) }, async () => {
      while (i < items.length) {
        const ok = parallelAllowed(size);
        if (ok !== shown && Date.now() - lastParLog > 15000) { shown = ok; lastParLog = Date.now(); const v = requestsView(); log("info", `parallel requests: ${ok} at once (answers take ${v.avgMs ?? "?"} ms, gap ${v.gap ?? "?"} ms; the site has taken up to ${v.cap ?? "?"} without a slow-down)`); }
        if (active >= ok) { await sleep(150); continue; }
        const mine = items[i++]; active++; try { await worker(mine); } finally { active--; }
      }
    });
    await Promise.all(lanes);
  }
  let lastParLog = 0;

  // what the other parts use
  Object.defineProperties(MSC, {
    fetchItemPage: { get: () => fetchItemPage, enumerable: true },
    usualOf: { get: () => usualOf, enumerable: true },
    fmt: { get: () => fmt, enumerable: true },
    lastBlock: { get: () => lastBlock, enumerable: true },
    walkListPages: { get: () => walkListPages, enumerable: true },
    itemsOnThisPage: { get: () => itemsOnThisPage, enumerable: true },
    checkpoint: { get: () => checkpoint, enumerable: true },
    rateLimit: { get: () => rateLimit, enumerable: true },
    JOB_SAY: { get: () => JOB_SAY, set: (v) => { JOB_SAY = v; }, enumerable: true },
    jobBanner: { get: () => jobBanner, set: (v) => { jobBanner = v; }, enumerable: true },
    PACE: { get: () => PACE, set: (v) => { PACE = v; }, enumerable: true },
    siteFetch: { get: () => siteFetch, enumerable: true },
    nap: { get: () => nap, enumerable: true },
    holdReload: { get: () => holdReload, enumerable: true },
    uploadIcon: { get: () => uploadIcon, enumerable: true },
    sendIngest: { get: () => sendIngest, enumerable: true },
    gate: { get: () => gate, enumerable: true },
    getJson: { get: () => getJson, enumerable: true },
    pool: { get: () => pool, enumerable: true },
    requestsView: { get: () => requestsView, enumerable: true },
  });
})();
