const key='kansai-camera-01';
self.addEventListener('install',e=>e.waitUntil(caches.open(key).then(c=>c.add('./'))));
self.addEventListener('fetch',e=>{
 if(e.request.mode==='navigate'&&new URL(e.request.url).pathname===new URL(self.registration.scope).pathname)
 e.respondWith(fetch(e.request).catch(()=>caches.open(key).then(c=>c.match('./'))));
});
