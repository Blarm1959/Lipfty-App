const VERSION = "21.0.10";
const CACHE = `lipfty-v${VERSION}`;
const ASSETS = [
  "./", "./index.html", "./offline.html", "./css/style.css", "./css/lipfty8-layout.css",
  "./js/rules.js?v=21.0.10", "./js/app.js?v=21.0.10", "./css/lipfty19.css", "./css/lipfty20-held.css", "./js/lipfty20-align.js?v=21.0.10", "./manifest.json", "./package.json", "./build-info.json"
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)));
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", event => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  event.respondWith(
    fetch(event.request, { cache: "no-store" })
      .then(response => {
        if (response.ok) caches.open(CACHE).then(cache => cache.put(event.request, response.clone()));
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(event.request);
        if (cached) return cached;
        if (event.request.mode === "navigate") return caches.match("./offline.html");
        return Response.error();
      })
  );
});
