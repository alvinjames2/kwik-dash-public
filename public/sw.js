// kwik·dash service worker: lets the installed app open offline and show the last data it loaded.
//
// Everything is network-first, so you always see fresh data and the newest deploy when online.
// A copy of each successful GET is kept on the phone and used only when the network fails.
//
// Cloudflare Access: requests go out with the Access cookie as usual. When the Access session
// has expired, the edge answers with a redirect to the login page. That redirect is passed
// straight through (never cached, never swapped for old data), so the app reloads and you sign in.

const CACHE = "kwik-v1";
const SHELL = [
  "/",
  "/styles.css",
  "/plan.css",
  "/theme.js",
  "/app.js",
  "/ui.js",
  "/plan.js",
  "/home.js",
  "/money.js",
  "/fonts/archivo.woff2",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/favicon-48.png",
];
// When a saved copy exists, stop waiting for a slow network after this long and show the copy.
const SLOW_MS = 6000;

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // One by one, so a single failure (e.g. Access sign-in needed) doesn't stop the install.
      await Promise.all(
        SHELL.map(async (path) => {
          try {
            const res = await fetch(path, { redirect: "manual", cache: "no-cache" });
            if (isGood(res)) await cache.put(path, res);
          } catch {}
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
      await self.clients.claim();
    })()
  );
});

// Only real, same-origin 200s are saved: never Access login pages, redirects or errors.
const isGood = (res) => res && res.ok && res.status === 200 && res.type === "basic" && !res.redirected;

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return; // saves and deletes always go to the server
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith("/cdn-cgi/")) return; // Cloudflare Access's own endpoints

  if (req.mode === "navigate") event.respondWith(networkFirst(req, "/", "page"));
  else if (url.pathname.startsWith("/api/")) event.respondWith(networkFirst(req, url.pathname + url.search, "api"));
  else event.respondWith(networkFirst(req, url.pathname, "file"));
});

async function networkFirst(req, key, kind) {
  const cache = await caches.open(CACHE);
  const network = fetch(req).then(async (res) => {
    if (isGood(res)) {
      // Stamp API copies with when they were saved, so the app can say how old they are.
      const copy = kind === "api" ? await stamp(res.clone()) : res.clone();
      await cache.put(key, copy).catch(() => {}); // storage full: still show the fresh answer
    }
    return res;
  });

  const saved = await cache.match(key);
  try {
    if (!saved) return await network;
    // Don't hang on a weak signal: if the network is slow, show the saved copy (marked offline).
    const res = await Promise.race([network, sleep(SLOW_MS).then(() => null)]);
    if (res) return res;
    network.catch(() => {});
    return markOffline(saved, kind);
  } catch {
    if (saved) return markOffline(saved, kind);
    if (kind === "api") {
      return new Response(JSON.stringify({ error: "Offline. This hasn't been opened online on this phone yet." }), {
        status: 503,
        headers: { "content-type": "application/json", "x-kwik-offline": "none" },
      });
    }
    return Response.error();
  }
}

async function stamp(res) {
  const headers = new Headers(res.headers);
  headers.set("x-kwik-saved", new Date().toISOString());
  return new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers });
}

function markOffline(saved, kind) {
  if (kind !== "api") return saved;
  const headers = new Headers(saved.headers);
  headers.set("x-kwik-offline", headers.get("x-kwik-saved") || "unknown");
  return new Response(saved.body, { status: saved.status, statusText: saved.statusText, headers });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
