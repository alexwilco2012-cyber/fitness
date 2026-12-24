// Opens the app from the saved set of files at once, whatever the signal. A change to this file makes the
// browser fetch the new version as a complete set, kept apart from the old one until the page switches to
// it, so old and new files never mix. After changing any file in SHELL, raise the number in CACHE and set
// STAMP to what `node tools/test.mjs` asks for. Until then nobody gets the change.
const CACHE = 'fitness-v17';
const STAMP = 'd1a9896a67e2';
const SHELL = ['./', 'index.html', 'styles.css', 'js/app.js', 'js/sync.js', 'js/combine.js', 'js/store.js', 'js/life.js', 'js/programme.js', 'js/form.js', 'js/util.js', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-512.png'];

// All or nothing, and past every cache on the way: `reload` skips the browser's, the address the host's.
async function fill() {
  const files = await Promise.all(SHELL.map(async name => {
    const res = await fetch(`${name}?${CACHE}-${STAMP}`, { cache: 'reload' });
    if (!res.ok) throw new Error(`${name}: ${res.status}`);
    return new Response(await res.blob(), { headers: { 'Content-Type': res.headers.get('Content-Type') || '' } });
  }));
  const cache = await caches.open(CACHE);
  await Promise.all(files.map((res, i) => cache.put(SHELL[i], res)));
}
// Waits until every page using the old set has closed, or until the page says it is a quiet moment. Pages
// from v16 and before cannot say so: they have all their files by now, so the next opening gets this set.
self.addEventListener('install', e => e.waitUntil(fill().then(() => caches.keys()).then(keys => {
  if (!keys.some(k => k !== CACHE && k.startsWith('fitness-v') && +k.slice(9) > 16)) self.skipWaiting();
})));
self.addEventListener('message', e => { if (e.data === 'switch') self.skipWaiting(); });
// Other apps on the same address keep their own caches.
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('fitness-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
const saved = req => caches.open(CACHE).then(c => c.match(req, { ignoreSearch: true, ignoreVary: true }));
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(saved(req).then(hit => {
    if (hit) return hit;
    // Something has cleared the set. The page waits for a whole new one, or it could start on a mixture.
    if (req.mode === 'navigate') return fill().then(() => saved(req)).then(res => res || fetch(req), () => fetch(req));
    return fetch(req);
  }));
});
