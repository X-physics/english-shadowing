/* 语镜 service worker: offline shell + instant repeat visits.
   Strategy: navigations & API = network-first (fresh data, cache fallback);
   static assets = stale-while-revalidate. Bump VERSION to invalidate. */
const VERSION = 'yujing-v1';
const SHELL = ['/', '/static/style.css', '/static/app.js', '/static/manifest.webmanifest',
               '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  const isStatic = url.pathname.startsWith('/static/');
  if (isStatic) {
    e.respondWith(
      caches.match(e.request).then(hit => {
        const fetchAndCache = fetch(e.request).then(res => {
          if (res.ok) caches.open(VERSION).then(c => c.put(e.request, res.clone()));
          return res;
        }).catch(() => hit);
        return hit || fetchAndCache;
      })
    );
  } else {
    e.respondWith(
      fetch(e.request).then(res => {
        if (res.ok && (e.request.mode === 'navigate' || url.pathname === '/api/library')) {
          const copy = res.clone();
          caches.open(VERSION).then(c => c.put(e.request, copy));
        }
        return res;
      }).catch(() => caches.match(e.request).then(hit => hit || caches.match('/')))
    );
  }
});
