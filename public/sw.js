/*
 * Velocity service worker: caches the app shell and every built asset so the game starts and
 * plays with no network after the first visit. All URLs are resolved against the worker scope,
 * so the same file works at the site root and under a sub-folder (GitHub Pages /Velocity/).
 *
 *  - install: precache the shell (page, manifest, offline screen, icons)
 *  - fetch: navigations = network first, then cached index.html, then offline.html
 *           other same-origin GETs = cache first, then network and store in the runtime cache
 *           (the hashed JS/CSS bundle and the inlined Rapier WASM module end up here)
 *  - activate: remove caches from older versions
 */
const VERSION = 'v1';
const SHELL_CACHE = 'velocity-shell-' + VERSION;
const RUNTIME_CACHE = 'velocity-runtime-' + VERSION;
const SCOPE = self.registration.scope;
const INDEX_URL = new URL('index.html', SCOPE).href;
const OFFLINE_URL = new URL('offline.html', SCOPE).href;
const SHELL = ['', 'index.html', 'manifest.webmanifest', 'offline.html', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-512-maskable.png', 'icons/icon-180.png'].map(function (p) {
  return new URL(p, SCOPE).href;
});

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(SHELL_CACHE).then(function (cache) {
      return Promise.all(
        SHELL.map(function (url) {
          return fetch(new Request(url, { cache: 'reload' }))
            .then(function (res) {
              if (res && res.ok) return cache.put(url, res);
            })
            .catch(function () {});
        }),
      );
    }).then(function () {
      return self.skipWaiting();
    }),
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys
          .filter(function (k) {
            return k.indexOf('velocity-') === 0 && k !== SHELL_CACHE && k !== RUNTIME_CACHE;
          })
          .map(function (k) {
            return caches.delete(k);
          }),
      );
    }).then(function () {
      return self.clients.claim();
    }),
  );
});

self.addEventListener('fetch', function (event) {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.href.indexOf(SCOPE) !== 0) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then(function (res) {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(RUNTIME_CACHE).then(function (cache) {
              cache.put(INDEX_URL, copy);
            }).catch(function () {});
          }
          return res;
        })
        .catch(function () {
          return caches.open(SHELL_CACHE).then(function (shell) {
            return shell.match(INDEX_URL).then(function (hit) {
              if (hit) return hit;
              return shell.match(OFFLINE_URL).then(function (off) {
                return off || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } });
              });
            });
          });
        }),
    );
    return;
  }

  event.respondWith(
    caches.match(req).then(function (cached) {
      if (cached) return cached;
      return fetch(req)
        .then(function (res) {
          if (res && res.ok && (res.type === 'basic' || res.type === 'default')) {
            const copy = res.clone();
            caches.open(RUNTIME_CACHE).then(function (cache) {
              cache.put(req, copy);
            }).catch(function () {});
          }
          return res;
        })
        .catch(function () {
          return new Response('', { status: 504, statusText: 'Offline' });
        });
    }),
  );
});
