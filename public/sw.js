/** The build id below is filled in by `build.ts`, so every deploy produces a different file and the browser installs it as an update. */
const BUILD_ID = '__BUILD_ID__';
const CACHE_PREFIX = 'gusto-shell-';
const CACHE_NAME = `${CACHE_PREFIX}${BUILD_ID}`;

/** No skipWaiting here: the new version waits until the user taps "Update" in the app (it sends SKIP_WAITING). */
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') void self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      // Only the shell caches of older builds; other caches (such as the recipe photos) belong to the app
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
            .map((name) => caches.delete(name))
        )
      )
      .then(() => self.clients.claim())
  );
});

/** Network first so users always get the newest build; the cache is the offline fallback. */
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const isSameOriginGet = request.method === 'GET' && new URL(request.url).origin === self.location.origin;
  if (!isSameOriginGet) return;

  event.respondWith(
    // `no-cache` revalidates with the server, so the browser's HTTP cache never serves a stale page or script
    fetch(request, { cache: 'no-cache' })
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          void caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(async () => (await caches.match(request)) ?? (await caches.match('/')) ?? Response.error())
  );
});
