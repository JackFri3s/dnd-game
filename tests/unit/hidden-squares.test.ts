import assert from 'node:assert/strict';
import { test } from 'node:test';
import { areaSquares, dist, inRange } from '../../shared/geometry.ts';
import { setDown } from '../../shared/arrive.ts';
import { onSquares, putAt, tapped, tooClose } from '../../shared/grid.ts';
import { foeBeside, type MoveWorld } from '../../shared/movement.ts';
import type { Token } from '../../shared/protocol.ts';
import { stances } from '../../shared/stand.ts';
import { wayTo } from '../../shared/walk.ts';
import { forPlayers, fullState } from '../../worker/room/players.ts';
import { Game } from '../../worker/room/game.ts';
import { attacksRequests } from '../../worker/room/handlers/attacks.ts';
import { combatRequests } from '../../worker/room/handlers/combat.ts';
import { mapRequests } from '../../worker/room/handlers/map.ts';
import type { Ctx, StoredRoom } from '../../worker/room/types.ts';
import { settleOnSquares } from '../../worker/room/tokens.ts';
import { emptyWorld, withDefaults } from '../../worker/room/world.ts';

// Nobody sees the squares: creatures walk and stand freely outside a fight, get squares when one
// begins without being seen to jump, and never give away someone hidden by how they stand or look.

(globalThis as { WebSocket?: unknown }).WebSocket ??= { OPEN: 1 };
const tok = (id: string, x: number, y: number, o: Partial<Token> = {}): Token => ({ id, name: id, label: id, x, y, kind: 'player', color: '#555', ownerId: null, speedFt: 30, conditions: [], ...o }) as Token;
const foe = (id: string, x: number, y: number, o: Partial<Token> = {}) => tok(id, x, y, { kind: 'monster', stats: { hp: { current: 7, max: 7, temp: 0 }, ac: 12, monster: 'goblin-warrior' } as never, ...o });
const place = (walls: number[][] = [], features: unknown[] = []) => ({ walls, features, doors: {} }) as unknown as NonNullable<MoveWorld['place']>;
const world = (tokens: Token[], p = place()): MoveWorld => ({ board: { w: 30, h: 30 }, areas: [], tokens, place: p });
const walk = (w: MoveWorld, id: string, x: number, y: number, dm = false) => {
  const r = wayTo(w, w.tokens.find((t) => t.id === id)!, { x, y }, { fight: false, dm });
  assert.ok('route' in r, 'error' in r ? r.error : '');
  return r;
};

test('outside a fight one walks straight there and stands exactly where one was put', () => {
  const r = walk(world([tok('a', 3.21, 4.4)]), 'a', 9.13, 6.77);
  assert.deepEqual(r.to, { x: 9.13, y: 6.77 });
  assert.equal(r.route.steps.length, 2);
});

test('round a corner the way is a few straight stretches, clear of the wall', () => {
  const p = place([[10, 0, 10, 12]]);
  const { route } = walk(world([tok('a', 5.3, 5.2)], p), 'a', 15.1, 5.7);
  assert.ok(route.steps.length >= 3 && route.steps.length <= 6, JSON.stringify(route.steps));
  for (let i = 1; i < route.steps.length; i++) assert.ok(!tooClose(p, route.steps[i - 1], route.steps[i], 0.3));
});

test('a body stands beside a wall, a table or someone, never in them; deep water is nobody’s place', () => {
  const p = place([[10, 0, 10, 30]], [{ t: 'furniture', kind: 'table', x: 5, y: 20, w: 2, h: 1, a: 0 }, { t: 'puddle', kind: 'deep', poly: [{ x: 2, y: 2 }, { x: 8, y: 2 }, { x: 8, y: 8 }, { x: 2, y: 8 }] }]);
  const w = world([tok('a', 3, 12), tok('b', 6, 12)], p);
  assert.ok(Math.abs(walk(w, 'a', 9.95, 14).to.x - 10) >= 0.35);
  assert.ok(walk(w, 'a', 5, 20.4).to.y > 20.6);
  assert.ok(dist(walk(w, 'a', 6.1, 12.1).to, w.tokens[1]) > 0.7);
  const r = wayTo(w, w.tokens[0], { x: 5, y: 5 }, { fight: false });
  assert.ok('error' in r);
});

test('closed doors stop a walk, open ones let it through', () => {
  const p = place([[10, 0, 10, 9], [10, 10, 10, 30]], [{ t: 'door', id: 'd1', x: 10, y: 9.5, a: Math.PI / 2, w: 1 }]);
  const w = world([tok('a', 7.7, 9.2)], p);
  const r = wayTo(w, w.tokens[0], { x: 13, y: 9 }, { fight: false });
  assert.equal('error' in r && r.error, 'A closed door is in the way.');
  walk({ ...w, place: { ...p, doors: { d1: { open: true } } } }, 'a', 13, 9);
});

function game(tokens: Token[], walls: number[][] = []) {
  const member = (id: string, role: string) => ({ id, role, name: id, seat: null, color: '' });
  const room = withDefaults({ ...emptyWorld(), code: 'X', tableId: 'tv', createdAt: 0, phase: 'playing', members: { dm: member('dm', 'dm'), ana: member('ana', 'player') } } as never) as StoredRoom;
  room.settings.fog = false;
  Object.assign(room.places[room.placeId], { walls, features: [], traps: [], entrances: [], doors: {} });
  room.tokens = Object.fromEntries(tokens.map((t) => [t.id, t]));
  const g = new Game({ getWebSockets: () => [], storage: { put: async () => {}, delete: async () => {}, setAlarm: async () => {}, list: async () => new Map(), get: async () => undefined } } as never, {} as never);
  g.room = room;
  const as = (who: string) => ({ game: g, room, me: room.members[who], memberId: who }) as unknown as Ctx;
  const seen = () => forPlayers(fullState(room, []), room, null).tokens;
  return { room, as, seen, g };
}
const drawn = (t: Token) => ({ x: t.x + (t.off?.x ?? 0), y: t.y + (t.off?.y ?? 0) });

test('a fight gives everyone squares of their own, nobody is drawn elsewhere, and after it they stay there', async () => {
  const start = [tok('a', 5.31, 5.44), tok('b', 5.95, 5.8), foe('g', 7.02, 6.1), foe('ogre', 9.3, 9.4, { stats: { size: 'Large' } as never })];
  const was = start.map(drawn);
  const t = game(start);
  await combatRequests['combat:start'](t.as('dm'), { tokenIds: ['a', 'g'] } as never);
  const all = Object.values(t.room.tokens);
  for (const [i, x] of all.entries()) {
    assert.ok(onSquares(x, x.id === 'ogre' ? 2 : 1));
    assert.ok(dist(drawn(x), was[i]) < 0.002);
  }
  assert.equal(new Set(all.map((x) => `${x.x},${x.y}`)).size, 4);
  await combatRequests['combat:end'](t.as('dm'), {} as never);
  for (const [i, x] of all.entries()) assert.ok(!x.off && dist(x, was[i]) < 0.002);
});

test('two who stand side by side are within 5 ft of each other when the fight begins', () => {
  for (let i = 0; i < 40; i++) {
    const [x, y, a] = [5 + i / 40, 5 + ((i * 7) % 40) / 40, (i / 40) * Math.PI * 2];
    const t = game([tok('ana', x, y), foe('g', x + Math.cos(a) * 1.02, y + Math.sin(a) * 1.02)]);
    t.room.combat = { round: 0, turn: 0, order: [], moved: {}, used: {} };
    settleOnSquares(t.room);
    const { ana, g } = t.room.tokens;
    assert.ok(inRange(ana, g, 5) && dist(ana, g) > 0.9, `${JSON.stringify([x, y, a, ana.x, ana.y, g.x, g.y])}`);
    assert.ok(dist(drawn(g), { x: x + Math.cos(a) * 1.02, y: y + Math.sin(a) * 1.02 }) < 0.002);
  }
});

test('nobody the players see is moved aside for someone hidden when a fight begins', () => {
  const where = (hidden: Token[]) => {
    const t = game([...hidden, tok('a', 5.5, 5.5), foe('g', 7.4, 5.6)]);
    t.room.combat = { round: 0, turn: 0, order: [], moved: {}, used: {} };
    settleOnSquares(t.room);
    return t.seen();
  };
  assert.deepEqual(where([foe('h', 7.5, 5.5, { hidden: true }), foe('h2', 5.4, 5.6, { hidden: true })]), where([]));
});

test('a look at someone hidden reaches only the DM', async () => {
  const t = game([tok('a', 5.5, 5.5, { ownerId: 'ana', face: 90 }), foe('g', 9.5, 5.5, { hidden: true })]);
  const roll = { id: 'r', outcomes: [{ targetId: 'a', target: 'a', result: 'hit', damage: 1 }] } as never;
  t.g.struck(t.room, roll, t.room.tokens.g, { with: 'Bow', how: 'ranged' } as never);
  assert.equal(t.room.tokens.a.faceDm, 0);
  const [a] = t.seen();
  assert.deepEqual([a.face, a.faceDm], [90, undefined]);
  assert.ok(!JSON.stringify(t.seen()).includes('faceDm'));
  // Seen now: everyone may see them look at each other.
  t.room.tokens.g.hidden = undefined;
  t.g.struck(t.room, roll, t.room.tokens.g, { with: 'Bow', how: 'ranged' } as never);
  assert.deepEqual([t.room.tokens.a.face, t.room.tokens.a.faceDm, t.room.tokens.g.face], [0, undefined, 180]);
});

test('a player walking about neither bumps into nor walks round someone they can’t see', async () => {
  const go = async (more: Token[]) => {
    const t = game([tok('ana', 5.2, 5.5, { ownerId: 'ana' }), ...more]);
    await mapRequests['token:move'](t.as('ana'), { tokenId: 'ana', x: 10.3, y: 5.6 } as never);
    return t.seen();
  };
  assert.deepEqual(await go([foe('g', 10.3, 5.5, { hidden: true }), foe('g2', 8, 5.5, { hidden: true })]), await go([]));
});

test('a party that stops near each other turns to each other', async () => {
  const t = game([tok('ana', 5, 5, { ownerId: 'ana' }), tok('ben', 10, 5, { face: 0 })]);
  await mapRequests['token:move'](t.as('ana'), { tokenId: 'ana', x: 8.8, y: 5 } as never);
  assert.deepEqual([t.room.tokens.ana.face, t.room.tokens.ben.face], [0, 180]);
});

test('a guest put at a table looks at it', async () => {
  const t = game([{ ...tok('tom', 5, 5), kind: 'npc' }]);
  const here = t.room.places[t.room.placeId];
  here.features = [{ t: 'furniture', kind: 'table', x: 10, y: 7, w: 1, h: 1, a: 0 }] as never;
  await mapRequests['token:move'](t.as('dm'), { tokenId: 'tom', x: 10, y: 5.8 } as never);
  const s = stances(t.seen(), here as never, false).get('tom')!;
  assert.ok(Math.abs(s.a - 90) < 20, `looks ${s.a}`);
});

test('in the picture they stand loosely: the same on every screen, never in each other or a wall, never in a neat row', () => {
  const p = place([[10, 0, 10, 30]]);
  const gang = [foe('g1', 9.5, 5.5), foe('g2', 8.5, 5.5), foe('g3', 9.5, 6.5), foe('g4', 8.5, 6.5)];
  const s = stances(gang, p, true);
  assert.deepEqual([...s], [...stances(structuredClone(gang), p, true)]);
  const all = [...s.values()];
  assert.ok(all.some((x, i) => dist(x, gang[i]) > 0.03));
  for (const a of all) {
    assert.ok(a.x < 9.65);
    for (const b of all) assert.ok(a === b || dist(a, b) > 0.7);
  }
  // (a block of twelve: most are clearly off the middle, nobody leaves the square)
  const block = Array.from({ length: 12 }, (_, i) => foe(`b${i}`, 3.5 + (i % 4), 12.5 + Math.floor(i / 4)));
  const loose = stances(block, p, true);
  const off = block.map((b) => dist(loose.get(b.id)!, b));
  assert.ok(off.filter((d) => d > 0.15).length >= 7 && Math.max(...off) <= 0.341, off.map((d) => d.toFixed(2)).join());
  // (someone hidden beside them: those the players see stand as if nobody were there)
  const with1 = stances([...block, foe('a0', 7.5, 12.5, { hidden: true })], p, true);
  for (const [id, x] of stances(block, p, true)) assert.deepEqual(with1.get(id), x);
  // (walked there: exactly there)
  assert.deepEqual([stances([tok('a', 3.3, 4.7)], p, false).get('a')!.x], [3.3]);
});

test('an area goes to any point; a square is in it when at least half of it is', () => {
  const ball = { shape: 'sphere' as const, sizeFt: 10 };
  const [c, near] = [{ x: 1.5, y: 1.5 }, (x: number) => areaSquares(ball, { x: 1.5, y: 1.5 }, { x, y: 10.5 }, 150)];
  assert.ok(near(10.5).has('12,10') && near(10.5).has('8,10')); // (the outer squares are just half in)
  assert.ok(!near(10.3).has('12,10') && near(10.3).has('8,10'));
  const cube = areaSquares({ shape: 'cube', sizeFt: 10 }, c, { x: 10.3, y: 10.3 }, 60);
  assert.deepEqual([...cube].sort(), ['10,10', '10,9', '9,10', '9,9'].sort());
});

test('what someone is choosing reaches the DM and the Main Screen, never with someone hidden', () => {
  const t = game([tok('a', 5.5, 5.5, { ownerId: 'ana' }), foe('h', 9.5, 5.5, { hidden: true })]);
  t.room.members.tv = { ...t.room.members.dm, id: 'tv', role: 'table' };
  t.room.combat = { round: 1, turn: 0, order: [], moved: {}, used: {} };
  const got: Record<string, unknown[]> = { dm: [], tv: [], ana: [] };
  (t.g as unknown as { sendTo: unknown }).sendTo = (_: unknown, to: (m: { id: string; role: string }) => boolean, msg: { aim: unknown }) => {
    for (const id of Object.keys(got)) if (to(t.room.members[id])) got[id].push(msg.aim);
  };
  const show = (who: string, tokenId: string) => mapRequests['aim:show'](t.as(who), { aim: { kind: 'move', tokenId, to: { x: 7.5, y: 5.5 } } } as never);
  void show('ana', 'a');
  assert.deepEqual([got.dm.length, got.tv.length, got.ana.length, got.tv[0] !== null], [1, 1, 0, true]);
  void show('ana', 'h'); // (not hers: only "nothing any more")
  assert.deepEqual([got.dm[1], got.tv[1]], [null, null]);
  void show('dm', 'h');
  assert.ok(!JSON.stringify(got.tv).includes('"h"'));
  // A goblin in plain view, dragged by the DM to where the party can't see: not that spot either.
  (t.g as unknown as { partySight: unknown }).partySight = () => ({ sees: (p: { x: number }) => p.x < 12 });
  t.room.tokens.g = foe('g', 8.5, 5.5);
  const area = (x: number) => ({ kind: 'area', area: { tokenId: 'g', label: 'Fireball', shape: 'sphere', sizeFt: 20, rangeFt: 150, origin: { x: 8.5, y: 5.5 }, target: { x, y: 5.5 } } });
  for (const [aim, open] of [[{ kind: 'move', tokenId: 'g', to: { x: 9.5, y: 5.5 } }, true], [{ kind: 'move', tokenId: 'g', to: { x: 14.5, y: 5.5 } }, false], [area(10), true], [area(14), false]] as const) {
    void mapRequests['aim:show'](t.as('dm'), { aim } as never);
    assert.equal(got.tv.at(-1) !== null, open);
  }
});

test('someone unseen in the way isn’t named', async () => {
  const t = game([tok('ana', 5.5, 5.5, { ownerId: 'ana' }), foe('Assassin', 8.5, 5.5)]);
  t.room.combat = { round: 1, turn: 0, order: [{ tokenId: 'ana', init: 9 }], moved: {}, used: {} } as never;
  (t.g as unknown as { partySight: unknown }).partySight = () => ({ sees: () => false });
  const go = () => mapRequests['token:move'](t.as('ana'), { tokenId: 'ana', x: 8.5, y: 5.5 } as never);
  await assert.rejects(async () => go(), /^GameError: Someone is in the way|Someone is in the way/);
  await assert.rejects(async () => attacksRequests['combat:cast'](t.as('ana'), { tokenId: 'ana', cast: { spell: 'misty-step', slotLevel: 2 }, to: { x: 8.5, y: 5.5 } } as never), /Someone is there/);
});

test('whoever is put somewhere stands there, not where it stood before the fight', async () => {
  const start = () => game([tok('ana', 5.05, 5.05, { ownerId: 'ana' }), foe('g', 6.5, 5.5)]);
  const fight = async (t: ReturnType<typeof start>) => {
    await combatRequests['combat:start'](t.as('dm'), { tokenIds: ['ana', 'g'] } as never);
    assert.ok(t.room.tokens.ana.off);
    t.room.combat!.round = 1;
    t.room.combat!.turn = t.room.combat!.order.findIndex((o) => o.tokenId === 'ana');
  };
  // Misty Step.
  const a = start();
  await fight(a);
  await attacksRequests['combat:cast'](a.as('dm'), { tokenId: 'ana', cast: { spell: 'misty-step', slotLevel: 2 }, to: { x: 5.5, y: 10.5 } } as never);
  assert.deepEqual([drawn(a.room.tokens.ana), a.room.tokens.ana.off], [{ x: 5.5, y: 10.5 }, undefined]);
  // Brought down by an Opportunity Attack on the way.
  const b = start();
  await fight(b);
  (b.g as unknown as { askReaction: unknown }).askReaction = async () => {
    b.room.tokens.ana.conditions = ['unconscious'];
    return null;
  };
  await mapRequests['token:move'](b.as('dm'), { tokenId: 'ana', x: 6.5, y: 9.5 } as never);
  assert.ok(!b.room.tokens.ana.off);
  // Walking in somewhere.
  const c = tok('c', 5.5, 5.5, { off: { x: 0.4, y: 0.4 } });
  setDown(place() as never, [{ at: { x: 9.5, y: 9.5 } }], [c], [c], { w: 30, h: 30 });
  assert.ok(!c.off);
  putAt(Object.assign(c, { off: { x: 1, y: 1 } }), { x: 3.5, y: 3.5 });
  assert.ok(!c.off);
});

test('a small cube always gets the square it covers most', () => {
  for (let i = 0; i < 20; i++)
    for (let j = 0; j < 20; j++) {
      const at = { x: 10 + i / 20, y: 10 + j / 20 };
      const hit = areaSquares({ shape: 'cube', sizeFt: 5 }, { x: 5.5, y: 5.5 }, at, 60);
      assert.ok(hit.size >= 1 && hit.size <= 2, `${hit.size} at ${at.x},${at.y}`);
    }
});

test('a tap on someone means them, also inside a bigger one’s space', () => {
  const ogre = { ...foe('ogre', 5, 5, { stats: { size: 'Large' } as never }) };
  const me = tok('a', 5.95, 5.95);
  assert.equal(tapped([ogre, me], me, 'a')?.id, 'a');
  assert.equal(tapped([ogre, me], { x: 4.5, y: 4.5 })?.id, 'ogre');
});

test('a gang put down together never stands in rows', async () => {
  const t = game([tok('ana', 5.5, 15.5, { ownerId: 'ana' })]);
  t.room.board = { w: 40, h: 40 };
  t.room.view = { x: 18, y: 15 };
  for (let i = 0; i < 6; i++) await mapRequests['token:add'](t.as('dm'), { name: 'Goblin', kind: 'monster', color: '#555555' } as never);
  const gang = Object.values(t.room.tokens).filter((x) => x.kind === 'monster');
  const same = (k: 'x' | 'y') => gang.filter((a) => gang.some((b) => b !== a && Math.abs(a[k] - b[k]) < 0.05)).length;
  assert.ok(same('x') < 3 && same('y') < 3, JSON.stringify(gang.map((g) => [g.x, g.y])));
  for (const a of gang) {
    assert.ok(dist(a, { x: 18, y: 15 }) < 6);
    for (const b of gang) assert.ok(a === b || dist(a, b) > 0.8);
  }
});

test('in a fight nobody walks over a stall or a wagon or stops there, a table is fine', () => {
  const p = place([], [{ t: 'stall', x: 10, y: 5.5, w: 3, h: 2, a: 0, color: '#fff' }, { t: 'furniture', kind: 'table', x: 10, y: 12.5, w: 2, h: 1, a: 0 }]);
  const w = world([tok('a', 6.5, 5.5)], p);
  const go = (x: number, y: number) => wayTo(w, w.tokens[0], { x, y }, { fight: true });
  assert.equal((go(10.5, 5.5) as { error: string }).error, 'There is no room to stand there.');
  const round = go(13.5, 5.5);
  assert.ok('route' in round && round.route.steps.every((s) => !(s.x > 8.5 && s.x < 11.5 && s.y > 4.5 && s.y < 6.5)));
  assert.ok('route' in go(10.5, 12.5));
  // (put up there by the DM, one gets off again)
  const up = world([tok('a', 10.5, 5.5)], p);
  assert.ok('route' in wayTo(up, up.tokens[0], { x: 6.5, y: 5.5 }, { fight: true }));
});

test('the search for a way gives up when it is told to', () => {
  const w = world([tok('a', 2.5, 2.5)], place([[20, 20, 26, 20], [26, 20, 26, 26], [26, 26, 20, 26], [20, 26, 20, 20]]));
  const r = wayTo({ ...w, budget: { left: 50 } }, w.tokens[0], { x: 23, y: 23 }, { fight: false });
  assert.equal('error' in r && r.error, '');
  const full = wayTo(w, w.tokens[0], { x: 23, y: 23 }, { fight: false });
  assert.ok('error' in full && full.error);
});

test('an enemy right beside you spoils a shot, unless it can’t see you or is out of it', () => {
  const me = tok('a', 5.5, 5.5);
  const close = (o: Partial<Token>, walls: number[][] = []) => !!foeBeside(me, [me, foe('g', 6.5, 5.5, o)], place(walls));
  assert.ok(close({}));
  assert.ok(!close({ conditions: ['stunned'] }) && !close({ conditions: ['blinded'] }) && !close({ x: 7.5 }) && !close({}, [[6, 0, 6, 10]]));
  assert.ok(!foeBeside({ ...me, conditions: ['invisible'] }, [me, foe('g', 6.5, 5.5)], place()));
});
