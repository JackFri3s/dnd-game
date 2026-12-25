import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { forgetKept, keep, keepNow, readKept, whatToKeep } from '../../client/src/kept.ts';
import type { RoomState } from '../../shared/protocol.ts';
import { emptyCharacter } from '../../shared/rules.ts';

// ---- what a player's device keeps (client/src/kept.ts) ----

const saved = new Map<string, string>();
let full = false;
(globalThis as unknown as { localStorage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> }).localStorage = {
  getItem: (k) => saved.get(k) ?? null,
  setItem: (k, v) => {
    if (full) throw new Error('QuotaExceededError');
    saved.set(k, v);
  },
  removeItem: (k) => void saved.delete(k),
};
beforeEach(() => {
  full = false;
  forgetKept();
  saved.clear();
});

const character = (id: string, ownerId: string, name: string) => ({ ...emptyCharacter(), id, ownerId, name });
const game = (patch: object = {}) =>
  ({
    code: 'ABCD',
    campaign: { name: 'Redby' },
    members: [{ id: 'dm-device', role: 'dm', name: 'Noor' }, { id: 'me', role: 'player', name: 'Ana' }, { id: 'other-device', role: 'player', name: 'Bo' }],
    characters: [character('c1', 'me', 'Mira'), character('c2', 'other-device', 'Tork')],
    homebrew: { species: [], classes: [], spells: [], items: [{ id: 'i', name: 'Odd lamp', by: 'Bo', byId: 'other-device' }] },
    settings: { house: { encumbrance: 'capacity' } },
    party: { gold: 12, items: [] },
    quests: [{ id: 'q', title: 'The goat', giver: 'Old Pim', giverId: 'npc-9', text: 'Find it', reward: '5 gp', gold: 5, status: 'active', steps: [], createdAt: 1 }],
    handouts: [{ id: 'h', title: 'A letter', text: 'Come at once', given: { c1: 5 }, createdAt: 1 }],
    messages: [{ id: 'm', characterId: 'c1', text: 'psst' }],
    tokens: [{ id: 't', name: 'Goblin' }],
    ...patch,
  }) as unknown as RoomState;

test('only your own things are kept: no other players, their devices, the map or messages', () => {
  const kept = whatToKeep(game(), 'me')!;
  assert.equal(kept.character.name, 'Mira');
  assert.equal(kept.campaign, 'Redby');
  assert.equal(kept.encumbrance, 'capacity');
  assert.equal(kept.homebrew!.items[0].name, 'Odd lamp');
  const text = JSON.stringify(kept);
  for (const secret of ['Tork', 'other-device', 'dm-device', 'Goblin', 'psst', 'npc-9']) assert.ok(!text.includes(secret), `${secret} should not be kept`);
});

test('without a character nothing is kept, and what was there goes', () => {
  keep(game(), 'me');
  keepNow();
  assert.equal(readKept()?.kept.character.name, 'Mira');
  keep(game({ characters: [] }), 'me');
  keepNow();
  assert.equal(readKept(), null);
  assert.equal(saved.size, 0);
});

test('the time goes on when nothing changed; a change is written', () => {
  const first = game();
  keep(first, 'me');
  keepNow();
  saved.set('dnd.kept.at', '1000');
  keep({ ...first, tokens: [] }, 'me');
  keepNow();
  assert.ok(readKept()!.at > 1000);
  keep({ ...first, party: { gold: 99, items: [] } }, 'me');
  keepNow();
  assert.equal(readKept()!.kept.party.gold, 99);
});

test('forgetting clears it, also what was still waiting to be written', () => {
  keep(game(), 'me');
  keepNow();
  keep(game({ party: { gold: 1, items: [] } }), 'me');
  forgetKept();
  keepNow();
  assert.equal(saved.size, 0);
});

test('a full or broken store gives nothing rather than something old', () => {
  keep(game(), 'me');
  keepNow();
  full = true;
  keep(game({ party: { gold: 1, items: [] } }), 'me');
  keepNow();
  assert.equal(readKept(), null);
  saved.set('dnd.kept', '{half');
  saved.set('dnd.kept.at', '5');
  assert.equal(readKept(), null);
});

test('custom content that is too big is left out, the character stays', () => {
  keep(game({ homebrew: { species: [], classes: [], spells: [], items: [{ id: 'i', name: 'x'.repeat(2_100_000) }] } }), 'me');
  keepNow();
  assert.equal(readKept()?.kept.character.name, 'Mira');
  assert.equal(readKept()?.kept.homebrew, undefined);
});

// ---- the app's helper in the background (client/app/sw.js) ----

type Reply = { status?: number; type?: string; body?: string; redirected?: boolean } | 'down' | 'silent';

/** The helper in a make-believe browser: `server` answers by path. */
function helper(server: (path: string) => Reply) {
  const listeners: Record<string, (e: unknown) => void> = {};
  const stores = new Map<string, Map<string, Response>>();
  const asked: string[] = [];
  let tookOver = 0;
  const path = (u: string) => new URL(u, 'https://game.test').pathname;
  const fetch = async (u: string | { url: string }, init?: { signal?: AbortSignal }) => {
    const p = path(typeof u === 'string' ? u : u.url);
    asked.push(p);
    const r = server(p);
    if (r === 'down') throw new TypeError('Failed to fetch');
    if (r === 'silent') return new Promise<Response>((_, no) => init?.signal?.addEventListener('abort', () => no(new Error('aborted'))));
    const res = new Response(r.body ?? 'x', { status: r.status ?? 200, headers: { 'content-type': r.type ?? 'text/javascript' } });
    return r.redirected ? Object.defineProperty(res, 'redirected', { value: true }) : res;
  };
  const source = readFileSync(new URL('../../client/app/sw.js', import.meta.url), 'utf8')
    .replace("'__VERSION__'", '"v2"')
    .replace("['__FILES__']", '["/", "/assets/main-2.js"]')
    .replace("'__ENTRY__'", '"assets/main-2.js"');
  runInNewContext(source, {
    self: { location: { origin: 'https://game.test' }, addEventListener: (k: string, fn: (e: unknown) => void) => (listeners[k] = fn), skipWaiting: async () => void tookOver++ },
    caches: {
      open: async (n: string) => {
        if (!stores.has(n)) stores.set(n, new Map());
        const s = stores.get(n)!;
        return { put: async (k: string, r: Response) => void s.set(k, r), match: async (k: string) => s.get(k)?.clone() };
      },
      keys: async () => [...stores.keys()],
      delete: async (n: string) => stores.delete(n),
    },
    fetch, URL, Response, AbortController, clearTimeout, setTimeout: (fn: () => void) => setTimeout(fn, 5),
  });
  const run = async (kind: string, extra: object = {}) => {
    let done: Promise<unknown> | undefined;
    listeners[kind]({ waitUntil: (p: Promise<unknown>) => (done = p), respondWith: (p: Promise<unknown>) => (done = p), ...extra });
    return done;
  };
  const get = (url: string, mode = 'cors', method = 'GET') => run('fetch', { request: { url: new URL(url, 'https://game.test').href, mode, method } }) as Promise<Response | undefined>;
  return { run, get, stores, asked, tookOver: () => tookOver };
}

const page = { type: 'text/html', body: '<script src="/assets/main-2.js">' };
const good = (p: string): Reply => (p === '/' ? page : p === '/join' ? { ...page, body: 'fresh page' } : {});

test('the helper never touches the server\'s requests', async () => {
  const h = helper(good);
  await h.run('install');
  for (const url of ['/api/rooms/ABCD', '/api/auth/me', '/api/art/x.webp', '/ws/ABCD', 'https://elsewhere.test/x']) assert.equal(await h.get(url), undefined, url);
  assert.equal(await h.get('/join', 'navigate', 'POST'), undefined);
});

test('a page comes from the server when there is one, else the kept one', async () => {
  let answer: Reply = { ...page, body: 'fresh page' };
  const h = helper((p) => (p === '/join' ? answer : good(p)));
  await h.run('install');
  assert.equal(await (await h.get('/join', 'navigate'))!.text(), 'fresh page');
  for (answer of ['down', 'silent', { status: 503 }] as Reply[]) assert.equal(await (await h.get('/join', 'navigate'))!.text(), page.body);
});

test('files of this version come from the device, others from the server', async () => {
  const h = helper(good);
  await h.run('install');
  h.asked.length = 0;
  await h.get('/assets/main-2.js');
  assert.deepEqual(h.asked, []);
  assert.equal(await h.get('/assets/dm-9.js'), undefined);
});

test('in the middle of a deploy nothing half is kept', async () => {
  const wrongPage = helper((p) => (p === '/' ? { ...page, body: '<script src="/assets/main-1.js">' } : {}));
  await assert.rejects(wrongPage.run('install') as Promise<unknown>);
  const missing = helper((p) => (p === '/' ? page : page));
  await assert.rejects(missing.run('install') as Promise<unknown>);
  assert.equal(wrongPage.stores.size + missing.stores.size, 0);
});

test('it waits until it is told to take over, then clears the older version', async () => {
  const h = helper(good);
  h.stores.set('dnd-app-v1', new Map());
  h.stores.set('something-else', new Map());
  await h.run('install');
  assert.equal(h.tookOver(), 0);
  let said = '';
  await h.run('message', { data: 'version', ports: [{ postMessage: (v: string) => (said = v) }] });
  assert.equal(said, 'v2');
  await h.run('message', { data: 'take-over', ports: [] });
  assert.equal(h.tookOver(), 1);
  await h.run('activate');
  assert.deepEqual([...h.stores.keys()], ['something-else', 'dnd-app-v2']);
});
