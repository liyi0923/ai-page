const CACHE_NAME = 'osaka-2027-v22';
const IMG_CACHE = 'osaka-img-v1';
const CDN_CACHE = 'osaka-cdn-v1';
const STATIC_ASSETS = [
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './icon-192-maskable.png',
  './icon-512-maskable.png'
];
const CDN_WARM_ASSETS = [
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'
];
const MAX_IMG_ENTRIES = 80;

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      // 只抓一次 1.5 MB 的 index.html 並同時寫入 ./ 與 ./index.html，非 200 直接中止安裝避免洗掉舊快取
      const htmlJob = fetch('./index.html', { cache: 'reload', credentials: 'same-origin' }).then(function (res) {
        if (!res || res.status !== 200) throw new Error('index.html HTTP ' + (res && res.status));
        return Promise.all([
          cache.put('./index.html', res.clone()),
          cache.put('./', res)
        ]);
      });
      const staticJobs = STATIC_ASSETS.map(function (asset) {
        return fetch(asset, { cache: 'reload', credentials: 'same-origin' }).then(function (res) {
          if (!res || res.status !== 200) throw new Error(asset + ' HTTP ' + (res && res.status));
          return cache.put(asset, res);
        });
      });
      return Promise.all([htmlJob].concat(staticJobs));
    }).then(function () {
      // 順手預暖 Leaflet 離線套件到獨立 CDN 快取（失敗不阻擋安裝）
      return caches.open(CDN_CACHE).then(function (cdn) {
        return Promise.all(CDN_WARM_ASSETS.map(function (u) {
          return cdn.match(u).then(function (hit) {
            if (hit) return;
            return fetch(u).then(function (res) {
              if (res && res.status === 200) return cdn.put(u, res);
            });
          }).catch(function () {});
        }));
      }).catch(function () {});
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
          .filter(function (k) { return k !== CACHE_NAME && k !== IMG_CACHE && k !== CDN_CACHE; })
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

function trimCache(cache, maxEntries) {
  return cache.keys().then(function (keys) {
    if (keys.length <= maxEntries) return;
    const drop = keys.slice(0, keys.length - maxEntries);
    return Promise.all(drop.map(function (k) { return cache.delete(k); }));
  }).catch(function () {});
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

  // 同源資源：網路優先（8s 逾時支援漫遊下載 1.5MB HTML＋5xx 回退），頁面導覽統一寫入 ./ 與 ./index.html 避免 query 參數膨脹快取
  if (url.origin === self.location.origin) {
    const isNav = req.mode === 'navigate';
    event.respondWith(
      fetchWithTimeout(req.url, { cache: 'no-cache', credentials: 'same-origin' }, 8000)
        .then(function (res) {
          if (!res || res.status >= 500) throw new Error('Server error ' + (res && res.status));
          if (res.status === 200) {
            if (isNav) {
              const c1 = res.clone();
              const c2 = res.clone();
              event.waitUntil(
                caches.open(CACHE_NAME).then(function (cache) {
                  return Promise.all([cache.put('./', c1), cache.put('./index.html', c2)]);
                }).catch(function () {})
              );
            } else {
              const c1 = res.clone();
              event.waitUntil(
                caches.open(CACHE_NAME).then(function (cache) {
                  return cache.put(req, c1);
                }).catch(function () {})
              );
            }
          }
          return res;
        })
        .catch(function () {
          return caches.match(req).then(function (hit) {
            if (hit) return hit;
            if (!isNav) return Response.error();
            return caches.match('./index.html').then(function (h2) {
              if (h2) return h2;
              return caches.match('./').then(function (h3) {
                return h3 || Response.error();
              });
            });
          });
        })
    );
    return;
  }

  // Google Drive 同步圖片（檔案 ID 不可變）：獨立快取＋上限管理，節省日本漫遊流量
  if (url.hostname.indexOf('lh3.googleusercontent.com') >= 0) {
    event.respondWith(
      caches.open(IMG_CACHE).then(function (cache) {
        return cache.match(req).then(function (cached) {
          if (cached) return cached;
          return fetch(req).then(function (res) {
            if (res && (res.status === 200 || res.type === 'opaque')) {
              const copy = res.clone();
              event.waitUntil(
                cache.put(req, copy).then(function () { return trimCache(cache, MAX_IMG_ENTRIES); }).catch(function () {})
              );
            }
            return res;
          }).catch(function () { return Response.error(); });
        });
      })
    );
    return;
  }

  // 字型與 Leaflet 靜態函式庫：存於獨立 CDN_CACHE（升版不清空），快取優先 + 背景更新
  if (
    url.hostname.indexOf('unpkg.com') >= 0 ||
    url.hostname.indexOf('fonts.googleapis.com') >= 0 ||
    url.hostname.indexOf('fonts.gstatic.com') >= 0
  ) {
    event.respondWith(
      caches.open(CDN_CACHE).then(function (cache) {
        return cache.match(req).then(function (cached) {
          const net = fetch(req).then(function (res) {
            if (res && res.status === 200) {
              const copy = res.clone();
              cache.put(req, copy).catch(function () {});
            }
            return res;
          }).catch(function () { return cached || Response.error(); });
          if (cached) {
            event.waitUntil(net.catch(function () {}));
            return cached;
          }
          return net;
        });
      })
    );
  }
});
