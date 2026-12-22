// Only the public reader shell is cached. Never fall back for API or file requests.
const CACHE = 'yeomoa-reader-v3'
const SHELL = ['/offline.html', '/app.css', '/offline.js']
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('yeomoa-reader-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()))
})
self.addEventListener('fetch', event => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.search) return
  const navigation = request.mode === 'navigate' && ['/', '/index.html'].includes(url.pathname)
  if (!navigation && !SHELL.includes(url.pathname)) return
  event.respondWith(fetch(request).catch(async () => {
    const cache = await caches.open(CACHE)
    return await cache.match(navigation ? '/offline.html' : url.pathname) || Response.error()
  }))
})
