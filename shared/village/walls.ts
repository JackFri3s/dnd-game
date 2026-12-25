// The wall round a town or a walled village, planned before anything is built so the rest keeps
// clear of it: gatehouses where the roads go through (each road is led straight through its gate),
// the river's way in and out, straight stretches between them with towers at the bends, and the
// stairs and ladders up. What it is for the rules is in shared/rampart.ts.

import { dist, type Point } from '../geometry.ts';
import { makeRng, type Rng } from '../random.ts';
import { alongside, gateBlocks, gatePoint, rampartSolids, squareKey, squaresOn, strip, wallTemper, wallTops, type Rampart, type Temper } from '../rampart.ts';
import { polysOverlap, simplifyLine } from '../settle.ts';
import { angleDiff, boxOf, distToPolyline, easeCorners, nearestOnLine, onSquare, overlaps, pointInPoly, r2, rect, segmentIntersection, toEdge, walker } from '../shapes.ts';
import { crossings, depthIn, sidesOf, turnsOf, type Side } from './ring.ts';
import type { Roads, Way } from './roads.ts';

/**
 * How a place is walled: a town's stone wall; a city's, thicker, with guard rooms in its
 * gatehouses; a village's logs, with a walk all along or only a few lookouts.
 */
export type Defence = 'town' | 'city' | 'walk' | 'lookouts';

/**
 * Whether a village has a wall, and which: always when the DM's words ask for one, else about one
 * in four, and one in two in dangerous country. The bigger and richer ones have a walk along it.
 */
export function villageDefence(rng: Rng, o: { asked: boolean; text: string; size: 'small' | 'medium' | 'large'; rich: boolean; level: number }): Defence | null {
  const [has, walk] = [rng(), rng()];
  if (/\bunwalled\b|\b(no|without( an?)?|has no|lost its) ([a-z]+ )?(walls?|palisades?)\b/.test(o.text)) return null;
  const danger = o.level >= 8 || /danger|bandit|raid|goblin|orc\b|orcs|gnoll|ogre|monster|undead|beasts|wolves|frontier|wilder|haunted|cursed/.test(o.text);
  if (!o.asked && has >= (danger ? 0.5 : 0.25)) return null;
  return o.rich || o.size === 'large' || (o.size === 'medium' && walk < 0.5) ? 'walk' : 'lookouts';
}

/** What a gate of a stone wall has beside it: how far from its way through the towers stand, how wide they are and how far they stand out. */
const FLANK = { off: 5, w: 6, out: 3 };
/** A city's gate stands as a keep of its own, `deep` squares more to either side of the wall; its towers beside it. */
const GREAT = { off: 7.5, w: 6, out: 4, deep: 2 };
/** The tower on a corner. */
const CORNER = { w: 6.4, out: 3 };
/** One along a side left bare. */
const MIDDLE = { w: 5, out: 2 };

export const BUILT: Record<Defence, { kind: Rampart['kind']; thick: number; high: number; walk: boolean; block: number; room: number }> = {
  // block: a gate's blocks along the wall, either side of its way through; room: how far its
  // middle wants to be from a corner.
  town: { kind: 'stone', thick: 3.5, high: 15, walk: true, block: 1.6, room: 14 },
  city: { kind: 'stone', thick: 4.5, high: 20, walk: true, block: 4.6, room: 15 },
  walk: { kind: 'logs', thick: 2.5, high: 10, walk: true, block: 2, room: 8 },
  lookouts: { kind: 'logs', thick: 0.6, high: 10, walk: false, block: 0.9, room: 7 },
};
/** How far the wall runs on into the gatehouse, so their joint is always closed. */
const TUCK = 0.6;

/** Ground nobody builds on: a line or an outline, and how far round it. */
type Keep = { pts: Point[]; box: number[]; r: number };
/** A way through: on which side of the ring, how far along it (to its middle), how wide, and the space it takes with its towers, to either side. */
type Opening = { side: number; t: number; half: number; w: number; over: 'road' | 'river'; g: Rampart['gates'][number] };

export function planWall(village: Roads) {
  const { ctx, defence, grid, h, ring, river, riverW, roads, town, w } = village;
  if (!defence) return { wall: null as Rampart | null, wallKeep: [] as Keep[], gateYards: [] as GateYard[] };
  const make = BUILT[defence];
  const stone = make.kind === 'stone';
  const city = defence === 'city';
  const sides = sidesOf(ring);
  const starts = sides.map((_, i) => sides.slice(0, i).reduce((t, s) => t + s.len, 0));
  const round = walker([...ring, ring[0]]);
  const T = round.length;
  const at = (s: number) => round.at(((s % T) + T) % T);
  const sideAt = (s: number) => starts.filter((v) => v <= s).length - 1;
  const depth = (p: Point) => depthIn(sides, p);
  /** A point of a side: `t` along it, `q` inwards. */
  const on = (side: number, t: number, q = 0): Point => {
    const s = sides[side];
    return { x: s.a.x + s.u.x * t - s.u.y * q, y: s.a.y + s.u.y * t + s.u.x * q };
  };
  const angle = (side: number) => Math.atan2(sides[side].u.y, sides[side].u.x);
  const halfOf = (wide: number) => (stone ? wide / 2 + (city ? GREAT : FLANK).off + FLANK.w / 2 : wide / 2 + make.block);

  const openings: Opening[] = [];
  const open = (side: number, t: number, wide: number, over: Opening['over']) => {
    const m = on(side, t);
    const o: Opening = {
      side, t, w: wide, over, half: halfOf(wide),
      g: {
        ...m, a: angle(side), w: wide, len: wide + 2 * make.block, d: make.thick + (city && over === 'road' ? GREAT.deep * 2 : 0), over,
        ...(stone ? { jut: 1 } : {}), ...(make.walk ? { top: true } : {}), ...(over === 'road' && defence === 'city' ? { rooms: true } : {}),
      },
    };
    openings.push(o);
    return o;
  };

  // ---- where the river goes through: a stone wall goes on over it, logs stop at its banks ----
  const gaps: { side: number; t: number; half: number }[] = [];
  if (river)
    for (const x of crossings(sides, river)) {
      const wide = Math.ceil((riverW / Math.max(0.5, x.square) + 1.6) / 2) * 2;
      if (openings.some((o) => o.side === x.side && Math.abs(o.t - x.t) < wide * 1.5)) continue;
      if (stone) open(x.side, x.t, wide, 'river');
      else gaps.push({ side: x.side, t: x.t, half: wide / 2 + 0.6 });
    }

  // ---- a gate for every road that leaves: square through the wall, in the middle part of a side ----
  const IN = Math.max(city ? 9 : stone ? 7 : make.walk ? 5.5 : 4, make.thick / 2 + 2.5);
  /** (and inside, on over the wall street and through the yard behind the gate) */
  const DEEP = stone ? (city ? 12.5 : 10.5) : IN;
  const roadGates = () => openings.filter((o) => o.over === 'road');
  const apart = (a: number, b: number) => ((((b - a) % T) + T * 1.5) % T) - T / 2; // (the short way round)
  const gateFor = (r: Way, side0: number, t0: number, inner: Point, spread: number) => {
    const wide = Math.ceil(r.w - 0.2) + 1;
    const half = halfOf(wide);
    const want = starts[side0] + t0;
    const dry = (p: Point) => !river || !river.some((q, i) => i > 0 && !!segmentIntersection(river[i - 1], q, inner, p));
    let best = { cost: Infinity, side: side0, v: t0 };
    sides.forEach((s, side) => {
      const others = [...openings, ...gaps].filter((o) => o.side === side);
      for (let v = wide / 2 + 5; v < s.len - wide / 2 - 5; v += 0.5) {
        const cost = Math.abs(apart(want, starts[side] + v)) + Math.max(0, make.room - Math.min(v, s.len - v)) * 1.2 + (dry(on(side, v, IN)) ? 0 : 50)
          + (clearOf(starts[side] + v) < spread ? 100 : 0) + (askew(s) < 0.02 ? 0 : 9)
          + others.reduce((sum, o) => sum + (Math.abs(o.t - v) < o.half + half + 1 ? 200 : 0), 0);
        if (cost < best.cost) best = { cost, side, v };
      }
    });
    // (rather none than a crooked one, but for the first)
    if (best.cost > 60 && roadGates().length) return null;
    // (whole squares wide on the ground: its middle on a line between squares, or on a square's)
    const s = sides[best.side];
    if (Math.abs(s.u.x * s.u.y) < 0.01) {
      const flat = Math.abs(s.u.x) > 0.5;
      const m = flat ? s.a.x + s.u.x * best.v : s.a.y + s.u.y * best.v;
      best.v += (Math.round(m - (wide % 2) / 2) + (wide % 2) / 2 - m) * (flat ? s.u.x : s.u.y);
    }
    return open(best.side, best.v, wide, 'road');
  };
  const fine = (pts: Point[]) => pts.flatMap((p, i) => {
    const q = pts[i + 1];
    if (!q) return [p];
    const n = Math.max(1, Math.ceil(dist(p, q) / 1.5));
    return Array.from({ length: n }, (_, k) => ({ x: p.x + ((q.x - p.x) * k) / n, y: p.y + ((q.y - p.y) * k) / n }));
  });
  // (every road from its innermost point out: the part inside, the part outside, its gate)
  type Leg = { inner: Point[]; outer: Point[]; gate: Opening | null };
  const ways: { r: Way; legs: Leg[] }[] = [];
  const asked: { leg: Leg; r: Way; side: number; t: number; from: Point }[] = [];
  for (const r of roads) {
    if (r.lane) continue;
    const pts = fine(r.pts);
    const deep = pts.map(depth);
    const heart = deep.indexOf(Math.max(...deep));
    if (deep[heart] <= 6) continue;
    let from = heart;
    let to = heart;
    while (from > 0 && deep[from - 1] > 0) from--;
    while (to < pts.length - 1 && deep[to + 1] > 0) to++;
    const leg = (inner: Point[], outer: Point[]): Leg => {
      const x = outer.length ? crossings(sides, [inner[inner.length - 1], outer[0]])[0] : undefined;
      const out: Leg = { inner, outer, gate: null };
      if (x) asked.push({ leg: out, r, side: x.side, t: x.t, from: inner[Math.max(0, inner.length - 1 - inner.slice().reverse().findIndex((p) => depth(p) > DEEP + 1.5))] });
      return out;
    };
    ways.push({ r, legs: [leg(pts.slice(heart, to + 1), pts.slice(to + 1)), leg(pts.slice(from, heart + 1).reverse(), pts.slice(0, from).reverse())] });
  }

  // Few gates: each is a weak spot, and has to be manned. The main road's two first, then the road
  // that leaves furthest from those; the others end inside, at the wall street.
  const some = makeRng((village.seed ^ 0x6a7e) >>> 0);
  // (a village, open fields all round it, lets nearly every road in)
  const most = town ? { small: some.chance(0.35) ? 3 : 2, medium: 3, large: some.chance(0.5) ? 4 : 3 }[ctx.size] : 6;
  const spread = town ? T * 0.16 : 16;
  const clearOf = (s: number) => Math.min(Infinity, ...roadGates().map((g) => Math.abs(apart(starts[g.side] + g.t, s))));
  for (let left = [...asked]; left.length && roadGates().length < most; ) {
    const far = (a: (typeof left)[number]) => clearOf(starts[a.side] + a.t);
    const next = left[0].r === roads[0] ? left[0] : left.reduce((a, b) => (far(b) > far(a) ? b : a));
    left = left.filter((a) => a !== next);
    if (far(next) < spread) continue;
    next.leg.gate = gateFor(next.r, next.side, next.t, next.from, spread);
  }

  // ---- every road straight through its gate ----
  /**
   * Where the road leaves its old line for the gate: of its points on the way in (`i` of them from
   * the gate on), the one that makes the straightest way of it, through `p` heading `dir`.
   */
  const joins = (dir: number, p: Point, line: Point[]) => {
    const to = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x);
    let best = Infinity;
    let at = 0;
    for (let i = 0; i < line.length - 3 && dist(p, line[i]) < 24 + dist(p, line[0]); i++) {
      const cost = angleDiff(dir, to(p, line[i])) + angleDiff(to(p, line[i]), to(line[i], line[i + 3])) + dist(p, line[i]) * 0.012 + (dist(p, line[i]) < 6 ? 1 : 0);
      if (cost < best - 0.001) [best, at] = [cost, i];
    }
    return at;
  };
  const along = (p: Point) => {
    let [best, s] = [Infinity, 0];
    for (let k = 0; k < T; k += 1) {
      const d = dist(at(k).p, p);
      if (d < best) [best, s] = [d, k];
    }
    return s;
  };
  /** The way on outside from a gate to where the road goes: round the wall, if that is in between. */
  const outside = (o: Opening, pts: Point[]): Point[] => {
    const { g } = o;
    const out = gatePoint(g, 0, -IN - 2);
    let last = pts.length;
    while (last > 0 && depth(pts[last - 1]) < -IN - 4) last--;
    if (last < pts.length) last += joins(g.a - Math.PI / 2, out, pts.slice(last));
    const rest = pts.slice(last);
    if (!rest.length) return [out, toEdge(out, g.a - Math.PI / 2, w, h)];
    const around: Point[] = [];
    if (Array.from({ length: 24 }, (_, k) => k / 24).some((k) => depth({ x: out.x + (rest[0].x - out.x) * k, y: out.y + (rest[0].y - out.y) * k }) > -5)) {
      const s = starts[o.side] + o.t;
      const by = apart(s, along(rest[0]));
      const n = Math.floor(Math.abs(by) / 6);
      for (let k = 1; k < n; k++) {
        const q = at(s + (by * k) / n);
        around.push({ x: q.p.x + Math.sin(q.dir) * 9, y: q.p.y - Math.cos(q.dir) * 9 });
      }
    }
    return [out, ...around, ...rest];
  };
  for (const { r, legs } of ways) {
    const [ahead, behind] = legs.map(({ inner, outer, gate }) => {
      if (!gate) {
        // (a road that ends inside stops short of the wall)
        const end = inner.findIndex((p, i) => i > 3 && depth(p) < (town ? make.thick / 2 + 3 : 7));
        return end < 0 ? inner : inner.slice(0, end);
      }
      const door = gatePoint(gate.g, 0, DEEP);
      let n = inner.length;
      while (n > 2 && (depth(inner[n - 1]) < DEEP + 1.5 || dist(inner[n - 1], door) < 4)) n--;
      n -= joins(gate.g.a + Math.PI / 2, door, inner.slice(0, n).reverse());
      return [...inner.slice(0, n), door, ...outside(gate, outer)];
    });
    r.pts = simplifyLine(easeCorners([...behind.reverse(), ...ahead.slice(1)], town ? 4 : 1), 0.06);
  }
  // Lanes stay on their own side of it.
  for (let i = roads.length - 1; i >= 0; i--) {
    const r = roads[i];
    if (!r.lane || town) continue;
    const pts = fine(r.pts);
    const side = depth(pts[0]) > 0 ? 1 : -1;
    const end = pts.findIndex((p) => depth(p) * side < 5);
    if (end < 0) continue;
    if (end < 6) roads.splice(i, 1);
    else r.pts = simplifyLine(pts.slice(0, end), 0.06);
  }

  // ---- the stretches between: from one way through to the next, round the corners in between ----
  const wall: Rampart = { t: 'rampart', kind: make.kind, thick: make.thick, high: make.high, ...(make.walk ? { walk: true } : {}), lines: [], towers: [], gates: openings.map((o) => o.g), ups: [] };
  const stops = [
    ...openings.map((o) => ({ side: o.side, s: starts[o.side] + o.t, from: o.t - o.g.len / 2 + TUCK, to: o.t + o.g.len / 2 - TUCK, o: o as Opening | null })),
    ...gaps.map((x) => ({ side: x.side, s: starts[x.side] + x.t, from: x.t - x.half, to: x.t + x.half, o: null })),
  ].sort((a, b) => a.s - b.s);
  stops.forEach((a, i) => {
    const b = stops[(i + 1) % stops.length];
    const corners = b.side === a.side && b.s > a.s ? 0 : (b.side - a.side + sides.length) % sides.length || sides.length;
    const pts = [on(a.side, a.to)];
    for (let k = 1; k <= corners; k++) pts.push(sides[(a.side + k) % sides.length].a);
    pts.push(on(b.side, b.from));
    wall.lines.push(pts);
  });
  if (!stops.length) wall.lines.push([...ring, ring[0]]);

  // ---- its towers (stone): bays standing out on the outside, open to the walk behind them ----
  // (`deep`: how far they reach back into the wall; before a guard room only up to its front)
  const bay = (p: Point, a: number, wide: number, out: number, deep = make.thick) => {
    const q = make.thick / 2 - deep + (deep + out) / 2;
    wall.towers.push({ x: p.x + Math.sin(a) * q, y: p.y - Math.cos(a) * q, w: wide, d: deep + out, a });
  };
  /** Where they stand along each side (its corners too), and how much room each takes. */
  const standing = sides.map((s) => [{ t: 0, r: CORNER.w / 2 }, { t: s.len, r: CORNER.w / 2 }]);
  if (stone) {
    const turns = turnsOf(sides);
    sides.forEach((s, i) => {
      // (where the wall turns inwards, it sees along itself: no tower)
      if (turns[i] < 0.12) return;
      const before = sides[(i + sides.length - 1) % sides.length].u;
      bay(s.a, Math.atan2(before.y + s.u.y, before.x + s.u.x), CORNER.w, CORNER.out + make.thick * 0.04, make.thick / 2);
    });
    // (two of a kind beside every way through; a corner close by does for one)
    for (const o of openings)
      for (const e of [-1, 1]) {
        const own = o.g.rooms ? GREAT : FLANK;
        const t = o.t + e * (o.w / 2 + own.off);
        const clear = t > 0 && t < sides[o.side].len && standing[o.side].every((x) => Math.abs(x.t - t) > x.r + FLANK.w / 2 + 1.4);
        if (!clear) continue;
        bay(on(o.side, t), angle(o.side), own.w, own.out);
        standing[o.side].push({ t, r: FLANK.w / 2 });
      }
    // (and along a side that is left bare)
    sides.forEach((_, i) => {
      const list = [...standing[i], ...openings.filter((o) => o.side === i).map((o) => ({ t: o.t, r: 0 }))].sort((x, y) => x.t - y.t);
      for (let k = 1; k < list.length; k++) {
        const [x, y] = [list[k - 1], list[k]];
        const n = Math.floor((y.t - x.t) / 17);
        for (let m = 1; m < n; m++) {
          const t = Math.round(x.t + ((y.t - x.t) * m) / n);
          bay(on(i, t), angle(i), MIDDLE.w, MIDDLE.out);
          standing[i].push({ t, r: MIDDLE.w / 2 });
        }
      }
    });
  }

  // ---- the ways up: by the gates, and wherever it would be far to the next ----
  const clear: Point[][] = [];
  const climbs: number[] = [];
  const first = stone ? squaresOf(wall) : null;
  const up: Up = { tops: new Set(first?.tops.keys()), solid: new Set(first?.solid) };
  const climb = (side: number, t: number, e: number) => {
    const got = stone ? stairs(wall, up, sides[side], t, e, clear) : ladder(wall, [sides[side].a, sides[side].b], t, !make.walk);
    if (got) {
      clear.push(got);
      climbs.push(starts[side] + t);
    }
    return !!got;
  };
  /** Along a side from about `t`: the nearest place where one fits. */
  const near = (side: number, t: number, e: number) => {
    for (let k = 0; k < 24; k++) {
      const v = t + (k % 2 ? 1 : -1) * Math.ceil(k / 2);
      if (v > 3 && v < sides[side].len - 3 && openings.every((o) => o.side !== side || Math.abs(o.t - v) > o.w / 2 + 3) && climb(side, v, e)) return true;
    }
    return false;
  };
  if (stone)
    roadGates().forEach((o, i) => {
      // (up behind its towers, the foot away from the gate: both sides of the main road's gates)
      const off = o.w / 2 + (city ? GREAT : FLANK).off - 1;
      const first = o.t < sides[o.side].len / 2 ? 1 : -1;
      const got = near(o.side, o.t + first * off, first);
      if (i < 2 || !got) near(o.side, o.t - first * off, -first);
    });
  const far = make.walk ? 48 : 30;
  // (the first one anywhere, if there was no room behind the gates)
  if (stone && !climbs.length) sides.some((s, i) => [0.5, 0.3, 0.7].some((k) => near(i, s.len * k, 1) || near(i, s.len * k, -1)));
  for (let guard = 0; guard < 30; guard++) {
    const list = [...climbs].sort((x, y) => x - y);
    const spans = list.length ? list.map((x, i) => ({ x, l: i + 1 < list.length ? list[i + 1] - x : list[0] + T - x })) : [{ x: 0, l: T }];
    const wide = spans.filter((s) => s.l > far * (guard < 20 ? 1 : 2)).sort((p, q) => q.l - p.l);
    const fits = wide.some((s) =>
      [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8].some((k) => {
        const m = (s.x + s.l * k) % T;
        const side = sideAt(m);
        return near(side, m - starts[side], 1);
      }),
    );
    if (!fits) break;
  }
  // (every stretch of a walk that a river cuts off has its own)
  if (make.walk && gaps.length)
    for (const line of wall.lines) {
      const s0 = along(line[0]);
      const l = walker(line).length;
      if (climbs.some((x) => ((x - s0) % T + T) % T < l)) continue;
      for (let k = 1; k < 6; k++) {
        const m = (s0 + (l * k) / 6) % T;
        const side = sideAt(m);
        if (near(side, m - starts[side], 1)) break;
      }
    }
  tidyWall(wall);

  /** Up against the inside of the wall, where the wall street leaves room: sheds, stalls, washing, what the watch needs. */
  const leaning = (): GateYard[] => {
    const rng = makeRng((village.seed ^ 0x1ea2) >>> 0);
    const temper = wallTemper(village.seed, `${ctx.mood} ${ctx.description}`);
    const deck = stone ? [...LEANING[temper]] : [SHED, WOOD, WASHING, STABLE, CART, ...(temper === 'garrison' ? [DRILL] : [])];
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    const out: GateYard[] = [];
    let n = 0;
    sides.forEach((s, side) => {
      for (let t = rng.range(6, 9); t < s.len - 6; t += rng.range(8, 13) * (make.walk ? 1 : 1.5)) {
        const ground = [on(side, t - 4, make.thick / 2), on(side, t + 4, make.thick / 2), on(side, t + 4, make.thick / 2 + 2.1), on(side, t - 4, make.thick / 2 + 2.1)];
        if (openings.some((o) => o.side === side && Math.abs(o.t - t) < o.w / 2 + (o.over === 'road' ? (city ? 11 : stone ? 8.5 : 5.5) : 6)) || clear.some((q) => polysOverlap(q, ground, 0.3))) continue;
        const e = rng.chance(0.5) ? 1 : -1;
        const things = deck[n++ % deck.length].map(([kind, dt, q, w, h, a = 0]) => ({ kind, ...on(side, t + e * dt, make.thick / 2 + q), w, h, a: angle(side) + a + rng.range(-0.04, 0.04), ...(kind === 'crate' ? { v: 1 } : {}) }));
        out.push({ poly: ground, things });
      }
    });
    return out;
  };

  // ---- nothing else is built on it, up against it, or where people get to the stairs ----
  const outline = (poly: Point[], r: number): Keep => ({ pts: [...poly, poly[0]], box: boxOf(poly, r + 1.5), r });
  const beside = (l: Point[], off: number, r: number): Keep[] => {
    const m = alongside(l, off);
    return m.slice(1).map((q, i) => ({ pts: [m[i], q], box: boxOf([m[i], q], r + 1.5), r }));
  };
  // (outside, a strip kept bare, so nobody creeps up on it)
  const bare = city ? 4 : stone ? 3.5 : make.walk ? 2.9 : 1.8;
  if (make.walk) dig(wall, city ? 6.5 : stone ? 5.5 : 4.5, wallTemper(village.seed, `${ctx.mood} ${ctx.description}`), makeRng((village.seed ^ 0xd17c) >>> 0));
  // (nor right before a gate: whoever comes up to it stands in the open)
  const open4 = roadGates().map(({ g }) => {
    const [l, q] = [g.w / 2 + (stone ? 4.5 : 3), -g.d / 2];
    return [gatePoint(g, -l, q), gatePoint(g, l, q), gatePoint(g, l, q - (stone ? 13 : 7)), gatePoint(g, -l, q - (stone ? 13 : 7))];
  });
  const gateYards: GateYard[] = stone ? roadGates().map((o, i) => gateYard(o, clear, i, makeRng((village.seed ^ (0x9a7e + i * 77)) >>> 0))) : [];
  gateYards.push(...leaning());
  const wallKeep: Keep[] = [
    ...wall.lines.flatMap((l) => [...beside(l, 0, wall.thick / 2 + 0.6), ...beside(l, -wall.thick / 2 - bare, bare)]),
    ...wall.towers.map((t) => outline(rect(t.x, t.y, t.w, t.d, t.a), 0.9)),
    ...wall.gates.map((g) => outline(rect(g.x, g.y, g.len, g.d, g.a), 1.2)),
    ...clear.map((poly) => outline(poly, 0.4)),
    ...gateYards.map((y) => outline(y.poly, 0)),
    ...open4.map((poly) => outline(poly, 0)),
  ];
  for (const l of wall.lines) for (const poly of strip(l, -wall.thick / 2 - bare * 2 + 0.4, wall.thick / 2 + 1)) grid.markPoly(poly, 1);
  for (const y of gateYards) grid.markPoly(y.poly, 1);
  for (const poly of open4) grid.markPoly(poly, 1);
  for (const poly of rampartSolids(wall)) grid.markPoly(poly, 6, 1);
  for (const g of wall.gates) for (const b of gateBlocks(g)) grid.markPoly(b, 6, 1);
  for (const poly of clear) grid.markPoly(poly, 1);
  return { wall, wallKeep, gateYards };
}

/** A dry ditch out before the wall, for some: it stops short of every way in but the first gate, where boards go over it. */
function dig(wall: Rampart, off: number, temper: Temper, rng: Rng) {
  const main = wall.gates.find((g) => g.over === 'road');
  if (!main || temper === 'merchants' || rng() > (temper === 'garrison' ? 0.9 : 0.45)) return;
  const q = wall.thick / 2 + off;
  const lines = wall.lines.map((l) => {
    const pts = alongside(l, -q);
    for (const end of [0, pts.length - 1]) {
      const [p, next] = [pts[end], pts[end ? end - 1 : 1]];
      const mid = gatePoint(main, 0, -q);
      const L = dist(p, next);
      pts[end] = dist(p, mid) < main.len / 2 + 0.7 ? mid : { x: p.x + ((next.x - p.x) * 0.6) / L, y: p.y + ((next.y - p.y) * 0.6) / L };
    }
    return pts.map((p) => ({ x: r2(p.x), y: r2(p.y) }));
  });
  wall.ditch = lines;
}

/** What leans on the inside of a wall, by the sort of place: kind, along, away from the wall, its size, turned. */
type Lean = [kind: string, along: number, off: number, w: number, h: number, turn?: number];
const SHED: Lean[] = [['lean-to', 0, 1, 3, 2], ['barrel', 2.1, 0.6, 1, 1], ['crate', 3.1, 0.65, 1, 1, 0.1], ['firewood', -2.7, 0.6, 2, 1]];
const SMITH: Lean[] = [['lean-to', 0, 1, 3, 2], ['anvil', 2.2, 1.2, 1, 1], ['grindstone', 3.3, 0.7, 1, 1], ['coal', -2.2, 0.7, 1, 1], ['quench', -3.2, 0.7, 1, 1]];
const STABLE: Lean[] = [['lean-to', 0, 1, 3, 2], ['trough', 2.7, 0.6, 2, 1], ['hay', -2.7, 0.7, 2, 1, 0.1], ['bucket', -1.9, 1.7, 1, 1]];
const STALL: Lean[] = [['market stall', -0.6, 1.05, 3, 2], ['crate', 1.6, 0.6, 1, 1], ['sack', 2.5, 0.7, 1, 1, 0.5], ['basket', 1.7, 1.6, 1, 1]];
const WASHING: Lean[] = [['clothes line', 0, 1, 3, 1], ['basket', 2.1, 1.1, 1, 1], ['bench', -2.8, 0.6, 2, 1]];
const GOODS: Lean[] = [['stores', 0, 0.6, 2, 1], ['barrel', 1.6, 0.6, 1, 1], ['barrel', 2.5, 0.7, 1, 1], ['sack', -1.5, 0.7, 1, 1, 0.6], ['sack', -0.4, 1.6, 1, 1, 2]];
const WOOD: Lean[] = [['firewood', -1.1, 0.6, 2, 1], ['firewood', 1, 0.65, 2, 1, 0.05], ['wheelbarrow', 2.9, 1, 1, 2, 0.4]];
const DRILL: Lean[] = [['scarecrow', -1.6, 0.9, 1, 1], ['scarecrow', 0.6, 0.9, 1, 1], ['tool rack', 2.6, 0.6, 1, 1], ['bench', -3.2, 0.6, 2, 1]];
const CART: Lean[] = [['handcart', 0, 1.1, 2, 3, Math.PI / 2], ['ladder', 2.8, 0.5, 2, 1], ['bucket', -2.2, 0.8, 1, 1]];
const LEANING: Record<Temper, Lean[][]> = {
  kept: [SHED, STABLE, WASHING, GOODS, CART, WOOD],
  patched: [WASHING, SHED, WOOD, CART, WASHING, STABLE],
  garrison: [SMITH, DRILL, STABLE, GOODS, SHED, WOOD],
  merchants: [STALL, GOODS, STALL, CART, SMITH, WASHING],
};

/** The ground inside a gate: kept free, at the main gate cobbled right across the road and the wall street, and the things standing there. */
export interface GateYard {
  poly: Point[];
  /** The main gate's: its cobbled ground (worn away towards the edge), the part where the stones lie whole, and the way through under the gate. */
  paved?: { poly: Point[]; core: Point[]; way: Point[] };
  things: { kind: string; x: number; y: number; w: number; h: number; a: number; v?: number }[];
}

/**
 * Behind the main gate a yard: goods against the wall, a cart, water and hay, the guards' bench.
 * Behind the others only what the watch there needs, never twice the same.
 */
function gateYard(o: Opening, taken: Point[][], rank: number, rng: Rng): GateYard {
  const { g } = o;
  const face = g.d / 2;
  const j = o.w / 2;
  const e = rng.chance(0.5) ? 1 : -1;
  const thing = (kind: string, t: number, q: number, w: number, h: number, a = 0) => ({ kind, ...gatePoint(g, t, face + q), w, h, a: g.a + a, ...(kind === 'crate' ? { v: 1 } : {}) });
  const box = (l: number, r: number, q: number) => [gatePoint(g, -l, face - 0.4), gatePoint(g, r, face - 0.4), gatePoint(g, r, face + q), gatePoint(g, -l, face + q)];
  const free = (list: GateYard['things']) => list.filter((x) => !taken.some((q) => polysOverlap(q, rect(x.x, x.y, x.w * 0.8, x.h * 0.8, x.a), 0)));
  if (rank) {
    const sets = [
      [thing('bench', e * (j + 1.75), 0.55, 2, 1), thing('barrel', e * (j + 3.1), 0.6, 1, 1)],
      [thing('crate', e * (j + 1.2), 0.62, 1, 1, 0.08), thing('barrel', -e * (j + 1.2), 0.58, 1, 1)],
      [thing('firewood', -e * (j + 1.8), 0.6, 2, 1, 0.04), thing('bucket', e * (j + 1.1), 0.7, 1, 1)],
      [thing('handcart', e * (j + 2.4), 5.4, 2, 3, 1.3), thing('sack', e * (j + 1.2), 0.7, 1, 1, 0.4)],
    ];
    return { poly: box(j + 4, j + 4, 4.5), things: free(sets[(rank + (Math.round(g.x) % 4)) % 4]) };
  }
  // (its outline: further out on one side, never the same twice)
  const [l, r, deep] = [rng.range(5, 8) + (e < 0 ? 2.5 : 0), rng.range(5, 8) + (e > 0 ? 2.5 : 0), rng.range(7.5, 10)];
  const ring = [[-l, -0.3], [-l * 1.04, 0.35], [-l * 0.86, 0.72], [-l * 0.45, 0.94], [-j * 0.7, 1.12], [j * 0.7, 1.08], [r * 0.5, 0.9], [r * 0.9, 0.66], [r * 1.03, 0.3], [r, -0.3]];
  const round = ring.map(([t, q]) => [t * rng.range(0.9, 1.08), q < 0 ? -0.5 : q * deep * rng.range(0.9, 1.08)]);
  const line = (k: number) => round.map(([t, q]) => gatePoint(g, t * k, face + (q < 0 ? q : q * k)));
  // (the stones go on right under the gate, and a little way out before it)
  const under = -g.d - (g.jut ?? 0) - 1.4;
  const way = [[-j - 0.3, 2.6], [0, 3], [j + 0.3, 2.5], [j + 0.3, under + 0.5], [0, under], [-j - 0.3, under + 0.3]].map(([t, q]) => gatePoint(g, t, face + q));
  const things = [
    // (goods waiting for the toll, against the wall)
    thing('crate', e * (j + 1.05), 0.62, 1, 1, 0.06), thing('barrel', e * (j + 1.98), 0.55, 1, 1), thing('sack', e * (j + 1.5), 1.38, 1, 1, 0.5),
    // (a cart drawn up beside the road)
    thing('farm cart', e * (j + 3.7), 5.7, 2, 3, Math.PI / 2 + rng.range(-0.2, 0.2)), thing('sack', e * (j + 5.7), 5.3, 1, 1, 0.4),
    // (where the guards sit)
    thing('bench', -e * (j + 1.7), 0.55, 2, 1), thing('barrel', -e * (j + 3.2), 0.6, 1, 1),
    // (the town's notices, outside where everyone comes by)
    thing('sign board', e * (j + 2.4), -g.d - 7.6, 2, 1),
    // (and water and hay for whoever waits)
    thing('trough', -e * (j + 1.9), 5.5, 2, 1, 0.05), thing('hay', -e * (j + 3.7), 5.9, 2, 1, -0.5),
  ];
  return { poly: box(l, r, deep), paved: { poly: line(1.12), core: line(0.86), way }, things: free(things) };
}

export type Walled = Roads & ReturnType<typeof planWall>;

/** Its numbers to hundredths, as they are saved (before the squares are worked out from them). */
function tidyWall(wall: Rampart) {
  const p = (q: Point) => ({ x: r2(q.x), y: r2(q.y) });
  const box = <B extends Point & { a: number; d: number; w: number }>(b: B): B => ({ ...b, ...p(b), a: Math.round(b.a * 1000) / 1000, w: r2(b.w), d: r2(b.d) });
  wall.lines = wall.lines.map((l) => l.map(p));
  wall.towers = wall.towers.map(box);
  wall.gates = wall.gates.map((g) => ({ ...box(g), len: r2(g.len) }));
  wall.ups = wall.ups.map(box);
}

/** The squares of a wall as built so far. */
const squaresOf = (wall: Rampart) => {
  tidyWall(wall);
  return wallTops([{ ...wall }])!;
};

/** How far a side is off running along the squares or straight across them (radians). */
const askew = ({ u }: Side) => {
  const a = Math.atan2(u.y, u.x) / (Math.PI / 4);
  return (Math.abs(a - Math.round(a)) * Math.PI) / 4;
};

/** What is up on a wall and what stands on the ground, as the stairs go on it one after the other. */
interface Up {
  tops: Set<number>;
  solid: Set<number>;
}

/**
 * Stone stairs up the inside of the wall: their landing about `t` along a side, flush with the
 * walk, the steps going down from it on the `e` hand (1: on along the side). Returns the ground to
 * keep clear round their foot.
 */
function stairs(wall: Rampart, up: Up, side: Side, t: number, e: number, taken: Point[][]): Point[] | null {
  const steps = wall.high / 5;
  const { u } = side;
  // (only about along the squares, or straight across them)
  if (askew(side) > 0.09) return null;
  const { tops, solid } = up;
  const key = (q: Point) => squareKey(q.x, q.y);
  // (one square of the grid along the side, straight or slantwise)
  const step = { x: Math.round(u.x * 1.2), y: Math.round(u.y * 1.2) };
  const one = Math.hypot(step.x, step.y);
  const wide = one > 1 ? 1.4 : 1.3;
  const line = wall.thick / 2 + (one > 1 ? 0.7 : 0.5);
  const at = (along: number, q: number) => ({ x: side.a.x + u.x * along - u.y * q, y: side.a.y + u.y * along + u.x * q });
  const land = onSquare(at(t, line));
  // (from the foot up)
  const path = Array.from({ length: steps + 2 }, (_, i) => ({ x: land.x + step.x * e * (steps + 1 - i), y: land.y + step.y * e * (steps + 1 - i) }));
  const from = (land.x - side.a.x) * u.x + (land.y - side.a.y) * u.y;
  // (clear of the corners at both ends)
  const ends = [from - e * one, from + e * one * (steps + 2.5)];
  if (Math.min(...ends) < 1.5 || Math.max(...ends) > side.len - 1.5) return null;
  if (path.some((q) => tops.has(key(q)) || solid.has(key(q)))) return null;
  const walk = [{ x: -1, y: 0 }, { x: 1, y: 0 }, { x: 0, y: -1 }, { x: 0, y: 1 }].map((d) => ({ x: land.x + d.x, y: land.y + d.y })).find((q) => tops.has(key(q)) && solid.has(key(q)));
  if (!walk) return null;
  const m = at(from + (e * one * steps) / 2, wall.thick / 2 + wide / 2);
  const box = { ...m, w: one * (steps + 1), d: wide, a: Math.atan2(-u.y * e, -u.x * e) };
  const poly = rect(box.x, box.y, box.w, box.d, box.a);
  if (path.some((q, i) => pointInPoly(q, poly) !== i > 0)) return null;
  const clear = [at(from - e * one, 0), at(from + e * one * (steps + 3), 0), at(from + e * one * (steps + 3), wall.thick / 2 + 3), at(from - e * one, wall.thick / 2 + 3)];
  if (taken.some((q) => polysOverlap(q, clear, 0))) return null;
  // (one gets to its foot, and it is not over the foot of another)
  const out = { x: Math.round(-u.y * 1.2), y: Math.round(u.x * 1.2) };
  const under = new Set(squaresOn(poly));
  if ([0, 1, 2].some((n) => [solid, under].some((set) => set.has(squareKey(path[0].x + out.x * n, path[0].y + out.y * n))))) return null;
  if (wall.ups.some((x) => under.has(key(x.path[0])))) return null;
  wall.ups.push({ kind: 'stairs', ...box, path: [...path, walk] });
  for (const k of under) solid.add(k);
  path.slice(1).forEach((q) => tops.add(key(q)));
  return clear;
}

/** A ladder up the inside of the logs, to the walk or to a lookout built there for it. */
function ladder(wall: Rampart, pts: Point[], from: number, lookout: boolean): Point[] | null {
  const walk = walker(pts);
  const towers = wall.towers;
  for (let k = 0; k < 24; k++) {
    const s = from < 3.5 ? from + k * 0.4 : from + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.4;
    if (s < 1.6 || s > walk.length - 1.6) continue;
    const { p, dir } = walk.at(s);
    const out = { x: -Math.sin(dir), y: Math.cos(dir) };
    const deep = 3.1; // (a lookout: from the logs' outside to its inner edge)
    if (lookout) {
      if (towers.some((t) => dist(t, p) < 7)) return null;
      const c = deep / 2 - wall.thick / 2;
      wall.towers = [...towers, { x: p.x + out.x * c, y: p.y + out.y * c, w: 3.3, d: deep, a: dir }];
    }
    const edge = lookout ? deep - wall.thick / 2 : wall.thick / 2;
    const { tops, solid } = squaresOf(wall);
    const foot = onSquare({ x: p.x + out.x * (edge + 0.75), y: p.y + out.y * (edge + 0.75) });
    const land = [...tops.keys()]
      .filter((key) => solid.has(key))
      .map((key) => ({ x: (key % 65536) + 0.5, y: Math.floor(key / 65536) + 0.5 }))
      .filter((q) => Math.max(Math.abs(q.x - foot.x), Math.abs(q.y - foot.y)) < 2.1)
      .sort((a, b) => dist(a, foot) - dist(b, foot))[0];
    if (!land || solid.has(squareKey(foot.x, foot.y))) {
      wall.towers = towers;
      continue;
    }
    wall.ups.push({ kind: 'ladder', x: p.x + out.x * (edge + 0.25), y: p.y + out.y * (edge + 0.25), w: 0.9, d: 0.8, a: dir - Math.PI / 2, path: [foot, land] });
    const corner = (t: number, o: number) => ({ x: p.x + Math.cos(dir) * t + out.x * o, y: p.y + Math.sin(dir) * t + out.y * o });
    return [corner(-2.2, 0), corner(2.2, 0), corner(2.2, edge + 3), corner(-2.2, edge + 3)];
  }
  return null;
}

/** Whether an outline comes within `pad` of the ground kept for the wall. */
export function nearWall(keep: Keep[], poly: Point[], pad: number): boolean {
  if (!keep.length) return false;
  const own = boxOf(poly, 0);
  return keep.some((k) => {
    if (!overlaps(k.box, own)) return false;
    const reach = k.r + pad;
    return (
      k.pts.some((p, i) => i > 0 && poly.some((q, j) => !!segmentIntersection(k.pts[i - 1], p, q, poly[(j + 1) % poly.length]))) ||
      pointInPoly(k.pts[0], poly) ||
      (k.pts.length > 2 && pointInPoly(poly[0], k.pts)) ||
      poly.some((q) => distToPolyline(q, k.pts) < reach) ||
      k.pts.some((p) => nearestOnLine(p, [...poly, poly[0]]).d < reach)
    );
  });
}
