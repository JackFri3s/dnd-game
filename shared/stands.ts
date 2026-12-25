// People in a village: where they would naturally stand (behind a stall, at a door, by the well,
// at the inn, at work in a yard), townsfolk put on some of those spots, and a check that every
// thing standing about outdoors has a reason to be where it is. Works on a finished village's
// features, after shared/generate.ts has laid it out (its own rng, so the layout never changes
// with it). The stands are kept on the place (Place.stands) for NPCs later.
import { dist, type Point } from './geometry.ts';
import type { Entrance, Feature, Stand, StandWhy } from './places.ts';
import { inBuilding } from './places.ts';
import type { Rng } from './random.ts';
import { inRampart } from './rampart.ts';
import { distToSegment, pointInPoly, r2, hull, partOutline } from './shapes.ts';

type Building = Extract<Feature, { t: 'building' }>;
type Furniture = Extract<Feature, { t: 'furniture' }>;

const STALLS = new Set(['market stall', 'small stall', 'stall']);
/** Things people work at (a stand beside each, facing it). */
const WORK = new Set(['firewood', 'anvil', 'forge', 'grindstone', 'workbench', 'coop', 'trough', 'water butt', 'beehive', 'clothes line', 'hay', 'fishing net', 'milk churn', 'wheelbarrow', 'rack']);
/** Small loose things that may be drawn a little bigger or smaller. */
const CLUTTER = new Set(['sack', 'crate', 'barrel', 'basket', 'pottery', 'goods', 'bucket', 'plant pot', 'fish basket', 'milk churn', 'urn', 'beehive', 'hay']);
const ANIMALS = new Set(['chicken', 'cat', 'dog', 'goat', 'pig', 'sheep', 'horse', 'ox']);
const CARTS = new Set(['wagon', 'handcart', 'farm cart']);
const BY_ROAD = new Set(['sign', 'lamp post', 'sign board', 'scarecrow']);

const polyDist = (p: Point, pts: Point[], closed: boolean) => {
  let best = Infinity;
  const n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) best = Math.min(best, distToSegment(p, pts[i], pts[(i + 1) % pts.length]));
  return best;
};

/** A quick lookup of things by where they are (cells 4 squares across). */
class Near<T extends Point> {
  private cells = new Map<number, T[]>();
  constructor(items: T[]) {
    for (const it of items) {
      const k = Math.floor(it.x / 4) * 4099 + Math.floor(it.y / 4);
      const list = this.cells.get(k);
      if (list) list.push(it);
      else this.cells.set(k, [it]);
    }
  }
  within(p: Point, r: number): T[] {
    const out: T[] = [];
    for (let x = Math.floor((p.x - r) / 4); x <= Math.floor((p.x + r) / 4); x++)
      for (let y = Math.floor((p.y - r) / 4); y <= Math.floor((p.y + r) / 4); y++) for (const it of this.cells.get(x * 4099 + y) ?? []) if (dist(it, p) <= r) out.push(it);
    return out;
  }
}

/** What's where in a village, for the stands and the check. */
function survey(features: Feature[], entrances: Entrance[]) {
  const buildings = features.filter((f): f is Building => f.t === 'building');
  const bNear = new Near(buildings.map((b) => ({ ...centreOf(b.poly), b, r: Math.max(...b.poly.map((q) => dist(q, centreOf(b.poly)))) + 4 })));
  const inAny = (p: Point) => bNear.within(p, 16).some((x) => inBuilding(x.b, p));
  const furniture = features.filter((f): f is Furniture => f.t === 'furniture');
  const outdoors = furniture.filter((f) => !inAny(f));
  const things = new Near(outdoors);
  const roads = features.filter((f): f is Extract<Feature, { t: 'road' }> => f.t === 'road');
  const fences = features.filter((f): f is Extract<Feature, { t: 'fence' }> => f.t === 'fence');
  const fields = features.filter((f): f is Extract<Feature, { t: 'field' }> => f.t === 'field');
  const walled = (p: Point) => inRampart(features, p);
  const wells = features.filter((f): f is Extract<Feature, { t: 'well' }> => f.t === 'well');
  const water = features.filter((f): f is Extract<Feature, { t: 'water' }> => f.t === 'water');
  const squares = features.filter((f): f is Extract<Feature, { t: 'square' }> => f.t === 'square');
  const doors = entrances.filter((e) => e.kind === 'building');
  const doorNear = new Near(doors.map((e) => ({ x: e.x, y: e.y, e })));
  // (fenced yards and pens: the ground each building's fences run round)
  const byBid = new Map<string, Point[]>();
  for (const f of fences) if (f.bid && !f.stone) byBid.set(f.bid, [...(byBid.get(f.bid) ?? []), ...f.pts]);
  const yards = [...byBid.values()].map(hull).filter((q) => q.length >= 3);
  const inYard = (p: Point) => yards.some((q) => pointInPoly(p, q));
  // (its wings too, not only its main part)
  const shapes = new Map(buildings.map((b) => [b, b.parts?.length ? b.parts.map((q) => partOutline(q)) : [b.poly]]));
  const nearBuilding = (p: Point, r: number) => bNear.within(p, r + 16).some((x) => shapes.get(x.b)!.some((q) => polyDist(p, q, true) < r) || inBuilding(x.b, p));
  return { buildings, bNear, inAny, furniture, outdoors, things, roads, fences, fields, wells, water, squares, doors, doorNear, nearBuilding, inYard, walled };
}

function centreOf(poly: Point[]): Point {
  let x = 0;
  let y = 0;
  for (const p of poly) {
    x += p.x;
    y += p.y;
  }
  return { x: x / poly.length, y: y / poly.length };
}

/** Whether someone could stand at p: on open ground, not in a building, a thing, a field, a fence, the well or a road. */
function standable(s: ReturnType<typeof survey>, p: Point, size: { w: number; h: number }) {
  if (p.x < 1 || p.y < 1 || p.x > size.w - 1 || p.y > size.h - 1) return false;
  if (s.nearBuilding(p, 0.62) || s.walled(p)) return false;
  // (never in a doorway)
  if (s.doorNear.within(p, 1.35).length) return false;
  if (s.things.within(p, 2.6).some((f) => Math.abs((p.x - f.x) * Math.cos(f.a) + (p.y - f.y) * Math.sin(f.a)) < f.w / 2 + 0.65 && Math.abs(-(p.x - f.x) * Math.sin(f.a) + (p.y - f.y) * Math.cos(f.a)) < f.h / 2 + 0.65)) return false;
  // (people may stand on a footpath, never in a street or the cart lane)
  if (s.roads.some((r) => r.w >= 2 && polyDist(p, r.pts, false) < r.w / 2 + 0.3)) return false;
  if (s.fields.some((f) => pointInPoly(p, f.poly))) return false;
  if (s.fences.some((f) => polyDist(p, f.pts, false) < 0.45)) return false;
  if (s.wells.some((w) => dist(p, w) < 1.2)) return false;
  if (s.water.some((w) => polyDist(p, w.pts, false) < w.w / 2 + 0.6)) return false;
  return true;
}

/** The spots where people would stand in a finished village. */
export function findStands(rng: Rng, features: Feature[], entrances: Entrance[], size: { w: number; h: number }): Stand[] {
  const s = survey(features, entrances);
  const out: Stand[] = [];
  const add = (p: Point, look: Point, why: StandWhy, bid?: string) => {
    if (!standable(s, p, size) || out.some((o) => dist(o, p) < 0.95)) return false;
    out.push({ x: r2(p.x), y: r2(p.y), a: r2(Math.atan2(look.y - p.y, look.x - p.x)), why, ...(bid ? { bid } : {}) });
    return true;
  };
  // Behind each stall and in front of it: the stallholder and a customer.
  for (const f of s.outdoors) {
    if (!STALLS.has(f.kind)) continue;
    const u = { x: Math.cos(f.a), y: Math.sin(f.a) };
    const n = { x: -u.y, y: u.x };
    const at = (k: number, v: Point, r: number) => ({ x: f.x + v.x * k * r, y: f.y + v.y * k * r });
    let put = 0;
    const tries = rng.shuffle([[1, n, f.h / 2 + 0.6], [-1, n, f.h / 2 + 0.6], [1, u, f.w / 2 + 0.6], [-1, u, f.w / 2 + 0.6]] as [number, Point, number][]);
    // (a little further out if the nearest spots are taken)
    for (const [k, v, r] of [...tries, ...tries.map(([k, v, r]) => [k, v, r + 0.5] as [number, Point, number])]) if (put < 2 && add(at(k, v, r), f, 'stall', f.bid)) put++;
  }
  // At the doors (a step out and to one side, so the doorway stays clear); two at the inn.
  const atDoors = (step: number, beside: number) => {
    for (const e of s.doors) {
      const b = s.bNear.within(e, 20).find((x) => polyDist(e, x.b.poly, true) < 1.6)?.b;
      if (!b || b.type === 'stable' || b.ruined) continue;
      const c = centreOf(b.poly);
      const d = dist(e, c) || 1;
      const o = { x: (e.x - c.x) / d, y: (e.y - c.y) / d };
      const side = { x: -o.y, y: o.x };
      const inn = b.type === 'inn';
      let put = 0;
      for (const sd of rng.shuffle([1, -1]))
        if (put < (inn ? 2 : 1)) {
          const p = { x: e.x + o.x * step + side.x * sd * beside, y: e.y + o.y * step + side.y * sd * beside };
          if (add(p, { x: p.x + o.x, y: p.y + o.y }, inn ? 'inn' : 'door', b.id)) put++;
        }
    }
  };
  atDoors(0.9, 1.15);
  // (in a cramped village with something beside every door: a little further off)
  for (const [step, beside] of [[2, 1.5], [0.9, 2.3], [2.8, 0.8], [1.6, 3]]) if (!out.some((o) => o.why === 'door')) atDoors(step, beside);
  // Round the well.
  for (const w of s.wells) {
    const a0 = rng.range(0, Math.PI * 2);
    let put = 0;
    for (let k = 0; k < 24 && put < 3; k++) {
      const a = a0 + (k / 8) * Math.PI * 2 + Math.floor(k / 8) * 0.4;
      const r = [1.7, 2.3, 2.9][Math.floor(k / 8)];
      if (add({ x: w.x + Math.cos(a) * r, y: w.y + Math.sin(a) * r }, w, 'well')) put++;
    }
  }
  // At work in the yards: beside the woodpile, the coop, the trough, the washing line, the anvil...
  for (const f of s.outdoors) {
    if (!WORK.has(f.kind)) continue;
    const a0 = rng.int(0, 3);
    for (let k = 0; k < 4; k++) {
      const a = f.a + ((a0 + k) * Math.PI) / 2;
      const r = ((a0 + k) % 2 === 0 ? f.w : f.h) / 2 + 0.6;
      if (add({ x: f.x + Math.cos(a) * r, y: f.y + Math.sin(a) * r }, f, 'work', f.bid)) break;
    }
  }
  // And a few out on the square, between the stalls.
  for (const sq of s.squares) {
    const xs = sq.poly.map((q) => q.x);
    const ys = sq.poly.map((q) => q.y);
    let put = 0;
    for (let k = 0; k < 80 && put < 8; k++) {
      const p = { x: rng.range(Math.min(...xs), Math.max(...xs)), y: rng.range(Math.min(...ys), Math.max(...ys)) };
      if (pointInPoly(p, sq.poly) && add(p, { x: p.x + rng.range(-1, 1), y: p.y + rng.range(-1, 1) }, 'square')) put++;
    }
  }
  return out;
}

/** Townsfolk on some of the stands: at most stalls, by the well, at the inn, now and then at a door or at work. */
export function placeFolk(rng: Rng, stands: Stand[]): Feature[] {
  const share: Record<StandWhy, number> = { stall: 0.5, well: 0.5, inn: 0.6, door: 0.3, work: 0.2, square: 0.4 };
  const out: Feature[] = [];
  for (const st of stands) if (rng.chance(share[st.why])) out.push({ t: 'furniture', kind: 'townsfolk', x: st.x, y: st.y, w: 1, h: 1, a: st.a, bid: st.bid ?? 'folk' });
  // (never an empty village: a few more at the well, the stalls and the inn first)
  const rank: Record<StandWhy, number> = { well: 0, stall: 1, inn: 2, square: 3, door: 4, work: 5 };
  for (const st of [...stands].sort((a, b) => rank[a.why] - rank[b.why])) {
    if (out.length >= Math.min(4, stands.length)) break;
    if (out.some((f) => f.t === 'furniture' && f.x === st.x && f.y === st.y)) continue;
    out.push({ t: 'furniture', kind: 'townsfolk', x: st.x, y: st.y, w: 1, h: 1, a: st.a, bid: st.bid ?? 'folk' });
  }
  return out;
}

/**
 * Things of a kind side by side get different pictures (v), and small loose things a slightly
 * different size (s), so a heap never looks stamped out. What a room chose itself (its laid table,
 * its shelf of plates: shared/rooms.ts) stays.
 */
export function varyLooks(rng: Rng, features: Feature[]) {
  const furniture = features.filter((f): f is Furniture => f.t === 'furniture');
  const near = new Near(furniture);
  const done = new Set<Furniture>();
  // (outdoors first: what stands in a house never changes the look of what is outside)
  const houses = new Map(features.flatMap((f) => (f.t === 'building' && f.id ? [[f.id, f] as const] : [])));
  const indoors = new Set(furniture.filter((f) => f.bid && houses.has(f.bid) && inBuilding(houses.get(f.bid)!, f)));
  for (const f of [...furniture.filter((f) => !indoors.has(f)), ...indoors]) {
    const others = near.within(f, 2.6).filter((o) => o !== f && o.kind === f.kind && done.has(o));
    // (the art has 2 to 6 pictures of a kind: v is taken modulo that, so choose one that differs
    // from the neighbours' for most counts)
    let best = rng.int(0, 11);
    if (others.length) {
      let worst = Infinity;
      const start = best;
      for (let k = 0; k < 12; k++) {
        const v = (start + k) % 12;
        const clash = others.reduce((a, o) => a + [2, 3, 4].filter((n) => (o.v ?? 0) % n === v % n).length, 0);
        if (clash < worst) [worst, best] = [clash, v];
      }
    }
    f.v ??= best;
    // (and never turned exactly alike)
    if (f.w === 1 && f.h === 1 && others.some((o) => Math.abs(o.a - f.a) < 0.05)) f.a = r2(f.a + (rng.chance(0.5) ? 1 : -1) * rng.range(0.12, 0.25));
    done.add(f);
    if (CLUTTER.has(f.kind) && f.w === 1 && f.h === 1) {
      const sc = r2(rng.range(0.86, 1.12));
      if (Math.abs(sc - 1) >= 0.03) f.s = sc;
    }
  }
}

export interface PropReason {
  kind: string;
  x: number;
  y: number;
  /** Why it's there (nearest first), or none. */
  why: string[];
  /** Set when its kind is somewhere it makes no sense (a fishing net far from the water...). */
  odd?: string;
}

/**
 * Every thing standing about outdoors in a village, with its reasons for being there: a door, a
 * wall, a stall, the well, a fence (a yard or a pen), a field, the road (signs, carts), or a stand
 * (folk), the market (wares on the square). Things with no reason, or whose kind is out of place, are what to fix.
 */
export function propReasons(features: Feature[], entrances: Entrance[], stands: Stand[] = []): PropReason[] {
  const s = survey(features, entrances);
  const stalls = new Near(s.outdoors.filter((f) => STALLS.has(f.kind)));
  const standNear = new Near(stands);
  const ramparts = features.filter((f): f is Extract<Feature, { t: 'rampart' }> => f.t === 'rampart');
  const out: PropReason[] = [];
  for (const f of s.outdoors) {
    const why: string[] = [];
    if (STALLS.has(f.kind)) why.push('stall');
    if (s.doorNear.within(f, 3.6).length) why.push('door');
    // (a house's, or the one round the place: a shed and stores against it)
    if (s.nearBuilding(f, 1.8) || ramparts.some((r) => r.lines.some((l) => polyDist(f, l, false) < r.thick / 2 + 2.2))) why.push('wall');
    if (stalls.within(f, 3.6).some((o) => o !== f)) why.push('by a stall');
    if (s.wells.some((w) => dist(w, f) < 4.6)) why.push('well');
    if (s.fences.some((x) => polyDist(f, x.pts, false) < 2)) why.push('fence');
    if (s.inYard(f)) why.push('yard');
    if (s.fields.some((x) => pointInPoly(f, x.poly) || polyDist(f, x.poly, true) < 1.6)) why.push('field');
    if ((BY_ROAD.has(f.kind) || CARTS.has(f.kind)) && (s.roads.some((r) => polyDist(f, r.pts, false) < r.w / 2 + 3) || s.squares.some((q) => pointInPoly(f, q.poly)))) why.push('road');
    if (f.kind === 'townsfolk' && standNear.within(f, 0.3).length) why.push('stand');
    // (wares, beasts and carts brought to the market square: the market is their reason)
    if (f.bid === 'sq' && (CLUTTER.has(f.kind) || ANIMALS.has(f.kind) || CARTS.has(f.kind) || f.kind === 'trough') && s.squares.some((q) => pointInPoly(f, q.poly))) why.push('market');
    let odd: string | undefined;
    const has = (k: string) => why.includes(k);
    if (f.kind === 'bucket' && !(has('well') || has('door') || has('fence') || has('yard') || has('by a stall') || s.things.within(f, 3).some((o) => o.kind === 'trough' || o.kind === 'water butt' || o.kind === 'milk churn'))) odd = 'a bucket with no water near';
    if (f.kind === 'hay' && !(has('fence') || s.buildings.some((b) => (b.type === 'stable' || b.type === 'farm') && polyDist(f, b.poly, true) < 7) || s.things.within(f, 4).some((o) => ANIMALS.has(o.kind) || o.kind === 'trough' || CARTS.has(o.kind)))) odd = 'hay with no animals or barn near';
    if ((f.kind === 'fishing net' || f.kind === 'fish basket') && !(s.water.some((w) => polyDist(f, w.pts, false) < w.w / 2 + 12) || has('by a stall'))) odd = 'fishing gear far from the water';
    if ((f.kind === 'anvil' || f.kind === 'grindstone' || f.kind === 'farm tools') && !(has('wall') || has('door') || has('fence') || has('yard'))) odd = 'tools with no workshop near';
    if (ANIMALS.has(f.kind) && !(has('fence') || has('yard') || has('door') || has('wall') || s.things.within(f, 4).some((o) => o.kind === 'trough' || o.kind === 'coop' || CARTS.has(o.kind)))) odd = 'an animal loose with no yard';
    out.push({ kind: f.kind, x: f.x, y: f.y, why, ...(odd ? { odd } : {}) });
  }
  return out;
}
