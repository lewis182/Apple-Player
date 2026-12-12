'use strict';
const base=self.registration.scope;
const prefix='my-music-shell:'+base+'|';
const version=prefix+'3';
const urls=['index.html','app.js','style.css','manifest.webmanifest','icon-192.png','icon-512.png'].map(file=>new URL(file,base).href);
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(version);
  await cache.addAll(urls.map(url=>new Request(url,{cache:'reload'})));
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const key of await caches.keys()) if(key.startsWith(prefix) && key!==version) await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(event.request.method!=='GET') return;
  const home=new URL(base);
  const isHome=event.request.mode==='navigate' && [home.pathname,new URL(urls[0]).pathname].includes(url.pathname) && url.origin===home.origin;
  const key=isHome?urls[0]:url.href;
  if(urls.includes(key)) event.respondWith((async()=> (await (await caches.open(version)).match(key)) || fetch(event.request))());
});
self.addEventListener('message',event=>{
  if(event.data==='check-shell') event.waitUntil((async()=>{
    const cache=await caches.open(version);
    event.ports[0].postMessage((await Promise.all(urls.map(url=>cache.match(url)))).every(Boolean));
  })());
});
