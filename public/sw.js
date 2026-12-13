/* ONDA service worker: app instalable + shell offline + audio guardado.
   - Navegación: red primero, respaldo en caché, página /offline al final.
   - Audio guardado: solo se sirve si está en caché; sintetiza 206 para el seek.
   - Nunca intercepta POST/PUT/DELETE ni /api/auth ni /callback.
   - No almacena APIs privadas ni URLs de sesión en cachés compartidas.
   - Todo fallo interno cae a fetch(): jamás rompe la reproducción en línea. */
const V = "onda-v2";
const C_STATIC = "onda-static-" + V;
const C_PAGES = "onda-pages-" + V;
/* Los bytes guardados NO llevan versión: sobreviven a los despliegues. */
const C_MEDIA = "onda-media-v1";
const OFFLINE_URL = "/offline";
const PRECACHE = [OFFLINE_URL, "/manifest.webmanifest", "/favicon.svg", "/icons/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches
      .open(C_STATIC)
      .then((c) => c.addAll(PRECACHE))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((ks) =>
        Promise.all(
          ks
            .filter((k) => k.indexOf("onda-") === 0 && k !== C_STATIC && k !== C_PAGES && k !== C_MEDIA)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (e) => {
  if (e.data === "SKIP_WAITING") self.skipWaiting();
});

async function trim(cacheName, max) {
  try {
    const c = await caches.open(cacheName);
    const ks = await c.keys();
    for (let i = 0; i + max < ks.length; i++) await c.delete(ks[i]);
  } catch {
    /* noop */
  }
}

/** Un solo rango HTTP, incluidos sufijos (bytes=-500) e inválidos (416). */
function parseRange(header, total) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2]) || total <= 0) return null;
  let start, end;
  if (!match[1]) {
    const length = Number(match[2]);
    if (!Number.isSafeInteger(length) || length <= 0) return null;
    start = Math.max(0, total - length);
    end = total - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : total - 1;
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= total || end < start) return null;
  return { start, end: Math.min(end, total - 1) };
}
async function serveMedia(request) {
  try {
    const cache = await caches.open(C_MEDIA);
    const hit = await cache.match(request.url);
    if (!hit) return fetch(request);
    const header = request.headers.get("range");
    if (!header || hit.type === "opaque") return hit;
    const buffer = await hit.arrayBuffer();
    const total = buffer.byteLength;
    const range = parseRange(header, total);
    if (!range) return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + total, "Accept-Ranges": "bytes" } });
    return new Response(buffer.slice(range.start, range.end + 1), {
      status: 206,
      headers: {
        "Content-Type": hit.headers.get("content-type") || "audio/mpeg",
        "Content-Range": "bytes " + range.start + "-" + range.end + "/" + total,
        "Content-Length": String(range.end - range.start + 1),
        "Accept-Ranges": "bytes",
      },
    });
  } catch { return fetch(request); }
}

async function navFallback(request) {
  try {
    const res = await fetch(request);
    if (res.ok) {
      const c = await caches.open(C_PAGES);
      c.put(request, res.clone()).catch(() => undefined);
      trim(C_PAGES, 20);
    }
    return res;
  } catch {
    const hit = await caches.match(request).catch(() => null);
    if (hit) return hit;
    const off = await caches.match(OFFLINE_URL).catch(() => null);
    if (off) return off;
    return Response.error();
  }
}

async function cacheFirst(request, cacheName, max) {
  const hit = await caches.match(request).catch(() => null);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) {
    const c = await caches.open(cacheName);
    c.put(request, res.clone()).catch(() => undefined);
    trim(cacheName, max);
  }
  return res;
}

self.addEventListener("fetch", (e) => {
  const request = e.request;
  if (request.method !== "GET") return;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return;
  if (url.pathname.indexOf("/_next/webpack-hmr") === 0) return;
  /* Auth y callback: siempre red, nunca caché. */
  if (url.pathname === "/callback" || url.pathname.indexOf("/api/auth") === 0) return;

  if ((url.origin === self.location.origin && url.pathname.indexOf("/offline-media/") === 0) || request.destination === "audio" || request.destination === "video") {
    e.respondWith(serveMedia(request));
    return;
  }
  if (request.mode === "navigate") {
    e.respondWith(navFallback(request));
    return;
  }
  const same = url.origin === self.location.origin;
  if (same && (url.pathname.indexOf("/_next/static/") === 0 || url.pathname.indexOf("/icons/") === 0 || url.pathname === "/manifest.webmanifest" || url.pathname === "/favicon.svg")) {
    e.respondWith(cacheFirst(request, C_STATIC, 120).catch(() => fetch(request)));
    return;
  }
  if (request.destination === "image") {
    e.respondWith(cacheFirst(request, C_STATIC, 300).catch(() => fetch(request)));
    return;
  }
  /* APIs personalizadas, Jam, letras y URLs firmadas: nunca caché compartida.
     Las letras/descargas offline se guardan explícitamente desde la app. */
});
