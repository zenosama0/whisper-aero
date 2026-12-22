const CACHE = 'whisper-shell-v71';
const FILES = [
  './',
  './index.html',
  './fonts.css?v=71',
  './fonts/dm-sans-normal-latin.woff2',
  './fonts/manrope-normal-latin.woff2',
  './styles.css?v=71',
  './auth.css?v=71',
  './overrides.css?v=71',
  './themes.css?v=71',
  './css/standalone.css?v=71',
  './app.js?v=71',
  './app-config.js',
  './manifest.webmanifest',
  './icon.svg',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png',
  './js/vendor/supabase.min.js?v=71',
  './js/config.js?v=71',
  './js/idb.js?v=71',
  './js/outbox.js?v=71',
  './js/media-crypto.js?v=71',
  './js/media-sync.js?v=71',
  './js/qr.js?v=71',
  './js/voice.js?v=71',
  './js/compression.js?v=71',
  './js/stickers.js?v=71',
  './js/features.js?v=71',
  './js/webrtc.js?v=71',
  './js/e2ee.js?v=71',
  './js/emoji.js?v=71',
  './js/media.js?v=71',
  './js/native.js?v=71',
  './js/utils.js?v=71',
  './js/state.js?v=71',
  './js/api.js?v=71',
  './js/realtime.js?v=71',
  './js/viewOnce.js?v=71',
  './js/pet-sprites.js?v=71',
  './js/ui/chat.js?v=71',
  './js/ui/pet.js?v=71',
  './js/ui/modals.js?v=71',
  './js/main.js?v=71',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('whisper-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/version.json')) return;
  if (/\.html$/i.test(url.pathname) && !url.pathname.endsWith('/index.html')) return;

  if (
    url.pathname === '/'
    || url.pathname.endsWith('/whisper-aero')
    || url.pathname.endsWith('/whisper-aero/')
    || url.pathname.endsWith('/index.html')
  ) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = (await cache.match('./index.html')) || (await cache.match('./'));
      const forceFresh = url.searchParams.has('_u');
      const networkPromise = fetch('./index.html', { cache: 'no-cache' })
        .then((res) => {
          if (res && res.ok) cache.put('./index.html', res.clone());
          return res;
        })
        .catch(() => null);
      if (forceFresh) {
        return (await networkPromise) || cached || new Response('Offline', { status: 503 });
      }
      return cached || (await networkPromise) || new Response('Offline', { status: 503 });
    })());
    return;
  }

  const isImmutableAsset = url.search.includes('v=')
    || /\.(png|svg|gif|webp|webmanifest|woff2)$/i.test(url.pathname)
    || url.pathname.endsWith('/app-config.js');

  if (isImmutableAsset) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(event.request);
      if (cached) return cached;
      try {
        const res = await fetch(event.request, { cache: 'no-cache' });
        if (res && res.ok) cache.put(event.request, res.clone());
        return res;
      } catch {
        const loose = await cache.match(event.request, { ignoreSearch: true });
        return loose || new Response('', { status: 504 });
      }
    })());
    return;
  }

  event.respondWith(
    fetch(event.request, { cache: 'no-cache' })
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true }).then((cached) => cached || new Response('', { status: 504 }))),
  );
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data?.json() || {};
  } catch {
    data = {};
  }

  const conversationId = data.conversationId || '';
  const tag = data.tag || (conversationId ? `whisper-msg-${conversationId}` : 'whisper');
  const nextLine = String(data.body || 'You have a new notification.');

  event.waitUntil((async () => {
    const windowClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const hasVisibleClient = windowClients.some(
      (client) => client.visibilityState === 'visible' || client.focused,
    );
    if (hasVisibleClient) return;

    const existing = await self.registration.getNotifications({ tag }).catch(() => []);
    let lines = [];
    if (existing.length) {
      const prev = existing[0];
      const prevLines = Array.isArray(prev.data?.lines)
        ? prev.data.lines
        : (prev.body ? prev.body.split('\n') : []);
      lines = [...prevLines, nextLine].slice(-6);
    } else {
      lines = [nextLine];
    }

    const targetUrl = data.url || (conversationId ? `./?chat=${conversationId}` : './');
    await self.registration.showNotification(data.title || 'Whisper', {
      body: lines.join('\n'),
      icon: data.icon || './icon-192.png',
      badge: './icon-192.png',
      tag,
      renotify: true,
      vibrate: data.vibrate || [120],
      data: {
        url: targetUrl,
        conversationId,
        lines,
      },
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const baseScope = self.registration.scope;
  const rawUrl = event.notification.data?.url || './';
  const target = new URL(rawUrl, baseScope).href;
  const conversationId = event.notification.data?.conversationId || '';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      const client = clients.find((c) => c.url.startsWith(baseScope));
      if (client) {
        if (conversationId) {
          client.postMessage({ type: 'OPEN_CHAT', conversationId });
        }
        return client.focus();
      }
      return self.clients.openWindow(target);
    }),
  );
});
