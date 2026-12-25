// In the middle of a deploy the Worker and the games can run on different versions for a moment:
// a device is told to try again, never that its game is gone.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

registerHooks({
  resolve: (what, ctx, next) =>
    what === 'cloudflare:workers' ? { url: 'data:text/javascript,export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }', shortCircuit: true } : next(what, ctx),
});
const { default: worker, GameRoom, DmIndex, Guard } = await import('../../worker/index.ts');
console.error = () => {};

const KEY = 'a'.repeat(48);
const device = { person: async () => null };
function site(game: object, index: object = device) {
  const guards = new Map<string, InstanceType<typeof Guard>>();
  const always = (stub: object) => ({ idFromName: (n: string) => n, get: () => stub });
  const env = {
    GAME_ROOM: always(game),
    DM_INDEX: always(index),
    GUARD: { idFromName: (n: string) => n, get: (ip: string) => guards.get(ip) ?? guards.set(ip, new Guard({} as never, {} as never)).get(ip) },
  } as unknown as Env;
  return (path: string, init: RequestInit = {}) => worker.fetch!(new Request(`https://x.test${path}`, init) as never, env, {} as never);
}
// (Request leaves out Upgrade in Node: it is put back for the Worker to see)
const connect = (ask: ReturnType<typeof site>) => {
  const get = Headers.prototype.get;
  Headers.prototype.get = function (n: string) {
    return n === 'Upgrade' ? 'websocket' : get.call(this, n);
  };
  return ask('/ws/ABCD', { headers: { 'sec-websocket-protocol': `dnd, key.${KEY}` } }).finally(() => (Headers.prototype.get = get));
};
const post = (body: object, ip = '1.1.1.1') => ({ method: 'POST', body: JSON.stringify(body), headers: { 'cf-connecting-ip': ip } });

test('a new Worker does not send devices into a game on the version before', async () => {
  let entered = 0;
  const before = { exists: async () => true, getState: async () => ({}), fetch: async () => (entered++, new Response()) };
  const ask = site(before);
  assert.equal((await connect(ask)).status, 503);
  assert.equal(entered, 0);
  assert.equal((await ask('/api/rooms/ABCD')).status, 503);
  assert.equal((await ask('/api/rooms/ABCD/carry', post({ code: 'ABCDEF', key: KEY }))).status, 503);
  // ...nor makes a game for a device it can't know yet.
  assert.equal((await site({ start: async () => true }, {})('/api/rooms', post({ key: KEY }))).status, 503);
  assert.equal((await site({ init: async () => true })('/api/rooms', post({ key: KEY }))).status, 503);
  assert.equal((await site({ start: async () => true })('/api/rooms', post({ key: KEY }))).status, 200);
  // The very same way in works once the game is up to date.
  assert.equal((await connect(site({ ...before, ready: async () => true }))).status, 200);
  assert.equal(entered, 1);
});

test('a game on this version turns away what an older Worker sends on', async () => {
  const room = new GameRoom({ storage: {} } as never, {} as never);
  assert.equal((await room.fetch(new Request('https://x.test/ws/ABCD?clientId=someone', { headers: { 'x-device': '{}' } }) as never)).status, 503);
});

test('wrong codes for carrying over stop that visitor only', async () => {
  const game = { carry: async (code: string) => (code === 'ABCDEF' ? { id: 'm-1', name: 'Ana' } : null) };
  const ask = site(game);
  const type = (code: string, ip: string) => ask('/api/rooms/ABCD/carry', post({ code, key: KEY }, ip));
  for (let i = 0; i < 10; i++) assert.equal((await type('QQQQQQ', '6.6.6.6')).status, 404);
  assert.equal((await type('ABCDEF', '6.6.6.6')).status, 429);
  assert.equal((await type('ABCDEF', '1.1.1.1')).status, 200);
});

test('signing in brings the campaigns back on a device that is someone new', async () => {
  const data = new Map<string, unknown>([['keys', []]]);
  const storage = { get: async (k: string) => data.get(k), put: async (k: string, v: unknown) => void data.set(k, v) };
  const account = { campaigns: async () => ['CAMPAIGN01'], addCampaigns: async () => {} };
  const laptop = new DmIndex({ storage } as never, { ACCOUNT: { idFromName: (n: string) => n, get: () => account } } as never);
  assert.deepEqual(await laptop.list(), []);
  await laptop.link('the-account');
  assert.deepEqual(await laptop.list(), ['CAMPAIGN01']);
});
