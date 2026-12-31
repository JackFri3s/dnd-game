// Outdoor fences, hedges and dry-stone walls, drawn by hand rather than by ruler: posts a little
// uneven in spacing and lean, rails with a slight bow, now and then a rail missing (or fallen
// beside the fence) or a post leaning out; low walls and hedges wander a little along their line.
// Any polyline works (bent fences, many points). Seeded, so every screen draws the same.

import type { Point } from '../../../shared/geometry.ts';
import type { Feature } from '../../../shared/places.ts';
import { makeRng } from '../../../shared/random.ts';
import { rect } from '../../../shared/shapes.ts';
import { P, polyD } from './svg.ts';
import type { Layer, Spot } from './art.ts';
import { wallLayers } from './walls.ts';

/** How a fence is built: a timber rail fence, a hedge, or a low dry-stone wall. */
export type FenceLook = 'rail' | 'hedge' | 'drystone';

/** The look the map asks for (`look` on a fence), if any: read loosely, it may not be there. */
export function fenceLook(f: Extract<Feature, { t: 'fence' }>): FenceLook | null {
  const v = (f as { look?: unknown }).look;
  return v === 'rail' || v === 'hedge' || v === 'drystone' ? v : null;
}

/** How tall and wide each look stands, for the shadows of the hour. */
export const FENCE_BULK: Record<FenceLook, { w: number; h: number }> = {
  rail: { w: 0.15, h: 0.6 },
  hedge: { w: 0.9, h: 1.3 },
  drystone: { w: 0.4, h: 0.55 },
};


/** A seed from a line's first point (so each fence has its own, whatever the order of the list). */
const lineSeed = (seed: number, pts: Point[]) => (seed ^ Math.imul(Math.round(pts[0].x * 37), 73856093) ^ Math.imul(Math.round(pts[0].y * 37), 19349663)) >>> 0;

/** Drops repeated points and the zero-length pieces. */
function clean(pts: Point[]) {
  const out: Point[] = [];
  for (const p of pts) if (!out.length || Math.hypot(p.x - out[out.length - 1].x, p.y - out[out.length - 1].y) > 0.02) out.push(p);
  return out;
}

/**
 * Stations along a line, about `step` apart, a little uneven: always at the ends and at the bends
 * (sharper than ~15 degrees), with the direction of the piece each one is on. Along a gentle curve
 * of short pieces too (an older village's palisade): else its posts and rails cut across the curve.
 */
function stations(pts: Point[], step: number, jitter: number, rng: () => number) {
  const out: { p: Point; dir: number; corner: boolean }[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    const dir = Math.atan2(b.y - a.y, b.x - a.x);
    const prev = i > 0 ? Math.atan2(a.y - pts[i - 1].y, a.x - pts[i - 1].x) : null;
    const turn = prev === null ? Math.PI : Math.abs(((dir - prev + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
    if (i === 0 || turn > 0.26) out.push({ p: a, dir, corner: true });
    else if (Math.hypot(a.x - out[out.length - 1].p.x, a.y - out[out.length - 1].p.y) > step * 0.7) out.push({ p: a, dir, corner: false });
    const n = Math.max(1, Math.round(L / step));
    for (let k = 1; k < n; k++) {
      const t = (k + (rng() - 0.5) * jitter) / n;
      out.push({ p: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, dir, corner: false });
    }
  }
  const a = pts[pts.length - 2];
  const b = pts[pts.length - 1];
  out.push({ p: b, dir: Math.atan2(b.y - a.y, b.x - a.x), corner: true });
  return out;
}

/** A band `w` wide along a gentle curve from a to b, bowed sideways by `bow` at its middle. */
function bowBand(a: Point, b: Point, w: number, bow: number) {
  const L = Math.hypot(b.x - a.x, b.y - a.y);
  const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
  const nrm = { x: -u.y, y: u.x };
  const T = [0, 0.25, 0.5, 0.75, 1];
  const mid = T.map((t) => {
    const s = bow * 4 * t * (1 - t);
    return { x: a.x + (b.x - a.x) * t + nrm.x * s, y: a.y + (b.y - a.y) * t + nrm.y * s };
  });
  const side = (k: number) => mid.map((p) => ({ x: p.x + nrm.x * k, y: p.y + nrm.y * k }));
  return { band: [...side(w / 2), ...side(-w / 2).reverse()], centre: mid };
}

/** Timber rail fences: an outline, the rails (wood laid along each, a pattern per few degrees), the posts. */
export function railFenceLayers(lines: Point[][], seed: number): Layer[] {
  const outline: string[] = [];
  const bands = new Map<number, string>();
  let posts = '';
  for (const raw of lines) {
    const pts = clean(raw);
    if (pts.length < 2) continue;
    const rng = makeRng(lineSeed(seed ^ 0x5eed, pts));
    const st = stations(pts, 1.75, 0.5, rng);
    // The posts, a little off the line and turned; one in ~16 leans out (drawn longer, off the line).
    const placed = st.map((s) => {
      const lean = !s.corner && rng() < 0.06;
      const nrm = { x: -Math.sin(s.dir), y: Math.cos(s.dir) };
      const off = (rng() - 0.5) * 0.08 + (lean ? (rng() < 0.5 ? -1 : 1) * 0.1 : 0);
      const p = { x: s.p.x + nrm.x * off, y: s.p.y + nrm.y * off };
      const side = 0.21 + rng() * 0.08;
      const a = s.dir + (rng() - 0.5) * 0.35 + (lean ? (rng() - 0.5) * 0.9 : 0);
      posts += polyD(rect(p.x, p.y, lean ? side * 1.5 : side, side, a));
      return p;
    });
    for (let i = 0; i < placed.length - 1; i++) {
      const a = placed[i];
      const b = placed[i + 1];
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < 0.2) continue;
      const roll = rng();
      // A missing rail: gone, or fallen to the ground beside the fence.
      if (roll < 0.07 && placed.length > 3) {
        if (roll < 0.035) {
          const dir = Math.atan2(b.y - a.y, b.x - a.x) + (rng() - 0.5) * 0.5;
          const side = (rng() < 0.5 ? -1 : 1) * (0.3 + rng() * 0.25);
          const m = { x: (a.x + b.x) / 2 - Math.sin(dir) * side, y: (a.y + b.y) / 2 + Math.cos(dir) * side };
          const half = L * (0.38 + rng() * 0.08);
          const fa = { x: m.x - Math.cos(dir) * half, y: m.y - Math.sin(dir) * half };
          const fb = { x: m.x + Math.cos(dir) * half, y: m.y + Math.sin(dir) * half };
          addRail(fa, fb, 0.13, 0);
        }
        continue;
      }
      addRail(a, b, 0.13 + rng() * 0.04, (rng() - 0.35) * 0.09);
    }
  }
  function addRail(a: Point, b: Point, w: number, bow: number) {
    const { band, centre } = bowBand(a, b, w, bow);
    outline.push(`M${centre.map(P).join('L')}`);
    const deg = Math.round((((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI) % 180 + 180) % 180 / 4) * 4 % 180;
    bands.set(deg, (bands.get(deg) ?? '') + polyD(band));
  }
  if (!posts) return [];
  const out: Layer[] = [{ d: outline.join(''), className: 'w-outline w-fence', width: 0.24, when: 'tex' }];
  for (const [deg, d] of bands) out.push({ d, className: 'w-band w-fence', tex: 'wall:fence', rot: (deg * Math.PI) / 180, when: 'tex' });
  out.push({ d: posts, className: 'w-post w-post-fence', tex: 'wall:post', when: 'tex' });
  return out;
}

/** A line made to wander a little: pieces about `step` long, each joint moved off the line by up to `amp`. */
function wander(pts: Point[], step: number, amp: number, rng: () => number): Point[] {
  const out: Point[] = [];
  const p = clean(pts);
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i];
    const b = p[i + 1];
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    const nrm = { x: -(b.y - a.y) / L, y: (b.x - a.x) / L };
    const n = Math.max(1, Math.round(L / step));
    out.push(a);
    for (let k = 1; k < n; k++) {
      const t = (k + (rng() - 0.5) * 0.4) / n;
      const o = (rng() - 0.5) * 2 * amp;
      out.push({ x: a.x + (b.x - a.x) * t + nrm.x * o, y: a.y + (b.y - a.y) * t + nrm.y * o });
    }
  }
  if (p.length) out.push(p[p.length - 1]);
  return out;
}

/** Low dry-stone walls along lines, wandering a little (the stones are the walls' own texture). */
export function dryStoneLayers(lines: Point[][], seed: number): { layers: Layer[]; segs: number[][] } {
  const segs: number[][] = [];
  for (const raw of lines) {
    const pts = clean(raw);
    if (pts.length < 2) continue;
    const w = wander(pts, 2.4, 0.07, makeRng(lineSeed(seed ^ 0xd5, pts)));
    for (let i = 0; i < w.length - 1; i++) segs.push([w[i].x, w[i].y, w[i + 1].x, w[i + 1].y]);
  }
  return { layers: wallLayers(segs, 'low'), segs };
}

/**
 * Hedges: a row of bush pictures along the line, overlapping, each a little different (a green
 * band where there are no pictures).
 */
export function hedgeLayers(lines: Point[][], seed: number): { layers: Layer[]; spots: Spot[] } {
  const spots: Spot[] = [];
  let d = '';
  for (const raw of lines) {
    const pts = clean(raw);
    if (pts.length < 2) continue;
    const rng = makeRng(lineSeed(seed ^ 0x4ed9e, pts));
    const line = wander(pts, 2, 0.1, rng);
    d += `M${line.map(P).join('L')}`;
    for (const s of stations(line, 0.62, 0.6, rng)) {
      const o = (rng() - 0.5) * 0.18;
      spots.push({ group: 'hedge', keys: ['bush', 'tuft'], x: s.p.x - Math.sin(s.dir) * o, y: s.p.y + Math.cos(s.dir) * o, w: 0.9 + rng() * 0.35, h: 0.9 + rng() * 0.35, a: rng() * Math.PI * 2, fit: true });
    }
  }
  return { layers: d ? [{ d, className: 'v-hedge', width: 0.9, art: 'hedge' }] : [], spots };
}
