// The one gate every request to a site goes through (service worker only): one queue per site for every tab and the worker itself.
// A page asks "msc-slot" for its turn, sends, then says what came back with "msc-done". The rate and cool-down logic is pacer.js; the state is kept in
// chrome.storage.local, so it survives a stopped worker and a browser restart. Every limit is recorded with exact times and sent to the hub.
(() => {
  const P = globalThis.MSCPacer;
  const KEY = "msc.pacer.v1", HOLD_REPLY_MS = 20000, LEASE_MS = 35000, FORGET_MS = 90 * 86400000, TIMES_MAX = 2500;

  /** @param {{ hubGet: (path: string) => Promise<any>, hubPost: (path: string, body: any) => Promise<any>, now?: () => number, rand?: () => number }} io */
  function create({ hubPost, now = () => Date.now(), rand = Math.random }) {
    let states = {}, times = {}, seq = 0;
    const hubPace = {}, tat = {}, waiting = {}, leases = new Map(), timers = {};
    const ready = (async () => {
      try {
        states = (await chrome.storage.local.get(KEY))[KEY] || {};
        times = (await chrome.storage.session.get("sent")).sent || {};
        for (const [h, s] of Object.entries(states)) if (now() - (s.seen || 0) > FORGET_MS && s.cool < now()) delete states[h];
      } catch { /* memory only */ }
    })();
    const save = async () => { try { await chrome.storage.local.set({ [KEY]: states }); } catch (e) { console.warn("pacer state not saved", e); } };
    const state = (host) => (states[host] = P.migrate(states[host], host));
    // the pace is this side's alone: the hub only records it (its old learned gaps of 22 to 30 s stalled whole jobs)
    const gapOf = (host) => Math.max(state(host).gap, P.minGap(host));
    const capOf = (host) => { const s = state(host); return s.canary > 0 ? 1 : Math.max(1, s.cap); };
    const inFlight = (host) => { let n = 0; for (const [id, l] of leases) { if (now() > l.until) leases.delete(id); else if (l.host === host) n++; } return n; };
    const view = (host) => ({ delay: Math.round(gapOf(host)), parallelCap: capOf(host), avgMs: hubPace[host]?.avgMs ?? null, coolUntil: state(host).cool, ceiling: state(host).c });

    function pump(host) {
      clearTimeout(timers[host]); timers[host] = null;
      const q = (waiting[host] ||= []), s = state(host);
      while (q.length) {
        const t = now();
        if (s.cool > t) {
          const rest = q.splice(0);
          for (const w of rest) w.reply(s.coolKind === "block" ? { blocked: s.cool, wait: s.cool - t, banned: true } : { wait: s.cool - t, banned: true, again: true });
          return;
        }
        if (inFlight(host) >= capOf(host)) { timers[host] = setTimeout(() => pump(host), 500); return; }
        for (let i = q.length - 1; i >= 0; i--) { const d = P.dayWait(s, q[i].path, t); if (d) q.splice(i, 1)[0].reply({ blocked: t + d, wait: d, daily: true, banned: true }); }
        if (!q.length) return;
        const full = P.quotaWait(s, times[host] || [], t);   // the site's count per window is never exceeded
        if (full > HOLD_REPLY_MS) { for (const w of q.splice(0)) w.reply({ wait: full, banned: false, again: true }); return; }
        const start = Math.max(t + full, tat[host] || 0);
        if (start > t) { timers[host] = setTimeout(() => pump(host), start - t); return; }
        const [w] = q.splice(P.pickNext(q, t), 1);
        tat[host] = t + gapOf(host) * (1 + rand() * 0.2);   // jitter only ever slows
        const list = (times[host] ||= []); list.push(t);
        P.countDay(s, w.path, t);
        while (list.length > TIMES_MAX || (list.length && t - list[0] > 3600000)) list.shift();
        const lease = `l${t}-${++seq}`;
        leases.set(lease, { host, until: t + LEASE_MS, sentAt: t, epoch: s.epoch, gap: gapOf(host), inFlight: inFlight(host) + 1, path: w.path });
        try { chrome.storage.session.set({ sent: times }); } catch { /* memory only */ }
        w.reply({ lease, wait: 0, banned: false, pace: view(host) });
      }
    }

    /** A turn for one request. Resolves to { lease } to send now, { wait, again } to ask again later, or { blocked } (send nothing). */
    async function slot(host, cls = 1, path = "") {
      await ready;
      const s = state(host), t = now();
      // more than an hour off (a used-up day): say so and stop, instead of a tab waiting all night
      if (s.cool - t > 3600000) return { blocked: s.cool, wait: s.cool - t, daily: s.coolKind !== "block", banned: true };
      if (s.cool > t) return s.coolKind === "block" ? { blocked: s.cool, wait: s.cool - t, banned: true } : { wait: s.cool - t, banned: true, again: true };
      const day = P.dayWait(s, path, t);
      if (day) return { blocked: t + day, wait: day, daily: true, banned: true };
      const full = P.quotaWait(s, times[host] || [], t);
      const ahead = (waiting[host]?.length || 0) * gapOf(host) + Math.max(full, (tat[host] || 0) - t, 0);
      // never hold a reply longer than the worker is sure to live: wait here (worker timers run at full speed, a hidden page's do not), then "ask again"
      if (ahead > HOLD_REPLY_MS) { await new Promise((z) => setTimeout(z, Math.min(HOLD_REPLY_MS, ahead - HOLD_REPLY_MS / 2))); return { wait: 0, banned: false, again: true, held: true, ahead, pace: view(host) }; }
      return new Promise((reply) => { (waiting[host] ||= []).push({ cls, at: t, reply, path }); pump(host); });
    }

    /** What came back for a lease. Returns { kind, retry, wait, blocked, pace }. */
    async function done(host, lease, answer) {
      await ready;
      const l = leases.get(lease); leases.delete(lease);
      const s = state(host), t = now();
      const r = P.step(s, answer, { epoch: l?.epoch, sentAt: l?.sentAt, path: answer.path || l?.path, gap: l?.gap, inFlight: l?.inFlight, windows: P.windows(times[host] || [], t) }, t, rand);
      states[host] = r.state;
      await save();
      report(host, r, answer, l);
      pump(host);
      return { kind: r.kind, retry: r.retry, wait: Math.round(r.wait), blocked: r.kind === "block" ? r.state.cool : null, pace: view(host) };
    }

    function report(host, r, answer, l) {
      if (r.kind === "abort") return;
      const kind = r.kind === "ok" ? "ok" : r.kind === "limit" || r.kind === "block" ? "limit" : "error";
      const status = r.kind === "noanswer" ? "no-answer" : r.kind === "block" && answer.status !== 403 ? "challenge" : answer.status ?? null;
      const post = (path, body) => Promise.resolve(hubPost(path, body)).catch(() => null);
      post("/api/pace", { host, kind, status, wait_ms: Math.round(r.wait) || 0, parallel: l?.inFlight || 1, ms: answer.ms }).then((j) => { if (j?.pace) hubPace[host] = j.pace; });
      const e = r.episode;
      if (e) post("/api/rate-limits", { ...e, at: new Date(e.hit_at).toISOString() });
      if (r.cleared) post("/api/rate-limits", { host, cleared_at: new Date(r.cleared.cleared_at).toISOString() });
      const line = e ? { level: "warn", msg: `${e.kind} by ${host} (${e.status ?? "challenge"}): wait ${Math.round(e.wait_ms / 1000)} s (${e.src})`, data: e }
        : r.cleared ? { level: "info", msg: `${host} answers again ${Math.round(r.cleared.waited_ms / 1000)} s after the ${r.cleared.kind}`, data: r.cleared } : null;
      if (line) post("/api/ext-log", { lines: [{ t: new Date(now()).toISOString(), host: "background", step: "pacer", ...line }] });
    }

    /** Sites asked in the last 30 s (the icon run stays out of their way). */
    const busyHosts = () => Object.entries(times).filter(([, l]) => l.length && now() - l[l.length - 1] < 30000).map(([h]) => h);
    return { ready, slot, done, view, busyHosts, state };
  }

  /** May a page on `pageUrl` ask for turns on `host`? Its own site, plus the two hosts it reads files from. */
  function hostAllowed(pageUrl, host) {
    if (!pageUrl) return true;
    const site = (h) => h.split(".").slice(-2).join(".");
    const from = site(new URL(pageUrl).hostname);
    return site(host) === from || (from === "nexon.com" && host === "g.nexonstatic.com");
  }

  globalThis.MSCGate = { create, hostAllowed };
})();
