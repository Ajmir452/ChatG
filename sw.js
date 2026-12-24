// Always try the network first so updates show up; use the saved copy when offline.
const CACHE = 'chatg-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(list =>
    list[0] ? list[0].focus() : self.clients.openWindow('./')));
});
self.addEventListener('push', e => {
  const d = e.data.json();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(list => {
    if (list.some(c => c.visibilityState === 'visible')) return;   // already looking at ChatG
    const ringing = d.tag === 'call' && d.ringing;
    return self.registration.showNotification(d.title, {
      body: d.body, tag: d.tag, renotify: true, icon: 'icon-192.png',
      requireInteraction: ringing,   // stays on screen until tapped
      vibrate: ringing ? [800, 400, 800, 400, 800] : [200]
    });
  }));
});
