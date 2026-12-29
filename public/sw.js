// kwik·dash service worker: lets the installed app open offline and show the last data it loaded.
//
// Everything is network-first, so you always see fresh data and the newest deploy when online.
// A copy of each successful GET is kept on the phone and used only when the network fails.
//
// Cloudflare Access: requests go out with the Access cookie as usual. When the Access session
// has expired, the edge answers with a redirect to the login page. That redirect is passed
// straight through (never cached, never swapped for old data), so the app reloads and you sign in.

// Two people can use the same phone. Each API answer says whose it is (x-kwik-user); when that
// changes, the previous person's saved answers are deleted. After a sign-out or an expired
// session nobody knows who is next, so saved answers stay locked until the server says.

const CACHE = "kwik-v1";
const USER = "/__user"; // whose API answers are saved here
const LOCK = "/__locked"; // present = don't show saved API answers yet
const SHELL = [
  "/",
  "/styles.css",
  "/plan.css",
  "/welcome.css",
  "/guide",
  "/guide.css",
  "/guide-img/budget-savings.webp",
  "/guide-img/transfers-purchases.webp",
  "/guide-img/home-wishlist.webp",
  "/guide-img/calculator-extra-pay.webp",
  "/theme.js",
  "/app.js",
  "/ui.js",
  "/motion.js",
  "/plan.js",
  "/home.js",
  "/welcome.js",
  "/money.js",
  "/calculator.js",
  "/payslip.js",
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
  if (url.pathname.startsWith("/cdn-cgi/")) {
    if (url.pathname.startsWith("/cdn-cgi/access/logout")) event.waitUntil(lock());
    return; // Cloudflare Access's own endpoints
  }

  if (req.mode === "navigate") event.respondWith(networkFirst(req, url.pathname === "/guide" ? "/guide" : "/", "page"));
  else if (url.pathname.startsWith("/api/")) event.respondWith(networkFirst(req, url.pathname + url.search, "api"));
  else event.respondWith(networkFirst(req, url.pathname, "file"));
});

async function networkFirst(req, key, kind) {
  const cache = await caches.open(CACHE);
  const network = fetch(req).then(async (res) => {
    if (res.type === "opaqueredirect" || res.status === 401 || res.status === 403) await lock().catch(() => {});
    // If the owner can't be noted (storage full), show the fresh answer but don't save it.
    const owned = kind !== "api" || (isGood(res) && (await setUser(cache, res.headers.get("x-kwik-user")).then(() => true, () => false)));
    if (isGood(res) && owned) {
      // Stamp API copies with when they were saved, so the app can say how old they are.
      const copy = kind === "api" ? await stamp(res.clone()) : res.clone();
      await cache.put(key, copy).catch(() => {}); // storage full: still show the fresh answer
    }
    return res;
  });

  const saved = kind === "api" && !(await canShowSaved(cache)) ? undefined : await cache.match(key);
  try {
    if (!saved) return await network;
    // Don't hang on a weak signal: if the network is slow, show the saved copy (marked offline).
    const res = await Promise.race([network, sleep(SLOW_MS).then(() => null)]);
    if (res) return res;
    network.catch(() => {});
    // Signed out while waiting: the saved copy may be someone else's by now.
    if (kind === "api" && !(await canShowSaved(cache))) return await network;
    return markOffline(saved, kind);
  } catch {
    if (saved && (kind !== "api" || (await canShowSaved(cache)))) return markOffline(saved, kind);
    if (kind === "api") {
      return new Response(JSON.stringify({ error: "Offline. This hasn't been opened online on this phone yet." }), {
        status: 503,
        headers: { "content-type": "application/json", "x-kwik-offline": "none" },
      });
    }
    return Response.error();
  }
}

async function lock() {
  await (await caches.open(CACHE)).put(LOCK, new Response("1"));
}

// Answers saved before this rule existed have no owner, so they aren't shown either.
const canShowSaved = async (cache) => !!(await cache.match(USER)) && !(await cache.match(LOCK));

// One at a time, so a new person's first answers can't be mixed with the clean-up.
let userTurn = Promise.resolve();
function setUser(cache, user) {
  const turn = userTurn.then(async () => {
    const before = await cache.match(USER);
    if (!before || (await before.text()) !== user) {
      for (const r of await cache.keys()) if (new URL(r.url).pathname.startsWith("/api/")) await cache.delete(r);
      await cache.put(USER, new Response(user));
    }
    await cache.delete(LOCK);
  });
  userTurn = turn.catch(() => {});
  return turn;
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
