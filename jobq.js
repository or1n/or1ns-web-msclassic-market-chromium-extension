// MSClassic extension: several jobs at once. One runner per site across all tabs (Web Locks: freed by itself when a tab closes or dies), and a tracker
// that remembers which items are done, so a job cut off by a closed tab or a stopped worker carries on where it was; the hub's lease (claim, heartbeat,
// requeue) and its ranked order of what to read first. Tests: tests/outbox.test.mjs.
(() => {
  const MSC = globalThis.MSC || (globalThis.MSC = {});

  /** Runs fn while holding this site's lock; waits for the tab that has it (onWait says so). Without Web Locks it simply runs. */
  async function withSiteLock(host, fn, onWait = () => {}) {
    const locks = globalThis.navigator?.locks;
    if (!locks) return fn();
    const name = "msc-job:" + host;
    const got = await locks.request(name, { ifAvailable: true }, async (lock) => (lock ? { value: await fn() } : null));
    if (got) return got.value;
    onWait();
    return locks.request(name, fn);
  }

  /**
   * Progress of a job over many items. flush() sends what was collected, save(checkpoint) records the done ids: always in that order, every few items.
   * state: the job's stored checkpoint ({ done: [ids] }).
   */
  function tracker({ state, save, flush = async () => {}, every = 5 }) {
    const done = new Set(Array.isArray(state?.done) ? state.done : []);
    let since = 0, chain = Promise.resolve();
    const commit = () => (chain = chain.then(async () => { since = 0; const ids = [...done]; await flush(); await save({ done: ids }); }));
    return {
      todo: (ids) => ids.filter((id) => !done.has(id)),
      get size() { return done.size; },
      mark: (id) => { done.add(id); return ++since >= every ? commit() : chain; },
      commit,
    };
  }

  // ---- the hub's lease on a job: one runner over all browsers; an expired lease puts the job back in the queue ----
  const OWNER_KEY = "msc.owner", BEAT_MS = 30000;
  let owner = null;
  function ownerId() {
    if (owner) return owner;
    try { owner = globalThis.sessionStorage?.getItem(OWNER_KEY); } catch { /* storage blocked */ }
    owner ||= "tab-" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    try { globalThis.sessionStorage?.setItem(OWNER_KEY, owner); } catch { /* kept for this page only */ }
    return owner;
  }
  /**
   * Claims a job. null when another runner holds it; else { end(), lost() }: a heartbeat every 30 s until end(), and the job is given back when the page
   * closes. A hub that cannot answer does not stop the job (the site lock still holds).
   */
  async function claimLease(id, { onStop = () => {}, onLost = () => {} } = {}) {
    const call = (action) => MSC.hubCall(`/api/jobs/${id}/${action}`, "POST", { owner: ownerId() });
    if ((await call("claim"))?.status === 409) return null;
    let lost = false;
    const beat = setInterval(async () => {
      const r = (await call("heartbeat"))?.json;
      if (r?.lease_lost) { lost = true; clearInterval(beat); onLost(); }
      else if (r?.stop_requested) onStop();
    }, BEAT_MS);
    const give = () => { if (!lost) call("requeue"); };
    globalThis.addEventListener?.("pagehide", give);
    return { lost: () => lost, end() { clearInterval(beat); globalThis.removeEventListener?.("pagehide", give); } };
  }
  /** The ids with what the hub ranks as most due first. Nothing is dropped: ids the queue does not name keep their order at the end. */
  function byNeed(ids, queue, keyOf = (id) => id) {
    const rank = new Map((queue || []).map((q, i) => [q[0], i]));
    return ids.map((id, i) => [id, rank.get(keyOf(id)) ?? rank.size + i]).sort((a, b) => a[1] - b[1]).map((x) => x[0]);
  }
  async function needOrder(site, ids, keyOf) {
    try { return byNeed(ids, (await MSC.hubCall(`/api/need?site=${encodeURIComponent(site)}&queue=1&limit=2000`))?.json?.queue, keyOf); } catch { return ids; }
  }
  /** "I looked and there was nothing new" (the hub's queue learns how often an item changes). Lost when the hub is off: only an estimate. */
  const polled = (site, ds, id) => { try { MSC.hubCall("/api/item-poll", "POST", { site, ds, ids: [id] })?.catch?.(() => {}); } catch { /* hub off */ } };

  Object.defineProperties(MSC, {
    ownerId: { get: () => ownerId, enumerable: true },
    claimLease: { get: () => claimLease, enumerable: true },
    byNeed: { get: () => byNeed, enumerable: true },
    needOrder: { get: () => needOrder, enumerable: true },
    polled: { get: () => polled, enumerable: true },
    withSiteLock: { get: () => withSiteLock, enumerable: true },
    tracker: { get: () => tracker, enumerable: true },
  });
})();
