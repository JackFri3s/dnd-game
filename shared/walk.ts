// Outside a fight nobody stands on squares: a creature may stand anywhere its body fits, and
// walks there by a smooth way round corners, furniture and people. In a fight the squares count
// (grid.ts, movement.ts). The way is found over the squares first (quick, and it knows doors,
// stairs and the wall round a town) and then pulled straight wherever there is room to walk.

import { type Point, dist } from './geometry.ts';
import { type Step, snapToSquare, spanOf, stepBlocked, tooClose } from './grid.ts';
import { type MovePlan, type MoveWorld, planMove, squareWay } from './movement.ts';
import { crossesWall, doorState, type Feature, type Place } from './places.ts';
import type { Token } from './protocol.ts';
import { heightAt, inRampart } from './rampart.ts';
import { SPIRITUAL_WEAPON, sameSide } from './spells.ts';
import { deepWater, difficultSquare } from './terrain.ts';

/** Half as wide as a creature is in the shoulders (map units): what has to fit past walls and people. */
const bodyOf = (span: number) => (span < 1 ? 0.2 : span * 0.36);

/** People keep a little further from each other than from a wall. */
const ELBOWS = 1.15;

/** Furniture one stands or sits on, or steps over: it is in nobody's way. */
const UNDERFOOT = new Set([
  'chair', 'stool', 'bench', 'armchair', 'pew', 'throne', 'bedroll', 'circle', 'nest', 'grate', 'planks', 'cobweb', 'sconce', 'beam',
  'bones', 'skeleton', 'body', 'rubble', 'candles', 'clothes line', 'sign', 'hay', 'chicken', 'cat', 'dog', 'fungus', 'tools',
]);

interface Solid {
  x: number;
  y: number;
  w: number;
  h: number;
  a: number;
  /** A person or a pillar: round. */
  round?: boolean;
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
    if (f.t === 'furniture' && f.kind === 'townsfolk') s = { x: f.x, y: f.y, w: 0.6, h: 0.6, a: 0, round: true };
    else if ((f.t === 'furniture' && !UNDERFOOT.has(f.kind)) || f.t === 'stall') s = { x: f.x, y: f.y, w: f.w, h: f.h, a: f.a };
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
function inFurniture(features: Feature[], p: Point, r: number): boolean {
  return !!solids(features).get(cellKey(p.x, p.y))?.some((s) => {
    const [dx, dy] = [p.x - s.x, p.y - s.y];
    if (s.round) return Math.hypot(dx, dy) < s.w / 2 + r;
    const [cos, sin] = [Math.cos(s.a), Math.sin(s.a)];
    // (a table's edge may be leaned over a little)
    const ox = Math.abs(dx * cos + dy * sin) - s.w / 2;
    const oy = Math.abs(dy * cos - dx * sin) - s.h / 2;
    return Math.hypot(Math.max(0, ox), Math.max(0, oy)) < r * 0.6 && (ox < r * 0.6 && oy < r * 0.6);
  });
}

type Around = Pick<Place, 'walls' | 'features' | 'doors'> | null | undefined;

/** Whether a body fits at `p` as far as the place goes: not in a wall, a closed door, furniture or deep water. */
export function placeFits(place: Around, p: Point, span = 1): boolean {
  if (!place) return true;
  const r = bodyOf(span);
  return !inRampart(place.features, p) && !tooClose(place, p, p, r) && !inFurniture(place.features, p, r) && !deepWater(place)(p);
}

/** Whether two creatures stand in each other. */
const bump = (a: Step, ra: number, b: Step, rb: number) => !!a.up === !!b.up && Math.hypot(a.x - b.x, a.y - b.y) < (ra + rb) * ELBOWS;

interface Bodies {
  at: Step;
  r: number;
}
const bodiesOf = (tokens: Token[], except?: string): Bodies[] =>
  tokens.filter((t) => t.id !== except && !t.left && t.summon?.spell !== SPIRITUAL_WEAPON).map((t) => ({ at: t, r: bodyOf(spanOf(t) || 1) }));

/**
 * The nearest point to `to` (at most `far` away) where a creature fits, or null. Never on the
 * other side of a wall from `to`. `ok`: more it has to meet.
 */
export function spotNear(w: Pick<MoveWorld, 'board' | 'tokens'> & { place?: Around }, to: Step, span: number, except?: string, far = 1.2, ok?: (p: Point) => boolean): Step | null {
  const r = bodyOf(span);
  const bodies = bodiesOf(w.tokens, except);
  const place = w.place ?? undefined;
  const good = (p: Point) =>
    p.x >= r && p.y >= r && p.x <= w.board.w - r && p.y <= w.board.h - r && !bodies.some((b) => bump({ ...p, up: to.up }, r, b.at, b.r)) && placeFits(place, p, span) && (!ok || ok(p)) && !crossesNear(place, to, p);
  if (good(to)) return { x: to.x, y: to.y };
  for (let d = 0.12; d <= far; d += d < 1.5 ? 0.12 : 0.3) {
    const n = Math.max(8, Math.round(d * 20));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const p = { x: to.x + Math.cos(a) * d, y: to.y + Math.sin(a) * d };
      if (good(p)) return p;
    }
  }
  return null;
}
const crossesNear = (place: Around, a: Point, b: Point) => !!place && dist(a, b) > 1e-6 && !!stepBlocked(place, a, b);

/** Where a creature is put down by the game: as near as it fits, further off if it must be. */
export function putDown(w: Parameters<typeof spotNear>[0], at: Step, span: number, except?: string, ok?: (p: Point) => boolean): Step {
  return spotNear(w, at, span, except, 10, ok) ?? { x: at.x, y: at.y };
}

/** Whether a body can walk straight from a to b. `slow`: ground it would rather walk round. */
function clear(w: MoveWorld, bodies: Bodies[], a: Step, b: Step, r: number, slow: ((p: Point) => boolean) | null): boolean {
  const place = w.place;
  const len = dist(a, b);
  const n = Math.max(1, Math.ceil(len / 0.3));
  if (place && (stepBlocked(place, a, b) || tooClose(place, a, b, r))) return false;
  const deep = place && deepWater(place);
  for (let i = 1; i <= n; i++) {
    const p = { x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n };
    if (bodies.some((o) => !o.at.up && Math.hypot(o.at.x - p.x, o.at.y - p.y) < o.r + r * 0.7)) return false;
    if (place && i < n && inFurniture(place.features, p, r)) return false;
    if (deep?.(p) || (i < n && slow?.(p))) return false;
  }
  return true;
}

/**
 * The way for a creature that walks freely. `dm`: it may be put anywhere (through walls too);
 * only bodies never stand in each other. `squares` is the length of the way, in squares.
 */
function freeWay(w: MoveWorld, mover: Token, to: Point, dm = false): MovePlan {
  const span = spanOf(mover) || 1;
  const features = w.place?.features;
  // Up on a wall, or on the way up or down: the walk along the top is one square wide.
  const high = heightAt(features, snapToSquare(to, span, w.board), !!mover.up, span);
  if (mover.up || high) return planMove(w, mover, to, dm);
  const r = bodyOf(span);
  const here = { x: mover.x, y: mover.y };
  const world = dm ? { ...w, place: null } : w;
  const end = spotNear(world, to, span, mover.id);
  if (!end) {
    const who = w.tokens.find((t) => t.id !== mover.id && !t.left && !t.up && bump(to, r, t, bodyOf(spanOf(t) || 1)));
    const what = w.place && stepBlocked(w.place, here, to);
    return { error: who ? `${who.hidden ? 'Someone' : who.name} is in the way.` : what === 'door' ? 'A closed door is in the way.' : what ? 'A wall is in the way.' : 'There is no room to stand there.', to };
  }
  const bodies = bodiesOf(w.tokens, mover.id);
  const straight = { route: { steps: [here, end], squares: dist(here, end) }, to: end };
  const rough = difficultSquare(w.place, w.areas, w.tokens);
  if (clear(w, bodies, here, end, r, rough)) return straight;
  // Over the squares, going round people and furniture where that is not much longer.
  const deep = w.place && deepWater(w.place);
  const inTheWay = (p: Point) => !!features && (inFurniture(features, p, 0.3) || !!deep?.(p));
  const found = squareWay({ ...w, loose: true }, mover, end, inTheWay);
  if (!found) {
    if (dm) return straight;
    // Shut doors on the way: with them open, could it go?
    const doors = Object.fromEntries((features ?? []).flatMap((f) => (f.t === 'door' && f.id && !doorState(w.place?.doors, f).open ? [[f.id, { open: true }]] : [])));
    if (Object.keys(doors).length && squareWay({ ...w, place: { ...w.place!, doors: { ...w.place!.doors, ...doors } }, tokens: [] }, mover, end)) return { error: 'A closed door is in the way.', to: end };
    const foe = w.tokens.find((t) => t.id !== mover.id && !t.left && !sameSide(mover, t) && dist(t, end) < 2);
    return { error: foe && !crossesWall(w.place ?? undefined, mover, end) ? `${foe.hidden ? 'Someone' : foe.name} is in the way.` : crossesWall(w.place ?? undefined, mover, end) ? 'A wall is in the way.' : 'There is no way through from here.', to: end };
  }
  const steps = pull([here, ...found.slice(1, -1), end], (a, b, i) => clear(w, bodies, a, b, i ? r : Math.min(r, 0.1), rough));
  return { route: { steps, squares: steps.slice(1).reduce((s, p, i) => s + dist(steps[i], p), 0) }, to: end };
}

/** Straightens a way over the squares: every stretch that can be walked in one line becomes one. */
function pull(steps: Step[], open: (a: Step, b: Step, i: number) => boolean): Step[] {
  const out = [steps[0]];
  let i = 0;
  while (i < steps.length - 1) {
    let best = i + 1;
    // (a miss or two on the way needn't be the end of it)
    for (let j = i + 2, missed = 0; j < steps.length && missed < 3; j++) {
      if (!steps[i].up && !steps[j].up && open(steps[i], steps[j], i)) {
        best = j;
        missed = 0;
      } else missed++;
    }
    out.push(steps[best]);
    i = best;
  }
  return out;
}

/** The way of a creature as the game stands: by squares in a fight, freely outside one. */
export const wayTo = (w: MoveWorld, mover: Token, to: Point, how: { dm?: boolean; fight: boolean }): MovePlan => (how.fight ? planMove(w, mover, to, how.dm) : freeWay(w, mover, to, how.dm));
