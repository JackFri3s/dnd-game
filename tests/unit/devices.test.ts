// Device ids stay private: who the server says a device is, older games and saves brought up to
// date, and what someone with only the game code gets to see.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { idOfKey, idOfOld, isPublicId, whoIs } from '../../worker/devices.ts';
import { Game } from '../../worker/room/game.ts';
import { charactersRequests } from '../../worker/room/handlers/characters.ts';
import { sessionRequests } from '../../worker/room/handlers/session.ts';
import { updateIds, updateRoomIds } from '../../worker/room/ids.ts';
import { peekOf } from '../../worker/room/players.ts';
import type { Ctx, StoredRoom } from '../../worker/room/types.ts';
import { emptyWorld, withDefaults } from '../../worker/room/world.ts';

registerHooks({
  resolve: (what, ctx, next) =>
    what === 'cloudflare:workers' ? { url: 'data:text/javascript,export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }', shortCircuit: true } : next(what, ctx),
});
const { DmIndex } = await import('../../worker/campaign.ts');

/** The server's list of devices, with the storage in memory. */
function server() {
  const made = new Map<string, { data: Map<string, unknown>; at: InstanceType<typeof DmIndex> }>();
  const env = {
    DM_INDEX: {
      idFromName: (n: string) => n,
      get: (n: string) => {
        if (!made.has(n)) {
          const data = new Map<string, unknown>();
          const storage = {
            get: async (k: string | string[]) => (Array.isArray(k) ? new Map(k.filter((x) => data.has(x)).map((x) => [x, data.get(x)])) : data.get(k)),
            put: async (k: string | object, v: unknown) => void (typeof k === 'string' ? data.set(k, v) : Object.entries(k).forEach(([a, b]) => data.set(a, b))),
          };
          made.set(n, { data, at: new DmIndex({ storage } as never, env) });
        }
        return made.get(n)!.at;
      },
    },
  } as unknown as Env;
  return { env, data: (n: string) => (env.DM_INDEX.get(n as never), made.get(n)!.data) };
}
const KEY = 'a'.repeat(48);
const OTHER = 'b'.repeat(48);
const OLD = '6b1f7c1e-0000-4000-8000-000000000001';

test('a device is known by an id made from its key, and what others see of it opens nothing', async () => {
  const { env } = server();
  const ana = (await whoIs(env, { key: KEY }))!.id;
  assert.ok(isPublicId(ana));
  assert.equal((await whoIs(env, { key: KEY, id: ana }))!.id, ana);
  for (const sent of [{ key: OTHER, id: ana }, { key: ana }, { key: OTHER, old: ana }, { clientId: ana }]) assert.notEqual((await whoIs(env, sent))?.id, ana, JSON.stringify(sent));
  assert.equal(await whoIs(env, { id: ana }), null);
  assert.equal(await whoIs(env, null), null);
});

test('a device from before keys stays the same person, with its campaigns, once', async () => {
  const { env, data } = server();
  data(`dm:${OLD}`).set('keys', ['CAMPAIGN01']);
  const page = await whoIs(env, { clientId: OLD }); // (a page that was still open)
  assert.deepEqual(page, { id: await idOfOld(OLD), oldId: OLD });
  const now = await whoIs(env, { key: KEY, old: OLD });
  assert.equal(now!.id, page!.id);
  assert.deepEqual(data(`device:${now!.id}`).get('keys'), ['CAMPAIGN01']);
  // The answer got lost: asking again is no problem.
  assert.equal((await whoIs(env, { key: KEY, old: OLD }))!.id, now!.id);
  assert.equal((await whoIs(env, { key: KEY, id: now!.id }))!.id, now!.id);
  assert.equal(await whoIs(env, { clientId: OLD }), null);
  assert.equal((await whoIs(env, { key: OTHER, old: OLD }))!.id, await idOfKey(OTHER));
});

test('a device someone carried over to is them, with its own key', async () => {
  const { env } = server();
  const ana = (await whoIs(env, { key: KEY }))!.id;
  await env.DM_INDEX.get(`device:${ana}` as never).welcome((await idOfKey(OTHER))!);
  assert.equal((await whoIs(env, { key: OTHER, id: ana }))!.id, ana);
  assert.equal((await whoIs(env, { key: KEY, id: ana }))!.id, ana);
  assert.notEqual((await whoIs(env, { key: 'c'.repeat(48), id: ana }))!.id, ana);
});

const member = (id: string, role: string, more = {}) => ({ id, role, name: `${id} name`, seat: null, color: '', ...more });
const table = (more = {}) =>
  withDefaults({
    ...emptyWorld(), code: 'ABCD', tableId: 'tv', createdAt: 0, phase: 'playing', members: { tv: member('tv', 'table'), dm: member('dm-dev', 'dm'), ana: member('ana', 'player') },
    keptOut: [{ id: 'bad', name: 'Bad' }], playing: { by: 'tv', files: {} }, ...more,
  } as never) as StoredRoom;

test('an older game: people, what is theirs and who is kept out stay the same, once', async () => {
  const room = table();
  room.characters = { c: { id: 'c', name: 'Thorin', ownerId: 'ana' }, free: { id: 'free', ownerId: null } } as never;
  room.tokens = { t: { id: 't', ownerId: 'ana', characterId: 'c' } } as never;
  room.rolls = [{ id: 'r1', byId: 'ana' }, { id: 'r2', byId: 'dm' }, { id: 'r3', byId: 'trap' }] as never;
  room.homebrew = { spells: [{ index: 's', byId: 'dm-dev' }] } as never;
  const place = room.places[room.placeId];
  place.parked = { tokens: { p: { id: 'p', ownerId: 'ana' } }, areas: [{ id: 'a', placedBy: 'ana' }] } as never;
  assert.equal(await updateRoomIds(room), true);
  const ana = await idOfOld('ana');
  assert.equal(room.members[ana].name, 'ana name');
  assert.deepEqual([room.characters.c.ownerId, room.tokens.t.ownerId, room.rolls[0].byId, place.parked!.tokens.p.ownerId, place.parked!.areas[0].placedBy], Array(5).fill(ana));
  assert.deepEqual([room.characters.free.ownerId, room.rolls[1].byId, room.rolls[2].byId], [null, 'dm', 'trap']);
  assert.equal(room.keptOut![0].id, await idOfOld('bad'));
  assert.deepEqual([room.tableId, room.playing!.by], Array(2).fill(await idOfOld('tv')));
  assert.equal((room.homebrew as never as { spells: { byId: string }[] }).spells[0].byId, await idOfOld('dm-dev'));
  const once = JSON.stringify(room);
  assert.equal(await updateRoomIds(room), false);
  assert.equal(JSON.stringify(room), once);
  // A save point: the same ids come out, so a loaded campaign fits the people in the game.
  const save = [{ world: { characters: { c: { ownerId: 'ana' } } } }];
  await updateIds(save);
  assert.equal(save[0].world.characters.c.ownerId, ana);
});

/** The game with stand-ins for its devices; `keys`: the campaigns a device has. */
function playing(room: StoredRoom, keys: Record<string, string[]> = {}) {
  const notices: string[] = [];
  const socket = { readyState: 0, send: (m: string) => void notices.push(m), deserializeAttachment: () => ({ memberId: 'dm-dev' }), serializeAttachment: () => {} };
  const storage = { put: async () => {}, delete: async () => {}, setAlarm: async () => {}, list: async () => new Map(), get: async () => undefined };
  const env = { DM_INDEX: { idFromName: (n: string) => n, get: (n: string) => ({ list: async () => keys[n.slice(7)] ?? [], add: async () => {} }) }, CAMPAIGN: { idFromName: (n: string) => n, get: () => ({ saveWorld: async () => {} }) } };
  const game = new Game({ getWebSockets: (id?: string) => (id && id !== 'dm-dev' ? [] : [socket]), storage } as never, env as never);
  game.room = room;
  return { notices, as: (who: string) => ({ game, room, me: room.members[who], memberId: who, ws: socket }) as unknown as Ctx };
}

test('the code alone shows what joining needs, and nothing of the game', () => {
  const room = table({ campaign: { key: 'CAMPAIGN01', name: 'Mines' } });
  room.characters = { c: { id: 'c', name: 'Thorin', ownerId: 'ana' } } as never;
  const peek = peekOf(room);
  assert.deepEqual(Object.keys(peek).sort(), ['campaign', 'code', 'members', 'table']);
  assert.deepEqual(peek.members, [{ id: 'dm-dev', role: 'dm', name: 'dm-dev name' }, { id: 'ana', role: 'player', seat: null }]);
  assert.doesNotMatch(JSON.stringify(peek), /CAMPAIGN01|Thorin|ana name|keptOut/);
});

test('an open campaign without its DM takes the key, or having it on the device', async () => {
  const start = () => {
    const room = table({ campaign: { key: 'CAMPAIGN01', name: 'Mines' } });
    room.members = {};
    return room;
  };
  const join = (room: StoredRoom, coDmKey?: string, keys = {}) => sessionRequests.join(playing(room, keys).as('new'), { role: 'dm', name: 'Eve', seat: null, coDmKey } as never);
  await assert.rejects(join(start()), /needs its campaign key/);
  await assert.rejects(join(start(), 'WRONG'), /not the key/);
  let room = start();
  await join(room, 'campaign01');
  assert.equal(room.members.new.role, 'dm');
  room = start();
  await join(room, undefined, { new: ['CAMPAIGN01'] });
  assert.equal(room.members.new.role, 'dm');
});

test('a name does not hand over a character: the DM does, and what was theirs comes along', async () => {
  const room = table();
  room.members = { 'dm-dev': member('dm-dev', 'dm'), ana: member('ana', 'player', { name: 'Ana' }), new: member('new', 'player', { name: 'ana' }) } as never;
  room.characters = { c: { id: 'c', name: 'Thorin', ownerId: 'ana', summary: {}, hp: {} } } as never;
  room.tokens = { t: { id: 't', kind: 'player', characterId: 'c', ownerId: 'ana', x: 1, y: 1, conditions: [] }, owl: { id: 'owl', kind: 'npc', ownerId: 'ana', x: 2, y: 1, conditions: [] } } as never;
  const p = playing(room);
  await charactersRequests['character:claim'](p.as('new'), { characterId: 'c' } as never);
  assert.equal(room.characters.c.ownerId, 'ana');
  assert.match(p.notices.join(), /asks to play Thorin/);
  await charactersRequests['character:assign'](p.as('dm-dev'), { characterId: 'c', memberId: 'new' } as never);
  assert.deepEqual([room.characters.c.ownerId, room.tokens.t.ownerId, room.tokens.owl.ownerId, room.members.ana], ['new', 'new', 'new', undefined]);
});
