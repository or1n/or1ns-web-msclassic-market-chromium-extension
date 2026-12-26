// How fast one site may be asked. Pure (no browser, no clock of its own, `now` and `rand` come in): tests/pacer.test.mjs.
// Two brakes: a gap between requests (AIMD: a limit slows it, good answers win it back within minutes) and a count per sliding window
// that is never exceeded. The counts come from what each site's limits showed in the logs, or from its documentation (meso.watch: 60 a minute).
// A limit lowers the counts to 85 % of what was sent, for 6 hours only. Jitter only ever slows. A block (403, challenge page) stops: no
// timer retry, a cool-down that grows with each one.
(() => {
  const HOUR = 3600000, DAY = 24 * HOUR, FORGET = 6 * HOUR;
  // min/start: ms between requests; cap/max: requests in flight (first and highest); q: { window in seconds: requests }
  const SITES = {
    "cozy.markets": { min: 100, start: 150, cap: 4, max: 6, q: { 10: 40, 60: 100, 600: 900 } },   // a batch of 100, then a pause until the minute is over: 429s at 121 and at 244 sent in a first minute, the second with an hour's wait
    "meowdb.com": { min: 250, start: 300, cap: 3, max: 4, q: { 60: 90, 600: 360 }, day: { n: 280, path: "item-price-history" } },   // history reads are counted per UTC day: locked out at about 300 on two days, at 4 a second and at 1 a second alike
    "meso.watch": { min: 250, start: 300, cap: 2, max: 2, q: { 60: 58 } },   // documented: 60 a minute
    "cdn.meowdb.com": { min: 100, start: 150, cap: 4, max: 6 },
    "classicrank.com": { min: 800, start: 800, cap: 2, max: 2, q: { 60: 40 } },
    "kerning.gg": { min: 800, start: 800 }, "www.g2g.com": { min: 800, start: 800 }, "www.nexon.com": { min: 1000, start: 1000 }, "g.nexonstatic.com": { min: 1000, start: 1000 },
  };
  const OTHER = { min: 600, start: 600 };
  const site = (host) => ({ cap: 2, max: 4, q: {}, ...(SITES[host] || OTHER) });
  const MIN_GAP = Object.fromEntries(Object.entries(SITES).map(([h, c]) => [h, c.min]));
  const V = 2, R_MIN = 1 / 30, OK_STEP = 30, STEP_MS = 60000, CAP_STEP = 100, HISTORY = 30;
  const minGap = (host) => site(host).min;

  /** Retry-After in both forms (seconds, or an HTTP date) as milliseconds; 0 when absent or unreadable. Never shortened below what the site said (7 days at most). */
  function retryAfterMs(value, now) {
    if (value == null || String(value).trim() === "") return 0;
    const t = String(value).trim();
    const ms = /^\d+(\.\d+)?$/.test(t) ? Number(t) * 1000 : Date.parse(t) - now;
    return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 7 * DAY) : 0;
  }

  /** One answer -> "ok" | "limit" | "block" | "server" | "noanswer" | "abort". */
  function classify(a, now) {
    if (a.abort) return "abort";
    if (a.error) return a.online === false ? "abort" : "noanswer";   // offline is not the site's doing
    const s = Number(a.status);
    if (a.cfMitigated === "challenge" || s === 403 || a.challenge) return "block";
    if (s === 429 || (s === 503 && retryAfterMs(a.retryAfter, now))) return "limit";
    if (s >= 500) return "server";
    return "ok";   // 2xx, 304 and the plain 4xx: the site answered fine
  }

  function newState(host) {
    return { v: V, host, gap: site(host).start, c: null, cAt: 0, epoch: 0, cool: 0, coolKind: null, strikes: [], okRun: 0, limitRun: 0, noRun: 0, changed: 0, hold: 0, cap: site(host).cap, capRun: 0, canary: 0, open: null, history: [], seen: 0, learned: {} };
  }

  /** A state saved by an older version starts fresh; a running cool-down, the blocks and the record of limits are kept. */
  function migrate(state, host) {
    if (state && state.v === V) return state;
    const s = newState(host);
    if (!state) return s;
    return { ...s, cool: state.cool || 0, coolKind: state.coolKind ?? null, strikes: state.strikes || [], history: state.history || [], epoch: state.epoch || 0, seen: state.seen || 0 };
  }

  /** The counts allowed now: the site's own, lowered by what a limit in the last 6 hours showed. */
  function quotas(s, now) {
    const q = { ...site(s.host).q };
    for (const [w, l] of Object.entries(s.learned || {})) if (l.until > now) q[w] = Math.min(q[w] ?? Infinity, l.n);
    return q;
  }
  /** How long until one more request fits every window (0: now). `times` are the send times, oldest first. */
  function quotaWait(s, times, now) {
    let wait = 0;
    for (const [w, n] of Object.entries(quotas(s, now))) {
      const ms = Number(w) * 1000, recent = times.filter((t) => now - t < ms);
      if (recent.length >= n) wait = Math.max(wait, recent[recent.length - n] + ms - now);
    }
    return wait;
  }

  const utcDay = (now) => Math.floor(now / DAY);
  /** A daily limit on one kind of request (by path): how long until one more may be sent (0: now; else until the next UTC day). */
  function dayWait(s, path, now) {
    const d = site(s.host).day;
    if (!d || !String(path || "").includes(d.path) || s.day?.d !== utcDay(now) || s.day.n < d.n) return 0;
    return (utcDay(now) + 1) * DAY + 30000 - now;
  }
  /** Counts one request against the daily limit (kept in the state, so a reload or restart does not forget it). */
  function countDay(s, path, now) {
    const d = site(s.host).day;
    if (d && String(path || "").includes(d.path)) s.day = { d: utcDay(now), n: (s.day?.d === utcDay(now) ? s.day.n : 0) + 1 };
  }

  /** The state with its age taken off: a ceiling and a lowered count are forgotten after 6 hours, a strike after a week. */
  function aged(state, now) {
    const s = { ...migrate(state, state.host) };
    s.strikes = (s.strikes || []).filter((t) => now - t < 7 * DAY);
    s.learned = Object.fromEntries(Object.entries(s.learned || {}).filter(([, l]) => l.until > now));
    if (s.c && now - s.cAt >= FORGET) s.c = null;
    return s;
  }

  /**
   * The next state after one answer. req: { epoch, sentAt, path, gap, inFlight, windows:{n10,n60,n600,n3600} }.
   * Returns { state, kind, wait (ms before the same request may be tried again), retry, episode (a limit or block that began), cleared (an episode that ended) }.
   */
  function step(prev, answer, req, now, rand = Math.random) {
    const s = aged(prev, now), kind = classify(answer, now), out = { state: s, kind, wait: 0, retry: false, episode: null, cleared: null };
    s.seen = now;
    if (kind === "abort") return out;
    if (kind === "server") { s.okRun = 0; out.retry = true; out.wait = 2000 + rand() * 4000; return out; }
    if (kind === "noanswer") {
      s.okRun = 0; s.noRun++;
      if (s.noRun >= 3) { s.cool = Math.max(s.cool, now + 10 * 60000); s.coolKind = "limit"; s.noRun = 0; return out; }
      out.retry = true; out.wait = 30000 + rand() * 60000; return out;
    }
    s.noRun = 0;
    if (kind === "ok") {
      s.limitRun = 0;
      if (s.open && !(s.cool - now > HOUR)) { out.cleared = { ...s.open, cleared_at: now, waited_ms: now - s.open.hit_at }; s.history = [...s.history.slice(-(HISTORY - 1)), out.cleared]; s.open = null; }
      if (s.canary > 0 && --s.canary === 0) s.cap = Math.max(s.cap, 1);
      if (now >= s.hold) {
        if (++s.capRun >= CAP_STEP && s.cap < site(s.host).max) { s.cap++; s.capRun = 0; }
        if (++s.okRun >= OK_STEP && now - s.changed >= STEP_MS) {
          const rMax = 1000 / minGap(s.host), r = 1000 / s.gap, goal = s.c ? Math.min(rMax, 0.9 * s.c) : rMax;
          const next = s.c ? r + 0.5 * Math.max(0, goal - r) : Math.min(goal, r * 1.25);
          if (next > r) { s.gap = Math.max(minGap(s.host), 1000 / next); s.changed = now; }
          s.okRun = 0;
        }
      }
      // the site says the window is nearly used up: wait it out before it has to say 429 (not counted as a limit)
      const left = Number(answer.remaining), reset = Number(answer.reset);
      if (Number.isFinite(left) && left <= 2 && Number.isFinite(reset) && reset > 0) {
        const ms = reset > 1e9 ? reset * 1000 - now : reset * 1000;
        if (ms > 0) { s.cool = Math.max(s.cool, now + Math.min(ms, HOUR)); s.coolKind = "limit"; }
      }
      return out;
    }
    // limit or block
    const ra = retryAfterMs(answer.retryAfter, now), block = kind === "block";
    s.okRun = 0; s.capRun = 0;
    if (req.epoch == null || req.epoch === s.epoch) {   // many requests in flight that all got the same answer cut once
      const sent = 1000 / s.gap, n60 = req.windows?.n60 || 0, seen = n60 >= 30 ? n60 / 60 : sent;
      s.c = Math.min(s.c || Infinity, seen); s.cAt = now;
      s.gap = 1000 / Math.max(R_MIN, (block ? 0.5 : 0.7) * Math.min(sent, seen));
      s.epoch++; s.cap = 1; s.canary = 3; s.changed = now; s.hold = now + (block ? 2 * HOUR : 5 * 60000); s.limitRun++;
      for (const [w, n] of [[60, n60], [600, req.windows?.n600 || 0]]) if (n >= 30) s.learned = { ...s.learned, [w]: { n: Math.floor(0.85 * n), until: now + FORGET } };
      if (block) s.strikes = [...s.strikes, now];
    }
    let wait;
    if (block) {
      const n = s.strikes.filter((t) => now - t < DAY).length, base = n >= 3 ? DAY : Math.min(DAY, 30 * 60000 * Math.pow(2, Math.max(0, n - 1)));
      wait = Math.max(ra, base) * (1 + 0.1 * rand());
    } else {
      const b = Math.min(HOUR, 60000 * Math.pow(2, Math.min(6, s.limitRun - 1)));
      // a long wait is the site's clock (the next day): wait that long and a little more, not a tenth more
      wait = ra > HOUR ? ra + 30000 + rand() * 90000 : ra ? ra * (1 + 0.1 * rand()) : b / 2 + rand() * (b / 2);
      out.retry = true;
    }
    s.cool = Math.max(s.cool, now + wait); s.coolKind = block ? "block" : s.coolKind === "block" && prev.cool > now ? "block" : "limit";
    out.wait = s.cool - now;
    if (!s.open) {
      s.open = { host: s.host, kind, status: answer.status ?? null, path: String(req.path || "").split("?")[0].slice(0, 200), sent_at: req.sentAt ?? null, hit_at: now, gap_ms: Math.round(req.gap ?? prev.gap), in_flight: req.inFlight ?? 1, ...(req.windows || {}), retry_after_ms: ra || null, wait_ms: Math.round(s.cool - now), src: ra ? "header" : "rule", epoch: s.epoch };
      out.episode = s.open;
    }
    return out;
  }

  /** How many requests were sent in the last 10 s, minute, 10 minutes and hour. */
  const windows = (times, now) => ({ n10: times.filter((t) => now - t < 10000).length, n60: times.filter((t) => now - t < 60000).length, n600: times.filter((t) => now - t < 600000).length, n3600: times.filter((t) => now - t < HOUR).length });

  /** Which waiting request goes next: class 0 (a click) before 1 (a job) before 2 (background); one that waited a minute moves up a class; then oldest first. */
  function pickNext(waiting, now) {
    let best = -1, bk = null;
    for (let i = 0; i < waiting.length; i++) {
      const w = waiting[i], k = [Math.max(0, w.cls - Math.floor((now - w.at) / 60000)), w.at];
      if (!bk || k[0] < bk[0] || (k[0] === bk[0] && k[1] < bk[1])) { best = i; bk = k; }
    }
    return best;
  }

  globalThis.MSCPacer = { MIN_GAP, site, minGap, retryAfterMs, classify, newState, migrate, quotas, quotaWait, dayWait, countDay, aged, step, windows, pickNext };
})();
