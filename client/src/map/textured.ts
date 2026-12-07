// The soft parts of a textured map (with the art packs' textures, see docs/ART.md): worked out once
// per place, deterministic from its seed, and only when the art is on this screen.
//
// - Dirt: one small greyscale picture (a few pixels per square) saying where roads, squares,
//   riverbanks and trodden doorsteps are. It masks the dirt texture over the grass; stretched by
//   the browser it gives soft, ragged edges for free (no filters when drawing).
// - Shade: one small picture multiplied over the ground: patches of darker grass, darker grass
//   at the foot of walls, and soft shadows of buildings, walls and trees cast down and right.
// - Decor: where tufts, ferns, bushes, flowers, stumps, garden crops and yard clutter go
//   (drawing only: they never block movement or sight). Sparse, and never on roads or floors.

import type { Point } from '../../../shared/geometry.ts';
import { CHUNK, looseWalls, type Feature, type Place } from '../../../shared/places.ts';
import { makeNoise, makeRng } from '../../../shared/random.ts';
import { furnitureKey } from '../../../shared/art.ts';
import { outerDoors, type OuterDoor, type Spot } from './art.ts';
import { texTint } from './biome-art.ts';

export interface Ground {
  /** Where the dirt shows (white, with alpha), as a picture covering the whole place. */
  dirt: string | null;
  /** Shadows and darker grass, multiplied over the ground. */
  shade: string | null;
  /** Plants, crops and clutter, drawn as pictures (group 'decor'). */
  decor: Spot[];
  /** Where the softer meadow grass shows (white, with alpha), one pixel per square. */
  meadow: string | null;
}

const LIGHT = { x: -0.61, y: -0.79 }; // from the top left (as in art.ts)

type Building = Extract<Feature, { t: 'building' }>;
type Part = { x: number; y: number; w: number; h: number; a: number; round?: boolean };

function partsOf(b: Building): Part[] {
  if (b.parts?.length) return b.parts;
  const [p0, p1, p2] = b.poly;
  const c = b.poly.reduce((a, p) => ({ x: a.x + p.x / b.poly.length, y: a.y + p.y / b.poly.length }), { x: 0, y: 0 });
  return [{ x: c.x, y: c.y, w: Math.hypot(p1.x - p0.x, p1.y - p0.y), h: Math.hypot(p2.x - p1.x, p2.y - p1.y), a: Math.atan2(p1.y - p0.y, p1.x - p0.x) }];
}

/** Is p inside a building piece, grown by `m` on every side? */
function inPart(p: Point, part: Part, m: number) {
  const dx = p.x - part.x;
  const dy = p.y - part.y;
  if (part.round) return Math.hypot(dx, dy) < part.w / 2 + m;
  const c = Math.cos(part.a);
  const s = Math.sin(part.a);
  return Math.abs(dx * c + dy * s) < part.w / 2 + m && Math.abs(-dx * s + dy * c) < part.h / 2 + m;
}

function inPoly(p: Point, poly: Point[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function distToLine(p: Point, pts: Point[]) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / (vx * vx + vy * vy || 1)));
    best = Math.min(best, Math.hypot(p.x - (a.x + t * vx), p.y - (a.y + t * vy)));
  }
  return best;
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
const polyBox = (poly: Point[], m = 0): [number, number, number, number] => {
  const xs = poly.map((p) => p.x);
  const ys = poly.map((p) => p.y);
  return [Math.min(...xs) - m, Math.min(...ys) - m, Math.max(...xs) + m, Math.max(...ys) + m];
};

/** Blurs a one-channel picture in place (a box blur, run twice: close to a soft gaussian). */
function blur(v: Float32Array, w: number, h: number, r: number) {
  if (r < 1) return;
  const tmp = new Float32Array(v.length);
  const pass = (src: Float32Array, dst: Float32Array, horizontal: boolean) => {
    const n = horizontal ? w : h;
    const lines = horizontal ? h : w;
    for (let l = 0; l < lines; l++) {
      let sum = 0;
      const at = (i: number) => {
        const k = Math.max(0, Math.min(n - 1, i));
        return horizontal ? src[l * w + k] : src[k * w + l];
      };
      for (let i = -r; i <= r; i++) sum += at(i);
      for (let i = 0; i < n; i++) {
        dst[horizontal ? l * w + i : i * w + l] = sum / (2 * r + 1);
        sum += at(i + r + 1) - at(i - r);
      }
    }
  };
  for (let k = 0; k < 2; k++) {
    pass(v, tmp, true);
    pass(tmp, v, false);
  }
}

/** A canvas to draw a one-channel shape picture on, `res` pixels per map unit. */
function shapeCanvas(cw: number, ch: number, res: number) {
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.setTransform(res, 0, 0, res, 0, 0);
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const read = () => {
    const data = ctx.getImageData(0, 0, cw, ch).data;
    const v = new Float32Array(cw * ch);
    // (the alpha: white drawn see-through keeps its colour channels at full white)
    for (let i = 0; i < v.length; i++) v[i] = data[i * 4 + 3] / 255;
    return v;
  };
  return { ctx, read };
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

function toImage(cw: number, ch: number, fill: (i: number, px: Uint8ClampedArray) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(cw, ch);
  for (let i = 0; i < cw * ch; i++) fill(i, img.data);
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL();
}

/** The soft ground of an outdoor place (villages, open land). */
function makeGround(place: Place): Ground {
  const { w, h } = place.size;
  const by = <T extends Feature['t']>(t: T) => place.features.filter((f): f is Extract<Feature, { t: T }> => f.t === t);
  // Pixels per unit: about 4 (soft edges a quarter of a square wide), fewer on big places (at
  // most about 180,000 pixels: the browser stretches it smoothly, and the edges are soft anyway).
  const res = Math.max(1, Math.min(4, 1600 / Math.max(w, h), Math.sqrt(180000 / (w * h))));
  const cw = Math.ceil(w * res);
  const ch = Math.ceil(h * res);
  const noise = makeNoise(place.seed + 11);
  const made = place.land ? new Set(place.land.chunks) : null;
  const buildings = by('building');
  const parts = buildings.flatMap((b) => partsOf(b));
  const doors = outerDoors(place);
  const paths = doorPaths(place, doors, noise);

  // ---- dirt: roads, squares, banks, yards, doorsteps, paths, and a few bare patches ----
  const dirtShape = shapeCanvas(cw, ch, res);
  {
    const { ctx } = dirtShape;
    for (const r of by('road')) {
      ctx.lineWidth = r.w * 1.05;
      linePath(ctx, r.pts);
      ctx.stroke();
    }
    for (const s of by('square')) {
      polyPath(ctx, s.poly);
      ctx.fill();
    }
    for (const r of by('water')) {
      ctx.lineWidth = r.w + 2.6;
      linePath(ctx, r.pts);
      ctx.stroke();
    }
    for (const wl of by('well')) {
      ctx.beginPath();
      ctx.arc(wl.x, wl.y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    // Trodden ground at every way in.
    for (const e of place.entrances) {
      ctx.beginPath();
      ctx.arc(e.x, e.y, 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const b of by('bridge')) {
      ctx.lineWidth = b.w + 1.5;
      linePath(ctx, [b.a, b.b]);
      ctx.stroke();
    }
    // Worn yards round the houses (patchy: the noise below leaves about half of it bare).
    ctx.globalAlpha = 0.5;
    for (const b of buildings) {
      if (b.ruined) continue;
      for (const part of partsOf(b)) {
        partPath(ctx, part, 1.5);
        ctx.fill();
      }
    }
    // Trodden ground outside every door, and paths from the front doors to the road.
    ctx.globalAlpha = 1;
    for (const o of doors) {
      ctx.beginPath();
      ctx.arc(o.x + o.out.x * 1.1, o.y + o.out.y * 1.1, o.front ? 1.5 : 1.1, 0, Math.PI * 2);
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
  const dirt = dirtShape.read();
  blur(dirt, cw, ch, Math.max(1, Math.round(res * 0.3)));
  // Ragged edges and bare patches, from noise: a soft but uneven line between dirt and grass.
  const n5 = coarseNoise(noise, 5, w + 77, h, 0.5);
  const n9 = coarseNoise(noise, 9, w + 400, h, 1);
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++) {
      const i = y * cw + x;
      const ux = x / res;
      const uy = y / res;
      const patch = Math.max(0, n9(ux + 400, uy) - 0.72) * 2.4;
      // Plain grass (nearly all of a big map): no dirt can come up there, skip the fine noise.
      if (dirt[i] < 0.01 && patch === 0) {
        dirt[i] = 0;
        continue;
      }
      const n = noise(ux, uy, 1.6) - 0.5 + (n5(ux + 77, uy) - 0.5) * 0.8;
      const v = Math.max(dirt[i] + n * 0.45, patch + n * 0.25);
      dirt[i] = Math.max(0, Math.min(1, (v - 0.38) * 3.2));
    }
  blur(dirt, cw, ch, 1);

  // ---- shade: darker grass by walls and in patches; soft shadows cast down and right ----
  const castShape = shapeCanvas(cw, ch, res);
  const footShape = shapeCanvas(cw, ch, res);
  {
    const off = { x: -LIGHT.x * 1.0, y: -LIGHT.y * 1.0 };
    const { ctx } = castShape;
    for (const b of buildings) {
      if (b.ruined) continue;
      for (const p of partsOf(b)) {
        partPath(ctx, p, 0, off);
        ctx.fill();
      }
    }
    for (const t of by('tree')) {
      ctx.beginPath();
      ctx.arc(t.x + off.x * 1.2, t.y + off.y * 1.2, t.r * 0.95, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.lineWidth = 0.5;
    for (const f of by('fence')) {
      ctx.lineWidth = f.stone ? 1.1 : 0.4;
      linePath(ctx, f.pts.map((p) => ({ x: p.x + off.x * 0.35, y: p.y + off.y * 0.35 })));
      ctx.stroke();
    }
    for (const t of by('tower')) {
      ctx.beginPath();
      ctx.arc(t.x + off.x, t.y + off.y, t.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.lineWidth = 0.45;
    for (const [x1, y1, x2, y2] of looseWalls(place)) {
      linePath(ctx, [{ x: x1 + off.x * 0.4, y: y1 + off.y * 0.4 }, { x: x2 + off.x * 0.4, y: y2 + off.y * 0.4 }]);
      ctx.stroke();
    }
    const foot = footShape.ctx;
    for (const p of parts) {
      partPath(foot, p, 1.3);
      foot.fill();
    }
    for (const t of by('tree')) {
      foot.beginPath();
      foot.arc(t.x, t.y, t.r * 1.25, 0, Math.PI * 2);
      foot.fill();
    }
    foot.lineWidth = 1.6;
    for (const f of by('fence')) {
      linePath(foot, f.pts);
      foot.stroke();
    }
  }
  const cast = castShape.read();
  blur(cast, cw, ch, Math.max(1, Math.round(res * 0.6)));
  const foot = footShape.read();
  blur(foot, cw, ch, Math.round(res * 0.9));

  const reach = Math.min(w, h) * 0.5;
  const n14 = coarseNoise(noise, 14, w, h, 1.5);
  const n11 = coarseNoise(noise, 11, w + 900, h, 1.2);
  const tint = texTint(place);
  const shade = toImage(cw, ch, (i, px) => {
    const x = i % cw;
    const y = Math.floor(i / cw);
    const ux = x / res;
    const uy = y / res;
    if (made && !made.has(`${Math.floor(ux / CHUNK)},${Math.floor(uy / CHUNK)}`)) return;
    // Darker, richer grass in broad patches and towards the map's edges.
    // (Less on snow, sand or ash: their colours are laid over the grass picture.)
    const bare = tint(ux, uy);
    const patches = Math.max(0, 0.62 - n14(ux, uy)) * 0.9 * (1 - bare);
    const edge = place.land ? 0 : Math.max(0, Math.min(1, 1 - Math.min(ux, uy, w - ux, h - uy) / reach)) * 0.25;
    const g = Math.min(1, patches + edge + foot[i] * 0.7) * (1 - dirt[i] * 0.5);
    const s = cast[i] * 0.74;
    // Sunlit, drier patches of grass where nothing shades it.
    const sun = Math.max(0, n11(ux + 900, uy) - 0.58) * 1.6 * (1 - g) * (1 - s) * (1 - dirt[i]) * (1 - bare);
    if (sun > g * 0.55 && sun > s) {
      px[i * 4] = 150;
      px[i * 4 + 1] = 146;
      px[i * 4 + 2] = 70;
      px[i * 4 + 3] = Math.round(Math.min(0.3, sun) * 255);
      return;
    }
    const a = 1 - (1 - g * 0.55) * (1 - s);
    // Shadow is near black; grass shade a deep green.
    const k = s / Math.max(0.001, s + g * 0.55);
    px[i * 4] = Math.round(26 * (1 - k) + 8 * k);
    px[i * 4 + 1] = Math.round(48 * (1 - k) + 10 * k);
    px[i * 4 + 2] = Math.round(22 * (1 - k) + 14 * k);
    px[i * 4 + 3] = Math.round(Math.min(1, a) * 255);
  });
  const dirtUrl = toImage(cw, ch, (i, px) => {
    px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = 255;
    px[i * 4 + 3] = Math.round(dirt[i] * 255);
  });

  // ---- meadow: softer, browner grass in broad patches, more of it round the yards (one
  // pixel per two squares: the patches are broad) ----
  const mw = Math.ceil(w / 2);
  const mh = Math.ceil(h / 2);
  const n10 = coarseNoise(noise, 10, w + 1300, h, 2);
  const meadow = toImage(mw, mh, (i, px) => {
    const x = (i % mw) * 2;
    const y = Math.floor(i / mw) * 2;
    const fi = Math.min(cw * ch - 1, Math.floor(y * res) * cw + Math.floor(x * res));
    const m = Math.max(0, Math.min(1, (n10(x + 1300, y) - 0.5) * 3.2 + foot[fi] * 0.5));
    px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = 255;
    px[i * 4 + 3] = Math.round(m * (1 - tint(x, y)) * 255);
  });

  return { dirt: dirtUrl, shade, meadow, decor: decorOf(place, dirt, res, cw, parts, doors, paths) };
}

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
function decorOf(place: Place, dirt: Float32Array, res: number, cw: number, parts: Part[], doors: OuterDoor[], paths: DoorPath[]): Spot[] {
  const rng = makeRng(place.seed ^ 0x7e57);
  const noise = makeNoise(place.seed + 23);
  const { w, h } = place.size;
  const by = <T extends Feature['t']>(t: T) => place.features.filter((f): f is Extract<Feature, { t: T }> => f.t === t);
  const made = place.land ? new Set(place.land.chunks) : null;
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
  const fieldsAt = buckets(fields, (f) => polyBox(f.poly));
  const rocksAt = buckets(rocks, (r) => polyBox(r.poly));
  const treesAt = buckets(trees, (t) => [t.x - t.r, t.y - t.r, t.x + t.r, t.y + t.r]);
  const doorsAt = buckets(doors, (o) => [o.x - 3, o.y - 3, o.x + 3, o.y + 3]);
  const allDoors = by('door');
  const blocked = (p: Point, m: number) =>
    partsNear(p).some((part) => inPart(p, part, m)) ||
    fieldsAt(p).some((f) => inPoly(p, f.poly)) ||
    water.some((r) => distToLine(p, r.pts) < r.w / 2 + 0.6) ||
    rocksAt(p).some((r) => inPoly(p, r.poly)) ||
    wells.some((wl) => Math.hypot(p.x - wl.x, p.y - wl.y) < 1.6) ||
    stalls.some((s) => Math.hypot(p.x - s.x, p.y - s.y) < Math.max(s.w, s.h)) ||
    place.entrances.some((e) => Math.hypot(p.x - e.x, p.y - e.y) < 1.4);
  // Doorways and the ground in front of them stay clear (tokens stand there).
  const byDoor = (p: Point, r: number) => doorsAt(p).some((o) => Math.hypot(o.x + o.out.x * 1.1 - p.x, o.y + o.out.y * 1.1 - p.y) < r + 1.6);
  const onRoad = (p: Point, r: number) =>
    roads.some((rd) => distToLine(p, rd.pts) < rd.w / 2 + r) ||
    squares.some((sq) => inPoly(p, sq.poly)) ||
    paths.some((pt) => distToLine(p, [pt.a, pt.c, pt.b]) < pt.w / 2 + r);
  const onPath = (p: Point) => paths.some((pt) => distToLine(p, [pt.a, pt.c, pt.b]) < pt.w / 2 + 0.5);
  const dirtAt = (p: Point) => dirt[Math.min(dirt.length - 1, Math.floor(p.y * res) * cw + Math.floor(p.x * res))] ?? 0;
  const underTree = (p: Point) => treesAt(p).some((t) => Math.hypot(p.x - t.x, p.y - t.y) < t.r * 0.8);
  const inMap = (p: Point, m: number) =>
    p.x > m && p.y > m && p.x < w - m && p.y < h - m && (!made || made.has(`${Math.floor(p.x / CHUNK)},${Math.floor(p.y / CHUNK)}`));
  const out: Spot[] = [];
  const add = (keys: string[], p: Point, size: number, a: number, fit = true) => out.push({ group: 'decor', keys, x: p.x, y: p.y, w: size, h: size, a, fit });

  // ---- over the grass: clumps of tufts and long grass, a fern or a bush, now and then flowers ----
  const step = 1.45;
  const max = 2000;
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
      else if (kind < 0.975) add(['flowers', 'tuft'], p, 0.8 * s, a);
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

  // ---- gardens: rows of cabbages and lettuces in the small tilled plots ----
  let crops = 0;
  for (const f of fields) {
    if ((f.crop ?? 'soil') !== 'soil') continue;
    const xs = f.poly.map((p) => p.x);
    const ys = f.poly.map((p) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    if ((x1 - x0) * (y1 - y0) > 90 || crops > 500) continue;
    const across = (f.a ?? 0) === 0;
    for (let v = (across ? y0 : x0) + 0.75; v < (across ? y1 : x1) - 0.4; v += 1.25)
      for (let u = (across ? x0 : y0) + 0.7; u < (across ? x1 : y1) - 0.4; u += 0.95) {
        if (rng() < 0.12) continue;
        const p = across ? { x: u, y: v } : { x: v, y: u };
        if (!inPoly(p, f.poly)) continue;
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
        !water.some((rv) => distToLine(p, rv.pts) < rv.w / 2 + r + 0.5) &&
        !fieldsAt(p).some((f) => inPoly(p, f.poly)) &&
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
  return out;
}

const cache = new WeakMap<Place, Ground>();

/** The soft ground of a place (worked out once per version of the place). */
export function groundOf(place: Place): Ground {
  let g = cache.get(place);
  if (!g) {
    const outdoors = place.kind === 'village' || place.kind === 'land';
    g = outdoors && typeof document !== 'undefined' ? makeGround(place) : { dirt: null, shade: null, meadow: null, decor: [] };
    cache.set(place, g);
  }
  return g;
}
