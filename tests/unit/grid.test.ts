// The square grid (1 square = 5 ft): standing on squares, moving square by square (2024 rules:
// diagonals cost 5 ft too, difficult terrain double, no cutting wall corners), ranges in
// squares, and the squares spell areas cover.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { areaSquares, freeSpotNear, inAreaSquares, inRange, crowds } from '../../shared/geometry.ts';
import { findRoute, obstacleFor, boxOf, snapToSquare, spanOfSize, squaresBetween, type MoveRules } from '../../shared/grid.ts';
import { leavesReach, planMove } from '../../shared/movement.ts';
import type { Feature, Place } from '../../shared/places.ts';
import type { Token } from '../../shared/protocol.ts';

const open: MoveRules = { board: { w: 20, h: 20 } };
const token = (id: string, x: number, y: number, extra: Partial<Token> = {}): Token => ({ id, x, y, name: id, label: id, color: '#000', kind: 'monster', ownerId: null, speedFt: 30, ...extra });
const walls = (w: number[][], features: Feature[] = []): Pick<Place, 'walls' | 'features' | 'doors'> => ({ walls: w, features, doors: {} });

// ---- sizes and standing on squares ----

test('creature sizes take 1, 4, 9 or 16 squares; Tiny fit 4 to a square', () => {
  assert.equal(spanOfSize('Tiny'), 0.5);
  assert.equal(spanOfSize('Small'), 1);
  assert.equal(spanOfSize('Medium'), 1);
  assert.equal(spanOfSize('Large'), 2);
  assert.equal(spanOfSize('Huge'), 3);
  assert.equal(spanOfSize('Gargantuan'), 4);
  assert.equal(spanOfSize('Medium or Small'), 1);
  assert.equal(spanOfSize(undefined), 1);
});

test('tokens snap to squares: Medium in the middle, Large on a corner, Huge in the middle again', () => {
  assert.deepEqual(snapToSquare({ x: 3.2, y: 7.9 }, 1), { x: 3.5, y: 7.5 });
  assert.deepEqual(snapToSquare({ x: 3.2, y: 7.9 }, 2), { x: 3, y: 8 });
  assert.deepEqual(snapToSquare({ x: 3.2, y: 7.9 }, 3), { x: 3.5, y: 7.5 });
  assert.deepEqual(snapToSquare({ x: 3.2, y: 7.9 }, 0.5), { x: 3.25, y: 7.75 });
  // And stay on the board.
  assert.deepEqual(snapToSquare({ x: -4, y: 30 }, 2, { w: 10, h: 10 }), { x: 1, y: 9 });
});

test('four Tiny creatures share one square; a Medium one needs a square of its own', () => {
  const taken: Token[] = [];
  for (let i = 0; i < 4; i++) taken.push(token(`t${i}`, ...(Object.values(freeSpotNear({ x: 3.5, y: 7.5 }, taken, open.board, undefined, 0.5)) as [number, number]), { stats: { size: 'Tiny' } as Token['stats'] }));
  assert.equal(new Set(taken.map((t) => `${Math.floor(t.x)},${Math.floor(t.y)}`)).size, 1);
  assert.equal(new Set(taken.map((t) => `${t.x},${t.y}`)).size, 4);
  assert.ok(crowds({ x: 3.5, y: 7.5 }, 1, taken));
  const spot = freeSpotNear({ x: 3.5, y: 7.5 }, taken, open.board);
  assert.ok(spot.x !== 3.5 || spot.y !== 7.5);
});

// ---- moving ----

test('each square costs 5 ft, diagonals too', () => {
  assert.equal(findRoute(open, { x: 0.5, y: 0.5 }, { x: 6.5, y: 0.5 })!.squares, 6);
  assert.equal(findRoute(open, { x: 0.5, y: 0.5 }, { x: 3.5, y: 3.5 })!.squares, 3);
  assert.equal(findRoute(open, { x: 0.5, y: 0.5 }, { x: 6.5, y: 3.5 })!.squares, 6);
  // The path goes square by square, from centre to centre.
  const route = findRoute(open, { x: 0.5, y: 0.5 }, { x: 3.5, y: 3.5 })!;
  assert.deepEqual(route.steps, [{ x: 0.5, y: 0.5 }, { x: 1.5, y: 1.5 }, { x: 2.5, y: 2.5 }, { x: 3.5, y: 3.5 }]);
});

test('difficult terrain costs 2 squares to enter', () => {
  const lane = { w: 10, h: 1 };
  const rubble = (p: { x: number }) => p.x > 2 && p.x < 4; // squares 2 and 3
  assert.equal(findRoute({ board: lane, difficult: rubble }, { x: 0.5, y: 0.5 }, { x: 6.5, y: 0.5 })!.squares, 8);
  // With room to go round, the way round is cheaper.
  assert.equal(findRoute({ board: { w: 10, h: 3 }, difficult: (p) => p.y < 2 && p.x > 2 && p.x < 4 }, { x: 0.5, y: 0.5 }, { x: 6.5, y: 0.5 })!.squares, 6);
});

test('walls and closed doors stop the way; an open door does not', () => {
  const wall = walls([[3, 0, 3, 20]]);
  assert.equal(findRoute({ ...open, place: wall }, { x: 2.5, y: 2.5 }, { x: 3.5, y: 2.5 }), null);
  const door: Feature = { t: 'door', x: 3, y: 5.5, a: Math.PI / 2, w: 1, id: 'd1' };
  const gapped = walls([[3, 0, 3, 5], [3, 6, 3, 20]], [door]);
  assert.equal(findRoute({ ...open, place: gapped }, { x: 2.5, y: 5.5 }, { x: 3.5, y: 5.5 }), null);
  const opened = { ...gapped, doors: { d1: { open: true } } };
  assert.equal(findRoute({ ...open, place: opened }, { x: 2.5, y: 5.5 }, { x: 3.5, y: 5.5 })!.squares, 1);
});

test('diagonal moves cannot cut the corner of a wall', () => {
  const stub = walls([[3, 0, 3, 3]]);
  // Without the wall: 1 diagonal square. With it: round the end, 2 squares.
  assert.equal(findRoute(open, { x: 2.5, y: 2.5 }, { x: 3.5, y: 3.5 })!.squares, 1);
  assert.equal(findRoute({ ...open, place: stub }, { x: 2.5, y: 2.5 }, { x: 3.5, y: 3.5 })!.squares, 2);
  assert.equal(findRoute({ ...open, place: stub }, { x: 2.5, y: 2.5 }, { x: 3.5, y: 2.5 })!.squares, 3);
});

test('a Large creature does not fit through a one-square gap', () => {
  const gap = walls([[0, 5, 4, 5], [5, 5, 20, 5]]);
  assert.ok(findRoute({ ...open, place: gap }, { x: 4.5, y: 3.5 }, { x: 4.5, y: 7.5 }, 1));
  assert.equal(findRoute({ ...open, place: gap }, { x: 4, y: 3 }, { x: 4, y: 8 }, 2), null);
});

test('creatures in the way: enemies block, allies let you pass, other spaces are slow going', () => {
  const lane = { w: 10, h: 1 };
  const at = boxOf({ x: 3.5, y: 0.5 }, 1);
  const enemy = { box: at, ...obstacleFor(1, { span: 1, ally: false, incapacitated: false }) };
  const ally = { box: at, ...obstacleFor(1, { span: 1, ally: true, incapacitated: false }) };
  const huge = { box: at, ...obstacleFor(1, { span: 3, ally: false, incapacitated: false }) };
  assert.equal(findRoute({ board: lane, others: [enemy] }, { x: 0.5, y: 0.5 }, { x: 6.5, y: 0.5 }), null);
  assert.equal(findRoute({ board: lane, others: [ally] }, { x: 0.5, y: 0.5 }, { x: 6.5, y: 0.5 })!.squares, 6);
  // Two sizes apart: through, but its space is difficult terrain.
  assert.equal(findRoute({ board: lane, others: [huge] }, { x: 0.5, y: 0.5 }, { x: 6.5, y: 0.5 })!.squares, 7);
});

test('a move may not end on someone else; the path and its cost come with a good one', () => {
  const me = token('me', 0.5, 0.5, { kind: 'player' });
  const goblin = token('goblin', 4.5, 0.5);
  const world = { board: open.board, place: null, areas: [], tokens: [me, goblin] };
  const blocked = planMove(world, me, { x: 4.4, y: 0.6 });
  assert.ok('error' in blocked && /goblin is in the way/.test(blocked.error));
  const good = planMove(world, me, { x: 3.2, y: 2.9 });
  assert.ok('route' in good);
  assert.deepEqual(good.to, { x: 3.5, y: 2.5 });
  if ('route' in good) assert.equal(good.route.squares, 3);
});

test('a closed door anywhere on the only way through is named, even off the straight line', () => {
  // A wall across the board at x = 5 with one door in it, near the top.
  const me = token('me', 2.5, 8.5, { kind: 'player' });
  const door: Feature = { t: 'door', x: 5, y: 1.5, a: Math.PI / 2, w: 1, id: 'd1' };
  const place = walls([[5, 0, 5, 1], [5, 2, 5, 20]], [door]);
  const shut = planMove({ board: open.board, place, areas: [], tokens: [me] }, me, { x: 8.5, y: 8.5 });
  assert.ok('error' in shut && /closed door/.test(shut.error), JSON.stringify(shut));
  const opened = planMove({ board: open.board, place: { ...place, doors: { d1: { open: true } } }, areas: [], tokens: [me] }, me, { x: 8.5, y: 8.5 });
  assert.ok('route' in opened);
  // No door at all: just no way through.
  const sealed = planMove({ board: open.board, place: walls([[5, 0, 5, 20]]), areas: [], tokens: [me] }, me, { x: 8.5, y: 8.5 });
  assert.ok('error' in sealed && !/door/.test(sealed.error));
});

// ---- ranges and reach ----

test('reach: the 8 squares around a creature are within 5 ft, diagonals included', () => {
  const me = token('me', 5.5, 5.5);
  for (const [dx, dy] of [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]) {
    assert.ok(inRange(me, token('o', 5.5 + dx, 5.5 + dy), 5), `${dx},${dy}`);
  }
  assert.ok(!inRange(me, token('o', 7.5, 5.5), 5));
  assert.ok(inRange(me, token('o', 7.5, 7.5), 10));
  assert.equal(squaresBetween(me, token('o', 9.5, 7.5)), 4);
});

test('ranges count from the edge of a big creature\'s space', () => {
  const ogre = token('ogre', 2, 2, { stats: { size: 'Large' } as Token['stats'] }); // squares 1-2
  assert.ok(inRange(ogre, token('o', 3.5, 0.5), 5)); // diagonally next to it
  assert.ok(inRange(ogre, token('o', 0.5, 3.5), 5));
  assert.ok(!inRange(ogre, token('o', 4.5, 2.5), 5));
  // A point on the edge of a space is 0 squares away; a corner two squares off, 10 ft.
  const me = token('me', 0.5, 0.5);
  assert.equal(squaresBetween(me, { x: 1, y: 0.5 }), 0);
  assert.equal(squaresBetween(me, { x: 3, y: 0.5 }), 2);
});

test('opportunity attacks: leaving reach counts square by square', () => {
  const foe = token('foe', 5.5, 5.5);
  const me = token('me', 6.5, 5.5, { kind: 'player' });
  // Walking round the foe (staying next to it) doesn't leave its reach…
  assert.ok(!leavesReach(foe, me, [{ x: 6.5, y: 5.5 }, { x: 6.5, y: 6.5 }, { x: 5.5, y: 6.5 }, { x: 4.5, y: 6.5 }]));
  // …stepping away does, even when the move ends next to it again.
  assert.ok(leavesReach(foe, me, [{ x: 6.5, y: 5.5 }, { x: 7.5, y: 5.5 }]));
  assert.ok(leavesReach(foe, me, [{ x: 6.5, y: 5.5 }, { x: 7.5, y: 6.5 }, { x: 7.5, y: 7.5 }, { x: 6.5, y: 6.5 }]));
});

// ---- spell areas ----

const keys = (s: Set<string>) => [...s].sort();

test('a sphere is centred on a corner of squares and covers the squares at least half inside', () => {
  // 10 ft radius: a 4 × 4 block without its corners.
  const s = areaSquares({ shape: 'sphere', sizeFt: 10 }, { x: 0.5, y: 0.5 }, { x: 5.2, y: 4.9 }, 60);
  assert.equal(s.size, 12);
  assert.ok(s.has('4,4') && s.has('3,4') && s.has('6,5'));
  assert.ok(!s.has('3,3') && !s.has('6,6'));
  // 20 ft (Fireball): symmetrical around its centre.
  const f = areaSquares({ shape: 'sphere', sizeFt: 20 }, { x: 0.5, y: 0.5 }, { x: 10, y: 10 }, 150);
  for (const k of f) {
    const [x, y] = k.split(',').map(Number);
    assert.ok(f.has(`${19 - x},${y}`) && f.has(`${x},${19 - y}`), k);
  }
  assert.equal(f.size, 52);
});

test('a cone starts at the edge of the caster\'s space and widens as it goes', () => {
  const s = areaSquares({ shape: 'cone', sizeFt: 15 }, { x: 5.5, y: 5.5 }, { x: 10, y: 5.5 }, 0);
  assert.deepEqual(keys(s), ['6,5', '7,5', '8,4', '8,5', '8,6']);
  // Not the caster's own square.
  assert.ok(!s.has('5,5'));
});

test('a line is as long and wide as the spell says', () => {
  const s = areaSquares({ shape: 'line', sizeFt: 30, widthFt: 5 }, { x: 5.5, y: 5.5 }, { x: 15, y: 5.5 }, 0);
  assert.deepEqual(keys(s), ['10,5', '11,5', '6,5', '7,5', '8,5', '9,5']);
  // Along a diagonal it still covers about one square per 5 ft.
  const d = areaSquares({ shape: 'line', sizeFt: 30, widthFt: 5 }, { x: 5.5, y: 5.5 }, { x: 15.5, y: 15.5 }, 0);
  assert.ok(d.has('6,6') && d.has('8,8') && d.has('9,9'));
  assert.ok(!d.has('7,5') && !d.has('5,7'));
});

test('a cube lies along the grid lines: at a point, or against the caster', () => {
  const at = areaSquares({ shape: 'cube', sizeFt: 15 }, { x: 0.5, y: 0.5 }, { x: 5.2, y: 5.1 }, 60);
  assert.equal(at.size, 9);
  // Thunderwave: a 15 ft cube against the caster's side it was aimed at.
  const wave = areaSquares({ shape: 'cube', sizeFt: 15 }, { x: 5.5, y: 5.5 }, { x: 9, y: 5.6 }, 0);
  assert.deepEqual(keys(wave), ['6,4', '6,5', '6,6', '7,4', '7,5', '7,6', '8,4', '8,5', '8,6']);
});

test('an emanation is every square within its distance of the caster, not the caster\'s own', () => {
  const s = areaSquares({ shape: 'emanation', sizeFt: 15 }, { x: 5.5, y: 5.5 }, { x: 5.5, y: 5.5 }, 0);
  assert.equal(s.size, 48);
  assert.ok(!s.has('5,5'));
  const big = areaSquares({ shape: 'emanation', sizeFt: 15 }, { x: 5, y: 5 }, { x: 5, y: 5 }, 0, 2);
  assert.equal(big.size, 60);
});

test('a creature is in an area when any of its squares is', () => {
  const s = areaSquares({ shape: 'sphere', sizeFt: 10 }, { x: 0, y: 0 }, { x: 5, y: 5 }, 60);
  assert.ok(inAreaSquares(s, token('a', 4.5, 4.5)));
  assert.ok(!inAreaSquares(s, token('b', 3.5, 3.5))); // the left-out corner
  assert.ok(inAreaSquares(s, token('ogre', 4, 3, { stats: { size: 'Large' } as Token['stats'] }))); // squares 3-4 by 2-3: two of them in
  assert.ok(!inAreaSquares(s, token('c', 8.5, 5.5)));
});
