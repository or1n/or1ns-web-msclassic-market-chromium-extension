// MSClassic extension: panel part, Quick scan, the item card and the site panes (split from panel.js; no change in what it does).
(() => {
  const MSC = globalThis.MSC;
  if (!MSC) return;
  const { CATEGORIES, ago, getKey, h, itemsOnThisPage, put } = MSC;
  MSC.panelParts = MSC.panelParts || {};
  MSC.panelParts.quick = (ctx) => {
    const { prefs, selected, root, $, status, onClick, LAY, showTab, savePrefs, freshClass, render, addIds, setBusy, runScan } = ctx;
    // ---- Quick scan (market sites): filter the catalogue by category, name, price and what is missing, tick rows, scan them or the list on screen ----
    const qf = () => (prefs.q ||= { cat: "All", name: "", min: "", max: "", missing: false, stale: false, fav: false });
    const quickRows = () => {
      const f = qf(), words = f.name.toLowerCase().split(",").map((x) => x.trim()).filter(Boolean), lo = Number(f.min) || 0, hi = Number(f.max) || Infinity;
      return ctx.catalog.filter((it) => (f.cat === "All" || it.category === f.cat)
        && (!words.length || words.some((w) => it.name.toLowerCase().includes(w)))
        && (!f.fav || it.favorite)
        && (!f.stale || freshClass(it) !== "fresh")
        && (!f.missing || !it.last_scanned || it.lowest == null || it.usual == null)
        && (!(lo || hi < Infinity) || (it.lowest != null && it.lowest >= lo && it.lowest <= hi)))
        .sort((a, b) => (a.category || "").localeCompare(b.category || "") || a.name.localeCompare(b.name));
    };
    function drawQuick() {
      const sel = $("#qCat"); if (!sel) return;
      const f = qf(), cats = ["All", ...CATEGORIES];
      if (sel.options.length !== cats.length) put(sel, cats.map((c) => h`<option value="${c}">${c}</option>`));
      sel.value = f.cat; if (root.activeElement !== $("#qName")) $("#qName").value = f.name;
      for (const [id, k] of [["#qMin", "min"], ["#qMax", "max"]]) if (root.activeElement !== $(id)) $(id).value = f[k];
      $("#qMissing").checked = f.missing; $("#qStale").checked = f.stale; $("#qFav").checked = f.fav;
      const rows = quickRows();
      put($("#qList"), rows.length ? rows.slice(0, 200).map((it) => h`<div class="item" role="listitem">
        <input type="checkbox" data-qsel="${it.id}" aria-label="Select ${it.name}" ?checked=${selected.has(it.id)}>
        <div style="min-width:0"><div class="name" title="${it.name}">${it.name}</div>
        <div class="meta"><span class="chip">${it.category}</span> ID ${it.id} · <span class="${freshClass(it)}">scanned ${ago(it.last_scanned)}</span>${it.lowest ? ` · low ${it.lowest.toLocaleString("en-US")}` : ""}${it.usual ? ` · usual ${it.usual.toLocaleString("en-US")}` : ""}</div></div></div>`) : h`<div class="empty">No item matches. Add items in the Items tab, or press “Scan what I am looking at”.</div>`);
      $("#qCount").textContent = `${rows.length} match${rows.length > 200 ? " (first 200 shown)" : ""}`;
      $("#qSel").textContent = `${selected.size} selected`;
      $("#qScan").textContent = selected.size ? `Scan ${selected.size} selected` : "Scan selected";
    }
    const qSet = (k, v) => { qf()[k] = v; savePrefs(); drawQuick(); };
    $("#qCat").addEventListener("change", (e) => qSet("cat", e.target.value));
    $("#qName").addEventListener("input", (e) => qSet("name", e.target.value));
    $("#qMin").addEventListener("input", (e) => qSet("min", e.target.value));
    $("#qMax").addEventListener("input", (e) => qSet("max", e.target.value));
    $("#qMissing").addEventListener("change", (e) => qSet("missing", e.target.checked));
    $("#qStale").addEventListener("change", (e) => qSet("stale", e.target.checked));
    $("#qFav").addEventListener("change", (e) => qSet("fav", e.target.checked));
    $("#qList").addEventListener("change", (e) => { const id = Number(e.target.dataset?.qsel); if (!id) return; e.target.checked ? selected.add(id) : selected.delete(id); render(); });
    $("#qAll").addEventListener("click", () => { quickRows().slice(0, 200).forEach((it) => selected.add(it.id)); render(); });
    $("#qNone").addEventListener("click", () => { selected.clear(); render(); });
    onClick("#qScan", "Scanning", () => runScan([...selected]));
    onClick("#qPage", "Adding and scanning", async () => {
      const items = itemsOnThisPage(); if (!items.length) return status("No item links on this page: open a list first.", "warn");
      await addIds(items.map((x) => x.id)); runScan(items.map((x) => x.id));
    });
    root.addEventListener("click", (e) => { const g = e.target.closest?.("[data-goto]"); if (g) showTab(g.dataset.goto); });

    // ---- meowdb: item card and crates ----
    const mwItemId = () => (location.pathname.match(/\/item-db\/(\d+)/) || [])[1] || "";
    async function drawMeow() {
      const id = mwItemId(); $("#mwState").textContent = id ? `Item page ${id} is open.` : "Open an item page (meowdb.com/msclassic/item-db/…) to read its card.";
      $("#mwCard").disabled = $("#mwHist").disabled = !id;
      const r = await MSC.hubCall("/api/crate-queue", "GET").catch(() => null), crates = r?.ok ? r.json.crates || [] : [];
      $("#mwCrates").textContent = r?.ok ? `${crates.filter((c) => c.complete).length} of ${crates.length} done` : "hub not reachable";
      put($("#mwList"), crates.map((c) => h`<div class="item" role="listitem"><div style="min-width:0"><div class="name">${c.crate}</div><div class="meta">${c.complete ? "done" : `${c.todo} item(s) still missing`}</div></div><button data-crate="${c.i}" title="Scan this crate (Shift: again, also the finished items)">Scan</button></div>`));
    }
    if (LAY.id === "meowdb") {
      $("#mwCard").addEventListener("click", () => $("#card").click());
      onClick("#mwHist", "Reading history", async () => { setBusy(true); try { const r = await MSC.fullHistory(); status(r ? `History filed: ${r.filed || 0} days.` : "History not filed: " + (MSC.fullHistory.lastError || "sign in to meowdb first"), r ? "ok" : "warn"); } finally { setBusy(false); } });
      onClick("#mwNext", "Scanning the crate", async () => { const r = await MSC.hubCall("/api/crate-queue", "GET"); const c = r.ok && r.json.crates.find((x) => !x.complete && x.todo > 0); if (c) await MSC.crateWalk(c.i, false); else status("Every crate is done.", "ok"); drawMeow(); });
      onClick("#mwAll", "Scanning the crates", async () => { await MSC.crateAll(); drawMeow(); });
      $("#mwRefresh").addEventListener("click", drawMeow);
      $("#mwList").addEventListener("click", async (e) => { const b = e.target.closest("[data-crate]"); if (b) { await MSC.crateWalk(Number(b.dataset.crate), e.shiftKey); drawMeow(); } });
      drawMeow();
    }

    // ---- readers without a page list (nexon, g2g, kerning, classicrank): last read, a Read now button ----
    const when = (ms) => (ms ? ago(new Date(ms).toISOString()) : "never");
    const SITE_PANES = {
      nexon: { title: "News reader (Classic World)", note: "Reads the public post feed, never the page around it. It runs by itself every 3 hours; Read now skips the wait.",
        async draw() { const st = (await getKey("msc.nexon.v2", null)) || { at: 0, seen: {} }, l = st.last, posts = Object.keys(st.seen || {}).filter((k) => k.startsWith("news-")).length, links = Object.keys(st.seen || {}).filter((k) => k.startsWith("general-post-")).length;
          return h`Last full run: ${when(st.at)}<br>Posts read: ${posts} news, ${links} linked posts${l ? h`<br>Last run: ${l.posts} posts and ${l.links} links, ${l.filed} new or changed, ${l.failed} failed (${when(l.at)})` : ""}`; },
        async run() { const st = await MSC.nexonRun?.(true); return st?.running ? "A read is already running." : "Read finished."; } },
      g2g: { title: "Meso price per 1k", note: "Open the Windia offer list on g2g.com; the cheapest price is read on its own once per page view.",
        async draw() { const r = await MSC.hubCall("/api/meso-prices", "GET"), rows = r?.ok ? r.json.latest || [] : [], pick = (c) => rows.filter((x) => x.currency === c).sort((a, b) => String(b.captured_at).localeCompare(String(a.captured_at)))[0];
          if (!r?.ok) return "The hub is not reachable.";
          const line = (c) => { const x = pick(c); return x ? `${c}: ${Number(x.per_1k).toLocaleString("en-US", { maximumFractionDigits: 6 })} per 1k mesos (${ago(x.captured_at)})` : `${c}: not read yet (switch g2g to ${c} and press Read now)`; };
          return h`${line("EUR")}<br>${line("USD")}`; },
        async run() { const v = await MSC.g2gRead?.(); return v ? `Saved ${v.per_1k} ${v.currency} per 1k.` : "No price on this page: open the Windia offer list."; } },
      kerning: { title: "Megaphone prices", note: "Open an item on kerning.gg; its Selling / Buying 7-day medians are saved by themselves.",
        async draw() { const st = await getKey("msc.kerning.v1", null), r = await MSC.hubCall("/api/megaphone", "GET"), items = r?.ok ? r.json.items || [] : null;
          return h`This tab: ${st ? `${st.reads} read(s), last ${when(st.at)} (${st.ok ? "saved" : "hub refused"})` : "nothing read yet"}<br>Hub: ${items ? `${items.length} items with a megaphone price, newest ${items[0] ? ago(items[0].captured_at) : "never"}` : "not reachable"}`; },
        run: null },
      classicrank: { title: "Worn amounts", note: "The fashion page is read once per page view. Change world or window on the site, or press Read now.",
        async draw() { const st = await getKey("msc.classicrank.v1", null); if (!st) return "Not read on this page yet.";
          const nums = st.result && typeof st.result === "object" ? Object.entries(st.result).filter(([, v]) => typeof v === "number").slice(0, 4).map(([k, v]) => `${k} ${v}`).join(", ") : "";
          return h`Last read ${when(st.at)}: ${st.ok ? "saved" : "the hub refused it"}${nums ? h`<br>${nums}` : ""}<br>${st.url}`; },
        async run() { const x = await MSC.classicrankRead?.(); return x?.r.ok ? "Worn amounts saved." : "The hub did not take the page."; } },
    };
    const sp = SITE_PANES[LAY.id];
    if (sp) {
      $("#siteTitle").textContent = sp.title; $("#siteNote").textContent = sp.note; $("#siteNow").hidden = !sp.run;
      const drawSite = async () => { try { put($("#siteBox"), await sp.draw()); } catch (e) { put($("#siteBox"), `Could not read the status: ${e.message}`); } };
      $("#siteRefresh").addEventListener("click", drawSite);
      $("#siteNow").addEventListener("click", async () => { $("#siteNow").disabled = true; status(`${LAY.label}: reading…`); try { const msg = await sp.run(); status(msg, /saved|finished/i.test(msg) ? "ok" : "warn"); } catch (e) { status(`Read failed: ${e.message}`, "bad"); } finally { $("#siteNow").disabled = false; drawSite(); } });
      drawSite(); setInterval(() => { if (!document.hidden) drawSite(); }, 15000);
    }

    // direct readers of this site: when each last ran and what it filed (LAY.readers in core.js; the state is in the extension's storage)
    if (LAY.readers?.length) {
      const drawReaders = async () => {
        const lines = [];
        for (const rd of LAY.readers) {
          const st = await getKey(rd.key, null);
          lines.push(st ? `${rd.label}: last run ${when(st.at)}, ${st.ok === false ? "the hub or the site refused it" : rd.sum(st)}` : `${rd.label}: not run yet`);
        }
        put($("#readerBox"), h`${lines.map((l) => h`<div>${l}</div>`)}`);
        $("#readerBox").hidden = false;
      };
      drawReaders(); setInterval(() => { if (!document.hidden) drawReaders(); }, 15000);
    }
    return { drawQuick };
  };
})();
