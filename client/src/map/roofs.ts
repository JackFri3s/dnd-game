// Roofs on the painted village maps: each piece's faces, ridges and eaves, the covering drawn
// over them (thatch, tiles, shingles, slate), and the light of the hour on them.

import type { Point } from '../../../shared/geometry.ts';
import type { Feature, Place } from '../../../shared/places.ts';
import { centreOf, rect } from '../../../shared/shapes.ts';
import { LIGHT, add, circleD, len, lineD, norm, polyD, sub } from './svg.ts';
import { ROOF_TEX, houseLook, partCorners, partShape, partsOf, type Part } from './houses.ts';
import { climateOf, dressLayers, type Climate } from './climate.ts';
import { flatRoof, flatRoofSun, roofSnow } from './roofs-climate.ts';
import type { Layer, Spot } from './art.ts';

type Building = Extract<Feature, { t: 'building' }>;

/** The outline of a piece as a path (moved by `off`). */
export function partD(p: Part, off: Point = { x: 0, y: 0 }) {
  return p.round ? circleD(p.x + off.x, p.y + off.y, p.w / 2) : polyD(partShape(p).map((q) => add(q, off)));
}

/** One face of a roof: its outline, the way it faces (out and down the slope), its eave. */
interface Facet {
  poly: Point[];
  dir: Point;
  eave: [Point, Point];
}

/** A part's roof: its faces, ridge and hips, and gable ends (a gable runs its ridge end to end). */
export function roofGeometry(part: Part): { facets: Facet[]; ridge: [Point, Point][]; gables: [Point, Point][] } {
  const c = { x: part.x, y: part.y };
  if (part.round) {
    const r = part.w / 2;
    const n = 14;
    const facets: Facet[] = [];
    const ridge: [Point, Point][] = [];
    for (let k = 0; k < n; k++) {
      const a1 = (k / n) * Math.PI * 2;
      const a2 = ((k + 1) / n) * Math.PI * 2;
      const mid = (a1 + a2) / 2;
      const p1 = { x: c.x + Math.cos(a1) * r, y: c.y + Math.sin(a1) * r };
      const p2 = { x: c.x + Math.cos(a2) * r, y: c.y + Math.sin(a2) * r };
      facets.push({ poly: [c, p1, p2], dir: { x: Math.cos(mid), y: Math.sin(mid) }, eave: [p1, p2] });
      if (k % 2 === 0) ridge.push([p1, c]);
    }
    return { facets, ridge, gables: [] };
  }
  const corners = partCorners(part);
  if (part.roof === 'lean') {
    // A lean-to: one slope from the wall it leans on (corners 0-1) down to its far side.
    const [q0, q1, q2, q3] = corners;
    const dir = norm(sub(q3, q0));
    return { facets: [{ poly: [q0, q1, q2, q3], dir, eave: [q2, q3] }], ridge: [], gables: [[q1, q2], [q3, q0]] };
  }
  const turned = len(sub(corners[1], corners[0])) < len(sub(corners[2], corners[1]));
  const [p0, p1, p2, p3] = turned ? [corners[1], corners[2], corners[3], corners[0]] : corners;
  const L = len(sub(p1, p0));
  const W = len(sub(p2, p1));
  const u = norm(sub(p1, p0));
  const gable = part.roof === 'gable';
  const rl = gable ? L / 2 : Math.max(0, (L - W) / 2);
  const r1 = add(c, u, -rl);
  const r2 = add(c, u, rl);
  const facing = (poly: Point[]) => norm(sub({ x: (poly[0].x + poly[1].x) / 2, y: (poly[0].y + poly[1].y) / 2 }, c));
  const facets: Facet[] = [
    { poly: [p0, p1, r2, r1], dir: facing([p0, p1]), eave: [p0, p1] },
    { poly: [p2, p3, r1, r2], dir: facing([p2, p3]), eave: [p2, p3] },
  ];
  if (!gable) facets.push({ poly: [p1, p2, r2], dir: facing([p1, p2]), eave: [p1, p2] }, { poly: [p3, p0, r1], dir: facing([p3, p0]), eave: [p3, p0] });
  let ridge: [Point, Point][] = [[r1, r2]];
  if (!gable) ridge.push([p0, r1], [p3, r1], [p1, r2], [p2, r2]);
  // Cut corners (hipped roofs): a small face of their own over the cut, as steep as the others,
  // meeting the corner's hip part way up.
  const cut = part.cut;
  if (cut && !gable) {
    const order = turned ? [1, 2, 3, 0] : [0, 1, 2, 3];
    [p0, p1, p2, p3].forEach((P, i) => {
      const k = cut[order[i]] ?? 0;
      if (!(k > 0)) return;
      const R = i === 0 || i === 3 ? r1 : r2;
      const prev = [p0, p1, p2, p3][(i + 3) % 4];
      const next = [p0, p1, p2, p3][(i + 1) % 4];
      const A = add(P, norm(sub(prev, P)), k);
      const B = add(P, norm(sub(next, P)), k);
      const hip = len(sub(R, P));
      const H = add(P, sub(R, P), Math.min(0.95, (k * 2.414) / (hip || 1)));
      for (const f of facets) {
        const j = f.poly.indexOf(P);
        if (j < 0) continue;
        const before = f.poly[(j + f.poly.length - 1) % f.poly.length];
        const after = f.poly[(j + 1) % f.poly.length];
        // (toward a corner: the cut's end on that wall; toward the ridge: up the hip)
        const onEdge = (q: Point, e: Point) => {
          const d = sub(q, P);
          const v = sub(e, P);
          return Math.abs(d.x * v.y - d.y * v.x) < 1e-6 && d.x * v.x + d.y * v.y > 0;
        };
        const toward = (q: Point) => (onEdge(q, prev) ? A : onEdge(q, next) ? B : H);
        f.poly = [...f.poly.slice(0, j), toward(before), toward(after), ...f.poly.slice(j + 1)];
        if (f.eave[0] === P) f.eave = [toward(f.eave[1]), f.eave[1]];
        else if (f.eave[1] === P) f.eave = [f.eave[0], toward(f.eave[0])];
      }
      facets.push({ poly: [A, B, H], dir: norm(sub(P, H)), eave: [A, B] });
      ridge = ridge.map(([a, b]) => (a === P ? [H, b] : b === P ? [a, H] : [a, b]));
      ridge.push([A, H], [B, H]);
    });
  }
  return { facets, ridge, gables: gable ? [[p1, p2], [p3, p0]] : [] };
}

/** A band along a face's eave, `from` to `to` in from the edge. */
function eaveBand(f: Facet, from: number, to: number): Point[] {
  const [a, b] = f.eave;
  const inward = { x: -f.dir.x, y: -f.dir.y };
  const poly = [add(a, inward, from), add(b, inward, from), add(b, inward, to), add(a, inward, to)];
  const clipped: Point[] = [];
  // (kept inside the face: the band's corners are pulled in along the face's sides)
  for (const q of poly) clipped.push(insideConvex(q, f.poly) ? q : nearestIn(q, f.poly));
  return clipped;
}

function insideConvex(p: Point, poly: Point[]) {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const cr = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (Math.abs(cr) < 1e-9) continue;
    if (sign === 0) sign = Math.sign(cr);
    else if (Math.sign(cr) !== sign) return false;
  }
  return true;
}

function nearestIn(p: Point, poly: Point[]): Point {
  let best = poly[0];
  let bd = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const v = sub(poly[(i + 1) % poly.length], a);
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * v.x + (p.y - a.y) * v.y) / (v.x * v.x + v.y * v.y || 1)));
    const q = { x: a.x + v.x * t, y: a.y + v.y * t };
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < bd) {
      bd = d;
      best = q;
    }
  }
  return best;
}

/**
 * A building's roof: hipped or gabled roofs on its rectangles, cones on its round pieces. Painted
 * maps: lit from the top left. With textures (as the approved test scene): the covering of its
 * kind (thatch, red or brown tiles, shingles, slate) along each face, dark eaves, wooden ridge
 * and hip caps, barge boards on the gables, stone chimneys; the light of the hour on each face
 * comes in the 'roofsun' slot (roofSun below), the chimneys' smoke in 'smoke'.
 */
export function roofOf(b: Building, seed: number, id: string, climate: Climate = null): { layers: Layer[]; spots: Spot[] } {
  const roof = b.roof ?? 'wood';
  const look = houseLook(b, seed, climate);
  if (look.roof === 'flat') return flatRoof(b, seed, id);
  const thatch = look.roof === 'thatch';
  const shades = ['', '', ''];
  const faces = new Map<number, string>();
  const face = (poly: Point[], out: Point) => {
    const deg = Math.round((Math.atan2(out.y, out.x) * 180) / Math.PI - 90);
    const k = ((deg % 360) + 360) % 360;
    faces.set(k, (faces.get(k) ?? '') + polyD(poly));
  };
  let lines = '';
  let ridges = '';
  let outline = '';
  let eave1 = '';
  let eave2 = '';
  let gables = '';
  // Wings first, the main part last (on top, hiding the seams).
  for (const part of [...partsOf(b)].reverse()) {
    outline += partD(part);
    const g = roofGeometry(part);
    const c = { x: part.x, y: part.y };
    for (const f of g.facets) {
      const lit = f.dir.x * LIGHT.x + f.dir.y * LIGHT.y;
      shades[lit > 0.35 ? 0 : lit < -0.35 ? 2 : 1] += polyD(f.poly);
      face(f.poly, f.dir);
      if (!part.round) {
        eave1 += polyD(eaveBand(f, 0, 0.16));
        eave2 += polyD(eaveBand(f, 0.16, 0.45));
        // Planks (or thatch strokes) running down the slope (painted maps).
        const eave = sub(f.eave[1], f.eave[0]);
        const el = len(eave);
        const W = Math.min(part.w, part.h);
        for (let t = 0.3; t < el - 0.15; t += roof === 'slate' ? 0.55 : 0.36) {
          const e = add(f.eave[0], eave, t / el);
          const seg = clipToConvex(e, add(e, norm(sub(c, add(f.eave[0], eave, 0.5))), W / 2), f.poly);
          if (seg) lines += lineD(seg[0], seg[1]);
        }
      } else lines += lineD(f.eave[0], c);
    }
    for (const [a, q] of g.ridge) ridges += lineD(a, q);
    if (part.round) ridges += circleD(c.x, c.y, 0.18);
    for (const [a, q] of g.gables) gables += lineD(a, q);
  }
  const [tex] = ROOF_TEX[look.roof];
  const cap = thatch ? 'thatch' : 'wood';
  const spots: Spot[] = [];
  let chimneys = '';
  for (const ch of look.chimneys) {
    chimneys += polyD(rect(ch.x, ch.y, 0.85, 0.85, partsOf(b)[0].a));
    spots.push({ group: `chimney-${id}`, keys: ['chimney'], x: ch.x, y: ch.y, w: 0.95, h: 0.95, a: partsOf(b)[0].a });
    // (the smoke drifts off with the wind, up and to the right as on the test scene)
    if (look.smoke) spots.push({ group: `smoke-${id}`, keys: ['smoke'], x: ch.x + 0.9, y: ch.y - 0.5, w: 2.4, h: 2.4, a: (-35 * Math.PI) / 180 });
  }
  const layers = ([
    ...shades.map((d, shade): Layer => ({ d, className: `v-roof v-roof-${roof} shade-${shade}`, when: 'plain' })),
    ...[...faces].map(([deg, d]): Layer => ({ d, className: `v-roof-tex v-roof-${look.roof}`, tex, rot: (deg * Math.PI) / 180, when: 'tex' })),
    { d: lines, className: 'v-roof-lines', when: 'plain' },
    // (the light of the hour on each face, and the ridge's shadow)
    { d: '', className: '', slot: 'roofsun', when: 'tex' },
    { d: eave2, className: 'v-eave v-eave-2', when: 'tex' },
    { d: eave1, className: 'v-eave v-eave-1', when: 'tex' },
    { d: ridges, className: 'v-ridge', when: 'plain' },
    { d: ridges, className: `v-ridge-dark v-cap-${cap}`, when: 'tex' },
    { d: ridges, className: `v-ridge-cap v-cap-${cap}`, when: 'tex' },
    { d: gables, className: 'v-barge-dark', when: 'tex' },
    { d: gables, className: 'v-barge', when: 'tex' },
    { d: outline, className: 'v-building-outline' },
    { d: chimneys, className: 'v-chimney', art: `chimney-${id}` },
    { d: '', className: '', slot: 'smoke', art: `smoke-${id}`, when: 'tex' },
  ] as Layer[]).filter((l) => l.d || l.slot);
  if (climate === 'snow') {
    // (the ridges and boards lie under the snow, which comes with the light of the hour)
    const over = (l: Layer) => l.slot || l.className === 'v-chimney' || l.className === 'v-building-outline';
    return { layers: [...dressLayers(climate, layers.filter((l) => !over(l))), ...layers.filter(over)], spots };
  }
  return { layers, spots };
}

/**
 * The light of the hour on a place's roofs (with textures), by roof: each face lit or shaded by
 * how it faces the sun (`sun`: towards it; `sv`: the shadows' push per unit of height), the
 * shadow of each ridge on the face away from the sun, the chimneys' shadows, and a glint along
 * the ridges on the sun's side. As the approved test scene's `roofPlane`.
 */
export function roofSun(place: Place, sun: Point, sv: Point): Map<string, Layer[]> {
  const out = new Map<string, Layer[]>();
  const climate = climateOf(place);
  place.features.forEach((f, i) => {
    if (f.t !== 'building' || f.ruined) return;
    const id = f.id ?? `old${i}`;
    const look = houseLook(f, place.seed, climate);
    if (look.roof === 'flat') return void out.set(id, flatRoofSun(f, place.seed, id, sun, sv).filter((l) => l.d));
    const thatch = look.roof === 'thatch';
    const dark = new Map<number, string>();
    const lit = new Map<number, string>();
    let ridgeShadow = '';
    let glint = '';
    for (const part of [...partsOf(f)].reverse()) {
      const g = roofGeometry(part);
      for (const fc of g.facets) {
        const d = fc.dir.x * sun.x + fc.dir.y * sun.y;
        const k = Math.round(Math.abs(d) * 10) / 10;
        const m = d < 0 ? dark : lit;
        if (d < 0 || k > 0) m.set(k, (m.get(k) ?? '') + polyD(fc.poly));
      }
      const off = { x: sv.x * 0.08 - sun.x * 0.06, y: sv.y * 0.08 - sun.y * 0.06 };
      for (const [a, q] of g.ridge) {
        ridgeShadow += lineD(add(a, off), add(q, off));
        glint += lineD(add(a, sun, 0.05), add(q, sun, 0.05));
      }
    }
    // (the snow first: the light of the hour falls on it too)
    const layers: Layer[] = climate === 'snow' ? [roofSnow(f, place.seed, look, sun)] : [];
    for (const [k, d] of dark) layers.push({ d, className: 'v-roof-sun', fill: `rgba(${climate === 'snow' ? '26, 38, 68' : climate === 'green' ? '20, 15, 20' : '22, 16, 30'}, ${(k * (climate === 'snow' ? 0.56 : climate === 'green' ? 0.46 : 0.36) + 0.04).toFixed(3)})` });
    // (the test scene lights these with soft light; paths are painted plainly, so more faintly and
    // in a warmer colour, which keeps the covering's own colour rather than paling it)
    for (const [k, d] of lit) layers.push({ d, className: 'v-roof-lit', fill: `rgba(${climate === 'snow' ? '255, 236, 214' : '255, 206, 140'}, ${(k * (climate === 'green' ? 0.2 : 0.14)).toFixed(3)})` });
    layers.push({ d: ridgeShadow, className: `v-ridge-shadow v-cap-${thatch ? 'thatch' : 'wood'}` });
    let chim = '';
    for (const c of look.chimneys) {
      chim += polyD([
        { x: c.x - 0.4, y: c.y - 0.4 },
        { x: c.x + 0.4, y: c.y - 0.4 },
        { x: c.x + 0.4 + sv.x * 1.2, y: c.y + 0.4 + sv.y * 1.2 },
        { x: c.x - 0.4 + sv.x * 1.2, y: c.y + 0.4 + sv.y * 1.2 },
      ]);
    }
    layers.push({ d: chim, className: 'v-chimney-shadow' });
    layers.push({ d: glint, className: 'v-ridge-glint' });
    out.set(id, layers.filter((l) => l.d || l.image));
  });
  return out;
}

/** The part of segment a→b inside a convex polygon. */
function clipToConvex(a: Point, b: Point, poly: Point[]): [Point, Point] | null {
  let t0 = 0;
  let t1 = 1;
  const d = sub(b, a);
  const c = centreOf(poly);
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    let nx = -(q.y - p.y);
    let ny = q.x - p.x;
    // Make the normal point inwards.
    if ((c.x - p.x) * nx + (c.y - p.y) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    const num = (a.x - p.x) * nx + (a.y - p.y) * ny;
    const den = d.x * nx + d.y * ny;
    if (Math.abs(den) < 1e-9) {
      if (num < 0) return null;
      continue;
    }
    const t = -num / den;
    if (den > 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  return t1 - t0 > 0.02 ? [add(a, d, t0), add(a, d, t1)] : null;
}
