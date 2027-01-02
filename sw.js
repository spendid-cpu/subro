// 앱 화면 파일만 저장해 두고, 시세(API)는 항상 네트워크에서 받음
const CACHE = 'subro-v106';
const SHELL = [
  './', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest',
  'vendor/lightweight-charts.standalone.production.js',
  'icons/neon-192.png', 'icons/neon-512.png', 'icons/neon-maskable-512.png', 'icons/neon-badge-96.png',
  'data/upbit-markets.json', 'data/unlocks.json', 'download/', 'vendor/qrcode.js',
];
self.addEventListener('install', e => {
  // 브라우저 캐시를 거치지 않고 새로 받아 저장
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // 네트워크 우선, 실패하면 저장본
  e.respondWith(
    // 깃허브 페이지는 파일을 10분 동안 캐시하라고 하므로, 매번 서버에 새 버전이 있는지 확인
    fetch(e.request.mode === 'navigate' ? e.request.url : e.request, { cache: 'no-cache' })
      .then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request).then(r => r || caches.match('index.html')))
  );
});

// 앱이 꺼져 있을 때 서버가 보낸 가격 알림
self.addEventListener('push', e => {
  let m = {};
  try { m = e.data.json(); } catch {}
  const jobs = [self.registration.showNotification(String(m.title || 'SUBRO 가격 알림'), { body: String(m.body || ''), tag: String(m.tag || 'subro'), icon: 'icons/neon-192.png', badge: 'icons/neon-badge-96.png', vibrate: [180, 80, 180], data: { code: m.code } })];
  if (m.code) jobs.push(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => cs.forEach(c => c.postMessage({ fired: { c: m.code, p: m.price } }))));
  e.waitUntil(Promise.all(jobs));
});

// 알림을 누르면 앱을 열고 그 종목 차트로
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const code = e.notification.data && e.notification.data.code;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    const c = cs[0];
    if (c) { if (code) c.postMessage({ open: code }); return c.focus(); }
    return self.clients.openWindow('./' + (code ? '?open=' + encodeURIComponent(code) + '#chart' : ''));
  }));
});
