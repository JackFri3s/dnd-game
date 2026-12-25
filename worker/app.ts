// /sw.js, the installed app's helper in the background (client/app/sw.js), comes past the server
// so it can be switched off without a new version: set the secret APP_OFFLINE to "off" on
// Cloudflare. Every device that visits then gets the script below instead, which clears what the
// app kept and removes itself; the app goes on as a normal page. Remove the secret to switch it on.

const SWITCHED_OFF = `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  for (const name of await caches.keys()) await caches.delete(name);
  await self.registration.unregister();
})()));
`;

export async function appHelper(request: Request, env: Env): Promise<Response> {
  // (never from a cache: this file is how a device learns of a new version)
  const headers = { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' };
  if ((env as Env & { APP_OFFLINE?: string }).APP_OFFLINE === 'off') return new Response(SWITCHED_OFF, { headers });
  const file = await env.ASSETS.fetch(new URL('/sw.js', request.url));
  // (a build without it: the main page comes instead, which must not pass for a script)
  if (!file.ok || !(file.headers.get('content-type') ?? '').includes('javascript')) return new Response('Not found.', { status: 404 });
  return new Response(file.body, { headers });
}
