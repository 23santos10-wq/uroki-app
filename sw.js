/* Офлайн-кэш: приложение работает без сети после первого открытия. */
const CACHE = 'uroki-v7';
const OCR_CACHE = 'uroki-v4-ocr';
const FILES = ['./', './index.html', './style.css', './app.js', './ocr.js', './manifest.json', './icon.svg'];

self.addEventListener('install', (e) => {
  const requests = FILES.map((file) => new Request(file, { cache: 'reload' }));
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(requests)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== OCR_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* Распознаватель (Tesseract.js) и словарь русского языка грузятся с CDN.
   Первый раз нужна сеть — дальше они берутся из кэша. */
const OCR_HOSTS = ['cdn.jsdelivr.net', 'tessdata.projectnaptha.com', 'unpkg.com'];

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  const isOcr = OCR_HOSTS.includes(url.host);

  if (isOcr) {
    // cache-first для распознавателя: скачали раз — дальше офлайн
    e.respondWith(
      caches.open(OCR_CACHE).then((c) =>
        c.match(e.request).then((hit) =>
          hit || fetch(e.request).then((res) => { c.put(e.request, res.clone()); return res; })
        )
      )
    );
    return;
  }

  e.respondWith(
    caches.match(e.request).then((hit) =>
      hit || fetch(e.request).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      }).catch(() => caches.match('./index.html'))
    )
  );
});
