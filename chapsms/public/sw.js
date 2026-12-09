// ChapsSmS service worker. Its only jobs are to make the site installable to the
// home screen and to show a friendly page when the phone is offline.
//
// It deliberately caches nothing else: pages must pick up a new deploy at once,
// Next's hashed /_next/static files are already cached by the browser, and the
// API must always be live (balances, OTPs).
const CACHE = 'chapssms-offline-v1';
const OFFLINE_URL = '/offline.html';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.add(new Request(OFFLINE_URL, { cache: 'reload' }))));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return; // let the browser handle everything else
  event.respondWith(
    fetch(event.request).catch(() => caches.match(OFFLINE_URL))
  );
});
