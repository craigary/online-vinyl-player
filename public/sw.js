const CACHE_NAME = 'vinyl-shell-v1'
const NAVIGATION_TIMEOUT_MS = 1500

const STATIC_ASSET_PREFIXES = ['/assets/', '/fonts/']
const STATIC_EXACT_PATHS = new Set([
  '/apple-touch-icon.png',
  '/favicon.ico',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-96.png',
  '/icon-maskable-192.png',
  '/icon-maskable-512.png',
  '/icon.svg',
])

function isStaticShellAsset(pathname) {
  if (STATIC_EXACT_PATHS.has(pathname)) {
    return true
  }
  return STATIC_ASSET_PREFIXES.some((prefix) => pathname.startsWith(prefix))
}

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  )
})

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CLEAR_HTML_CACHE') {
    const clearPromise = caches.open(CACHE_NAME).then(async (cache) => {
      const requests = await cache.keys()
      await Promise.all(
        requests
          .filter((req) => {
            const url = new URL(req.url)
            return !isStaticShellAsset(url.pathname)
          })
          .map((req) => cache.delete(req))
      )
    })
    if (event.ports && event.ports[0]) {
      clearPromise.then(() => event.ports[0].postMessage({ ok: true }))
    }
  }
})

async function handleNavigationRequest(event) {
  const { request } = event
  const cache = await caches.open(CACHE_NAME)

  const networkPromise = fetch(request).then((response) => {
    if (response && response.ok) {
      event.waitUntil(cache.put(request, response.clone()))
    }
    return response
  })

  const cachedResponse = await cache.match(request)
  if (!cachedResponse) {
    return networkPromise
  }

  let timeoutId
  const timeoutPromise = new Promise((resolve) => {
    timeoutId = setTimeout(() => resolve(cachedResponse), NAVIGATION_TIMEOUT_MS)
  })

  try {
    const winner = await Promise.race([networkPromise, timeoutPromise])
    clearTimeout(timeoutId)
    return winner
  } catch {
    clearTimeout(timeoutId)
    return cachedResponse
  }
}

async function pruneStaleFontCssEntries(cache, requestUrl) {
  if (!requestUrl.pathname.startsWith('/fonts/') || !requestUrl.pathname.endsWith('/result.css')) {
    return
  }
  const keys = await cache.keys()
  await Promise.all(
    keys
      .filter((req) => {
        const cachedUrl = new URL(req.url)
        return cachedUrl.pathname === requestUrl.pathname && cachedUrl.search !== requestUrl.search
      })
      .map((req) => cache.delete(req))
  )
}

async function handleStaticAssetRequest(event) {
  const { request } = event
  const cache = await caches.open(CACHE_NAME)
  const cached = await cache.match(request)
  if (cached) {
    return cached
  }
  const response = await fetch(request)
  if (response && response.ok) {
    const requestUrl = new URL(request.url)
    event.waitUntil(
      cache.put(request, response.clone()).then(() => pruneStaleFontCssEntries(cache, requestUrl))
    )
  }
  return response
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') {
    return
  }

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) {
    return
  }

  // Never intercept version checks, API/presence routes, or analytics proxy
  if (
    url.pathname === '/version.json' ||
    url.pathname === '/manifest.webmanifest' ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/m/')
  ) {
    return
  }

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigationRequest(event))
    return
  }

  if (isStaticShellAsset(url.pathname)) {
    event.respondWith(handleStaticAssetRequest(event))
  }
})
