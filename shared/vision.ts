// What the party can see: line of sight against walls and closed doors (windows
// let sight through), light and darkness, darkvision, day and night, weather,
// and the parts of a place the party has explored.
//
// The same code runs on the server (so players' screens never get monsters the
// party can't see) and on every screen (to draw the fog).

import type { Point } from './geometry.ts';
import { allWalls, doorLine, doorState, inBuilding, lowWalls, type BuildingType, type DoorState, type Feature, type Place, type PlaceKind } from './places.ts';
import { underWalk, wallTops } from './rampart.ts';
import { partOutline } from './shapes.ts';

export type TimeOfDay = 'day' | 'night';
export type Weather = 'clear' | 'rain' | 'fog' | 'snow';

/** How far anyone can see at all (map units; 1 = 5 ft). */
export const MAX_SIGHT = 60;
/** Outdoors at night, by moonlight. */
const NIGHT_SIGHT = 16;
const WEATHER_SIGHT: Record<Weather, number> = { clear: MAX_SIGHT, rain: 30, snow: 24, fog: 8 };

export type Seg = number[]; // [x1, y1, x2, y2], and a fifth number: it only stops a look going out through it (rampart.ts)
/** Somewhere to look from or at; `up`: up on the wall round a village or a town. */
type At = Point & { up?: number };

export interface Viewer {
  x: number;
  y: number;
  /** Darkvision, in feet. */
  darkvision: number;
  /** Bright light the viewer carries, in feet (dim light as far again). */
  light: number;
  /** Up on the wall: it sees over it, and is seen up there. */
  up?: number;
}

export interface LightSource {
  x: number;
  y: number;
  up?: number;
  r: number; // map units, bright + dim
}

// ---------------------------------------------------------------------------
// What blocks sight
// ---------------------------------------------------------------------------

const blockCache = new WeakMap<Feature[], { doors: string; walls: Seg[]; segs: Seg[] }>();

/**
 * Walls (with windows cut out of them, and not the low walls one sees over outdoors) and closed doors,
 * as someone on the ground sees them: the wall round a village as far as its far side, so the top
 * of it and who stands there show, and nothing behind it. From up there: `fromUp`.
 */
export function sightBlockers(place: Pick<Place, 'walls' | 'features' | 'doors'> & { kind?: PlaceKind }, doors?: Record<string, DoorState>): Seg[] {
  const states = doors ?? place.doors;
  const key = JSON.stringify(states ?? {});
  const cached = blockCache.get(place.features);
  if (cached && cached.doors === key && cached.walls === place.walls) return cached.segs;
  const windows = place.features.filter((f): f is Extract<Feature, { t: 'window' }> => f.t === 'window');
  const out: Seg[] = [];
  const low = lowWalls(place);
  const wall = wallTops(place.features);
  const round = new Set(wall?.walls);
  for (const w of allWalls(place)) if (!low.has(w) && !round.has(w)) out.push(...cutWindows(w, windows));
  if (wall) out.push(...wall.faces);
  for (const f of place.features) if (f.t === 'door' && !doorState(states, f).open) out.push(doorLine(f));
  blockCache.set(place.features, { doors: key, walls: place.walls, segs: out });
  return out;
}

/** The same for someone up on the wall: over it, in both directions (houses are higher than it). */
export const fromUp = (segs: Seg[]) => segs.filter((s) => s.length < 5);

function cutWindows(w: Seg, windows: Extract<Feature, { t: 'window' }>[]): Seg[] {
  const [x1, y1, x2, y2] = w;
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (len < 0.01) return [];
  const ux = (x2 - x1) / len;
  const uy = (y2 - y1) / len;
  const gaps: [number, number][] = [];
  for (const win of windows) {
    if (Math.abs(win.x - x1) > len + 2 && Math.abs(win.x - x2) > len + 2) continue;
    const t = (win.x - x1) * ux + (win.y - y1) * uy;
    const off = Math.abs((win.x - x1) * uy - (win.y - y1) * ux);
    if (off > 0.2 || t < -0.1 || t > len + 0.1) continue;
    gaps.push([t - win.w / 2, t + win.w / 2]);
  }
  if (!gaps.length) return [w];
  gaps.sort((a, b) => a[0] - b[0]);
  const out: Seg[] = [];
  let at = 0;
  for (const [a, b] of gaps) {
    if (a > at + 0.01) out.push([x1 + ux * at, y1 + uy * at, x1 + ux * Math.min(a, len), y1 + uy * Math.min(a, len)]);
    at = Math.max(at, b);
  }
  if (at < len - 0.01) out.push([x1 + ux * at, y1 + uy * at, x2, y2]);
  return out;
}

export const near = (segs: Seg[], o: Point, r: number) =>
  segs.filter(([x1, y1, x2, y2]) => Math.max(x1, x2) >= o.x - r && Math.min(x1, x2) <= o.x + r && Math.max(y1, y2) >= o.y - r && Math.min(y1, y2) <= o.y + r);

/** Distance along a ray from o (direction dx, dy) to a segment, or Infinity. */
function rayHit(o: Point, dx: number, dy: number, [x1, y1, x2, y2, out]: Seg) {
  const sx = x2 - x1;
  const sy = y2 - y1;
  const den = dx * sy - dy * sx;
  if (Math.abs(den) < 1e-12 || (out && den < 0)) return Infinity;
  const t = ((x1 - o.x) * sy - (y1 - o.y) * sx) / den;
  const u = ((x1 - o.x) * dy - (y1 - o.y) * dx) / den;
  return t > 1e-6 && u >= -1e-9 && u <= 1 + 1e-9 ? t : Infinity;
}

/** How far a point is from a segment (the nearest any ray from it can hit the segment). */
function segDistance(o: Point, [x1, y1, x2, y2]: Seg) {
  const sx = x2 - x1;
  const sy = y2 - y1;
  const len2 = sx * sx + sy * sy;
  const k = len2 ? Math.max(0, Math.min(1, ((o.x - x1) * sx + (o.y - y1) * sy) / len2)) : 0;
  return Math.hypot(x1 + sx * k - o.x, y1 + sy * k - o.y);
}

/** The area seen from `o` out to `radius`, as a polygon. */
export function visibility(o: Point, segs: Seg[], radius: number): Point[] {
  const close = near(segs, o, radius);
  const angles: number[] = [];
  for (let k = 0; k < 64; k++) angles.push((k / 64) * Math.PI * 2 - Math.PI);
  for (const [x1, y1, x2, y2] of close)
    for (const [x, y] of [
      [x1, y1],
      [x2, y2],
    ]) {
      if (Math.hypot(x - o.x, y - o.y) > radius * 1.5) continue;
      const a = Math.atan2(y - o.y, x - o.x);
      angles.push(a - 1e-4, a, a + 1e-4);
    }
  angles.sort((a, b) => a - b);
  // The walls nearest first: a ray stops looking once the next wall is further than what it hit
  // (the same answer as trying them all, much sooner in a village full of walls).
  const order = close.map((s) => ({ s, d: segDistance(o, s) })).sort((a, b) => a.d - b.d);
  const out: Point[] = [];
  let last = NaN;
  for (const a of angles) {
    if (a - last < 1e-7) continue;
    last = a;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    let t = radius;
    for (const { s, d } of order) {
      if (d - 1e-9 >= t) break;
      t = Math.min(t, rayHit(o, dx, dy, s));
    }
    out.push({ x: Math.round((o.x + dx * t) * 100) / 100, y: Math.round((o.y + dy * t) * 100) / 100 });
  }
  return out;
}

/** Whether nothing blocks the line from a to b. */
export function lineOfSight(segs: Seg[], a: Point, b: Point): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return true;
  for (const s of segs) {
    if (Math.max(s[0], s[2]) < Math.min(a.x, b.x) || Math.min(s[0], s[2]) > Math.max(a.x, b.x) || Math.max(s[1], s[3]) < Math.min(a.y, b.y) || Math.min(s[1], s[3]) > Math.max(a.y, b.y)) continue;
    if (rayHit(a, dx / len, dy / len, s) < len - 1e-6) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Light and darkness
// ---------------------------------------------------------------------------

/** Caves and dungeons are dark; buildings are dark at night; outside is light by day. */
export function alwaysDark(place: Pick<Place, 'kind'>) {
  return place.kind === 'cave' || place.kind === 'dungeon';
}

/** Furniture that gives light: fires and candles. Radius in map units (bright + dim). */
const FURNITURE_LIGHT: Record<string, number> = { hearth: 8, forge: 8, oven: 4, altar: 3, 'candle stand': 3, lantern: 4, brazier: 8, campfire: 8, sconce: 8 };

export function lightsOf(place: Pick<Place, 'features'>, carried: { x: number; y: number; light?: number; up?: number }[]): LightSource[] {
  const out: LightSource[] = [];
  for (const f of place.features) if (f.t === 'furniture' && FURNITURE_LIGHT[f.kind]) out.push({ x: f.x, y: f.y, r: FURNITURE_LIGHT[f.kind] });
  for (const t of carried) if (t.light && t.light > 0) out.push({ x: t.x, y: t.y, r: (t.light * 2) / 5, ...(t.up ? { up: t.up } : {}) });
  return out;
}

/**
 * Buildings kept lit at night by lamps and candles: an inn's common room is open late,
 * a temple's candles burn, a keep has its watch. (Houses, shops and the rest are dark
 * at night but for their fires.)
 */
const LIT_AT_NIGHT = new Set<BuildingType>(['inn', 'temple', 'keep']);

export function litAtNight(b: Pick<Extract<Feature, { t: 'building' }>, 'type' | 'ruined'>) {
  return LIT_AT_NIGHT.has(b.type) && !b.ruined;
}

/** Whether a point is under a roof: inside one of the (unruined) buildings drawn on the map, or only the ones `which` picks. */
function underRoof(place: Pick<Place, 'features'>, which: (b: Extract<Feature, { t: 'building' }>) => boolean = () => true): (p: Point) => boolean {
  const buildings = place.features
    .filter((f): f is Extract<Feature, { t: 'building' }> => f.t === 'building' && !f.ruined && !!f.parts?.length && which(f))
    .map((b) => {
      const xs = b.poly.map((q) => q.x);
      const ys = b.poly.map((q) => q.y);
      return { b, x0: Math.min(...xs) - 3, x1: Math.max(...xs) + 3, y0: Math.min(...ys) - 3, y1: Math.max(...ys) + 3 };
    });
  if (!buildings.length) return () => false;
  return (p) => buildings.some((e) => p.x >= e.x0 && p.x <= e.x1 && p.y >= e.y0 && p.y <= e.y1 && inBuilding(e.b, p));
}

/** Where it's dark (before lights and darkvision): building insides at night (but the lit ones), everything underground. */
export function darkness(place: Pick<Place, 'kind' | 'features'>, time: TimeOfDay): (p: Point) => boolean {
  if (alwaysDark(place)) return () => true;
  if (time === 'day') return () => false;
  if (place.kind === 'building') {
    // A building's own map: the building is the first thing on it.
    const main = place.features.find((f): f is Extract<Feature, { t: 'building' }> => f.t === 'building');
    return main && litAtNight(main) ? () => false : () => true;
  }
  return underRoof(place, (b) => !litAtNight(b));
}

/** How far a viewer can see in the open, with this weather and time of day. */
function sightRange(time: TimeOfDay, weather: Weather) {
  return Math.min(WEATHER_SIGHT[weather], time === 'night' ? NIGHT_SIGHT : MAX_SIGHT);
}

export interface Sight {
  /** What each viewer's eyes reach (before light). */
  polys: Point[][];
  /** How far one sees in the open (outdoors: time of day and weather), or null indoors. */
  range: number | null;
  /** Whether the point can be seen by anyone. */
  sees(p: At): boolean;
  /**
   * Why nobody sees the point (null if someone does): a wall or closed door is in the
   * way, it's dark there, or it's too far (in this weather, at night). For the DM.
   */
  why(p: At): Unseen | null;
}

export type Unseen = 'wall' | 'dark' | 'far';

/**
 * What a group of viewers sees, all things considered. `sees` answers for single
 * points (tokens, explored cells); the polygons are for drawing.
 */
export function sightOf(
  place: Pick<Place, 'kind' | 'walls' | 'features' | 'doors'>,
  viewers: Viewer[],
  time: TimeOfDay,
  weather: Weather,
  doors?: Record<string, DoorState>,
  /** Others carrying light (a monster's torch can be seen from afar). */
  carried: { x: number; y: number; light?: number; up?: number }[] = [],
): Sight {
  const segs = sightBlockers(place, doors);
  const wall = wallTops(place.features);
  const over = wall ? fromUp(segs) : segs;
  // (from the ground to someone up there: the gates are filled too, one stands on the bridge over them)
  const toUp = wall ? [...over, ...wall.facesUp] : segs;
  const under = (p: At) => !!wall && underWalk(wall, p);
  /** What stands between two points, by who is up on the wall. */
  const clear = (from: At & { segs: Seg[]; segsUp: Seg[] }, p: At) => {
    if (!wall || !from.up === !p.up) return lineOfSight(from.segs, from, p);
    // (the bridge over a gate hides who is under it from who is up there, and the other way round)
    return !under(from) && !under(p) && lineOfSight(from.up ? from.segs : from.segsUp, from, p);
  };
  const outdoor = place.kind === 'village' || place.kind === 'wild' || place.kind === 'blank';
  const range = outdoor ? sightRange(time, weather) : MAX_SIGHT;
  const dark = darkness(place, time);
  // Under a roof the weather and the moonlight don't limit sight: in a lit inn one sees across the room.
  const indoors = outdoor ? underRoof(place) : () => true;
  const eyes = viewers.map((v) => {
    // Lit places can be seen from afar (a campfire at night), so walls as far as anyone can see count.
    const own = near(v.up ? over : segs, v, MAX_SIGHT + 1);
    return { v, reach: MAX_SIGHT, segs: own, at: { ...v, segs: own, segsUp: wall ? near(toUp, v, MAX_SIGHT + 1) : own } };
  });
  const lights = lightsOf(place, [...viewers, ...carried])
    .filter((l) => eyes.some((e) => Math.hypot(l.x - e.v.x, l.y - e.v.y) < e.reach + l.r))
    .map((l) => ({ ...l, segs: near(l.up ? over : segs, l, l.r + 1), segsUp: wall ? near(toUp, l, l.r + 1) : [] }));
  const polys = eyes.map((e) => visibility(e.v, e.segs, MAX_SIGHT));
  const lit = (p: At) => lights.some((l) => Math.hypot(p.x - l.x, p.y - l.y) <= l.r && clear(l, p));
  const sees = (p: At) =>
    eyes.some(({ v, reach, at }) => {
      const d = Math.hypot(p.x - v.x, p.y - v.y);
      if (d > reach || !clear(at, p)) return false;
      if (d <= v.darkvision / 5 || d <= 1.5) return true;
      if (!dark(p) && (d <= range || (indoors(v) && indoors(p)))) return true;
      return lit(p);
    });
  return {
    polys,
    range: outdoor ? range : null,
    sees,
    why(p: At) {
      if (!viewers.length || sees(p)) return null;
      const inView = eyes.some(({ v, reach, at }) => Math.hypot(p.x - v.x, p.y - v.y) <= reach && clear(at, p));
      if (!inView) return eyes.some(({ v, reach }) => Math.hypot(p.x - v.x, p.y - v.y) <= reach) ? 'wall' : 'far';
      return dark(p) ? 'dark' : 'far';
    },
  };
}

// ---------------------------------------------------------------------------
// Roofs outdoors. A building's walls hide its inside, but standing outside you
// still see the building: its roof shows wherever its outside is in view. (Only
// for drawing the fog: what's inside stays hidden, `sees` is unchanged.)
// ---------------------------------------------------------------------------

type Building = Extract<Feature, { t: 'building' }>;

/** Points just outside a building's walls, about one unit apart (kept with the building). */
function aroundBuilding(b: Building): Point[] {
  let points = around.get(b);
  if (!points) around.set(b, (points = pointsAround(b)));
  return points;
}
const around = new WeakMap<Building, Point[]>();

function pointsAround(b: Building): Point[] {
  const out: Point[] = [];
  const along = (ring: Point[], c: Point) => {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const z = ring[(i + 1) % ring.length];
      const n = Math.max(1, Math.round(Math.hypot(z.x - a.x, z.y - a.y)));
      for (let k = 0; k < n; k++) {
        const p = { x: a.x + ((z.x - a.x) * (k + 0.5)) / n, y: a.y + ((z.y - a.y) * (k + 0.5)) / n };
        // Step outwards, away from the middle of the piece.
        const d = Math.hypot(p.x - c.x, p.y - c.y) || 1;
        out.push({ x: p.x + ((p.x - c.x) / d) * 0.45, y: p.y + ((p.y - c.y) / d) * 0.45 });
      }
    }
  };
  if (!b.parts?.length) {
    const c = b.poly.reduce((s, p) => ({ x: s.x + p.x / b.poly.length, y: s.y + p.y / b.poly.length }), { x: 0, y: 0 });
    along(b.poly, c);
  } else
    for (const part of b.parts) {
      const c = { x: part.x, y: part.y };
      if (part.round) {
        const r = part.w / 2;
        const n = Math.max(8, Math.round(r * 6));
        along(Array.from({ length: n }, (_, k) => ({ x: c.x + Math.cos((k / n) * Math.PI * 2) * r, y: c.y + Math.sin((k / n) * Math.PI * 2) * r })), c);
        continue;
      }
      along(partOutline(part), c);
    }
  // Points that fall inside another piece of the same building aren't outside.
  return out.filter((p) => !inBuilding(b, p));
}

/** Buildings with roofs on an outdoor map (ruins have none). */
export function roofedBuildings(place: Pick<Place, 'kind' | 'features'>): Building[] {
  if (place.kind !== 'village' && place.kind !== 'wild' && place.kind !== 'blank') return [];
  return place.features.filter((f): f is Building => f.t === 'building' && !f.ruined);
}

/** The buildings whose roofs the viewers see now: some of the ground right outside them is in view. */
export function seenRoofs(buildings: Building[], sight: Sight, viewers: Point[]): Building[] {
  return buildings.filter((b) => {
    const around = aroundBuilding(b);
    // Far from everyone: skip without looking at each point.
    if (!viewers.some((v) => around.some((p) => Math.hypot(p.x - v.x, p.y - v.y) <= MAX_SIGHT))) return false;
    return around.some((p) => sight.sees(p));
  });
}

/** The buildings whose roofs the party has seen before: ground right outside them is explored. */
export function knownRoofs(buildings: Building[], explored: Record<string, string> | undefined): Building[] {
  if (!explored) return [];
  const known = exploredIn(explored);
  // Explored cells are 2 units wide: the ones touching the wall count too.
  const near = (p: Point) => [-1, 0, 1].some((dy) => [-1, 0, 1].some((dx) => known({ x: p.x + dx * CELL, y: p.y + dy * CELL })));
  return buildings.filter((b) => aroundBuilding(b).some(near));
}

// ---------------------------------------------------------------------------
// Explored: what the party has seen before, in cells of 2 × 2 units,
// kept in regions of 32 × 32 cells (base64 bitmaps).
// ---------------------------------------------------------------------------

export const CELL = 2;
export const REGION = 32;

/** Whether a point was explored (what is explored now: ask again after a change). */
export function exploredIn(explored: Record<string, string>): (p: Point) => boolean {
  const regions = new Map<string, Uint8Array | null>();
  return (p) => {
    const cx = Math.floor(p.x / CELL);
    const cy = Math.floor(p.y / CELL);
    if (cx < 0 || cy < 0) return false;
    const key = `${Math.floor(cx / REGION)},${Math.floor(cy / REGION)}`;
    if (!regions.has(key)) regions.set(key, explored[key] ? fromB64(explored[key]) : null);
    const bits = regions.get(key);
    return !!bits && exploredBit(bits, (cy % REGION) * REGION + (cx % REGION));
  };
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function toB64(bytes: Uint8Array) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
  }
  return s;
}
export function fromB64(s: string): Uint8Array {
  const out = new Uint8Array((REGION * REGION) / 8);
  for (let i = 0, j = 0; i < s.length && j < out.length; i += 4) {
    const n = (B64.indexOf(s[i]) << 18) | (B64.indexOf(s[i + 1]) << 12) | (B64.indexOf(s[i + 2]) << 6) | B64.indexOf(s[i + 3]);
    out[j++] = (n >> 16) & 255;
    if (j < out.length) out[j++] = (n >> 8) & 255;
    if (j < out.length) out[j++] = n & 255;
  }
  return out;
}

export const middle = (cx: number, cy: number): Point => ({ x: (cx + 0.5) * CELL, y: (cy + 0.5) * CELL });

/**
 * The two sides of a cell whose middle lies right on a wall or door: a spot just off it on each,
 * and the next cell that way (`open`: with nothing in between). Null for every other cell.
 */
function sidesOf(m: Point, segs: Seg[]) {
  const wall = segs.find((s) => segDistance(m, s) < 0.05);
  if (!wall) return null;
  const [x1, y1, x2, y2] = wall;
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  return [1, -1]
    .map((way) => ({ x: ((y1 - y2) / len) * way, y: ((x2 - x1) / len) * way }))
    .map((n) => {
      const eye = { x: m.x + n.x * 0.1, y: m.y + n.y * 0.1 };
      const next = { cx: Math.floor(m.x / CELL) + Math.round(n.x), cy: Math.floor(m.y / CELL) + Math.round(n.y) };
      const to = middle(next.cx, next.cy);
      // (just short of its middle: that may lie on a wall as well)
      return { eye, next, to, open: lineOfSight(segs, eye, { x: eye.x + (to.x - eye.x) * 0.98, y: eye.y + (to.y - eye.y) * 0.98 }) };
    })
    .filter(({ eye }) => segs.every((s) => segDistance(eye, s) > 0.05));
}

/**
 * From where an explored cell was looked at: its middle. When that lies on a wall, the bit alone
 * doesn't tell which side of the wall was seen: a side counts when the next cell that way is
 * explored too, or when a second wall is so near (a very narrow passage) that there is none.
 */
export function exploredFrom(cx: number, cy: number, segs: Seg[], isSet: (cx: number, cy: number) => boolean): Point[] {
  const m = middle(cx, cy);
  const sides = sidesOf(m, segs);
  return sides ? sides.filter((s) => !s.open || isSet(s.next.cx, s.next.cy)).map((s) => s.eye) : [m];
}

/**
 * Marks what the viewers see now as explored. Returns whether anything new was seen. `segs` are
 * the walls: a cell with its middle right on one is left out when the next cell on the side it's
 * seen from tells it all, or a room on either side of a passage would give the passage away.
 */
export function markExplored(explored: Record<string, string>, sight: Sight, viewers: Viewer[], reach: number, segs: Seg[] = []): boolean {
  let changed = false;
  const regions = new Map<string, Uint8Array>();
  for (const v of viewers) {
    const r = Math.min(reach, MAX_SIGHT);
    const walls = near(segs, v, r + CELL * 2);
    for (let cy = Math.floor((v.y - r) / CELL); cy <= Math.floor((v.y + r) / CELL); cy++) {
      const y = middle(0, cy).y;
      const row = walls.filter((s) => Math.max(s[1], s[3]) >= y - CELL * 2 && Math.min(s[1], s[3]) <= y + CELL * 2);
      for (let cx = Math.floor((v.x - r) / CELL); cx <= Math.floor((v.x + r) / CELL); cx++) {
        if (cx < 0 || cy < 0) continue;
        const p = middle(cx, cy);
        if (Math.hypot(p.x - v.x, p.y - v.y) > r) continue;
        const key = `${Math.floor(cx / REGION)},${Math.floor(cy / REGION)}`;
        let bits = regions.get(key);
        if (!bits) {
          bits = explored[key] ? fromB64(explored[key]) : new Uint8Array((REGION * REGION) / 8);
          regions.set(key, bits);
        }
        const i = (cy % REGION) * REGION + (cx % REGION);
        if (bits[i >> 3] & (1 << (i & 7))) continue;
        if (!sight.sees(p)) continue;
        const close = near(row, p, CELL * 2);
        const sides = sidesOf(p, close);
        if (sides?.length && !sides.some((s) => (!s.open || close.some((w) => segDistance(s.to, w) < 0.05)) && sight.sees(s.eye))) continue;
        bits[i >> 3] |= 1 << (i & 7);
        changed = true;
      }
    }
  }
  if (changed) for (const [key, bits] of regions) explored[key] = toB64(bits);
  return changed;
}

/** What was explored, with the map moved by (dx, dy) (whole cells); what falls off the map is forgotten. */
export function shiftExplored(explored: Record<string, string>, dx: number, dy: number): Record<string, string> {
  const out: Record<string, Uint8Array> = {};
  const sx = Math.round(dx / CELL);
  const sy = Math.round(dy / CELL);
  for (const [key, b64] of Object.entries(explored)) {
    const [rx, ry] = key.split(',').map(Number);
    if (!Number.isInteger(rx) || !Number.isInteger(ry)) continue;
    const bits = fromB64(b64);
    for (let i = 0; i < REGION * REGION; i++) {
      if (!exploredBit(bits, i)) continue;
      const cx = rx * REGION + (i % REGION) + sx;
      const cy = ry * REGION + Math.floor(i / REGION) + sy;
      if (cx < 0 || cy < 0) continue;
      const k = `${Math.floor(cx / REGION)},${Math.floor(cy / REGION)}`;
      const j = (cy % REGION) * REGION + (cx % REGION);
      (out[k] ??= new Uint8Array((REGION * REGION) / 8))[j >> 3] |= 1 << (j & 7);
    }
  }
  return Object.fromEntries(Object.entries(out).map(([k, bits]) => [k, toB64(bits)]));
}

/** Whether a cell of an explored bitmap is set. */
export function exploredBit(bits: Uint8Array, i: number) {
  return !!(bits[i >> 3] & (1 << (i & 7)));
}
