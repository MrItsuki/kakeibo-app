'use strict';
// 画面のファイルだけを端末に置き、圏外でも開けるようにする。家計データと鍵は扱わない。
// 画面を直したら VERSION を変える。
const VERSION = 't5-1';
const FILES = ['./', 'index.html', 'style.css', 'core.js', 'motion.js', 'app.js', 'money.js', 'history.js', 'icon-180.png'];

self.addEventListener('install', e => e.waitUntil(
  caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));

self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())));

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
});
