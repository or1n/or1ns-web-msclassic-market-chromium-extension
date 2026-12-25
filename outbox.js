// Nothing scanned is lost when the hub is off (service worker only). A capture POST is stored first (IndexedDB), then sent oldest first and deleted only
// on a 2xx. Each entry has its own Idempotency-Key, reused on every resend. Large row lists are stored in parts. Shop and user names are removed here,
// before anything is kept or sent. Tests: tests/outbox.test.mjs (with a store in memory).
(() => {
  // POSTs that carry something read from a site. Everything else (pace, jobs, token, log) is live only.
  const CAPTURE = /^\/api\/(ingest|price-points|sales|market-snapshot|item-detail|item-places|catalog|meso-prices|megaphone|megaphone\/feed|classicrank\/page|external-ids|nexon\/post|ledger\/capture|meowdb\/(api-capture|card)|mesowatch\/(item|sold|list|recent)|site\/(item-sources|item-history|item-charts|deals|shop|pulse)|icons\/\d+)$/;
  const NAMED = /^\/api\/(ingest|price-points|sales|megaphone\/feed|mesowatch\/(item|sold|list|recent)|site\/(deals|shop))$/;
  const NAME_KEYS = new Set(["seller", "shop", "shop_title", "owner"]);
  const SPLIT = { "/api/ingest": "items", "/api/catalog": "items", "/api/sales": "rows", "/api/mesowatch/sold": "rows" };
  const CHUNK = 4e6, MAX_ENTRIES = 2000, MAX_BYTES = 100e6, DEAD_MAX = 50, BACKOFF_MAX = 5 * 60000, ITEM_TRIES = 5, ANSWERED_TRIES = 20;

  /** A copy of a capture body without shop names and user names. */
  function scrub(path, body) {
    if (!NAMED.test(path)) return body;
    const walk = (v) => (Array.isArray(v) ? v.map(walk) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => !NAME_KEYS.has(k)).map(([k, x]) => [k, walk(x)])) : v);
    return walk(body);
  }
  /** The body as one or more bodies whose list part stays under max characters of JSON. */
  function split(path, body, max = CHUNK) {
    const key = SPLIT[path], list = key && body?.[key];
    if (!Array.isArray(list) || JSON.stringify(body).length <= max) return [body];
    const out = []; let part = [], size = 0;
    for (const x of list) {
      const n = JSON.stringify(x).length + 1;
      if (part.length && size + n > max) { out.push({ ...body, [key]: part }); part = []; size = 0; }
      part.push(x); size += n;
    }
    if (part.length) out.push({ ...body, [key]: part });
    return out;
  }
  /** Several hub answers as one: numbers add up, lists join, anything else keeps the last value. */
  const merge = (list) => list.reduce((a, j) => {
    for (const [k, v] of Object.entries(j || {})) a[k] = typeof v === "number" && typeof a[k] === "number" ? a[k] + v : Array.isArray(v) && Array.isArray(a[k]) ? a[k].concat(v) : v;
    return a;
  }, {});

  /** The IndexedDB store: entries keyed by an increasing number; "dead" holds what the hub refused. */
  function idbStore(name = "msc-outbox") {
    let db = null;
    const req = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const open = () => (db ||= new Promise((ok, no) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => { for (const s of ["queue", "dead"]) r.result.createObjectStore(s, { keyPath: "n", autoIncrement: true }); };
      r.onsuccess = () => ok(r.result); r.onerror = () => { db = null; no(r.error); };
    }));
    const tx = async (s, mode) => (await open()).transaction(s, mode).objectStore(s);
    return {
      add: async (s, e) => req((await tx(s, "readwrite")).add(e)),
      first: async (s) => (await req((await tx(s, "readonly")).getAll(null, 1)))[0] || null,
      put: async (s, e) => req((await tx(s, "readwrite")).put(e)),
      del: async (s, n) => req((await tx(s, "readwrite")).delete(n)),
      count: async (s) => req((await tx(s, "readonly")).count()),
      bytes: async (s) => (await req((await tx(s, "readonly")).getAll())).reduce((a, e) => a + (e.bytes || 0), 0),
    };
  }

  /**
   * @param {{ store: any, send: (path: string, body: string, key: string) => Promise<{ status: number, json: any }>, wake?: (on: boolean) => void, now?: () => number, newId?: () => string }} io
   */
  function create({ store, send, wake = () => {}, now = () => Date.now(), newId = () => crypto.randomUUID() }) {
    let chain = Promise.resolve(), size = null;
    const results = new Map();
    const serial = (fn) => (chain = chain.then(fn, fn));

    const backoff = (tries) => now() + Math.min(BACKOFF_MAX, 2000 * 2 ** (tries - 1));
    async function toDead(e, status) {
      await store.del("queue", e.n); if (size) size -= e.bytes;
      await store.add("dead", { id: e.id, path: e.path, body: e.body, bytes: e.bytes, status, at: now() });
      if ((await store.count("dead")) > DEAD_MAX) await store.del("dead", (await store.first("dead")).n);
    }
    /** The hub stored some items of a scan and not others: only the failed ones stay, as a new request (new key: the body changed). */
    async function keepFailed(e, failed) {
      const body = JSON.parse(e.body), bad = new Set(failed.map(Number)), some = (body.items || []).filter((x) => bad.has(Number(x.item_id)));
      if (some.length && some.length < body.items.length) { const text = JSON.stringify({ ...body, items: some }); if (size) size += text.length - e.bytes; Object.assign(e, { id: newId(), body: text, bytes: text.length }); }
    }
    async function drainNow() {
      for (;;) {
        const e = await store.first("queue");
        if (!e) { wake(false); return; }
        if (e.nextAt > now()) { wake(true); return; }
        let r; try { r = await send(e.path, e.body, e.id); } catch (err) { r = { status: 0, json: { error: String(err) } }; }
        const failed = e.path === "/api/ingest" && Array.isArray(r.json?.failed) && r.json.failed.length ? r.json.failed : null;
        if (failed) {
          await keepFailed(e, failed);
          if (++e.tries >= ITEM_TRIES) { await toDead(e, r.status); continue; }
          e.nextAt = backoff(e.tries); await store.put("queue", e); wake(true); return;
        }
        if (r.status >= 200 && r.status < 300) { await store.del("queue", e.n); if (size) size -= e.bytes; if (results.has(e.id)) results.set(e.id, r); continue; }
        if ([400, 403, 404, 413, 415, 422].includes(r.status)) {   // the hub will never take it: keep it aside, do not block the rest
          if (results.has(e.id)) results.set(e.id, r);
          await toDead(e, r.status);
          continue;
        }
        e.tries++;
        if (r.status >= 500 && e.tries >= ANSWERED_TRIES) { await toDead(e, r.status); continue; }   // the hub runs and keeps failing on it: do not block the rest for ever
        e.nextAt = backoff(e.tries); await store.put("queue", e); wake(true); return;
      }
    }
    const drain = () => serial(drainNow);

    /** Store a capture, then try to send. Resolves like the hub relay: { ok, status, json }; queued: true when it is kept for later. */
    async function post(path, body) {
      const parts = split(path, scrub(path, body)).map((b) => { const text = JSON.stringify(b); return { id: newId(), path, body: text, bytes: text.length, created: now(), tries: 0, nextAt: 0 }; });
      const kept = await serial(async () => {
        size ??= await store.bytes("queue");
        if ((await store.count("queue")) + parts.length > MAX_ENTRIES || size + parts.reduce((a, p) => a + p.bytes, 0) > MAX_BYTES) return false;
        for (const p of parts) { results.set(p.id, null); await store.add("queue", { ...p }); size += p.bytes; }
        const head = await store.first("queue");   // a new capture is worth one more try now
        if (head?.nextAt > now()) { head.nextAt = 0; await store.put("queue", head); }
        return true;
      });
      if (!kept) return { ok: false, status: 507, error: "the outbox is full (is the hub running?)", json: null };
      await drain();
      const got = parts.map((p) => { const r = results.get(p.id); results.delete(p.id); return r; });
      const refused = got.find((r) => r && !(r.status >= 200 && r.status < 300));
      if (refused) return { ok: false, status: refused.status, json: refused.json };
      if (got.some((r) => !r)) return { ok: true, status: 202, queued: true, json: { ok: true, queued: true } };
      return { ok: true, status: got[0].status, json: merge(got.map((r) => r.json)) };
    }
    return { post, drain };
  }

  globalThis.MSCOutbox = { CAPTURE, scrub, split, merge, idbStore, create };
})();
