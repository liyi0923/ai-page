const CACHE_NAME = 'osaka-2027-v80';
const ART_CACHE = 'osaka-art-v1';
const IMG_CACHE = 'osaka-img-v1';
const CDN_CACHE = 'osaka-cdn-v1';
const TILE_CACHE = 'osaka-tiles-v1';
const STATIC_ASSETS = [
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './icon-192-maskable.png',
  './icon-512-maskable.png'
];
const ART_ASSETS = [
  './art/day-0.webp',
  './art/day-1.webp',
  './art/day-2.webp',
  './art/day-3.webp',
  './art/day-4.webp',
  './art/day-5.webp',
  './art/day-6.webp',
  './art/day-7.webp',
  './art/night-0.webp',
  './art/night-1.webp',
  './art/night-2.webp',
  './art/night-3.webp',
  './art/night-4.webp',
  './art/night-5.webp',
  './art/night-6.webp',
  './art/night-7.webp',
  './art/tab-tix.webp',
  './art/tab-cost.webp',
  './art/tab-wish.webp',
  './art/tab-buy.webp',
  './art/tab-info.webp'
];
const CDN_WARM_ASSETS = [
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'
];
const MAX_IMG_ENTRIES = 80;
const MAX_TILE_ENTRIES = 240;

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
      // 預暖 21 張關西水彩底圖至獨立 ART_CACHE（已存在則跳過，未來升版免重抓）
      return caches.open(ART_CACHE).then(function (artCache) {
        var idx = 0;
        function worker() {
          if (idx >= ART_ASSETS.length) return Promise.resolve();
          var asset = ART_ASSETS[idx++];
          return artCache.match(asset).then(function (hit) {
            if (hit) return;
            return fetch(asset, { credentials: 'same-origin' }).then(function (res) {
              if (res && res.status === 200) return artCache.put(asset, res);
            });
          }).catch(function () {}).then(worker);
        }
        return Promise.all([worker(), worker(), worker(), worker()]);
      }).catch(function () {});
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
          .filter(function (k) { return /^osaka-2027-v\d+$/.test(k) && k !== CACHE_NAME; })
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

  // 即時 API（Apps Script、天氣、匯率、Nominatim）永遠直連網路，不快取
  if (
    url.hostname.indexOf('script.google.com') >= 0 ||
    url.hostname.indexOf('script.googleusercontent.com') >= 0 ||
    url.hostname.indexOf('open-meteo.com') >= 0 ||
    url.hostname.indexOf('www.jma.go.jp') >= 0 ||
    url.hostname.indexOf('open.er-api.com') >= 0 ||
    url.hostname.indexOf('nominatim.openstreetmap.org') >= 0
  ) {
    return;
  }

  // 地圖圖磚（Google Maps / OpenStreetMap）：限量離線快取（上限 240 張自動淘汰），進日本地鐵／山區訊號弱也能秒開不灰格
  if (
    url.hostname.indexOf('tile.openstreetmap.org') >= 0 ||
    /mt[0-3]\.google\.com/.test(url.hostname)
  ) {
    event.respondWith(
      caches.open(TILE_CACHE).then(function (cache) {
        return cache.match(req).then(function (cached) {
          if (cached) return cached;
          return fetch(req).then(function (res) {
            if (res && (res.status === 200 || res.type === 'opaque')) {
              const copy = res.clone();
              event.waitUntil(
                cache.put(req, copy).then(function () { return trimCache(cache, MAX_TILE_ENTRIES); }).catch(function () {})
              );
            }
            return res;
          }).catch(function () { return cached || Response.error(); });
        });
      })
    );
    return;
  }

  // 關西水彩底圖（./art/*.webp）：存於獨立 ART_CACHE（升版不清空），快取優先秒開
  if (url.origin === self.location.origin && /\/art\/[a-z0-9-]+\.webp$/i.test(url.pathname)) {
    event.respondWith(
      caches.open(ART_CACHE).then(function (cache) {
        return cache.match(req).then(function (cached) {
          if (cached) return cached;
          return fetch(req, { credentials: 'same-origin' }).then(function (res) {
            if (res && res.status === 200) {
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

  // 同源資源：快取優先秒開＋背景更新（SWR，嚴格限定目前 CACHE_NAME，日本地鐵／弱訊號體感秒開）
  if (url.origin === self.location.origin) {
    const isNav = req.mode === 'navigate';
    event.respondWith(
      caches.open(CACHE_NAME).then(function (cache) {
        const lookup = isNav
          ? cache.match('./index.html').then(function (h) { return h || cache.match('./'); })
          : cache.match(req);
        const netReqUrl = isNav ? './index.html' : req.url;
        return lookup.then(function (cached) {
          if (cached && !isNav && STATIC_ASSETS.some(asset => new URL(asset, self.location.href).href === req.url)) return cached;
          const revalidate = fetchWithTimeout(netReqUrl, { cache: 'no-cache', credentials: 'same-origin' }, 8000)
          .then(function (res) {
            if (!res || res.status !== 200) return res;
            if (isNav) {
              const c1 = res.clone();
              const c2 = res.clone();
              return Promise.all([cache.put('./', c1), cache.put('./index.html', c2)]).catch(function () {}).then(function () { return res; });
            }
            const c1 = res.clone();
            return cache.put(req, c1).catch(function () {}).then(function () { return res; });
          });
          if (cached) {
            event.waitUntil(revalidate.catch(function () {}));
            return cached;
          }
          return revalidate.then(function (res) {
            if (!res || res.status >= 500) throw new Error('Server error ' + (res && res.status));
            return res;
          }).catch(function () {
            if (isNav) {
              return cache.match('./index.html').then(function (h2) {
                return h2 || cache.match('./').then(function (h3) { return h3 || Response.error(); });
              });
            }
            return Response.error();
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
