const VERSION = 'v16'
const STATIC_CACHE = `app-static-${VERSION}`
const BANNER_CACHE = `banner-images-${VERSION}`
const RESIDENT_API_CACHE = `resident-api-${VERSION}`
const ACTIVE_CACHES = [STATIC_CACHE, BANNER_CACHE, RESIDENT_API_CACHE]
const IMAGE_HOSTS = [
  'drive.google.com',
  'lh3.googleusercontent.com',
  'googleusercontent.com'
]

self.addEventListener('install', (event) => {
  event.waitUntil(Promise.resolve())
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const cacheNames = await caches.keys()
    await Promise.all(
      cacheNames
        .filter((cacheName) => !ACTIVE_CACHES.includes(cacheName))
        .map((cacheName) => caches.delete(cacheName))
    )
    await self.clients.claim()
  })())
})

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting()
  }
})

const isBannerImageRequest = (requestUrl, destination) => {
  if (destination !== 'image') return false

  if (IMAGE_HOSTS.some((host) => requestUrl.hostname.includes(host))) {
    return true
  }

  return requestUrl.pathname.includes('/banner')
}

const isStaticAssetRequest = (requestUrl, request) => {
  if (requestUrl.origin !== self.location.origin) return false

  if (request.destination === 'script' || request.destination === 'style' || request.destination === 'font' || request.destination === 'worker') {
    return true
  }

  return requestUrl.pathname.startsWith('/assets/')
}

const isResidentApiRequest = (requestUrl) => {
  if (requestUrl.origin !== self.location.origin) return false

  return requestUrl.pathname.includes('/.netlify/functions/resident-bootstrap')
}

const staleWhileRevalidate = async (request, cacheName) => {
  const cache = await caches.open(cacheName)
  const cached = await cache.match(request)
  const networkFetch = fetch(request)
    .then((response) => {
      if (response.ok || response.type === 'opaque') {
        void cache.put(request, response.clone())
      }
      return response
    })
    .catch(() => cached)

  return cached || networkFetch
}

const networkFirstStatic = async (request, cacheName) => {
  const cache = await caches.open(cacheName)
  const cached = await cache.match(request)
  // Vite assets have content hashes. Reuse their exact URL without another
  // download, so a slow connection cannot interrupt a cached login route.
  if (cached && new URL(request.url).pathname.startsWith('/assets/')) return cached

  try {
    const response = await fetch(request)
    if (response.ok || response.type === 'opaque') {
      void cache.put(request, response.clone())
    }

    return response
  } catch {
    if (cached) {
      return cached
    }

    throw new Error('offline')
  }
}

const cacheFirstWithRefresh = async (request, cacheName) => {
  const cache = await caches.open(cacheName)
  const cached = await cache.match(request)

  const refreshRequest = fetch(request)
    .then((response) => {
      if (response.ok || response.type === 'opaque') {
        void cache.put(request, response.clone())
      }
      return response
    })
    .catch(() => undefined)

  if (cached) {
    void refreshRequest
    return cached
  }

  const networkResponse = await refreshRequest
  if (networkResponse) {
    return networkResponse
  }

  throw new Error('offline')
}

const networkFirstDocument = async (request) => {
  try {
    return await fetch(request, { cache: 'no-store' })
  } catch {
    return new Response(
      '<!doctype html><title>Refreshing Hostel Portal</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0f1230;color:#fff;font-family:system-ui,sans-serif}main{max-width:320px;padding:24px;text-align:center}</style><main><h1>Refreshing...</h1><p>Please check your connection. This page will try again shortly.</p></main><script>setTimeout(function(){location.reload()},2500)</script>',
      {
        status: 503,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      }
    )
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event

  if (request.method !== 'GET') return

  const requestUrl = new URL(request.url)

  if (isBannerImageRequest(requestUrl, request.destination)) {
    event.respondWith(cacheFirstWithRefresh(request, BANNER_CACHE))
    return
  }

  if (isResidentApiRequest(requestUrl)) {
    event.respondWith(staleWhileRevalidate(request, RESIDENT_API_CACHE))
    return
  }

  if (request.mode === 'navigate' || request.destination === 'document') {
    if (requestUrl.origin === self.location.origin) {
      event.respondWith(networkFirstDocument(request))
    }
    return
  }

  if (isStaticAssetRequest(requestUrl, request)) {
    event.respondWith(networkFirstStatic(request, STATIC_CACHE))
  }
})

self.addEventListener('push', (event) => {
  let payload = {}
  if (event.data) {
    try {
      payload = event.data.json() || {}
    } catch {
      try {
        const text = event.data.text()
        if (text) payload = { body: text }
      } catch {
        payload = {}
      }
    }
  }

  const title = typeof payload.title === 'string' && payload.title ? payload.title : 'HostelOne'
  const body = typeof payload.body === 'string' ? payload.body : ''
  const tag = typeof payload.tag === 'string' && payload.tag ? payload.tag : undefined
  const url = typeof payload.url === 'string' && payload.url ? payload.url : '/'

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-72.png',
      tag,
      renotify: Boolean(tag),
      data: { url },
    })
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const rawUrl = event.notification?.data?.url
  let targetUrl = new URL('/', self.location.origin).href
  if (typeof rawUrl === 'string' && rawUrl.startsWith('/')) {
    try {
      const candidate = new URL(rawUrl, self.location.origin)
      if (candidate.origin === self.location.origin) targetUrl = candidate.href
    } catch {
      // Invalid links fall back to the resident dashboard.
    }
  }

  event.waitUntil((async () => {
    const windowClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const exactMatch = windowClients.find((client) => client.url === targetUrl)
    if (exactMatch) return exactMatch.focus()
    for (const client of windowClients) {
      const currentUrl = new URL(client.url)
      if (currentUrl.origin === self.location.origin && !/^\/(manager|hostel-admin)(\/|$)/.test(currentUrl.pathname)) {
        const navigated = await client.navigate?.(targetUrl).catch(() => null)
        if (navigated) return navigated.focus()
      }
    }
    return self.clients.openWindow(targetUrl)
  })())
})
