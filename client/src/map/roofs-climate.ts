// Roofs of other countries: the snow lying on a roof in the cold north (one small picture per
// building), and the flat, plastered roofs with a low parapet of a desert town.

import type { Point } from '../../../shared/geometry.ts';
import type { Feature } from '../../../shared/places.ts';
import { hashKey } from '../../../shared/art.ts';
import { makeRng } from '../../../shared/random.ts';
import { boxOf as boundsOf, pointInPoly, rect } from '../../../shared/shapes.ts';
import { clamp01, fieldNoise, onGrid, sstep, toImage } from './raster.ts';
import { add, circleD, len, norm, polyD, sub } from './svg.ts';
import { partShape, partsOf, type HouseLook, type Part } from './houses.ts';
import { roofGeometry } from './roofs.ts';
import type { Layer, Spot } from './art.ts';

type Building = Extract<Feature, { t: 'building' }>;

// ---------------------------------------------------------------------------
// Snow
// ---------------------------------------------------------------------------

/** Pixels a map unit of a roof's snow (it is soft: the browser stretches it). */
const RES = 9;

/**
 * The snow on a roof, as a see-through picture over the building: thick towards the eaves, blown
 * thin along the ridges and in patches, melted round a chimney that smokes, with a shaded edge
 * where it is broken so it stands up from the tiles.
 */
export function roofSnow(b: Building, seed: number, look: HouseLook): Layer | null {
  if (typeof document === 'undefined') return null;
  const key = `${seed} ${look.smoke} ${b.id} ${JSON.stringify(partsOf(b))}`;
  let made = snows.get(key);
  if (made === undefined) {
    if (snows.size > 400) snows.clear();
    snows.set(key, (made = makeSnow(b, seed, look)));
  }
  return made;
}

/** Kept by building: the place is drawn again whenever something in it changes. */
const snows = new Map<string, Layer | null>();

function makeSnow(b: Building, seed: number, look: HouseLook): Layer | null {
  const parts = [...partsOf(b)].reverse();
  const [bx0, by0, bx1, by1] = boundsOf(parts.flatMap((p) => (p.round ? rect(p.x, p.y, p.w, p.w, 0) : partShape(p))), 0.2);
  const w = bx1 - bx0;
  const h = by1 - by0;
  const cw = Math.ceil(w * RES);
  const ch = Math.ceil(h * RES);
  if (!(cw > 2 && ch > 2 && cw * ch < 2_000_000)) return null;
  const N = fieldNoise(seed ^ hashKey(b.id ?? `${Math.round(bx0)},${Math.round(by0)}`));
  const broad = onGrid((x, y) => N.fbm(x * 0.42, y * 0.42, 3), bx0, by0, w, h, 0.3);
  /** How deep the snow lies at each pixel (0: none, off the roof). */
  const deep = new Float32Array(cw * ch);
  for (const part of parts)
    for (const f of roofGeometry(part).facets) {
      const [x0, y0, x1, y1] = boundsOf(f.poly, 0);
      const slope = Math.max(0.1, ...f.poly.map((q) => -((q.x - f.eave[0].x) * f.dir.x + (q.y - f.eave[0].y) * f.dir.y)));
      // (the wind blows from the north-west: the far side keeps more)
      const lee = (f.dir.x * 0.6 + f.dir.y * 0.8) * 0.1;
      for (let j = Math.max(0, Math.floor((y0 - by0) * RES)); j < Math.min(ch, (y1 - by0) * RES); j++)
        for (let i = Math.max(0, Math.floor((x0 - bx0) * RES)); i < Math.min(cw, (x1 - bx0) * RES); i++) {
          const p = { x: bx0 + (i + 0.5) / RES, y: by0 + (j + 0.5) / RES };
          if (!pointInPoly(p, f.poly)) continue;
          // 0 at the eave, 1 at the ridge.
          const up = clamp01(-((p.x - f.eave[0].x) * f.dir.x + (p.y - f.eave[0].y) * f.dir.y) / slope);
          let d = 0.72 + lee + (broad(p.x, p.y) - 0.5) * 1.5 + (N.value(p.x * 3.4, p.y * 3.4) - 0.5) * 0.2 - 0.26 * sstep(0.78, 1, up) - 0.2 * (1 - sstep(0, 0.07, up));
          if (look.smoke) for (const c of look.chimneys) d -= 0.9 * (1 - sstep(0.55, 1.5, Math.hypot(p.x - c.x, p.y - c.y)));
          deep[j * cw + i] = Math.max(0.001, d);
        }
    }
  const at = (i: number, j: number) => (i < 0 || j < 0 || i >= cw || j >= ch ? 0 : Math.min(0.8, deep[j * cw + i]));
  const href = toImage(cw, ch, (k, px) => {
    const d = deep[k];
    const a = sstep(0.42, 0.56, d);
    if (a <= 0) return;
    const i = k % cw;
    const j = Math.floor(k / cw);
    // (lit from the top left: bright on that side of each drift, blue in the shade of the other)
    const slope = at(i + 1, j + 1) - at(i - 1, j - 1);
    const lit = clamp01(0.68 + slope * 2.4 + (d - 0.75) * 0.22);
    px[k * 4] = 110 + 84 * lit;
    px[k * 4 + 1] = 119 + 80 * lit;
    px[k * 4 + 2] = 134 + 71 * lit;
    px[k * 4 + 3] = Math.round(a * 226);
  });
  return { d: '', className: 'v-roof-snow', image: { href, x: bx0, y: by0, w: cw / RES, h: ch / RES } };
}

// ---------------------------------------------------------------------------
// Flat roofs
// ---------------------------------------------------------------------------

/** How thick a parapet is, seen from above. */
const PARAPET = 0.42;
/** Buildings with a dome over their middle. */
const DOMED = new Set(['temple', 'keep', 'hall']);

/** The outline of a part `by` in from its walls. */
function inset(p: Part, by: number): Point[] {
  if (p.round) return Array.from({ length: 24 }, (_, i) => ({ x: p.x + Math.cos((i / 24) * Math.PI * 2) * (p.w / 2 - by), y: p.y + Math.sin((i / 24) * Math.PI * 2) * (p.w / 2 - by) }));
  return partShape({ ...p, w: Math.max(0.1, p.w - by * 2), h: Math.max(0.1, p.h - by * 2) });
}

/** A dome over a building's middle: where, and how big. */
function domeOf(b: Building): { x: number; y: number; r: number } | null {
  const main = partsOf(b)[0];
  if (main.round) return { x: main.x, y: main.y, r: main.w * 0.36 };
  return DOMED.has(b.type) ? { x: main.x, y: main.y, r: Math.min(main.w, main.h) * 0.3 } : null;
}

/**
 * A desert roof: a floor of sunbaked plaster (paved on the finer houses) inside a low parapet,
 * the ends of the roof beams along the walls, and what people keep up there: a hatch, rugs out to
 * air, jars, an awning. Temples and halls carry a tiled dome.
 */
export function flatRoof(b: Building, seed: number, id: string): { layers: Layer[]; spots: Spot[] } {
  const rng = makeRng((seed ^ hashKey(`flat${id}`)) >>> 0);
  const parts = [...partsOf(b)].reverse();
  const main = partsOf(b)[0];
  const paved = DOMED.has(b.type) || b.type === 'inn' || rng() < 0.3;
  const group = `roof-${id}`;
  const spots: Spot[] = [];
  const layers: Layer[] = [];
  let beams = '';
  for (const p of parts) {
    if (p.round || p.roof === 'lean') continue;
    // The beams' ends, sticking out of the two long walls.
    const long = p.w >= p.h;
    const L = long ? p.w : p.h;
    const D = (long ? p.h : p.w) / 2 + 0.24;
    const u = long ? { x: Math.cos(p.a), y: Math.sin(p.a) } : { x: -Math.sin(p.a), y: Math.cos(p.a) };
    const n = { x: -u.y, y: u.x };
    for (let t = -L / 2 + 0.8; t < L / 2 - 0.5; t += 1.15)
      for (const s of [1, -1]) {
        const c = add(add({ x: p.x, y: p.y }, u, t + (rng() - 0.5) * 0.12), n, s * D);
        beams += polyD(rect(c.x, c.y, 0.2, 0.5, Math.atan2(u.y, u.x)));
      }
  }
  layers.push({ d: beams, className: 'v-flat-beam' });
  for (const p of parts) {
    const outer = polyD(inset(p, 0));
    const inner = polyD(inset(p, PARAPET));
    const rot = p.a;
    if (p.roof === 'lean') {
      // (a lean-to: poles and matting)
      layers.push({ d: outer, className: 'v-flat-floor', tex: 'roof:thatch', coat: 'faded', rot }, { d: outer, className: 'v-flat-edge' });
      continue;
    }
    layers.push(
      { d: outer, className: 'v-flat-wall', tex: 'ground:sand', coat: 'clay', rot },
      { d: inner, className: 'v-flat-floor', tex: paved ? 'floor:tile' : 'ground:sand', coat: 'clay', rot },
      { d: inner, className: 'v-flat-tone' },
      { d: inner, className: 'v-flat-lip' },
      { d: outer, className: 'v-flat-edge' },
    );
  }
  // (the light of the hour over all of it, with the dome: flatRoofSun)
  layers.push({ d: '', className: '', slot: 'roofsun', when: 'tex' });
  const put = (keys: string[], x: number, y: number, w: number, h: number, a: number, fit = false) => {
    const c = Math.cos(main.a);
    const s = Math.sin(main.a);
    spots.push({ group, keys, x: main.x + x * c - y * s, y: main.y + x * s + y * c, w, h, a: main.a + a, fit });
  };
  if (!main.round) {
    const hw = main.w / 2 - PARAPET;
    const hh = main.h / 2 - PARAPET;
    const side = () => (rng() < 0.5 ? -1 : 1);
    if (hw > 1.6 && hh > 1.6) {
      const [sx, sy] = [side(), side()];
      put(['trapdoor'], sx * (hw - 1), sy * (hh - 1), 1.2, 1.2, 0);
      if (rng() < 0.55) put(['rug'], -sx * (hw - 1.5), sy * (hh - 1.15), 2.1, 1.4, (rng() - 0.5) * 0.3);
      if (rng() < 0.45) put(['furniture:small stall'], -sx * (hw - 1.1), -sy * (hh - 1.1), 1.9, 1.9, (rng() - 0.5) * 0.2, true);
      else if (rng() < 0.5) put(['furniture:goods'], -sx * (hw - 0.7), -sy * (hh - 0.7), 1, 1, rng() * 6);
      for (let k = Math.floor(rng() * 4); k > 0; k--) put(['furniture:urn'], sx * (hw - 0.4 - k * 0.62), -sy * (hh - 0.4), 0.6, 0.6, rng() * 6);
    }
  }
  layers.push({ d: '', className: '', art: group, when: 'tex' });
  return { layers: layers.filter((l) => l.d || l.slot || l.art), spots };
}

/** The light of the hour on a flat roof: the parapet's shadow across the floor, then its dome. */
export function flatRoofSun(b: Building, id: string, sun: Point, sv: Point): Layer[] {
  let shade = '';
  let glint = '';
  const k = 0.75;
  for (const p of partsOf(b)) {
    if (p.roof === 'lean') continue;
    const poly = inset(p, PARAPET);
    const c = { x: p.x, y: p.y };
    poly.forEach((a, i) => {
      const q = poly[(i + 1) % poly.length];
      const u = norm(sub(q, a));
      let n = { x: u.y, y: -u.x };
      if ((a.x - c.x) * n.x + (a.y - c.y) * n.y < 0) n = { x: -n.x, y: -n.y };
      if (len(sub(q, a)) < 0.05) return;
      // (the walls on the sun's side throw their shadow in; the others catch the light)
      if (n.x * sun.x + n.y * sun.y > 0.05) shade += polyD([a, q, add(q, sv, k), add(a, sv, k)]);
      else glint += `M${a.x.toFixed(2)},${a.y.toFixed(2)}L${q.x.toFixed(2)},${q.y.toFixed(2)}`;
    });
  }
  return [
    { d: shade, className: 'v-flat-shadow' },
    { d: glint, className: 'v-flat-glint' },
    ...domeLayers(b, sun, hashKey(id, 5) % 3),
  ];
}

/** A tiled dome on its square base: petals of paler tiles, a shaded crescent away from the sun and a soft bright spot towards it. */
function domeLayers(b: Building, sun: Point, look: number): Layer[] {
  const dome = domeOf(b);
  if (!dome) return [];
  const a0 = partsOf(b)[0].a;
  const petals = Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2 + a0;
    const at = (r: number, t: number) => ({ x: dome.x + Math.cos(a + t) * r * dome.r, y: dome.y + Math.sin(a + t) * r * dome.r });
    return polyD([at(0.16, 0), at(0.55, -0.17), at(0.9, 0), at(0.55, 0.17)]);
  }).join('');
  const out: Layer[] = [
    { d: polyD(rect(dome.x, dome.y, dome.r * 2.35, dome.r * 2.35, a0)), className: 'v-dome-base' },
    { d: circleD(dome.x, dome.y, dome.r), className: `v-dome v-dome-${look}` },
    { d: petals, className: 'v-dome-petals' },
    { d: circleD(dome.x, dome.y, dome.r * 0.12), className: 'v-dome-top' },
  ];
  for (const [k, r] of [[0.1, 0.88], [0.18, 0.72], [0.26, 0.54]]) {
    // (each ring: the dome less a smaller circle nearer the sun)
    out.push({ d: circleD(dome.x, dome.y, dome.r) + circleD(dome.x + sun.x * dome.r * k, dome.y + sun.y * dome.r * k, dome.r * r), className: 'v-dome-shade' });
  }
  out.push({ d: circleD(dome.x + sun.x * dome.r * 0.42, dome.y + sun.y * dome.r * 0.42, dome.r * 0.22), className: 'v-dome-shine' });
  return out;
}
