// Villagers on their way (shared/daily.ts moves them on the map; here the screens show them
// getting there): who moved between the map as it was and as it is, and their way along the roads.

import { folkId } from '../../../../shared/daily.ts';
import { dist, type Point } from '../../../../shared/geometry.ts';
import type { Feature, Place } from '../../../../shared/places.ts';

type Figure = Extract<Feature, { t: 'furniture' }>;
export interface Walk {
  /** Where on the map they will stand (`Villager.key`); null: they go indoors. */
  key: string | null;
  f: Figure;
  path: Point[];
}

const folk = (p: Place) => p.features.filter((f): f is Figure => f.t === 'furniture' && f.kind === 'townsfolk');

/** Along the roads from a to b: straight when it is near, or when no road leads there. */
export function wayTo(place: Place, a: Point, b: Point): Point[] {
  if (dist(a, b) < 8) return [a, b];
  const nodes: Point[] = [];
  const next: number[][] = [];
  const road: number[] = [];
  const join = (i: number, j: number) => {
    next[i].push(j);
    next[j].push(i);
  };
  place.features.forEach((f, r) => {
    if (f.t !== 'road') return;
    f.pts.forEach((p, i) => {
      nodes.push(p);
      next.push([]);
      road.push(r);
      if (i) join(nodes.length - 2, nodes.length - 1);
    });
  });
  if (!nodes.length) return [a, b];
  // (where roads meet or pass close by, one can cross over)
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) if (road[i] !== road[j] && dist(nodes[i], nodes[j]) < 3) join(i, j);
  const nearest = (p: Point) => nodes.reduce((best, q, i) => (dist(p, q) < dist(p, nodes[best]) ? i : best), 0);
  const [from, to] = [nearest(a), nearest(b)];
  const far = nodes.map(() => Infinity);
  const back = nodes.map(() => -1);
  const done = nodes.map(() => false);
  far[from] = 0;
  for (;;) {
    let at = -1;
    for (let i = 0; i < nodes.length; i++) if (!done[i] && far[i] < Infinity && (at < 0 || far[i] < far[at])) at = i;
    if (at < 0 || at === to) break;
    done[at] = true;
    for (const j of next[at]) if (far[at] + dist(nodes[at], nodes[j]) < far[j]) [far[j], back[j]] = [far[at] + dist(nodes[at], nodes[j]), at];
  }
  if (far[to] === Infinity) return [a, b];
  const way: Point[] = [];
  for (let i = to; i >= 0; i = back[i]) way.unshift(nodes[i]);
  return [a, ...way, b];
}

/** Who walks from the map `before` to the map `now` (`gone`: figures brought to life since `before`). */
export function walksBetween(before: Place, now: Place, gone: Set<string>): Walk[] {
  const was = new Map(folk(before).filter((f) => !gone.has(`${f.x},${f.y}`)).map((f) => [folkId(f), f]));
  /** The door they come out of and go in at: their own, else the nearest to where they began. */
  const door = (f: Figure): Point => {
    const doors = now.entrances.filter((e) => e.kind === 'building' && !e.hidden);
    const home = f.who ?? f;
    const own = doors.find((e) => e.bid && e.bid === f.bid);
    return own ?? doors.reduce<Point>((best, e) => (dist(e, home) < dist(best, home) ? e : best), doors[0] ?? home);
  };
  const walks: Walk[] = [];
  for (const f of folk(now)) {
    const id = folkId(f);
    const old = was.get(id);
    was.delete(id);
    if (old && old.x === f.x && old.y === f.y) continue;
    walks.push({ key: `${f.x},${f.y}`, f, path: wayTo(now, old ?? door(f), f) });
  }
  for (const f of was.values()) walks.push({ key: null, f, path: wayTo(now, f, door(f)) });
  return walks;
}
