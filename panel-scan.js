// MSClassic extension: panel part, scanning and adding items (split from panel.js; no change in what it does).
(() => {
  const MSC = globalThis.MSC;
  if (!MSC) return;
  const { DELAY_MS, WINDOW_SECONDS, ago, download, fetchItemPage, fmt, guessCategory, h, itemIdOf, itemsOnThisPage, log, newItem, put, sleep, slug, usualOf, walkListPages } = MSC;
  const captureHistory = (...a) => MSC.captureHistory(...a);
  const captureListings = (...a) => MSC.captureListings(...a);
  const listItems = (...a) => MSC.listItems(...a);
  MSC.panelParts = MSC.panelParts || {};
  MSC.panelParts.scan = (ctx) => {
    const { selected, $, status, onClick, save, shown, freshClass, render } = ctx;
    async function addIds(ids, names = {}) {
      let added = 0;
      for (const id of ids) {
        if (ctx.catalog.some((x) => x.id === id)) continue;
        let name = names[id] || "";
        if (!name) { try { name = (await fetchItemPage(id)).item_name; } catch { name = `Item ${id}`; } }
        ctx.catalog.push(newItem({ id, name, category: guessCategory(name) }));
        added++;
      }
      await save(); render();
      if (added) MSC.ui.toast(`Added ${added} item${added === 1 ? "" : "s"} to the list`);
      return added;
    }

    onClick("#add", "Adding", async () => {
      const text = $("#q").value.trim();
      if (!text) return status("Type a name, an ID or an item URL.", "warn");
      const id = itemIdOf(text);
      if (id) {
        const n = await addIds([id]);
        $("#q").value = "";
        return status(n ? `Added ${ctx.catalog.find((x) => x.id === id).name} (${id}).` : `${id} is already in the list.`, n ? "ok" : "warn");
      }
      // By name: match the item links on this page, then the list.
      const needle = text.toLowerCase();
      const hits = itemsOnThisPage().filter((x) => x.name.toLowerCase().includes(needle));
      if (!hits.length) return status(`No item named “${text}” on this page. Search on cozy.markets, open the results, then press “+ Items on this page”.`, "warn");
      const n = await addIds(hits.map((h) => h.id));
      $("#q").value = "";
      status(`Added ${n} of ${hits.length} matching items.`, n ? "ok" : "warn");
    });
    $("#q").addEventListener("keydown", (e) => { if (e.key === "Enter") $("#add").click(); });

    // Rows of the site's own list data (id, name, fm = usual price) become ctx.catalog items; an item already in the list only gets a fresher usual price.
    function addRows(rows, { cash = false, crate = "" } = {}) {
      let added = 0;
      for (const r of rows) {
        const id = Number(r.id); if (!id) continue;
        let it = ctx.catalog.find((c) => c.id === id);
        if (!it) { it = newItem({ id, name: r.name || `Item ${id}`, category: cash ? "Cash" : undefined }); ctx.catalog.push(it); added++; }
        if (r.fm != null && Number.isFinite(Number(r.fm))) it.usual = Number(r.fm);
        if (crate) it.crate = crate;
      }
      return added;
    }
    // "+ Items on this page": the rows of the list page you are looking at, asked from the list API (page and size as the page shows them); the links on the page are the fallback.
    onClick("#pageAdd", "Adding", async () => {
      const dom = itemsOnThisPage(), params = MSC.listParams();
      let rows = null;
      if (params.cat) {
        try {
          const page = Math.max(1, Number(new URL(location.href).searchParams.get("page")) || 1), size = Math.max(1, Math.min(100, dom.length || 100));
          rows = (await MSC.getJson(`/api/items?${new URLSearchParams({ ...params, page: String(page), size: String(size) })}`)).rows || [];
        } catch (e) { log("warn", `list data not read (${e.message}): using the item links on this page`); }
      }
      if (rows && rows.length) {
        const n = addRows(rows, { cash: /cash/i.test(params.cat), crate: params.crate || "" });
        await save(); render();
        if (n) MSC.ui.toast(`Added ${n} item${n === 1 ? "" : "s"} to the list`);
        return status(`Added ${n} new item(s) from this page (${rows.length} in the list data, with names and usual prices).`, n ? "ok" : "");
      }
      if (!dom.length) return status("No item links on this page.", "warn");
      const n = await addIds(dom.map((x) => x.id));
      status(`Added ${n} new item(s) from this page (${dom.length} links found).`, n ? "ok" : "");
    });

    // "Scan all pages": every page of this list through the list API (one request per 100 items, paced by the site gate), no page per item.
    onClick("#listAll", "Reading the list", async () => {
      const params = MSC.listParams();
      const cat = params.cat || "", crate = params.crate || "";
      setBusy(true); MSC.ctl.stopped = false;
      const release = MSC.holdReload();
      try {
        if (cat) {
          const rows = await listItems(params, (t) => status(t));
          const n = addRows(rows, { cash: /cash/i.test(cat), crate });
          await save(); render();
          return status(`${rows.partial ? "Stopped early" : "Done"}: ${rows.length} items from this list (${n} new)${crate ? " (crate " + crate + ")" : ""}. Usual prices are stored; listings were not read.`, "ok");
        }
        // no list filter in the address: walk the pager as before
        const links = await walkListPages((t) => status(t));
        let n = 0;
        for (const x of links) {
          if (await MSC.checkpoint()) break;
          status(`Reading usual price ${n + 1}/${links.length}: ${x.name || x.id}`);
          let page = null;
          try { page = await fetchItemPage(x.id); } catch { /* keep the id; the next scan reads it */ }
          const it = ctx.catalog.find((c) => c.id === x.id) || newItem({ id: x.id, name: page ? page.item_name : x.name });
          if (page) { it.name = page.item_name; it.usual = usualOf(page); }
          if (!ctx.catalog.some((c) => c.id === x.id)) ctx.catalog.push(it);
          n++;
          await sleep(DELAY_MS);
        }
        await save(); render();
        status(`Done: ${n} items from ${links.length ? "this list" : "no list"}. Usual prices are stored; listings were not read.`, "ok");
      } catch (err) {
        status(`Stopped: ${err.message}`, "bad");
      } finally { release(); setBusy(false); }
    });
    $("#all").addEventListener("click", () => { shown().forEach((it) => selected.add(it.id)); render(); });   // only what the filters show
    $("#none").addEventListener("click", () => { selected.clear(); render(); });
    $("#staleSel").addEventListener("click", () => {
      ctx.catalog.filter((it) => freshClass(it) !== "fresh").forEach((it) => selected.add(it.id));
      render(); status(`${selected.size} item(s) not scanned in the last 24 hours selected.`);
    });

    // One found listing, with everything needed to walk to it: price, how long ago, where (channel, room, map), who and the shop name.
    const whereOf = (r) => [r.channel != null ? `Ch ${r.channel}` : null, r.room != null ? `Room ${r.room}` : null, /^free market\s*<\d+>$/i.test(String(r.map_name || "").trim()) ? null : r.map_name].filter(Boolean).join(" \u00b7 ");   // the room is already said: no second "Free Market <n>"
    // One listing = one table row (compact: the list is a table, the columns are the things you compare). Rows are wrapped by hitTable().
    const hitHtml = ({ name, lvl, href, r, line, flag }) => h`
      <tr class="hit" role="row">
        <td class="price">${fmt(r.price)}</td>
        <td><span class="name" title="${name}">${name}</span>${lvl != null ? h` <span class="meta">Lv ${lvl}</span>` : ""}</td>
        <td class="stats">${line || ""}</td>
        <td class="meta">${r.listed_at ? (ago(r.listed_at)) : "unknown"}</td>
        <td class="meta">${whereOf(r) || "unknown"}</td>
        <td class="meta">${r.shop ? (r.shop) : "unknown"}${r.shop_title ? h`<br>“${r.shop_title}”` : ""}</td>
        <td>${href ? h`<a href="${href}">open</a>` : ""}${flag ? h` <button type="button" class="mini" data-flag="sold" data-item="${flag.item_id}" data-sig="${flag.sig}" data-price="${r.price}" title="Sold or gone: left out of this tab and every MSClassic app for good">Sold</button> <button type="button" class="mini" data-flag="hidden" data-item="${flag.item_id}" data-sig="${flag.sig}" data-price="${r.price}" title="Hide this listing everywhere (you can undo it right after)">Hide</button>` : ""}</td>
      </tr>`;
    const hitTable = (rows) => h`<table class="hits"><thead><tr><th>Price</th><th>Item</th><th>Stats</th><th>Listed</th><th>Where</th><th>Seller / shop</th><th></th></tr></thead><tbody>${rows}</tbody></table>`;
    // After "Scan selected": the cheapest listing of every scanned item, cheapest against its usual price first.
    const FRESH_MS = 30 * 60000;
    function renderCheap(found, scanned = found.length) {
      $("#cheapCard").hidden = false;
      if (!found.length) { $("#cheapMeta").textContent = "last 30 min"; put($("#cheapList"), h`<div class="empty">Nothing listed in the last 30 minutes for these ${scanned} items. Older listings are usually already taken.</div>`); return; }
      found.sort((a, b) => (a.ratio ?? 9) - (b.ratio ?? 9));
      const n = found.filter((f) => f.ratio != null && f.ratio < 0.7).length;
      $("#cheapMeta").textContent = `last 30 min · ${found.length} of ${scanned} items have one · ${n} under 70% of usual`;
      put($("#cheapList"), hitTable(found.map((f) => hitHtml({ name: f.name, href: `https://cozy.markets/items/${f.id}`, r: f.r, line: h`${f.ratio != null ? h`<span class="chip ${f.ratio < 0.7 ? "good" : ""}">${Math.round(f.ratio * 100)}% of usual ${fmt(f.usual)}</span> · ` : ""}${f.count} listings` }))));
    }

    // Scan: name and category from the item page, listings for the last 24 h, then the hub.
    function setBusy(busy) {
      $("#scan").disabled = busy; $("#prog").classList.toggle("hidden", !busy);
    }
    // icons the hub does not have yet are read from the site's own icon address and saved to the hub (the web apps show them)
    async function uploadMissingIcons(ids) {
      try {
        const missing = new Set((await MSC.need("cozy.markets")).list("icons").map((e) => e[0]));
        for (const id of ids.filter((x) => missing.has(x))) {
          if (MSC.ctl.stopped) break;
          try { await MSC.uploadIcon(id); } catch { /* an icon is optional */ }
        }
      } catch { /* hub off */ }
    }
    let scanning = false;
    // the same one runner per site as the app jobs (jobq.js): a scan here waits for a job in another tab
    const runScan = (ids) => MSC.withSiteLock(location.hostname, () => scanNow(ids), () => status("Waiting for the scan or job in another tab.", "warn"));
    async function scanNow(ids) {
      if (!ids.length) return status("Tick at least one item first.", "warn");
      if (scanning) return status("A scan is already running.", "warn");
      scanning = true;
      setBusy(true); MSC.ctl.stopped = false;
      const release = MSC.holdReload();
      const out = [];
      const cheap = [];
      const prog = $("#prog");
      prog.max = ids.length; prog.value = 0;
      try {
        let failure = null;
        try { for (const id of ids) {
          if (await MSC.checkpoint()) break;
          status(`${out.length + 1}/${ids.length}: reading item ${id}`);
          const cid = MSC.cozyRef ? await MSC.cozyRef(id) : id;
          if (!cid) continue;   // the site does not have it
          const page = await fetchItemPage(cid);
          await sleep(DELAY_MS);
          const rows = await captureListings(cid, (t) => status(t));
          if (rows.partial) break;   // cut by Stop: never saved as this item's whole set
          const it = ctx.catalog.find((x) => x.id === id) || newItem({ id, name: page.item_name });
          const lows = rows.map((r) => r.price).filter((p) => Number.isFinite(p) && p > 0);
          Object.assign(it, { name: page.item_name, category: it.category || page.category, last_scanned: new Date().toISOString(), lowest: lows.length ? Math.min(...lows) : null, listings: rows.length });
          if (!ctx.catalog.some((x) => x.id === id)) ctx.catalog.push(it);
          it.usual = usualOf(page) ?? it.usual ?? null;
          const fresh = rows.filter((r) => Number.isFinite(r.price) && r.price > 0 && r.listed_at && Date.now() - Date.parse(r.listed_at) <= FRESH_MS);   // older than this is already sniped
          const cheapest = fresh.sort((a, b) => a.price - b.price)[0];
          if (cheapest) cheap.push({ id, name: it.name, r: cheapest, usual: it.usual, ratio: it.usual ? cheapest.price / it.usual : null, count: rows.length });
          out.push({ ...page, category: it.category, listings_window: "24 hours", captured_listings: rows.length, captured_at: new Date().toISOString(), listings: rows });
          prog.value = out.length;
          await sleep(DELAY_MS);
        } } catch (e) { failure = e; }
        const halted = failure || MSC.ctl.stopped;
        await save();
        if (!halted) selected.clear();
        renderCheap(cheap, out.length);
        render();
        const payload = { format: "msclassic-market-v3", source: location.hostname, window: "24 hours", window_seconds: WINDOW_SECONDS, captured_at: new Date().toISOString(), items: out };
        const listings = out.reduce((a, b) => a + b.listings.length, 0);
        const why = failure ? `Stopped: ${failure.message}. ` : halted ? "Stopped. " : "";
        if (!out.length) return status(`${why}Nothing was read.`, halted ? "bad" : "warn");
        try {
          const res = await MSC.sendIngest(payload);
          status(res.queued ? `Hub not reached: ${out.length} item(s), ${listings} listings are kept and sent when it runs.` : `Saved to the hub: ${out.length} item(s), ${listings} listings (${res.saved.length} files).`, res.queued ? "warn" : "ok");
          let sold = 0;
          if (!halted) {
            await uploadMissingIcons(out.map((o) => o.item_id).filter(Boolean));
            for (const o of out) { if (MSC.ctl.stopped) break; try { status(`History: ${o.item_name}`); sold += await captureHistory(o.item_id); } catch { /* history is optional */ } }
          }
          status(`${why}Saved to the hub: ${out.length} item(s), ${listings} listings, ${sold} sales seen.`, why ? "warn" : "ok");
        } catch {
          const stamp = new Date().toISOString().replace(/[:.]/g, "-");
          download(out.length === 1 ? `cozy-${out[0].item_id}-${slug(out[0].item_name)}-24h-${stamp}.json` : `cozy-scan-${out.length}-items-24h-${stamp}.json`, JSON.stringify(payload, (k, v) => (k === "shop" || k === "shop_title" ? undefined : v), 2));   // no shop or user names leave the page
          status(`Hub not reachable, saved a file instead: ${listings} listings.`, "warn");
        }
      } catch (err) {
        status(`Stopped: ${err.message}.`, "bad");
        await save(); render();
      } finally {
        release();
        scanning = false;
        setBusy(false);
      }
    }
    onClick("#scan", "Scanning", () => runScan([...selected]));

    return { addIds, hitHtml, hitTable, setBusy, runScan };
  };
})();
