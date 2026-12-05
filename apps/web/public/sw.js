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
 *
 * Web Push (2026-12-02): the 'push' handler below shows the job
 * notification the server sent (title "Magician Clipper", Clipper
 * logo as icon, vibration, tag per job so a later event replaces
 * the earlier one). A tap opens the job page. The push payload is
 * encrypted end-to-end (RFC 8291) — this worker only ever sees
 * the decrypted JSON the browser hands it.
 */
const CACHE = 'magician-clipper-v5' // bumped 2026-12-06: notificationclick now focuses a tab already on the job page (pathname match) instead of opening a duplicate tab
const PRECACHE = ['/', '/manifest.json', '/icons/icon-192.png', '/icons/icon-512.png']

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

// Web Push (2026-12-02): show the job notification. The payload
// is the JSON PushDispatcher sends — title is always
// "Magician Clipper", the body carries the reason, tag is per job
// so a later event for the same job replaces the earlier banner
// instead of stacking. vibrate works on Android; the sound is the
// phone's own notification sound (a website cannot set a custom
// one), and whether the banner shows on the lock screen follows
// the phone's notification settings — this payload asks for the
// default high visibility and cannot override Do Not Disturb.
self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = {}
  }
  const title =
    typeof data.title === 'string' && data.title ? data.title : 'Magician Clipper'
  const body = typeof data.body === 'string' ? data.body : ''
  const url =
    data.data && typeof data.data.url === 'string' ? data.data.url : '/jobs'
  const tag = typeof data.tag === 'string' && data.tag ? data.tag : 'clipper'

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: typeof data.icon === 'string' ? data.icon : '/icons/icon-192.png',
      badge: typeof data.badge === 'string' ? data.badge : '/icons/icon-192.png',
      tag,
      renotify: true,
      vibrate: [200, 100, 200],
      silent: false,
      data: { url },
    }),
  )
})

// Web Push (2026-12-02): tapping the notification opens the job
// page — focusing the tab if it is already open, otherwise
// opening a new one. The match is by pathname (2026-12-06): an
// open tab on /jobs/28?tab=clips is the same job page, and an
// exact-string match would have opened a duplicate tab instead.
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url =
    (event.notification.data && event.notification.data.url) || '/jobs'
  const target = new URL(url, self.location.origin)
  const targetPath = target.pathname

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        try {
          if (new URL(client.url).pathname === targetPath && 'focus' in client) {
            return client.focus()
          }
        } catch {
          // A client URL that cannot be parsed is not our job page.
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(target.href)
      return undefined
    }),
  )
})
