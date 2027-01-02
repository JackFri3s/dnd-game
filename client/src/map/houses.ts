// How a building stands for drawing: its roof covering, how high its eaves and ridge are, its
// chimneys and whether they smoke. Villages made now carry these (shared/generate.ts: roofLook,
// storeys, chimneys, smoke); older places and towns don't, so they are worked out here from the
// building and the map's seed, the same on every screen.

import type { Point } from '../../../shared/geometry.ts';
import type { Feature, RoofLook } from '../../../shared/places.ts';
import { hashKey } from '../../../shared/art.ts';
import { partOutline, rect } from '../../../shared/shapes.ts';
import { add, len, norm, sub } from './svg.ts';

import type { Climate } from './climate.ts';

type Building = Extract<Feature, { t: 'building' }>;
export type Part = { x: number; y: number; w: number; h: number; a: number; round?: boolean; roof?: 'hip' | 'gable' | 'lean'; cut?: number[] };

export interface HouseLook {
  roof: RoofLook | 'flat';
  /** Heights above the ground in map units (5 ft): the eaves and the ridge. */
  eave: number;
  ridge: number;
  chimneys: Point[];
  smoke: boolean;
}

const STONE = new Set(['temple', 'keep', 'tower', 'hall', 'library']);
/** Buildings that have a hearth and so a chimney (older maps). */
const HEARTH = new Set(['house', 'inn', 'shop', 'smithy', 'farm', 'hall', 'bakery', 'tavern']);

/** A building's pieces (older buildings are one rectangle: their outline). */
export function partsOf(b: Building): Part[] {
  if (b.parts?.length) return b.parts;
  const [p0, p1, p2] = b.poly;
  const c = b.poly.reduce((a, p) => ({ x: a.x + p.x / b.poly.length, y: a.y + p.y / b.poly.length }), { x: 0, y: 0 });
  return [{ x: c.x, y: c.y, w: Math.hypot(p1.x - p0.x, p1.y - p0.y), h: Math.hypot(p2.x - p1.x, p2.y - p1.y), a: Math.atan2(p1.y - p0.y, p1.x - p0.x) }];
}

const partCorners = (p: Part) => rect(p.x, p.y, p.w, p.h, p.a);
/** A piece's outline: its rectangle with any cut corners. */
export const partShape = (p: Part) => partOutline(p);

const cache = new WeakMap<Building, HouseLook>();

/** The look of a building (`seed`: the map's; `climate`: desert houses are flat-roofed, with no hearth). */
export function houseLook(b: Building, seed: number, climate: Climate = null): HouseLook {
  const had = cache.get(b);
  if (had) return had;
  const salt = b.id ?? `${Math.round(b.poly[0]?.x ?? 0)},${Math.round(b.poly[0]?.y ?? 0)}`;
  const roll = (k: string) => hashKey(salt + k, seed) / 4294967296;
  const pick = <T,>(k: string, list: T[]) => list[Math.floor(roll(k) * list.length) % list.length];
  const old = b.roof ?? 'wood';
  const roof: RoofLook =
    b.roofLook ?? (old === 'thatch' ? 'thatch' : old === 'slate' ? (STONE.has(b.type) ? 'slate' : pick('r', ['slate', 'tile-brown'] as RoofLook[])) : pick('r', ['tile-red', 'tile-brown', 'tile-brown', 'shingle'] as RoofLook[]));
  const storeys = b.storeys ?? (b.type === 'inn' || b.type === 'hall' ? 2 : 1);
  const extra = b.type === 'keep' ? 2.5 : b.type === 'tower' ? 3 : b.type === 'temple' ? 1.4 : 0;
  const eave = 1.7 + (storeys - 1) * 1.1 + extra + roll('e') * 0.3;
  if (climate === 'desert') {
    const flat: HouseLook = { roof: 'flat', eave, ridge: eave, chimneys: [], smoke: false };
    cache.set(b, flat);
    return flat;
  }
  const main = partsOf(b)[0];
  const half = Math.min(main.w, main.h) / 2;
  const ridge = eave + Math.min(3.5, half) * (roof === 'thatch' ? 0.75 : 0.62);
  let chimneys = b.chimneys;
  if (!chimneys) {
    chimneys = [];
    if (!b.ruined && HEARTH.has(b.type) && !main.round) {
      // One near an end of the main part's ridge, a little off it.
      const long = main.w >= main.h;
      const L = long ? main.w : main.h;
      const u = long ? { x: Math.cos(main.a), y: Math.sin(main.a) } : { x: -Math.sin(main.a), y: Math.cos(main.a) };
      const n = { x: -u.y, y: u.x };
      const side = roll('c') < 0.5 ? -1 : 1;
      const along = side * Math.max(0.5, L / 2 - 1 - roll('a') * 0.5);
      const across = (roll('x') - 0.5) * 0.5 * (long ? main.h : main.w);
      chimneys.push({ x: main.x + u.x * along + n.x * across, y: main.y + u.y * along + n.y * across });
    }
  }
  const smoke = b.smoke ?? (chimneys.length > 0 && (b.type === 'smithy' || b.type === 'inn' || roll('s') < 0.5));
  const look = { roof, eave, ridge, chimneys, smoke };
  cache.set(b, look);
  return look;
}

/** The texture for a roof covering (shared/art.ts TEXTURES), then the one to use if the art has none. */
export const ROOF_TEX: Record<RoofLook, [string, string]> = {
  thatch: ['roof:thatch', 'roof:thatch'],
  'tile-red': ['roof:tile-red', 'roof:wood'],
  'tile-brown': ['roof:tile-brown', 'roof:wood'],
  shingle: ['roof:wood', 'roof:wood'],
  slate: ['roof:slate', 'roof:slate'],
};

/** One face of a roof: its outline, the way it faces (out and down the slope), its eave. */
export interface Facet {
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
