// La pagina si apre anche senza rete, dopo la prima volta. Cambiare V a ogni pubblicazione.
const V = "ripresa-0.15.0", F = ["./", "index.html", "stile.css", "lingue.js", "core.js", "app.js", "detect.js", "lib/cv.js", "lib/aruco.js", "lib/aruco_4x4_1000.js", "app.webmanifest", "icona.svg", "icona-192.png"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(V).then((c) => c.addAll(F)).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x.startsWith("ripresa-") && x !== V).map((x) => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => { if (e.request.method === "GET" && new URL(e.request.url).origin === location.origin) e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const c = r.clone(); caches.open(V).then((x) => x.put(e.request, c)); } return r; }).catch(() => caches.match(e.request, { ignoreSearch: true }))); });
