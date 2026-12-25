// The server's switch for the app's helper (worker/app.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appHelper } from '../../worker/app.ts';

const ask = (type: string, more: object = {}) =>
  appHelper(new Request('https://game.test/sw.js'), { ASSETS: { fetch: async () => new Response('the helper', { headers: { 'content-type': type, 'cache-control': 'public, max-age=600' } }) }, ...more } as unknown as Env);

test('the helper is sent as it is, and never from a cache', async () => {
  const res = await ask('text/javascript');
  assert.equal(await res.text(), 'the helper');
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('switched off, devices get a script that clears and removes the helper', async () => {
  const text = await (await ask('text/javascript', { APP_OFFLINE: 'off' })).text();
  assert.match(text, /skipWaiting/);
  assert.match(text, /caches\.delete/);
  assert.match(text, /unregister/);
});

test('the main page never passes for the helper', async () => {
  assert.equal((await ask('text/html')).status, 404);
});
