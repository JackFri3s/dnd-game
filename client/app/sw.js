// The app's helper in the background (a service worker): it keeps the app's own files on the
// device, so the app opens without a connection. vite.config.ts fills in VERSION and FILES when it
// builds. It keeps nothing about the game: the character kept for reading offline is in
// client/src/kept.ts, and requests to the server (/api, /ws) never come past here.
//
// Never stuck on an old version: with a connection a page always comes from the server, this file
// is checked at every visit, and the server can switch it off (APP_OFFLINE, see worker/app.ts).

const VERSION = '__VERSION__';
/** The app's files with a hash in their name, its icons, and "/" (the page itself). */
const FILES = ['__FILES__'];
/** The script the page of this version starts with: how to tell it from another version's page. */
const ENTRY = '__ENTRY__';
const CACHE = `dnd-app-${VERSION}`;
/** Bad Wi-Fi: after this long without an answer, the page that is kept opens instead. */
const PATIENCE_MS = 4000;

/** Fetches one file to keep. In the middle of a deploy the server may answer with another version's page: better to fail (and try again later) than to keep that. */
async function fetchToKeep(path) {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok || res.redirected) throw new Error(`Not there: ${path}`);
  const page = (res.headers.get('content-type') ?? '').includes('text/html');
  if (page !== (path === '/')) throw new Error(`Not there (yet): ${path}`);
  if (page && !(await res.clone().text()).includes(ENTRY)) throw new Error('The page is of another version.');
  return res;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const got = await Promise.all(FILES.map(async (path) => [path, await fetchToKeep(path)]));
      const cache = await caches.open(CACHE);
      await Promise.all(got.map(([path, res]) => cache.put(path, res)));
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name.startsWith('dnd-app-') && name !== CACHE) await caches.delete(name);
    })(),
  );
});

// The page asks which version waits here, and says when it may take over (client/src/update.ts).
self.addEventListener('message', (event) => {
  if (event.data === 'version') event.ports[0]?.postMessage(VERSION);
  if (event.data === 'take-over') event.waitUntil(self.skipWaiting());
});

const kept = async (path) => (await caches.open(CACHE)).match(path);

/** A page: from the server, or the one kept here when there is no (good) answer. */
async function page(request) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), PATIENCE_MS);
  try {
    const res = await fetch(request.url, { cache: 'no-cache', credentials: 'same-origin', signal: stop.signal });
    if (res.redirected) return Response.redirect(res.url);
    if (res.status < 500) return res;
    return (await kept('/')) ?? res;
  } catch (error) {
    const shell = await kept('/');
    if (shell) return shell;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || /^\/(api|ws)\//.test(url.pathname)) return;
  if (request.mode === 'navigate') event.respondWith(page(request));
  else if (FILES.includes(url.pathname)) event.respondWith(kept(url.pathname).then((res) => res ?? fetch(request)));
});
