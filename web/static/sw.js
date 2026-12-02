// Stillwater service worker: makes the app installable and gives a friendly page when the server is
// unreachable. It deliberately caches almost nothing: the catalog, status (screen-time lock), videos and
// pictures are always fetched live, so limits and parent changes take effect immediately.
const CACHE = 'shell-v1';
const SHELL = ['/', '/style.css', '/app.js', '/manifest.webmanifest', '/icons/logo-mark.png', '/fonts/Fredoka.ttf'];
const LIVE = ['/api/', '/media/', '/thumb/', '/sub/', '/avatar/', '/banner/', '/profile-avatar'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const r = e.request;
  const u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin || LIVE.some(p => u.pathname.startsWith(p))) return;   // network as usual
  // App shell: network first (so updates arrive), cache as the fallback when offline.
  e.respondWith(fetch(r).then(res => {
    if (res.ok && (r.mode === 'navigate' ? u.pathname === '/' : SHELL.includes(u.pathname))) {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(r.mode === 'navigate' ? '/' : r, copy));
    }
    return res;
  }).catch(() => caches.match(r.mode === 'navigate' ? '/' : r).then(hit => hit || new Response('Offline', { status: 503, statusText: 'Offline' }))));
});
