// The wall round a town or a walled village, planned before anything is built so the rest keeps
// clear of it: gatehouses where the roads go through (each road is led straight through its gate),
// the river's way in and out, straight stretches between them with towers at the bends, and the
// stairs and ladders up. What it is for the rules is in shared/rampart.ts.

import { dist, type Point } from '../geometry.ts';
import { stepBlocked } from '../grid.ts';
import type { Rng } from '../random.ts';
import { alongside, gateBlocks, gatePoint, rampartSolids, squareKey, wallTops, type Rampart } from '../rampart.ts';
import { polysOverlap, simplifyLine } from '../settle.ts';
import { angleDiff, boxOf, distToPolyline, easeCorners, nearestOnLine, onSquare, overlaps, pointInPoly, r2, rect, segmentIntersection, toEdge, walker } from '../shapes.ts';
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

const BUILT: Record<Defence, { kind: Rampart['kind']; thick: number; high: number; walk: boolean; bend: number; block: number; deep: number }> = {
  // bend: how far apart it bends (with a tower there, in stone); block: a gate's blocks along the
  // wall; deep: how far the gatehouse stands out beyond the wall, both sides together.
  town: { kind: 'stone', thick: 3, high: 15, walk: true, bend: 15, block: 3, deep: 2 },
  city: { kind: 'stone', thick: 4.5, high: 20, walk: true, bend: 18, block: 4.6, deep: 2.5 },
  walk: { kind: 'logs', thick: 2.4, high: 10, walk: true, bend: 6, block: 2, deep: 0.8 },
  lookouts: { kind: 'logs', thick: 0.6, high: 10, walk: false, bend: 6, block: 0.9, deep: 0.5 },
};

/** Ground nobody builds on: a line or an outline, and how far round it. */
type Keep = { pts: Point[]; box: number[]; r: number };

export function planWall(village: Roads) {
  const { defence, features: _, grid, h, ring, river, riverW, roads, town, w } = village;
  if (!defence) return { wall: null as Rampart | null, wallKeep: [] as Keep[] };
  const make = BUILT[defence];
  const loop = walker([...ring, ring[0]]);
  const T = loop.length;
  const at = (s: number) => loop.at(((s % T) + T) % T);
  const closed = [...ring, ring[0]];
  /** How far inside the wall a point is (less than 0: outside), and where along it. */
  const depth = (p: Point) => (pointInPoly(p, ring) ? 1 : -1) * distToPolyline(p, closed);
  const along = (p: Point) => {
    let best = Infinity;
    let s = 0;
    for (let k = 0; k < T; k += 1) {
      const d = dist(at(k).p, p);
      if (d < best) [best, s] = [d, k];
    }
    return s;
  };
  const apart = (a: number, b: number) => ((((b - a) % T) + T * 1.5) % T) - T / 2; // (the short way round)

  // ---- where the river goes through ----
  const water: [number, number][] = [];
  if (river) {
    const wet = Array.from({ length: Math.floor(T) }, (_, s) => distToPolyline(at(s).p, river) < riverW / 2 + 2.6);
    const first = wet.findIndex((v, i) => v && !wet[(i + wet.length - 1) % wet.length]);
    for (let k = 0, from = -1; first >= 0 && k <= wet.length; k++) {
      const v = k < wet.length && wet[(first + k) % wet.length];
      if (v && from < 0) from = first + k;
      if (v || from < 0) continue;
      const last = water[water.length - 1];
      if (last && from - last[1] < 12) last[1] = first + k;
      else water.push([from, first + k]);
      from = -1;
    }
  }

  // ---- a gate for every road that leaves, and the road straight through it ----
  const gates: (Rampart['gates'][number] & { s: number })[] = [];
  const IN = Math.max(5, (make.thick + make.deep) / 2 + 2.5);
  const gateFor = (r: Way, crossing: Point, inner: Point, dir: number) => {
    const wide = Math.ceil(r.w - 0.2) + 1;
    const len = wide + make.block * 2;
    let s = along(crossing);
    // (clear of the river and what stands beside it: along the wall, on the road's own side of the river)
    const room = len / 2 + (make.kind === 'stone' ? 7 : 2.5);
    for (const [a, b] of water) {
      const mid = (a + b) / 2;
      const clear = (b - a) / 2 + room;
      if (Math.abs(apart(mid, s)) >= clear) continue;
      const spots = [mid - clear, mid + clear].sort((x, y) => Math.abs(apart(s, x)) - Math.abs(apart(s, y)));
      const dry = (x: number) => !river!.some((q, i) => i > 0 && !!segmentIntersection(river![i - 1], q, inner, at(x).p));
      s = spots.find(dry) ?? spots[0];
    }
    const have = gates.find((g) => Math.abs(apart(g.s, s)) < (g.len + len) / 2 + 6);
    if (have) return have;
    const tangent = at(s).dir;
    // (turned towards the road, though never far out of line with the wall)
    const turn = Math.atan2(Math.sin(dir - (tangent - Math.PI / 2)), Math.cos(dir - (tangent - Math.PI / 2)));
    const p = at(s).p;
    const g = { x: p.x, y: p.y, a: tangent + Math.max(-0.3, Math.min(0.3, turn)), w: wide, len, d: make.thick + make.deep, over: 'road' as const, ...(make.walk ? { top: true } : {}), ...(defence === 'city' ? { rooms: true } : {}), s: ((s % T) + T) % T };
    gates.push(g);
    return g;
  };
  /** The way on outside from a gate to where the road goes: round the wall, if that is in between. */
  const outside = (g: (typeof gates)[number], pts: Point[]): Point[] => {
    const out = gatePoint(g, 0, -IN);
    let last = pts.length;
    while (last > 0 && depth(pts[last - 1]) < -7) last--;
    const rest = pts.slice(last);
    if (!rest.length) return [out, toEdge(out, g.a - Math.PI / 2, w, h)];
    const around: Point[] = [];
    if (Array.from({ length: 24 }, (_, k) => k / 24).some((k) => depth({ x: out.x + (rest[0].x - out.x) * k, y: out.y + (rest[0].y - out.y) * k }) > -3.5)) {
      const by = apart(g.s, along(rest[0]));
      const n = Math.floor(Math.abs(by) / 6);
      for (let k = 1; k < n; k++) {
        const q = at(g.s + (by * k) / n);
        around.push({ x: q.p.x + Math.sin(q.dir) * 8, y: q.p.y - Math.cos(q.dir) * 8 });
      }
    }
    return [out, ...around, ...rest];
  };
  const fine = (pts: Point[]) => pts.flatMap((p, i) => {
    const q = pts[i + 1];
    if (!q) return [p];
    const n = Math.max(1, Math.ceil(dist(p, q) / 1.5));
    return Array.from({ length: n }, (_, k) => ({ x: p.x + ((q.x - p.x) * k) / n, y: p.y + ((q.y - p.y) * k) / n }));
  });
  for (const r of roads) {
    if (r.lane) continue;
    const pts = fine(r.pts);
    const deep = pts.map(depth);
    // The stretch of it inside the wall, round its innermost point.
    const heart = deep.indexOf(Math.max(...deep));
    if (deep[heart] <= 6) continue;
    let from = heart;
    let to = heart;
    while (from > 0 && deep[from - 1] > 0) from--;
    while (to < pts.length - 1 && deep[to + 1] > 0) to++;
    // One end of it (its points from the inside out), led through a gate.
    const lead = (inner: Point[], outer: Point[]) => {
      if (!outer.length) {
        // (a road that ends inside stops short of the wall)
        const end = inner.findIndex((p, i) => i > 3 && depth(p) < 6);
        return end < 0 ? inner : inner.slice(0, end);
      }
      const crossing = inner[inner.length - 1];
      const back = inner[Math.max(0, inner.length - 6)];
      const ahead = outer[Math.min(outer.length - 1, 4)];
      const g = gateFor(r, crossing, back, Math.atan2(ahead.y - back.y, ahead.x - back.x));
      const door = gatePoint(g, 0, IN);
      let n = inner.length;
      while (n > 2 && (depth(inner[n - 1]) < IN + 1.5 || dist(inner[n - 1], door) < 4)) n--;
      return [...inner.slice(0, n), door, ...outside(g, outer)];
    };
    const ahead = lead(pts.slice(heart, to + 1), pts.slice(to + 1));
    const behind = lead(pts.slice(from, heart + 1).reverse(), pts.slice(0, from).reverse());
    r.pts = simplifyLine(easeCorners([...behind.reverse(), ...ahead.slice(1)], 2), 0.06);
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

  // ---- over the river: a town's wall goes on over it between two towers; logs stop at the banks ----
  type Opening = { from: number; to: number; start: Point; end: Point };
  const openings: Opening[] = gates.map((g) => ({ from: g.s - g.len / 2, to: g.s + g.len / 2, start: gatePoint(g, -g.len / 2, 0), end: gatePoint(g, g.len / 2, 0) }));
  const made: Rampart['gates'] = gates.map(({ s: _s, ...g }) => g);
  const ends: Point[] = [];
  for (const [a, b] of water) {
    const [p, q] = [at(a).p, at(b).p];
    const wide = dist(p, q);
    if (make.kind === 'stone' && wide <= 18) {
      const g = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, a: Math.atan2(q.y - p.y, q.x - p.x), w: wide, len: wide + 9, d: make.thick + 1.6, over: 'river' as const, top: true };
      made.push(g);
      openings.push({ from: a - 4.5, to: b + 4.5, start: gatePoint(g, -g.len / 2, 0), end: gatePoint(g, g.len / 2, 0) });
    } else {
      openings.push({ from: a, to: b, start: p, end: q });
      if (make.kind === 'stone') ends.push(p, q);
    }
  }
  openings.sort((a, b) => a.from - b.from);

  // ---- the stretches between, straight from bend to bend, with a tower at each bend (stone) ----
  const wall: Rampart = { t: 'rampart', kind: make.kind, thick: make.thick, high: make.high, ...(make.walk ? { walk: true } : {}), lines: [], towers: [], gates: made, ups: [] };
  const stretches: { pts: Point[]; atGate: boolean }[] = [];
  openings.forEach((o, i) => {
    const next = openings[(i + 1) % openings.length];
    // (two that touch have no wall between them)
    const length = next.from + (i + 1 === openings.length ? T : 0) - o.to;
    if (length < 0.3) return;
    const n = Math.max(1, Math.round(length / make.bend));
    const pts = [o.end, ...Array.from({ length: n - 1 }, (_, k) => at(o.to + (length * (k + 1)) / n).p), next.start];
    wall.lines.push(pts);
    stretches.push({ pts, atGate: gates.some((g) => dist(gatePoint(g, g.len / 2, 0), o.end) < 0.01) });
  });
  const wide = make.thick + 2;
  if (make.kind === 'stone')
    for (const pts of wall.lines)
      pts.forEach((p, i) => {
        const [a, b] = [pts[Math.max(0, i - 1)], pts[Math.min(pts.length - 1, i + 1)]];
        if ((i > 0 && i < pts.length - 1) || ends.includes(p)) wall.towers.push({ x: p.x, y: p.y, w: wide, d: wide, a: Math.atan2(b.y - a.y, b.x - a.x) });
      });

  // ---- the ways up: by every gate, and along a long stretch or one with no gate of its own ----
  const clear: Point[][] = [];
  for (const { pts, atGate } of stretches) {
    const walk = walker(pts);
    const spots: number[] = atGate ? [make.kind === 'stone' ? 1.6 : 2.4] : [];
    const every = make.walk ? 45 : 24;
    const n = Math.floor(walk.length / every);
    for (let k = 1; k <= Math.max(n, atGate ? 0 : 1); k++) spots.push((walk.length * k) / (Math.max(n, atGate ? 0 : 1) + 1));
    for (const s of spots) {
      const got = make.kind === 'stone' ? stairs(wall, pts, s, clear) : ladder(wall, pts, s, !make.walk);
      if (got) clear.push(got);
    }
  }
  tidyWall(wall);

  // ---- nothing else is built on it, up against it, or where people get to the stairs ----
  const outline = (poly: Point[], r: number): Keep => ({ pts: [...poly, poly[0]], box: boxOf(poly, r + 1.5), r });
  const wallKeep: Keep[] = [
    ...wall.lines.flatMap((l) => l.slice(1).map((q, i) => ({ pts: [l[i], q], box: boxOf([l[i], q], wall.thick / 2 + 2.5), r: wall.thick / 2 + 0.6 }))),
    ...wall.towers.map((t) => outline(rect(t.x, t.y, t.w, t.d, t.a), 0.9)),
    ...wall.gates.map((g) => outline(rect(g.x, g.y, g.len, g.d, g.a), 1.2)),
    ...clear.map((poly) => outline(poly, 0.4)),
  ];
  for (const poly of rampartSolids(wall)) grid.markPoly(poly, 6, 1);
  for (const g of wall.gates) for (const b of gateBlocks(g)) grid.markPoly(b, 6, 1);
  for (const poly of clear) grid.markPoly(poly, 1);
  return { wall, wallKeep };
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

/** Stone stairs up the inside of the wall, about `from` along a stretch; returns the ground to keep clear. */
function stairs(wall: Rampart, pts: Point[], from: number, taken: Point[][]): Point[] | null {
  const steps = wall.high / 5;
  const side = 0.42 + wall.thick / 2; // (their squares: just inside the edge of the walk)
  const { tops, solid } = squaresOf(wall);
  const inner = walker(alongside(pts, side));
  for (let k = 0; k < 60; k++) {
    // (from the gate on; in the middle of a stretch, to either side of the spot)
    const s = from < 2 ? from + k * 0.4 : from + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.4;
    if (s < 0 || s > inner.length) continue;
    const { p, dir } = inner.at(s);
    const one = 1 / Math.max(Math.abs(Math.cos(dir)), Math.abs(Math.sin(dir)));
    const step = { x: Math.cos(dir) * one, y: Math.sin(dir) * one };
    if (angleDiff(inner.at(s + one * (steps + 2)).dir, dir) > 0.01) continue; // (not round a bend)
    const path = Array.from({ length: steps + 1 }, (_, i) => onSquare({ x: p.x + step.x * i, y: p.y + step.y * i }));
    const key = (q: Point) => squareKey(q.x, q.y);
    if (path.some((q, i) => tops.has(key(q)) || (i === 0 && solid.has(key(q))))) continue;
    const last = path[steps];
    const land = [0, 1, 2, 3, 4, 5, 6, 7]
      .map((i) => ({ x: last.x + Math.round(Math.cos((i * Math.PI) / 4)), y: last.y + Math.round(Math.sin((i * Math.PI) / 4)) }))
      .filter((q) => tops.has(key(q)) && solid.has(key(q)))
      .sort((a, b) => dist(a, { x: last.x + step.x, y: last.y + step.y }) - dist(b, { x: last.x + step.x, y: last.y + step.y }))[0];
    if (!land) continue;
    const mid = { x: p.x + (step.x * (steps + 1)) / 2, y: p.y + (step.y * (steps + 1)) / 2 };
    const out = { x: -Math.sin(dir), y: Math.cos(dir) };
    const box = { x: mid.x + out.x * 0.18, y: mid.y + out.y * 0.18, w: one * steps, d: 1.2, a: dir };
    const poly = rect(box.x, box.y, box.w, box.d + 0.3, dir);
    // (every step on the stairs, their foot clear of them)
    if (path.some((q, i) => pointInPoly(q, poly) !== i > 0 && !(i > 0 && solid.has(key(q))))) continue;
    const a = { x: p.x - step.x * 4, y: p.y - step.y * 4 };
    const b = { x: p.x + step.x * (steps + 1), y: p.y + step.y * (steps + 1) };
    const clear = [a, b, { x: b.x + out.x * 2.6, y: b.y + out.y * 2.6 }, { x: a.x + out.x * 2.6, y: a.y + out.y * 2.6 }];
    // (not over the way to another, and open ground beside its foot)
    if (taken.some((q) => polysOverlap(q, clear, 0))) continue;
    const built: Rampart = { ...wall, ups: [...wall.ups, { kind: 'stairs', ...box, d: box.d + 0.3, path: [...path, land] }] };
    const off = [0, 1, 2].map((n) => onSquare({ x: path[0].x + out.x * n, y: path[0].y + out.y * n }));
    if (off.some((q, i) => solid.has(key(q)) || (i > 0 && stepBlocked({ walls: [], features: [built] }, off[i - 1], q)))) continue;
    // (nor over the foot of this one or another, nor so close that it stands on the wall's edge)
    if (rampartSolids(built).some((o) => distToPolyline(path[0], [...o, o[0]]) < 0.1)) continue;
    const now = squaresOf(built).solid;
    if (built.ups.some((u) => now.has(key(u.path[0])))) continue;
    wall.ups = built.ups;
    return clear;
  }
  return null;
}

/** A ladder up the inside of the logs, to the walk or to a lookout built there for it. */
function ladder(wall: Rampart, pts: Point[], from: number, lookout: boolean): Point[] | null {
  const walk = walker(pts);
  const towers = wall.towers;
  for (let k = 0; k < 24; k++) {
    const s = from < 3 ? from + k * 0.4 : from + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.4;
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
