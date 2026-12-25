// MSClassic extension: polite fetching. One paced gate per site, rate-limit waits you can watch, item pages and list pages.
(() => {
  const MSC = globalThis.MSC;
  if (!MSC) return;   // core.js stopped early (a local app page): nothing to do here
  const {
    DELAY_MS, banner, clean, ctl, guessCategory, hideBanner, hubCall, itemIdOf,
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
    const saved = [];
    for (const items of MSC.logic.chunkBySize(payload.items, 4e6)) saved.push(...((await sendToHub("/api/ingest", { ...payload, items }))?.saved || []));
    return { saved };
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

  // item pages go through the same learned pace as the data calls, and a "slow down" (429/503) waits (Retry-After, else longer
  // each time, up to 2 minutes) and tries the same page again: a scan that hit the limit used to skip every item left in a second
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
    let resp, backoff = 5000;
    const was = ctl.stopped;
    for (let attempt = 1; attempt <= 8; attempt++) {
      await gate();
      try { resp = await tfetch(`/items/${id}`, { credentials: "same-origin" }); }
      catch (e) { if (e?.name === "TimeoutError") { resp = { status: "timeout", ok: false, headers: new Headers() }; log("warn", `item page ${id}: no answer in 30 s, trying again (attempt ${attempt} of 8)`); continue; } resp = { status: 429, ok: false, headers: new Headers() }; }   /* blocked (Cloudflare 1015): treat as a slow-down */
      if (resp.status !== 429 && resp.status !== 503 && resp.status !== 403) { paceEvent(resp.ok ? "ok" : "error", resp.status, `/items/${id}`, 0, resp._msc); break; }
      const ra = Number(resp.headers.get("retry-after")), wait = Number.isFinite(ra) && ra > 0 ? ra * 1000 : Math.max(backoff, 300000);
      paceEvent("limit", resp.status, `/items/${id}`, wait, resp._msc); noticeRate(wait, `/items/${id}`);
      log("warn", `item page ${id}: site said slow down (${resp.status}), waiting ${Math.round(wait / 1000)} s (attempt ${attempt} of 8)`);
      backoff = Math.min(backoff * 2, 120000); await rateWait(wait + Math.random() * 1000, Number.isFinite(ra) && ra > 0 ? `the site said to wait ${ra} s (Retry-After)` : `HTTP ${resp.status}, no wait time given, so our rule waits ${Math.round(wait / 60000)} min`, was);
    }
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
  let nextSlot = 0;
  let extraDelay = 0;
  const rateLimit = { hits: 0, lastAt: null, waitedMs: 0 };
  // A rate-limit wait you can watch: a live countdown in the panel (every second) and in the app that asked (every 10 s), with why it waits that long.
  let JOB_SAY = null;   /* set while a job runs: sends a line to the app's progress */
  async function rateWait(ms, why, was = ctl.stopped) {
    if (ms >= 60000) try { chrome.runtime.sendMessage({ type: "msc-ban", host: location.hostname, until: Date.now() + ms }); } catch { /* extension reloading */ }   /* every tab holds too */
    const end = Date.now() + ms, at = new Date(end).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    let lastPost = 0;
    while (Date.now() < end) {
      const left = Math.max(0, Math.ceil((end - Date.now()) / 1000)), mm = Math.floor(left / 60), ss = String(left % 60).padStart(2, "0");
      const t = `Rate limited by ${location.hostname}: ${why}. Trying again in ${mm}:${ss} (at ${at}).`;
      try { banner(`MSClassic: ${t}`, { kind: "warn" }); } catch { /* panel not ready */ }
      if (JOB_SAY && Date.now() - lastPost > 10000) { lastPost = Date.now(); try { JOB_SAY(t); } catch { /* hub off */ } }
      await nap(Math.min(1000, end - Date.now()), was);
    }
  }
  const noticeRate = (waitMs, url) => { rateLimit.hits++; rateLimit.lastAt = new Date().toISOString(); rateLimit.waitedMs += waitMs; try { /* the live countdown (rateWait) shows the wait */ } catch { /* banner not ready */ } try { sendToHub("/api/rate-limits", { host: location.hostname, path: String(url).split("?")[0], wait_ms: waitMs, at: rateLimit.lastAt }); } catch { /* hub off */ } };          // grows after a 429 (too many requests), shrinks again while all is well
  // While any scan runs (panel or app job) a small bar offers Pause and Stop; it goes away when the reading is idle.
  let barTimer = null, jobBanner = false;
  function touchBar() {
    if (jobBanner) return;
    try { banner(ctl.paused ? "MSClassic: paused" : `MSClassic: reading ${location.hostname}: ${(() => { const v = requestsView(); return `${v.sent} request${v.sent === 1 ? "" : "s"} in flight${v.queued ? `, ${v.queued} waiting` : ""}, ${v.perMin} in the last minute`; })()}`, { actions: [{ label: ctl.paused ? "Resume" : "Pause", run: () => { ctl.paused = !ctl.paused; touchBar(); } }, { label: "Stop and keep what was read", run: () => { ctl.stopped = true; ctl.paused = false; hideBanner(); } }] }); } catch { /* banner not ready */ }
    clearTimeout(barTimer);
    barTimer = setTimeout(() => { if (!ctl.paused) { try { hideBanner(); } catch { /* ignore */ } } }, 4000);
  }
  // The pace (gap between requests) is learned in the hub (lib/pace.mjs, /api/pace): every answer is reported, the hub sends back
  // the new gap. Without the hub the old fixed gap with a small back-off is used.
  let PACE = null;
  async function loadPace() {
    if (PACE) return PACE;
    try { const r = await hubCall("/api/pace?host=" + encodeURIComponent(location.hostname)); PACE = (r?.json || r?.data || r)?.pace || null; } catch { /* hub off */ }
    if (!PACE) { PACE = { delay: DELAY_MS, local: true }; log("warn", `pace: hub not reached, fixed ${DELAY_MS} ms gap with back-off`); }
    else log("info", `pace for ${location.hostname}: ${PACE.delay} ms between requests${PACE.limitAt ? `; slowed down before at ${PACE.limitAt} ms (${PACE.limitAtTs})` : ""}; ${PACE.hits || 0} slow-downs in ${PACE.total || 0} requests`, { pace: PACE });
    return PACE;
  }
  async function paceEvent(kind, status, url, waitMs = 0, meta = null) {
    if (kind === "error" && status >= 400 && status < 500 && status !== 403 && status !== 429) kind = "ok";   /* 404 and the like: the site answered fine, the item just is not there */
    if (!PACE || PACE.local) { extraDelay = kind === "ok" ? Math.max(0, extraDelay - 5) : Math.min(1500, extraDelay + 150); if (PACE) PACE.delay = DELAY_MS + extraDelay; return; }
    const before = PACE.delay;
    try { const r = await hubCall("/api/pace", "POST", { host: location.hostname, kind, status, wait_ms: waitMs, parallel: meta?.parallel, ms: meta?.ms }); const np = (r?.json || r?.data || r)?.pace; if (np) PACE = np; } catch { /* keep the last pace */ }
    if (PACE.delay !== before) log(kind === "ok" ? "info" : "warn", `pace ${before} → ${PACE.delay} ms: ${PACE.history?.at(-1)?.why || kind}${url ? " (" + String(url).split("?")[0] + ")" : ""}`, { pace: { delay: PACE.delay, limitAt: PACE.limitAt, hits: PACE.hits, okRun: PACE.okRun, statuses: PACE.statuses } });
  }
  // Every request to a site goes through here (or getJson / fetchItemPage, which do the same): the extension decides the speed from what
  // it learned for that site (hub /api/pace), whatever app or button asked. A slow-down answer is reported with its Retry-After.
  async function siteFetch(url, opts = {}) {
    await gate();
    let r;
    try { r = await tfetch(url, opts); }
    catch (e) { if (e?.name !== "AbortError" && e?.name !== "TimeoutError") paceEvent("limit", "blocked", String(url), 300000); throw e; }
    const slow = r.status === 429 || r.status === 503 || r.status === 403, ra = Number(r.headers.get("retry-after"));
    paceEvent(slow ? "limit" : r.ok ? "ok" : "error", r.status, String(url), slow && Number.isFinite(ra) && ra > 0 ? ra * 1000 : 0, r._msc);
    return r;
  }
  let lastGateLog = 0;
  async function gate() {
    const qid = ++reqSeq; INFLIGHT.set(qid, { id: qid, url: "waiting for its turn", t0: Date.now(), state: "queued" });
    try { return await gateInner(); } finally { INFLIGHT.delete(qid); }
  }
  async function gateInner() {
    const was = ctl.stopped;
    touchBar();
    await loadPace();
    // the slot comes from the extension's one clock per site (background.js), shared by every tab; this tab's own clock only if that is unreachable
    let wait = null, banned = false;
    try { const r = await chrome.runtime.sendMessage({ type: "msc-slot", host: location.hostname, delay: PACE.delay }); wait = r?.wait; banned = !!r?.banned; } catch { /* extension reloading */ }
    if (!Number.isFinite(wait)) { const now = Date.now(); wait = Math.max(0, nextSlot - now); nextSlot = Math.max(now, nextSlot) + PACE.delay; }
    // say what the wait is: a block (until it ends), or this page's own requests lined up behind each other (a job runs several at once, each takes the next turn on the site's one clock). Never "another tab" without knowing, and at most once in 30 s.
    if (wait > 1500 && Date.now() - lastGateLog > 30000 && (banned || wait > 3 * PACE.delay + 1500)) { lastGateLog = Date.now(); log("info", banned ? `waiting ${Math.round(wait / 1000)} s: the site blocked us, the wait ends with the block` : `waiting ${Math.round(wait / 1000)} s: this page has ${Math.max(1, Math.round(wait / PACE.delay))} requests queued on the site's one clock (gap ${PACE.delay} ms)`); }
    if (wait) await nap(wait, was);
  }
  // A polite GET: honours Retry-After on 429/503, backs off exponentially, and slows every later request down a little.
  async function getJson(url, tries = 6) {
    let backoff = 2000;
    const was = ctl.stopped;
    for (let attempt = 1; ; attempt++) {
      await gate();
      const t0 = performance.now();
      let resp;
      try { resp = await tfetch(url, { credentials: "same-origin" }); }
      catch (e) {
        if (e?.name === "TimeoutError" && attempt < tries) { log("warn", `GET ${url.split("?")[0]}: no answer in 30 s, asking again (attempt ${attempt} of ${tries})`); continue; }
        // the request never got an answer (site down, blocked, offline, or a challenge page): say so, wait and try again
        log("error", `GET ${url.split("?")[0]} got no answer (${e.message}). Page title: "${document.title}", online: ${navigator.onLine}, attempt ${attempt} of ${tries}`, { name: e?.name, stack: String(e?.stack || "").slice(0, 800) });
        /* "Failed to fetch" on a site that answers pages is Cloudflare's block (error 1015, no CORS headers): a slow-down, and
           retrying every few seconds only makes the ban longer; wait for it to lift (5 min, then 10, 20, up to 40) */
        const w = Math.min(300000 * 2 ** (attempt - 1), 2400000); paceEvent("limit", "blocked", url, w);
        if (attempt < tries) { noticeRate(w, url); log("warn", `blocked by ${location.hostname} (rate limit): waiting ${Math.round(w / 60000)} min before trying again`); await rateWait(w, `blocked, the site gives no wait time, so our rule waits ${Math.round(w / 60000)} min (5, then 10, 20, 40)`, was); continue; }
        throw new Error(`${location.hostname} did not answer (network error or blocked). Open ${location.origin} in this tab and check it loads, then try again.`);
      }
      // what the site said: status, time, size and the headers that tell about limits, caching and bot checks
      const H = {}; for (const k of ["retry-after", "x-ratelimit-limit", "x-ratelimit-remaining", "x-ratelimit-reset", "ratelimit-limit", "ratelimit-remaining", "ratelimit-reset", "content-type", "content-length", "cf-ray", "cf-cache-status", "age", "server"]) { const v = resp.headers.get(k); if (v) H[k] = v; }
      const ms = Math.round(performance.now() - t0);
      log(resp.ok ? "info" : "warn", `GET ${url} -> ${resp.status} (${ms} ms, gap ${PACE?.delay ?? DELAY_MS} ms, attempt ${attempt})`, { status: resp.status, ms, headers: H, attempt });
      // a site that is about to limit us says so in its headers: slow down before the 429
      const left = Number(H["x-ratelimit-remaining"] ?? H["ratelimit-remaining"]);
      if (Number.isFinite(left) && left <= 2) { log("warn", `only ${left} requests left in this window (headers): slowing down first`, { headers: H }); paceEvent("limit", "remaining-" + left, url); }
      if (resp.ok) {
        // a challenge or login page instead of the data: the request was not really answered
        if (!/json/i.test(H["content-type"] || "json")) { const txt = await resp.text(); log("error", `expected JSON from ${url.split("?")[0]} but got ${H["content-type"]} (${txt.length} chars): "${txt.replace(/\s+/g, " ").slice(0, 300)}"`, { headers: H }); paceEvent("limit", "challenge", url); if (attempt < tries) { await sleep(PACE?.delay * 4 || 3000); continue; } throw new Error(`${location.hostname} answered with a page instead of data (bot check or login?). Open ${location.origin} in this tab, then try again.`); }
        paceEvent("ok", resp.status, url, 0, resp._msc); return resp.json();
      }
      if ((resp.status === 429 || resp.status === 503 || (resp.status === 403 && attempt <= 3)) && attempt < tries) {   // 403 is often a short bot-check or rate block: wait and retry a few times, politely (no disguise); if it stays, the error says so
        const ra = Number(resp.headers.get("retry-after")), given = Number.isFinite(ra) && ra > 0;
        // a 403 here is Cloudflare's block (error 1015) already starting: asking again in seconds only makes it longer, so it waits like a block
        const blockWait = Math.min(300000 * 2 ** (attempt - 1), 2400000);
        const wait = given ? ra * 1000 : resp.status === 403 ? blockWait : backoff;
        paceEvent("limit", resp.status, url, wait, resp._msc);
        noticeRate(wait, url);
        log("warn", `site said slow down (${resp.status}): waiting ${Math.round(wait / 1000)} s, attempt ${attempt} of ${tries}`);
        backoff = Math.min(backoff * 2, 60000);
        await rateWait(wait + Math.random() * 500, given ? `the site said to wait ${ra} s (Retry-After)` : resp.status === 403 ? `HTTP 403 (a block), no wait time given, so our rule waits ${Math.round(wait / 60000)} min (5, then 10, 20, 40)` : `HTTP ${resp.status}, no wait time given, so our rule waits ${Math.round(wait / 1000)} s (doubling each time)`, was);
        continue;
      }
      throw new Error(`${url.split("?")[0]}: HTTP ${resp.status}`);
    }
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
