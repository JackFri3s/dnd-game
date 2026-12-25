// Roofs of other countries: the snow lying on a roof in the cold north (one small picture per
// building), and the flat, plastered roofs with a low parapet of a desert town.

import type { Point } from '../../../shared/geometry.ts';
import type { Feature } from '../../../shared/places.ts';
import { hashKey } from '../../../shared/art.ts';
import { makeRng } from '../../../shared/random.ts';
import { boxOf as boundsOf, rect } from '../../../shared/shapes.ts';
import { roofSnowSrc } from '../board/roof-snow.ts';
import { add, circleD, len, lineD, n2, norm, polyD, sub } from './svg.ts';
import { partShape, partsOf, type HouseLook, type Part } from './houses.ts';
import { roofGeometry } from './roofs.ts';
import type { Layer, Spot } from './art.ts';

type Building = Extract<Feature, { t: 'building' }>;

// ---------------------------------------------------------------------------
// Snow
// ---------------------------------------------------------------------------

/** The snow on a roof: a picture the tile painter works out from the roof's faces (board/roof-snow.ts). */
export function roofSnow(b: Building, seed: number, look: HouseLook, sun: Point): Layer {
  const parts = [...partsOf(b)].reverse();
  const [x, y, x1, y1] = boundsOf(parts.flatMap((p) => (p.round ? rect(p.x, p.y, p.w, p.w, 0) : partShape(p))), 0.6).map(n2);
  const at = (p: Point) => ({ x: n2(p.x), y: n2(p.y) });
  const faces = parts.flatMap((p) => roofGeometry(p).facets.map((f) => ({ poly: f.poly.map(at), eave: [at(f.eave[0]), at(f.eave[1])] as [Point, Point], dir: { x: Math.round(f.dir.x * 1e4) / 1e4, y: Math.round(f.dir.y * 1e4) / 1e4 } })));
  const src = roofSnowSrc({ seed: (seed ^ hashKey(b.id ?? `${Math.round(x)},${Math.round(y)}`)) >>> 0, x, y, w: n2(x1 - x), h: n2(y1 - y), faces, warm: look.smoke ? look.chimneys.map(at) : [], sun: { x: n2(sun.x), y: n2(sun.y) } });
  return { d: '', className: 'v-roof-snow', image: { href: src, x, y, w: n2(x1 - x), h: n2(y1 - y) } };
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

/** How high the things on a roof stand, for their shadows (map units). */
const ON_ROOF: Record<string, number> = { 'furniture:small stall': 1.1, 'furniture:goods': 0.7, 'furniture:urn': 0.75 };

/** What a shape sweeps over as it moves by `v`: its shadow (convex shapes). */
function swept(poly: Point[], v: Point): string {
  let d = polyD(poly) + polyD(poly.map((p) => add(p, v)));
  poly.forEach((a, i) => {
    const q = poly[(i + 1) % poly.length];
    // (all wound one way, so where they overlap nothing cancels out)
    const side = [a, q, add(q, v), add(a, v)];
    const area = (q.x - a.x) * v.y - (q.y - a.y) * v.x;
    d += polyD(area > 0 ? side : side.reverse());
  });
  return d;
}

/**
 * The light of the hour on a flat roof: the wall's top bright on the sun's side, the parapet's
 * shadow across the floor (dark by the wall, softer further out), what stands on the roof with
 * its own shadow, then the dome.
 */
export function flatRoofSun(b: Building, seed: number, id: string, sun: Point, sv: Point): Layer[] {
  let shade = '';
  let soft = '';
  let glint = '';
  let bright = '';
  let dull = '';
  for (const p of partsOf(b)) {
    if (p.roof === 'lean') continue;
    const c = { x: p.x, y: p.y };
    const outer = inset(p, 0);
    inset(p, PARAPET).forEach((a, i, poly) => {
      const q = poly[(i + 1) % poly.length];
      if (len(sub(q, a)) < 0.05) return;
      const u = norm(sub(q, a));
      let n = { x: u.y, y: -u.x };
      if ((a.x - c.x) * n.x + (a.y - c.y) * n.y < 0) n = { x: -n.x, y: -n.y };
      const facing = n.x * sun.x + n.y * sun.y;
      // (the walls on the sun's side throw their shadow in; the others catch the light)
      if (facing > 0.05) {
        shade += polyD([a, q, add(q, sv, 0.9), add(a, sv, 0.9)]);
        soft += polyD([a, q, add(q, sv, 1.35), add(a, sv, 1.35)]);
      } else glint += lineD(a, q);
      const [oa, oq] = [outer[i], outer[(i + 1) % outer.length]];
      // The wall's own face, seen past its top: lit towards the sun, dark away from it.
      const face = polyD([oa, oq, add(oq, n, 0.24), add(oa, n, 0.24)]);
      if (facing > 0.15) bright += face;
      else if (facing < -0.15) dull += face;
    });
  }
  let things = '';
  for (const s of flatRoof(b, seed, id).spots) {
    const ht = ON_ROOF[s.keys[0]];
    if (!ht) continue;
    const box = s.keys[0] === 'furniture:urn' ? Array.from({ length: 12 }, (_, i) => ({ x: s.x + Math.cos((i / 12) * Math.PI * 2) * s.w * 0.4, y: s.y + Math.sin((i / 12) * Math.PI * 2) * s.w * 0.4 })) : rect(s.x, s.y, s.w * 0.9, s.h * (s.fit ? 0.6 : 0.9), s.a);
    things += swept(box, { x: sv.x * ht, y: sv.y * ht });
  }
  const dome = domeOf(b);
  const under = dome ? swept(circle(dome, dome.r * 1.02), { x: sv.x * dome.r * 1.1, y: sv.y * dome.r * 1.1 }) : '';
  return [
    { d: bright, className: 'v-flat-bright' },
    { d: dull, className: 'v-flat-dull' },
    { d: soft, className: 'v-flat-shadow-soft' },
    { d: shade, className: 'v-flat-shadow' },
    { d: things, className: 'v-flat-shadow v-flat-things' },
    { d: glint, className: 'v-flat-glint' },
    { d: under, className: 'v-flat-shadow v-flat-things' },
    ...domeLayers(b, sun, hashKey(id, 5) % 3),
  ];
}

const circle = (c: Point, r: number) => Array.from({ length: 20 }, (_, i) => ({ x: c.x + Math.cos((i / 20) * Math.PI * 2) * r, y: c.y + Math.sin((i / 20) * Math.PI * 2) * r }));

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
  for (const [k, r] of [[0.08, 0.92], [0.16, 0.8], [0.24, 0.66], [0.32, 0.5]]) {
    // (each ring: the dome less a smaller circle nearer the sun)
    out.push({ d: circleD(dome.x, dome.y, dome.r) + circleD(dome.x + sun.x * dome.r * k, dome.y + sun.y * dome.r * k, dome.r * r), className: 'v-dome-shade' });
  }
  out.push({ d: circleD(dome.x + sun.x * dome.r * 0.42, dome.y + sun.y * dome.r * 0.42, dome.r * 0.22), className: 'v-dome-shine' });
  return out;
}
