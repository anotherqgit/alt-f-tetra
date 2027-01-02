// ALT-F-TETRA Offline Service Worker with Auto-Update when Online
const CACHE_NAME = "alt-f-tetra-cache-v4";
const CORE_ASSETS = ["./", "./index.html", "./manifest.json", "./default-bg.webp"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
      .then(async () => {
        const clients = await self.clients.matchAll({ type: "window" });
        for (const client of clients) {
          client.postMessage({ type: "SW_UPDATED", cache: CACHE_NAME });
        }
      })
  );
});

// Network-first for HTML & same-origin assets (ensures auto-update when online),
// falling back seamlessly to offline cache when offline!
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.protocol !== "http:" && url.protocol !== "https:") return;
  // Never cache WebSocket upgrades, live multiplayer room polling, API, or federation endpoints
  if (
    url.pathname.endsWith("/ws") ||
    url.pathname.includes("/rooms/public") ||
    url.pathname.includes("/api/") ||
    url.pathname.includes("/federation/")
  ) {
    return;
  }

  event.respondWith(
    fetch(req)
      .then((resp) => {
        if (resp && resp.status === 200 && (resp.type === "basic" || resp.type === "cors")) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return resp;
      })
      .catch(async () => {
        const cached = await caches.match(req);
        if (cached) return cached;
        if (req.mode === "navigate") {
          const idx = await caches.match("./index.html");
          if (idx) return idx;
        }
        return new Response("Offline", { status: 503 });
      })
  );
});
