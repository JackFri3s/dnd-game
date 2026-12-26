// The soft parts of a textured map (with the art packs' textures, see docs/ART.md): worked out once
// per place, deterministic from its seed, and only when the art is on this screen. Ported from
// the approved test scene's ground, so the layers, masks and edges match it.
//
// - Ground masks: greyscale pictures, each showing one texture over the grass: a second grass in
//   broad, very soft patches; the trodden, grassy edge of the dirt; the dirt itself (a crisp,
//   ragged line); per square the cobbles, re-laid patches, earth washed over them and in the joints.
// - Shade: one picture multiplied over the ground: the dirt's reddish brown, its dark worn lip,
//   mud, darker grass at the walls, broad light and dark everywhere.
// - Decor: where tufts (thick along the dirt's edge), ferns, bushes, flowers, stumps, garden
//   crops and yard clutter go, and small things scattered thick (pebbles, leaves, twigs, little
//   flowers). Drawing only: they never block movement or sight, and never lie on floors.

import type { Point } from '../../../shared/geometry.ts';
import { looseWalls, type Feature, type Place } from '../../../shared/places.ts';
import { alongside, inRampart, type Rampart } from '../../../shared/rampart.ts';
import { makeNoise, makeRng } from '../../../shared/random.ts';
import { furnitureKey } from '../../../shared/art.ts';
import { outerDoors, type OuterDoor, type Spot } from './art.ts';
import { rowsOf } from './fields.ts';
import { streamOf, type Stream } from './stream.ts';
import { texTint } from './biome-art.ts';
import { climateOf, dressDecor } from './climate.ts';
import { partsOf, type Part } from './houses.ts';
import { porchesOf } from './porches.ts';
import { offsetLine } from './svg.ts';
import { boxOf, centreOf, distToPolyline, pointInPoly, rect } from '../../../shared/shapes.ts';
import { blur, clamp01, fieldNoise, maskPic, mulInto, onGrid, pic, shapeCanvas, sstep, strokeRoad, toImage, type Pic } from './raster.ts';

export type { Pic };

/** A patch of cobbles re-laid another way (turned and shifted), so the fans never repeat. */
interface Laid {
  mask: Pic;
  tex: 'ground:cobble' | 'ground:cobble2';
  deg: number;
  ox: number;
  oy: number;
}

/** One square's cobbles: the stones, re-laid patches, grime, earth in the joints, shade, gaps. */
interface Cobbles {
  base: Pic;
  laid: Laid[];
  /** Earth washed over the stones (the dirt picture, see-through). */
  grime: Pic;
  /** Grass in the joints and over odd stones near the edge (a mask). */
  grass: Pic;
  /** Earth packed into the joints near the edge (a colour, lighten). */
  joints: Pic;
  /** Darker, worn stretches and the edges' lips (multiplied). */
  shade: Pic;
  /** Missing stones: little pits of earth (SVG path). */
  pits: string;
}

export interface Ground {
  /** The second grass in broad, very soft patches (a mask). */
  grass2: Pic | null;
  /** Rough wild grass where nobody lives, giving way to the soft grass round the houses (a mask). */
  wild: Pic | null;
  /** The trodden, grassy edge round the dirt (a mask). */
  worn: Pic | null;
  /** Where the bare dirt shows (a mask: a crisp, ragged line). */
  dirt: Pic | null;
  cobbles: Cobbles[];
  /**
   * Multiplied over the ground (an opaque picture, white where nothing): the dirt's own colour,
   * its dark worn lip, mud, darker grass by the walls and broad light and dark across the land.
   */
  shade: string | null;
  /** The streams' water, shallows, banks, ripples and foam (map/stream.ts). */
  stream: Stream | null;
  /** Plants, crops and clutter, drawn as pictures (group 'decor'). */
  decor: Spot[];
  /** For the lie of the land (board/relief.ts): how bare the ground is trodden, and where people walk. */
  bare?: { v: Uint8Array; w: number; h: number; res: number };
  tracks: Point[][];
}

/** Things out in the open with worn earth round them (people stand at them all day). */
const WORN_ROUND = new Set(['market stall', 'small stall', 'stall', 'trough', 'wagon', 'farm cart', 'handcart', 'bench', 'well', 'goods']);
/** Things with wet, muddy ground round them. */
/** How crisp a square's edge is when the map doesn't say (0 loose to 1 neat): the village look. */
const CRISP = 0.3;
/** A square's `edge` (0 loose to 1 crisp), read loosely: the map may not have it. */
const crispOf = (sq: Extract<Feature, { t: 'square' }>) => {
  const v = (sq as { edge?: unknown }).edge;
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : CRISP;
};
const MUDDY = new Set(['trough', 'water butt', 'bucket']);

/** Is p inside a building piece, grown by `m` on every side? */
function inPart(p: Point, part: Part, m: number) {
  const dx = p.x - part.x;
  const dy = p.y - part.y;
  if (part.round) return Math.hypot(dx, dy) < part.w / 2 + m;
  const c = Math.cos(part.a);
  const s = Math.sin(part.a);
  return Math.abs(dx * c + dy * s) < part.w / 2 + m && Math.abs(-dx * s + dy * c) < part.h / 2 + m;
}

/**
 * Smooth noise read from a coarse grid (`step` units apart, blended in between): the broad
 * patches don't need working out for every pixel, which keeps big towns quick on phones.
 */
function coarseNoise(noise: (x: number, y: number, scale: number) => number, scale: number, w: number, h: number, step: number) {
  const gw = Math.ceil(w / step) + 2;
  const gh = Math.ceil(h / step) + 2;
  const g = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) g[j * gw + i] = noise(i * step, j * step, scale);
  return (x: number, y: number) => {
    const fx = Math.max(0, x / step);
    const fy = Math.max(0, y / step);
    const i = Math.min(gw - 2, Math.floor(fx));
    const j = Math.min(gh - 2, Math.floor(fy));
    const tx = Math.min(1, fx - i);
    const ty = Math.min(1, fy - j);
    const a = g[j * gw + i];
    const b = g[j * gw + i + 1];
    const c = g[(j + 1) * gw + i];
    const d = g[(j + 1) * gw + i + 1];
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
  };
}

/** Things looked up by where they are: each kept in the 4-unit cells its box touches. */
function buckets<T>(items: T[], box: (t: T) => [number, number, number, number]) {
  const cells = new Map<number, T[]>();
  const key = (i: number, j: number) => i * 4096 + j;
  for (const t of items) {
    const [x0, y0, x1, y1] = box(t);
    for (let i = Math.floor(x0 / 4); i <= Math.floor(x1 / 4); i++)
      for (let j = Math.floor(y0 / 4); j <= Math.floor(y1 / 4); j++) {
        const k = key(i, j);
        const list = cells.get(k);
        if (list) list.push(t);
        else cells.set(k, [t]);
      }
  }
  const none: T[] = [];
  return (p: Point) => cells.get(key(Math.floor(p.x / 4), Math.floor(p.y / 4))) ?? none;
}

const polyPath = (ctx: CanvasRenderingContext2D, poly: Point[]) => {
  ctx.beginPath();
  poly.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
};
const linePath = (ctx: CanvasRenderingContext2D, pts: Point[]) => {
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
};
const partPath = (ctx: CanvasRenderingContext2D, p: Part, grow = 0, off: Point = { x: 0, y: 0 }) => {
  ctx.beginPath();
  if (p.round) {
    ctx.arc(p.x + off.x, p.y + off.y, p.w / 2 + grow, 0, Math.PI * 2);
    return;
  }
  const c = Math.cos(p.a);
  const s = Math.sin(p.a);
  const hw = p.w / 2 + grow;
  const hh = p.h / 2 + grow;
  [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].forEach(([x, y], i) => {
    const q = { x: p.x + off.x + x * c - y * s, y: p.y + off.y + x * s + y * c };
    if (i) ctx.lineTo(q.x, q.y);
    else ctx.moveTo(q.x, q.y);
  });
  ctx.closePath();
};

/** A square's field (the box it covers, at `res` pixels a unit) and its sampling. */
interface Field {
  x0: number;
  y0: number;
  cw: number;
  ch: number;
  res: number;
  v: Float32Array;
}
const sample = (fl: Field, x: number, y: number) => {
  const i = Math.floor((x - fl.x0) * fl.res);
  const j = Math.floor((y - fl.y0) * fl.res);
  return i < 0 || j < 0 || i >= fl.cw || j >= fl.ch ? 0 : fl.v[j * fl.cw + i];
};

/** A square's worn core (where the map gives one: the middle, most trodden part), if a usable one. */
const coreOf = (sq: Extract<Feature, { t: 'square' }>) => {
  const c = sq.core;
  return c && c.length >= 3 && c.every((q) => Number.isFinite(q.x) && Number.isFinite(q.y)) ? c : null;
};

/** The bare ground round a wall: its strip outside wide here and narrow there (the way in at the gates always bare), and a little inside. */
function wallEarth(ctx: CanvasRenderingContext2D, f: Rampart, vary: (x: number, y: number) => number) {
  const stone = f.kind === 'stone';
  wallBody(ctx, f, stone ? 1.15 : 0.7, stone ? 1.1 : 0.7);
  const [from, wide] = stone ? [1.1, 2.6] : [0.4, 1.1];
  for (const l of f.lines) {
    const out = alongside(l, -f.thick / 2 - from);
    const pts = [...out, ...(l.length > 2 ? [out[0]] : [])];
    for (let i = 0; i < pts.length - 1; i++) {
      const [a, b] = [pts[i], pts[i + 1]];
      if (i === out.length - 1 && Math.hypot(b.x - a.x, b.y - a.y) > 3) break;
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.5));
      for (let k = 0; k <= n; k++) {
        const [x, y] = [a.x + ((b.x - a.x) * k) / n, a.y + ((b.y - a.y) * k) / n];
        ctx.beginPath();
        ctx.arc(x, y, 0.25 + wide * vary(x, y), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  if (stone)
    for (const g of f.gates) {
      if (g.over !== 'road') continue;
      polyPath(ctx, rect(g.x, g.y, g.w + 1.2, g.d + 13, g.a));
      ctx.fill();
    }
  // (the ditch: raw earth on its bottom and banks)
  // (its banks wander: sand and snow slip in, grass comes down to it)
  for (const d of f.ditch ?? [])
    for (let i = 0; i < d.length - 1; i++) {
      const [a, b] = [d[i], d[i + 1]];
      const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      for (let t = 0; t <= L; t += 0.5) {
        const [x, y] = [a.x + ((b.x - a.x) * t) / L, a.y + ((b.y - a.y) * t) / L];
        const [k, e] = [vary(x + 90, y), vary(x, y + 90) - 0.5];
        ctx.beginPath();
        ctx.arc(x - ((b.y - a.y) / L) * e * 1.5, y + ((b.x - a.x) / L) * e * 1.5, 0.75 + 0.95 * k, 0, Math.PI * 2);
        ctx.fill();
      }
    }
}

/** The ground a wall takes up, `inside` and `outside` squares past its faces. */
function wallBody(ctx: CanvasRenderingContext2D, f: Rampart, inside: number, outside: number) {
  ctx.lineWidth = f.thick + inside + outside;
  for (const l of f.lines) {
    linePath(ctx, alongside(l, (inside - outside) / 2));
    ctx.stroke();
  }
  for (const t of [...f.towers, ...f.gates.filter((g) => g.top && g.over === 'road').map((g) => ({ ...g, w: g.len }))]) {
    polyPath(ctx, rect(t.x, t.y, t.w + outside * 2, t.d + outside * 2, t.a));
    ctx.fill();
  }
}

/** Where rain runs off a wall's outside: points at its foot, and the way out from there. (Also for the lie of the land, board/relief.ts.) */
export function runoffs(f: Rampart, line: Point[], rng: () => number) {
  const out: { x: number; y: number; nx: number; ny: number }[] = [];
  const side = alongside(line, -f.thick / 2 - (f.kind === 'stone' ? 1.2 : 0.4));
  side.slice(1).forEach((b, i) => {
    const a = side[i];
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    for (let t = 2 + rng() * 6; t < L - 1; t += 5 + rng() * 9) out.push({ x: a.x + u.x * t, y: a.y + u.y * t, nx: u.y, ny: -u.x });
  });
  return out.filter((p) => !f.gates.some((g) => Math.hypot(p.x - g.x, p.y - g.y) < g.w / 2 + 5));
}

type Road = Extract<Feature, { t: 'road' }>;
/** A footpath trodden across the grass (the map says so), not a cart road. */
const isPath = (r: Road) => r.path === true;
/**
 * A road's width at each point: the map's (`ws`) where it gives them, else its width varied a
 * little along the way (worn wider and narrower), so no road is a ruled band.
 */
function widthsOf(r: Road, noise: (x: number, y: number, s: number) => number): number[] {
  const ws = r.ws;
  if (ws && ws.length === r.pts.length && ws.every((v) => v > 0 && v < 20)) return ws;
  return r.pts.map((p) => r.w * (1 + (noise(p.x * 0.7 + 300, p.y * 0.7, 1) - 0.5) * 0.3));
}
/**
 * A square's open ground onto the dirt's shape canvas: its outline blurred over a square or so,
 * so the earth is worn bare inside and gives way to trodden grass at the rim and in the corners
 * (the noise on the dirt's edge breaks it into patches). Only the square's box is worked out.
 */
function squareGround(ctx: CanvasRenderingContext2D, poly: Point[], res: number, cw: number, ch: number) {
  const [bx0, by0, bx1, by1] = boxOf(poly, 3);
  const x0 = Math.max(0, Math.floor(bx0 * res));
  const y0 = Math.max(0, Math.floor(by0 * res));
  const w = Math.min(cw, Math.ceil(bx1 * res)) - x0;
  const h = Math.min(ch, Math.ceil(by1 * res)) - y0;
  if (w <= 2 || h <= 2) return;
  const shape = shapeCanvas(w, h, res);
  shape.ctx.translate(-x0 / res, -y0 / res);
  polyPath(shape.ctx, poly);
  shape.ctx.fill();
  const v = shape.read();
  blur(v, w, h, Math.max(1, Math.round(res * 1.5)));
  const img = new ImageData(w, h);
  for (let i = 0; i < v.length; i++) {
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 255;
    // (0.64 well inside: bare; about 0.38 at the outline: the trodden, grassy edge)
    img.data[i * 4 + 3] = v[i] > 0.01 ? Math.round((0.12 + 0.52 * v[i]) * 255) : 0;
  }
  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  tmp.getContext('2d')!.putImageData(img, 0, 0);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(tmp, x0, y0);
  ctx.restore();
}

/**
 * A square's cobbles, as the test scene lays them: laid mostly in the worn middle (the map's core,
 * or well inside the open ground), giving out towards the edge in broken patches and loose stones
 * on the earth, with worn-through holes of earth, grass in the joints near the edge, the same
 * stones re-laid turned and shifted in patches with a dark seam (so the fans never repeat), earth
 * washed over the outer stones and in patches, earth in the joints near the edge, darker worn
 * stretches, and a few missing stones, more of them towards the edge. Nothing follows the outline:
 * any shape works (oval, wedge, L, a widened road). `crisp` (0 to 1) is how cleanly it is kept:
 * 0 loose (wide bites, stones scattered out), 1 a neater laid edge (still worn at the rim).
 */
function cobblesOf(sq: Extract<Feature, { t: 'square' }>, place: Place, k: number): { cobbles: Cobbles; field: Field; wear: Field } | null {
  const crisp = crispOf(sq);
  const core = coreOf(sq);
  const poly = core ?? sq.poly;
  // (1 at the usual village edge, 0 at a crisp one, a little over 1 at the loosest; even a crisp
  // square is worn at its rim)
  const loose = 0.45 + 0.55 * ((1 - crisp) / (1 - CRISP));
  const [bx0, by0, bx1, by1] = boxOf(core ? sq.poly : poly, 2);
  const x0 = Math.max(0, Math.floor(bx0));
  const y0 = Math.max(0, Math.floor(by0));
  const x1 = Math.min(place.size.w, Math.ceil(bx1));
  const y1 = Math.min(place.size.h, Math.ceil(by1));
  const bw = x1 - x0;
  const bh = y1 - y0;
  if (bw <= 1 || bh <= 1) return null;
  const res = Math.max(4, Math.min(20, Math.sqrt(500_000 / (bw * bh))));
  const cw = Math.ceil(bw * res);
  const ch = Math.ceil(bh * res);
  const shape = shapeCanvas(cw, ch, res);
  shape.ctx.translate(-x0, -y0);
  polyPath(shape.ctx, poly);
  shape.ctx.fill();
  const f = shape.read();
  // A wide, soft field: 1 in the middle, falling off over a couple of squares at the edge (from
  // the core: over a square either side of its line). The stones are laid where it is high.
  blur(f, cw, ch, Math.max(1, Math.round(res * (core ? 0.8 : 1.5) * (0.6 + 0.4 * loose))));
  const L = core ? 0.5 : 0.5 + 0.2 * loose;
  const seed = place.seed * 31 + k * 977;
  // Round the worn core, patches of stones still laid here and there over the rest of the open
  // ground (densest near the core, none at the rim).
  if (core) {
    const outer = shapeCanvas(cw, ch, res);
    outer.ctx.translate(-x0, -y0);
    polyPath(outer.ctx, sq.poly);
    outer.ctx.fill();
    const g = outer.read();
    blur(g, cw, ch, Math.max(1, Math.round(res * 1.6)));
    const NP = fieldNoise(seed + 97);
    const patchAt = onGrid((x, y) => NP.fbm(x * 0.3, y * 0.3, 3), x0, y0, bw, bh, 0.25);
    for (let y = 0; y < ch; y++)
      for (let x = 0; x < cw; x++) {
        const i = y * cw + x;
        if (g[i] < 0.6) continue;
        const near = f[i];
        const p = sstep(0.6, 0.9, g[i]) * sstep(0.5 - 0.12 * near, 0.62 - 0.12 * near, patchAt(x0 + x / res, y0 + y / res)) * 0.9;
        if (p > f[i]) f[i] = p;
      }
  }
  const N = fieldNoise(seed + 31);
  const NG = fieldNoise(seed + 41);
  const NW = fieldNoise(seed + 211);
  const NE = fieldNoise(seed + 33);
  const NH = fieldNoise(seed + 57);
  const LAY = [
    { deg: 90, ox: 0.7, oy: 1.3, t: 1.22, tex: 'ground:cobble2' as const },
    { deg: 180, ox: 1.9, oy: 0.4, t: 1.25, tex: 'ground:cobble' as const },
    { deg: 270, ox: 0.3, oy: 2.2, t: 1.22, tex: 'ground:cobble2' as const },
    { deg: 45, ox: 1.1, oy: 0.9, t: 1.32, tex: 'ground:cobble' as const },
  ].map((l, n) => ({ ...l, N: fieldNoise(seed + 131 + n * 20), m: new Float32Array(cw * ch), lip: new Float32Array(cw * ch) }));
  // (the broad noise on a grid an eighth of a square apart)
  const G8 = (fn: (x: number, y: number) => number) => onGrid(fn, x0, y0, bw, bh, 0.125);
  // The edge broken at three sizes: broad bays and tongues, patches a few squares across, and
  // worn-through holes of earth well inside.
  const broken = 0.5 + 0.5 * loose;
  // (a small yard, as behind a town's gate, is worn at its edge but has no holes in it)
  const holes = bw * bh < 420 ? 0 : 1.2;
  const edgeLow = G8((x, y) => ((N.fbm(x * 0.5, y * 0.5) - 0.5) * 0.6 + (NH.fbm(x * 0.28 + 30, y * 0.28) - 0.5) * 0.8 - sstep(0.62, 0.66, NH.fbm(x * 0.22, y * 0.22)) * holes) * broken);
  const grimeAt = G8((x, y) => NG.fbm(x * 0.35, y * 0.35));
  const wornAt = G8((x, y) => NW.fbm(x * 0.5, y * 0.5));
  const jointAt = G8((x, y) => (NE.fbm(x * 0.5, y * 0.5) - 0.5) * 0.45 + (NE.value(x * 1.6 + 50, y * 1.6) - 0.5) * 0.2);
  const layAt = LAY.map((L) => G8((x, y) => 1 + (L.N.fbm(x * 0.36, y * 0.36, 3) - 0.5) * 2.0 + (L.N.value(x * 2.4 + 50, y * 2.4) - 0.5) * 0.12));
  const n = cw * ch;
  const base = new Float32Array(n);
  const grime = new Float32Array(n);
  const joints = new Float32Array(n);
  const grass = new Float32Array(n);
  const deep = new Float32Array(n);
  const shade = new Float32Array(n * 3).fill(1);
  let any = false;
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++) {
      const i = y * cw + x;
      if (f[i] <= 0.002) continue;
      const ux = x0 + x / res;
      const uy = y0 + y / res;
      // The edge: big bites, and small ones a stone or two across (loose stones out in the earth).
      const v = f[i] + edgeLow(ux, uy) + (N.value(ux * 4.5 + 50, uy * 4.5) - 0.5) * (0.2 + 0.25 * loose) - L + 0.5;
      const a0 = sstep(0.47, 0.53, v);
      if (a0 <= 0) continue;
      any = true;
      const a1 = sstep(0.63, 0.93, v);
      base[i] = a0;
      // Re-laid patches (inside the edge only), each with a dark seam round it.
      for (let k = 0; k < LAY.length && a1 > 0; k++) {
        const L = LAY[k];
        const lv = layAt[k](ux, uy);
        L.m[i] = sstep(L.t - 0.012, L.t + 0.012, lv) * a1;
        L.lip[i] = Math.exp(-(((lv - L.t) / 0.015) ** 2)) * a1;
      }
      // Grime: earth washed over the outer stones, and in broad patches.
      const g = sstep(0.44, 0.8, 1 + (grimeAt(ux, uy) - 0.5) * 1.8) * a0;
      const ring = Math.max(0, a0 - a1);
      grime[i] = 1 - (1 - 0.3 * g) * (1 - 0.14 * Math.min(1, loose) * ring);
      // Grass in the joints and over odd stones near the edge (a stone or two across).
      grass[i] = sstep(0.5, 0.72, N.value(ux * 3.1 + 9, uy * 3.1) * 0.75 + ring * 0.45) * ring * Math.min(1, loose) * 0.9;
      // Earth packed into the joints near the edge.
      const ev = f[i] + jointAt(ux, uy) - L + 0.5;
      const e1 = sstep(0.76, 0.96, ev);
      deep[i] = e1;
      joints[i] = Math.max(0, sstep(0.45, 0.55, ev) - e1) * a0 * 0.8;
      // Shade: the stones darkened to the earth's colour (less where earth is washed over them),
      // a darker rim where the edge breaks, the re-laid patches' seams, the lip, worn stretches.
      mulInto(shade, i, 168, 150, 128, 0.3 * a0 * (1 - grime[i]));
      for (const L of LAY) mulInto(shade, i, 40, 32, 24, 0.3 * L.lip[i]);
      mulInto(shade, i, 40, 30, 20, 0.3 * Math.exp(-(((v - 0.52) / 0.025) ** 2)));
      mulInto(shade, i, 110, 96, 80, 0.18 * sstep(1.01, 1.29, 1 + (wornAt(ux, uy) - 0.5) * 2.2) * a0);
    }
  if (!any) return null;
  // Missing stones: little pits of earth, more of them towards the edge.
  const field: Field = { x0, y0, cw, ch, res, v: base };
  const deepF: Field = { ...field, v: deep };
  const r = makeRng(seed ^ 0x301);
  let pits = '';
  const tries = Math.round(1.56 * bw * bh);
  for (let t = 0; t < tries; t++) {
    const x = x0 + r() * bw;
    const y = y0 + r() * bh;
    if (sample(field, x, y) < 0.9) continue;
    if (r() > (sample(deepF, x, y) > 0.9 ? 0.04 : 0.4)) continue;
    const count = 1 + Math.floor(r() * 3);
    const ang = r() * Math.PI * 2;
    for (let j = 0; j < count; j++) {
      const px = x + Math.cos(ang) * j * 0.17;
      const py = y + Math.sin(ang) * j * 0.17;
      const rx = 0.07 + r() * 0.05;
      const ry = 0.06 + r() * 0.04;
      const rt = r() * 3;
      const c = Math.cos(rt);
      const s = Math.sin(rt);
      const pts = [
        [-rx, -ry],
        [rx, -ry],
        [rx, ry],
        [-rx, ry],
      ].map(([qx, qy]) => ({ x: px + qx * c - qy * s, y: py + qx * s + qy * c }));
      pits += `M${pts.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join('L')}Z`;
    }
  }
  const mk = (v: Float32Array) => maskPic(x0, y0, bw, bh, cw, ch, (i) => v[i]);
  // (how worn the ground round the stones is: the soft field, with the stones' level at 0.5)
  for (let i = 0; i < n; i++) f[i] = clamp01(f[i] - L + 0.5);
  return {
    field,
    wear: { ...field, v: f },
    cobbles: {
      base: mk(base),
      grass: mk(grass),
      laid: LAY.map((L) => ({ mask: mk(L.m), tex: L.tex, deg: L.deg, ox: L.ox, oy: L.oy })),
      grime: mk(grime),
      joints: mk(joints),
      shade: pic(x0, y0, bw, bh, cw, ch, (i, px) => {
        px[i * 4] = Math.round(shade[i * 3] * 255);
        px[i * 4 + 1] = Math.round(shade[i * 3 + 1] * 255);
        px[i * 4 + 2] = Math.round(shade[i * 3 + 2] * 255);
        px[i * 4 + 3] = 255;
      }),
      pits,
    },
  };
}

/**
 * The ground of an outdoor place, as the approved test scene lays it (see docs/ART.md): the
 * grass with a second grass in broad, soft patches; the trodden, grassy edge of the dirt, then
 * the dirt itself with a crisp, ragged edge, darkened to a reddish brown, a dark worn lip just
 * inside its edge and tufts of grass hanging over it; cobbled squares; broad light and dark
 * over everything. Grass survives along the walls of the houses round a square.
 */
function makeGround(place: Place): Ground {
  const { w, h } = place.size;
  const by = <T extends Feature['t']>(t: T) => place.features.filter((f): f is Extract<Feature, { t: T }> => f.t === t);
  // Pixels per unit: up to 8 (the dirt's edge is crisp), fewer on big places (about 1.4 million
  // pixels at most: the browser stretches it smoothly).
  const res = Math.max(1, Math.min(8, Math.sqrt(1_400_000 / (w * h))));
  const cw = Math.ceil(w * res);
  const ch = Math.ceil(h * res);
  const noise = makeNoise(place.seed + 11);
  const buildings = by('building');
  const parts = buildings.flatMap((b) => partsOf(b));
  const doors = outerDoors(place);
  const roads = by('road');
  // (where the map has footpaths of its own, they go to the doors: none made up here)
  const paths = roads.some(isPath) ? [] : doorPaths(place, doors, noise);
  const squares = by('square');

  // ---- cobbles first (the dirt's colour is not laid under them) ----
  const cobbles: Cobbles[] = [];
  const cobbleFields: Field[] = [];
  const wearFields: Field[] = [];
  squares.forEach((s, k) => {
    const c = cobblesOf(s, place, k);
    if (!c) return;
    cobbles.push(c.cobbles);
    cobbleFields.push(c.field);
    wearFields.push(c.wear);
  });
  const cobbleAt = (x: number, y: number) => {
    let a = 0;
    for (const fl of cobbleFields) a = Math.max(a, sample(fl, x, y));
    return a;
  };

  // ---- dirt: squares, wells and the worn ground round stalls; grass kept along the walls;
  // then roads, banks, ways in, doorsteps and paths ----
  const dirtShape = shapeCanvas(cw, ch, res);
  {
    const { ctx } = dirtShape;
    // The open ground of a square, right up to the house fronts: worn earth inside, trodden and
    // grassy at the rim and in the corners (it is bare round the stones, added below).
    for (const s of squares) squareGround(ctx, s.poly, res, cw, ch);
    // (the trodden ground of a camp or a clearing the same way: no hard edge)
    for (const p of by('patch')) if (p.kind === 'dirt') squareGround(ctx, p.poly, res, cw, ch);
    for (const wl of by('well')) {
      ctx.beginPath();
      ctx.arc(wl.x, wl.y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 0.75;
    for (const f of by('furniture')) {
      if (!WORN_ROUND.has(f.kind)) continue;
      ctx.beginPath();
      ctx.arc(f.x, f.y, Math.max(f.w, f.h) * 0.6 + 0.7, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const st of by('stall')) {
      ctx.beginPath();
      ctx.arc(st.x, st.y, Math.max(st.w, st.h) * 0.6 + 0.7, 0, Math.PI * 2);
      ctx.fill();
    }
    // Grass survives along the house walls (where nobody walks).
    ctx.globalAlpha = 0.85;
    ctx.globalCompositeOperation = 'destination-out';
    for (const b of buildings) {
      if (b.ruined) continue;
      for (const part of partsOf(b)) {
        partPath(ctx, part, 0.75);
        ctx.fill();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    // Along the foot of a wall: bare earth and grit, thinning out into the grass.
    for (const f of by('rampart')) {
      ctx.globalAlpha = f.kind === 'stone' ? 0.9 : 0.66;
      wallEarth(ctx, f, (x, y) => sstep(0.25, 0.75, noise(x * 0.16 + 60, y * 0.16, 1) * 0.6 + noise(x * 0.5, y * 0.5 + 60, 1) * 0.4));
    }
    ctx.globalAlpha = 1;
    // Roads: a worn, patchy margin fraying into the grass, then the bare middle; footpaths
    // narrower and fainter (mostly trodden grass, bare in places).
    for (const r of roads) {
      const ws = widthsOf(r, noise);
      if (isPath(r)) {
        ctx.globalAlpha = 0.58;
        strokeRoad(ctx, r.pts, ws, 1);
        ctx.globalAlpha = 0.8;
        strokeRoad(ctx, r.pts, ws, 0.4);
      } else {
        // (with the blur below, the bare earth comes out about as wide as the map's width and
        // the trodden fray only a little wider: a road looks as wide as it is)
        ctx.globalAlpha = 0.35;
        strokeRoad(ctx, r.pts, ws, 1.1);
        ctx.globalAlpha = 1;
        strokeRoad(ctx, r.pts, ws, 0.85);
      }
      ctx.globalAlpha = 1;
    }
    for (const e of place.entrances) {
      ctx.beginPath();
      ctx.arc(e.x, e.y, 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
    // (trodden earth at a bridge's ends, on the banks: not across the water under it)
    for (const b of by('bridge')) {
      const L = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y) || 1;
      const u = { x: (b.b.x - b.a.x) / L, y: (b.b.y - b.a.y) / L };
      ctx.lineWidth = b.w + 1;
      for (const [p, k] of [[b.a, 1], [b.b, -1]] as const) {
        linePath(ctx, [{ x: p.x - u.x * k * 0.6, y: p.y - u.y * k * 0.6 }, { x: p.x + u.x * k * 0.5, y: p.y + u.y * k * 0.5 }]);
        ctx.stroke();
      }
    }
    for (const o of doors) {
      ctx.beginPath();
      ctx.arc(o.x + o.out.x * 1.1, o.y + o.out.y * 1.1, o.front ? 1.3 : 1.0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 0.9;
    for (const pth of paths) {
      ctx.lineWidth = pth.w;
      ctx.beginPath();
      ctx.moveTo(pth.a.x, pth.a.y);
      ctx.quadraticCurveTo(pth.c.x, pth.c.y, pth.b.x, pth.b.y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  const field = dirtShape.read();
  blur(field, cw, ch, Math.max(1, Math.round(res * 0.7)));
  // Bare earth round the squares' stones, fading out into the trodden ground (no outline).
  for (const wf of wearFields) {
    const gx0 = Math.max(0, Math.floor(wf.x0 * res));
    const gy0 = Math.max(0, Math.floor(wf.y0 * res));
    const gx1 = Math.min(cw, Math.ceil((wf.x0 + wf.cw / wf.res) * res));
    const gy1 = Math.min(ch, Math.ceil((wf.y0 + wf.ch / wf.res) * res));
    for (let y = gy0; y < gy1; y++)
      for (let x = gx0; x < gx1; x++) {
        const i = y * cw + x;
        // (a narrow ring: further out, the square's own ground, patchy, takes over)
        const v = sstep(0.25, 0.55, sample(wf, x / res, y / res)) * 0.95;
        if (v > field[i]) field[i] = v;
      }
  }
  // Each pixel's "how trodden": the shape, broken up by noise at two sizes. Past a low line the
  // ground is the grassy, trodden edge; past a higher one (a crisp line) it's bare dirt, with a
  // dark lip just inside that line.
  const N = fieldNoise(place.seed + 21);
  const broadEdge = onGrid((x, y) => (N.fbm(x * 0.42, y * 0.42) - 0.5) * 0.6, 0, 0, w, h, 0.4);
  const worn = new Float32Array(cw * ch);
  const dirt = new Float32Array(cw * ch);
  const lip = new Float32Array(cw * ch);
  const edges: Point[] = [];
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++) {
      const i = y * cw + x;
      if (field[i] <= 0.002) continue;
      const ux = x / res;
      const uy = y / res;
      const v = field[i] + broadEdge(ux, uy) + (N.value(ux * 2.6 + 50, uy * 2.6) - 0.5) * 0.3;
      worn[i] = sstep(0.34, 0.46, v);
      dirt[i] = sstep(0.498, 0.542, v);
      lip[i] = Math.exp(-(((v - 0.555) / 0.045) ** 2));
      if (Math.abs(v - 0.52) < 0.03) edges.push({ x: ux, y: uy });
    }

  // ---- shade (multiplied): the dirt's own reddish brown, its lip, mud, darker grass at the
  // walls, broad light and dark everywhere ----
  const footShape = shapeCanvas(cw, ch, res);
  {
    const foot = footShape.ctx;
    for (const p of parts) {
      partPath(foot, p, 0.5);
      foot.fill();
    }
    for (const t of by('tree')) {
      foot.beginPath();
      foot.arc(t.x, t.y, t.r * 1.1, 0, Math.PI * 2);
      foot.fill();
    }
  }
  const foot = footShape.read();
  blur(foot, cw, ch, Math.max(1, Math.round(res * 0.6)));
  // Close to a town's wall the ground is damp and dark: `under` right at its stones, `near` some
  // two squares out, fading; `pit` the ditch.
  const ramparts = by('rampart');
  const walled = (soft: number, draw: (g: CanvasRenderingContext2D, f: Rampart) => void) => {
    if (!ramparts.length) return undefined;
    const s = shapeCanvas(cw, ch, res);
    for (const f of ramparts) draw(s.ctx, f);
    const v = s.read();
    blur(v, cw, ch, Math.max(1, Math.round(res * soft)));
    return v;
  };
  const past = (f: Rampart) => (f.kind === 'stone' ? 1.1 : 0.3);
  const under = walled(0.3, (g, f) => wallBody(g, f, 0.25, past(f) + 0.2));
  const near = walled(1.05, (g, f) => wallBody(g, f, 0.5, past(f) + 0.7));
  const pit = ramparts.some((f) => f.ditch?.length) ? walled(0.4, (g, f) => {
    g.lineWidth = 2.3;
    for (const d of f.ditch ?? []) {
      linePath(g, d);
      g.stroke();
    }
  }) : undefined;
  const mudShape = shapeCanvas(cw, ch, res);
  {
    const m = mudShape.ctx;
    // (No mud round wells: on the cobbles it read as a dark smudge.)
    for (const f of by('furniture')) {
      if (!MUDDY.has(f.kind) || f.bid?.startsWith('b') || f.bid === 'gate') continue;
      m.beginPath();
      m.arc(f.x, f.y, Math.max(f.w, f.h) * 0.55 + 0.5, 0, Math.PI * 2);
      m.fill();
    }
  }
  // Mud along the cart roads: wet, darker patches here and there, off the middle.
  {
    const m = mudShape.ctx;
    const r = makeRng(place.seed ^ 0x6d75);
    for (const road of roads) {
      if (isPath(road)) continue;
      const ws = widthsOf(road, noise);
      for (let i = 0; i < road.pts.length - 1; i++) {
        const a = road.pts[i];
        const b = road.pts[i + 1];
        const L = Math.hypot(b.x - a.x, b.y - a.y);
        for (let t = r() * 9; t < L; t += 7 + r() * 8) {
          if (r() < 0.5) continue;
          const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
          const off = (r() - 0.5) * ws[i] * 0.55;
          m.beginPath();
          m.ellipse(a.x + u.x * t - u.y * off, a.y + u.y * t + u.x * off, 0.6 + r() * 0.9, 0.35 + r() * 0.35, Math.atan2(u.y, u.x), 0, Math.PI * 2);
          m.fill();
        }
      }
    }
    // (below a wall, where the rain comes off it)
    const drip = makeRng(place.seed ^ 0xd219);
    for (const f of ramparts)
      for (const l of f.lines)
        for (const p of runoffs(f, l, drip)) {
          m.beginPath();
          m.ellipse(p.x + p.nx * 0.5, p.y + p.ny * 0.5, 0.5 + drip() * 0.7, 0.4 + drip() * 0.35, Math.atan2(p.ny, p.nx) + Math.PI / 2, 0, Math.PI * 2);
          m.fill();
        }
  }
  const mud = mudShape.read();
  blur(mud, cw, ch, Math.max(1, Math.round(res * 0.4)));
  // Wheel ruts along the middle of the cart roads (broken up below: only in stretches).
  const rutShape = shapeCanvas(cw, ch, res);
  {
    const g = rutShape.ctx;
    g.lineWidth = 0.26;
    for (const road of roads) {
      if (isPath(road) || road.w < 1.8) continue;
      const ws = widthsOf(road, noise);
      for (const side of [-1, 1]) {
        const at = (d: number) => offsetLine(road.pts, d);
        const near = at(side * 0.4);
        const far = at(side * 0.8);
        // (each point between the two offsets, by its width: a fifth of the way out)
        linePath(g, road.pts.map((p, i) => {
          const t = Math.min(1, Math.max(0, (ws[i] * 0.2 - 0.4) / 0.4));
          return { x: near[i].x + (far[i].x - near[i].x) * t, y: near[i].y + (far[i].y - near[i].y) * t };
        }));
        g.stroke();
      }
    }
  }
  const ruts = rutShape.read();
  const climate = climateOf(place);
  const pale = climate === 'snow' || climate === 'desert';
  // (no dark-green shade on snow and sand; the land's broad shade blue on snow, brown on sand)
  const tint = pale ? 1 : texTint(place)(0, 0);
  const dusk = climate === 'snow' ? [112, 122, 142] : climate === 'desert' ? [104, 80, 50] : [70, 58, 40];
  const slush = climate === 'snow' ? [128, 126, 130] : [176, 156, 126];
  const depth = climate === 'snow' ? 0.42 : climate === 'desert' ? 0.7 : 0.52;
  const soak = climate === 'snow' ? [112, 122, 146] : climate === 'desert' ? [112, 84, 56] : [92, 76, 54];
  const deep = climate === 'snow' ? [88, 98, 124] : climate === 'desert' ? [52, 36, 22] : [30, 23, 15];
  const broad = coarseNoise(noise, 1 / 0.22, w + 900, h, 0.5);
  const fac = new Float32Array(cw * ch * 3).fill(1);
  const stream = streamOf(place);
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++) {
      const i = y * cw + x;
      const ux = x / res;
      const uy = y / res;
      const cob = cobbleFields.length && worn[i] > 0 ? cobbleAt(ux, uy) : 0;
      // Streams: the water murky green and darker in the middle, a dark wet rim, the banks' mud
      // the earth's colour (and no grass tint over them).
      let wet = 0;
      if (stream) {
        const st = stream.at(ux, uy);
        wet = Math.max(st.water, st.bank);
        if (wet > 0 || st.wet > 0) {
          if (climate === 'snow') mulInto(fac, i, 176, 190, 204, 0.8 * st.water);
          else mulInto(fac, i, 160, 206, 186, 0.85 * st.water);
          mulInto(fac, i, 50, 80, 88, 0.55 * st.deep);
          mulInto(fac, i, 150, 132, 112, 0.42 * st.bank);
          mulInto(fac, i, 40, 32, 22, 0.7 * st.wet);
        }
      }
      if (pale) {
        // (the road's edge softer: slush and drifted sand, no dark lip)
        mulInto(fac, i, slush[0], slush[1], slush[2], 0.34 * worn[i] * (1 - cob));
        mulInto(fac, i, 60, 56, 58, 0.2 * lip[i] * (1 - cob));
      } else {
        mulInto(fac, i, 158, 142, 126, 0.38 * worn[i] * (1 - cob));
        mulInto(fac, i, 48, 34, 18, 0.42 * lip[i] * (1 - cob));
      }
      if (mud[i] > 0.01) mulInto(fac, i, 92, 72, 52, (cobbleFields.length ? 0.35 - 0.2 * cobbleAt(ux, uy) : 0.35) * clamp01((mud[i] + (noise(ux * 1.3 + 900, uy * 1.3, 1) - 0.5) * 0.9 - 0.35) * 3));
      if (ruts[i] > 0.01) mulInto(fac, i, 70, 52, 34, 0.32 * ruts[i] * dirt[i] * (1 - cob) * sstep(0.5, 0.64, noise(ux * 0.45 + 700, uy * 0.45, 1)));
      if (near && near[i] > 0.01) {
        // (uneven, so nothing shows where it starts)
        const damp = near[i] * (0.45 + 1.1 * noise(ux * 0.35 + 300, uy * 0.35, 1)) * (0.8 + 0.4 * noise(ux * 2.1, uy * 2.1 + 80, 1));
        mulInto(fac, i, soak[0], soak[1], soak[2], 0.55 * clamp01(damp) * (1 - 0.6 * (pit ? pit[i] : 0)));
        mulInto(fac, i, deep[0], deep[1], deep[2], 0.56 * under![i] * (0.8 + 0.3 * noise(ux * 0.9 + 300, uy * 0.9, 1)));
      }
      if (pit && pit[i] > 0.01) mulInto(fac, i, soak[0], soak[1], soak[2], depth * sstep(0.15, 0.85, pit[i] + (noise(ux * 1.1 + 40, uy * 1.1, 1) - 0.5) * 0.4));
      mulInto(fac, i, 150, 170, 130, 0.2 * foot[i] * (1 - worn[i]) * (1 - tint));
      // Broad light and dark across the land.
      mulInto(fac, i, dusk[0], dusk[1], dusk[2], 0.3 * sstep(0.4, 0.84, 1 + (broad(ux + 900, uy) - 0.5) * 2.4));
    }
  const shade = toImage(
    cw,
    ch,
    (i, px) => {
      px[i * 4] = Math.round(fac[i * 3] * 255);
      px[i * 4 + 1] = Math.round(fac[i * 3 + 1] * 255);
      px[i * 4 + 2] = Math.round(fac[i * 3 + 2] * 255);
      px[i * 4 + 3] = 255;
    },
    true,
  );

  // ---- the second grass: broad, very soft patches (a small picture: it's all soft) ----
  const gr = Math.max(0.5, Math.min(2, Math.sqrt(250_000 / (w * h))));
  const gw = Math.ceil(w * gr);
  const gh = Math.ceil(h * gr);
  const G = fieldNoise(place.seed + 11);
  const grass2 = maskPic(0, 0, gw / gr, gh / gr, gw, gh, (i) => {
    const ux = (i % gw) / gr;
    const uy = Math.floor(i / gw) / gr;
    const v = (G.fbm(ux * 0.16, uy * 0.16) - 0.5) * 2.2 + (G.value(ux * 0.6, uy * 0.6) - 0.5) * 0.6;
    // (dead grass through thin snow, bare earth through the sand: only here and there)
    return pale ? sstep(0.3, 0.75, v) * (climate === 'snow' ? 0.6 : 0.8) : sstep(0.25, 0.75, 1 + v) * 0.85;
  });

  // ---- wild grass: everywhere but round the houses and the square, the two running into each
  // other in ragged patches, and a soft patch now and then out in the wild ----
  const homeShape = shapeCanvas(gw, gh, gr);
  for (const p of parts) {
    partPath(homeShape.ctx, p, 4.5);
    homeShape.ctx.fill();
  }
  for (const s of squares) {
    linePath(homeShape.ctx, [...s.poly, s.poly[0]]);
    homeShape.ctx.fill();
  }
  const home = homeShape.read();
  blur(home, gw, gh, Math.max(1, Math.round(gr * 2)));
  const wild = maskPic(0, 0, gw / gr, gh / gr, gw, gh, (i) => {
    const ux = (i % gw) / gr;
    const uy = Math.floor(i / gw) / gr;
    // (wind ripples on snow and sand: in broad drifts, with smooth ground between, never all over)
    const drifts = pale ? sstep(0.42, 0.66, G.fbm(ux * 0.07 + 11, uy * 0.1 + 5)) * 0.8 : 1;
    return drifts * sstep(0.4, 0.7, 0.85 - home[i] + (G.fbm(ux * 0.2 + 40, uy * 0.2) - 0.5) * 1.1 + (G.value(ux * 0.9, uy * 0.9 + 30) - 0.5) * 0.25);
  });

  const all = (v: Float32Array, k = 1) => maskPic(0, 0, cw / res, ch / res, cw, ch, (i) => v[i] * k);
  return {
    grass2,
    wild,
    worn: all(worn, 0.9),
    dirt: all(dirt),
    cobbles,
    shade,
    stream,
    ...(climate ? { bare: { v: Uint8Array.from(dirt, (v) => v * 255), w: cw, h: ch, res } } : {}),
    tracks: pale ? [...paths.map((q) => Array.from({ length: 9 }, (_, i) => bezier(q, i / 8))), ...roads.filter(isPath).map((q) => q.pts)] : [],
    decor: dressDecor(climate, place.seed, [...decorOf(place, dirt, res, cw, parts, doors, paths, edges), ...(stream?.decor ?? [])]),
  };
}

/** A point along a door's path. */
const bezier = ({ a, b, c }: DoorPath, t: number): Point => ({ x: (1 - t) ** 2 * a.x + 2 * t * (1 - t) * c.x + t * t * b.x, y: (1 - t) ** 2 * a.y + 2 * t * (1 - t) * c.y + t * t * b.y });

/** A path from a front door to the nearest road: a gentle curve (`c` its control point). */
interface DoorPath {
  a: Point;
  b: Point;
  c: Point;
  w: number;
}

function doorPaths(place: Place, doors: OuterDoor[], noise: (x: number, y: number, s: number) => number): DoorPath[] {
  const roads = place.features.filter((f): f is Extract<Feature, { t: 'road' }> => f.t === 'road');
  const out: DoorPath[] = [];
  for (const o of doors) {
    if (!o.front) continue;
    const a = { x: o.x + o.out.x * 1.3, y: o.y + o.out.y * 1.3 };
    let best: { p: Point; d: number; w: number } | null = null;
    for (const r of roads)
      for (let i = 0; i < r.pts.length - 1; i++) {
        const p = r.pts[i];
        const q = r.pts[i + 1];
        const vx = q.x - p.x;
        const vy = q.y - p.y;
        const t = Math.max(0, Math.min(1, ((a.x - p.x) * vx + (a.y - p.y) * vy) / (vx * vx + vy * vy || 1)));
        const c = { x: p.x + t * vx, y: p.y + t * vy };
        const d = Math.hypot(a.x - c.x, a.y - c.y);
        if (!best || d < best.d) best = { p: c, d, w: r.w };
      }
    if (!best || best.d < best.w / 2 + 0.5 || best.d > 24) continue;
    const L = best.d;
    // Out of the door first, then bending towards the road.
    const k = Math.min(L * 0.45, 5);
    const bend = (noise(o.x * 3.1, o.y * 3.1, 2) - 0.5) * L * 0.3;
    const c = { x: a.x + o.out.x * k - o.out.y * bend, y: a.y + o.out.y * k + o.out.x * bend };
    out.push({ a, b: best.p, c, w: 1.1 + (noise(o.x, o.y + 50, 3) - 0.5) * 0.3 });
  }
  return out;
}

/** Plants over the grass, crops in the gardens and clutter in the yards. */
function decorOf(place: Place, dirt: Float32Array, res: number, cw: number, parts: Part[], doors: OuterDoor[], paths: DoorPath[], dirtEdge: Point[]): Spot[] {
  const rng = makeRng(place.seed ^ 0x7e57);
  const noise = makeNoise(place.seed + 23);
  const { w, h } = place.size;
  const by = <T extends Feature['t']>(t: T) => place.features.filter((f): f is Extract<Feature, { t: T }> => f.t === t);
  const fields = by('field');
  const water = by('water');
  const trees = by('tree');
  const rocks = by('rock');
  const wells = by('well');
  const stalls = by('stall');
  const roads = by('road');
  const squares = by('square');
  const partsNear = buckets(parts, (q) => {
    const r = Math.hypot(q.w, q.h) / 2 + 2.6;
    return [q.x - r, q.y - r, q.x + r, q.y + r];
  });
  const fieldsAt = buckets(fields, (f) => boxOf(f.poly, 0));
  const rocksAt = buckets(rocks, (r) => boxOf(r.poly, 0));
  const treesAt = buckets(trees, (t) => [t.x - t.r, t.y - t.r, t.x + t.r, t.y + t.r]);
  const doorsAt = buckets(doors, (o) => [o.x - 3, o.y - 3, o.x + 3, o.y + 3]);
  const allDoors = by('door');
  // (fires, tents, logs to sit on, carts: nothing grows on top of them)
  const thingsAt = buckets(by('furniture'), (f) => { const r = Math.max(f.w, f.h) / 2; return [f.x - r, f.y - r, f.x + r, f.y + r]; });
  const blocked = (p: Point, m: number) =>
    partsNear(p).some((part) => inPart(p, part, m)) ||
    inRampart(place.features, p) ||
    fieldsAt(p).some((f) => pointInPoly(p, f.poly)) ||
    water.some((r) => distToPolyline(p, r.pts) < r.w / 2 + 0.6) ||
    rocksAt(p).some((r) => pointInPoly(p, r.poly)) ||
    wells.some((wl) => Math.hypot(p.x - wl.x, p.y - wl.y) < 1.6) ||
    thingsAt(p).some((f) => Math.hypot(p.x - f.x, p.y - f.y) < Math.max(f.w, f.h) / 2) ||
    stalls.some((s) => Math.hypot(p.x - s.x, p.y - s.y) < Math.max(s.w, s.h)) ||
    place.entrances.some((e) => Math.hypot(p.x - e.x, p.y - e.y) < 1.4);
  // Doorways and the ground in front of them stay clear (tokens stand there).
  const byDoor = (p: Point, r: number) => doorsAt(p).some((o) => Math.hypot(o.x + o.out.x * 1.1 - p.x, o.y + o.out.y * 1.1 - p.y) < r + 1.6);
  // (nor does anything grow up through a porch: a little hangs over its edge)
  const decks = porchesOf(place, () => doors, climateOf(place)).decks.map((d) => ({ poly: d.poly, mid: centreOf(d.poly), reach: Math.max(...d.poly.map((q) => Math.hypot(q.x - d.poly[0].x, q.y - d.poly[0].y))) / 2 }));
  const onPorch = (s: Spot) =>
    decks.some((d) => {
      const [dx, dy] = [s.x - d.mid.x, s.y - d.mid.y];
      const far = Math.hypot(dx, dy);
      if (far > d.reach + s.w) return false;
      const k = Math.max(0, far - s.w * 0.4) / (far || 1);
      return pointInPoly({ x: d.mid.x + dx * k, y: d.mid.y + dy * k }, d.poly);
    });
  const onRoad = (p: Point, r: number) =>
    roads.some((rd) => distToPolyline(p, rd.pts) < rd.w / 2 + r) ||
    squares.some((sq) => pointInPoly(p, sq.poly)) ||
    paths.some((pt) => distToPolyline(p, [pt.a, pt.c, pt.b]) < pt.w / 2 + r);
  const onPath = (p: Point) => paths.some((pt) => distToPolyline(p, [pt.a, pt.c, pt.b]) < pt.w / 2 + 0.5);
  const dirtAt = (p: Point) => dirt[Math.min(dirt.length - 1, Math.floor(p.y * res) * cw + Math.floor(p.x * res))] ?? 0;
  const underTree = (p: Point) => treesAt(p).some((t) => Math.hypot(p.x - t.x, p.y - t.y) < t.r * 0.8);
  const inMap = (p: Point, m: number) => p.x > m && p.y > m && p.x < w - m && p.y < h - m;
  const out: Spot[] = [];
  const add = (keys: string[], p: Point, size: number, a: number, fit = true) => out.push({ group: 'decor', keys, x: p.x, y: p.y, w: size, h: size, a, fit });

  // ---- small things scattered thick, under everything else: pebbles and twigs on the dirt,
  // leaves under and near trees, little flowers and leaves in the grass (their own random
  // numbers, so the rest stays where it was) ----
  {
    const r2 = makeRng(place.seed ^ 0x5ca7);
    const most = Math.min(2600, Math.round(w * h * 0.14));
    const sstep = 0.8;
    let small = 0;
    for (let y = sstep / 2; y < h && small < most; y += sstep)
      for (let x = sstep / 2; x < w && small < most; x += sstep) {
        const p = { x: x + (r2() - 0.5) * sstep, y: y + (r2() - 0.5) * sstep };
        const roll = r2();
        const kind = r2();
        if (!inMap(p, 0.3)) continue;
        const bare = dirtAt(p);
        const nearTree = treesAt(p).some((t) => Math.hypot(p.x - t.x, p.y - t.y) < t.r * 1.6);
        const chance = bare > 0.5 ? 0.11 : nearTree ? 0.28 : 0.05 + Math.max(0, noise(p.x + 500, p.y, 3) - 0.45) * 0.6;
        if (roll > chance || blocked(p, 0.15) || byDoor(p, 0)) continue;
        const key =
          bare > 0.5 ? (kind < 0.8 ? 'pebbles' : kind < 0.9 ? 'twig' : 'leaves') : nearTree ? (kind < 0.7 ? 'leaves' : kind < 0.8 ? 'twig' : 'pebbles') : kind < 0.42 ? 'flower-small' : kind < 0.72 ? 'leaves' : kind < 0.94 ? 'pebbles' : 'twig';
        // (sizes as drawn: a twig's picture is long and thin, pebbles a small loose cluster)
        const size = key === 'twig' ? 0.22 + r2() * 0.1 : key === 'pebbles' ? 0.6 + r2() * 0.3 : key === 'flower-small' ? 0.36 + r2() * 0.14 : 0.2 + r2() * 0.12;
        add([key], p, size, r2() * Math.PI * 2);
        small++;
      }
  }

  // ---- tufts of grass hanging over the dirt's edge, thick (as the test scene) ----
  {
    const r3 = makeRng(place.seed ^ 0x7f75);
    const want = Math.min(2500, dirtEdge.length * 0.45);
    const every = Math.max(1, dirtEdge.length / Math.max(1, want));
    for (let k = 0; k < dirtEdge.length; k += every) {
      const q = dirtEdge[Math.floor(k)];
      const e = { x: q.x + (r3() - 0.5) * 0.3, y: q.y + (r3() - 0.5) * 0.3 };
      if (!inMap(e, 0.3) || blocked(e, 0.1) || byDoor(e, -0.6)) continue;
      add(['tuft'], e, 0.6 + r3() * 0.6, r3() * Math.PI * 2);
    }
  }

  // ---- over the grass: clumps of tufts and long grass, a fern or a bush, now and then flowers ----
  const step = 1.45;
  const max = 2000 + out.length;
  for (let y = step / 2; y < h && out.length < max; y += step)
    for (let x = step / 2; x < w && out.length < max; x += step) {
      const p = { x: x + (rng() - 0.5) * step, y: y + (rng() - 0.5) * step };
      const roll = rng();
      const kind = rng();
      if (!inMap(p, 0.5)) continue;
      // Clumps: more where the noise says so, few elsewhere.
      const n = noise(p.x, p.y, 7);
      if (roll > 0.09 + Math.max(0, n - 0.38) * 1.3) continue;
      const bare = dirtAt(p);
      if (bare > 0.35) continue;
      if (blocked(p, 0.35) || underTree(p) || byDoor(p, 0.3)) continue;
      const near = partsNear(p).some((part) => inPart(p, part, 2.2));
      const a = (rng() - 0.5) * 0.6;
      const s = 0.75 + rng() * 0.5;
      if (bare > 0.12) add(['tuft'], p, 0.8 * s, a);
      else if (kind < 0.42) add(['tuft'], p, 1.1 * s, a);
      else if (kind < 0.66) add(['grass'], p, 0.7 * s, a);
      else if (kind < 0.78) add(['fern', 'tuft'], p, (near ? 1.5 : 1.25) * s, rng() * Math.PI * 2);
      else if (kind < (near ? 0.93 : 0.89)) add(['bush', 'tuft'], p, 1.35 * s, rng() * Math.PI * 2);
      else if (kind < 0.975) add(['flowers', 'tuft'], p, 0.45 * s, a);
      else add(['stump', 'tuft'], p, 1.1 * s, rng() * Math.PI * 2);
    }

  // ---- edges: grass and bushes grow thick where nobody walks: along fences and walls, and
  // round the yards (never on a road, a path or in front of a door) ----
  const edges: { a: Point; b: Point; sides: number[]; m: number; chance: number; bare: number }[] = [];
  for (const f of by('fence'))
    for (let i = 0; i < f.pts.length - 1; i++) edges.push({ a: f.pts[i], b: f.pts[i + 1], sides: [1, -1], m: f.stone ? 1.0 : 0.45, chance: 0.42, bare: 0.2 });
  for (const [x1, y1, x2, y2] of looseWalls(place)) edges.push({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, sides: [1, -1], m: 0.45, chance: 0.42, bare: 0.2 });
  for (const part of parts) {
    if (part.round) continue;
    const c = Math.cos(part.a);
    const s = Math.sin(part.a);
    // Close in along the walls (where nobody walks), on worn yard ground too.
    const hw = part.w / 2 + 0.85;
    const hh = part.h / 2 + 0.85;
    const ring = [
      [-hw, -hh],
      [hw, -hh],
      [hw, hh],
      [-hw, hh],
    ].map(([x, y]) => ({ x: part.x + x * c - y * s, y: part.y + x * s + y * c }));
    for (let i = 0; i < 4; i++) edges.push({ a: ring[i], b: ring[(i + 1) % 4], sides: [0], m: 0, chance: 0.6, bare: 0.85 });
  }
  let edgeCount = 0;
  for (const e of edges) {
    const L = Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y);
    if (L < 0.1) continue;
    const u = { x: (e.b.x - e.a.x) / L, y: (e.b.y - e.a.y) / L };
    const nrm = { x: -u.y, y: u.x };
    for (let t = 0.4; t < L && edgeCount < 1600; t += 0.85)
      for (const side of e.sides) {
        const roll = rng();
        const kind = rng();
        const off = side * (e.m + rng() * 0.45) + (side === 0 ? rng() * 0.7 : 0);
        const p = { x: e.a.x + u.x * t + nrm.x * off, y: e.a.y + u.y * t + nrm.y * off };
        if (roll > e.chance || !inMap(p, 0.5)) continue;
        // (roads and paths are dirt: the dirt picture keeps clumps off them)
        if (dirtAt(p) > e.bare || onPath(p) || byDoor(p, 0.6) || underTree(p) || blocked(p, side === 0 ? 0.2 : 0.3)) continue;
        const s = 0.8 + rng() * 0.5;
        if (kind < 0.36) add(['tuft'], p, 1.1 * s, (rng() - 0.5) * 0.6);
        else if (kind < 0.62) add(['grass', 'tuft'], p, 0.9 * s, (rng() - 0.5) * 0.6);
        else if (kind < 0.84) add(['bush', 'tuft'], p, 1.3 * s, rng() * Math.PI * 2);
        else add(['fern', 'tuft'], p, 1.3 * s, rng() * Math.PI * 2);
        edgeCount++;
      }
  }

  // ---- fields with no hedge or wall: grass grown over their edge, so they fade into the meadow ----
  {
    const fenceLines = by('fence').map((f) => f.pts);
    const r4 = makeRng(place.seed ^ 0xf1e1);
    let n = 0;
    for (const f of fields)
      for (let i = 0; i < f.poly.length && n < 1500; i++) {
        const a = f.poly[i];
        const b = f.poly[(i + 1) % f.poly.length];
        const L = Math.hypot(b.x - a.x, b.y - a.y);
        for (let t = r4() * 0.5; t < L; t += 0.5) {
          const p = { x: a.x + ((b.x - a.x) * t) / L + (r4() - 0.5) * 0.4, y: a.y + ((b.y - a.y) * t) / L + (r4() - 0.5) * 0.4 };
          const roll = r4();
          const kind = r4();
          if (roll > 0.62 || !inMap(p, 0.5) || dirtAt(p) > 0.3 || onPath(p) || fenceLines.some((l) => distToPolyline(p, l) < 0.7)) continue;
          add(kind < 0.55 ? ['tuft'] : kind < 0.85 ? ['grass', 'tuft'] : ['fern', 'tuft'], p, 0.7 + r4() * 0.5, (r4() - 0.5) * 0.8);
          n++;
        }
      }
  }

  // ---- gardens: rows of cabbages and lettuces in the small tilled plots ----
  let crops = 0;
  for (const f of fields) {
    if ((f.crop ?? 'soil') !== 'soil') continue;
    const xs = f.poly.map((p) => p.x);
    const ys = f.poly.map((p) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    if ((x1 - x0) * (y1 - y0) > 90 || crops > 500) continue;
    // (rows along the plot's length: u along them, v across)
    const a = rowsOf(f);
    const c = Math.cos(a);
    const s = Math.sin(a);
    const us = f.poly.map((p) => p.x * c + p.y * s);
    const vs = f.poly.map((p) => -p.x * s + p.y * c);
    for (let v = Math.min(...vs) + 0.75; v < Math.max(...vs) - 0.4; v += 1.25)
      for (let u = Math.min(...us) + 0.7; u < Math.max(...us) - 0.4; u += 0.95) {
        if (rng() < 0.12) continue;
        const p = { x: u * c - v * s, y: u * s + v * c };
        if (!pointInPoly(p, f.poly)) continue;
        add(['crop'], p, 0.85 + rng() * 0.2, rng() * Math.PI * 2);
        crops++;
      }
  }

  // ---- yards: a few things kept against the outside walls of most buildings (barrels,
  // crates, sacks, firewood, a wheelbarrow; farms and stables hay, a cart or a lean-to),
  // never on the front door's side ----
  const buildings = by('building');
  const FARMS = new Set(['farm', 'stable', 'mill', 'barn']);
  for (const b of buildings) {
    if (b.ruined || rng() < 0.2) continue;
    const front = doors.find((o) => o.building === b && o.front);
    const farm = FARMS.has(b.type);
    const groups = 1 + Math.floor(rng() * (farm ? 3 : 2.4));
    const used: number[] = [];
    for (let g = 0; g < groups; g++) {
      const part = partsOf(b)[Math.floor(rng() * Math.min(2, partsOf(b).length))];
      if (part.round) continue;
      const c = Math.cos(part.a);
      const s = Math.sin(part.a);
      const side = Math.floor(rng() * 4);
      const normal = [{ x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }][side];
      const nWorld = { x: normal.x * c - normal.y * s, y: normal.x * s + normal.y * c };
      // Not on the front: that's the porch, the path and the way in.
      if (front && nWorld.x * front.out.x + nWorld.y * front.out.y > 0.7) continue;
      if (used.includes(side)) continue;
      used.push(side);
      const tangent = { x: -normal.y, y: normal.x };
      const along = side % 2 === 0 ? part.w : part.h;
      const out1 = (side % 2 === 0 ? part.h : part.w) / 2;
      const at = (t: number, o: number) => {
        const lx = normal.x * (out1 + o) + tangent.x * t;
        const ly = normal.y * (out1 + o) + tangent.y * t;
        return { x: part.x + lx * c - ly * s, y: part.y + lx * s + ly * c };
      };
      const clear = (p: Point, r: number) =>
        !allDoors.some((d) => Math.hypot(d.x - p.x, d.y - p.y) < r + 1.4) &&
        !place.entrances.some((e) => Math.hypot(e.x - p.x, e.y - p.y) < r + 1.4) &&
        !onRoad(p, r) &&
        !water.some((rv) => distToPolyline(p, rv.pts) < rv.w / 2 + r + 0.5) &&
        !fieldsAt(p).some((f) => pointInPoly(p, f.poly)) &&
        !partsNear(p).some((q) => q !== part && inPart(p, q, r * 0.5)) &&
        inMap(p, 1);
      const wallA = part.a + Math.atan2(tangent.y, tangent.x);
      const pool = farm ? ['hay', 'hay', 'cart', 'lean-to', 'firewood', 'barrels', 'wheelbarrow', 'sacks'] : ['barrels', 'crates', 'firewood', 'firewood', 'sacks', 'wheelbarrow', 'barrels'];
      const kind = pool[Math.floor(rng() * pool.length)];
      const t0 = (rng() - 0.5) * Math.max(0, along - 3);
      const put = (keys: string[], p: Point, wd: number, ht: number, a: number, fit = true) => out.push({ group: 'decor', keys, x: p.x, y: p.y, w: wd, h: ht, a, fit });
      if (kind === 'cart') {
        const p = at((rng() - 0.5) * Math.max(0, along - 4), 1.6);
        if (clear(p, 1.6)) put(['cart'], p, 1.9, 2.9, wallA + Math.PI / 2 + (rng() - 0.5) * 0.3, false);
      } else if (kind === 'lean-to') {
        if (along < 4) continue;
        const p = at(t0 * 0.5, 1.0);
        if (clear(p, 1.4)) put(['lean-to', 'firewood'], p, 3, 2, wallA + Math.PI, false);
      } else if (kind === 'hay') {
        const p = at(t0, 0.75);
        if (clear(p, 1.0)) put(['hay', 'sack'], p, 2, 1, wallA + (rng() - 0.5) * 0.2, false);
      } else if (kind === 'firewood') {
        const p = at(t0, 0.5);
        if (clear(p, 1.0)) put(['firewood', furnitureKey('barrel')], p, 2.2, 0.9, wallA + Math.PI, false);
      } else if (kind === 'wheelbarrow') {
        const p = at(t0, 1.1);
        if (clear(p, 0.9)) put(['wheelbarrow'], p, 0.9, 1.8, wallA + Math.PI / 2 + (rng() - 0.5) * 0.8, false);
      } else {
        const key = furnitureKey(kind === 'barrels' ? 'barrel' : kind === 'crates' ? 'crate' : 'sack');
        const n = 1 + Math.floor(rng() * 3);
        let t = t0;
        for (let k = 0; k < n; k++) {
          const p = at(t, 0.5 + (k === 2 ? 0.8 : 0));
          if (clear(p, 0.5)) put([key], p, 0.8, 0.8, wallA + (rng() - 0.5) * 0.4);
          t += k === 1 ? 0 : 0.85;
        }
      }
    }
  }
  return out.filter((s) => !onPorch(s));
}

const cache = new WeakMap<Place, Ground>();

/** The soft ground of a place (worked out once per version of the place). */
export function groundOf(place: Place): Ground {
  let g = cache.get(place);
  if (!g) {
    const outdoors = place.kind === 'village' || place.kind === 'wild';
    // (timed for the checks: performance entry "ground")
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    g = outdoors && typeof document !== 'undefined' ? makeGround(place) : { grass2: null, wild: null, worn: null, dirt: null, cobbles: [], shade: null, stream: null, decor: [], tracks: [] };
    if (outdoors && typeof performance !== 'undefined' && performance.measure) performance.measure('ground', { start: t0 });
    cache.set(place, g);
  }
  return g;
}
