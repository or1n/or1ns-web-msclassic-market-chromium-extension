// nexon.com/maplestory: the MapleStory Classic World news, read from the site's own public CMS feed (g.nexonstatic.com), never from the page around it.
// Per run: the news list once, each new or changed Classic World post (cash shop updates, patch notes) once, and the general posts those link to
// (crate drop rates, the dyeable item list). Only the post's own fields go to the hub (/api/nexon/post). At most once every 3 hours, paced.
(() => {
  const FEED = "https://g.nexonstatic.com/maplestory/cms/v1", KEY = "msc.nexon.v2", EVERY = 3 * 3600 * 1000, GAP = 0;   // the shared gate spaces the requests
  const MSC = globalThis.MSC, log = (lvl, m) => { try { MSC?.log?.(lvl, m); } catch { /* console not up */ } };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const hubPost = async (path, body) => { try { const r = await chrome.runtime.sendMessage({ type: "msc-hub", path, method: "POST", body }); if (r) return r; } catch { /* worker asleep */ } return { ok: false }; };
  const getJson = async (path) => { const r = await MSC.siteFetch(FEED + path, { credentials: "omit", cache: "no-store" }, { cls: 2 }); if (!r.ok) throw new Error(`${path} answered ${r.status}`); return r.json(); };
  const linkedPosts = (html) => [...new Set([...String(html || "").matchAll(/general-post\/(\d+)/g)].map((m) => Number(m[1])))];

  let running = false;
  /** One reading. force = the "Read now" button: the 3-hour gate is cleared first. Returns the stored status the panel shows. */
  async function run(force) {
    if (running) return { running: true };
    const st = (await chrome.storage.local.get(KEY))[KEY] || { at: 0, seen: {} };
    if (force) st.at = 0;
    if (Date.now() - st.at < EVERY) return st;
    running = true;
    try { return await readAll(st); } finally { running = false; }
  }
  async function readAll(st) {
    let news; try { news = await getJson("/news"); } catch (e) { log("warn", "nexon news list: " + e.message); return st; }
    const mscw = news.filter((n) => n && n.isMSCW && Number.isInteger(n.id)).sort((a, b) => String(b.liveDate).localeCompare(String(a.liveDate)));
    const newestSales = new Set(mscw.filter((n) => n.category === "sale").slice(0, 3).map((n) => n.id));
    const nd = await MSC?.need?.("nexon");   // what the hub already saved: posts it has are not read again (the newest sale posts are edited in place, so they always are)
    const todo = mscw.filter((n) => newestSales.has(n.id) || (st.seen["news-" + n.id] !== n.liveDate && !nd?.skip("posts", ["n", n.id]))).slice(0, 40);
    const links = new Set(); let filed = 0, failed = 0;
    for (const n of todo) {
      try {
        await sleep(GAP); const post = await getJson("/news/" + n.id);
        const r = await hubPost("/api/nexon/post", { kind: "news", id: n.id, name: post.name || n.name, category: post.category || n.category, live_date: post.liveDate || n.liveDate, summary: post.summary || n.summary || undefined, body: post.body || "" });
        if (!r.ok) { failed++; continue; }
        st.seen["news-" + n.id] = n.liveDate; if (r.json?.changed) filed++;
        if (/^(sale|update)$/.test(n.category)) for (const g of linkedPosts(post.body)) if (newestSales.has(n.id) || st.seen["general-post-" + g] == null) links.add(g);
      } catch (e) { failed++; log("warn", `nexon post ${n.id}: ${e.message}`); if (e.blocked) break; }
    }
    for (const g of [...links].filter((x) => !nd?.skip("posts", ["g", x])).slice(0, 14)) {
      try {
        await sleep(GAP); const post = await getJson("/general-posts/" + g);
        const r = await hubPost("/api/nexon/post", { kind: "general-post", id: g, name: post.name, category: "general posts", live_date: post.liveDate, body: post.body || "" });
        if (r.ok) { st.seen["general-post-" + g] = post.liveDate; if (r.json?.changed) filed++; } else failed++;
      } catch (e) { failed++; log("warn", `nexon general post ${g}: ${e.message}`); }
    }
    if (!failed) st.at = Date.now();   // a failed run is tried again on the next page view
    st.last = { at: Date.now(), posts: todo.length, links: links.size, filed, failed };
    await chrome.storage.local.set({ [KEY]: st });
    log(failed ? "warn" : "ok", `nexon.com: ${todo.length} Classic World posts and ${links.size} linked general posts read, ${filed} new or changed, ${failed} failed`);
    return st;
  }
  if (MSC) Object.defineProperties(MSC, { nexonRun: { get: () => run, enumerable: true }, nexonKey: { get: () => KEY, enumerable: true } });
  setTimeout(() => { run(false).catch((e) => log("warn", "nexon: " + e.message)); }, 4000);
})();
