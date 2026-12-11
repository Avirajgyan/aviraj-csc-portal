const CACHE = "aviraj-csc-v1";

self.addEventListener("install", (e) => {
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);

  // Kabhi cache mat karo - Login / Token / Supabase / Admin / CSC data
  if (
    url.pathname.startsWith("/admin") ||
    url.pathname.startsWith("/csc") ||
    url.pathname.startsWith("/auth") ||
    url.hostname.includes("supabase") ||
    e.request.method !== "GET"
  ) {
    return;
  }

  // Sirf icon / css / js cache karo
  if (
    url.pathname.startsWith("/icons/") ||
    url.pathname.endsWith(".css") ||
    url.pathname.endsWith(".js") ||
    url.pathname.endsWith(".png")
  ) {
    e.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const cached = await cache.match(e.request);
        if (cached) return cached;
        const res = await fetch(e.request);
        if (res.ok) cache.put(e.request, res.clone());
        return res;
      })
    );
  }
});