// The country of open land: what grows in each biome, and the wild of an area of it: woods with
// clearings and thickets, lone trees, boulders, ponds and streams, marsh, scree, dunes, ice, lava,
// ridges and cliffs, and (on a coast) the sea and its beach. Everything comes from the seed.
//
// Light on imports: the drawing uses the tables too.

import type { Biome } from './biomes.ts';
import type { Point } from './geometry.ts';
import type { Feature, PatchKind, TreeKind } from './places.ts';
import { makeNoise, type Rng } from './random.ts';
import { blob, cutCorners, distToSegment, pointInPoly, simplify, traceOutlines } from './shapes.ts';

/** One decimal is plenty for plants and patches (keeps a big land small). */
export const r1 = (n: number) => Math.round(n * 10) / 10;
const p1 = (p: Point): Point => ({ x: r1(p.x), y: r1(p.y) });

/** A number from 0 to 1 for a seed and a few integers (the same every time). */
export function hashOf(seed: number, ...xs: number[]) {
  let h = Math.imul(seed | 0, 0x2c1b3c6d) ^ 0x297a2d39;
  for (const x of xs) {
    h = Math.imul(h ^ (x | 0), 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
  }
  return (h >>> 0) / 4294967296;
}

// ---------------------------------------------------------------------------
// What grows where
// ---------------------------------------------------------------------------

export interface Nature {
  /** Kinds of tree, with weights. */
  trees: [TreeKind, number][];
  /** Woods where the land's noise is above this (lower: more woods; 1: none). */
  woods: number;
  /** Trees in woods: how far apart, and how big (crown radius). */
  step: number;
  r: [number, number];
  /** Chance of a lone tree in each open 5 × 5 spot. */
  lone: number;
  /** Boulders per area of 50 × 50, and their size across. */
  rocks: number;
  rockSize: [number, number];
  /** Patches per area of 50 × 50: kind, how many on average, smallest and largest radius. */
  patches: [PatchKind, number, number, number][];
  /** What grows thick at the edge of the woods (difficult terrain), if anything. */
  thicket: PatchKind | null;
  /** Chance per area of 50 × 50 of a stream (water: its streams freeze in the snow). */
  stream: number;
  /** Chance per area of 50 × 50 of a ridge (an escarpment to climb) and of a high cliff. */
  ridge: number;
  cliff: number;
  /** A pond here is: water, ice, lava... */
  pond: PatchKind;
}

const N = (n: Partial<Nature> & Pick<Nature, 'trees'>): Nature => ({
  woods: 0.56,
  step: 5,
  r: [1.9, 2.9],
  lone: 0.03,
  rocks: 1.2,
  rockSize: [1.2, 3],
  patches: [],
  thicket: 'thicket',
  stream: 0.15,
  ridge: 0.05,
  cliff: 0,
  pond: 'water',
  ...n,
});

export const NATURE: Record<Biome, Nature> = {
  woodland: N({
    trees: [['leafy', 7], ['birch', 1.2], ['pine', 1.8]],
    woods: 0.54,
    step: 5.4,
    r: [2.1, 3.1],
    patches: [['mud', 0.35, 1.2, 2.5], ['water', 0.22, 2.5, 5]],
    stream: 0.2,
    ridge: 0.06,
  }),
  grassland: N({
    trees: [['leafy', 8], ['birch', 2]],
    woods: 0.66,
    lone: 0.045,
    r: [1.7, 2.6],
    rocks: 1.6,
    patches: [['water', 0.15, 2.5, 5], ['scree', 0.15, 1.5, 3]],
    stream: 0.15,
    ridge: 0.14,
  }),
  coast: N({
    trees: [['pine', 5], ['leafy', 4], ['dead', 0.6]],
    woods: 0.63,
    rocks: 2,
    patches: [['dune', 0.3, 2, 4], ['water', 0.2, 1.5, 3]],
    ridge: 0.08,
    cliff: 0.12,
  }),
  swamp: N({
    trees: [['willow', 4], ['dead', 3], ['leafy', 2.5]],
    woods: 0.55,
    step: 5.5,
    r: [1.6, 2.7],
    lone: 0.06,
    rocks: 0.3,
    rockSize: [1, 2],
    patches: [['marsh', 2.4, 4, 9], ['water', 1.6, 2, 6], ['mud', 1.6, 1.5, 3.5]],
    thicket: 'marsh',
    stream: 0.3,
    ridge: 0,
  }),
  mountain: N({
    trees: [['pine', 8], ['birch', 1], ['dead', 1]],
    woods: 0.6,
    r: [1.5, 2.3],
    step: 5.2,
    rocks: 2.6,
    rockSize: [1.5, 5],
    patches: [['scree', 2.2, 2.5, 6], ['water', 0.12, 2, 4]],
    thicket: null,
    stream: 0.22,
    ridge: 0.2,
    cliff: 0.3,
  }),
  snow: N({
    trees: [['snowy', 8.5], ['dead', 1.5]],
    woods: 0.59,
    r: [1.5, 2.3],
    step: 5.2,
    rocks: 2.2,
    patches: [['drift', 1.6, 2.5, 6], ['ice', 0.7, 2.5, 6], ['scree', 0.4, 2, 4]],
    thicket: 'drift',
    stream: 0.12,
    ridge: 0.12,
    cliff: 0.1,
    pond: 'ice',
  }),
  desert: N({
    trees: [['cactus', 7], ['dead', 2]],
    woods: 1,
    lone: 0.07,
    r: [0.5, 0.95],
    rocks: 2.4,
    rockSize: [1.5, 6],
    patches: [['dune', 2, 3, 8], ['scree', 0.5, 2, 4]],
    thicket: null,
    stream: 0,
    ridge: 0.14,
    cliff: 0.12,
    pond: 'water',
  }),
  jungle: N({
    trees: [['jungle', 7.5], ['palm', 2.5]],
    woods: 0.46,
    step: 6,
    r: [2.6, 3.8],
    lone: 0.08,
    rocks: 1,
    patches: [['mud', 1.4, 1.5, 3.5], ['water', 0.7, 2, 5]],
    stream: 0.3,
    ridge: 0.06,
  }),
  volcanic: N({
    trees: [['charred', 8], ['dead', 2]],
    woods: 0.7,
    r: [1.3, 2.2],
    rocks: 2.6,
    rockSize: [1.5, 5],
    patches: [['scree', 1.6, 2, 5], ['lava', 0.7, 1.5, 4]],
    thicket: null,
    stream: 0,
    ridge: 0.16,
    cliff: 0.2,
    pond: 'lava',
  }),
  feywild: N({
    trees: [['fey', 6], ['mushroom', 2.5], ['leafy', 1.5]],
    woods: 0.54,
    step: 5.4,
    r: [2, 3.1],
    lone: 0.05,
    patches: [['water', 0.5, 2, 5]],
    stream: 0.3,
    ridge: 0.05,
  }),
  underdark: N({
    trees: [['mushroom', 8], ['crystal', 2]],
    woods: 0.6,
    step: 5.4,
    r: [1.3, 2.6],
    lone: 0.04,
    rocks: 2.1,
    rockSize: [1.5, 4.5],
    patches: [['scree', 1.6, 2, 5], ['water', 0.6, 2, 6], ['pit', 0.3, 1.2, 2.5]],
    thicket: null,
    stream: 0.12,
    ridge: 0.12,
    cliff: 0.3,
  }),
};

/** A kind of tree for a biome. */
export function pickTree(rng: () => number, biome: Biome): TreeKind {
  const list = NATURE[biome].trees;
  let roll = rng() * list.reduce((s, [, w]) => s + w, 0);
  for (const [k, w] of list) if ((roll -= w) < 0) return k;
  return list[0][0];
}

/** How big a tree of this kind is, in its biome (crown radius). */
export function treeSize(rng: Rng, kind: TreeKind, biome: Biome, inWoods: boolean): number {
  const [a, b] = NATURE[biome].r;
  const r = inWoods ? rng.range(a, b) : rng.range(a * 0.6, b * 0.7);
  if (kind === 'cactus') return rng.range(0.45, 0.95);
  if (kind === 'crystal') return rng.range(0.7, 1.4);
  if (kind === 'dead' || kind === 'charred') return Math.min(r, rng.range(1.1, 2));
  if (kind === 'palm') return rng.range(1.5, 2.4);
  return r;
}

const noises = new Map<number, ReturnType<typeof makeNoise>>();
function noiseOf(seed: number) {
  let n = noises.get(seed);
  if (!n) {
    if (noises.size > 20) noises.clear();
    n = makeNoise(seed);
    noises.set(seed, n);
  }
  return n;
}

// ---------------------------------------------------------------------------
// The wild of an area
// ---------------------------------------------------------------------------

export interface WildArgs {
  seed: number;
  /** The country (the same all over the area). */
  biome: Biome;
  /** The area: its corner and size. */
  x0: number;
  y0: number;
  w: number;
  h: number;
  rng: Rng;
  /** Whether a spot (with this much room round it) is free of roads, farms, sites and the sea. */
  clear: (p: Point, r: number) => boolean;
  /** Things placed so far: nothing else goes there. */
  used: Point[][];
  /** Places trees keep away from (site clearings, where the party arrives): centre and radius. */
  clearings: { c: Point; r: number }[];
  /** Always a stream here (the DM asked for one). */
  stream?: boolean;
}

export interface Wild {
  features: Feature[];
  walls: number[][];
}

const edgesOf = (poly: Point[]): number[][] => poly.map((p, i) => [r1(p.x), r1(p.y), r1(poly[(i + 1) % poly.length].x), r1(poly[(i + 1) % poly.length].y)]);
const lineEdges = (pts: Point[]): number[][] => pts.slice(1).map((p, i) => [r1(pts[i].x), r1(pts[i].y), r1(p.x), r1(p.y)]);

function distToLine(p: Point, pts: Point[]) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) best = Math.min(best, distToSegment(p, pts[i], pts[i + 1]));
  return best;
}

/** A rough blob, smoothed a little and rounded (pools, marsh, scree...). */
export function patchBlob(rng: Rng, c: Point, r: number, n = 8): Point[] {
  // (the screens draw it with smooth curves through these points)
  return blob(rng, c, r, n).map(p1);
}

/**
 * The sea and its beach on a map w × h, as patches: `depth` says how far a point is out to sea
 * (positive: in the sea). Roads run on causeways (no sea right on them).
 */
export function seaPatches(depth: (x: number, y: number) => number, w: number, h: number, roads: Point[][]): Feature[] {
  const S = 2;
  const n = Math.ceil(w / S);
  const m = Math.ceil(h / S);
  const d: number[] = [];
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) d.push(depth((i + 0.5) * S, (j + 0.5) * S));
  const road = new Uint8Array(n * m);
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) road[j * n + i] = roads.some((r) => distToLine({ x: (i + 0.5) * S, y: (j + 0.5) * S }, r) < 3) ? 1 : 0;
  const onRoad = (i: number, j: number) => i >= 0 && j >= 0 && i < n && j < m && road[j * n + i] === 1;
  const out: Feature[] = [];
  const shapes = (test: (v: number) => boolean, kind: PatchKind) => {
    // (a cell over the map's edge on every side, so the rounded corners never leave a gap there)
    const at = (i: number, j: number) => d[Math.min(m - 1, Math.max(0, j)) * n + Math.min(n - 1, Math.max(0, i))];
    const loops = traceOutlines(n + 2, m + 2, (i, j) => i >= 0 && j >= 0 && i < n + 2 && j < m + 2 && test(at(i - 1, j - 1)) && !onRoad(i - 1, j - 1));
    for (const loop of loops) {
      const pts = simplify(cutCorners(cutCorners(loop.map((p) => ({ x: (p.x - 1) * S, y: (p.y - 1) * S })), 0.9), 0.45), 0.3);
      // (holes come out the other way round; they're only drawn, never tested)
      out.push({ t: 'patch', kind, poly: pts.map(p1) });
    }
  };
  shapes((v) => v > -7, 'sand');
  shapes((v) => v > 0, 'sea');
  shapes((v) => v > 7, 'deep');
  return out;
}

/** A wobbly line from a in direction `dir`, about `len` long (streams, ridges). */
function meander(rng: Rng, a: Point, dir: number, len: number, step: number, bend: number): Point[] {
  const pts = [a];
  let d = dir;
  for (let s = step; s <= len; s += step) {
    d += rng.range(-bend, bend);
    const last = pts[pts.length - 1];
    pts.push({ x: last.x + Math.cos(d) * step, y: last.y + Math.sin(d) * step });
  }
  return pts;
}

/** The wild of an area (about 50 × 50): ridges, cliffs, a stream, patches, boulders and trees. */
export function wildArea(a: WildArgs): Wild {
  const { seed, biome, x0, y0, rng } = a;
  const out: Wild = { features: [], walls: [] };
  const noise = noiseOf(seed);
  const x1 = x0 + a.w;
  const y1 = y0 + a.h;
  const nature = NATURE[biome];
  const inArea = (p: Point, m = 0) => p.x >= x0 + m && p.x < x1 - m && p.y >= y0 + m && p.y < y1 - m;
  const free = (p: Point, r: number) => a.clear(p, r) && !a.used.some((poly) => pointInPoly(p, poly) || poly.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < r + 0.6));
  const lineFree = (pts: Point[], r: number) => pts.every((p) => inArea(p, 1) && free(p, r));
  const len = Math.min(a.w, a.h);

  // A ridge (an escarpment: hard going to climb), now and then a high cliff (it blocks).
  for (const [chance, high] of [[nature.ridge, false], [nature.cliff, true]] as const) {
    if (!rng.chance(chance)) continue;
    for (let tries = 0; tries < 6; tries++) {
      const start = { x: rng.range(x0 + 6, x1 - 6), y: rng.range(y0 + 6, y1 - 6) };
      const pts = meander(rng, start, rng.range(0, Math.PI * 2), rng.range(0.28, 0.6) * len, 2.2, 0.4);
      if (!lineFree(pts, 1.5)) continue;
      const line = pts.map(p1);
      out.features.push({ t: 'cliff', pts: line, ...(high ? { high: true } : {}) });
      if (high) out.walls.push(...lineEdges(line));
      // (a band along it: nothing else stands on the edge)
      const band = [...pts.map((p, i) => offset(pts, i, 1.4)), ...pts.map((p, i) => offset(pts, i, -1.4)).reverse()];
      a.used.push(band);
      break;
    }
  }

  // A stream: from a spring to a pool (frozen in the snow).
  if (a.stream || rng.chance(nature.stream)) {
    for (let tries = 0; tries < (a.stream ? 20 : 6); tries++) {
      const start = { x: rng.range(x0 + 5, x1 - 5), y: rng.range(y0 + 5, y1 - 5) };
      const pts = meander(rng, start, rng.range(0, Math.PI * 2), rng.range(0.32, 0.68) * len, 2, 0.45);
      if (!lineFree(pts, 2.5)) continue;
      const w = rng.range(1.1, 1.9);
      const line = pts.map(p1);
      const end = pts[pts.length - 1];
      const pool = patchBlob(rng, end, rng.range(2.2, 3.8), 9);
      if (!pool.every((q) => inArea(q, 0.5) && free(q, 0.5))) continue;
      if (nature.pond === 'ice') {
        out.features.push({ t: 'patch', kind: 'ice', poly: pool });
        const ribbon = [...pts.map((p, i) => offset(pts, i, w / 2)), ...pts.map((p, i) => offset(pts, i, -w / 2)).reverse()].map(p1);
        out.features.push({ t: 'patch', kind: 'ice', poly: ribbon });
      } else {
        out.features.push({ t: 'patch', kind: 'water', poly: pool });
        out.features.push({ t: 'water', pts: line, w: r1(w) });
      }
      a.used.push(pool, [...pts.map((p, i) => offset(pts, i, w / 2 + 0.8)), ...pts.map((p, i) => offset(pts, i, -w / 2 - 0.8)).reverse()]);
      break;
    }
  }

  // Patches: pools, marsh, mud, scree, dunes, ice, lava, moss and worn ground (as many as in
  // an area of 50 × 50 for a smaller or bigger area).
  const scale = (a.w * a.h) / 2500;
  for (const [kind0, avg0, rMin, rMax] of nature.patches) {
    const avg = avg0 * scale;
    const count = Math.floor(avg) + (rng.chance(avg % 1) ? 1 : 0);
    for (let k = 0; k < count; k++) {
      const c = { x: rng.range(x0 + 4, x1 - 4), y: rng.range(y0 + 4, y1 - 4) };
      const kind: PatchKind = kind0 === 'water' ? nature.pond : kind0;
      const r = rng.range(rMin, rMax);
      // Ground that only looks different can lie under anything but buildings and roads;
      // the rest needs room.
      const soft = kind === 'moss' || kind === 'dirt' || kind === 'ash' || kind === 'glow' || kind === 'snow' || kind === 'sand';
      if (!(soft ? a.clear(c, r * 0.5) : free(c, r + 0.5))) continue;
      let poly = patchBlob(rng, c, r, r > 4.5 ? 9 : 8);
      // Dunes lie long across the wind (the same wind over the whole map).
      if (kind === 'dune') poly = stretch(poly, c, hashOf(seed, 61) * Math.PI, 1.8, 0.6);
      if (!poly.every((q) => inArea(q, 0.3) && (soft ? a.clear(q, 0) : free(q, 0.3)))) continue;
      out.features.push({ t: 'patch', kind, poly });
      if (kind === 'pit') out.walls.push(...edgesOf(poly));
      if (!soft) a.used.push(poly);
    }
  }

  // Boulders, now and then a big outcrop.
  const rocksAvg = nature.rocks * scale;
  const rocks = Math.floor(rocksAvg) + (rng.chance(rocksAvg % 1) ? 1 : 0);
  for (let k = 0; k < rocks; k++) {
    const at = { x: rng.range(x0 + 3, x1 - 3), y: rng.range(y0 + 3, y1 - 3) };
    const d = rng.range(nature.rockSize[0], nature.rockSize[1]) * (rng.chance(0.12) ? 1.8 : 1);
    if (!free(at, d / 2 + 0.6)) continue;
    const poly = blob(rng, at, d / 2, d > 3.5 ? 9 : 7).map(p1);
    out.features.push({ t: 'rock', poly });
    out.walls.push(...edgesOf(poly));
    a.used.push(poly);
    // Smaller stones tumbled round a big one.
    if (d > 3)
      for (let s = 0; s < rng.int(1, 3); s++) {
        const ang = rng.range(0, Math.PI * 2);
        const sc = { x: at.x + Math.cos(ang) * (d / 2 + 1.2), y: at.y + Math.sin(ang) * (d / 2 + 1.2) };
        const sd = rng.range(0.8, 1.4);
        if (!free(sc, sd / 2 + 0.3)) continue;
        const sp = blob(rng, sc, sd / 2, 6).map(p1);
        out.features.push({ t: 'rock', poly: sp });
        out.walls.push(...edgesOf(sp));
        a.used.push(sp);
      }
  }

  // Woods where the land's noise is high (with glades in them), the odd tree elsewhere; at the
  // woods' edge, now and then a thicket.
  const step = nature.step;
  const cleared = (p: Point, r: number) => a.clearings.some((c) => Math.hypot(p.x - c.c.x, p.y - c.c.y) < c.r + r * 0.5);
  const thickets: Point[] = [];
  for (let y = y0 + step / 2; y < y1; y += step)
    for (let x = x0 + step / 2; x < x1; x += step) {
      const p = { x: x + rng.range(-step * 0.38, step * 0.38), y: y + rng.range(-step * 0.38, step * 0.38) };
      if (!inArea(p)) continue;
      const forest = noise(p.x, p.y, 60);
      const glade = noise(p.x + 517, p.y - 291, 18) > 0.69;
      const wood = forest > nature.woods && !glade;
      const edge = forest > nature.woods - 0.035 && forest <= nature.woods;
      const roll = rng();
      if (!wood && roll > nature.lone) {
        if (edge && nature.thicket && rng.chance(0.16)) thickets.push(p);
        continue;
      }
      const kind = pickTree(rng, biome);
      const r = treeSize(rng, kind, biome, wood);
      if (cleared(p, r) || !free(p, Math.min(r * 0.55, 1.4))) continue;
      out.features.push({ t: 'tree', x: r1(p.x), y: r1(p.y), r: r1(r), ...(kind === 'leafy' ? {} : { kind }) });
    }
  for (const c of thickets) {
    const kind = nature.thicket ?? 'thicket';
    const r = rng.range(1.6, 3);
    if (cleared(c, r) || !free(c, r)) continue;
    const poly = patchBlob(rng, c, r, 8);
    if (!poly.every((q) => inArea(q, 0.3) && free(q, 0.2))) continue;
    out.features.push({ t: 'patch', kind, poly });
    a.used.push(poly);
  }
  return out;
}

/** A shape stretched about c: by `along` in direction a, by `across` square to it. */
function stretch(poly: Point[], c: Point, a: number, along: number, across: number): Point[] {
  const u = { x: Math.cos(a), y: Math.sin(a) };
  return poly.map((p) => {
    const dx = p.x - c.x;
    const dy = p.y - c.y;
    const l = (dx * u.x + dy * u.y) * along;
    const k = (-dx * u.y + dy * u.x) * across;
    return p1({ x: c.x + u.x * l - u.y * k, y: c.y + u.y * l + u.x * k });
  });
}

/** The point `i` of a line, moved sideways by d. */
function offset(pts: Point[], i: number, d: number): Point {
  const a = pts[Math.max(0, i - 1)];
  const b = pts[Math.min(pts.length - 1, i + 1)];
  const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { x: pts[i].x - ((b.y - a.y) / l) * d, y: pts[i].y + ((b.x - a.x) / l) * d };
}

// ---------------------------------------------------------------------------
// Round a village or a town: the same country
// ---------------------------------------------------------------------------

/**
 * Patches of the village's biome on its open ground (pools and marsh round a swamp village,
 * dunes round a desert one...), `free` saying where there's room. About as many per area as
 * in open land.
 */
export function villagePatches(rng: Rng, biome: Biome, w: number, h: number, free: (poly: Point[]) => boolean): Feature[] {
  const out: Feature[] = [];
  const nature = NATURE[biome];
  const areas = (w * h) / 2500;
  for (const [kind0, avg, rMin, rMax] of nature.patches) {
    const kind: PatchKind = kind0 === 'water' ? nature.pond : kind0;
    if (kind === 'pit') continue;
    const count = Math.round(avg * areas * 0.8);
    for (let k = 0; k < count; k++) {
      const c = { x: rng.range(4, w - 4), y: rng.range(4, h - 4) };
      const poly = patchBlob(rng, c, rng.range(rMin, rMax), 8);
      if (poly.some((q) => q.x < 1 || q.y < 1 || q.x > w - 1 || q.y > h - 1) || !free(poly)) continue;
      out.push({ t: 'patch', kind, poly });
    }
  }
  return out;
}
