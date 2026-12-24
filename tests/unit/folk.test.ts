// Townsfolk brought to life: the DM taps someone standing about in a village, and they become
// a real person (a card and a token) with a job that fits where they stand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMMONER_STATS, folkAt, wakeFolk, withoutFigure } from '../../shared/folk.ts';
import { generatePlace } from '../../shared/generate.ts';
import { publicPlace } from '../../shared/places.ts';
import type { StoredPlace } from '../../shared/protocol.ts';
import { worldRequests } from '../../worker/room/handlers/world.ts';
import { restoreUndo, undoEntry, undoSnapshot } from '../../worker/room/undo.ts';
import type { Ctx, StoredMember, StoredRoom } from '../../worker/room/types.ts';

const context = { description: 'a market village', mood: 'busy', size: 'medium' as const, level: 1 };

function village(seed = 7): StoredPlace {
  return { ...generatePlace('village', seed, context, 'Oakvale'), id: 'p1', parentId: null, parentEntranceId: null };
}

function room(place = village()): StoredRoom {
  return {
    places: { [place.id]: place },
    placeId: place.id,
    board: place.size,
    tokens: {},
    characters: {},
    nextTokenId: 1,
    combat: null,
    areas: [],
    table: {},
    highlight: null,
  } as unknown as StoredRoom;
}

const dm = { id: 'd', role: 'dm' } as StoredMember;
const player = { id: 'p', role: 'player' } as StoredMember;
const folkOf = (p: StoredPlace) => p.features.filter((f) => f.t === 'furniture' && f.kind === 'townsfolk') as { x: number; y: number }[];

function wake(r: StoredRoom, me: StoredMember, at: { x: number; y: number }, placeId = r.placeId) {
  let touched = 0;
  const game = { commit: async () => null, touchWoken: () => touched++ };
  const ctx = { game, room: r, me } as unknown as Ctx;
  const handler = worldRequests['folk:wake']!;
  return handler(ctx, { type: 'folk:wake', id: 1, placeId, x: at.x, y: at.y } as never).then((res) => ({ res: res as { tokenId: string; npcId: string }, touched }));
}

test('the DM brings a townsperson to life: a card, a token where they stood, and the figure gone', async () => {
  const r = room();
  const place = r.places.p1;
  const folk = folkOf(place);
  assert.ok(folk.length >= 3, 'a village has people standing about');
  const [f] = folk;
  const before = place.npcs.length;
  const { res, touched } = await wake(r, dm, f);
  const npc = place.npcs.find((n) => n.id === res.npcId)!;
  assert.ok(npc && place.npcs.length === before + 1, 'a new card');
  assert.ok(npc.name && npc.role && npc.personality && npc.secret);
  const token = r.tokens[res.tokenId];
  assert.equal(token.kind, 'npc');
  assert.equal(token.npcId, npc.id);
  assert.equal(token.name, npc.name.split(' ')[0]);
  assert.ok(token.look, 'a look for their picture');
  assert.deepEqual(token.stats, COMMONER_STATS);
  assert.ok(Math.hypot(token.x - f.x, token.y - f.y) < 1.5, 'the token stands where the figure stood');
  assert.equal(folkAt(place.features, f), -1, 'the figure is gone (never both)');
  assert.equal(folkOf(place).length, folk.length - 1);
  assert.ok(touched > 0, 'the map is sent again');
  // Players never get the card (only the token, like any person on the map).
  assert.deepEqual(publicPlace(place).npcs, []);
});

test('a screen that makes the change itself has the same map as one that gets it whole', async () => {
  const r = room();
  const had = structuredClone(r.places.p1);
  const [f] = folkOf(had);
  const at = { x: f.x, y: f.y };
  const { res } = await wake(r, dm, f);
  const npc = r.places.p1.npcs.find((n) => n.id === res.npcId)!;
  assert.deepEqual(withoutFigure(had, { ...at, npc }), r.places.p1);
  const shown = publicPlace(had);
  assert.deepEqual(withoutFigure(shown, at), publicPlace(r.places.p1));
  // (everything else stays the very same object, so the map isn't drawn again)
  assert.equal(withoutFigure(shown, at).walls, shown.walls);
});

test('the same place and spot always give the same person', () => {
  const a = village(11);
  const b = village(11);
  const [fa] = a.features.filter((f) => f.t === 'furniture' && f.kind === 'townsfolk');
  const [fb] = b.features.filter((f) => f.t === 'furniture' && f.kind === 'townsfolk');
  if (fa.t !== 'furniture' || fb.t !== 'furniture') throw new Error('no townsfolk');
  assert.deepEqual(wakeFolk(a, fa), wakeFolk(b, fb));
  // (someone else is someone else)
  const other = a.features.filter((f) => f.t === 'furniture' && f.kind === 'townsfolk')[1];
  if (other?.t === 'furniture') assert.notDeepEqual(wakeFolk(a, other), wakeFolk(a, fa));
});

test('jobs fit the spot: at a stall a trader or a customer, by the well someone fetching water', () => {
  const jobs = new Map<string, Set<string>>();
  for (let seed = 1; seed <= 12; seed++) {
    const p = village(seed);
    for (const f of p.features) {
      if (f.t !== 'furniture' || f.kind !== 'townsfolk') continue;
      const why = (p.stands ?? []).find((s) => Math.hypot(s.x - f.x, s.y - f.y) < 0.2)?.why ?? 'none';
      const set = jobs.get(why) ?? new Set();
      set.add(wakeFolk(p, f).role);
      jobs.set(why, set);
    }
  }
  for (const role of jobs.get('stall') ?? []) assert.match(role, /trader|stallholder|peddler|customer/);
  for (const role of jobs.get('well') ?? []) assert.match(role, /water|well|washer/);
  assert.ok(jobs.size >= 3, `people stand for different reasons: ${[...jobs.keys()]}`);
});

test('only the DM, only townsfolk, only on the map the party is on', async () => {
  const r = room();
  const place = r.places.p1;
  const [f] = folkOf(place);
  await assert.rejects(wake(r, player, f), /Only the Dungeon Master/);
  // A well, a tree, an empty spot: nobody there.
  const well = place.features.find((x) => x.t === 'well') as { x: number; y: number } | undefined;
  if (well) await assert.rejects(wake(r, dm, well), /nobody standing there/);
  const thing = place.features.find((x) => x.t === 'furniture' && x.kind !== 'townsfolk') as { x: number; y: number };
  if (folkAt(place.features, thing) < 0) await assert.rejects(wake(r, dm, thing), /nobody standing there/);
  await assert.rejects(wake(r, dm, f, 'elsewhere'), /Place not found/);
  // Nobody can be brought to life twice.
  await wake(r, dm, f);
  await assert.rejects(wake(r, dm, f), /nobody standing there/);
  assert.equal(Object.keys(r.tokens).length, 1);
});

test('the DM can undo it: the figure is back, the card and token gone', async () => {
  const r = room();
  const place = r.places.p1;
  const [f] = folkOf(place);
  const features = JSON.stringify(place.features);
  const npcs = JSON.stringify(place.npcs);
  const msg = { type: 'folk:wake', id: 1, placeId: place.id, x: f.x, y: f.y } as never;
  const before = undoSnapshot(r, msg);
  await wake(r, dm, f);
  const entry = undoEntry(r, before)!;
  restoreUndo(r, entry);
  assert.equal(JSON.stringify(place.features), features);
  assert.equal(JSON.stringify(place.npcs), npcs);
  assert.deepEqual(r.tokens, {});
});
