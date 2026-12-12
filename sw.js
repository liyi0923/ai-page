const CACHE_NAME = 'osaka-2027-v3';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(CORE_ASSETS).catch(function () {});
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.filter(function (k) { return k !== CACHE_NAME; }).map(function (k) { return caches.delete(k); })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // 即時 API（Apps Script、天氣、匯率、Nominatim、地圖圖磚）永遠直連網路，不快取
  if (
    url.hostname.indexOf('script.google.com') >= 0 ||
    url.hostname.indexOf('script.googleusercontent.com') >= 0 ||
    url.hostname.indexOf('open-meteo.com') >= 0 ||
    url.hostname.indexOf('open.er-api.com') >= 0 ||
    url.hostname.indexOf('nominatim.openstreetmap.org') >= 0 ||
    url.hostname.indexOf('tile.openstreetmap.org') >= 0 ||
    /mt[0-3]\.google\.com/.test(url.hostname)
  ) {
    return;
  }

  // 主頁與同源資源：網路優先（繞過 10 分鐘 HTTP 快取），離線時自動回退快取
  if (url.origin === self.location.origin || req.mode === 'navigate') {
    event.respondWith(
      fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then(function (res) {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then(function (cache) { cache.put(req, copy); }).catch(function () {});
        }
        return res;
      }).catch(function () {
        return caches.match(req).then(function (hit) {
          if (hit) return hit;
          return caches.match('./index.html').then(function (h2) {
            return h2 || caches.match('./');
          });
        });
      })
    );
    return;
  }

  // 字型與 Leaflet 靜態函式庫、Google Drive 同步圖片：快取優先 + 背景更新
  if (
    url.hostname.indexOf('unpkg.com') >= 0 ||
    url.hostname.indexOf('fonts.googleapis.com') >= 0 ||
    url.hostname.indexOf('fonts.gstatic.com') >= 0 ||
    url.hostname.indexOf('lh3.googleusercontent.com') >= 0
  ) {
    event.respondWith(
      caches.match(req).then(function (cached) {
        const net = fetch(req).then(function (res) {
          if (res && (res.status === 200 || res.type === 'opaque')) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then(function (cache) { cache.put(req, copy); }).catch(function () {});
          }
          return res;
        }).catch(function () { return cached; });
        return cached || net;
      })
    );
  }
});
