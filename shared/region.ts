// The regional (travel) map: a whole stretch of country, made from one seed. Sea and coasts,
// islands, lakes and rivers running to the sea, land of different biomes, mountain ranges,
// hills and forests, and names for the lands and seas. Everything is in miles (the map is
// REGION wide and high); the land is worked out on a grid of RES cells per mile.
//
// The screens draw it (client/src/components/RegionMap.tsx); `biomeAt` tells other code what
// country a spot on the map lies in.

import type { Biome } from './biomes.ts';
import type { Point } from './geometry.ts';
import { makeNoise, makeRng, type Rng } from './random.ts';
import { traceOutlines } from './shapes.ts';
import { REGION, defaultPin } from './travel.ts';

/** Grid cells per mile. */
export const RES = 2;
const COLS = REGION.w * RES;
const ROWS = REGION.h * RES;

/** The order of biomes in `Region.biome` (index + 1; 0 is sea). */
export const REGION_BIOMES: Biome[] = ['woodland', 'grassland', 'coast', 'swamp', 'mountain', 'snow', 'desert', 'jungle', 'volcanic', 'feywild'];

export type StampKind = 'leaf' | 'pine' | 'palm' | 'dead' | 'fey' | 'peak' | 'snowpeak' | 'volcano' | 'hill' | 'dune' | 'reeds';
/** Something drawn on the map: a tree, a peak, a hill… `s` is its size (about a mile). */
export interface Stamp {
  k: StampKind;
  x: number;
  y: number;
  s: number;
}

export interface RegionLabel {
  name: string;
  /** The line the name is written along (left to right). */
  pts: Point[];
  /** Letter height, in miles. */
  size: number;
  sea?: boolean;
}

export interface Region {
  seed: number;
  /** The name of the whole land (for the banner). */
  name: string;
  /** Per grid cell (COLS × ROWS): 0 sea, else REGION_BIOMES index + 1. Lakes count as land. */
  biome: Uint8Array;
  /** Per cell: lake or river water. */
  water: Uint8Array;
  /** Per cell: height (sea below 0, mountains about 1). */
  height: Float32Array;
  /** Per cell: miles to the nearest land (sea) or 0 (land). */
  seaDist: Float32Array;
  /** Outlines of the land (closed, in miles). */
  coasts: Point[][];
  /** Lines in the sea following the coast, at 1, 2.2 and 3.8 miles out. */
  shallows: Point[][][];
  lakes: Point[][];
  rivers: Point[][];
  stamps: Stamp[];
  labels: RegionLabel[];
  /** Faint borders between the lands (open lines, inland only). */
  borders: Point[][];
}

const idx = (cx: number, cy: number) => cy * COLS + cx;
const inside = (cx: number, cy: number) => cx >= 0 && cy >= 0 && cx < COLS && cy < ROWS;
const cellOf = (x: number, y: number) => ({ cx: Math.min(COLS - 1, Math.max(0, Math.floor(x * RES))), cy: Math.min(ROWS - 1, Math.max(0, Math.floor(y * RES))) });
const smoothstep = (a: number, b: number, t: number) => {
  const u = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
};

/** What country a spot (in miles) lies in. Sea and lakes count as coast. */
export function biomeAt(region: Region, x: number, y: number): Biome {
  const { cx, cy } = cellOf(x, y);
  const b = region.biome[idx(cx, cy)];
  if (!b || region.water[idx(cx, cy)]) return 'coast';
  return REGION_BIOMES[b - 1];
}

/**
 * The biome a new place should have if it is pinned at this spot: the country there; on a
 * river or lake the country beside it; out at sea, coast.
 */
export function suggestBiome(region: Region, pin: Point): Biome {
  if (isLand(region, pin.x, pin.y)) return biomeAt(region, pin.x, pin.y);
  const { cx, cy } = cellOf(pin.x, pin.y);
  if (!region.biome[idx(cx, cy)]) return 'coast';
  for (let r = 1; r <= 4 * RES; r++)
    for (let a = 0; a < 16; a++) {
      const x = pin.x + (Math.cos((a / 16) * Math.PI * 2) * r) / RES;
      const y = pin.y + (Math.sin((a / 16) * Math.PI * 2) * r) / RES;
      if (isLand(region, x, y)) return biomeAt(region, x, y);
    }
  return 'coast';
}

/** Whether a spot (in miles) is dry land (not sea, lake or river). */
export function isLand(region: Region, x: number, y: number) {
  const { cx, cy } = cellOf(x, y);
  return region.biome[idx(cx, cy)] > 0 && !region.water[idx(cx, cy)];
}

// ---------------------------------------------------------------------------
// Names (original syllables)
// ---------------------------------------------------------------------------

const N_START = ['Ar', 'Bel', 'Cor', 'Dun', 'El', 'Fen', 'Gal', 'Hal', 'Ir', 'Kel', 'Lor', 'Mar', 'Nor', 'Os', 'Pel', 'Ras', 'Sil', 'Tor', 'Ul', 'Val', 'Wyn', 'Yr', 'Zan', 'Ash', 'Bryn', 'Cal', 'Dra', 'Eld', 'Gor', 'Hel', 'Mor', 'Thal', 'Kir', 'Ves', 'Om', 'Tam'];
const N_MID = ['a', 'e', 'i', 'o', 'an', 'en', 'ar', 'or', 'il', 'ur', 'ed', 'ith', 'ol', 'am'];
const N_END = ['dor', 'mere', 'vale', 'land', 'ia', 'mark', 'wyn', 'reach', 'moor', 'heim', 'fell', 'gard', 'shire', 'ara', 'ion', 'oth', 'mor', 'ven', 'esse', 'kar'];
const SEA_ADJ = ['Grey', 'Silver', 'Stormy', 'Whispering', 'Pale', 'Iron', 'Sunken', 'Shivering', 'Amber', 'Glass'];

function properName(rng: Rng, used: Set<string>) {
  for (let i = 0; i < 20; i++) {
    let n = rng.pick(N_START) + (rng.chance(0.45) ? rng.pick(N_MID) : '') + rng.pick(N_END);
    n = n.replace(/([aeiou])\1/g, '$1');
    if (n.length <= 11 && !used.has(n)) {
      used.add(n);
      return n;
    }
  }
  return rng.pick(N_START) + rng.pick(N_END);
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** Rounds a closed loop (Chaikin), with a little wobble so it looks drawn by hand. */
function smoothLoop(loop: Point[], iterations: number): Point[] {
  let out = loop;
  for (let k = 0; k < iterations; k++) {
    const next: Point[] = [];
    for (let i = 0; i < out.length; i++) {
      const a = out[i];
      const b = out[(i + 1) % out.length];
      next.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 }, { x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
    }
    out = next;
  }
  return out;
}

/** Drops points that barely change an open line (Douglas–Peucker; keeps both ends). */
function simplifyOpen(l: Point[], tolerance: number): Point[] {
  if (l.length < 3) return l;
  const keep = new Uint8Array(l.length);
  keep[0] = keep[l.length - 1] = 1;
  const stack: [number, number][] = [[0, l.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const a = l[i];
    const b = l[j];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    let far = -1;
    let farD = tolerance;
    for (let k = i + 1; k < j; k++) {
      const p = l[k];
      const d = len < 1e-9 ? Math.hypot(p.x - a.x, p.y - a.y) : Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / len;
      if (d > farD) {
        farD = d;
        far = k;
      }
    }
    if (far < 0) continue;
    keep[far] = 1;
    stack.push([i, far], [far, j]);
  }
  return l.filter((_, k) => keep[k]);
}

/** The same for a closed loop. */
function simplifyLoop(l: Point[], tolerance: number): Point[] {
  const half = l.length >> 1;
  if (half < 3) return l;
  return [...simplifyOpen(l.slice(0, half + 1), tolerance).slice(0, -1), ...simplifyOpen([...l.slice(half), l[0]], tolerance).slice(0, -1)];
}

const round2 = (p: Point): Point => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 });

/** Smooth outlines (in miles) round the cells where `open` is true. Small specks are dropped. */
function outlines(open: (cx: number, cy: number) => boolean, minCells: number, wobble: (p: Point) => Point): Point[][] {
  const loops = traceOutlines(COLS, ROWS, (x, y) => inside(x, y) && open(x, y));
  const out: Point[][] = [];
  for (const loop of loops) {
    let area = 0;
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      area += a.x * b.y - b.x * a.y;
    }
    if (Math.abs(area) / 2 < minCells) continue;
    // Corners to miles, with points in between so the wobble bends the long straight edges.
    const dense: Point[] = [];
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      const n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y)));
      for (let j = 0; j < n; j++) dense.push({ x: (a.x + ((b.x - a.x) * j) / n) / RES, y: (a.y + ((b.y - a.y) * j) / n) / RES });
    }
    let relaxed = dense;
    for (let k = 0; k < 3; k++)
      relaxed = relaxed.map((p, j) => {
        const a = relaxed[(j + relaxed.length - 1) % relaxed.length];
        const b = relaxed[(j + 1) % relaxed.length];
        return { x: (a.x + p.x * 2 + b.x) / 4, y: (a.y + p.y * 2 + b.y) / 4 };
      });
    const pts = smoothLoop(relaxed.map(wobble), 2);
    out.push(simplifyLoop(pts, 0.05).map(round2));
  }
  return out;
}

/** A min-heap of numbers by key (plain arrays: no objects to collect). */
class Heap {
  private ks: number[] = [];
  private vs: number[] = [];
  get size() {
    return this.ks.length;
  }
  push(v: number, k: number) {
    const ks = this.ks;
    const vs = this.vs;
    let i = ks.length;
    ks.push(k);
    vs.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (ks[p] <= k) break;
      ks[i] = ks[p];
      vs[i] = vs[p];
      i = p;
    }
    ks[i] = k;
    vs[i] = v;
  }
  pop(): number {
    const ks = this.ks;
    const vs = this.vs;
    const top = vs[0];
    const k = ks.pop()!;
    const v = vs.pop()!;
    const n = ks.length;
    if (n) {
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        if (l >= n) break;
        const m = l + 1 < n && ks[l + 1] < ks[l] ? l + 1 : l;
        if (ks[m] >= k) break;
        ks[i] = ks[m];
        vs[i] = vs[m];
        i = m;
      }
      ks[i] = k;
      vs[i] = v;
    }
    return top;
  }
}

const NB = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
] as const;

// ---------------------------------------------------------------------------
// The generator
// ---------------------------------------------------------------------------

const cache = new Map<number, Region>();

/** The regional map for a seed (the same on every screen). Kept for the last few seeds. */
export function generateRegion(seed: number): Region {
  const hit = cache.get(seed);
  if (hit) return hit;
  const r = makeRegion(seed);
  cache.set(seed, r);
  if (cache.size > 4) cache.delete(cache.keys().next().value!);
  return r;
}

function makeRegion(seed: number): Region {
  const rng = makeRng(seed ^ 0x5eed);
  const nShape = makeNoise(seed);
  const nDetail = makeNoise(seed + 11);
  const nRidge = makeNoise(seed + 23);
  const nRange = makeNoise(seed + 31);
  const nTemp = makeNoise(seed + 41);
  const nWet = makeNoise(seed + 53);
  const nWood = makeNoise(seed + 67);
  const nHill = makeNoise(seed + 79);
  const nWobble = makeNoise(seed + 97);
  const W = REGION.w;
  const H = REGION.h;
  const N = COLS * ROWS;

  // ---- the shape of the land: which sides have sea, plus a few islands ----
  const sides = [0, 1, 2, 3].map(() => (rng.chance(0.6) ? rng.range(0.1, 0.26) : 0));
  if (sides.every((s) => !s)) sides[rng.int(0, 3)] = rng.range(0.16, 0.3);
  const islands = Array.from({ length: rng.int(1, 4) }, () => ({ x: rng.range(6, W - 6), y: rng.range(5, H - 5), r: rng.range(2.5, 6) }));
  const sea = (x: number, y: number) => {
    // Sides (top, right, bottom, left): falls off towards each side with sea.
    // (bent by noise, so no coast runs straight along the edge)
    const bend = (k: number) => (nWobble(x + k * 211, y - k * 137, 26) - 0.5) * 0.4;
    const d = [y / H, (W - x) / W, (H - y) / H, x / W];
    let fall = 0;
    for (let i = 0; i < 4; i++) if (sides[i]) fall = Math.max(fall, 1 - smoothstep(0, sides[i] * 1.7, d[i] + bend(i + 1) * (i % 2 ? H / W : 1)));
    return fall;
  };
  const height = new Float32Array(N);
  const SEA_LEVEL = 0.5;
  // Where new places are pinned until the DM moves them: always on land.
  const PINNED = Array.from({ length: 8 }, (_, k) => defaultPin(k));
  for (let cy = 0; cy < ROWS; cy++)
    for (let cx = 0; cx < COLS; cx++) {
      const x = (cx + 0.5) / RES;
      const y = (cy + 0.5) / RES;
      let e = 0.5 * nShape(x, y, 46) + 0.32 * nDetail(x, y, 15) + 0.18 * nDetail(x + 300, y, 5);
      e = e * 0.9 + 0.21 - sea(x, y) * 0.62;
      // The middle of the map is always land (that's where new places are pinned).
      const mid = Math.hypot((x - W / 2) / (W * 0.4), (y - H / 2) / (H * 0.4));
      if (mid < 1) e += 0.16 * (1 - mid) * (1 - mid);
      for (const p of PINNED) {
        const dd = Math.hypot(x - p.x, y - p.y) / 4.5;
        if (dd < 1) e = Math.max(e, SEA_LEVEL + 0.03 * (1 - dd) + (nDetail(x, y, 4) - 0.5) * 0.02);
      }
      for (const isl of islands) {
        const dd = Math.hypot(x - isl.x, y - isl.y) / isl.r;
        if (dd < 1.3) e = Math.max(e, SEA_LEVEL - 0.1 + (1 - dd) * 0.25 + (nDetail(x, y, 3) - 0.5) * 0.2);
      }
      height[idx(cx, cy)] = e - SEA_LEVEL;
    }

  // ---- mountain ranges: ridges, only in some stretches ----
  const ridge = new Float32Array(N);
  const rangeBias = rng.range(0.48, 0.6);
  for (let cy = 0; cy < ROWS; cy++)
    for (let cx = 0; cx < COLS; cx++) {
      const i = idx(cx, cy);
      if (height[i] <= 0) continue;
      const x = (cx + 0.5) / RES;
      const y = (cy + 0.5) / RES;
      const rd = 1 - Math.abs(2 * nRidge(x, y, 34) - 1);
      const zone = smoothstep(rangeBias, rangeBias + 0.14, nRange(x, y, 40));
      const inland = smoothstep(0, 0.06, height[i]);
      ridge[i] = Math.pow(rd, 6) * zone * inland;
      height[i] += ridge[i] * 0.9 + height[i] * 0.4;
    }

  // ---- distance to land (sea) and to sea (land), in miles ----
  const seaDist = new Float32Array(N).fill(1e9);
  const landDist = new Float32Array(N).fill(1e9);
  const chamfer = (dist: Float32Array, src: (i: number) => boolean) => {
    for (let i = 0; i < N; i++) if (src(i)) dist[i] = 0;
    for (let pass = 0; pass < 2; pass++) {
      const fwd = pass === 0;
      for (let k = 0; k < N; k++) {
        const i = fwd ? k : N - 1 - k;
        const cx = i % COLS;
        const cy = (i / COLS) | 0;
        let d = dist[i];
        const s = fwd ? -1 : 1;
        const ny = cy + s;
        const one = 1 / RES;
        const diag = Math.SQRT2 / RES;
        if (cx + s >= 0 && cx + s < COLS) d = Math.min(d, dist[i + s] + one);
        if (ny >= 0 && ny < ROWS) {
          const row = ny * COLS;
          d = Math.min(d, dist[row + cx] + one);
          if (cx > 0) d = Math.min(d, dist[row + cx - 1] + diag);
          if (cx < COLS - 1) d = Math.min(d, dist[row + cx + 1] + diag);
        }
        dist[i] = d;
      }
    }
  };
  chamfer(seaDist, (i) => height[i] > 0);
  chamfer(landDist, (i) => height[i] <= 0);

  // ---- climate: colder one way, a dry and a wet side ----
  const coldAngle = rng.chance(0.7) ? -Math.PI / 2 + rng.range(-0.5, 0.5) : rng.range(0, Math.PI * 2);
  const warmth = rng.range(-0.18, 0.2);
  const wetness = rng.range(-0.12, 0.12);
  const temp = (x: number, y: number, h: number) => {
    const along = ((x - W / 2) * Math.cos(coldAngle) + (y - H / 2) * Math.sin(coldAngle)) / (W * 0.5);
    return 0.5 + warmth - along * 0.42 + (nTemp(x, y, 50) - 0.5) * 0.35 - Math.max(0, h - 0.3) * 0.5;
  };
  const wet = (x: number, y: number, d: number) => nWet(x, y, 32) + wetness + 0.12 * (1 - smoothstep(0, 12, d)) - 0.1;

  const biome = new Uint8Array(N);
  const B = (b: Biome) => REGION_BIOMES.indexOf(b) + 1;
  for (let cy = 0; cy < ROWS; cy++)
    for (let cx = 0; cx < COLS; cx++) {
      const i = idx(cx, cy);
      const h = height[i];
      if (h <= 0) continue;
      const x = (cx + 0.5) / RES;
      const y = (cy + 0.5) / RES;
      const t = temp(x, y, h);
      const m = wet(x, y, landDist[i]);
      let b: Biome;
      if (ridge[i] > 0.28) b = t < 0.22 ? 'snow' : 'mountain';
      else if (t < 0.2) b = 'snow';
      else if (t > 0.66 && m < 0.48) b = 'desert';
      else if (t > 0.64 && m > 0.6) b = 'jungle';
      else if (m > 0.66 && h < 0.16) b = 'swamp';
      else if (landDist[i] < 1.3 && t > 0.3) b = 'coast';
      else if (m > 0.47) b = 'woodland';
      else b = 'grassland';
      biome[i] = B(b);
    }
  // A volcano, sometimes; a fey wood, now and then.
  const stamps: Stamp[] = [];
  const pickCell = (ok: (i: number) => boolean, tries = 400) => {
    for (let n = 0; n < tries; n++) {
      const cx = rng.int(8, COLS - 9);
      const cy = rng.int(8, ROWS - 9);
      if (ok(idx(cx, cy))) return { cx, cy };
    }
    return null;
  };
  const paint = (c: { cx: number; cy: number }, miles: number, b: Biome, ok: (i: number) => boolean) => {
    const R = miles * RES;
    for (let dy = -R; dy <= R; dy++)
      for (let dx = -R; dx <= R; dx++) {
        const nx = c.cx + dx;
        const ny = c.cy + dy;
        if (!inside(nx, ny)) continue;
        const wob = 0.75 + nWobble(nx, ny, 6) * 0.5;
        if (Math.hypot(dx, dy) > R * wob) continue;
        const i = idx(nx, ny);
        if (height[i] > 0 && ok(i)) biome[i] = B(b);
      }
  };
  if (rng.chance(0.4)) {
    const c = pickCell((i) => ridge[i] > 0.3 && seaDist[i] === 0);
    if (c) {
      paint(c, rng.range(4, 6.5), 'volcanic', () => true);
      stamps.push({ k: 'volcano', x: (c.cx + 0.5) / RES, y: (c.cy + 0.5) / RES + 1, s: 1.9 });
    }
  }
  if (rng.chance(0.3)) {
    const c = pickCell((i) => biome[i] === B('woodland') && landDist[i] > 4);
    if (c) paint(c, rng.range(3, 4.5), 'feywild', (i) => biome[i] === B('woodland') || biome[i] === B('grassland'));
  }

  // ---- rivers: from the hills down to the sea (each spot knows its way down) ----
  const down = new Int32Array(N).fill(-1);
  const filled = new Float32Array(N);
  {
    const seen = new Uint8Array(N);
    const heap = new Heap();
    for (let i = 0; i < N; i++) {
      const cx = i % COLS;
      const cy = (i / COLS) | 0;
      const edge = cx === 0 || cy === 0 || cx === COLS - 1 || cy === ROWS - 1;
      if (height[i] <= 0 || edge) {
        seen[i] = 1;
        filled[i] = height[i];
        if (height[i] <= 0 ? seaDist[i] === 0 || landDist[i] <= 1 / RES : true) heap.push(i, height[i]);
      }
    }
    while (heap.size) {
      const i = heap.pop();
      const cx = i % COLS;
      const cy = (i / COLS) | 0;
      for (const [dx, dy] of NB) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (!inside(nx, ny)) continue;
        const j = idx(nx, ny);
        if (seen[j]) continue;
        seen[j] = 1;
        filled[j] = Math.max(height[j], filled[i] + 1e-4);
        down[j] = i;
        heap.push(j, filled[j]);
      }
    }
  }
  const nearPin = (c: number, miles: number) => {
    const x = ((c % COLS) + 0.5) / RES;
    const y = (((c / COLS) | 0) + 0.5) / RES;
    return PINNED.some((p) => Math.hypot(p.x - x, p.y - y) < miles);
  };
  const water = new Uint8Array(N);
  const riverOf = new Int16Array(N).fill(-1);
  const rivers: Point[][] = [];
  const sources: { cx: number; cy: number }[] = [];
  for (let n = 0; n < 900 && sources.length < rng.int(6, 10); n++) {
    const cx = rng.int(4, COLS - 5);
    const cy = rng.int(4, ROWS - 5);
    const i = idx(cx, cy);
    const b = REGION_BIOMES[biome[i] - 1];
    if (!biome[i] || b === 'desert' || landDist[i] < 8) continue;
    if (!(ridge[i] > 0.06 && ridge[i] < 0.3) && !(height[i] > 0.3 && rng.chance(0.3))) continue;
    if (sources.some((s) => Math.hypot(s.cx - cx, s.cy - cy) < 12 * RES)) continue;
    sources.push({ cx, cy });
  }
  const riverCells: number[][] = [];
  for (const s of sources) {
    const cells: number[] = [];
    let i = idx(s.cx, s.cy);
    let joined = false;
    for (let guard = 0; guard < N && i >= 0; guard++) {
      cells.push(i);
      if (height[i] <= 0) break;
      if (riverOf[i] >= 0) {
        joined = true;
        break;
      }
      i = down[i];
    }
    if (cells.length < 10 * RES || (!joined && height[cells[cells.length - 1]] > 0)) continue;
    if (cells.some((c) => nearPin(c, 1.4))) continue;
    for (const c of cells) if (riverOf[c] < 0) riverOf[c] = riverCells.length;
    riverCells.push(cells);
  }
  // Lakes: on some of the rivers, out in the lowlands.
  const lakes: Point[][] = [];
  const lakeCells = new Uint8Array(N);
  for (const cells of riverCells) {
    if (!rng.chance(0.5)) continue;
    const at = cells.findIndex((c, k) => k > cells.length * 0.3 && ridge[c] < 0.05 && landDist[c] > 4);
    if (at < 0) continue;
    const c = cells[at];
    paintLake(c % COLS, (c / COLS) | 0, rng.range(1.3, 2.6));
  }
  for (let n = 0; n < rng.int(0, 2); n++) {
    const c = pickCell((i) => height[i] > 0.03 && ridge[i] < 0.05 && landDist[i] > 6 && REGION_BIOMES[biome[i] - 1] !== 'desert');
    if (c) paintLake(c.cx, c.cy, rng.range(1, 2));
  }
  function paintLake(cx: number, cy: number, miles: number) {
    const R = Math.ceil(miles * RES * 1.4);
    for (let dy = -R; dy <= R; dy++)
      for (let dx = -R; dx <= R; dx++) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (!inside(nx, ny)) continue;
        const wob = 0.7 + nWobble(nx * 3, ny * 3, 5) * 0.6;
        const i = idx(nx, ny);
        if (Math.hypot(dx, dy * 1.3) <= miles * RES * wob && height[i] > 0 && landDist[i] > 1.5 && !nearPin(i, 1.6)) lakeCells[i] = 1;
      }
  }
  const wob = (amount: number, scale: number) => (p: Point): Point => ({
    x: p.x + (nWobble(p.x, p.y, scale) - 0.5) * amount,
    y: p.y + (nWobble(p.x + 500, p.y, scale) - 0.5) * amount,
  });
  lakes.push(...outlines((cx, cy) => lakeCells[idx(cx, cy)] === 1, 3, wob(0.6, 2)));
  for (let i = 0; i < N; i++) if (lakeCells[i]) water[i] = 1;
  for (const cells of riverCells) {
    // Through the middle of each cell, wandering a little; joins and mouths meet the line they reach.
    const pts = cells.map((c) => {
      const p = { x: ((c % COLS) + 0.5) / RES, y: (((c / COLS) | 0) + 0.5) / RES };
      return { x: p.x + (nWobble(p.x * 2, p.y * 2, 3) - 0.5) * 0.9, y: p.y + (nWobble(p.x * 2 + 99, p.y * 2, 3) - 0.5) * 0.9 };
    });
    const step = pts.filter((_, k) => k % 2 === 0 || k === pts.length - 1);
    let line = step;
    for (let k = 0; k < 3; k++) {
      const next: Point[] = [line[0]];
      for (let j = 0; j < line.length - 1; j++) {
        const a = line[j];
        const b = line[j + 1];
        next.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 }, { x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
      }
      next.push(line[line.length - 1]);
      line = next;
    }
    rivers.push(simplifyOpen(line, 0.05).map(round2));
    for (const c of cells) if (height[c] > 0) water[c] = water[c] || 2;
  }

  // ---- coasts and the lines in the sea that follow them ----
  const coastWobble = wob(0.9, 3);
  const coasts = outlines((cx, cy) => height[idx(cx, cy)] > 0, 2, coastWobble);
  const shallows = [1, 2.2, 3.8].map((d) => outlines((cx, cy) => seaDist[idx(cx, cy)] <= d, 3, wob(0.8 + d * 0.2, 4)));

  // ---- stamps: trees, peaks, hills, dunes, reeds ----
  const scatter = (spacing: number, fn: (x: number, y: number, i: number) => void) => {
    for (let y = spacing / 2; y < H; y += spacing * 0.86)
      for (let x = spacing / 2 + ((y / spacing) % 2 ? spacing / 2 : 0); x < W; x += spacing) {
        const px = x + rng.range(-0.4, 0.4) * spacing;
        const py = y + rng.range(-0.4, 0.4) * spacing;
        if (px < 0.8 || py < 1.2 || px > W - 0.8 || py > H - 0.4) continue;
        const { cx, cy } = cellOf(px, py);
        fn(px, py, idx(cx, cy));
      }
  };
  const dry = (i: number) => biome[i] > 0 && !water[i] && !lakeCells[i];
  const nearWater = (x: number, y: number, r: number) => {
    for (const [dx, dy] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) {
      const { cx, cy } = cellOf(x + dx, y + dy);
      const i = idx(cx, cy);
      if (!biome[i] || water[i]) return true;
    }
    return false;
  };
  const volcano = stamps.find((s) => s.k === 'volcano');
  scatter(1.9, (x, y, i) => {
    if (!dry(i) || ridge[i] < 0.24 || nearWater(x, y, 0.7)) return;
    if (volcano && Math.hypot(x - volcano.x, y - volcano.y) < 2.2) return;
    const b = REGION_BIOMES[biome[i] - 1];
    const s = 0.8 + Math.min(0.9, ridge[i]) * 0.9 + rng.range(-0.1, 0.15);
    stamps.push({ k: b === 'snow' || ridge[i] > 0.75 ? 'snowpeak' : 'peak', x, y, s });
  });
  scatter(2.6, (x, y, i) => {
    const b = REGION_BIOMES[biome[i] - 1];
    if (!dry(i) || ridge[i] > 0.2 || nearWater(x, y, 0.8)) return;
    if (b === 'desert') {
      if (nHill(x, y, 9) > 0.45) stamps.push({ k: 'dune', x, y, s: rng.range(0.8, 1.2) });
      return;
    }
    const hilly = ridge[i] > 0.08 || nHill(x, y, 10) > 0.72;
    if (hilly && b !== 'swamp' && b !== 'coast') stamps.push({ k: 'hill', x, y, s: rng.range(0.8, 1.15) + ridge[i] });
  });
  scatter(1.05, (x, y, i) => {
    const b = REGION_BIOMES[biome[i] - 1];
    if (!dry(i) || ridge[i] > 0.2 || nearWater(x, y, 0.5)) return;
    const f = nWood(x, y, 14) * 0.75 + nWood(x + 70, y, 4) * 0.25;
    const s = rng.range(0.75, 1);
    if (b === 'woodland' && f > 0.5) stamps.push({ k: f > 0.6 || temp(x, y, height[i]) < 0.32 ? (rng.chance(0.5) ? 'pine' : 'leaf') : 'leaf', x, y, s });
    else if (b === 'jungle' && f > 0.36) stamps.push({ k: 'palm', x, y, s: s * 1.1 });
    else if (b === 'feywild' && f > 0.35) stamps.push({ k: 'fey', x, y, s });
    else if (b === 'snow' && f > 0.55) stamps.push({ k: 'pine', x, y, s: s * 0.9 });
    else if (b === 'mountain' && f > 0.62) stamps.push({ k: 'pine', x, y, s: s * 0.85 });
    else if (b === 'grassland' && f > 0.68) stamps.push({ k: 'leaf', x, y, s: s * 0.9 });
    else if (b === 'swamp') {
      if (f > 0.55) stamps.push({ k: 'dead', x, y, s });
      else if (rng.chance(0.35)) stamps.push({ k: 'reeds', x, y, s: s * 0.8 });
    } else if (b === 'volcanic' && f > 0.7) stamps.push({ k: 'dead', x, y, s: s * 0.8 });
  });
  // Drawn from the back (top) to the front, so the nearer ones overlap.
  stamps.sort((a, b) => a.y - b.y || a.x - b.x);
  for (const s of stamps) {
    s.x = Math.round(s.x * 100) / 100;
    s.y = Math.round(s.y * 100) / 100;
    s.s = Math.round(s.s * 100) / 100;
  }

  // ---- names: a few lands, the seas ----
  const used = new Set<string>();
  const labels: RegionLabel[] = [];
  const realm = properName(rng, used);
  const landCells: number[] = [];
  for (let i = 0; i < N; i += 3) if (height[i] > 0 && landDist[i] > 2) landCells.push(i);
  const centres: Point[] = [];
  const count = Math.min(5, Math.max(2, Math.round(landCells.length / 1400)));
  for (let k = 0; k < count && landCells.length; k++) {
    let best = -1;
    let bestD = -1;
    for (let n = 0; n < 60; n++) {
      const c = landCells[rng.int(0, landCells.length - 1)];
      const p = { x: ((c % COLS) + 0.5) / RES, y: (((c / COLS) | 0) + 0.5) / RES };
      const d = Math.min(1e9, ...centres.map((q) => Math.hypot(q.x - p.x, (q.y - p.y) * 1.4))) + landDist[c] * 0.5;
      if (d > bestD) {
        bestD = d;
        best = c;
      }
    }
    if (best >= 0) centres.push({ x: ((best % COLS) + 0.5) / RES, y: (((best / COLS) | 0) + 0.5) / RES });
  }
  const borders = landBorders(centres, height, landDist, nWobble);
  for (const c of centres) {
    // The cells nearest this centre: where the name goes and how long it can be.
    let sx = 0;
    let sy = 0;
    let n = 0;
    let minX = 1e9;
    let maxX = -1e9;
    for (const i of landCells) {
      const p = { x: ((i % COLS) + 0.5) / RES, y: (((i / COLS) | 0) + 0.5) / RES };
      const mine = centres.every((q) => q === c || Math.hypot(q.x - p.x, q.y - p.y) >= Math.hypot(c.x - p.x, c.y - p.y));
      if (!mine) continue;
      sx += p.x;
      sy += p.y;
      n++;
      if (Math.abs(p.y - c.y) < 3) {
        minX = Math.min(minX, p.x);
        maxX = Math.max(maxX, p.x);
      }
    }
    if (n < 60) continue;
    const name = properName(rng, used);
    const at = { x: sx / n, y: sy / n };
    const span = Math.min(maxX - minX, 46) * 0.8;
    const size = Math.max(2.6, Math.min(5.2, span / (name.length * 0.82)));
    labels.push({ name, size: Math.round(size * 10) / 10, pts: arc(at, Math.max(span, name.length * size * 1.05), rng.range(-0.18, 0.18), rng.range(-0.12, 0.12), size) });
  }
  // Seas: one or two names out in the open water, clear of the land, the banner, the
  // compass and the scale in the corners.
  const corners = [
    { x0: 0, y0: 0, x1: 22, y1: 30 },
    { x0: W - 22, y0: 0, x1: W, y1: 30 },
    { x0: 0, y0: H - 10, x1: 20, y1: H },
    { x0: W - 14, y0: H - 15, x1: W, y1: H },
  ];
  const clear = (pts: Point[], size: number) =>
    pts.every((p) => {
      if (corners.some((c) => p.x > c.x0 && p.x < c.x1 && p.y > c.y0 && p.y < c.y1 + size)) return false;
      const { cx, cy } = cellOf(p.x, p.y - size * 0.4);
      return seaDist[idx(cx, cy)] > size * 0.5;
    });
  const open: number[] = [];
  for (let i = 0; i < N; i += 3) if (seaDist[i] > 2.5) open.push(i);
  open.sort((a, b) => seaDist[b] - seaDist[a] || a - b);
  const placed: Point[] = [];
  for (const i of open) {
    if (placed.length >= 2) break;
    const p = { x: ((i % COLS) + 0.5) / RES, y: (((i / COLS) | 0) + 0.5) / RES };
    if (placed.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 40)) continue;
    const d = seaDist[i];
    const r = makeRng(seed + i);
    const base = properName(r, used);
    const name = d > 9 ? (r.chance(0.5) ? `${base} Ocean` : `The ${r.pick(SEA_ADJ)} Sea`) : r.pick([`${base} Sea`, `Bay of ${base}`, `${base} Sound`, `The ${r.pick(SEA_ADJ)} Sea`]);
    const size = Math.max(1.8, Math.min(2.8, d * 0.5));
    const pts = arc(p, name.length * size * 0.8, r.range(-0.25, 0.25), r.range(-0.1, 0.1), size);
    if (!clear(pts, size)) {
      used.delete(base);
      continue;
    }
    placed.push(p);
    labels.push({ name, sea: true, size: Math.round(size * 10) / 10, pts });
  }

  return { seed, name: realm, biome, water, height, seaDist, coasts, shallows, lakes, rivers, stamps, labels, borders };
}

/**
 * Lines between the lands: each land is the country nearest its centre (bent by noise so the
 * borders wander), and a border is drawn where two meet, away from the coast.
 */
function landBorders(centres: Point[], height: Float32Array, landDist: Float32Array, noise: (x: number, y: number, s: number) => number): Point[][] {
  if (centres.length < 2) return [];
  const owner = new Int8Array(COLS * ROWS).fill(-1);
  for (let cy = 0; cy < ROWS; cy++)
    for (let cx = 0; cx < COLS; cx++) {
      const i = idx(cx, cy);
      if (height[i] <= 0) continue;
      const x = (cx + 0.5) / RES + (noise(cx * 0.5 + 300, cy * 0.5, 14) - 0.5) * 14;
      const y = (cy + 0.5) / RES + (noise(cx * 0.5, cy * 0.5 + 300, 14) - 0.5) * 14;
      let best = 0;
      let bestD = Infinity;
      centres.forEach((c, k) => {
        const d = Math.hypot(c.x - x, c.y - y);
        if (d < bestD) {
          bestD = d;
          best = k;
        }
      });
      owner[i] = best;
    }
  // Grid edges between cells of two lands, both well inland, joined into lines.
  const V = COLS + 1;
  const adj = new Map<number, number[]>();
  const link = (a: number, b: number) => {
    adj.set(a, [...(adj.get(a) ?? []), b]);
    adj.set(b, [...(adj.get(b) ?? []), a]);
  };
  const inland = (i: number) => landDist[i] > 1.2;
  for (let cy = 0; cy < ROWS; cy++)
    for (let cx = 0; cx < COLS; cx++) {
      const i = idx(cx, cy);
      if (owner[i] < 0 || !inland(i)) continue;
      if (cx + 1 < COLS && owner[i + 1] >= 0 && owner[i + 1] !== owner[i] && inland(i + 1)) link(cy * V + cx + 1, (cy + 1) * V + cx + 1);
      if (cy + 1 < ROWS && owner[i + COLS] >= 0 && owner[i + COLS] !== owner[i] && inland(i + COLS)) link((cy + 1) * V + cx, (cy + 1) * V + cx + 1);
    }
  const seen = new Set<string>();
  const key = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  const lines: Point[][] = [];
  const walk = (start: number) => {
    for (const first of adj.get(start) ?? []) {
      if (seen.has(key(start, first))) continue;
      const line = [start];
      let prev = start;
      let cur = first;
      seen.add(key(prev, cur));
      for (;;) {
        line.push(cur);
        const next = (adj.get(cur) ?? []).find((n) => !seen.has(key(cur, n)));
        if (next === undefined || (adj.get(cur)?.length ?? 0) !== 2) break;
        seen.add(key(cur, next));
        prev = cur;
        cur = next;
      }
      void prev;
      if (line.length < 8) continue;
      let pts = line.map((v) => ({ x: (v % V) / RES, y: Math.floor(v / V) / RES }));
      for (let k = 0; k < 4; k++) pts = pts.map((p, j) => (j === 0 || j === pts.length - 1 ? p : { x: (pts[j - 1].x + p.x * 2 + pts[j + 1].x) / 4, y: (pts[j - 1].y + p.y * 2 + pts[j + 1].y) / 4 }));
      lines.push(simplifyOpen(pts, 0.05).map(round2));
    }
  };
  for (const [v, n] of adj) if (n.length !== 2) walk(v);
  for (const v of adj.keys()) walk(v);
  return lines;
}

/** A gentle curve through a point: `len` long, turned by `tilt`, bowed by `bow`. */
function arc(c: Point, len: number, tilt: number, bow: number, size: number): Point[] {
  len = Math.min(len, REGION.w - 6);
  const pts: Point[] = [];
  for (let k = 0; k <= 8; k++) {
    const t = k / 8 - 0.5;
    const x = t * len;
    const y = -bow * len * (0.25 - t * t);
    pts.push({ x: c.x + x * Math.cos(tilt) - y * Math.sin(tilt), y: c.y + x * Math.sin(tilt) + y * Math.cos(tilt) });
  }
  // Moved in so the whole name is on the map.
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const dx = Math.max(0, 3 - Math.min(...xs)) - Math.max(0, Math.max(...xs) - (REGION.w - 3));
  const dy = Math.max(0, 2 + size - Math.min(...ys)) - Math.max(0, Math.max(...ys) - (REGION.h - 2));
  return pts.map((p) => round2({ x: p.x + dx, y: p.y + dy }));
}

// ---------------------------------------------------------------------------
// Roads
// ---------------------------------------------------------------------------

/**
 * Roads between places (miles): each place joined to its nearest neighbours, following the
 * easy ground (round mountains, across rivers at few spots, not over the sea). Places at sea
 * get none.
 */
export function regionRoads(region: Region, places: Point[]): Point[][] {
  return regionNetwork(region, places).roads;
}

/** A bridge where a road crosses a river: its middle and the road's direction (radians). */
export interface Bridge {
  x: number;
  y: number;
  a: number;
}

/** Roads between places (see regionRoads) and the bridges where they cross rivers. */
export function regionNetwork(region: Region, places: Point[]): { roads: Point[][]; bridges: Bridge[] } {
  const pts = places.filter((p) => isLand(region, p.x, p.y));
  if (pts.length < 2) return { roads: [], bridges: [] };
  // A tree joining every place to the nearest place already joined, as the crow flies.
  const joined = [0];
  const edges: [number, number][] = [];
  while (joined.length < pts.length) {
    let best: [number, number] | null = null;
    let bestD = Infinity;
    for (const a of joined)
      for (let b = 0; b < pts.length; b++) {
        if (joined.includes(b)) continue;
        const d = Math.hypot(pts[a].x - pts[b].x, pts[a].y - pts[b].y);
        if (d < bestD) {
          bestD = d;
          best = [a, b];
        }
      }
    if (!best) break;
    joined.push(best[1]);
    edges.push(best);
  }
  const used = new Uint8Array(COLS * ROWS);
  const roads: Point[][] = [];
  const bridges: Bridge[] = [];
  for (const [a, b] of edges) {
    const path = route(region, pts[a], pts[b], used, bridges);
    if (path) roads.push(path);
  }
  return { roads, bridges };
}

/** A diagonal step from cell a to cell b that slips between two river cells. */
function squeeze(region: Region, a: number, b: number) {
  const ax = a % COLS;
  const ay = (a / COLS) | 0;
  const bx = b % COLS;
  const by = (b / COLS) | 0;
  if (ax === bx || ay === by) return false;
  return region.water[idx(bx, ay)] === 2 && region.water[idx(ax, by)] === 2;
}

function route(region: Region, a: Point, b: Point, used: Uint8Array, bridges: Bridge[]): Point[] | null {
  const s = cellOf(a.x, a.y);
  const t = cellOf(b.x, b.y);
  const start = idx(s.cx, s.cy);
  const goal = idx(t.cx, t.cy);
  const cost = new Float32Array(COLS * ROWS).fill(Infinity);
  const from = new Int32Array(COLS * ROWS).fill(-1);
  const heap = new Heap();
  cost[start] = 0;
  heap.push(start, 0);
  // (a little over the cheapest way: much quicker, nearly as good)
  const h = (i: number) => Math.hypot((i % COLS) - t.cx, ((i / COLS) | 0) - t.cy) * 1.1;
  const mountain = REGION_BIOMES.indexOf('mountain') + 1;
  const swamp = REGION_BIOMES.indexOf('swamp') + 1;
  const snow = REGION_BIOMES.indexOf('snow') + 1;
  let steps = 0;
  while (heap.size && steps++ < 60000) {
    const i = heap.pop();
    if (i === goal) break;
    const cx = i % COLS;
    const cy = (i / COLS) | 0;
    for (const [dx, dy, c] of NB) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!inside(nx, ny)) continue;
      const j = idx(nx, ny);
      const bj = region.biome[j];
      // No roads over the sea; across a river (or slipping diagonally between its cells) costs.
      if (!bj && j !== goal) continue;
      let k = 1;
      if (!bj) k = 4;
      else if (region.water[j] === 1) k = 40;
      else if (region.water[j] === 2 || (dx && dy && squeeze(region, i, j))) k = 6;
      else if (bj === mountain || bj === snow) k = 1 + region.height[j] * 6;
      else if (bj === swamp) k = 2.5;
      if (used[j]) k *= 0.45;
      const nc = cost[i] + c * k;
      if (nc < cost[j]) {
        cost[j] = nc;
        from[j] = i;
        heap.push(j, nc + h(j));
      }
    }
  }
  if (from[goal] < 0 && goal !== start) return null;
  const cells: number[] = [];
  for (let i = goal; i >= 0 && cells.length < 4000; i = i === start ? -1 : from[i]) cells.push(i);
  cells.reverse();
  // A bridge in the middle of each stretch over a river (once per crossing, shared roads too).
  const centre = (c: number) => ({ x: ((c % COLS) + 0.5) / RES, y: (((c / COLS) | 0) + 0.5) / RES });
  const over = (k: number) => region.water[cells[k]] === 2 || (k > 0 && squeeze(region, cells[k - 1], cells[k]));
  for (let k = 0; k < cells.length; k++) {
    if (!over(k)) continue;
    let e = k;
    while (e + 1 < cells.length && over(e + 1)) e++;
    const mid = cells[(k + e) >> 1];
    const p = centre(mid);
    const before = centre(cells[Math.max(0, k - 2)]);
    const after = centre(cells[Math.min(cells.length - 1, e + 2)]);
    if (!used[mid] && !bridges.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 1)) bridges.push({ x: round2(p).x, y: round2(p).y, a: Math.round(Math.atan2(after.y - before.y, after.x - before.x) * 100) / 100 });
    k = e;
  }
  for (const c of cells) used[c] = 1;
  const pts = cells.map((c) => ({ x: ((c % COLS) + 0.5) / RES, y: (((c / COLS) | 0) + 0.5) / RES }));
  pts[0] = a;
  pts[pts.length - 1] = b;
  let line = simplifyOpen(pts, 0.35);
  for (let k = 0; k < 2; k++) {
    const next: Point[] = [line[0]];
    for (let j = 0; j < line.length - 1; j++) {
      const p = line[j];
      const q = line[j + 1];
      next.push({ x: p.x * 0.75 + q.x * 0.25, y: p.y * 0.75 + q.y * 0.25 }, { x: p.x * 0.25 + q.x * 0.75, y: p.y * 0.25 + q.y * 0.75 });
    }
    next.push(line[line.length - 1]);
    line = next;
  }
  return line.map(round2);
}
