import { TOKEN_RADIUS, type Point } from './geometry.ts';
import { lowWalls, type DoorState, type Feature, type Place, type PlaceKind } from './places.ts';
import { underWalk, wallTops } from './rampart.ts';
import { fromUp, sightBlockers } from './vision.ts';
import { pointInPoly, rect } from './shapes.ts';

// Cover (2024 rules): an obstacle between the attacker and the target.
//   Half cover (+2 AC and DEX saves): a low wall, a table, a narrow tree trunk, a creature.
//   Three-quarters cover (+5): a window or arrow slit, a thick trunk, a pillar, a boulder, a tall shelf.
//   Total cover: completely behind a wall or a closed door — it can't be targeted directly.
// What an obstacle gives depends on how tall and solid it is; how much of the target it
// hides decides whether it counts at all. The attacker picks the best spot to shoot from
// (leaning round a corner), like choosing a corner of their square on a grid.

export type CoverLevel = 0 | 2 | 5 | 'total';
export interface Cover {
  level: CoverLevel;
  /** What gives the cover, e.g. "a wall", "a table", "Goblin". */
  by: string[];
}

type Shape =
  | { k: 'seg'; s: number[] }
  | { k: 'circle'; x: number; y: number; r: number }
  | { k: 'poly'; pts: Point[] };
interface Obstacle {
  shape: Shape;
  level: 2 | 5 | 'wall';
  /** So low that nobody looking down from a wall, or up at it, has it in the way. */
  low?: boolean;
  name: string;
  box: [number, number, number, number]; // minX, minY, maxX, maxY
}

/** Tall, solid furniture that hides most of someone. Small things (chairs, stools) don't count. */
const TALL = new Set(['shelf', 'bookshelf', 'wardrobe', 'statue', 'cage', 'cupboard', 'pillar']);
const TOO_SMALL = new Set(['chair', 'stool', 'rug', 'candle', 'brazier', 'campfire', 'candles', 'bones', 'skeleton', 'body', 'weapons', 'shield', 'junk', 'planks', 'sconce', 'cobweb', 'mushroom', 'tools']);

const COVER_TEXT: Record<string, string> = {
  '0': 'no cover',
  '2': 'half cover (+2 AC)',
  '5': 'three-quarters cover (+5 AC)',
  total: 'total cover',
};
export const coverText = (c: CoverLevel) => COVER_TEXT[String(c)];

const boxOf = (pts: Point[]): Obstacle['box'] => [
  Math.min(...pts.map((p) => p.x)),
  Math.min(...pts.map((p) => p.y)),
  Math.max(...pts.map((p) => p.x)),
  Math.max(...pts.map((p) => p.y)),
];

function featureObstacle(f: Feature): Obstacle | null {
  const poly = (pts: Point[], level: Obstacle['level'], name: string, low?: boolean): Obstacle => ({ shape: { k: 'poly', pts }, level, low, name, box: boxOf(pts) });
  const circle = (x: number, y: number, r: number, level: Obstacle['level'], name: string): Obstacle => ({
    shape: { k: 'circle', x, y, r },
    level,
    name,
    box: [x - r, y - r, x + r, y + r],
  });
  switch (f.t) {
    case 'window': {
      const dx = (Math.cos(f.a) * f.w) / 2;
      const dy = (Math.sin(f.a) * f.w) / 2;
      const s = [f.x - dx, f.y - dy, f.x + dx, f.y + dy];
      return { shape: { k: 'seg', s }, level: 5, name: 'a window', box: [Math.min(s[0], s[2]), Math.min(s[1], s[3]), Math.max(s[0], s[2]), Math.max(s[1], s[3])] };
    }
    case 'furniture':
      if (TOO_SMALL.has(f.kind)) return null;
      return poly(rect(f.x, f.y, f.w, f.h, f.a), TALL.has(f.kind) ? 5 : 2, `a ${f.kind}`, true);
    case 'stall':
      return poly(rect(f.x, f.y, f.w, f.h, f.a), 2, 'a market stall', true);
    case 'tree':
      // The trunk, not the leaves: old big trees are thick enough to hide behind.
      return circle(f.x, f.y, Math.max(0.35, f.r * 0.3), f.r >= 2.4 ? 5 : 2, f.r >= 2.4 ? 'a thick tree trunk' : 'a tree');
    case 'column':
      return circle(f.x, f.y, f.r, 5, 'a pillar');
    case 'rock':
      return poly(f.poly, 5, 'a boulder');
    case 'well':
      return { ...circle(f.x, f.y, 0.8, 2, 'a well'), low: true };
    case 'tower':
      return circle(f.x, f.y, f.r, 'wall', 'a tower');
    case 'building':
      // Old buildings have no walls of their own: their outline is solid.
      return f.walls?.length || f.ruined ? null : poly(f.poly, 'wall', 'a building');
    default:
      return null;
  }
}

const featureCache = new WeakMap<Feature[], Obstacle[]>();
function featureObstacles(features: Feature[]): Obstacle[] {
  let out = featureCache.get(features);
  if (!out) {
    out = [];
    for (const f of features) {
      if (f.t === 'fence') {
        for (let i = 1; i < f.pts.length; i++) {
          const s = [f.pts[i - 1].x, f.pts[i - 1].y, f.pts[i].x, f.pts[i].y];
          out.push({ shape: { k: 'seg', s }, level: f.stone ? 'wall' : 2, low: !f.stone, name: f.stone ? 'the town wall' : 'a fence', box: [Math.min(s[0], s[2]), Math.min(s[1], s[3]), Math.max(s[0], s[2]), Math.max(s[1], s[3])] });
        }
        continue;
      }
      const o = featureObstacle(f);
      if (o) out.push(o);
    }
    featureCache.set(features, out);
  }
  return out;
}

// --- geometry ---------------------------------------------------------------

function segsCross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number) {
  const d = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
  if (Math.abs(d) < 1e-9) return false;
  const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / d;
  const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / d;
  return t > 0.001 && t < 0.999 && u >= 0 && u <= 1;
}

/** Whether a line goes out through a side of the wall round a village (the side it comes in by doesn't stop it). */
const goesOut = ([x1, y1, x2, y2]: number[], a: Point, b: Point) => (b.x - a.x) * (y2 - y1) - (b.y - a.y) * (x2 - x1) > 0;

function segCircle(a: Point, b: Point, c: { x: number; y: number; r: number }) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((c.x - a.x) * dx + (c.y - a.y) * dy) / len2));
  return Math.hypot(a.x + dx * t - c.x, a.y + dy * t - c.y) < c.r;
}

function crosses(shape: Shape, a: Point, b: Point): boolean {
  if (shape.k === 'seg') return (shape.s.length < 5 || goesOut(shape.s, a, b)) && segsCross(a.x, a.y, b.x, b.y, shape.s[0], shape.s[1], shape.s[2], shape.s[3]);
  if (shape.k === 'circle') return segCircle(a, b, shape);
  const p = shape.pts;
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length];
    if (segsCross(a.x, a.y, b.x, b.y, p[i].x, p[i].y, q.x, q.y)) return true;
  }
  return false;
}

/** How far a point is from the shape (0 inside it). */
function distTo(shape: Shape, p: Point): number {
  const toSeg = (x1: number, y1: number, x2: number, y2: number) => {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p.x - x1) * dx + (p.y - y1) * dy) / len2));
    return Math.hypot(x1 + dx * t - p.x, y1 + dy * t - p.y);
  };
  if (shape.k === 'seg') return toSeg(shape.s[0], shape.s[1], shape.s[2], shape.s[3]);
  if (shape.k === 'circle') return Math.max(0, Math.hypot(p.x - shape.x, p.y - shape.y) - shape.r);
  if (pointInPoly(p, shape.pts)) return 0;
  let best = Infinity;
  const pts = shape.pts;
  for (let i = 0; i < pts.length; i++) {
    const q = pts[(i + 1) % pts.length];
    best = Math.min(best, toSeg(pts[i].x, pts[i].y, q.x, q.y));
  }
  return best;
}

// --- cover ------------------------------------------------------------------

const RANK = (l: CoverLevel) => (l === 'total' ? 3 : l === 5 ? 2 : l === 2 ? 1 : 0);

export interface Body {
  id: string;
  x: number;
  y: number;
  /** Up on the wall. */
  up?: number;
  name: string;
}

/**
 * The cover `target` has against an attack from `from` (or an effect spreading from that point).
 * `others` are creatures that might be in the way.
 *
 * Up on the wall round a village one shoots over it. Its battlements hide at least half of whoever
 * stands behind them: Half Cover (a wall's crenels aren't arrow slits, so not Three-Quarters). Being
 * higher up gives nothing else.
 */
export function coverBetween(
  place: (Pick<Place, 'walls' | 'features' | 'doors'> & { kind?: PlaceKind }) | null | undefined,
  doors: Record<string, DoorState> | undefined,
  from: Point & { up?: number },
  target: Point & { up?: number },
  others: Body[] = [],
): Cover {
  if (!place) return { level: 0, by: [] };
  const dx = target.x - from.x;
  const dy = target.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < 0.01) return { level: 0, by: [] };
  const px = -dy / len;
  const py = dx / len;
  const pad = 1;
  const minX = Math.min(from.x, target.x) - pad;
  const maxX = Math.max(from.x, target.x) + pad;
  const minY = Math.min(from.y, target.y) - pad;
  const maxY = Math.max(from.y, target.y) + pad;
  const inBox = (b: Obstacle['box']) => b[2] >= minX && b[0] <= maxX && b[3] >= minY && b[1] <= maxY;

  const tops = wallTops(place.features);
  const high = !!tops && !!(from.up || target.up);
  // (someone under the bridge over a gate, and someone on it or along the wall)
  if (high && (underWalk(tops, from) || underWalk(tops, target))) return { level: 'total', by: ['the wall'] };
  const segs = sightBlockers(place, doors);
  const walls: Obstacle[] = (high ? [...fromUp(segs), ...(from.up ? [] : tops.facesUp)] : segs)
    .filter((s) => Math.max(s[0], s[2]) >= minX && Math.min(s[0], s[2]) <= maxX && Math.max(s[1], s[3]) >= minY && Math.min(s[1], s[3]) <= maxY)
    .map((s) => ({ shape: { k: 'seg', s }, level: 'wall', name: 'a wall', box: [0, 0, 0, 0] }));
  const things: Obstacle[] = [
    ...featureObstacles(place.features).filter((o) => inBox(o.box) && !(high && o.low)),
    // Low walls outdoors: seen over, but half cover.
    ...(high ? [] : [...lowWalls(place)])
      .map((s): Obstacle => ({ shape: { k: 'seg', s }, level: 2, name: 'a low wall', box: [Math.min(s[0], s[2]), Math.min(s[1], s[3]), Math.max(s[0], s[2]), Math.max(s[1], s[3])] }))
      .filter((o) => inBox(o.box)),
    ...others
      .filter((o) => !!o.up === !!target.up && !!o.up === !!from.up && o.x >= minX && o.x <= maxX && o.y >= minY && o.y <= maxY)
      .map((o): Obstacle => ({ shape: { k: 'circle', x: o.x, y: o.y, r: TOKEN_RADIUS * 0.9 }, level: 2, name: o.name, box: [0, 0, 0, 0] })),
  ].filter(
    (o) =>
      // Something you stand on or are pressed right up against doesn't hide the target from you
      // (you lean over it); something the target stands on doesn't hide it either.
      distTo(o.shape, from) > TOKEN_RADIUS + 0.35 && distTo(o.shape, target) > 0.05,
  );
  // The battlements, between someone up there and an attacker below (however close under them).
  if (target.up && !from.up) for (const s of tops?.battlements ?? []) if (inBox([Math.min(s[0], s[2]), Math.min(s[1], s[3]), Math.max(s[0], s[2]), Math.max(s[1], s[3])])) things.push({ shape: { k: 'seg', s }, level: 2, name: 'the battlements', box: [0, 0, 0, 0] });

  // Where the attacker can shoot from: the middle of its space, or leaning to either side.
  const origins = [0, -0.4, 0.4]
    .map((o) => ({ x: from.x + px * o, y: from.y + py * o }))
    .filter((o, i) => i === 0 || !walls.some((w) => crosses(w.shape, from, o)));
  // The parts of the target it's aiming at, across its width.
  const aims = [-0.4, -0.2, 0, 0.2, 0.4].map((o) => ({ x: target.x + px * o, y: target.y + py * o }));

  let best: Cover | null = null;
  for (const o of origins) {
    let wallLines = 0;
    let blockedLines = 0;
    let level: 0 | 2 | 5 = 0;
    const by = new Set<string>();
    const thingLevels: { level: 2 | 5; name: string }[] = [];
    for (const a of aims) {
      const solid = walls.some((w) => crosses(w.shape, o, a)) || things.some((t) => t.level === 'wall' && crosses(t.shape, o, a));
      let worst: { level: 2 | 5; name: string } | null = null;
      if (!solid) {
        for (const t of things) {
          if (t.level === 'wall' || (worst && worst.level >= t.level)) continue;
          if (crosses(t.shape, o, a)) worst = { level: t.level, name: t.name };
        }
      }
      if (solid) wallLines++;
      if (solid || worst) blockedLines++;
      if (worst) thingLevels.push(worst);
    }
    let c: Cover;
    if (wallLines === aims.length) c = { level: 'total', by: ['a wall'] };
    else if (blockedLines < 2) c = { level: 0, by: [] };
    else {
      // A wall hiding most of the target (round a corner, at a doorway's edge) is three-quarters cover.
      if (wallLines >= 3) {
        level = 5;
        by.add('a wall');
      } else if (wallLines > 0) {
        level = 2;
        by.add('a wall');
      }
      for (const t of thingLevels) {
        if (t.level > level) {
          level = t.level;
          by.clear();
        }
        if (t.level === level) by.add(t.name);
      }
      c = { level, by: [...by] };
    }
    if (!best || RANK(c.level) < RANK(best.level)) best = c;
    if (best.level === 0) break;
  }
  return best ?? { level: 0, by: [] };
}

/** The bonus to AC and DEX saves. */
export const coverBonus = (c: Cover) => (c.level === 'total' ? 0 : c.level);
