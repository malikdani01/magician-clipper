/* Magician Clipper service worker (PWA, 2026-11-29).
 *
 * Minimal and safe by design:
 * - The API (/api/*) is NEVER cached — every job/clip request hits the network.
 * - Navigations are network-first (a new deploy reaches the user immediately);
 *   the cached shell is only a fallback when the user is offline.
 * - Only same-origin static assets (JS/CSS/fonts/icons) are cached, under a
 *   versioned cache name, so an old bundle can never shadow a new deploy.
 * - If anything here fails, the app still works — the worker is an
 *   enhancement, never a dependency.
 */
const CACHE = 'magician-clipper-v1'
const PRECACHE = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png']

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  // API traffic is never cached.
  if (url.pathname.startsWith('/api/')) return

  if (request.mode === 'navigate') {
    // Network first; offline fallback is the cached app shell.
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone()
          caches.open(CACHE).then((cache) => cache.put('/', copy)).catch(() => undefined)
          return response
        })
        .catch(() => caches.match('/')),
    )
    return
  }

  // Static assets: cache first, refresh the cache in the background.
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone()
            caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined)
          }
          return response
        })
        .catch(() => cached)
      return cached || network
    }),
  )
})
