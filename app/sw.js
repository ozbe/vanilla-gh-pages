// Keeps the page's own files, and Apple's CloudKit JS, so the page opens without a connection
// and shows the library kept in the browser (WEB_PLAN.md, step 7). The network comes first,
// so a new version is used as soon as it's there; the copy only when the network isn't. iCloud's
// data never passes through here: it's kept by the page itself, per Apple Account.

const CACHE = 'vanilla-page-9315bf58c7ef';
const CLOUDKIT_JS = 'https://cdn.apple-cloudkit.com/ck/2/cloudkit.js';

/// The page's files, relative to where it's served from (`/app/` on the site).
const FILES = [
    './', 'app.css', 'config.js',
    'shared/Marked.js', 'shared/Reader.js',
    'src/app.js', 'src/address.js', 'src/anchor.js', 'src/cloud.js', 'src/demo.js', 'src/filters.js',
    'src/kept.js', 'src/library.js', 'src/reader.js', 'src/readerStyle.js', 'src/records.js',
    'src/savedFilters.js', 'src/started.js', 'src/sync.js',
];

self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE);
        // One file missing (a version being deployed) doesn't stop the rest being kept.
        await Promise.all(FILES.map((file) => cache.add(new Request(file, { cache: 'reload' })).catch(() => {})));
        await cache.add(new Request(CLOUDKIT_JS, { mode: 'no-cors' })).catch(() => {});
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    const isPage = url.origin === self.location.origin && url.pathname.startsWith(new URL('./', self.registration.scope).pathname);
    if (!isPage && request.url !== CLOUDKIT_JS) return;
    event.respondWith(networkFirst(request, url));
});

async function networkFirst(request, url) {
    const cache = await caches.open(CACHE);
    // The page is one file whatever its address asks for (`?env=development`, `#demo`).
    const key = request.mode === 'navigate' ? new URL('./', self.registration.scope).href : request;
    try {
        const response = await fetch(request);
        if (response.ok || response.type === 'opaque') await cache.put(key, response.clone());
        return response;
    } catch (error) {
        const kept = await cache.match(key, { ignoreSearch: request.mode === 'navigate' || url.origin === self.location.origin });
        if (kept) return kept;
        throw error;
    }
}
