// Device ids stay private: who the server says a device is, older games and saves brought up to
// date, and what someone with only the game code gets to see.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { idOfKey, idOfOld, isPublicId, shownIn, whoIs } from '../../worker/devices.ts';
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

const index = (env: Env, id: string) => env.DM_INDEX.get(`device:${id}` as never);
const who = async (env: Env, sent: Record<string, unknown> | null) => (await whoIs(env, sent))?.memberId;

test('a device is known by an id made from its key, and what others see of it opens nothing', async () => {
  const { env } = server();
  const ana = (await who(env, { key: KEY }))!;
  assert.ok(isPublicId(ana));
  for (const sent of [{ key: OTHER, id: ana }, { key: ana }, { key: OTHER, old: ana }, { clientId: ana }]) assert.notEqual(await who(env, sent), ana, JSON.stringify(sent));
  assert.equal(await whoIs(env, { id: ana }), null);
  assert.equal(await whoIs(env, null), null);
});

test('a device from before keys stays the same person, with its campaigns, once', async () => {
  const { env, data } = server();
  data(`dm:${OLD}`).set('keys', ['CAMPAIGN01']);
  const page = await whoIs(env, { clientId: OLD }); // (a page that was still open)
  const id = await idOfOld(OLD);
  assert.deepEqual(page, { memberId: id, deviceId: id, oldId: OLD });
  const now = await whoIs(env, { key: KEY, old: OLD });
  assert.deepEqual(now, { memberId: id, deviceId: await idOfKey(KEY) });
  assert.deepEqual(await index(env, now!.deviceId).list(), ['CAMPAIGN01']);
  // The answer got lost, or another tab comes with only the key: the same person.
  assert.deepEqual(await whoIs(env, { key: KEY, old: OLD }), now);
  assert.deepEqual(await whoIs(env, { key: KEY }), now);
  assert.equal(await whoIs(env, { clientId: OLD }), null);
  assert.equal(await who(env, { key: OTHER, old: OLD }), await idOfKey(OTHER));
});

test('an update that is only half there loses nothing: the device asks again', async () => {
  const { env, data } = server();
  data(`dm:${OLD}`).set('keys', ['CAMPAIGN01']);
  const real = index(env, (await idOfKey(KEY))!);
  const become = real.become;
  real.become = () => Promise.reject(new Error('not there yet'));
  await assert.rejects(whoIs(env, { key: KEY, old: OLD }));
  real.become = become;
  assert.equal(await who(env, { key: KEY, old: OLD }), await idOfOld(OLD));
  assert.deepEqual(await real.list(), ['CAMPAIGN01']);
});

test('a device someone carried over to is them as a player, without their campaigns; the one before it is dropped', async () => {
  const { env } = server();
  const [a, b, c] = await Promise.all([KEY, OTHER, 'c'.repeat(48)].map(async (k) => (await idOfKey(k))!));
  const carry = async (from: string, to: string) => (await index(env, a).share(from, to), await index(env, to).become(a));
  await index(env, a).add('CAMPAIGN01');
  await carry(a, b);
  assert.deepEqual(await whoIs(env, { key: OTHER }), { memberId: a, deviceId: b, carried: true });
  assert.deepEqual(await index(env, b).list(), []);
  // From the first phone to a third: the second is someone of its own again.
  await carry(a, c);
  assert.equal(await who(env, { key: OTHER }), b);
  assert.equal(await who(env, { key: 'c'.repeat(48) }), a);
  assert.equal(await who(env, { key: KEY }), a);
  // From the third on to the second: the third asked, so it stays.
  await carry(c, b);
  assert.deepEqual([await who(env, { key: OTHER }), await who(env, { key: 'c'.repeat(48) })], [a, a]);
});

test('the credentials come beside the address, except from an older page', () => {
  const ask = (path: string, offered?: string) => new Request(`https://x.test${path}`, { headers: offered ? { 'sec-websocket-protocol': offered } : {} });
  assert.deepEqual(shownIn(ask('/ws/ABCD', `dnd, key.${KEY}, old.${OLD}`)), { key: KEY, old: OLD });
  assert.deepEqual(shownIn(ask(`/ws/ABCD?key=${KEY}`)), {});
  assert.deepEqual(shownIn(ask(`/ws/ABCD?clientId=${OLD}`)), { clientId: OLD });
});

const member = (id: string, role: string, more = {}) => ({ id, role, name: `${id} name`, seat: null, color: '', ...more });
const table = (more = {}) =>
  withDefaults({
    ...emptyWorld(), code: 'ABCD', tableId: 'tv', createdAt: 0, phase: 'playing', members: { tv: member('tv', 'table'), 'dm-dev': member('dm-dev', 'dm'), ana: member('ana', 'player') },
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
  const dropped: string[] = [];
  const socket = { readyState: 0, send: (m: string) => void notices.push(m), deserializeAttachment: () => ({ memberId: 'dm-dev' }), serializeAttachment: () => {}, close: () => {} };
  const storage = { put: async () => {}, delete: async () => {}, setAlarm: async () => {}, list: async () => new Map(), get: async () => undefined };
  const env = { DM_INDEX: { idFromName: (n: string) => n, get: (n: string) => ({ list: async () => keys[n.slice(7)] ?? [], add: async () => {}, drop: async (k: string) => void dropped.push(`${n.slice(7)} ${k}`) }) }, CAMPAIGN: { idFromName: (n: string) => n, get: () => ({ saveWorld: async () => true }) } };
  const game = new Game({ getWebSockets: (id?: string) => (id && id !== 'dm-dev' ? [] : [socket]), storage } as never, env as never);
  game.room = room;
  return { notices, dropped, as: (who: string) => ({ game, room, me: room.members[who], memberId: who, deviceId: who, ws: socket }) as unknown as Ctx };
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

test('a DM whose place is taken gets it back with the campaign key, or the account, and removes the other device', async () => {
  for (const how of ['key', 'account']) {
    const room = table({ campaign: { key: 'CAMPAIGN01', name: 'Mines' } });
    room.members['dm-dev'].deviceId = 'other-device';
    const p = playing(room, how === 'account' ? { me: ['CAMPAIGN01'] } : {});
    await sessionRequests.join(p.as('me'), { role: 'dm', name: 'Noor', seat: null, ...(how === 'key' ? { coDmKey: 'CAMPAIGN01' } : {}) } as never);
    await assert.rejects(sessionRequests['dm:kick'](p.as('me'), { memberId: 'dm-dev', keepOut: true } as never));
    await assert.rejects(sessionRequests['dm:lead'](p.as('ana'), {} as never));
    await sessionRequests['dm:lead'](p.as('me'), {} as never);
    assert.ok(!room.members.me.coDm && room.members['dm-dev'].coDm);
    await sessionRequests['dm:kick'](p.as('me'), { memberId: 'dm-dev', keepOut: true } as never);
    // (what is on that device or its account stays theirs)
    assert.deepEqual(p.dropped, []);
    await assert.rejects(sessionRequests.join(p.as('dm-dev'), { role: 'dm', name: 'Eve', seat: null, coDmKey: 'CAMPAIGN01' } as never), /removed you/);
  }
});

test('which device a DM uses is told to nobody', () => {
  const room = table();
  room.members['dm-dev'].deviceId = 'their-device';
  const { as } = playing(room);
  assert.doesNotMatch(JSON.stringify(as('ana').game.state(room)), /their-device/);
});

test('however many ask for a sleeping game at once, they all get the very same one', async () => {
  const stored = table();
  const storage = { get: async () => structuredClone(stored), list: async () => new Map(), setAlarm: async () => {} };
  const game = new Game({ storage, getWebSockets: () => [] } as never, {} as never);
  const [a, b, c] = await Promise.all([game.load(), game.load(), game.load()]);
  assert.ok(a && a === b && b === c);
});
