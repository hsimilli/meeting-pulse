const CACHE_NAME = 'meetingpulse-mobile-v13';

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(['./', './manifest.webmanifest']))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    void self.skipWaiting();
  }
});

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let raw = {};
  try {
    raw = event.data.json();
  } catch {
    raw = { notification: { title: 'MeetingPulse', body: event.data.text() } };
  }
  const data = raw.data || {};
  const notif = raw.notification || {};
  const title = String(data.title || notif.title || 'MeetingPulse');
  const body = String(data.body || notif.body || 'Upcoming meeting');
  const targetUrl = typeof data.url === 'string' && data.url ? data.url : './';
  const tag = typeof data.tag === 'string' && data.tag ? data.tag : 'meetingpulse-fcm';
  const urgent = String(data.urgent || '') === '1' || String(data.urgent || '') === 'true';

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: './icon-192.png?v=2',
      badge: './badge-96.png?v=1',
      tag,
      renotify: true,
      requireInteraction: urgent,
      vibrate: urgent ? [250, 100, 250, 100, 350] : [180, 80, 180],
      data: { url: targetUrl }
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || './';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          void client.focus();
          if (targetUrl && targetUrl !== './' && targetUrl.startsWith('http')) {
            return self.clients.openWindow(targetUrl);
          }
          return client;
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache version.json so remote update checks are always fresh
  if (url.pathname.endsWith('/version.json')) {
    event.respondWith(fetch(req, { cache: 'no-store' }));
    return;
  }

  // Keep static legal/support pages directly served without overwriting app-shell cache
  if (
    url.pathname === '/privacy' ||
    url.pathname === '/privacy.html' ||
    url.pathname === '/terms' ||
    url.pathname === '/terms.html' ||
    url.pathname === '/support' ||
    url.pathname === '/support.html' ||
    /^\/google[a-f0-9]+\.html$/i.test(url.pathname)
  ) {
    event.respondWith(fetch(req, { cache: 'no-store' }));
    return;
  }

  // Always let OAuth redirects & HTML navigations hit the network fresh
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req, { cache: 'no-store' })
        .then((res) => {
          const copy = res.clone();
          void caches.open(CACHE_NAME).then((cache) => cache.put('./', copy));
          return res;
        })
        .catch(() => caches.match('./'))
    );
    return;
  }

  event.respondWith(
    fetch(req)
      .then((res) => {
        const copy = res.clone();
        void caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        return res;
      })
      .catch(() => caches.match(req))
  );
});
