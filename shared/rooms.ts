// What stands in each room, by what it is for and whose it is (used by shared/buildings.ts; the
// placing itself is shared/furnish.ts, an inn's common room shared/tavern.ts). Each room is laid
// out in the order people would: the fire or the forge first, then what belongs beside it, the
// table where there is light and floor, then stores together in a corner; and it stops while
// there is still room to walk and to fight. How well off the household is and what it lives by
// (`homeOf`) make two houses of a kind differ.

import type { Point } from './geometry.ts';
import type { Rng } from './random.ts';
import { commonRoom } from './tavern.ts';
import { CLEAR, FREE, SEAT, SOLID, mid, rugsOf, type Box, type Grid, type Home, type Kit, type Loose, type Spot, type Want } from './furnish.ts';

// Which picture (`v`) of a kind, where it matters what is on it (docs/ART.md, "Which picture").
const BARE = [4, 5];
const LAID = [0, 1, 2, 3];
const CROCKERY = [1, 2];
const TIED = 1;
const WEAPONS = 12;
/** From here on, `v` is a set piece (docs/ART.md): the same thing with what lies on it and belongs to it. */
const SET = 12;
/** A side table by what lies on it (scripts/art/rooms.ts, `set-ware`): a trade's wares, books, a map, offerings, greens. */
const ON_TABLE = { baker: 15, tailor: 16, apothecary: 17, cobbler: 18, butcher: 19, general: 20, trader: 16, books: 21, map: 22, offerings: 23, greens: 24, candles: 25 };
/** A run of stores that is a miller's: sacks of flour laid across each other. */
const FLOUR = [SET + 8, SET + 9];
/** Goods just come in, a crate with its lid off (scripts/art/rooms.ts, `set-iron`), by trade. */
const UNPACKED: Record<string, number[]> = { general: [15, 14, 17], baker: [17], apothecary: [18, 14], tailor: [16], trader: [19, 18, 14], butcher: [17], cobbler: [16, 15] };
/** Stores set down along a wall: a household's (0-5), with a cask of cider (6), a soldier's packs (7). */
const stores = (k: Kit) => SET + k.rng.int(0, 5);

/** What people live by, by kind of building: it decides what stands about. A shop's is what it sells. */
const TRADES: Record<string, string[]> = {
  house: ['family', 'family', 'fisher', 'hunter', 'herbalist', 'carpenter', 'tailor', 'scholar', 'brewer', 'farmhand', 'farmhand', 'soldier'],
  farm: ['farmhand', 'dairy', 'brewer', 'family'],
  shop: ['general', 'baker', 'apothecary', 'tailor', 'trader', 'butcher', 'cobbler'],
};

/** Whose building it is, from its own random numbers. */
export function homeOf(rng: Rng, type: string, area: number, wealth: 'poor' | 'rich' | undefined, rooms: string[]): Home {
  const r = rng();
  const trade = rng.pick(TRADES[type] ?? [type]);
  const plain = type === 'house' || type === 'farm' ? (area < 26 ? (r < 0.6 ? 0 : 1) : area >= 45 ? (r < 0.5 ? 2 : 1) : r < 0.2 ? 0 : r > 0.85 ? 2 : 1) : area >= 90 || type === 'hall' || type === 'keep' ? 2 : 1;
  const w = wealth === 'poor' ? 0 : wealth === 'rich' ? 2 : (plain as Home['wealth']);
  return { type, trade, wealth: w, rooms, rugs: rugsOf(rng, w) };
}

/** What a trade keeps at home or sells: a few things that belong together. */
const KEPT: Record<string, Loose[]> = {
  family: [['basket', 2], ['chest'], ['basket', 3]],
  fisher: [['fishing net'], ['fish basket'], ['bucket'], ['barrel']],
  hunter: [['basket', 0], ['sack', TIED], ['chest'], ['fish basket']],
  herbalist: [['urn'], ['plant pot'], ['cauldron', 1], ['plant pot'], ['basket', 1]],
  carpenter: [['tool rack'], ['crate'], ['bucket']],
  tailor: [['basket', 3], ['chest'], ['goods', 1]],
  scholar: [['goods', 0], ['chest']],
  brewer: [['keg'], ['keg'], ['sack', TIED], ['barrel']],
  farmhand: [['farm tools'], ['sack', TIED], ['basket', 1], ['bucket']],
  dairy: [['milk churn'], ['milk churn'], ['bucket'], ['basket', 3]],
  soldier: [['chest'], ['sack', TIED]],
  general: [['goods', 1], ['basket', 2], ['barrel'], ['goods', 0], ['sack', TIED], ['basket', 1]],
  baker: [['crate', 3], ['basket', 3], ['crate', 4], ['sack', TIED], ['crate', 3]],
  apothecary: [['urn', 0], ['plant pot'], ['basket', 0], ['urn', 1], ['plant pot'], ['cauldron', 1]],
  trader: [['goods', 2], ['goods', 1], ['chest'], ['barrel'], ['goods', 0]],
  butcher: [['basket', 0], ['barrel'], ['crate'], ['bucket'], ['basket', 0]],
  cobbler: [['goods', 1], ['crate'], ['basket', 3], ['chest']],
  inn: [['barrel'], ['sack', TIED], ['basket', 2], ['keg']],
  smithy: [['coal'], ['crate', 2], ['barrel'], ['coal']],
};
const kept = (k: Kit) => KEPT[k.home.trade] ?? KEPT.general;

const door = (k: Kit): Point | undefined => k.doors[0];
const has = (k: Kit, ...names: string[]) => k.home.rooms.some((r) => names.includes(r));
const small = (k: Kit) => k.area() < 15 || Math.min(k.r.w, k.r.h) < 4;
const middle = (k: Kit): Point => ({ x: k.r.x + k.r.w / 2, y: k.r.y + k.r.h / 2 });
/** Stores of any kind, the look of each its own. */
const store = (k: Kit, kinds: Loose[], n: number): Loose[] => Array.from({ length: n }, () => k.rng.pick(kinds)).map(([kind, v]): Loose => [kind, v ?? (kind === 'crate' ? k.rng.int(0, 2) : kind === 'coal' ? k.rng.int(0, 1) : undefined)]);

/** The fire: on an outside wall if it can be, wood beside it, sometimes the pot. */
function fire(k: Kit, o: { pot?: boolean } = {}): Spot | null {
  const { rng } = k;
  const v = SET + rng.int(0, 2);
  // (a great room's fire stands clear of the corners and of the pillars, with room to sit round it)
  const { r } = k;
  const free = (p: Point) =>
    [r.x, r.x + r.w].every((x) => [r.y, r.y + r.h].every((y) => Math.hypot(p.x - x, p.y - y) > 2)) &&
    [-2, -1, 0, 1, 2].every((dx) => [-2, -1, 0, 1, 2].every((dy) => !k.inRoom(Math.floor(p.x) + dx, Math.floor(p.y) + dy) || k.cell(Math.floor(p.x) + dx, Math.floor(p.y) + dy) !== SOLID));
  const s = (k.area() >= 45 ? k.place('hearth', 2, 1, { outer: 2, far: door(k), use: 'all', v, ok: free }) : null) ?? k.place('hearth', 2, 1, { outer: 2, far: door(k), use: 'all', v }) ?? k.place('hearth', 2, 1, { outer: 2, use: true, v });
  if (!s) return null;
  if (o.pot) k.place('cauldron', 1, 1, { near: mid(s), maxd: 2.2, v: rng.int(0, 1), tilt: 0.3 });
  if (k.area() >= 14) k.place('firewood', 2, 1, { near: mid(s), maxd: 3 });
  else k.place('basket', 1, 1, { near: mid(s), maxd: 2.2, tilt: 0.3 });
  return s;
}

/** A cat or a dog where it is warm. */
function pet(k: Kit, by: Spot | null) {
  if (by && k.area() >= 15 && k.rng.chance(0.35)) k.set(k.rng.pick(['cat', 'cat', 'dog']), mid(by), 3.2, { a: k.rng.range(-0.4, 0.4), under: true });
}

/** Chairs by the fire on a rug, for those who have them. */
function fireside(k: Kit, s: Spot) {
  const { rng } = k;
  const len = s.side % 2 === 0 ? s.w : s.h;
  if (k.home.wealth && k.area() >= 20) {
    const [x, y] = k.cellOf(s, 1, 2);
    k.rugNear({ x, y }, 3, 2, 2);
  }
  if (k.home.wealth < 2 || k.area() < 24) return;
  // (either side of it, turned in to it, else in front)
  const open = (t: number) => {
    const [x, y] = k.cellOf(s, t, 2);
    return k.inRoom(x, y) && k.cell(x, y) === FREE;
  };
  const left = [-1, 0].find(open);
  const right = [len, len - 1].find((t) => open(t) && (left === undefined || t - left > 1));
  for (const [t, turn] of [[left, 0.2], [right, -0.2]]) {
    if (t === undefined || turn === undefined || !rng.chance(0.8)) continue;
    const [x, y] = k.cellOf(s, t, 2);
    k.g.mark(x, y, 1, 1, SEAT);
    k.add({ t: 'furniture', kind: 'armchair', x: x + 0.5, y: y + 0.5, w: 1, h: 1, a: s.a + Math.PI }, s.side < 2 ? turn : -turn);
  }
}

/** The household's table: bare and with stools or a bench for the poor, laid and with chairs for others. */
function eat(k: Kit, by?: Spot | null) {
  const { rng, home } = k;
  const near = by && k.area() < 20 ? mid(by) : undefined;
  const clear = home.type === 'house' || home.type === 'farm';
  const seat = home.wealth === 0 ? rng.pick(['stool', 'bench'] as const) : home.wealth === 1 && rng.chance(0.25) ? 'bench' : 'chair';
  const v = home.wealth === 0 ? rng.pick(BARE) : rng.pick(LAID);
  if (home.wealth === 2 && k.area() >= 34) {
    if (k.tableSet({ kind: 'long table', sizes: [[3, 1]], n: rng.int(4, 6), seat: 'chair', clear })) return;
  }
  return k.tableSet({ sizes: k.area() < 14 ? [[1, 1]] : [[2, 1], [1, 1]], n: rng.int(2, home.wealth ? 4 : 3), seat, v, near, clear }) ?? k.tableSet({ sizes: [[2, 1], [1, 1]], n: 2, seat: home.wealth ? 'chair' : 'stool', v }) ?? k.seated('table', 'stool', { v });
}

/** A bed in a corner, its head to the wall, with what belongs to it: a chest, something to put a candle on. */
function sleep(k: Kit, o: { chest?: number; wide?: boolean; bunk?: boolean } = {}): Spot | null {
  const { rng, home } = k;
  const from = door(k);
  // (its long side along a wall: lengthwise it takes the least floor)
  let bed: Spot | null = null;
  if (o.wide) bed = k.place('bed', 2, 2, { corner: 0.6, far: from, v: SET + rng.int(0, 4), use: true });
  for (const corner of [2.4, 0.4]) bed ??= k.place('bed', 1, 2, { corner, far: from, v: SET + (home.wealth ? rng.int(0, 4) : rng.pick([0, 4, 5, 6])) });
  if (!bed) return null;
  keepSide(k, bed);
  if (rng.chance(o.chest ?? 0.7)) k.place('chest', 1, 1, { near: mid(bed), maxd: 2.6, use: true });
  if (k.area() >= 10 && !o.bunk) {
    // (at its head: a candle to go to bed by)
    const [hx, hy] = k.cellOf(bed, 0, 0);
    k.place('nightstand', 1, 1, { near: { x: hx + 0.5, y: hy + 0.5 }, maxd: 2.3 });
  }
  return bed;
}

/** A square to get into bed from. */
function keepSide(k: Kit, bed: Spot) {
  const len = bed.side % 2 === 0 ? bed.w : bed.h;
  for (const i of [1, 0])
    for (const t of [-1, len]) {
      const [x, y] = k.cellOf(bed, t, i);
      if (!k.inRoom(x, y)) continue;
      if (k.cell(x, y) === CLEAR) return;
      if (k.cell(x, y) === FREE) return k.g.mark(x, y, 1, 1, CLEAR);
    }
}

/** What the household lives by, together in one corner. */
function livelihood(k: Kit, most = 0.42) {
  const { rng, home } = k;
  if (k.used() > most) return;
  switch (home.trade) {
    case 'carpenter':
      k.seated('workbench', 'stool');
      break;
    case 'tailor':
      k.seated('desk', 'stool', { v: 2 });
      break;
    case 'scholar':
      k.seated('desk', 'chair');
      k.place('shelf', 2, 1, { v: 3, use: true });
      break;
    case 'herbalist':
      k.place('cupboard', 2, 1, { v: 2, use: true });
      break;
    case 'hunter':
    case 'soldier':
      k.place('rack', 2, 1, { v: WEAPONS + rng.int(1, 3), use: true });
      break;
  }
  k.group(kept(k).slice(0, k.area() >= 20 ? 4 : 2), { far: middle(k) }, most);
}

// ---------------------------------------------------------------------------
// Homes
// ---------------------------------------------------------------------------

/** The room a household lives in: the fire, the table, crockery, and the bed too where there's no bedroom. */
function livingRoom(k: Kit) {
  const { rng, home } = k;
  const own = home.type === 'house' || home.type === 'farm';
  const bedroom = has(k, 'bedroom');
  if (!bedroom) sleep(k, { chest: k.area() < 18 ? 0 : 0.8 });
  // (a cramped one next to its kitchen has the fire there)
  const h = k.area() < 14 && has(k, 'kitchen') ? null : fire(k, { pot: !has(k, 'kitchen') && k.area() >= 14 });
  if (h) fireside(k, h);
  const table = eat(k, h);
  if (k.area() >= 12) k.place(home.wealth ? 'shelf' : 'cupboard', 2, 1, { v: home.wealth ? rng.pick(CROCKERY) : own ? SET + rng.int(0, 3) : rng.pick([0, 3]), use: true, ...(h ? { near: mid(h), maxd: 5 } : {}) });
  livelihood(k);
  if (home.wealth === 2 && k.used() < 0.4) k.place('cupboard', 2, 1, { v: own ? SET + rng.int(0, 3) : 0, use: true });
  if (door(k) && k.used() < 0.42) k.group(store(k, home.wealth ? [['plant pot'], ['basket', 2], ['chest']] : [['bucket'], ['farm tools'], ['basket', 0]], 1), { near: door(k), corner: 1.2 });
  if (k.area() >= 24 && k.used() < 0.38) k.group(store(k, [['barrel'], ['sack', TIED], ['basket', 1], ['basket', 3]], 2));
  if (own) {
    if (k.area() >= 20 && home.trade === 'family' && k.used() < 0.42) k.place('spinning wheel', 1, 2, { light: 1.5 });
    if (home.type === 'farm' && k.area() >= 20) k.place('side table', 2, 1, { v: ON_TABLE.greens, use: true, light: 1 });
    noBareWall(k, [...(home.type === 'farm' ? [['stores', 2, SET + 6] as [string, number, number]] : []), ['cupboard', 2, SET + (home.wealth ? rng.int(4, 7) : rng.int(0, 9))], ['barrel', 1], ['basket', 1, rng.int(0, 3)], ['chest', 1], ['sack', 1, TIED], ['plant pot', 1], ['bucket', 1]], 0.5);
  }
  pet(k, h ?? table ?? null);
}

/** A family that lives behind its shop or smithy: a small room for all of it. */
function backRoom(k: Kit) {
  const own = k.home.type === 'smithy';
  sleep(k, { chest: k.area() < 12 ? 0 : 0.6 });
  const h = k.area() < 12 && k.doors.length > 1 ? null : fire(k);
  const v = k.rng.pick(LAID);
  k.tableSet({ sizes: k.area() < 14 ? [[1, 1]] : [[2, 1], [1, 1]], n: k.area() < 12 ? 1 : 2, seat: k.home.wealth ? 'chair' : 'stool', v, clear: own, ...(h ? { near: mid(h) } : {}) }) ?? k.seated('table', 'stool', { v });
  if (k.used() < 0.42) k.place('cupboard', 2, 1, { v: own ? SET + k.rng.int(0, 3) : k.rng.pick([0, 3]), use: true });
  if (k.used() < 0.4) k.group([['chest'], ['basket', 2], ['bucket']], {}, 0.42);
  if (own) noBareWall(k, [['chest', 1], ['basket', 1, 2], ['bucket', 1], ['basket', 1, 3]], 0.46);
}

/** Round its hearth: the fire and the counter beside it, the pot, wood; crockery; what is cooked with in a corner. */
function kitchen(k: Kit) {
  const { rng, home } = k;
  const inn = home.type === 'inn' || home.type === 'keep';
  const big = k.area() >= 16;
  // (in a small one a square in front of the fire is enough, else there's no room for the counter)
  const front = k.area() < 12 ? true : 'all';
  const at: Want = { outer: 2, far: door(k), corner: 0.6 };
  const hot = (big && (inn || home.wealth === 2 || rng.chance(0.4)) ? k.place('oven', 3, 1, { ...at, use: front }) : null) ?? k.place(home.wealth || inn ? 'oven' : 'hearth', 2, 1, { ...at, use: front }) ?? k.place('oven', 2, 1, { ...at, use: true }) ?? k.place('hearth', 2, 1, { use: true });
  const fireAt = hot ? mid(hot) : middle(k);
  if (!k.place('counter', 2, 1, { near: fireAt, maxd: 4.5, use: true, corner: 0.8 })) k.place('counter', 2, 1, { use: true });
  k.place('cauldron', 1, 1, { near: fireAt, maxd: 3, v: rng.int(0, 1), tilt: 0.3 });
  // The work table out in the middle, laid with what's being made.
  if (big && Math.min(k.r.w, k.r.h) >= 4) k.tableSet({ sizes: [[2, 1]], n: rng.int(1, 2), seat: 'stool', v: rng.int(0, 2) });
  if (k.used() < 0.42) k.place('firewood', 2, 1, { near: fireAt, maxd: 4 });
  if (k.used() < 0.44) k.place('shelf', 2, 1, { v: rng.pick(CROCKERY), use: true });
  const food: Loose[] = [['sack', TIED], ['sack', 0], ['basket', 1], ['basket', 2], ['basket', 3], ['barrel'], ['sack', 2]];
  k.group(store(k, food, big ? 4 : 2), { near: fireAt }, 0.46);
  if (big && k.used() < 0.42) k.place('cupboard', 2, 1, { v: rng.pick([0, 2, 3]), use: true });
  if (inn && k.area() >= 24) k.group(store(k, [['barrel'], ['keg'], ['bucket'], ['sack', TIED]], 3), {}, 0.46);
  noBareWall(k, [['side table', 2, ON_TABLE.greens], ['stores', 2, stores(k)], ['barrel', 1], ['sack', 1, TIED], ['basket', 1, 1], ['bucket', 1]], big ? 0.5 : 0.46);
}

/** Beds with their heads to the wall and what goes with them; no tables to eat at. */
function bedroom(k: Kit, room: string) {
  const { rng, home } = k;
  if (room === 'barracks') return barracks(k);
  const grand = room === "innkeeper's room" || room === "lord's chamber" || (home.wealth === 2 && room === 'bedroom' && rng.chance(0.5));
  const guests = room === 'guest room' || (room === 'bedroom' && home.type === 'inn');
  const beds = grand ? 1 : guests ? Math.max(1, Math.min(4, Math.round(k.area() / 9))) : Math.max(1, Math.min(home.trade === 'family' ? 4 : 2, Math.round(k.area() / (home.trade === 'family' ? 8 : 11))));
  // (a room of one's own, whoever's it is: a household's, the innkeeper's, a lord's)
  const own = !guests;
  const first = sleep(k, { chest: 0.9, wide: own && home.wealth > 0 && k.area() >= 15 && Math.min(k.r.w, k.r.h) >= 4 });
  if (home.trade === 'family' && first && k.area() >= 16 && rng.chance(0.6)) k.place('cradle', 1, 1, { near: mid(first), maxd: 3.2, v: 0 });
  for (let i = 1; i < beds && k.used() < 0.42; i++) sleep(k, { chest: guests ? 0.7 : 0.35 });
  if (grand) {
    if (k.area() >= 20) k.seated('desk', 'chair', { v: rng.int(1, 2) });
    if (k.used() < 0.46) k.place('shelf', 2, 1, { v: rng.pick([3, 4]), use: true });
    if (k.used() < 0.4) k.set('armchair', middle(k), 3, { a: rng.pick([0, Math.PI / 2, Math.PI, -Math.PI / 2]), under: true, ok: (x, y) => x === k.r.x || y === k.r.y || x === k.r.x + k.r.w - 1 || y === k.r.y + k.r.h - 1 });
  }
  if (first && home.wealth && k.area() >= 12 && rng.chance(grand ? 1 : 0.4)) k.rugNear(mid(first), k.area() >= 18 ? 3 : 2, 2, 4);
  if (own) {
    k.place('wardrobe', 2, 1, { use: true, v: rng.int(0, 1) });
    if (k.area() >= 20 && (home.trade === 'tailor' || rng.chance(0.3)) && k.used() < 0.36) k.place('loom', 2, 2, { light: 1.5, use: true, v: rng.int(0, 1) });
    if (k.used() < 0.4) k.place('washstand', 1, 1, { light: 1 });
    if (k.used() < 0.4 && (home.type === 'house' || home.type === 'farm') && home.trade !== 'family') livelihood(k, 0.4);
    return noBareWall(k, [['cupboard', 2, SET + rng.int(4, 7)], ['chest', 1], ['basket', 1, 3], ['urn', 1], ['chest', 1], ['plant pot', 1], ['basket', 1, 2]], 0.52);
  }
  if (k.used() < 0.4) k.place('washstand', 1, 1, { light: 1 });
  noBareWall(k, [['chest', 1], ['basket', 1, 0], ['plant pot', 1], ['bucket', 1]], 0.46);
}

/** Two rows of beds, a chest at each. */
function barracks(k: Kit) {
  const { rng } = k;
  for (let i = 0; i < 8 && k.used() < 0.4; i++) if (!sleep(k, { chest: 0.9, bunk: true })) break;
  k.place('rack', 2, 1, { v: WEAPONS + rng.int(0, 3), use: true });
  if (k.area() >= 24) k.tableSet({ sizes: [[2, 1], [1, 1]], n: 3, seat: 'stool', v: rng.pick(BARE) });
  k.group(store(k, [['barrel'], ['bucket'], ['sack', TIED]], 2), {}, 0.42);
  noBareWall(k, [['armor stand', 1], ['stores', 2, SET + 7], ['armor stand', 1], ['barrel', 1], ['chest', 1]], 0.5);
}

// ---------------------------------------------------------------------------
// Stores
// ---------------------------------------------------------------------------

/** What a storeroom is full of, by whose it is. */
const STORED: Record<string, Loose[]> = {
  inn: [['barrel'], ['keg'], ['sack', TIED], ['crate'], ['sack', 0], ['basket', 1]],
  shop: [['goods', 1], ['goods', 2], ['crate'], ['sack', TIED], ['barrel']],
  smithy: [['coal'], ['crate', 1], ['barrel'], ['coal'], ['goods', 2]],
  farm: [['sack', TIED], ['basket', 1], ['basket', 2], ['farm tools'], ['barrel'], ['milk churn']],
  stable: [['sack', TIED], ['sack', TIED], ['bucket'], ['barrel'], ['farm tools']],
  mill: [['sack', SET], ['sack', SET + 1], ['sack', SET + 2], ['basket', 3], ['barrel']],
  house: [['barrel'], ['sack', TIED], ['basket', 2], ['crate'], ['sack', 0], ['bucket'], ['farm tools']],
  keep: [['barrel'], ['crate'], ['goods', 2], ['sack', TIED], ['chest']],
  hall: [['chest'], ['goods', 0], ['crate'], ['barrel']],
};

/** Full along its walls, each thing with its like, and a way down the middle. */
function storeroom(k: Kit, room: string) {
  const { rng, home } = k;
  const things = home.type === 'shop' ? [...kept(k), ...STORED.shop] : (STORED[home.type] ?? STORED.house);
  const most = small(k) ? 0.46 : 0.5;
  const long = Math.max(k.r.w, k.r.h);
  const wet = home.type === 'inn' || home.type === 'keep' || home.trade === 'brewer' || room === 'pantry';
  if (wet || rng.chance(0.5)) k.place('barrels', Math.min(rng.int(2, 3), long - 2), 1, { corner: 1.4, far: door(k) });
  k.place(home.type === 'inn' && rng.chance(0.6) ? 'wine rack' : 'shelf', 2, 1, { use: true, v: room === 'pantry' ? rng.pick([0, 1, 2]) : 0 });
  if (Math.min(k.r.w, k.r.h) >= 4 && k.area() >= 20) {
    const c = k.corners().find((q) => k.fits(q.dx > 0 ? q.X : q.X - 1, q.dy > 0 ? q.Y : q.Y - 1, 2, 2));
    if (c) k.put('heap', { X: c.dx > 0 ? c.X : c.X - 1, Y: c.dy > 0 ? c.Y : c.Y - 1, w: 2, h: 2, a: c.dy > 0 ? 0 : Math.PI, side: c.dy > 0 ? 0 : 2 }, 2, 2, 0, home.type === 'mill' ? SET : undefined);
  }
  if (room !== 'pantry') k.place('stores', 2, 1, { corner: 1.4, far: door(k), v: home.type === 'mill' ? rng.pick(FLOUR) : stores(k) });
  if (k.area() >= 12) k.place('lantern', 1, 1, { near: door(k), v: rng.int(0, 1) });
  for (let i = 0; i < 6 && k.used() < most; i++) {
    const [kind, v] = rng.pick(things);
    // (two or three of a kind side by side, as they were set down)
    k.group(store(k, [[kind, v]], kind === 'farm tools' || kind === 'chest' ? 1 : rng.int(1, 3)), { corner: 1.2 }, most);
  }
}

/** Split logs stacked along the wall, the tools, kindling. */
function woodshed(k: Kit) {
  const deep = Math.min(k.r.w, k.r.h);
  const most = k.area() < 9 ? 0.3 : deep < 3 ? 0.36 : 0.42;
  for (let i = 0; i < 4 && k.used() < most; i++) if (!k.place('firewood', 2, 1, { corner: 1.4, far: door(k) })) break;
  k.group(store(k, [['farm tools'], ['basket', 3], ['bucket'], ['crate'], ['sack', TIED]], deep < 3 ? 2 : 3), {}, 0.46);
  if (deep >= 3) noBareWall(k, [['stores', 2, stores(k)], ['workbench', 2], ['barrel', 1], ['sack', 1, TIED]], 0.48);
}

// ---------------------------------------------------------------------------
// Work
// ---------------------------------------------------------------------------

/**
 * A smithy, in the order the iron goes: the forge on an outside wall, its bellows beside it, the
 * anvil a step in front, the quench tub by the smith's hand, the tools within reach on the wall; coal
 * by the fire; then the bench to finish at by the light, the grindstone, and finished work by the door.
 */
function forge(k: Kit) {
  const { rng } = k;
  const from = door(k);
  const at: Want = { outer: 2, far: from, corner: -0.5, use: 'all', v: SET + rng.int(0, 2) };
  // (the great forge and its framed bellows only where there's room to work at them)
  const f = (k.area() >= 24 && Math.min(k.r.w, k.r.h) >= 4 ? k.place('forge', 2, 2, at) : null) ?? k.place('forge', 2, 1, { ...at, v: undefined }) ?? k.place('forge', 2, 1, { use: true });
  if (f) {
    const along = f.side % 2 === 0;
    const deep = along ? f.h : f.w;
    // The bellows, their nozzle (the right end) in the fire: the great ones in their frame, else hand bellows.
    let blown = false;
    for (const [n, d] of [[3, -1], [3, 1], [2, -1], [2, 1]].sort((a, b) => b[0] - a[0] || rng() - 0.5)) {
      if (blown || (n === 3 && (deep < 2 || Math.min(k.r.w, k.r.h) < 5))) continue;
      const s = beside(k, f, d < 0 ? -n : 2, n, n === 3 ? 2 : 1);
      if (!s) continue;
      const [ux, uy] = along ? [1, 0] : [0, 1];
      // (towards the fire: along the wall one way or the other)
      const to = k.g.mirrored ? d : -d;
      blown = k.put('bellows', { ...s, a: Math.atan2(uy * to, ux * to) }, n, n === 3 ? 2 : 1, 0, SET + rng.int(0, 1));
    }
    if (!blown) k.place('bellows', 2, 1, { near: mid(f), maxd: 4, v: SET });
    // The anvil in front, a step from the fire: its long side across; the tub at one hand.
    const [ax, ay] = k.cellOf(f, rng.int(0, 1), deep + 1);
    const anvil = k.set('anvil', { x: ax + 0.5, y: ay + 0.5 }, 2, { a: f.a, tilt: 0.2, v: SET + rng.int(0, 2) });
    const tub: Loose = ['quench', SET + rng.int(0, 1)];
    if (anvil) {
      const hand = rng.chance(0.5) ? 1.3 : -1.3;
      k.set(tub[0], { x: mid(anvil).x + (along ? hand : 0), y: mid(anvil).y + (along ? 0 : hand) }, 2, { a: f.a, v: tub[1], ok: (x, y) => Math.hypot(x - anvil.X, y - anvil.Y) < 2.3 }) ?? k.place(tub[0], 1, 1, { near: mid(anvil), maxd: 4, v: tub[1] });
    }
    // Coal in its bin against the wall.
    k.place('coal', 2, 1, { near: mid(f), maxd: 4.5, v: SET + rng.int(0, 1) });
  }
  // The long bench to finish at, by the light; iron as it comes; finished work where people fetch it.
  k.place('workbench', 3, 1, { light: 1.5, use: true, v: SET + rng.int(0, 1) }) ?? k.place('workbench', 2, 1, { light: 1.5, use: true, v: SET + rng.int(0, 2) });
  k.place('side table', 2, 1, { near: from, v: SET + rng.int(0, 2), use: true });
  k.place('tool rack', 2, 1, { ...(f ? { near: mid(f) } : {}), v: SET + rng.int(0, 1), use: true });
  if (k.used() < 0.46) k.place('goods', 2, 1, { corner: 1, v: SET + rng.int(0, 1) });
  if (k.used() < 0.46) k.place('rack', 2, 1, { near: from, v: WEAPONS + rng.int(1, 3), use: true });
  if (k.used() < 0.46) k.place('grindstone', 1, 1, { light: 1, use: true });
  noBareWall(k, [['barrel', 1], ['coal', 1, SET + rng.int(0, 1)], ['crate', 1, 2], ['stores', 2], ['bucket', 1], ['basket', 1, 0], ['barrel', 1]], k.area() >= 24 && Math.min(k.r.w, k.r.h) >= 5 ? 0.56 : 0.47);
}

/** Something in use along every stretch of wall that still has nothing on it, from a list, in its order. */
function noBareWall(k: Kit, list: [kind: string, long: number, v?: number][], most = 0.5) {
  const { r } = k;
  for (const [kind, long, v] of list) {
    if (k.used() > most) return;
    // (one of the big things is enough)
    if (long > 1 && k.added.some((f) => f.t === 'furniture' && f.kind === kind)) continue;
    // (the walls by how much free floor is along them, the barest first)
    const walls = [0, 1, 2, 3].map((side) => {
      const n = side % 2 ? r.h : r.w;
      const free = Array.from({ length: n }, (_, t) => (side === 0 ? [r.x + t, r.y] : side === 2 ? [r.x + t, r.y + r.h - 1] : side === 1 ? [r.x + r.w - 1, r.y + t] : [r.x, r.y + t])).filter(([x, y]) => k.cell(x, y) === FREE).length;
      return { side, free };
    });
    walls.sort((a, b) => b.free - a.free);
    const at = (side: number) => (p: Point) => (side === 0 ? p.y - r.y : side === 2 ? r.y + r.h - p.y : side === 1 ? r.x + r.w - p.x : p.x - r.x) < 0.75;
    for (const { side, free } of walls) if (free >= 2 && k.place(kind, long, 1, { ok: at(side), v, corner: 1, use: long > 1 || kind === 'chest', ...(long === 1 ? { tilt: 0.25 } : {}) })) break;
  }
}

/** The place for a piece `n` long and `deep` deep beside another against the same wall, from `t` along it; null past the room's end. */
function beside(k: Kit, s: Spot, t: number, n: number, deep = 1): Spot | null {
  const [ax, ay] = k.cellOf(s, t, 0);
  const [bx, by] = k.cellOf(s, t + n - 1, deep - 1);
  const X = Math.min(ax, bx);
  const Y = Math.min(ay, by);
  const b = { X, Y, w: Math.abs(bx - ax) + 1, h: Math.abs(by - ay) + 1, a: s.a, side: s.side };
  return k.fits(X, Y, b.w, b.h) ? b : null;
}

function workshop(k: Kit) {
  const { rng, home } = k;
  if (home.type === 'smithy') {
    const bench = k.seated('workbench', 'stool', { v: SET + rng.int(0, 2) });
    k.place('tool rack', 2, 1, { v: SET + rng.int(0, 1), use: true, ...(bench ? { near: mid(bench) } : {}) });
    k.place('goods', 2, 1, { corner: 1.2, v: SET + rng.int(0, 1) });
    return noBareWall(k, [['rack', 2, WEAPONS + rng.int(1, 3)], ['barrel', 1], ['crate', 1, 2], ['stores', 2], ['sack', 1, TIED], ['coal', 1, SET], ['bucket', 1]], 0.48);
  }
  k.seated('workbench', 'stool');
  k.place('tool rack', 1, 1, { corner: 1 });
  if (k.area() >= 15) k.seated('workbench', 'stool');
  k.place('shelf', 2, 1, { v: 0, use: true });
  if (k.used() < 0.38 && rng.chance(0.6)) k.place('grindstone', 1, 1, { use: true });
  k.group(store(k, kept(k), 3), { corner: 1.4 }, 0.45);
}

/**
 * A shop: the counter across it with the keeper's side behind, by the door to the back, shelves on
 * the wall there, and the goods along the walls on the customers' side.
 */
function shopFloor(k: Kit) {
  const { rng, r, home } = k;
  const WARES: Record<string, number> = { general: 0, baker: 2, apothecary: 0, tailor: 1, trader: 1, butcher: 2, cobbler: 3 };
  const wares = 3 * (WARES[home.trade] ?? 0) + rng.int(0, 2);
  const shelfV: Record<string, number[]> = { general: [0, 1, 2], baker: [2, 1], apothecary: [0, 0, 4], tailor: [4, 0], trader: [3, 4, 0], butcher: [2, 1], cobbler: [0, 3] };
  // The counter: across the room from a side wall, two squares off the back wall, a gap at its other end.
  const front = door(k);
  const rows: { cells: [number, number][]; v: number; back: number; a: number }[] = [];
  for (const back of [0, 1, 2, 3]) {
    // (`back`: the wall behind the keeper)
    const across = back % 2 === 0 ? r.w : r.h;
    const deep = back % 2 === 0 ? r.h : r.w;
    if (deep < 5 || across < 3) continue;
    for (const from of [0, 1])
      for (const n of [4, 2]) {
        if (n > across - 1) continue;
        const cells = Array.from({ length: n }, (_, i): [number, number] => {
          const t = from ? across - 1 - i : i;
          return back === 0 ? [r.x + t, r.y + 2] : back === 2 ? [r.x + t, r.y + r.h - 3] : back === 3 ? [r.x + 2, r.y + t] : [r.x + r.w - 3, r.y + t];
        });
        if (!cells.every(([x, y]) => k.cell(x, y) === FREE)) continue;
        const c = { x: cells.reduce((s, q) => s + q[0] + 0.5, 0) / n, y: cells.reduce((s, q) => s + q[1] + 0.5, 0) / n };
        rows.push({ cells, back, a: [0, Math.PI / 2, Math.PI, -Math.PI / 2][back], v: n * 0.8 + (front ? Math.hypot(c.x - front.x, c.y - front.y) * 0.5 : 0) + (back === 2 ? 1 : 0) + rng() });
      }
  }
  rows.sort((a, b) => b.v - a.v);
  let keeper: Point | null = null;
  // (which side of the counter: the keeper's, the customers')
  let behind = (_: Point) => true;
  let before = (_: Point) => true;
  for (const row of rows) {
    for (const [x, y] of row.cells) k.g.mark(x, y, 1, 1, SOLID);
    // (behind it the keeper walks: that stays open)
    const [dx, dy] = [[0, -1], [1, 0], [0, 1], [-1, 0]][row.back];
    const walk = row.cells.map(([x, y]): [number, number] => [x + dx, y + dy]);
    const ok = walk.every(([x, y]) => k.inRoom(x, y) && k.cell(x, y) !== SOLID);
    const was = walk.map(([x, y]) => k.cell(x, y));
    if (ok) for (const [x, y] of walk) k.g.mark(x, y, 1, 1, CLEAR);
    const fine = ok && k.passable();
    for (const [x, y] of row.cells) k.g.mark(x, y, 1, 1, FREE);
    if (!fine) {
      if (ok) walk.forEach(([x, y], i) => k.g.mark(x, y, 1, 1, was[i]));
      continue;
    }
    for (let i = 0; i < row.cells.length; i += 2) {
      const [a, b] = [row.cells[i], row.cells[i + 1]];
      const s = { X: Math.min(a[0], b[0]), Y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]) + 1, h: Math.abs(a[1] - b[1]) + 1, a: row.a, side: row.back };
      k.put('counter', s, 2, 1, 0, wares);
    }
    const m = walk[Math.floor(walk.length / 2)];
    keeper = { x: m[0] + 0.5 + dx, y: m[1] + 0.5 + dy };
    const line = (row.cells[0][0] + 0.5) * dx + (row.cells[0][1] + 0.5) * dy;
    behind = (p) => p.x * dx + p.y * dy > line;
    before = (p) => p.x * dx + p.y * dy < line - 0.4;
    break;
  }
  if (!keeper) {
    const s = k.place('counter', 2, 1, { far: front, use: true, corner: 1, v: wares });
    keeper = s ? mid(s) : middle(k);
  }
  const looks = shelfV[home.trade] ?? [0];
  for (let i = 0; i < 2; i++) k.place('shelf', 2, 1, { near: keeper, ok: behind, v: looks[i % looks.length], use: true });
  if (home.trade === 'baker') k.place('oven', 2, 1, { near: keeper, ok: behind, outer: 3, use: true }) ?? k.place('oven', 2, 1, { outer: 3, use: true });
  if (home.trade === 'cobbler' || home.trade === 'tailor') k.seated('workbench', 'stool');
  // What just came in, half unpacked, and the lantern the shop is closed by.
  const unpacked = UNPACKED[home.trade] ?? UNPACKED.general;
  for (let i = 0; i < (k.area() >= 30 ? 2 : 1); i++) k.place('goods', 2, 1, { ok: i ? behind : before, corner: 1.2, v: unpacked[i % unpacked.length], tilt: 0.06 });
  k.place('lantern', 1, 1, { near: keeper, ok: behind, v: rng.int(0, 1) });
  // The goods on show along the customers' side, a table of them where food is sold.
  const goods = kept(k);
  const wareTable = ON_TABLE[home.trade as keyof typeof ON_TABLE] ?? ON_TABLE.general;
  for (const v of k.area() >= 30 ? [wareTable, home.trade === 'trader' ? ON_TABLE.books : wareTable] : [wareTable]) k.place('side table', 2, 1, { ok: before, v, use: true });
  k.group(goods.slice(0, 3), { ok: before, corner: 1.4 }, 0.46);
  if (k.used() < 0.42) k.place('shelf', 2, 1, { ok: before, v: looks[looks.length - 1], use: true });
  for (let i = 0; i < 2; i++) k.group(rng.shuffle([...goods]).slice(0, 2), { ok: before, corner: 1.4 }, 0.46);
  noBareWall(k, [['stores', 2, stores(k)], [goods[0][0], 1, goods[0][1]], ['chest', 1], ['barrel', 1], ['basket', 1, 2], ['plant pot', 1, SET + rng.int(0, 2)]], 0.52);
  if (k.home.wealth && front && k.area() >= 20) k.rugNear({ x: (front.x + middle(k).x) / 2, y: (front.y + middle(k).y) / 2 }, 3, 2, 2);
}

/** The stones in the middle, grain in at one side, flour out by the door. */
function millFloor(k: Kit) {
  const c = middle(k);
  const all: Spot[] = [];
  for (let Y = k.r.y + 1; Y + 2 <= k.r.y + k.r.h - 1; Y++) for (let X = k.r.x + 1; X + 2 <= k.r.x + k.r.w - 1; X++) all.push({ X, Y, w: 2, h: 2, a: 0, side: -1 });
  all.sort((a, b) => Math.hypot(mid(a).x - c.x, mid(a).y - c.y) - Math.hypot(mid(b).x - c.x, mid(b).y - c.y));
  for (const s of all) if (k.put('millstone', s, 2, 2, 0, SET + k.rng.int(0, 1))) {
    // (room to walk round it: the stones turn)
    for (let y = s.Y - 1; y <= s.Y + 2; y++) for (let x = s.X - 1; x <= s.X + 2; x++) if (k.inRoom(x, y) && k.cell(x, y) === FREE && Math.min(k.r.w, k.r.h) >= 6) k.g.mark(x, y, 1, 1, CLEAR);
    break;
  }
  // (the hoist the grain comes up by, the full sacks stacked by the door for the carts, a corner to mend and to weigh in)
  if (k.area() >= 24) k.place('hoist', 2, 1, { far: door(k), corner: 1, use: true });
  if (k.area() >= 36) k.place('heap', 2, 2, { near: door(k), corner: 1.6, v: SET });
  k.place('stores', 2, 1, { near: door(k), corner: 1.4, v: FLOUR[0] });
  k.group([['sack', SET], ['sack', SET + 1], ['sack', SET + 2]], { far: door(k), corner: 1.6 });
  k.seated('workbench', 'stool', { v: SET + 1 });
  k.place('lantern', 1, 1, { corner: 0.6, v: 1 });
  k.group([['sack', SET + 1], ['sack', SET + 2], ['barrel']], { near: door(k) }, 0.42);
  k.place('stores', 2, 1, { corner: 1.4, v: FLOUR[1] });
  k.group([['basket', 3], ['bucket'], ['farm tools']], {}, 0.4);
  noBareWall(k, [['side table', 2, ON_TABLE.baker], ['sack', 1, SET], ['sack', 1, SET + 1], ['barrel', 1], ['sack', 1, SET + 2], ['sack', 1, 0]], 0.5);
}

// ---------------------------------------------------------------------------
// Beasts
// ---------------------------------------------------------------------------

/**
 * Stalls side by side along a wall: straw, a trough at its head, a half wall between two, and
 * most of them with their horse (or ox); hay and feed by the door. A little shed holds a goat, hay or
 * wood instead.
 */
function stable(k: Kit, room: string) {
  const { rng, r } = k;
  const barn = room === 'barn' || k.home.type === 'farm';
  if (k.area() < 12 || (barn && k.area() < 20)) return shed(k, barn);
  const rows: { side: number; from: number; n: number; v: number }[] = [];
  for (let side = 0; side < 4; side++) {
    const len = side % 2 === 0 ? r.w : r.h;
    const deep = side % 2 === 0 ? r.h : r.w;
    if (deep < 4) continue;
    const spots = k.wallSpots(2, 3).filter((s) => s.side === side && k.fits(s.X, s.Y, s.w, s.h));
    const starts = new Set(spots.map((s) => (side % 2 === 0 ? s.X - r.x : s.Y - r.y)));
    for (const from of starts) {
      let n = 1;
      while (starts.has(from + n * 2) && n < (barn ? 2 : 4)) n++;
      rows.push({ side, from, n, v: n * 3 + (from === 0 || from + n * 2 === len ? 1.2 : 0) + rng() });
    }
  }
  rows.sort((a, b) => b.v - a.v);
  let stalls = 0;
  for (const row of rows) {
    if (stalls && (k.used() > 0.24 || stalls >= 2)) break;
    const ends: number[] = [];
    for (let i = 0; i < row.n; i++) {
      if (stalls && k.used() > 0.34) break;
      const s = k.wallSpots(2, 3).find((q) => q.side === row.side && (row.side % 2 === 0 ? q.X - r.x : q.Y - r.y) === row.from + i * 2);
      if (!s || !k.stand('stall', s, 2, 3, { use: true, v: 0 })) continue;
      stalls++;
      ends.push(row.from + i * 2, row.from + i * 2 + 2);
      dwell(k, s, barn ? 'ox' : rng.chance(0.85) ? 'horse' : 'ox', rng.chance(0.75));
    }
    // (a half wall where two stalls meet, and at the row's open end)
    const len = row.side % 2 === 0 ? r.w : r.h;
    for (const t of new Set(ends)) {
      if (t === 0 || t === len) continue;
      const along = row.side === 0 || row.side === 3 ? 1.5 : (row.side === 2 ? r.h : r.w) - 1.5;
      const at = row.side % 2 === 0 ? { x: r.x + t, y: r.y + along } : { x: r.x + along, y: r.y + t };
      k.add({ t: 'furniture', kind: 'partition', ...at, w: 3, h: 0.2, a: row.side % 2 === 0 ? Math.PI / 2 : 0 });
    }
  }
  if (!stalls) return shed(k, barn);
  // (hay for the week, the barrow the stalls are cleaned out with, a lantern by the door)
  const below = (most = 0.56) => k.used() < most;
  if (k.area() >= 50 && below(0.45)) k.place('hay', 2, 2, { corner: 2, far: door(k), v: SET });
  k.place('lantern', 1, 1, { near: door(k), v: rng.int(0, 1) });
  if (below()) k.place('wheelbarrow', 1, 2, { corner: 0.6, v: SET, tilt: 0.12 });
  k.group([['farm tools'], ['bucket']], { corner: 1.2 }, 0.54);
  if (!barn) for (let i = 0; i < (k.area() >= 40 ? 3 : 1) && below(); i++) k.place('saddle stand', 1, 1, { near: door(k), corner: 0.4, use: true });
  if (below(0.5)) hayrick(k, below(0.4) ? 2 : 1);
  k.group(store(k, [['sack', TIED], ['bucket'], ['barrel'], ['sack', TIED]], 3), { near: door(k) }, 0.54);
  noBareWall(k, [['stores', 2, SET + (barn ? 6 : 1)], ['barrel', 1], ['hay', 2, SET + 1], ['bucket', 1], ['sack', 1, TIED], ['crate', 1, 1]], 0.54);
}

/** A trough at the head of a stall, and the beast in it, on its straw. */
function dwell(k: Kit, s: Spot, beast: string, home: boolean) {
  const n = [{ x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }, { x: 1, y: 0 }][s.side];
  const head = { x: mid(s).x - n.x, y: mid(s).y - n.y };
  // (whole squares: the trough over the head of the straw, the beast on it at its own size, its head to it)
  k.add({ t: 'furniture', kind: 'trough', ...head, w: 2, h: 1, a: s.a });
  if (home) k.add({ t: 'furniture', kind: beast, x: mid(s).x, y: mid(s).y, w: 2, h: 3, a: s.a + Math.PI, s: 0.87 }, k.rng.range(-0.08, 0.08));
}

/** Bales along a wall. */
function hayrick(k: Kit, n: number) {
  let at: Spot | null = null;
  for (let i = 0; i < n; i++) at = k.place('hay', 2, 1, { corner: 1.6, tilt: 0.08, v: SET + k.rng.int(0, 2), ...(at ? { near: mid(at) } : { far: door(k) }) }) ?? at;
}

/** A shed behind a house: a goat or a pig on its straw, hay, or wood and tools. */
function shed(k: Kit, barn: boolean) {
  const { rng } = k;
  const use = barn ? rng.pick(['hay', 'beast', 'tools']) : rng.pick(['hay', 'beast', 'beast', 'tools', 'wood']);
  if (use === 'wood') return woodshed(k);
  if (use === 'beast') {
    const s = k.place('hay', 2, 1, { corner: 1.6, far: door(k) });
    k.place('trough', 2, 1, { use: true });
    if (s) for (let i = rng.int(1, 2); i > 0; i--) k.set(rng.pick(['goat', 'pig', 'sheep']), mid(s), 2.5, { a: rng.pick([0, Math.PI / 2, Math.PI]), tilt: 0.3 });
    k.group([['bucket'], ['farm tools']], { near: door(k) }, 0.45);
    return;
  }
  hayrick(k, use === 'hay' ? 3 : 1);
  if (use === 'tools') k.place('workbench', 2, 1, { use: true });
  if (k.area() >= 12) k.place('stores', 2, 1, { v: SET + 6, use: true });
  k.group(use === 'hay' ? [['farm tools'], ['sack', TIED]] : [['farm tools'], ['bucket'], ['sack', TIED], ['barrel']], { corner: 1.4 }, 0.45);
}

function tackRoom(k: Kit) {
  const { rng } = k;
  for (let i = 0; i < (k.area() >= 20 ? 3 : 2); i++) k.place('saddle stand', 1, 1, { corner: 0.6, use: true });
  k.place('rack', 2, 1, { use: true, v: 0 });
  k.place('lantern', 1, 1, { near: door(k), v: rng.int(0, 1) });
  k.seated('workbench', 'stool', { v: SET + 1 });
  k.group(store(k, [['sack', TIED], ['bucket'], ['sack', TIED], ['barrel']], 3), { corner: 1.4 }, 0.42);
  k.group([['chest'], ['basket', 0], ['farm tools']], { near: door(k) }, 0.42);
  if (k.area() >= 20) hayrick(k, rng.int(1, 2));
  noBareWall(k, [['stores', 2, stores(k)], ['barrel', 1], ['bucket', 1], ['chest', 1], ['sack', 1, TIED]], 0.48);
}

// ---------------------------------------------------------------------------
// Prayer, council, war
// ---------------------------------------------------------------------------

/** The altar at the back of a room, in the middle (in a round end, as far back as it fits), flowers either side of it. */
export function altar(k: Kit) {
  const { r, rng } = k;
  const v = rng.int(0, 3);
  for (let Y = r.y + r.h - 1; Y > r.y + r.h / 2; Y--)
    for (const w of r.w % 2 ? [3, 2] : [2]) {
      const X = r.x + Math.floor((r.w - w) / 2);
      if (!k.stand('altar', { X, Y, w, h: 1, a: Math.PI, side: 2 }, w, 1, { use: true, v })) continue;
      // (tall candles further out, where there's room)
      for (const x of [X - 2, X + w + 1]) if (k.fits(x, Y, 1, 1)) k.put('candle stand', { X: x, Y, w: 1, h: 1, a: 0, side: -1 }, 1, 1);
      for (const x of [X - 1, X + w]) if (k.inRoom(x, Y)) k.put('plant pot', { X: x, Y, w: 1, h: 1, a: 0, side: -1 }, 1, 1, 0, SET + rng.int(0, 2));
      // (a carpet before it, to kneel on)
      const wide = r.w % 2 ? 3 : 4;
      if (r.h >= 4 && r.w >= wide + 2 && r.h <= 6) k.rug(r.x + (r.w - wide) / 2, Y - 2, wide, 2);
      return;
    }
  k.place('altar', 2, 1, { far: door(k), use: true, v });
}

/** An arm of a cross-shaped temple: a side chapel, candles at its far wall, a rug to kneel on, flowers. `way`: the square one comes in by. */
export function chapel(k: Kit, way: [number, number]) {
  const { rng } = k;
  if (k.cell(...way) === FREE) k.g.mark(...way, 1, 1, CLEAR);
  const at = { x: way[0] + 0.5, y: way[1] + 0.5 };
  const s = k.place('side table', 2, 1, { far: at, corner: -2, v: ON_TABLE.candles, use: true });
  if (s) {
    for (const t of [-1, 2]) {
      const [X, Y] = k.cellOf(s, t, 0);
      if (k.fits(X, Y, 1, 1)) k.put('candle stand', { X, Y, w: 1, h: 1, a: 0, side: -1 }, 1, 1);
    }
    const [x, y] = k.cellOf(s, 1, 2);
    k.rugNear({ x, y }, 3, 2, 2);
  }
  noBareWall(k, [['plant pot', 1, SET + rng.int(0, 2)], ['shelf', 2, 4], ['plant pot', 1, SET + rng.int(0, 2)], ['candle stand', 1], ['chest', 1], ['urn', 1, 0]], 0.36);
}

/** The altar at the back, a runner up the aisle, pews in rows either side facing it. */
function nave(k: Kit, apse: boolean) {
  const { r, rng } = k;
  if (!apse) altar(k);
  const inset = Math.min(r.w, r.h) >= 9 ? 2 : r.w >= 7 ? 1 : 0;
  const side = Math.floor((r.w - inset * 2 - 1) / 2);
  const n = Math.min(2, Math.floor(side / 2));
  const long = r.y + r.h - (apse ? 1 : 3);
  // The font stands inside the door, in the middle: everyone comes past it.
  const wide = r.w % 2 ? 1 : 2;
  const mid0 = r.x + (r.w - wide) / 2;
  const font = r.h >= 9 && r.w >= 6 && k.put('font', { X: mid0, Y: r.y + 2, w: wide, h: wide, a: 0, side: -1 }, wide, wide, 0, 2 - wide);
  const from = font ? r.y + 2 + wide : r.y + 2;
  for (let Y = from + 1; Y < long; Y += 2) {
    if (n < 1) for (const X of [r.x, r.x + r.w - 1]) k.seat('stool', X, Y, 0);
    for (let i = 0; i < n; i++) for (const X of [r.x + inset + i * 2, r.x + r.w - inset - 2 - i * 2]) if (k.fits(X, Y, 2, 1)) {
      k.g.mark(X, Y, 2, 1, SEAT);
      k.add({ t: 'furniture', kind: 'pew', x: X + 1, y: Y + 0.5, w: 2, h: 1, a: 0 }, k.tilt(0.4, 0.04));
    }
  }
  // (one long carpet, from the font or the door to before the altar)
  if (r.h >= 7) k.rug(mid0, from, wide, r.y + r.h - (apse ? 1 : 3) - from);
  const flowers = () => SET + rng.int(0, 2);
  // (either side of the steps up to the altar; candles, bread and flowers brought by whoever comes in)
  for (const X of [r.x + inset, r.x + r.w - 1 - inset]) if (r.h >= 7 && k.fits(X, r.y + r.h - (apse ? 1 : 3), 1, 1)) k.put('candle stand', { X, Y: r.y + r.h - (apse ? 1 : 3), w: 1, h: 1, a: 0, side: -1 }, 1, 1);
  k.place('side table', 2, 1, { near: door(k), v: ON_TABLE.offerings, use: true });
  // (a table of candles in each side aisle, a light and flowers between the windows)
  if (r.w >= 7) for (const side of [r.x, r.x + r.w]) if (k.used() < 0.4) k.place('side table', 2, 1, { ok: (p) => Math.abs(p.x - side) < 0.75 && p.y > r.y + r.h * 0.4, v: ON_TABLE.candles, use: true });
  for (const c of k.corners().slice(0, 3)) if (k.used() < 0.4) k.put('plant pot', { X: c.X, Y: c.Y, w: 1, h: 1, a: c.dy > 0 ? 0 : Math.PI, side: c.dy > 0 ? 0 : 2 }, 1, 1, 0, flowers());
  noBareWall(k, [['shelf', 2, 4], ['candle stand', 1], ['plant pot', 1, flowers()], ['candle stand', 1], ['chest', 1], ['plant pot', 1, flowers()], ['candle stand', 1], ['urn', 1, 0], ['plant pot', 1, flowers()], ['candle stand', 1]], 0.4);
}

/** Pillars in big halls (they block movement), in two lines along the room. */
function pillars(k: Kit, g: Grid) {
  const { r } = k;
  if (Math.min(r.w, r.h) < 9 || Math.max(r.w, r.h) < 7) return;
  const long = r.h >= r.w;
  const len = long ? r.h : r.w;
  for (let t = 2; t <= len - 3; t += 3) {
    for (const s of [1, (long ? r.w : r.h) - 2]) {
      const X = long ? r.x + s : r.x + t;
      const Y = long ? r.y + t : r.y + s;
      if (g.cellAt(X, Y) !== FREE) continue;
      g.mark(X, Y, 1, 1, SOLID);
      if (!k.passable()) {
        g.mark(X, Y, 1, 1, FREE);
        continue;
      }
      g.column(X, Y);
    }
  }
}

/** Where a village meets or a lord dines: the high seat at the end, long tables with benches, a great fire. */
function greatHall(k: Kit) {
  const { rng, home, r } = k;
  const h = fire(k);
  if (home.type === 'keep' || rng.chance(0.4)) {
    const s = k.place('throne', 1, 1, { far: door(k), use: true, corner: -2, v: rng.int(0, 2) });
    if (s) k.rugNear({ x: s.X + 0.5 + [0, -2, 0, 2][s.side], y: s.Y + 0.5 + [2, 0, -2, 0][s.side] }, 3, 2, 2);
  }
  const tables = Math.max(1, Math.min(4, Math.round(k.area() / 26)));
  for (let i = 0; i < tables && k.used() < 0.36; i++) k.tableSet({ kind: 'long table', sizes: Math.min(r.w, r.h) >= 5 ? [[3, 1]] : [], n: 6, seat: rng.chance(0.7) ? 'bench' : 'chair', least: 4 }) ?? k.tableSet({ sizes: [[2, 1]], n: 4, seat: 'chair', v: rng.pick(LAID) });
  k.place('cupboard', 2, 1, { v: SET + rng.int(0, 3), use: true });
  if (home.type === 'keep') for (let i = 0; i < 2; i++) k.place('rack', 2, 1, { v: WEAPONS + rng.int(0, 3), use: true });
  else k.place('shelf', 2, 1, { v: 3, use: true });
  k.group([['urn', 0]], { corner: 2 }, 0.4);
  k.group(store(k, [['barrel'], ['chest'], ['keg']], 2), { near: door(k), corner: 1.6 }, 0.4);
  // (a map of the land where it is ruled, the books where it is run; armour that was somebody's)
  noBareWall(k, [['side table', 2, home.type === 'keep' ? ON_TABLE.map : ON_TABLE.books], ['armor stand', 1], ['candle stand', 1], ['stores', 2, stores(k)], ['armor stand', 1], ['candle stand', 1], ['chest', 1], ['plant pot', 1]], 0.46);
  pet(k, h);
}

/** Books, papers and a desk by the window; a big one has shelves out in rows of reading. */
function study(k: Kit, room: string) {
  const { rng } = k;
  k.seated('desk', 'chair', { v: rng.int(0, 2) });
  const shelves = room === 'library' ? Math.max(2, Math.floor(k.area() / 6)) : 2;
  for (let i = 0; i < shelves && k.used() < 0.42; i++) k.place('shelf', 2, 1, { v: rng.pick([0, 3, 4]), use: true, corner: 1 });
  if (room === 'library' && k.area() >= 20) k.seated('desk', 'chair', { v: rng.int(0, 2) });
  if (k.used() < 0.4) k.place('chest', 1, 1, { use: true, corner: 1.2 });
  if (k.area() >= 12 && k.used() < 0.36) k.set('armchair', middle(k), 4, { a: rng.pick([0, Math.PI]), under: true, ok: (x, y) => (y === k.r.y || y === k.r.y + k.r.h - 1) && k.cell(x, y) === FREE });
  if (k.area() >= 12) k.rugNear(middle(k), k.area() >= 20 ? 3 : 2, 2, 3);
  k.group(store(k, [['goods', 0], ['urn', 0], ['plant pot']], 2), { corner: 1.4 }, 0.4);
  noBareWall(k, [['side table', 2, ON_TABLE.books], ['cupboard', 2, SET + 6], ['chest', 1], ['candle stand', 1], ['plant pot', 1]], 0.46);
}

/** A library of the arts: shelves all round, tomes open on the tables, an orb to study by. */
function stacks(k: Kit) {
  const { rng } = k;
  k.seated('desk', 'chair', { v: rng.int(0, 2) });
  for (let i = 0; i < Math.floor(k.area() / 7) && k.used() < 0.38; i++) k.place('bookshelf', 2, 1, { v: rng.int(0, 2), use: true, corner: 1 });
  k.place('side table', 2, 1, { v: ON_TABLE.books, use: true, light: 1 });
  k.place('orb', 1, 1, { use: true });
  k.rugNear(middle(k), 3, 2, 3);
  noBareWall(k, [['bookshelf', 2, 0], ['side table', 2, ON_TABLE.books], ['candle stand', 1], ['bookshelf', 2, 1], ['orb', 1], ['chest', 1]], 0.5);
}

/** The back room: a circle drawn on the floor, candles round it, tomes and orbs by the walls. */
function circleRoom(k: Kit) {
  const { r } = k;
  const n = Math.max(2, Math.min(3, r.w - 2, r.h - 2));
  const X = r.x + Math.floor((r.w - n) / 2);
  const Y = r.y + Math.floor((r.h - n) / 2);
  k.g.mark(X, Y, n, n, CLEAR);
  k.add({ t: 'furniture', kind: 'magic circle', x: X + n / 2, y: Y + n / 2, w: n, h: n, a: 0 });
  noBareWall(k, [['candle stand', 1], ['bookshelf', 2, 1], ['orb', 1], ['candle stand', 1], ['side table', 2, ON_TABLE.books], ['candle stand', 1], ['orb', 1]], 0.62);
}

/** Where the players play: a platform against a wall, instruments beside it. */
function stage(k: Kit) {
  const at = k.place('stage', 4, 3, { corner: 1 }) ?? k.place('stage', 3, 2, { corner: 1 }) ?? k.place('stage', 2, 2, { corner: 1 });
  if (!at) return;
  // (the instruments stand on the stage itself, so there is always room for them)
  for (const [kind, w, x, y] of [['harp', 2, 1, 0.5], ['lute', 1, 0.5, at.h - 0.5], ['drum', 1, at.w - 0.5, at.h - 0.5]] as const)
    k.add({ t: 'furniture', kind, x: at.X + x, y: at.Y + y, w, h: 1, a: at.a });
}

/** The inn's back room: a table for cards behind a shut door, and what came in the back way. */
function backParlour(k: Kit) {
  k.tableSet({ sizes: [[2, 2], [2, 1]], n: 4, seat: 'chair' });
  noBareWall(k, [['chest', 1], ['candle stand', 1], ['keg', 1], ['crate', 1], ['chest', 1], ['barrel', 1]], 0.46);
}

/** The watch: a table for dice, weapons on the wall, a cot, a barrel of water. */
function guardRoom(k: Kit) {
  const { rng } = k;
  k.place('rack', 2, 1, { near: door(k), v: WEAPONS + rng.int(0, 3), use: true });
  if (k.area() >= 16) fire(k);
  k.tableSet({ sizes: [[2, 1], [1, 1]], n: 3, seat: 'stool', v: rng.pick(BARE) });
  if (k.used() < 0.36) sleep(k, { chest: 0.8, bunk: true });
  k.group(store(k, [['barrel'], ['sack', TIED], ['crate']], 2), { corner: 1.4 }, 0.44);
  noBareWall(k, [['armor stand', 1], ['stores', 2, SET + 7], ['side table', 2, ON_TABLE.map], ['chest', 1], ['bucket', 1], ['barrel', 1]], k.area() >= 24 ? 0.54 : 0.44);
}

function armoury(k: Kit) {
  const { rng } = k;
  for (let i = 0; i < 4 && k.used() < (k.area() >= 24 ? 0.36 : 0.24); i++) k.place('rack', 2, 1, { v: WEAPONS + ((i + rng.int(0, 1)) % 4), use: true });
  for (let i = 0; i < (k.area() >= 24 ? 2 : 1); i++) k.place('armor stand', 1, 1, { use: true });
  k.place('workbench', 2, 1, { light: 1.5, use: true, v: SET + rng.int(0, 2) });
  if (k.used() < 0.4) k.place('grindstone', 1, 1, { use: true });
  k.group([['crate', 2], ['chest'], ['barrel']], { corner: 1.6 }, k.area() >= 24 ? 0.45 : 0.4);
  noBareWall(k, [['side table', 2, SET + rng.int(0, 2)], ['armor stand', 1], ['stores', 2, SET + 7], ['barrel', 1], ['chest', 1]], k.area() >= 24 ? 0.46 : 0.4);
}

/** The room in a corner tower, by whose tower it is; its stairs wind up in the far corner. */
function towerRoom(k: Kit) {
  const { rng, home } = k;
  if (home.type === 'keep') return armoury(k);
  if (home.type === 'temple') {
    k.seated('desk', 'stool');
    k.place('shelf', 2, 1, { v: 4, use: true });
    return void k.group([['chest'], ['urn', 1], ['basket', 3]], { corner: 1.6 }, 0.42);
  }
  if (rng.chance(0.5)) return study(k, 'study');
  k.place('shelf', 2, 1, { v: 0, use: true });
  k.place('stores', 2, 1, { corner: 1.4, v: stores(k) });
  k.group(store(k, [['chest'], ['barrel'], ['crate']], 3), { corner: 1.4 }, 0.42);
}

function vestry(k: Kit) {
  k.seated('desk', 'chair', { v: 1 });
  k.place('shelf', 2, 1, { v: 4, use: true });
  k.place('cupboard', 2, 1, { v: SET + 7, use: true });
  k.group([['chest'], ['urn', 1], ['basket', 3]], { corner: 1.6 }, 0.42);
  noBareWall(k, [['side table', 2, ON_TABLE.offerings], ['chest', 1], ['candle stand', 1], ['plant pot', 1]], 0.46);
}

/** The head of the stairs: a chest, flowers, somewhere to sit. */
function landing(k: Kit) {
  const { rng } = k;
  k.place('chest', 1, 1, { use: true, corner: 1.4 });
  if (k.area() >= 9) k.place('shelf', 2, 1, { v: rng.pick([1, 3, 4]), use: true });
  k.group([['urn', 0], ['basket', 3]], { corner: 1.6 }, 0.34);
  if (k.area() >= 16) k.tableSet({ sizes: [[1, 1]], n: 2, seat: 'chair' });
  if (k.area() >= 12 && k.home.wealth) k.rugNear(middle(k), 3, 2, 3);
  noBareWall(k, [['side table', 2, ON_TABLE.books], ['plant pot', 1], ['chest', 1], ['basket', 1, 3]], 0.4);
}

function gallery(k: Kit) {
  const { rng } = k;
  landing(k);
  if (k.area() >= 30) for (let i = 0; i < 2; i++) k.tableSet({ sizes: [[2, 1]], n: 4, seat: 'chair', v: rng.pick(LAID) });
  k.place('shelf', 2, 1, { v: 3, use: true });
  k.place('cupboard', 2, 1, { v: SET + rng.int(0, 7), use: true });
}

function loft(k: Kit) {
  k.place('stores', 2, 1, { corner: 1.6, v: stores(k) });
  k.place('shelf', 2, 1, { v: 0, use: true });
  if (k.home.type === 'mill') k.group([['sack', TIED], ['sack', TIED], ['sack', TIED]], { corner: 1.6 });
  k.group(store(k, [['chest'], ['crate'], ['basket', 3], ['sack', TIED]], 4), { corner: 1.4 }, 0.36);
}

function hayloft(k: Kit) {
  hayrick(k, Math.max(3, Math.min(7, Math.round(k.area() / 7))));
  k.group([['farm tools'], ['sack', TIED], ['basket', 3]], { near: door(k) }, 0.4);
}

/** The top of a tower: a brazier's worth of wood, arrows, a stool, somewhere out of the wind. */
function lookout(k: Kit) {
  const { rng } = k;
  k.place('rack', 2, 1, { v: WEAPONS + rng.int(0, 3), use: true });
  k.tableSet({ sizes: [[1, 1]], n: 2, seat: 'stool' });
  k.place('firewood', 2, 1, { corner: 1.4 });
  k.group([['barrel'], ['chest'], ['sack', TIED]], { corner: 1.4 }, 0.42);
  noBareWall(k, [['side table', 2, ON_TABLE.map], ['armor stand', 1], ['stores', 2, SET + 7], ['bucket', 1]], 0.44);
}

/** What fell in, and what was left behind. */
function ruin(k: Kit, room: string) {
  const { rng } = k;
  for (let i = room === 'ruined room' ? 1 : 2; i > 0; i--) {
    const at = { x: rng.range(k.r.x + 1, k.r.x + k.r.w - 1), y: rng.range(k.r.y + 1, k.r.y + k.r.h - 1) };
    const all: Spot[] = [];
    for (let Y = k.r.y; Y + 2 <= k.r.y + k.r.h; Y++) for (let X = k.r.x; X + 2 <= k.r.x + k.r.w; X++) if (k.fits(X, Y, 2, 2)) all.push({ X, Y, w: 2, h: 2, a: 0, side: -1 });
    all.sort((a, b) => Math.hypot(mid(a).x - at.x, mid(a).y - at.y) - Math.hypot(mid(b).x - at.x, mid(b).y - at.y));
    for (const s of all) if (k.put('rubble', s, 2, 2, rng.range(-0.4, 0.4))) break;
  }
  if (room === 'ruined room') k.tableSet({ sizes: [[2, 1]], n: 1, seat: 'chair', v: rng.pick(BARE) });
  k.group(store(k, [['barrel'], ['crate'], ['chest'], ['pottery']], 2), { corner: 1.4 }, 0.4);
}

// ---------------------------------------------------------------------------

/** Furnishes one room by what it's for. */
export function furnishRoom(k: Kit, g: Grid, room: string, o: { apse: boolean }) {
  fillRoom(k, g, room, o);
  k.layRugs();
}

function fillRoom(k: Kit, g: Grid, room: string, o: { apse: boolean }) {
  switch (room) {
    case 'common room':
      if (k.home.school) stage(k);
      return commonRoom(k);
    case 'back room':
      return backParlour(k);
    case 'nave':
      pillars(k, g);
      return nave(k, o.apse);
    case 'great hall':
      pillars(k, g);
      return greatHall(k);
    case 'kitchen':
      return kitchen(k);
    case 'storeroom':
    case 'pantry':
      return storeroom(k, room);
    case 'bedroom':
    case 'guest room':
    case "innkeeper's room":
    case "lord's chamber":
    case 'barracks':
      return bedroom(k, room);
    case 'main room':
      return livingRoom(k);
    case 'living room':
      return backRoom(k);
    case 'forge':
      return forge(k);
    case 'workshop':
      return workshop(k);
    case 'shop floor':
      return shopFloor(k);
    case 'woodshed':
      return woodshed(k);
    case 'barn':
    case 'stable':
      return stable(k, room);
    case 'tack room':
      return tackRoom(k);
    case 'mill floor':
      return millFloor(k);
    case 'library':
      return k.home.type === 'library' ? stacks(k) : study(k, room);
    case 'circle room':
      return circleRoom(k);
    case 'office':
    case 'study':
      return study(k, room);
    case 'vestry':
      return vestry(k);
    case 'guard room':
      return guardRoom(k);
    case 'armoury':
      return armoury(k);
    case 'tower room':
      return towerRoom(k);
    case 'landing':
      return landing(k);
    case 'gallery':
      return gallery(k);
    case 'loft':
      return loft(k);
    case 'hayloft':
      return hayloft(k);
    case 'lookout':
      return lookout(k);
    case 'ruined room':
    case 'collapsed room':
      return ruin(k, room);
  }
}

/**
 * A bay or round end, by the room it opens off: a table in the light, somewhere to sit and read, a
 * bed's worth of quiet; goods on show in a shop. `k` holds only the bay's own squares.
 */
export function furnishBay(k: Kit, room: string) {
  fillBay(k, room);
  k.layRugs();
}

function fillBay(k: Kit, room: string) {
  const { rng } = k;
  const free: Box[] = [];
  for (let y = k.r.y; y < k.r.y + k.r.h; y++) for (let x = k.r.x; x < k.r.x + k.r.w; x++) if (k.cell(x, y) === FREE) free.push({ x, y, w: 1, h: 1 });
  if (!free.length) return;
  const c = { x: free.reduce((s, q) => s + q.x + 0.5, 0) / free.length, y: free.reduce((s, q) => s + q.y + 0.5, 0) / free.length };
  // (what stands in it goes to its far wall, out of the way in)
  const way = k.doors[0];
  free.sort((a, b) => Math.hypot(b.x + 0.5 - way.x, b.y + 0.5 - way.y) - Math.hypot(a.x + 0.5 - way.x, a.y + 0.5 - way.y));
  if (room === 'shop floor' || room === 'storeroom' || room === 'barn') {
    let n = 0;
    for (const [kind, v] of kept(k)) if (n < Math.ceil(free.length * 0.4) && k.set(kind, free[n], 9, { v, tilt: 0.3 })) n++;
    return;
  }
  if (free.length >= 6) k.rugNear(c, free.length >= 12 ? 3 : 2, 2, 2);
  const sets: [number, number][] = free.length >= 6 ? [[2, 1], [1, 1]] : [[1, 1]];
  const sleeping = room === 'bedroom' || room === 'guest room';
  // (small things each up against what stands there already)
  const leaning = (x: number, y: number) => k.added.some((f) => f.t === 'furniture' && !/chair|stool|bench/.test(f.kind) && Math.hypot(f.x - x - 0.5, f.y - y - 0.5) < 1.1);
  if (free.length >= 3 && !sleeping && k.tableSet({ sizes: sets, n: rng.int(2, 4), seat: 'chair', near: c, v: rng.pick(LAID), wall: true, least: 2 })) {
    k.set('urn', free[0], 2, { ok: leaning });
    return;
  }
  if (k.home.type === 'house' && free.length >= 5) {
    // (a corner to sit in: a chair turned to a little table with its candle, work beside it, things kept by the wall)
    const stand = k.set('nightstand', free[0], 9, { a: Math.atan2(free[0].x + 0.5 - way.x, way.y - free[0].y - 0.5) });
    if (stand) k.set('armchair', mid(stand), 1.5, { under: true, a: rng.pick([0, Math.PI / 2, Math.PI, -Math.PI / 2]) });
    for (const kind of rng.shuffle(['urn', 'plant pot', 'basket']).slice(0, free.length >= 9 ? 3 : 2)) k.set(kind, free[1], 1.6, { tilt: 0.2, ok: leaning });
    return;
  }
  k.set('armchair', c, 3, { a: Math.atan2(c.x - k.r.x - k.r.w / 2, 0) || 0, under: true });
  if (free.length >= 6) k.set(rng.pick(['urn', 'plant pot']), free[0], 2, { ok: leaning });
  if (free.length >= 5) k.set(rng.pick(['chest', 'basket']), free[1], 2, { ok: leaning });
}
