// Offline support. Bump VERSION whenever any file below changes.
const PREFIX = "tally-table-";        // only ever delete our own caches: the domain is shared
const VERSION = PREFIX + "v2";
const FILES = [
    "./", "index.html", "style.css", "app.js", "manifest.webmanifest",
    "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png",
    "icons/maskable-512.png", "icons/apple-touch-icon.png",
];

self.addEventListener("install", (e) => {
    e.waitUntil(caches.open(VERSION)
        .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" }))))
        .then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
    e.waitUntil(caches.keys()
        .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== VERSION).map((k) => caches.delete(k))))
        .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
    const url = new URL(e.request.url);
    if (e.request.method !== "GET" || !url.href.startsWith(self.registration.scope)) return;
    e.respondWith(caches.open(VERSION).then(async (cache) => {
        const hit = await cache.match(e.request.mode === "navigate" ? "index.html" : e.request, { ignoreSearch: true });
        return hit || fetch(e.request);
    }));
});
