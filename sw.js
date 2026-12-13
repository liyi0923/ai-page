const CACHE_NAME = 'osaka-2027-v4';
const IMG_CACHE = 'osaka-img-v1';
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
      return Promise.all(
        CORE_ASSETS.map(function (asset) {
          return fetch(asset, { cache: 'reload', credentials: 'same-origin' }).then(function (res) {
            if (res && res.status === 200) return cache.put(asset, res);
          });
        })
      );
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys
          .filter(function (k) { return k !== CACHE_NAME && k !== IMG_CACHE; })
          .map(function (k) { return caches.delete(k); })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

function fetchWithTimeout(url, opts, ms) {
  if (typeof AbortController === 'undefined') return fetch(url, opts);
  const ctrl = new AbortController();
  const tm = setTimeout(function () { ctrl.abort(); }, ms);
  return fetch(url, Object.assign({}, opts, { signal: ctrl.signal })).finally(function () {
    clearTimeout(tm);
  });
}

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

  // 主頁與同源資源：網路優先（含 4.5s 弱網逾時＋5xx 回退），同步更新 ./ 與 ./index.html
  if (url.origin === self.location.origin || req.mode === 'navigate') {
    const isNav = req.mode === 'navigate';
    event.respondWith(
      fetchWithTimeout(req.url, { cache: 'no-cache', credentials: 'same-origin' }, isNav ? 4500 : 8000)
        .then(function (res) {
          if (!res || res.status >= 500) throw new Error('Server error ' + (res && res.status));
          if (res.status === 200) {
            const c1 = res.clone();
            const c2 = isNav ? res.clone() : null;
            const c3 = isNav ? res.clone() : null;
            event.waitUntil(
              caches.open(CACHE_NAME).then(function (cache) {
                const ops = [cache.put(req, c1)];
                if (isNav && c2 && c3) {
                  ops.push(cache.put('./', c2), cache.put('./index.html', c3));
                }
                return Promise.all(ops);
              }).catch(function () {})
            );
          }
          return res;
        })
        .catch(function () {
          return caches.match(req).then(function (hit) {
            if (hit) return hit;
            if (!isNav) return Response.error();
            return caches.match('./index.html').then(function (h2) {
              return h2 || caches.match('./') || Response.error();
            });
          });
        })
    );
    return;
  }

  // Google Drive 同步圖片（檔案 ID 不可變）：獨立快取＋純快取優先，節省日本漫遊流量
  if (url.hostname.indexOf('lh3.googleusercontent.com') >= 0) {
    event.respondWith(
      caches.open(IMG_CACHE).then(function (cache) {
        return cache.match(req).then(function (cached) {
          if (cached) return cached;
          return fetch(req).then(function (res) {
            if (res && (res.status === 200 || res.type === 'opaque')) {
              const copy = res.clone();
              event.waitUntil(cache.put(req, copy).catch(function () {}));
            }
            return res;
          }).catch(function () { return Response.error(); });
        });
      })
    );
    return;
  }

  // 字型與 Leaflet 靜態函式庫：快取優先 + 背景更新（僅存 status 200）
  if (
    url.hostname.indexOf('unpkg.com') >= 0 ||
    url.hostname.indexOf('fonts.googleapis.com') >= 0 ||
    url.hostname.indexOf('fonts.gstatic.com') >= 0
  ) {
    event.respondWith(
      caches.match(req).then(function (cached) {
        const net = fetch(req).then(function (res) {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then(function (cache) { return cache.put(req, copy); }).catch(function () {});
          }
          return res;
        }).catch(function () { return cached || Response.error(); });
        if (cached) {
          event.waitUntil(net.catch(function () {}));
          return cached;
        }
        return net;
      })
    );
  }
});
