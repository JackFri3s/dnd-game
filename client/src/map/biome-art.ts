// The look of the country on painted maps (open land, villages and towns): the ground's colours
// by biome (drifting with the land), mottled by noise into damp and dry patches and worn ground;
// patches of water, sea, marsh, mud, thickets, scree, dunes, ice, snowdrifts, lava and sinkholes;
// ridges and cliffs; trees of every kind (woods drawn as one dense canopy); and the small plants
// and stones scattered over it all (ferns, bushes, reeds, flowers, cacti, mushrooms, crystals...),
// worked out here from the map's seed so every screen draws the same map.

import type { Biome } from '../../../shared/biomes.ts';
import { biomeAt, hashOf } from '../../../shared/biome-land.ts';
import type { Point } from '../../../shared/geometry.ts';
import { CHUNK, type Feature, type PatchKind, type Place, type TreeKind } from '../../../shared/places.ts';
import { makeNoise, makeRng } from '../../../shared/random.ts';
import { pointInPoly } from '../../../shared/shapes.ts';
import type { Layer, Spot } from './art.ts';

const n2 = (v: number) => Math.round(v * 100) / 100;
const P = (p: Point) => `${n2(p.x)},${n2(p.y)}`;
const polyD = (pts: Point[], close = true) => (pts.length ? `M${pts.map(P).join('L')}${close ? 'Z' : ''}` : '');
const circleD = (x: number, y: number, r: number) => `M${n2(x - r)},${n2(y)}a${n2(r)},${n2(r)} 0 1 0 ${n2(2 * r)},0a${n2(r)},${n2(r)} 0 1 0 ${n2(-2 * r)},0Z`;
const lineD = (a: Point, b: Point) => `M${P(a)}L${P(b)}`;
const LIGHT = { x: -0.61, y: -0.79 };
const centroid = (pts: Point[]) => pts.reduce((a, p) => ({ x: a.x + p.x / pts.length, y: a.y + p.y / pts.length }), { x: 0, y: 0 });

/** A closed blob with rounded edges through the middles of its sides. */
function smoothBlob(pts: Point[]) {
  if (pts.length < 3) return '';
  const mids = pts.map((p, i) => ({ x: (p.x + pts[(i + 1) % pts.length].x) / 2, y: (p.y + pts[(i + 1) % pts.length].y) / 2 }));
  return `M${P(mids[mids.length - 1])}${pts.map((p, i) => `Q${P(p)} ${P(mids[i])}`).join('')}Z`;
}

/** A shape moved and scaled about its middle. */
const scaled = (pts: Point[], k: number, dx = 0, dy = 0) => {
  const c = centroid(pts);
  return pts.map((p) => ({ x: c.x + (p.x - c.x) * k + dx, y: c.y + (p.y - c.y) * k + dy }));
};

/** A tree crown: a circle with a bumpy edge. */
function crown(cx: number, cy: number, r: number, bumps: number, rot: number) {
  const pts = Array.from({ length: bumps }, (_, i) => {
    const a = rot + (i / bumps) * Math.PI * 2;
    return { x: cx + Math.cos(a) * r * 0.84, y: cy + Math.sin(a) * r * 0.84 };
  });
  const chord = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
  const br = n2(chord * 0.62);
  return `M${P(pts[0])}${pts.map((_, i) => `A${br},${br} 0 0 1 ${P(pts[(i + 1) % bumps])}`).join('')}Z`;
}

/** A star: spiky crowns of conifers, crystals. */
function star(cx: number, cy: number, r: number, spikes: number, inner: number, rot: number) {
  const pts: Point[] = [];
  for (let i = 0; i < spikes * 2; i++) {
    const a = rot + (i / (spikes * 2)) * Math.PI * 2;
    const rr = i % 2 ? r * inner : r;
    pts.push({ x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr });
  }
  return polyD(pts);
}

// ---------------------------------------------------------------------------
// The ground's colours
// ---------------------------------------------------------------------------

type RGB = [number, number, number];
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

/** Ground colours by biome: the usual, damp (darker), dry (lighter), worn (dirt), and a rare accent. */
const GROUND: Record<Biome, RGB[]> = {
  woodland: ['#8bb06c', '#6c9655', '#a9c27c', '#a8916a', '#5f8a4c'].map(hex),
  grassland: ['#a2c178', '#87ab63', '#c4cd88', '#b49d6f', '#93b46a'].map(hex),
  coast: ['#a5bd7f', '#8aa96b', '#cfcd98', '#d3c495', '#98b37a'].map(hex),
  swamp: ['#7b9264', '#5d7652', '#97a46f', '#6f6247', '#4f6a4b'].map(hex),
  mountain: ['#9aa47e', '#7e8d6a', '#b8b79c', '#a09a88', '#8a8a7a'].map(hex),
  snow: ['#e9eef3', '#d3dbe5', '#fbfcfd', '#c4cad1', '#dfe6ee'].map(hex),
  desert: ['#e0c68c', '#cfae74', '#ecd8a4', '#c59f66', '#d8b97f'].map(hex),
  jungle: ['#6c9d57', '#538745', '#89b663', '#87744a', '#4d8040'].map(hex),
  volcanic: ['#5f5754', '#47413f', '#79716b', '#3a3432', '#6a4a3c'].map(hex),
  feywild: ['#8cc387', '#6cae88', '#b8d88e', '#c3a5c6', '#9fd0b0'].map(hex),
  underdark: ['#4b4751', '#37343e', '#5e5967', '#433b36', '#3f4a52'].map(hex),
};

const groundCache = new WeakMap<Place, { href: string; x: number; y: number; w: number; h: number } | null>();

/** Whether a place has a biome look (made with one, or open land / villages from before: woodland). */
export const biomeOfPlace = (place: Pick<Place, 'context'>, x: number, y: number, seed: number) => biomeAt(seed, place.context, x, y);

/**
 * The ground as a small picture stretched over the map (the browser smooths it): the biome's
 * colours, drifting with the land, mottled into damp and dry patches and worn ground.
 */
export function groundImage(place: Place, overTexture = false): { href: string; x: number; y: number; w: number; h: number } | null {
  const cache = overTexture ? tintCache : groundCache;
  if (cache.has(place)) return cache.get(place)!;
  let out: { href: string; x: number; y: number; w: number; h: number } | null = null;
  if (typeof document !== 'undefined' && (!overTexture || hasTint(place))) out = makeGround(place, overTexture);
  cache.set(place, out);
  return out;
}

/** Over the pack's grass picture, how strongly each biome's colours cover it (green country: not at all). */
const TEX_TINT: Record<Biome, number> = {
  woodland: 0, grassland: 0.3, coast: 0.45, swamp: 0.5, mountain: 0.6, snow: 0.86, desert: 0.84, jungle: 0.3, volcanic: 0.8, feywild: 0.4, underdark: 0.86,
};
const tintCache = new WeakMap<Place, { href: string; x: number; y: number; w: number; h: number } | null>();
function hasTint(place: Place) {
  const b = place.context.biome;
  if (!b) return false;
  // Open land drifts into other biomes, so it may need a tint even in woodland.
  return place.kind === 'land' || TEX_TINT[b] > 0;
}

/**
 * How much the biome's colours cover the grass picture at a point (0 in green country): the
 * textured ground's dark-green shade is weakened by this, so snow and sand aren't stained green.
 */
export function texTint(place: Place): (x: number, y: number) => number {
  const b = place.context.biome;
  if (!b || !hasTint(place)) return () => 0;
  if (place.kind !== 'land') return () => TEX_TINT[b];
  const G = 16;
  const gw = Math.ceil(place.size.w / G) + 2;
  const gh = Math.ceil(place.size.h / G) + 2;
  const grid = new Float32Array(gw * gh).fill(-1);
  const at = (i: number, j: number) => {
    const k = j * gw + i;
    if (grid[k] < 0) grid[k] = TEX_TINT[biomeAt(place.seed, place.context, i * G, j * G)];
    return grid[k];
  };
  return (x, y) => {
    const gx = Math.max(0, Math.min(gw - 2, x / G));
    const gy = Math.max(0, Math.min(gh - 2, y / G));
    const i = Math.floor(gx);
    const j = Math.floor(gy);
    const fx = gx - i;
    const fy = gy - j;
    return (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy;
  };
}

function makeGround(place: Place, overTexture: boolean) {
  const { w, h } = place.size;
  const res = place.land ? 2 : 1;
  // Only where there's land (open land: the chunks made so far), in a box round them.
  const chunks = place.land ? place.land.chunks.map((k) => k.split(',').map(Number)) : null;
  let bx0 = 0;
  let by0 = 0;
  let bx1 = w;
  let by1 = h;
  if (chunks?.length) {
    bx0 = Math.min(...chunks.map((c) => c[0])) * CHUNK;
    by0 = Math.min(...chunks.map((c) => c[1])) * CHUNK;
    bx1 = (Math.max(...chunks.map((c) => c[0])) + 1) * CHUNK;
    by1 = (Math.max(...chunks.map((c) => c[1])) + 1) * CHUNK;
  }
  const cw = Math.ceil((bx1 - bx0) / res);
  const ch = Math.ceil((by1 - by0) / res);
  if (cw <= 0 || ch <= 0 || cw * ch > 4_000_000) return null;
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData(cw, ch);
  const made = chunks ? new Set(place.land!.chunks) : null;
  const noise = makeNoise(place.seed + 19);
  // The palette on a coarse grid (biomes blended at their borders), then per pixel.
  const G = 8;
  const gw = Math.ceil((bx1 - bx0) / G) + 2;
  const gh = Math.ceil((by1 - by0) / G) + 2;
  const pal = new Float32Array(gw * gh * 16);
  const uniform = !place.context.biome || place.kind !== 'land';
  const one = GROUND[uniform ? (place.context.biome ?? 'woodland') : 'woodland'];
  for (let j = 0; j < gh; j++)
    for (let i = 0; i < gw; i++) {
      const x = bx0 + i * G;
      const y = by0 + j * G;
      const o = (j * gw + i) * 16;
      if (uniform) {
        for (let k = 0; k < 5; k++) for (let c = 0; c < 3; c++) pal[o + k * 3 + c] = one[k][c];
        pal[o + 15] = TEX_TINT[place.context.biome ?? 'woodland'];
        continue;
      }
      if (made && !made.has(`${Math.floor(x / CHUNK)},${Math.floor(y / CHUNK)}`) && !made.has(`${Math.floor((x - G) / CHUNK)},${Math.floor((y - G) / CHUNK)}`)) continue;
      const samples: Biome[] = [];
      for (const [dx, dy] of [[0, 0], [-11, -7], [11, 7], [-7, 11], [7, -11]]) samples.push(biomeAt(place.seed, place.context, x + dx, y + dy));
      for (const b of samples) {
        const p = GROUND[b];
        for (let k = 0; k < 5; k++) for (let c = 0; c < 3; c++) pal[o + k * 3 + c] += p[k][c] / samples.length;
        pal[o + 15] += TEX_TINT[b] / samples.length;
      }
    }
  const mix = (a: number, b: number, t: number) => a + (b - a) * t;
  const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const col = [0, 0, 0];
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++) {
      const px = bx0 + (x + 0.5) * res;
      const py = by0 + (y + 0.5) * res;
      if (made && !made.has(`${Math.floor(px / CHUNK)},${Math.floor(py / CHUNK)}`)) continue;
      const gx = (px - bx0) / G;
      const gy = (py - by0) / G;
      const i0 = Math.min(gw - 2, Math.floor(gx));
      const j0 = Math.min(gh - 2, Math.floor(gy));
      const fx = gx - i0;
      const fy = gy - j0;
      const n1 = noise(px, py, 26);
      const n2v = noise(px + 311, py - 97, 7);
      const n3 = noise(px - 713, py + 211, 44);
      const damp = clamp((n1 - 0.53) * 5.5);
      const dry = clamp((0.45 - n1) * 5.5);
      const worn = clamp((n3 - 0.63) * 7) * 0.85;
      const accent = clamp((n2v - 0.62) * 5) * 0.6;
      const grain = 1 + (n2v - 0.5) * 0.16;
      const lerp = (o: number) => {
        const a = mix(pal[(j0 * gw + i0) * 16 + o], pal[(j0 * gw + i0 + 1) * 16 + o], fx);
        const b = mix(pal[((j0 + 1) * gw + i0) * 16 + o], pal[((j0 + 1) * gw + i0 + 1) * 16 + o], fx);
        return mix(a, b, fy);
      };
      const alpha = overTexture ? lerp(15) : 1;
      if (alpha < 0.01) continue;
      for (let c = 0; c < 3; c++) {
        const at = (k: number) => lerp(k * 3 + c);
        let v = at(0);
        v = mix(v, at(1), damp);
        v = mix(v, at(2), dry);
        v = mix(v, at(4), accent);
        v = mix(v, at(3), worn);
        col[c] = Math.max(0, Math.min(255, v * grain));
      }
      const i = (y * cw + x) * 4;
      img.data[i] = col[0];
      img.data[i + 1] = col[1];
      img.data[i + 2] = col[2];
      img.data[i + 3] = Math.round(alpha * 255);
    }
  ctx.putImageData(img, 0, 0);
  return { href: canvas.toDataURL(), x: bx0, y: by0, w: cw * res, h: ch * res };
}

// ---------------------------------------------------------------------------
// Where things already are (small plants keep off them)
// ---------------------------------------------------------------------------

/** A coarse grid of the map: 1 where something is built or there's water (no plants there). */
const busyCache = new WeakMap<Place, ReturnType<typeof makeBusy>>();
function busyGrid(place: Place) {
  let b = busyCache.get(place);
  if (!b) busyCache.set(place, (b = makeBusy(place)));
  return b;
}

function makeBusy(place: Place) {
  const { w, h } = place.size;
  const W = Math.ceil(w);
  const H = Math.ceil(h);
  const grid = new Uint8Array(W * H);
  const markPoly = (poly: Point[], pad = 0) => {
    const xs = poly.map((p) => p.x);
    const ys = poly.map((p) => p.y);
    for (let y = Math.max(0, Math.floor(Math.min(...ys) - pad)); y <= Math.min(H - 1, Math.max(...ys) + pad); y++)
      for (let x = Math.max(0, Math.floor(Math.min(...xs) - pad)); x <= Math.min(W - 1, Math.max(...xs) + pad); x++)
        if (pointInPoly({ x: x + 0.5, y: y + 0.5 }, poly)) grid[y * W + x] = 1;
  };
  const markLine = (pts: Point[], r: number) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      for (let t = 0; t <= L; t += 0.5) {
        const cx = a.x + ((b.x - a.x) * t) / (L || 1);
        const cy = a.y + ((b.y - a.y) * t) / (L || 1);
        for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(H - 1, cy + r); y++)
          for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(W - 1, cx + r); x++) if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r) grid[y * W + x] = 1;
      }
    }
  };
  for (const f of place.features) {
    if (f.t === 'road') markLine(f.pts, f.w / 2 + 0.4);
    else if (f.t === 'water') markLine(f.pts, f.w / 2 + 0.6);
    else if (f.t === 'building' || f.t === 'field' || f.t === 'square' || f.t === 'rock') markPoly(f.poly);
    else if (f.t === 'patch' && f.kind !== 'moss' && f.kind !== 'glow' && f.kind !== 'snow' && f.kind !== 'ash' && f.kind !== 'sand' && f.kind !== 'dirt' && f.kind !== 'marsh' && f.kind !== 'thicket') markPoly(f.poly);
    else if (f.t === 'furniture' || f.t === 'well' || f.t === 'stall') {
      const r = 'w' in f ? Math.max(f.w, f.h) / 2 + 0.3 : 1;
      markLine([{ x: f.x, y: f.y }, { x: f.x, y: f.y }], r);
    }
  }
  return { W, H, busy: (x: number, y: number) => x < 0 || y < 0 || x >= W || y >= H || grid[Math.floor(y) * W + Math.floor(x)] === 1 };
}

/** The parts of a map that are land: all of it, or the chunks of open land made so far. */
function areasOf(place: Place) {
  if (!place.land) return [{ x: 0, y: 0, w: place.size.w, h: place.size.h }];
  return place.land.chunks.map((k) => {
    const [cx, cy] = k.split(',').map(Number);
    return { x: cx * CHUNK, y: cy * CHUNK, w: CHUNK, h: CHUNK };
  });
}

// ---------------------------------------------------------------------------
// Patches
// ---------------------------------------------------------------------------

type Patch = Extract<Feature, { t: 'patch' }>;

/** Layers for the ground's patches, bottom to top (drawn over the grass, under roads and rivers). */
export function patchLayers(place: Place): Layer[] {
  const patches = place.features.filter((f): f is Patch => f.t === 'patch');
  if (!patches.length) return [];
  const rng = makeRng(place.seed ^ 0x7a7c);
  const by = (k: PatchKind) => patches.filter((p) => p.kind === k);
  const blobs = (list: Patch[], k = 1, dx = 0, dy = 0) => list.map((p) => smoothBlob(k === 1 && !dx && !dy ? p.poly : scaled(p.poly, k, dx, dy))).join('');
  const out: Layer[] = [];
  const push = (d: string, className: string, width?: number) => d && out.push({ d, className, ...(width ? { width } : {}) });

  // Soft ground: moss, worn dirt, ash, snow, sand, a glow (soft edges: a wide faint rim).
  for (const k of ['sand', 'dirt', 'moss', 'ash', 'snow', 'glow'] as const) {
    const d = blobs(by(k));
    push(d, `b-soft b-${k}-rim`, 1.6);
    push(d, `b-soft b-${k}`);
  }
  // The sea: foam at the shore, deep water, waves.
  const sea = by('sea');
  if (sea.length) {
    const d = sea.map((p) => polyD(p.poly)).join('');
    push(d, 'b-sea-foam', 1.4);
    push(d, 'b-sea');
    push(by('deep').map((p) => polyD(p.poly)).join(''), 'b-sea-deep');
    let waves = '';
    for (const p of sea) {
      const xs = p.poly.map((q) => q.x);
      const ys = p.poly.map((q) => q.y);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const n = Math.min(80, Math.round(((x1 - x0) * (y1 - y0)) / 30));
      for (let i = 0; i < n; i++) {
        const c = { x: x0 + rng() * (x1 - x0), y: y0 + rng() * (y1 - y0) };
        if (!pointInPoly(c, p.poly)) continue;
        const L = 0.8 + rng() * 1.2;
        waves += `M${n2(c.x - L)},${n2(c.y)}q${n2(L / 2)},${n2(-0.35)} ${n2(L)},0q${n2(L / 2)},0.35 ${n2(L)},0`;
      }
    }
    push(waves, 'b-waves');
  }
  // Marsh: murky ground with dark pools.
  const marsh = by('marsh');
  if (marsh.length) {
    push(blobs(marsh), 'b-marsh-rim', 0.9);
    push(blobs(marsh), 'b-marsh');
    let pools = '';
    for (const p of marsh) for (let i = 0; i < 3; i++) if (rng() < 0.8) pools += smoothBlob(scaled(p.poly, 0.25 + rng() * 0.2, (rng() - 0.5) * 3, (rng() - 0.5) * 3));
    push(pools, 'b-marsh-pool');
  }
  // Mud.
  const mud = by('mud');
  push(blobs(mud), 'b-mud-rim', 0.5);
  push(blobs(mud), 'b-mud');
  push(blobs(mud, 0.45, -0.3, -0.3), 'b-mud-wet');
  // Thickets: dark undergrowth (its bushes and brambles are drawn with the small plants).
  push(blobs(by('thicket')), 'b-thicket-rim', 0.8);
  push(blobs(by('thicket')), 'b-thicket');
  // Scree: pale gravel, stones drawn by the small things below.
  push(blobs(by('scree')), 'b-scree-rim', 1);
  push(blobs(by('scree')), 'b-scree');
  // Dunes: a shaded side, the lit crest, ripples.
  const dunes = by('dune');
  if (dunes.length) {
    push(blobs(dunes, 1, 0.5, 0.6), 'b-dune-shade');
    push(blobs(dunes), 'b-dune');
    push(blobs(dunes, 0.7, -0.5, -0.6), 'b-dune-light');
    let ripples = '';
    for (const p of dunes) {
      const c = centroid(p.poly);
      const r = Math.max(...p.poly.map((q) => Math.hypot(q.x - c.x, q.y - c.y)));
      const inner = scaled(p.poly, 0.9);
      // Ripples run along the dune (its longest way across).
      const far = p.poly.reduce((best, q) => (Math.hypot(q.x - c.x, q.y - c.y) > Math.hypot(best.x - c.x, best.y - c.y) ? q : best), p.poly[0]);
      const ang = Math.atan2(far.y - c.y, far.x - c.x);
      const u = { x: Math.cos(ang), y: Math.sin(ang) };
      for (let k = -r; k < r; k += 0.8) {
        let seg: Point[] = [];
        for (let t = -r; t <= r; t += 0.4) {
          const off = k + Math.sin(t * 0.9 + k) * 0.25;
          const q = { x: c.x + u.x * t - u.y * off, y: c.y + u.y * t + u.x * off };
          if (pointInPoly(q, inner)) seg.push(q);
          else if (seg.length) {
            if (seg.length > 1) ripples += polyD(seg, false);
            seg = [];
          }
        }
        if (seg.length > 1) ripples += polyD(seg, false);
      }
    }
    push(ripples, 'b-ripples');
  }
  // Ponds (and pools at sites): a muddy bank, water, light on it.
  const water = by('water');
  push(blobs(water), 'b-pond-bank', 1);
  push(blobs(water), 'b-pond');
  push(blobs(water, 0.55, -0.35, -0.45), 'b-pond-light');
  // Ice: pale, with cracks.
  const ice = by('ice');
  if (ice.length) {
    push(blobs(ice), 'b-ice-rim', 0.7);
    push(blobs(ice), 'b-ice');
    push(blobs(ice, 0.6, -0.4, -0.4), 'b-ice-light');
    let cracks = '';
    for (const p of ice) {
      const c = centroid(p.poly);
      for (let i = 0; i < 4; i++) {
        const a = rng() * Math.PI * 2;
        const L = 1 + rng() * 2.5;
        const m = { x: c.x + Math.cos(a) * L * 0.5 + (rng() - 0.5), y: c.y + Math.sin(a) * L * 0.5 + (rng() - 0.5) };
        cracks += polyD([c, m, { x: c.x + Math.cos(a + 0.3) * L, y: c.y + Math.sin(a + 0.3) * L }], false);
      }
    }
    push(cracks, 'b-ice-cracks');
  }
  // Snowdrifts: a blue shadow down and right, white on top.
  const drift = by('drift');
  push(blobs(drift, 1, 0.45, 0.55), 'b-drift-shade');
  push(blobs(drift), 'b-drift');
  // Lava: black crust, red-hot, a yellow heart, dark cracks.
  const lava = by('lava');
  if (lava.length) {
    push(blobs(lava), 'b-lava-crust', 1.1);
    push(blobs(lava), 'b-lava');
    push(blobs(lava, 0.55), 'b-lava-heart');
    let cracks = '';
    for (const p of lava) {
      const c = centroid(p.poly);
      for (let i = 0; i < 3; i++) {
        const a = rng() * Math.PI * 2;
        const L = 0.6 + rng() * 1.2;
        cracks += polyD([{ x: c.x + Math.cos(a) * 0.2, y: c.y + Math.sin(a) * 0.2 }, { x: c.x + Math.cos(a + 0.4) * L, y: c.y + Math.sin(a + 0.4) * L }, { x: c.x + Math.cos(a) * L * 1.6, y: c.y + Math.sin(a) * L * 1.6 }], false);
      }
    }
    push(cracks, 'b-lava-cracks');
  }
  // Sinkholes: a rim, darkness, cracks running out from the edge.
  const pits = by('pit');
  if (pits.length) {
    let cracks = '';
    for (const p of pits) {
      const c = centroid(p.poly);
      for (const q of p.poly) {
        if (rng() < 0.4) continue;
        const v = { x: q.x - c.x, y: q.y - c.y };
        const L = Math.hypot(v.x, v.y) || 1;
        const out1 = { x: q.x + (v.x / L) * (0.5 + rng()), y: q.y + (v.y / L) * (0.5 + rng()) };
        cracks += polyD([q, { x: out1.x + (rng() - 0.5) * 0.5, y: out1.y + (rng() - 0.5) * 0.5 }, { x: out1.x + (v.x / L) * (0.4 + rng() * 0.8), y: out1.y + (v.y / L) * (0.4 + rng() * 0.8) }], false);
      }
    }
    push(cracks, 'b-pit-cracks');
    push(blobs(pits), 'b-pit-rim', 0.5);
    push(blobs(pits), 'b-pit');
    push(blobs(pits, 0.6, 0.15, 0.2), 'b-pit-deep');
  }
  return out;
}

// ---------------------------------------------------------------------------
// Ridges and cliffs
// ---------------------------------------------------------------------------

/** Ridges and cliffs: a rock face on the low side (the right going along), the edge in ink. */
export function cliffLayers(place: Place): Layer[] {
  const cliffs = place.features.filter((f): f is Extract<Feature, { t: 'cliff' }> => f.t === 'cliff');
  if (!cliffs.length) return [];
  const rng = makeRng(place.seed ^ 0xc1ff);
  let faceLow = '';
  let faceHigh = '';
  let shadow = '';
  let edge = '';
  let lit = '';
  let marks = '';
  for (const c of cliffs) {
    const pts = c.pts;
    if (pts.length < 2) continue;
    const wide = c.high ? 1.6 : 1.1;
    const right = pts.map((p, i) => {
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(pts.length - 1, i + 1)];
      const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      return { x: -(b.y - a.y) / L, y: (b.x - a.x) / L };
    });
    // (right of the way along, on a screen with y down: the low side)
    const low = pts.map((p, i) => ({ x: p.x - right[i].x * wide * (0.6 + rng() * 0.5), y: p.y - right[i].y * wide * (0.6 + rng() * 0.5) }));
    const face = polyD([...pts, ...low.reverse()]);
    if (c.high) faceHigh += face;
    else faceLow += face;
    const far = pts.map((p, i) => ({ x: p.x - right[i].x * wide * 2.2, y: p.y - right[i].y * wide * 2.2 }));
    shadow += polyD([...pts, ...far.reverse()]);
    edge += polyD(pts, false);
    lit += polyD(pts.map((p, i) => ({ x: p.x + right[i].x * 0.18, y: p.y + right[i].y * 0.18 })), false);
    // Cracks down the face.
    for (let i = 0; i < pts.length - 1; i++)
      for (let k = 0; k < 2; k++) {
        const t = rng();
        const p = { x: pts[i].x + (pts[i + 1].x - pts[i].x) * t, y: pts[i].y + (pts[i + 1].y - pts[i].y) * t };
        const L = wide * (0.4 + rng() * 0.6);
        marks += lineD(p, { x: p.x - right[i].x * L + (rng() - 0.5) * 0.3, y: p.y - right[i].y * L + (rng() - 0.5) * 0.3 });
      }
  }
  return [
    { d: shadow, className: 'b-cliff-shadow' },
    { d: faceLow, className: 'b-ridge-face' },
    { d: faceHigh, className: 'b-cliff-face' },
    { d: marks, className: 'b-cliff-marks' },
    { d: lit, className: 'b-cliff-lit' },
    { d: edge, className: 'b-cliff-edge' },
  ].filter((l) => l.d);
}

// ---------------------------------------------------------------------------
// Trees
// ---------------------------------------------------------------------------

type Tree = Extract<Feature, { t: 'tree' }>;

/** Tree kinds that grow into a canopy in woods (gaps between them filled with more crowns). */
const CANOPY = new Set<TreeKind>(['leafy', 'birch', 'pine', 'snowy', 'jungle', 'fey', 'willow']);

/** Pictures for each kind of tree (the art packs), best first. */
export const TREE_ART: Record<TreeKind, string[]> = {
  leafy: ['tree'],
  birch: ['tree-birch', 'tree'],
  pine: ['tree-pine', 'tree'],
  snowy: ['tree-snowy', 'tree-pine', 'tree'],
  dead: ['tree-dead', 'stump'],
  charred: ['tree-charred', 'tree-dead', 'stump'],
  palm: ['tree-palm', 'tree'],
  willow: ['tree-willow', 'tree'],
  jungle: ['tree-jungle', 'tree'],
  mushroom: ['mushroom-giant'],
  fey: ['tree-fey', 'tree'],
  cactus: [],
  crystal: [],
};

/**
 * Trees of every kind, with their shadows. Woods get more crowns in the gaps between their trees
 * (drawing only), so they read as one dense canopy with a ragged edge.
 */
export function treeLayers(place: Place, shadowOff: Point): { layers: Layer[]; spots: Spot[]; shadows: string } {
  const trees = place.features.filter((f): f is Tree => f.t === 'tree');
  const rng = makeRng(place.seed ^ 0x2f6b);
  const spots: Spot[] = [];
  // Neighbours, to find the woods (and fill their gaps).
  const cell = 7;
  const grid = new Map<string, Tree[]>();
  for (const t of trees) {
    const k = `${Math.floor(t.x / cell)},${Math.floor(t.y / cell)}`;
    const l = grid.get(k);
    if (l) l.push(t);
    else grid.set(k, [t]);
  }
  const near = (x: number, y: number, r: number) => {
    const out: Tree[] = [];
    for (let j = Math.floor((y - r) / cell); j <= Math.floor((y + r) / cell); j++)
      for (let i = Math.floor((x - r) / cell); i <= Math.floor((x + r) / cell); i++) for (const t of grid.get(`${i},${j}`) ?? []) if (Math.hypot(t.x - x, t.y - y) < r) out.push(t);
    return out;
  };
  const busy = trees.length > 30 ? busyGrid(place) : null;
  type Crown = { x: number; y: number; r: number; kind: TreeKind; filler?: boolean };
  const crowns: Crown[] = trees.map((t) => ({ x: t.x, y: t.y, r: t.r, kind: t.kind ?? 'leafy' }));
  for (const t of trees) {
    const kind = t.kind ?? 'leafy';
    if (!CANOPY.has(kind) || t.bid) continue;
    const r = rngFor(place.seed, t.x, t.y);
    const others = near(t.x, t.y, t.r * 3.2).filter((o) => o !== t && CANOPY.has(o.kind ?? 'leafy'));
    for (const o of others) {
      // Only once per pair, between the two.
      if (o.x < t.x || (o.x === t.x && o.y < t.y)) continue;
      const d = Math.hypot(o.x - t.x, o.y - t.y);
      if (d < (t.r + o.r) * 0.75) continue;
      const k = 0.35 + r() * 0.3;
      const p = { x: t.x + (o.x - t.x) * k + (r() - 0.5) * 1.2, y: t.y + (o.y - t.y) * k + (r() - 0.5) * 1.2 };
      if (busy?.busy(p.x, p.y)) continue;
      crowns.push({ ...p, r: Math.min(t.r, o.r) * (0.75 + r() * 0.25), kind: r() < 0.5 ? kind : (o.kind ?? 'leafy'), filler: true });
    }
  }
  const layers: Layer[] = [];
  let shadows = '';
  const groups = new Map<TreeKind, Crown[]>();
  for (const c of crowns) {
    const l = groups.get(c.kind);
    if (l) l.push(c);
    else groups.set(c.kind, [c]);
    if (c.kind !== 'dead' && c.kind !== 'charred') shadows += circleD(c.x + shadowOff.x * 1.2, c.y + shadowOff.y * 1.2, c.r * (c.kind === 'cactus' ? 0.8 : 0.95));
  }
  for (const t of trees) {
    const kind = t.kind ?? 'leafy';
    const side = t.r * 2.2;
    // (The packs have no cactus or crystal pictures: those stay painted.)
    if (kind === 'cactus' || kind === 'crystal') continue;
    spots.push({ group: 'tree', keys: kind === 'leafy' ? (t.r < 1.1 ? ['tree-small', 'tree'] : ['tree']) : TREE_ART[kind], x: t.x, y: t.y, w: side, h: side, a: 0 });
  }
  // Leafy kinds: one outline under all crowns (woods merge into one mass), crowns, light.
  const leafy = (list: Crown[], cls: string, two = true) => {
    let outline = '';
    const fill = ['', ''];
    let light = '';
    for (const t of list) {
      const bumps = Math.max(6, Math.round(5 + t.r * 3));
      const rot = rng() * Math.PI;
      const d = crown(t.x, t.y, t.r, bumps, rot);
      outline += d;
      fill[two && rng() < 0.35 ? 1 : 0] += d;
      light += crown(t.x + LIGHT.x * t.r * 0.25, t.y + LIGHT.y * t.r * 0.25, t.r * 0.55, Math.max(5, bumps - 2), rot + 0.4);
    }
    layers.push(
      { d: outline, className: `v-tree-outline ${cls}-outline`, art: 'tree' },
      { d: fill[0], className: `v-tree ${cls}`, art: 'tree' },
      { d: fill[1], className: `v-tree v-tree-2 ${cls}-2`, art: 'tree' },
      { d: light, className: `v-tree-light ${cls}-light`, art: 'tree' },
    );
  };
  for (const [kind, list] of groups) {
    const cls = `b-tree-${kind}`;
    if (kind === 'leafy' || kind === 'birch' || kind === 'jungle' || kind === 'fey') leafy(list, cls);
    else if (kind === 'willow') {
      leafy(list, cls, false);
      let strands = '';
      for (const t of list)
        for (let i = 0; i < 14; i++) {
          const a = (i / 14) * Math.PI * 2 + rng() * 0.2;
          strands += lineD({ x: t.x + Math.cos(a) * t.r * 0.35, y: t.y + Math.sin(a) * t.r * 0.35 }, { x: t.x + Math.cos(a) * t.r * 0.95, y: t.y + Math.sin(a) * t.r * 0.95 });
        }
      layers.push({ d: strands, className: 'b-willow-strands', art: 'tree' });
    } else if (kind === 'pine' || kind === 'snowy') {
      // Conifers: spiky stars in tiers, darker, light on the top left (snow on the snowy ones).
      let outline = '';
      let fill = '';
      let upper = '';
      let top = '';
      for (const t of list) {
        const rot = rng() * Math.PI;
        const spikes = Math.max(9, Math.round(8 + t.r * 3));
        outline += star(t.x, t.y, t.r, spikes, 0.76, rot);
        fill += star(t.x, t.y, t.r, spikes, 0.76, rot);
        upper += star(t.x + LIGHT.x * t.r * 0.12, t.y + LIGHT.y * t.r * 0.12, t.r * 0.68, spikes - 2, 0.72, rot + 0.3);
        top += star(t.x + LIGHT.x * t.r * 0.2, t.y + LIGHT.y * t.r * 0.2, t.r * 0.34, 6, 0.65, rot + 0.6);
      }
      layers.push(
        { d: outline, className: `v-tree-outline ${cls}-outline`, art: 'tree' },
        { d: fill, className: cls, art: 'tree' },
        { d: upper, className: `${cls}-upper`, art: 'tree' },
        { d: top, className: `${cls}-top`, art: 'tree' },
      );
    } else if (kind === 'dead' || kind === 'charred') {
      // Bare branches from the trunk.
      let branches = '';
      let trunks = '';
      for (const t of list) {
        trunks += circleD(t.x, t.y, Math.max(0.2, t.r * 0.16));
        const n = 5 + Math.floor(rng() * 3);
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + rng() * 0.6;
          const L = t.r * (0.7 + rng() * 0.35);
          const m = { x: t.x + Math.cos(a) * L * 0.55, y: t.y + Math.sin(a) * L * 0.55 };
          branches += polyD([{ x: t.x, y: t.y }, m, { x: t.x + Math.cos(a + 0.25) * L, y: t.y + Math.sin(a + 0.25) * L }], false);
          branches += lineD(m, { x: m.x + Math.cos(a - 0.7) * L * 0.4, y: m.y + Math.sin(a - 0.7) * L * 0.4 });
        }
      }
      layers.push({ d: branches, className: `${cls}-branches`, art: 'tree' }, { d: trunks, className: `${cls}-trunk`, art: 'tree' });
    } else if (kind === 'palm') {
      // Fronds radiating from the top.
      let fronds = '';
      let ribs = '';
      let heart = '';
      for (const t of list) {
        const n = 7 + Math.floor(rng() * 3);
        const rot = rng() * Math.PI;
        for (let i = 0; i < n; i++) {
          const a = rot + (i / n) * Math.PI * 2;
          const tip = { x: t.x + Math.cos(a) * t.r, y: t.y + Math.sin(a) * t.r };
          const side = { x: -Math.sin(a) * t.r * 0.2, y: Math.cos(a) * t.r * 0.2 };
          const mid = { x: t.x + Math.cos(a) * t.r * 0.5, y: t.y + Math.sin(a) * t.r * 0.5 };
          fronds += polyD([{ x: t.x, y: t.y }, { x: mid.x + side.x, y: mid.y + side.y }, tip, { x: mid.x - side.x, y: mid.y - side.y }]);
          ribs += lineD({ x: t.x, y: t.y }, tip);
        }
        heart += circleD(t.x, t.y, t.r * 0.14);
      }
      layers.push({ d: fronds, className: 'b-palm', art: 'tree' }, { d: ribs, className: 'b-palm-ribs', art: 'tree' }, { d: heart, className: 'b-palm-heart', art: 'tree' });
    } else if (kind === 'mushroom') {
      // Giant mushrooms: a cap with spots, the gills' shadow under its rim.
      let caps = '';
      let rims = '';
      let spotsD = '';
      for (const t of list) {
        rims += circleD(t.x + 0.12, t.y + 0.15, t.r);
        caps += circleD(t.x, t.y, t.r * 0.92);
        for (let i = 0; i < 4 + Math.floor(t.r * 2); i++) {
          const a = rng() * Math.PI * 2;
          const d = rng() * t.r * 0.7;
          spotsD += circleD(t.x + Math.cos(a) * d, t.y + Math.sin(a) * d, t.r * (0.06 + rng() * 0.07));
        }
      }
      const tint = place.context.biome === 'underdark' ? 'deep' : place.context.biome === 'feywild' ? 'fey' : 'wild';
      layers.push({ d: rims, className: `b-mush-rim b-mush-${tint}-rim`, art: 'tree' }, { d: caps, className: `b-mush b-mush-${tint}`, art: 'tree' }, { d: spotsD, className: 'b-mush-spots', art: 'tree' });
    } else if (kind === 'cactus') {
      // From above: a ribbed round top, arms, spines.
      let body = '';
      let ribs = '';
      for (const t of list) {
        body += circleD(t.x, t.y, t.r * 0.55);
        const arms = rng() < 0.6 ? 2 : 1;
        for (let i = 0; i < arms; i++) {
          const a = rng() * Math.PI * 2;
          body += circleD(t.x + Math.cos(a) * t.r * 0.75, t.y + Math.sin(a) * t.r * 0.75, t.r * 0.3);
        }
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          ribs += lineD({ x: t.x, y: t.y }, { x: t.x + Math.cos(a) * t.r * 0.5, y: t.y + Math.sin(a) * t.r * 0.5 });
        }
      }
      layers.push({ d: body, className: 'b-cactus' }, { d: ribs, className: 'b-cactus-ribs' });
    } else if (kind === 'crystal') {
      // Clusters of shards, lit on one face.
      let shards = '';
      let lit = '';
      for (const t of list) {
        for (let i = 0; i < 3; i++) {
          const a = rng() * Math.PI * 2;
          const c = { x: t.x + Math.cos(a) * t.r * 0.35, y: t.y + Math.sin(a) * t.r * 0.35 };
          const s = t.r * (0.45 + rng() * 0.35);
          const tipA = rng() * Math.PI * 2;
          const pts = [0, 1, 2, 3, 4, 5].map((k) => ({ x: c.x + Math.cos(tipA + (k * Math.PI) / 3) * s * (k % 3 === 0 ? 1 : 0.45), y: c.y + Math.sin(tipA + (k * Math.PI) / 3) * s * (k % 3 === 0 ? 1 : 0.45) }));
          shards += polyD(pts);
          lit += polyD([c, pts[0], pts[1], pts[2]]);
        }
      }
      layers.push({ d: shards, className: 'b-crystal' }, { d: lit, className: 'b-crystal-lit' });
    }
  }
  return { layers, spots, shadows };
}

/** A seeded random for a point. */
const rngFor = (seed: number, x: number, y: number) => makeRng(Math.floor(hashOf(seed, Math.round(x * 10), Math.round(y * 10), 7) * 2 ** 31));

// ---------------------------------------------------------------------------
// Small plants and stones
// ---------------------------------------------------------------------------

type Decor = 'tuft' | 'fern' | 'bush' | 'flowers' | 'reeds' | 'pebbles' | 'shrooms' | 'scrub' | 'cactus' | 'shards' | 'twigs' | 'glowflowers' | 'leaves' | 'crack' | 'lily' | 'stones';

/** What's scattered over each biome's ground, with weights. */
const DECOR: Record<Biome, [Decor, number][]> = {
  woodland: [['tuft', 4], ['fern', 3], ['bush', 2], ['flowers', 1], ['shrooms', 0.5], ['twigs', 0.6], ['pebbles', 0.4]],
  grassland: [['tuft', 6], ['flowers', 2.5], ['bush', 1], ['pebbles', 1]],
  coast: [['tuft', 5], ['pebbles', 2], ['bush', 0.6], ['twigs', 0.6], ['flowers', 0.5]],
  swamp: [['reeds', 5], ['tuft', 2], ['shrooms', 1], ['twigs', 1], ['fern', 1]],
  mountain: [['pebbles', 4], ['tuft', 3], ['stones', 2], ['flowers', 0.8], ['bush', 0.6]],
  snow: [['pebbles', 2], ['twigs', 2], ['tuft', 1.5], ['stones', 1]],
  desert: [['scrub', 3], ['pebbles', 3], ['stones', 1.5], ['cactus', 1], ['twigs', 0.6]],
  jungle: [['leaves', 5], ['fern', 4], ['flowers', 1.2], ['bush', 2], ['shrooms', 0.5]],
  volcanic: [['crack', 3], ['pebbles', 3], ['stones', 2], ['twigs', 1]],
  feywild: [['glowflowers', 4], ['flowers', 2], ['shrooms', 2], ['fern', 2], ['tuft', 2]],
  underdark: [['shrooms', 4], ['pebbles', 3], ['shards', 2], ['stones', 1.5]],
};

/** How thickly small things grow (0–1 per spot). */
const DENSITY: Record<Biome, number> = { woodland: 0.5, grassland: 0.45, coast: 0.35, swamp: 0.55, mountain: 0.4, snow: 0.25, desert: 0.3, jungle: 0.7, volcanic: 0.35, feywild: 0.6, underdark: 0.4 };

function pickDecor(r: () => number, b: Biome): Decor {
  const list = DECOR[b];
  let roll = r() * list.reduce((s, [, w]) => s + w, 0);
  for (const [k, w] of list) if ((roll -= w) < 0) return k;
  return list[0][0];
}

/**
 * Small plants and stones over the ground (drawing only: they never block anything): 'ground' for
 * the open ground (painted maps; the pack's pictures do that otherwise), 'patches' for reeds,
 * lilies, scree stones and thicket bushes in their patches (always).
 */
export function decorLayers(place: Place, part: 'ground' | 'patches'): Layer[] {
  const noise = makeNoise(place.seed + 41);
  const { busy } = busyGrid(place);
  const d: Record<string, string> = {};
  const add = (k: string, s: string) => (d[k] = (d[k] ?? '') + s);
  const hard = place.features.filter((f): f is Patch => f.t === 'patch' && (f.kind === 'marsh' || f.kind === 'thicket' || f.kind === 'scree' || f.kind === 'water'));
  const inPatch = (p: Point, k: PatchKind) => hard.some((f) => f.kind === k && pointInPoly(p, f.poly));
  const S = 2;
  for (const area of part === 'ground' ? areasOf(place) : []) {
    const r = makeRng(Math.floor(hashOf(place.seed, area.x, area.y, 91) * 2 ** 31));
    const b0 = biomeAt(place.seed, place.context, area.x + area.w / 2, area.y + area.h / 2);
    for (let y = area.y + S / 2; y < area.y + area.h; y += S)
      for (let x = area.x + S / 2; x < area.x + area.w; x += S) {
        const p = { x: x + (r() - 0.5) * S, y: y + (r() - 0.5) * S };
        const roll = r();
        // Thicker in patches (glades, verges), thinner elsewhere.
        const n = noise(p.x, p.y, 14);
        const dens = DENSITY[b0] * (0.35 + n * 1.1);
        if (roll > dens * 0.32) continue;
        if (busy(p.x, p.y)) continue;
        const b = place.land ? biomeAt(place.seed, place.context, p.x + (r() - 0.5) * 20, p.y + (r() - 0.5) * 20) : b0;
        let kind = pickDecor(r, b);
        // In marsh: reeds; in thickets: more bushes; on scree: stones.
        if (hard.length) {
          if (inPatch(p, 'marsh')) kind = r() < 0.7 ? 'reeds' : 'tuft';
          else if (inPatch(p, 'thicket')) kind = 'bush';
          else if (inPatch(p, 'scree')) kind = 'stones';
        }
        drawDecor(kind, p, r, add, b);
      }
  }
  // Lily pads on ponds and marsh pools; stones on scree.
  const r = makeRng(place.seed ^ 0x11e5);
  for (const f of part === 'patches' ? place.features : []) {
    if (f.t !== 'patch') continue;
    if (f.kind === 'water' || f.kind === 'marsh') {
      const c = centroid(f.poly);
      const n = f.kind === 'water' ? 3 : 2;
      for (let i = 0; i < n; i++) {
        const p = { x: c.x + (r() - 0.5) * 3, y: c.y + (r() - 0.5) * 3 };
        if (pointInPoly(p, f.poly) && (place.context.biome === 'swamp' || place.context.biome === 'jungle' || place.context.biome === 'feywild' || r() < 0.3)) drawDecor('lily', p, r, add, 'swamp');
      }
      // Reeds along the edge (thick in wet country).
      const wetland = biomeAt(place.seed, place.context, c.x, c.y);
      const thick = wetland === 'swamp' || wetland === 'jungle' ? 0.75 : wetland === 'snow' || wetland === 'desert' || wetland === 'volcanic' ? 0 : 0.3;
      for (let i = 0; i < f.poly.length; i++) {
        const a = f.poly[i];
        const b = f.poly[(i + 1) % f.poly.length];
        for (let t = 0; t < 1; t += 0.5) if (r() < thick) drawDecor('reeds', { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, r, add, wetland);
      }
    } else if (f.kind === 'scree') {
      const xs = f.poly.map((q) => q.x);
      const ys = f.poly.map((q) => q.y);
      for (let y = Math.min(...ys); y < Math.max(...ys); y += 0.8)
        for (let x = Math.min(...xs); x < Math.max(...xs); x += 0.8) {
          const p = { x: x + r() * 0.7, y: y + r() * 0.7 };
          if (r() < 0.55 && pointInPoly(p, f.poly)) drawDecor('stones', p, r, add, 'mountain');
        }
    } else if (f.kind === 'thicket') {
      const xs = f.poly.map((q) => q.x);
      const ys = f.poly.map((q) => q.y);
      for (let y = Math.min(...ys); y < Math.max(...ys); y += 0.9)
        for (let x = Math.min(...xs); x < Math.max(...xs); x += 0.9) {
          const p = { x: x + r() * 0.6, y: y + r() * 0.6 };
          if (pointInPoly(p, f.poly)) drawDecor('bush', p, r, add, place.context.biome ?? 'woodland');
        }
    }
  }
  const order = ['crack', 'pebbles', 'stones', 'tuft', 'scrub', 'twigs', 'leaves', 'fern', 'reeds', 'lily', 'bush-outline', 'bush', 'bush-light', 'flowers', 'glowflowers', 'shrooms', 'cactus', 'shards'];
  return order.filter((k) => d[k]).map((k) => ({ d: d[k], className: `b-d-${k}` }));
}

function drawDecor(kind: Decor, p: Point, r: () => number, add: (k: string, s: string) => void, b: Biome) {
  const a = r() * Math.PI * 2;
  switch (kind) {
    case 'tuft': {
      // A few blades of grass.
      let s = '';
      for (let i = 0; i < 4; i++) {
        // (a fan of blades leaning up, as grass is seen on painted maps)
        const t = -Math.PI / 2 + (a - Math.PI) * 0.08 + (i - 1.5) * 0.42;
        const L = 0.22 + r() * 0.16;
        s += `M${n2(p.x + (i - 1.5) * 0.05)},${n2(p.y)}l${n2(Math.cos(t) * L)},${n2(Math.sin(t) * L)}`;
      }
      add('tuft', s);
      break;
    }
    case 'reeds': {
      let s = '';
      for (let i = 0; i < 6; i++) {
        const q = { x: p.x + (r() - 0.5) * 0.6, y: p.y + (r() - 0.5) * 0.6 };
        s += `M${n2(q.x)},${n2(q.y)}l${n2((r() - 0.5) * 0.25)},${n2(-0.45 - r() * 0.3)}`;
      }
      add('reeds', s);
      break;
    }
    case 'fern': {
      // Fronds from a middle.
      let s = '';
      const n = 5;
      for (let i = 0; i < n; i++) {
        const t = a + (i / n) * Math.PI * 2;
        const tip = { x: p.x + Math.cos(t) * 0.6, y: p.y + Math.sin(t) * 0.6 };
        const side = { x: -Math.sin(t) * 0.13, y: Math.cos(t) * 0.13 };
        s += polyD([p, { x: (p.x + tip.x) / 2 + side.x, y: (p.y + tip.y) / 2 + side.y }, tip, { x: (p.x + tip.x) / 2 - side.x, y: (p.y + tip.y) / 2 - side.y }]);
      }
      add('fern', s);
      break;
    }
    case 'leaves': {
      // Big jungle leaves.
      let s = '';
      for (let i = 0; i < 3; i++) {
        const t = a + i * 2.1;
        const tip = { x: p.x + Math.cos(t) * 0.8, y: p.y + Math.sin(t) * 0.8 };
        const side = { x: -Math.sin(t) * 0.28, y: Math.cos(t) * 0.28 };
        s += `M${P(p)}Q${P({ x: (p.x + tip.x) / 2 + side.x, y: (p.y + tip.y) / 2 + side.y })} ${P(tip)}Q${P({ x: (p.x + tip.x) / 2 - side.x, y: (p.y + tip.y) / 2 - side.y })} ${P(p)}Z`;
      }
      add('leaves', s);
      break;
    }
    case 'bush': {
      const rr = 0.45 + r() * 0.3;
      const c = crown(p.x, p.y, rr, 6, a);
      add('bush-outline', c);
      add('bush', c);
      add('bush-light', circleD(p.x + LIGHT.x * rr * 0.3, p.y + LIGHT.y * rr * 0.3, rr * 0.4));
      break;
    }
    case 'flowers':
    case 'glowflowers': {
      let s = '';
      for (let i = 0; i < 4; i++) s += circleD(p.x + (r() - 0.5) * 0.7, p.y + (r() - 0.5) * 0.7, 0.07 + r() * 0.04);
      add(kind === 'glowflowers' || b === 'feywild' ? 'glowflowers' : 'flowers', s);
      add('tuft', `M${n2(p.x)},${n2(p.y)}l0.2,-0.25M${n2(p.x)},${n2(p.y)}l-0.2,-0.2`);
      break;
    }
    case 'pebbles': {
      let s = '';
      for (let i = 0; i < 3; i++) s += circleD(p.x + (r() - 0.5) * 0.6, p.y + (r() - 0.5) * 0.6, 0.05 + r() * 0.06);
      add('pebbles', s);
      break;
    }
    case 'stones': {
      const s = 0.12 + r() * 0.16;
      add('stones', polyD([0, 1, 2, 3, 4].map((k) => ({ x: p.x + Math.cos(a + k * 1.26) * s * (0.7 + r() * 0.5), y: p.y + Math.sin(a + k * 1.26) * s * (0.7 + r() * 0.5) }))));
      break;
    }
    case 'shrooms': {
      let s = '';
      for (let i = 0; i < 3; i++) s += circleD(p.x + (r() - 0.5) * 0.5, p.y + (r() - 0.5) * 0.5, 0.09 + r() * 0.07);
      add('shrooms', s);
      break;
    }
    case 'scrub': {
      let s = '';
      for (let i = 0; i < 7; i++) {
        const t = (i / 7) * Math.PI * 2 + a;
        s += `M${n2(p.x)},${n2(p.y)}l${n2(Math.cos(t) * 0.4)},${n2(Math.sin(t) * 0.4)}`;
      }
      add('scrub', s);
      break;
    }
    case 'twigs': {
      const L = 0.4 + r() * 0.5;
      add('twigs', `M${n2(p.x - Math.cos(a) * L)},${n2(p.y - Math.sin(a) * L)}L${n2(p.x + Math.cos(a) * L)},${n2(p.y + Math.sin(a) * L)}l${n2(Math.cos(a + 0.8) * 0.25)},${n2(Math.sin(a + 0.8) * 0.25)}`);
      break;
    }
    case 'cactus':
      add('cactus', circleD(p.x, p.y, 0.2) + circleD(p.x + 0.22, p.y - 0.1, 0.12));
      break;
    case 'shards': {
      let s = '';
      for (let i = 0; i < 3; i++) {
        const t = a + i * 2.1;
        s += polyD([p, { x: p.x + Math.cos(t - 0.2) * 0.2, y: p.y + Math.sin(t - 0.2) * 0.2 }, { x: p.x + Math.cos(t) * 0.5, y: p.y + Math.sin(t) * 0.5 }, { x: p.x + Math.cos(t + 0.2) * 0.2, y: p.y + Math.sin(t + 0.2) * 0.2 }]);
      }
      add('shards', s);
      break;
    }
    case 'crack': {
      // Glowing cracks in the ash.
      const pts: Point[] = [p];
      let t = a;
      for (let i = 0; i < 4; i++) {
        t += (r() - 0.5) * 1.2;
        const last = pts[pts.length - 1];
        pts.push({ x: last.x + Math.cos(t) * 0.5, y: last.y + Math.sin(t) * 0.5 });
      }
      add('crack', polyD(pts, false));
      break;
    }
    case 'lily': {
      const rr = 0.25 + r() * 0.15;
      add('lily', `M${n2(p.x)},${n2(p.y)}L${n2(p.x + Math.cos(a) * rr)},${n2(p.y + Math.sin(a) * rr)}A${n2(rr)},${n2(rr)} 0 1 1 ${n2(p.x + Math.cos(a + 0.6) * rr)},${n2(p.y + Math.sin(a + 0.6) * rr)}Z`);
      break;
    }
  }
}
