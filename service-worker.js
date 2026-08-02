const CACHE_NAME = 'injectable-estradiol-tools-v1';
const APP_FILES = [
  './',
  './index.html',
  './manifest.webmanifest',
  './styles.css',
  './styles/base.css',
  './styles/chrome.css',
  './styles/chart.css',
  './styles/timeline.css',
  './styles/sidebar.css',
  './styles/popovers.css',
  './styles/responsive.css',
  './styles/gtk.css',
  './assets/icon.svg',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './js/ester-data.js',
  './js/time.js',
  './js/importer.js',
  './js/simulation.js',
  './js/solver.js',
  './js/toolbox.js',
  './js/state.js',
  './js/storage.js',
  './js/chart.js',
  './js/timeline.js',
  './js/app-core.js',
  './js/app-render.js',
  './js/app-interactions.js',
  './js/app.js'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_FILES)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(
      keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))
    ))
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== location.origin) return;
  event.respondWith(
    caches.match(event.request).then(cached => cached || fetch(event.request).then(response => {
      const copy = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
      return response;
    }))
  );
});
