// Furniture and other things standing about: what a body doesn't fit into, and what is so big
// that it fills its squares in a fight too.

import type { Point } from './geometry.ts';
import type { Feature } from './places.ts';

/** Furniture one stands or sits on, or steps over: it is in nobody's way. */
export const UNDERFOOT = new Set([
  'chair', 'stool', 'bench', 'armchair', 'pew', 'throne', 'bedroll', 'circle', 'magic circle', 'stage', 'mushrooms', 'herbs', 'nest', 'grate', 'planks', 'cobweb', 'sconce', 'beam',
  'bones', 'skeleton', 'body', 'rubble', 'candles', 'clothes line', 'sign', 'hay', 'chicken', 'cat', 'dog', 'fungus', 'tools',
]);

/** So big and high that nobody stands in it or walks over it, in a fight either. (Tables, crates and beds one jumps on.) */
const TALL = new Set(['stall', 'small stall', 'market stall', 'wagon', 'farm cart', 'handcart', 'cart', 'coop']);

export interface Solid {
  x: number;
  y: number;
  w: number;
  h: number;
  a: number;
  /** A person or a pillar: round. */
  round?: boolean;
  tall?: boolean;
}
const CELL = 8;
const cellKey = (x: number, y: number) => Math.floor(y / CELL) * 100003 + Math.floor(x / CELL);
const solidCache = new WeakMap<Feature[], Map<number, Solid[]>>();

/** What stands in the way in a place besides its walls, filed by parts of the map (a town has thousands). */
function solids(features: Feature[]): Map<number, Solid[]> {
  let out = solidCache.get(features);
  if (out) return out;
  out = new Map();
  for (const f of features) {
    let s: Solid | null = null;
    if (f.t === 'furniture' && f.kind === 'townsfolk') s = { x: f.x, y: f.y, w: 0.9, h: 0.9, a: 0, round: true };
    else if ((f.t === 'furniture' && !UNDERFOOT.has(f.kind)) || f.t === 'stall') s = { x: f.x, y: f.y, w: f.w, h: f.h, a: f.a, tall: f.t === 'stall' || TALL.has(f.kind) };
    else if (f.t === 'column') s = { x: f.x, y: f.y, w: f.r * 2, h: f.r * 2, a: 0, round: true };
    if (!s) continue;
    const reach = Math.hypot(s.w, s.h) / 2 + 2;
    const cells = new Set<number>();
    for (let y = s.y - reach; y < s.y + reach + CELL; y += CELL) for (let x = s.x - reach; x < s.x + reach + CELL; x += CELL) cells.add(cellKey(x, y));
    for (const k of cells) {
      const list = out.get(k);
      if (list) list.push(s);
      else out.set(k, [s]);
    }
  }
  solidCache.set(features, out);
  return out;
}

/** Whether a body of radius `r` at `p` would stand in the furniture. */
export function inFurniture(features: Feature[], p: Point, r: number, tallOnly = false): boolean {
  return !!solids(features).get(cellKey(p.x, p.y))?.some((s) => {
    if (tallOnly && !s.tall) return false;
    const [dx, dy] = [p.x - s.x, p.y - s.y];
    if (s.round) return Math.hypot(dx, dy) < s.w / 2 + r;
    const [cos, sin] = [Math.cos(s.a), Math.sin(s.a)];
    // (a table's edge may be leaned over a little)
    const ox = Math.abs(dx * cos + dy * sin) - s.w / 2;
    const oy = Math.abs(dy * cos - dx * sin) - s.h / 2;
    return Math.hypot(Math.max(0, ox), Math.max(0, oy)) < r * 0.6 && (ox < r * 0.6 && oy < r * 0.6);
  });
}

/** Whether the square round `p` is filled by a stall or a wagon: nobody walks over it or stops there. */
export const filled = (features: Feature[] | undefined, p: Point): boolean => !!features && inFurniture(features, p, 0.25, true);

/** The stalls and wagons within `far` of a point. */
export const tallNear = (features: Feature[] | undefined, p: Point, far: number): Solid[] =>
  features ? [...new Set([...solids(features).values()].flat())].filter((s) => s.tall && Math.hypot(s.x - p.x, s.y - p.y) < far + Math.hypot(s.w, s.h) / 2) : [];
