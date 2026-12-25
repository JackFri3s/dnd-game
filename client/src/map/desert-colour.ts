// A little colour in a desert town, over calm sand and plaster: dyed cloths stretched between
// houses, awnings on poles at a wall with a rug and cushions in their shade, and green pots by the
// doors. Only drawn (nothing here stops anyone), and only where there is room. Where each one
// goes is worked out from the houses and the map's seed, never from people or what is hidden, so
// every screen has the same.

import type { Point } from '../../../shared/geometry.ts';
import type { Feature, Place } from '../../../shared/places.ts';
import { hashOf } from '../../../shared/biome-land.ts';
import { distToPolyline, pointInPoly, rect } from '../../../shared/shapes.ts';
import { DYES, type Dye } from '../board/coat.ts';
import { partShape, partsOf } from './houses.ts';
import { P, add, circleD, len, lineD, norm, polyD, sub } from './svg.ts';
import type { Layer, Spot } from './art.ts';

/** Things out of doors that come and go, or that are only air. */
const PASSING = new Set(['townsfolk', 'horse', 'ox', 'goat', 'sheep', 'pig', 'dog', 'cat', 'chicken', 'smoke']);

/** The dye of a cloth at a point: each town has its three favourites (null: plain linen). */
export function dyeAt(seed: number, x: number, y: number): Dye | null {
  const roll = hashOf(seed ^ 0xd1e5, Math.round(x * 10), Math.round(y * 10));
  if (roll > 0.86) return null;
  const first = Math.floor(hashOf(seed, 71, 5) * DYES.length);
  // (two of every five from any of the dyes, so no town is all one)
  const favourites = [0, 2, 3].map((k) => DYES[(first + k) % DYES.length]);
  return roll < 0.52 ? favourites[Math.floor((roll / 0.52) * 3)] : DYES[Math.floor(((roll - 0.52) / 0.34) * DYES.length) % DYES.length];
}

interface Wall {
  a: Point;
  b: Point;
  /** Out of the house. */
  n: Point;
  /** Its middle and its length. */
  m: Point;
  l: number;
  house: number;
}

/** What is in the way in one square of the map. */
interface Near {
  roofs: Point[][];
  discs: { x: number; y: number; r: number }[];
  lines: { pts: Point[]; r: number }[];
  ramparts: Point[][];
  lands: Point[][];
}

export interface DesertColour {
  /** On the ground: cushions. */
  ground: Layer[];
  /** Over people's heads: the cloths, with their ropes and poles. */
  cloths: Layer[];
  /** The cloths' outlines, for their shadows. */
  shapes: Point[][];
  /** Rugs and pots. */
  spots: Spot[];
}

export function desertColour(place: Place): DesertColour {
  const by = <T extends Feature['t']>(t: T) => place.features.filter((f): f is Extract<Feature, { t: T }> => f.t === t);
  const out: DesertColour = { ground: [], cloths: [], shapes: [], spots: [] };
  const houses = by('building').filter((b) => !b.ruined);
  const indoors = new Set(houses.map((b) => b.id));
  const seed = place.seed;
  const roll = (p: Point, salt: number) => hashOf(seed ^ salt, Math.round(p.x * 10), Math.round(p.y * 10));

  // ---- what is in the way ----
  const roofs = houses.flatMap((b) => partsOf(b).map(partShape));
  const lines = [
    ...by('road').filter((r) => !r.path).map((r) => ({ pts: r.pts, r: r.w / 2 + 0.2 })),
    ...by('water').map((r) => ({ pts: r.pts, r: r.w / 2 + 0.5 })),
    ...by('fence').map((f) => ({ pts: f.pts, r: f.stone ? 1.2 : 0.35 })),
  ];
  const discs = [
    ...by('door').filter((d) => !d.secret).map((d) => ({ x: d.x, y: d.y, r: 1.1 })),
    ...by('tree').map((t) => ({ x: t.x, y: t.y, r: t.r })),
    ...by('well').map((t) => ({ x: t.x, y: t.y, r: 1.4 })),
    ...by('tower').map((t) => ({ x: t.x, y: t.y, r: t.r + 0.6 })),
    ...by('furniture').filter((f) => !(f.bid && indoors.has(f.bid)) && !PASSING.has(f.kind)).map((f) => ({ x: f.x, y: f.y, r: Math.max(f.w, f.h) * 0.5 })),
    ...by('stall').map((f) => ({ x: f.x, y: f.y, r: Math.max(f.w, f.h) * 0.5 })),
  ];
  const lands = [...by('field').map((f) => f.poly), ...by('patch').map((f) => f.poly)];
  const ramparts = by('rampart').flatMap((f) => f.lines);
  // (sorted into squares of the map, so that each point only looks at what is near it)
  const squares = new Map<number, Near>();
  const nowhere: Near = { roofs: [], discs: [], lines: [], ramparts: [], lands: [] };
  const CELL = 4;
  const near = (p: Point) => squares.get(Math.floor(p.y / CELL) * 4096 + Math.floor(p.x / CELL)) ?? nowhere;
  const put = (pts: Point[], reach: number, into: (n: Near) => void) => {
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    for (let j = Math.floor((Math.min(...ys) - reach) / CELL); j <= (Math.max(...ys) + reach) / CELL; j++)
      for (let i = Math.floor((Math.min(...xs) - reach) / CELL); i <= (Math.max(...xs) + reach) / CELL; i++) {
        const k = j * 4096 + i;
        const n = squares.get(k) ?? { roofs: [], discs: [], lines: [], ramparts: [], lands: [] };
        squares.set(k, n);
        into(n);
      }
  };
  const pieces = (pts: Point[]) => pts.slice(1).map((q, i) => [pts[i], q]);
  for (const s of roofs) put(s, 0, (n) => n.roofs.push(s));
  for (const d of discs) put([d], d.r + 0.7, (n) => n.discs.push(d));
  for (const l of lines) for (const pts of pieces(l.pts)) put(pts, Math.max(l.r, 0.5), (n) => n.lines.push({ pts, r: l.r }));
  for (const l of ramparts) for (const pts of pieces(l)) put(pts, 2.5, (n) => n.ramparts.push(pts));
  for (const l of lands) put(l, 0, (n) => n.lands.push(l));
  const taken: { x: number; y: number; r: number }[] = [];
  const free = (p: Point, over: boolean) => {
    if (!(p.x > 0.5 && p.y > 0.5 && p.x < place.size.w - 0.5 && p.y < place.size.h - 0.5)) return false;
    const n = near(p);
    return (
      !n.discs.some((d) => Math.hypot(d.x - p.x, d.y - p.y) < d.r + (over ? 0 : 0.25)) &&
      !taken.some((d) => Math.hypot(d.x - p.x, d.y - p.y) < d.r) &&
      !n.roofs.some((s) => pointInPoly(p, s)) &&
      !n.lines.some((l) => distToPolyline(p, l.pts) < l.r) &&
      !n.ramparts.some((l) => distToPolyline(p, l) < 2.5) &&
      !n.lands.some((l) => pointInPoly(p, l))
    );
  };
  /** Is all of a four-cornered shape free (looked at in a grid of points, a little in from its edge)? */
  const clear = ([a, b, c, d]: Point[], over: boolean) => {
    for (let i = 0; i <= 4; i++)
      for (let j = 0; j <= 4; j++) {
        const [u, v] = [0.06 + i * 0.22, 0.08 + j * 0.21];
        const top = add(a, sub(b, a), u);
        const low = add(d, sub(c, d), u);
        if (!free(add(top, sub(low, top), v), over)) return false;
      }
    return true;
  };

  const walls: Wall[] = houses.flatMap((b, house) =>
    partsOf(b).filter((p) => !p.round).flatMap((p) => {
      const s = partShape(p);
      return s.flatMap((a, i): Wall[] => {
        const q = s[(i + 1) % s.length];
        if (len(sub(q, a)) < 2.4) return [];
        const u = norm(sub(q, a));
        const m = { x: (a.x + q.x) / 2, y: (a.y + q.y) / 2 };
        const n = { x: u.y, y: -u.x };
        const flip = (m.x - p.x) * n.x + (m.y - p.y) * n.y < 0;
        return [{ a, b: q, n: flip ? { x: -n.x, y: -n.y } : n, m, l: len(sub(q, a)), house }];
      });
    }),
  );

  // (each house's walls, and the circle round it)
  const blocks = houses.flatMap((_, house) => {
    const own = walls.filter((w) => w.house === house);
    if (!own.length) return [];
    const c = own[0].m;
    return [{ house, own, c, r: Math.max(...own.map((w) => len(sub(w.m, c)) + w.l / 2)) }];
  });

  // ---- cloths ----
  const byDye = new Map<string, { body: string; stripes: string }>();
  let folds = '';
  let edges = '';
  let ropes = '';
  let poles = '';
  let lit = '';
  const cloth = (q: Point[], dye: Dye | null, striped: boolean) => {
    const c = q.reduce((s, p) => ({ x: s.x + p.x / 4, y: s.y + p.y / 4 }), { x: 0, y: 0 });
    // (its edges sag in between the corners)
    const sag = (a: Point, b: Point, k = 0.13) => add({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, sub(c, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }), k);
    const d = `M${P(q[0])}${q.map((a, i) => `Q${P(sag(a, q[(i + 1) % 4], i % 2 ? 0.2 : 0.13))} ${P(q[(i + 1) % 4])}`).join('')}Z`;
    const key = dye ?? 'linen';
    const l = byDye.get(key) ?? { body: '', stripes: '' };
    byDye.set(key, l);
    l.body += d;
    const at = (u: number, v: number) => {
      // (bent in with the edges)
      const top = add(q[0], sub(q[1], q[0]), u);
      const low = add(q[3], sub(q[2], q[3]), u);
      const s = 0.07 * 4 * u * (1 - u);
      return add(top, sub(low, top), v + (0.5 - v) * 2 * s);
    };
    if (striped) for (let k = 1; k < 7; k += 2) l.stripes += polyD([at(k / 7, 0.02), at((k + 1) / 7, 0.02), at((k + 1) / 7, 0.5), at((k + 1) / 7, 0.98), at(k / 7, 0.98), at(k / 7, 0.5)]);
    for (const [u, v0, v1] of [[0.22, 0.05, 0.6], [0.45, 0.3, 0.96], [0.72, 0.04, 0.7]]) {
      const bend = (roll(c, 11 + u * 100) - 0.5) * 0.14;
      folds += `M${P(at(u, v0))}Q${P(at(u + bend, (v0 + v1) / 2))} ${P(at(u + bend * 0.4, v1))}`;
      lit += `M${P(at(u + 0.035, v0))}Q${P(at(u + bend + 0.035, (v0 + v1) / 2))} ${P(at(u + bend * 0.4 + 0.035, v1))}`;
    }
    edges += d;
    for (const p of q) ropes += lineD(p, add(p, norm(sub(p, c)), 0.55));
    out.shapes.push(q);
    taken.push({ ...c, r: 4.2 });
  };

  // Between two houses, over a yard or an alley.
  let left = Math.ceil(houses.length / 5);
  for (const w of walls) {
    if (left <= 0) break;
    const m = w.m;
    if (roll(m, 0x5a11) > 0.75) continue;
    const u = norm(sub(w.b, w.a));
    // (only houses near enough for a cloth to reach)
    const facing = blocks.filter((k) => k.house !== w.house && len(sub(k.c, m)) < 7 + w.l / 2 + k.r).flatMap((k) => k.own);
    for (const o of facing) {
      if (w.n.x * o.n.x + w.n.y * o.n.y > -0.8) continue;
      const om = o.m;
      // (from this wall's middle, moved along to where the two face each other)
      const along = Math.max(-1, Math.min(1, ((om.x - m.x) * u.x + (om.y - m.y) * u.y) / (w.l - 2.2)));
      const s = add(m, u, (along * (w.l - 2.2)) / 2);
      const gap = ((om.x - s.x) * o.n.x + (om.y - s.y) * o.n.y) / (w.n.x * o.n.x + w.n.y * o.n.y);
      if (!(gap > 2.2 && gap < 7)) continue;
      const e = add(s, w.n, gap);
      const ou = norm(sub(o.b, o.a));
      if (Math.abs((e.x - om.x) * ou.x + (e.y - om.y) * ou.y) > o.l / 2 - 0.9) continue;
      const half = 1 + roll(s, 3) * 0.55;
      const slip = (roll(s, 5) - 0.5) * 0.6;
      const q = [add(add(s, w.n, 0.35), u, -half), add(add(s, w.n, 0.35), u, half), add(add(e, w.n, -0.35), u, half * 0.9 + slip), add(add(e, w.n, -0.35), u, -half * 0.9 + slip)];
      if (!clear(q, true)) continue;
      cloth(q, dyeAt(seed, s.x, s.y), roll(s, 7) < 0.4);
      left--;
      break;
    }
  }

  // Awnings at a wall, on two poles, with a rug and cushions under one edge.
  const cushions = new Map<Dye, string>();
  let cushionEdges = '';
  for (const w of walls) {
    const L = w.l;
    if (L < 3.4) continue;
    const u = norm(sub(w.b, w.a));
    const m = add(w.a, u, L * (0.35 + 0.3 * roll(w.a, 0xa3)));
    if (roll(m, 0xa7) > 0.3) continue;
    const half = Math.min(L / 2 - 0.5, 1.15 + roll(m, 9) * 0.55);
    const deep = 1.9 + roll(m, 13) * 0.6;
    const q = [add(add(m, w.n, 0.2), u, -half), add(add(m, w.n, 0.2), u, half), add(add(m, w.n, deep), u, half), add(add(m, w.n, deep), u, -half)];
    // (and the ground in front, for the rug)
    const front = [q[3], q[2], add(q[2], w.n, 1.4), add(q[3], w.n, 1.4)];
    if (!clear(q, false)) continue;
    const rug = clear(front, false) && roll(m, 17) < 0.7;
    cloth(q, dyeAt(seed, m.x, m.y), roll(m, 19) < 0.55);
    for (const p of [q[2], q[3]]) poles += circleD(p.x, p.y, 0.1);
    if (!rug) continue;
    const at = add(m, w.n, deep + 0.45);
    const a = Math.atan2(u.y, u.x) + (roll(m, 23) - 0.5) * 0.25;
    out.spots.push({ group: 'cloth-rug', keys: ['rug'], ...at, w: 2, h: 1.35, a });
    for (let k = 0; k < 2 + Math.floor(roll(m, 29) * 2); k++) {
      const c = add(add(at, u, (k - 1) * 0.62 + (roll(at, 31 + k) - 0.5) * 0.2), w.n, 0.3 + (roll(at, 41 + k) - 0.5) * 0.3);
      const d = polyD(rect(c.x, c.y, 0.44, 0.44, a + roll(at, 51 + k) * 1.2));
      const dye = DYES[Math.floor(roll(at, 61 + k) * DYES.length)];
      cushions.set(dye, (cushions.get(dye) ?? '') + d);
      cushionEdges += d;
    }
  }

  // Green pots, by the doors.
  for (const d of by('door')) {
    if (d.secret || d.bid === undefined || roll(d, 0x907) > 0.4) continue;
    for (const s of [1, -1]) {
      for (const side of [1, -1]) {
        const p = add(add(d, { x: Math.cos(d.a), y: Math.sin(d.a) }, s * (d.w / 2 + 0.65)), { x: -Math.sin(d.a), y: Math.cos(d.a) }, side * 0.62);
        const n = near(p);
        if (n.roofs.some((r) => pointInPoly(p, r)) || n.discs.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < (q.r > 1 ? 0.7 : q.r + 0.2)) || n.lines.some((l) => distToPolyline(p, l.pts) < 0.5)) continue;
        out.spots.push({ group: 'cloth-pot', keys: ['furniture:urn'], ...p, w: 0.55, h: 0.55, a: roll(p, 3) * 6 }, { group: 'cloth-pot', keys: roll(p, 5) < 0.5 ? ['agave'] : ['tree-palm', 'agave'], ...p, w: 0.95, h: 0.95, a: roll(p, 7) * 6, fit: true });
      }
    }
  }

  for (const [dye, d] of cushions) out.ground.push({ d, className: 'v-cushion', tex: 'ground:ripple', coat: `cloth-${dye}` });
  out.ground.push({ d: cushionEdges, className: 'v-cushion-edge' });
  out.cloths.push({ d: ropes, className: 'v-cloth-rope' });
  for (const [dye, l] of byDye) out.cloths.push({ d: l.body, className: 'v-cloth', tex: 'ground:ripple', coat: `cloth-${dye}` as `cloth-${Dye}` }, { d: l.stripes, className: 'v-cloth-stripe' });
  out.cloths.push({ d: folds, className: 'v-cloth-fold' }, { d: lit, className: 'v-cloth-lit' }, { d: edges, className: 'v-cloth-edge' }, { d: poles, className: 'v-cloth-pole' });
  const drawn = (l: Layer): Layer => ({ ...l, when: 'tex' });
  out.ground = out.ground.filter((l) => l.d).map(drawn);
  out.cloths = out.shapes.length ? out.cloths.filter((l) => l.d).map(drawn) : [];
  return out;
}
