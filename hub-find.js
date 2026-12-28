// Where the local hub is. It is on port 8770 unless the user gave it another one (tray menu); the extension then learns the new port
// when a page of the hub is opened. It only ever talks to this PC, only moves when the hub it knows no longer answers, and only to an
// address that answers like the hub.
(() => {
  const validPort = (p) => Number.isInteger(p) && p >= 1024 && p <= 65535;

  /** The port of a page on this PC, or null for anything else. */
  function localPort(url) {
    try {
      const u = new URL(url);
      if (u.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(u.hostname)) return null;
      const port = Number(u.port);
      return validPort(port) ? port : null;
    } catch { return null; }
  }

  // the default address is the one in manifest.json; another port is the same address with that number
  /** @param {{ defaultOrigin: string, store: { get: (k: string) => Promise<any>, set: (o: object) => Promise<void> }, fetcher: (url: string) => Promise<any> }} deps */
  function create({ defaultOrigin, store, fetcher }) {
    const originOf = (port) => defaultOrigin.replace(/\d+$/, String(port));
    let current = defaultOrigin;
    const ready = (async () => {
      try { const s = await store.get("hubPort"); if (validPort(s?.hubPort)) current = originOf(s.hubPort); } catch { /* the default */ }
    })();
    const isHub = async (origin) => {
      try {
        const r = await fetcher(`${origin}/api/extension/build`);
        if (!r.ok) return false;
        const info = await r.json();
        return Boolean(info && info.build && info.version);
      } catch { return false; }
    };
    let looking = Promise.resolve(false);
    async function look(url) {
      await ready;
      const port = localPort(url);
      if (port === null || originOf(port) === current) return false;
      if (await isHub(current) || !(await isHub(originOf(port)))) return false;
      current = originOf(port);
      await store.set({ hubPort: port });
      return true;
    }
    return {
      ready,
      origin: () => current,
      /** An address written for the default port, on the port in use now. */
      at: (url) => (url.startsWith(defaultOrigin) ? current + url.slice(defaultOrigin.length) : url),
      /** A page on this PC was opened; true when the hub was found there. One look at a time. */
      seen: (url) => (looking = looking.then(() => look(url), () => look(url))),
    };
  }

  globalThis.MSCHub = { localPort, create };
})();
