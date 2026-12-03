// MSClassic Planner Export, for cozy.markets. A panel on any cozy.markets page keeps a catalogue of item IDs
// (with favourites) and scans the selected ones over the last 24 hours. Each export carries the item's name and
// the facts printed on its item page (usual price, listed, sales, last sold, NPC price, times listed).
// Scanning runs only when you press the button: it reads the listings API and each item page, one request at a
// time, 100 ms apart. Shop names and usernames are NOT exported. Outliers are kept; the planner drops
// prices under 10% of the median.
(() => {
  const MAX_PAGES = 200;
  const DELAY_MS = 100;
  const WINDOW_SECONDS = 86400; // 24 hours only
  const HUB = "http://127.0.0.1:8770"; // the local hub (apps/hub), 127.0.0.1 only
  const KEY = "msclassicCatalog.v1";

  // Seed catalogue; names here are replaced by the name on the item page once it is read.
  const SEED = [
    { id: 85, name: "Earring LUK Scroll: Chaos", category: "Scroll", favorite: false },
    { id: 91, name: "Earring LUK Scroll: Greater", category: "Scroll", favorite: false },
    { id: 97, name: "Earring LUK Scroll: Intermediate", category: "Scroll", favorite: false },
    { id: 699, name: "Steel Slain", category: "Claw", favorite: true },
    { id: 1296, name: "Brown China Pants", category: "Bottom", favorite: false },
  ];

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const parseId = (text) => {
    const m = /\/items\/(\d+)/.exec(text) || /^\s*(\d+)\s*$/.exec(text);
    return m ? Number(m[1]) : null;
  };
  const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  const slug = (s) => clean(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "item";

  // ---- item page -> name and facts (works on the live page and on a fetched copy) ----
  // Reads the title, description and the "facts" list (dt/dd pairs), so nothing is guessed.
  function readItemPage(doc, id) {
    // The site logo is also an h1 on the live page, so the name comes from the title first.
    const cutTitle = (t) => clean(t).replace(/\s*price\b.*$/i, "").replace(/\s*·.*$/, "").trim();
    const ogTitle = cutTitle(doc.querySelector('meta[property="og:title"]')?.content);
    const titleTag = cutTitle(doc.title);
    const mainH1 = clean(doc.querySelector("main h1")?.textContent).replace(/\s*price\b.*$/i, "").trim();
    const bad = (t) => !t || /cozy market/i.test(t);
    const name = [ogTitle, titleTag, mainH1].find((t) => !bad(t)) || `Item ${id}`;
    const facts = {};
    for (const div of doc.querySelectorAll("dl.pre-facts > div")) {
      const dt = clean(div.querySelector("dt")?.textContent);
      const dd = div.querySelector("dd");
      if (!dt || !dd) continue;
      const note = clean(dd.querySelector("small")?.textContent);
      const value = clean(dd.textContent).replace(note, "").trim();
      facts[dt] = { value, note: note || null };
    }
    return {
      item_id: id,
      item_name: name,
      category: clean(doc.querySelector(".pre-what")?.textContent) || null,
      description: clean(doc.querySelector('meta[name="description"]')?.content) || null,
      canonical_url: doc.querySelector('link[rel="canonical"]')?.href || null,
      og_image: doc.querySelector('meta[property="og:image"]')?.content || null,
      facts,
    };
  }

  // Fetch an item page the same way a visit does (one request, then the planner waits 100 ms).
  async function fetchItemPage(id) {
    const resp = await fetch(`/items/${id}`, { credentials: "same-origin" });
    if (!resp.ok) throw new Error(`item page ${id}: HTTP ${resp.status}`);
    const html = await resp.text();
    return readItemPage(new DOMParser().parseFromString(html, "text/html"), id);
  }

  // ---- catalogue (chrome.storage.local) ----
  async function loadCatalog() {
    try {
      const got = await chrome.storage.local.get(KEY);
      if (Array.isArray(got[KEY])) return got[KEY];
    } catch { /* fall back to the seed */ }
    return SEED.map((x) => ({ ...x }));
  }
  async function saveCatalog(list) {
    try { await chrome.storage.local.set({ [KEY]: list }); } catch { /* not saved */ }
  }

  // ---- listings ----
  function toRow(row) {
    const s = row.stats || {};
    return {
      price: row.price,
      qty: row.qty ?? 1,
      watk: Number.isFinite(s.watk) ? s.watk : null,
      slots: Number.isFinite(s.slots) ? s.slots : null,
      max_slots: Number.isFinite(s.max_slots) ? s.max_slots : 7,
      sold: row.sold === true,
      confirmed: row.confirmed === true,
    };
  }

  async function captureListings(id, onStatus) {
    const rows = [];
    let page = 1, pages = 1;
    do {
      onStatus(`${id}: listings page ${page}${pages > 1 ? " of " + pages : ""}`);
      const url = `/api/items/${id}/sightings?page=${page}&size=50&sort=price&dir=asc&within=${WINDOW_SECONDS}&show=listed&group=1`;
      const resp = await fetch(url, { credentials: "same-origin" });
      if (!resp.ok) throw new Error(`item ${id}, listings page ${page}: HTTP ${resp.status}`);
      const json = await resp.json();
      for (const r of json.rows || []) rows.push(toRow(r));
      pages = Math.min(json.pages || 1, MAX_PAGES);
      page++;
      if (page <= pages) await sleep(DELAY_MS);
    } while (page <= pages);
    return rows;
  }

  function download(name, text) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  // ---- panel ----
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  async function init() {
    let catalog = await loadCatalog();
    const selected = new Set();

    const panel = document.createElement("div");
    panel.id = "msc-planner-panel";
    panel.style.cssText = "position:fixed;right:12px;bottom:12px;z-index:2147483647;width:340px;max-height:70vh;display:flex;flex-direction:column;background:#1b1f2a;color:#eee;border-radius:10px;font:13px system-ui;box-shadow:0 2px 12px #000a";
    panel.innerHTML = `
      <div style="padding:8px 10px;display:flex;justify-content:space-between;align-items:center">
        <b>Planner export (24 h)</b><button id="pp-min" type="button">–</button>
      </div>
      <div id="pp-body" style="padding:0 10px 10px;overflow:auto">
        <input id="pp-search" placeholder="Search name or ID" style="width:100%;box-sizing:border-box;margin-bottom:6px">
        <div style="display:flex;gap:6px;margin-bottom:6px">
          <input id="pp-add" placeholder="Paste URL or ID to add" style="flex:1">
          <button id="pp-add-go" type="button">Add</button>
        </div>
        <label style="font-size:12px"><input id="pp-favs" type="checkbox"> Favourites only</label>
        <div id="pp-list" style="margin:6px 0;max-height:40vh;overflow:auto"></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button id="pp-all" type="button">Select shown</button>
          <button id="pp-none" type="button">Clear</button>
          <button id="pp-scan" type="button"><b>Scan selected</b></button>
        </div>
        <div id="pp-status" style="margin-top:6px;font-size:12px;white-space:pre-wrap"></div>
      </div>`;
    document.body.appendChild(panel);
    const $ = (sel) => panel.querySelector(sel);
    const status = (t) => { $("#pp-status").textContent = t; };

    // Names on the live page are the most current: store them in the catalogue when this page is an item page.
    const here = parseId(location.pathname);
    if (here) {
      const info = readItemPage(document, here);
      const it = catalog.find((x) => x.id === here);
      if (it && it.name !== info.item_name) { it.name = info.item_name; await saveCatalog(catalog); }
      if (!it) { catalog.push({ id: here, name: info.item_name, favorite: false }); await saveCatalog(catalog); }
    }

    function visible() {
      const q = $("#pp-search").value.trim().toLowerCase();
      const favs = $("#pp-favs").checked;
      return catalog.filter((it) =>
        (!favs || it.favorite) &&
        (!q || it.name.toLowerCase().includes(q) || String(it.id).includes(q)));
    }

    function render() {
      const rows = visible();
      $("#pp-list").innerHTML = rows.length ? rows.map((it) => `
        <div style="display:grid;grid-template-columns:auto auto 1fr auto;gap:6px;align-items:center;padding:3px 0;border-bottom:1px solid #333">
          <input type="checkbox" data-sel="${it.id}" ${selected.has(it.id) ? "checked" : ""}>
          <button type="button" data-fav="${it.id}" title="Favourite" style="background:none;border:0;color:${it.favorite ? "#f5c542" : "#777"};font-size:15px">★</button>
          <span>${esc(it.name)}<br><small style="opacity:.6">ID ${it.id}${it.category ? " · " + esc(it.category) : ""}</small></span>
          <span>
            <a href="https://cozy.markets/items/${it.id}" style="color:#9cf">open</a>
            <button type="button" data-del="${it.id}" title="Remove from list" style="background:none;border:0;color:#f88">×</button>
          </span>
        </div>`).join("") : `<div style="opacity:.6">No items. Add one with an ID or URL.</div>`;
    }

    $("#pp-search").addEventListener("input", render);
    $("#pp-favs").addEventListener("change", render);
    $("#pp-min").addEventListener("click", () => {
      const b = $("#pp-body");
      b.style.display = b.style.display === "none" ? "" : "none";
    });

    $("#pp-list").addEventListener("click", async (e) => {
      const fav = e.target.closest("[data-fav]");
      const del = e.target.closest("[data-del]");
      if (fav) {
        catalog.find((x) => x.id === Number(fav.dataset.fav)).favorite ^= true;
      } else if (del) {
        const id = Number(del.dataset.del);
        catalog = catalog.filter((x) => x.id !== id);
        selected.delete(id);
      } else return;
      await saveCatalog(catalog);
      render();
    });
    $("#pp-list").addEventListener("change", (e) => {
      const cb = e.target.closest("[data-sel]");
      if (!cb) return;
      const id = Number(cb.dataset.sel);
      cb.checked ? selected.add(id) : selected.delete(id);
    });

    $("#pp-add-go").addEventListener("click", async () => {
      const id = parseId($("#pp-add").value);
      if (!id) return status("Not an ID or cozy.markets item URL.");
      if (!catalog.some((x) => x.id === id)) {
        let name = `Item ${id}`;
        try { name = (await fetchItemPage(id)).item_name; } catch { /* placeholder until the next scan */ }
        catalog.push({ id, name, favorite: false });
        await saveCatalog(catalog);
      }
      $("#pp-add").value = "";
      status(`Added ${id}. Its name is read from the item page on the next scan.`);
      render();
    });

    $("#pp-all").addEventListener("click", () => { visible().forEach((it) => selected.add(it.id)); render(); });
    $("#pp-none").addEventListener("click", () => { selected.clear(); render(); });

    $("#pp-scan").addEventListener("click", async () => {
      const ids = [...selected];
      if (!ids.length) return status("Tick at least one item.");
      const btn = $("#pp-scan");
      btn.disabled = true;
      const out = [];
      try {
        for (const id of ids) {
          status(`${out.length + 1}/${ids.length}: reading item page ${id}`);
          const page = await fetchItemPage(id);
          await sleep(DELAY_MS);
          const rows = await captureListings(id, status);
          const it = catalog.find((x) => x.id === id);
          if (it) it.name = page.item_name;
          out.push({ ...page, listings_window: "24 hours", captured_listings: rows.length, listings: rows });
          status(`Scanned ${out.length} of ${ids.length}: ${page.item_name} (${rows.length} listings)`);
          await sleep(DELAY_MS);
        }
        await saveCatalog(catalog);
        render();
        const payload = {
          format: "msclassic-market-v3",
          source: "cozy.markets",
          window: "24 hours",
          window_seconds: WINDOW_SECONDS,
          captured_at: new Date().toISOString(),
          items: out,
        };
        const counted = out.reduce((a, b) => a + b.listings.length, 0);
        // First choice: the local hub (data goes straight into msclassic/data). If the hub is not running, save a file.
        try {
          const resp = await fetch(`${HUB}/api/ingest`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          if (!resp.ok) throw new Error(`hub answered HTTP ${resp.status}`);
          status(`Saved to the hub: ${out.length} item(s), ${counted} listings.`);
        } catch (hubErr) {
          const stamp = new Date().toISOString().replace(/[:.]/g, "-");
          const name = out.length === 1 ? `cozy-${out[0].item_id}-${slug(out[0].item_name)}-24h-${stamp}.json` : `cozy-scan-${out.length}-items-24h-${stamp}.json`;
          download(name, JSON.stringify(payload, null, 2));
          status(`Hub not reachable (${hubErr.message}). Saved as a file instead: ${counted} listings.`);
        }
      } catch (err) {
        status(`Stopped: ${err.message}. Nothing saved.`);
      } finally {
        btn.disabled = false;
      }
    });

    render();
  }

  init();
})();
