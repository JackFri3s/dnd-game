// Villagers on their way (shared/daily.ts moves them on the map; here the screens show them
// getting there): who moved between the map as it was and as it is, and their way round what
// stands in the village.

import { folkId } from '../../../../shared/daily.ts';
import { errandsAt, indoors, MINUTE, NEAR } from '../../../../shared/errands.ts';
import { dist, type Point } from '../../../../shared/geometry.ts';
import type { Feature, Place } from '../../../../shared/places.ts';
import type { Token } from '../../../../shared/protocol.ts';
import { UNDERFOOT } from '../../../../shared/solid.ts';
import { wayTo } from '../../../../shared/walk.ts';

/** A route longer than this is only begun: they fade out and turn up at the other end. */
export const FAR = 25;
const FIRST = 12;

type Figure = Extract<Feature, { t: 'furniture' }>;
/** The way to walk (null: there is none), and whether they turn up at the end after its last step. */
export interface Route {
  way: Point[] | null;
  jump: boolean;
}
export interface Walk {
  /** Who (`folkId`). */
  id: string;
  /** Where on the map they will stand (`Villager.key`); null: they go indoors. */
  key: string | null;
  f: Figure;
  from: Point;
  to: Point;
  /** They come out of a door, so nobody is there before they set off. */
  out: boolean;
  // (kept as they go, so a map that is sent again doesn't start them over)
  route?: Route;
  /** The route is being worked out. */
  asked?: boolean;
  t?: number;
  at?: Point;
  /** Which way they look. */
  look?: number;
  done?: boolean;
  /** An errand (shared/errands.ts), there and back: when they set off, on the server's clock. */
  errand?: number;
  /** A fight broke out: since when they have been fading home. */
  home?: number;
}

const folk = (p: Place) => p.features.filter((f): f is Figure => f.t === 'furniture' && f.kind === 'townsfolk');

type Rect = { x: number; y: number; w: number; h: number; a: number };
const blocks = (f: Feature): Rect | null =>
  (f.t === 'furniture' && f.kind !== 'townsfolk' && !UNDERFOOT.has(f.kind)) || f.t === 'stall' ? f : f.t === 'well' ? { x: f.x, y: f.y, w: 1.8, h: 1.8, a: 0 } : null;
const inRect = (r: Rect, p: Point) => {
  const [dx, dy, cos, sin] = [p.x - r.x, p.y - r.y, Math.cos(r.a), Math.sin(r.a)];
  return Math.abs(dx * cos + dy * sin) < r.w / 2 + 0.15 && Math.abs(dy * cos - dx * sin) < r.h / 2 + 0.15;
};
/** Its outline as walls, a little wider, so nobody brushes through a corner. */
const sides = (r: Rect): number[][] => {
  const [cos, sin] = [Math.cos(r.a), Math.sin(r.a)];
  const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [r.x + (i * (r.w + 0.3) * cos - j * (r.h + 0.3) * sin) / 2, r.y + (i * (r.w + 0.3) * sin + j * (r.h + 0.3) * cos) / 2]);
  return c.map((p, i) => [...p, ...c[(i + 1) % 4]]);
};

/**
 * A villager's way from a to b, by the game's own way of walking freely, with doors open. For
 * them furniture, stalls, carts, wells, fences and the party (`players`) are walls too, but for
 * what they stand at.
 */
export function routeFor(place: Place, from: Point, to: Point, players: Point[] = []): Route {
  // (what stands where they start or end, also on the middle of that square, is let through)
  const ends = [from, to].flatMap((p) => [p, { x: Math.floor(p.x) + 0.5, y: Math.floor(p.y) + 0.5 }]);
  const walls = [...place.walls];
  for (const { x, y } of players) {
    const r = { x, y, w: 0.9, h: 0.9, a: 0 };
    if (!ends.some((p) => inRect(r, p))) walls.push(...sides(r));
  }
  const features = place.features.filter((f) => {
    if (f.t === 'furniture' && f.kind === 'townsfolk') return false;
    if (f.t === 'fence') for (let i = 1; i < f.pts.length; i++) walls.push([f.pts[i - 1].x, f.pts[i - 1].y, f.pts[i].x, f.pts[i].y]);
    const r = blocks(f);
    if (!r) return true;
    if (ends.some((p) => inRect(r, p))) return false;
    walls.push(...sides(r));
    return true;
  });
  const doors = Object.fromEntries(features.flatMap((f) => (f.t === 'door' && f.id ? [[f.id, { open: true }]] : [])));
  const mover = { id: 'villager', kind: 'npc', name: '', x: from.x, y: from.y } as Token;
  const plan = wayTo({ board: place.size, place: { walls, features, doors }, areas: [], tokens: [mover] }, mover, to, { fight: false });
  if ('error' in plan) return { way: null, jump: true };
  const steps: Point[] = [from, ...plan.route.steps.slice(1), to];
  const long = steps.slice(1).reduce((sum, p, i) => sum + dist(steps[i], p), 0);
  if (long <= FAR) return { way: steps, jump: false };
  const way = [from];
  for (let i = 1, left = FIRST; left > 0; i++) {
    const [a, b] = [steps[i - 1], steps[i]];
    const d = dist(a, b);
    way.push(d <= left ? b : { x: a.x + ((b.x - a.x) * left) / d, y: a.y + ((b.y - a.y) * left) / d });
    left -= d;
  }
  return { way, jump: true };
}

export const lengthOf = (way: Point[]) => way.slice(1).reduce((sum, p, i) => sum + dist(way[i], p), 0);

/**
 * The errands of one minute. Who goes and where is the map's alone to say, so every screen
 * agrees; only the way they take there goes round the party.
 */
export function errandWalks(place: Place, minute: number, players: Point[]): Walk[] {
  const { count, tries } = errandsAt(place, minute);
  // (errands stay out of doors, but for stepping out of their own)
  const inOnTheWay = (way: Point[]) =>
    way.slice(1).some((b, i) => {
      const a = way[i];
      const n = Math.ceil(dist(a, b) / 0.25);
      return Array.from({ length: n + 1 }, (_, q) => ({ x: a.x + ((b.x - a.x) * q) / (n || 1), y: a.y + ((b.y - a.y) * q) / (n || 1) })).some((p) => dist(p, way[0]) > 1.2 && indoors(place, p));
    });
  const short = (r: Route) => !!r.way && !r.jump && lengthOf(r.way) <= NEAR && !inOnTheWay(r.way);
  const chosen = [];
  for (const e of tries) {
    if (chosen.length >= count) break;
    if (short(routeFor(place, e.f, e.to))) chosen.push(e);
  }
  return chosen.flatMap(({ f, to }, i) => {
    const route = routeFor(place, f, to, players);
    if (!route.way || route.jump) return [];
    return [{ id: folkId(f), key: `${f.x},${f.y}`, f, from: { x: f.x, y: f.y }, to, out: false, route, errand: minute * MINUTE + 2000 + i * 4000 }];
  });
}

/**
 * Who walks from the map `before` to the map `now` (`gone`: figures brought to life since
 * `before`). `still`: the walks of the map before, of which the unfinished ones go on.
 */
export function walksBetween(before: Place, now: Place, gone: Set<string>, still: Walk[] = []): Walk[] {
  const was = new Map(folk(before).filter((f) => !gone.has(`${f.x},${f.y}`)).map((f) => [folkId(f), f]));
  /** The door they come out of and go in at: their own, else the nearest to where they began. */
  const door = (f: Figure): Point => {
    const doors = now.entrances.filter((e) => e.kind === 'building' && !e.hidden);
    const home = f.who ?? f;
    const own = doors.find((e) => e.bid && e.bid === f.bid);
    return own ?? doors.reduce<Point>((best, e) => (dist(e, home) < dist(best, home) ? e : best), doors[0] ?? home);
  };
  const going = new Map(still.filter((w) => !w.done).map((w) => [w.id, w]));
  const walks: Walk[] = [];
  const set = (f: Figure, old: Figure | undefined, key: string | null) => {
    const id = folkId(f);
    const under = going.get(id);
    going.delete(id);
    // (someone still on the way turns from where they have got to)
    const from = under ? (under.at ?? under.from) : (old ?? door(f));
    const to = key ? f : door(f);
    walks.push({ id, key, f, from: { x: from.x, y: from.y }, to: { x: to.x, y: to.y }, out: under ? under.out && !under.at : !old });
  };
  const here = new Map(folk(now).map((f) => [folkId(f), f]));
  for (const [id, f] of here) {
    const old = was.get(id);
    was.delete(id);
    if (old && old.x === f.x && old.y === f.y) continue;
    set(f, old, `${f.x},${f.y}`);
  }
  for (const f of was.values()) set(f, f, null);
  // (those already on their way to where the map still has them, or indoors)
  for (const w of going.values()) {
    const f = here.get(w.id);
    if (w.key ? f && `${f.x},${f.y}` === w.key && !gone.has(w.key) : !f) walks.push(w);
  }
  return walks;
}
