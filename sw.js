// Caches the MyCo app files and pictures so MyCo opens fast and works offline.
// App files are network-first, so a new version shows up as soon as you open the app online.
// To release a change to this file or force everyone onto a new version, bump SHELL (for example v2 -> v3).
const SHELL = 'myco-shell-v5';
const IMAGES = 'myco-images-v1';
const FILES = [
  './', './index.html', './common.js', './config.js', './manifest.webmanifest',
  './myco-logo.png', './myco-icon.png', './mb-collect-icon.png', './pokellect-icon.png',
  './mb-collect/', './mb-collect/index.html',
  './pokellect/', './pokellect/index.html',
];

self.addEventListener('install', e => {
  // One missing file (for example an icon not uploaded yet) must not stop the install.
  e.waitUntil(caches.open(SHELL)
    .then(c => Promise.allSettled(FILES.map(f => c.add(f))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  // Only touch this app's own caches (other apps on the same address keep theirs).
  e.waitUntil(caches.keys().then(keys =>
    Promise.all(keys.filter(k => k.startsWith('myco-') && ![SHELL, IMAGES].includes(k)).map(k => caches.delete(k)))
  ).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;

  // Pictures from your own storage and Pokemon card pictures: cache first.
  if (url.pathname.includes('/storage/v1/object/public/') || url.hostname === 'assets.tcgdex.net' || url.hostname === 'images.pokemontcg.io') {
    e.respondWith(caches.open(IMAGES).then(async c => {
      const hit = await c.match(e.request);
      if (hit) return hit;
      const res = await fetch(e.request);
      if (res.ok || res.type === 'opaque') c.put(e.request, res.clone());
      return res;
    }));
    return;
  }

  // Database and sign-in calls: always live, each app has its own fallback copy.
  if (url.pathname.includes('/rest/v1/') || url.pathname.includes('/auth/v1/')) return;

  // Only handle this app's own files.
  if (url.origin !== self.location.origin) return;

  // App files: network first (skipping the browser's own HTTP cache) so updates show up right away.
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(SHELL).then(c => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request)));
});
