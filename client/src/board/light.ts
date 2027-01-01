// The light of the time of day over the map (drawn by PixiJS over the tiles, under the tokens):
// the whole map is tinted by the hour (multiplied: warm in the morning, white at midday, rosy in
// the evening, blue at night), and at dusk and night fires glow and windows and open doors throw
// sharp fans of warm light onto the ground outside (added). Worked out from the place, so every screen shows the
// same. Caves, dungeons and building insides keep their own look (the fog makes them dark).

import type { Feature, Place } from '../../../shared/places.ts';
import { inBuilding } from '../../../shared/places.ts';
import { outerDoors } from '../map/art.ts';
import { climateOf } from '../map/climate.ts';
import { livedIn } from '../map/lived.ts';
import { partShape, partsOf } from '../map/houses.ts';
import { wallFires } from '../map/rampart.ts';
import { alwaysDark, lightsOf, litAtNight, type TimeOfDay } from '../../../shared/vision.ts';
import type { Daylight } from '../../../shared/protocol.ts';

type Building = Extract<Feature, { t: 'building' }>;

/**
 * The look of an hour (the numbers of the approved test scene): the tint, how much the lamps are
 * lit (0..1), washes laid over everything, where shadows fall and how dark, the colour grade
 * of the map's tiles, a warm glow from the sun's side and the darkening at the screen's edges.
 */
export interface Hour {
  name: 'morning' | 'midday' | 'evening' | 'night';
  /** Multiplied over the map (0xRRGGBB); white changes nothing. */
  ambient: number;
  /** Fires and windows: 0 off, 1 fully lit. */
  lamps: number;
  /** Colours laid over everything at low strength (soft light or screen), for the evening's glow. */
  wash: { color: number; alpha: number; blend: 'soft-light' | 'screen' }[];
  /** Where shadows fall (map units of shadow per unit of height), how dark, and their colour. */
  shadow: { dx: number; dy: number; alpha: number; color: string };
  /**
   * The colour grade, as CSS filters (saturate, contrast, brightness), and a gain per channel
   * (r, g, b): the evening's warm soft-light wash, which a multiplied tint can't give.
   */
  grade: Grade;
  /** Warm light washing in from the sun's side: direction (from the middle), colour, strength. */
  sunGlow: { dx: number; dy: number; color: number; alpha: number } | null;
  /** The darkening at the screen's edges: colour and strength. */
  vignette: { color: number; alpha: number };
}

export interface Grade {
  saturate: number;
  contrast: number;
  brightness: number;
  gain: [number, number, number];
}

const shadowOf = (dir: [number, number], len: number, alpha: number, rgb: [number, number, number]) => ({ dx: dir[0] * len, dy: dir[1] * len, alpha, color: `rgb(${rgb.join(',')})` });
const rgbHex = (r: number, g: number, b: number) => (r << 16) | (g << 8) | b;

export const HOURS: Record<Hour['name'], Hour> = {
  morning: {
    name: 'morning',
    ambient: rgbHex(255, 226, 192),
    lamps: 0.15,
    wash: [],
    shadow: shadowOf([-1.0, 0.42], 1.3, 0.5, [52, 62, 98]),
    grade: { saturate: 1.12, contrast: 1.04, brightness: 1.06, gain: [1, 1, 1] },
    sunGlow: { dx: 1.0, dy: -0.2, color: rgbHex(255, 214, 150), alpha: 0.16 },
    vignette: { color: rgbHex(20, 14, 8), alpha: 0.22 },
  },
  midday: {
    name: 'midday',
    ambient: rgbHex(255, 252, 244),
    lamps: 0,
    wash: [],
    shadow: shadowOf([0.5, -0.36], 0.5, 0.55, [48, 56, 86]),
    grade: { saturate: 1.12, contrast: 1.06, brightness: 1.1, gain: [1, 1, 1] },
    sunGlow: null,
    vignette: { color: rgbHex(20, 14, 8), alpha: 0.22 },
  },
  evening: {
    name: 'evening',
    ambient: rgbHex(255, 230, 214),
    lamps: 0.6,
    wash: [
      { color: rgbHex(255, 150, 128), alpha: 0.13, blend: 'soft-light' },
      { color: rgbHex(40, 44, 110), alpha: 0.12, blend: 'screen' },
    ],
    shadow: shadowOf([1.0, 0.34], 1.6, 0.5, [70, 68, 140]),
    grade: { saturate: 1.24, contrast: 1.05, brightness: 1.06, gain: [1.14, 1.03, 0.98] },
    sunGlow: { dx: -1.0, dy: -0.25, color: rgbHex(255, 156, 104), alpha: 0.3 },
    vignette: { color: rgbHex(46, 24, 70), alpha: 0.22 },
  },
  night: {
    name: 'night',
    ambient: rgbHex(74, 92, 146),
    lamps: 1,
    wash: [],
    shadow: shadowOf([0.4, 0.5], 0.5, 0.28, [20, 26, 50]),
    grade: { saturate: 0.72, contrast: 1.08, brightness: 1.0, gain: [1, 1, 1] },
    sunGlow: null,
    vignette: { color: rgbHex(20, 14, 8), alpha: 0.45 },
  },
};

/** Where the sun is (a unit vector on the map, from the ground towards it): opposite the shadows. */
export function sunOf(hour: Hour): { x: number; y: number } {
  const l = Math.hypot(hour.shadow.dx, hour.shadow.dy) || 1;
  return { x: -hour.shadow.dx / l, y: -hour.shadow.dy / l };
}

/**
 * The grade the map's tiles get at an hour, on top of the art's own (every picture already has
 * the midday grade from the art build, scripts/art/build.ts): null at midday.
 */
function tileGrade(hour: Hour): Grade | null {
  const noon = HOURS.midday.grade;
  const g: Grade = { saturate: hour.grade.saturate / noon.saturate, contrast: hour.grade.contrast / noon.contrast, brightness: hour.grade.brightness / noon.brightness, gain: hour.grade.gain };
  const off = Math.abs(g.saturate - 1) + Math.abs(g.contrast - 1) + Math.abs(g.brightness - 1) + g.gain.reduce((a, v) => a + Math.abs(v - 1), 0);
  return off < 0.005 ? null : g;
}

export function hourOf(time: TimeOfDay, daylight: Daylight | undefined): Hour {
  return time === 'night' ? HOURS.night : HOURS[daylight ?? 'midday'];
}

/** What the light layer draws for a place at an hour. */
export interface LightSpec {
  /** The tint (null: none, as inside, in caves and dungeons). */
  ambient: number | null;
  box: { x: number; y: number; w: number; h: number };
  wash: Hour['wash'];
  sunGlow: Hour['sunGlow'];
  /**
   * Light on the ground (map units), lifting the hour's tint back to full colour where it falls:
   * fires, lamps and carried lights (round), light out of windows and doors (a beam).
   */
  lights: { x: number; y: number; rx: number; ry: number; a: number; k: number; kind: 'fire' | 'window'; beam?: Beam; rgb?: readonly [number, number, number] }[];
  /** Glows added on top (bloom round flames, glowing window panes), or all the light indoors; `warms`: tints the ground instead. */
  glows: { x: number; y: number; rx: number; ry: number; a: number; color: number; alpha: number; warms?: boolean }[];
  /** Closed roofs at night in snow and desert, which are pale and would take on the night's whole blue: calmer and a shade darker than the ground, with a little warmth where a lit window shines up at the eave. */
  coldRoofs?: { tint: number; shapes: { x: number; y: number }[][]; warm: { x: number; y: number }[] };
  /** The roofs (outlines), which the lights on the ground don't reach. */
  roofs: { x: number; y: number }[][];
  /** Only inside these outlines is the tint laid (a building's own map by day: not the yard round it). */
  inside?: { x: number; y: number }[][];
  /** Lamplight indoors (round lights, as `lights`), kept inside the walls (`within`): none spills onto the grass. */
  indoor?: { lights: LightSpec['lights']; within: { x: number; y: number }[][] };
  vignette: Hour['vignette'] | null;
  /**
   * The sun on creatures standing on the map (outdoors): which way and how dark their shadow on
   * the ground falls, and the hour's brightness (the map's grade), so tokens sit in the same light.
   */
  sun: { dx: number; dy: number; alpha: number; gain: [number, number, number] } | null;
}

/**
 * Light falling out of a window or an open door onto the ground, as the test scene throws it: a
 * sharp-edged fan, one per pane, widening from `w0` at the wall to `w1` and fading out over `len`
 * (map units), in the direction `a` of the light (x, y: its middle).
 */
interface Beam {
  w0: number;
  w1: number;
  len: number;
  panes: number;
}

const FIRE = 0xffaa5a;
/** Close to an open fire by day: deep orange, so it warms the floor without a haze. */
const EMBER = 0xff6a1c;
/** The night over snow and sand (multiplied): the ground, and the pale roofs. */
const PALE_NIGHT = { snow: [rgbHex(80, 93, 126), rgbHex(66, 77, 102)], desert: [rgbHex(96, 101, 132), rgbHex(88, 90, 112)] } as const;
/** Firelight: what it leaves of the ground's colours (multiplied, so nothing turns hazy). */
const WARMED = rgbHex(255, 196, 138);
const BLOOM = 0xffbe6e;
const PANE = 0xffb45a;
/** Inside at night, away from the lamps (multiplied). */
const INDOOR_NIGHT = rgbHex(118, 100, 112);
/**
 * Inside by day, away from the windows: a little warm and dim (multiplied over everything), on a map
 * made brighter as a whole (INDOOR_GRADE), so the windows' daylight can stand out from it and a
 * room still reads from across the table.
 */
const INDOOR_DAY = rgbHex(222, 210, 192);
/** A building's own map by day: brighter than the art, which is toned for the open air. */
const INDOOR_GRADE: Grade = { saturate: 1, contrast: 1, brightness: 1.48, gain: [1, 1, 1] };
/** The yard round it keeps the open air's tone. */
const YARD = rgbHex(172, 172, 172);
/** The colour grade over a map's tiles (null: none): the hour's outdoors, a lighter one in a building by day. */
export const gradeOf = (place: Place, hour: Hour): Grade | null => (place.kind === 'building' ? (hour.name === 'night' ? null : INDOOR_GRADE) : alwaysDark(place) ? null : tileGrade(hour));
/** Daylight through a window onto the floor (added onto INDOOR_DAY: back to about full colour). */
const DAYLIGHT = [58, 68, 84] as const;
/** Where a candle or lamp stands at night. */
const CANDLED = new Set(['table', 'long table', 'bar', 'counter', 'side table', 'desk']);

/** A little hash of a window's place: at night only some houses have their lamps still lit. */
const lit = (x: number, y: number) => (Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1) < 0.7;

/** The outline of each part of a building (round parts as 16 corners). */
const outlines = (b: Building) => partsOf(b).map((p) => (p.round ? Array.from({ length: 16 }, (_, i) => ({ x: p.x + Math.cos((i / 16) * Math.PI * 2) * (p.w / 2), y: p.y + Math.sin((i / 16) * Math.PI * 2) * (p.w / 2) })) : partShape(p)));

/** Where the lanterns of the lamp posts hang: at the end of each post. */
export const lampPosts = (place: Pick<Place, 'features'>) => place.features.flatMap((f) => (f.t === 'furniture' && f.kind === 'lamp post' ? [{ x: f.x + Math.sin(f.a) * f.h * 0.36, y: f.y - Math.cos(f.a) * f.h * 0.36 }] : []));

/** Candles burning on the floor (map/lived.ts) or in the picture of a table or a font. */
export const flamesIn = (features: Feature[]) => [
  ...livedIn(features, []).filter((f) => f.kind === 'lie-candles' || f.kind === 'lie-candle'),
  ...features.filter((f): f is Extract<Feature, { t: 'furniture' }> => f.t === 'furniture' && (f.kind === 'candle stand' || (f.kind === 'font' && f.w > 1) || (f.kind === 'side table' && (f.v === 23 || f.v === 25)))),
];

/** Lamps lit on the tables, the bar and the desks among `features` (a pool of light and a little bloom each). */
function candles(features: Feature[], lights: LightSpec['lights'], glows: LightSpec['glows']) {
  for (const f of features) {
    if (f.t !== 'furniture' || !CANDLED.has(f.kind) || !lit(f.x, f.y)) continue;
    lights.push({ x: f.x, y: f.y, rx: 3.1, ry: 3.1, a: 0, k: 0.85, kind: 'fire' });
    glows.push({ x: f.x, y: f.y, rx: 0.45, ry: 0.45, a: 0, color: BLOOM, alpha: 0.35 });
  }
}

/**
 * The light of a place at an hour. `openRoofs` (building ids, comma separated): buildings with
 * their roof lifted (the party inside), lit inside at night like a building's own map.
 */
export function lightFor(place: Place, hour: Hour, carried: { x: number; y: number; light?: number }[], openRoofs = ''): LightSpec {
  const outdoors = place.kind !== 'building' && !alwaysDark(place);
  const box = { x: -10, y: -10, w: place.size.w + 20, h: place.size.h + 20 };
  const glows: LightSpec['glows'] = [];
  const lights: LightSpec['lights'] = [];
  const sources = lightsOf(place, carried);
  if (!outdoors) {
    // Inside and underground: the fires glow as they always have (the fog makes the rest dark).
    const fireK = Math.max(0.35, hour.lamps);
    for (const l of sources) {
      // (in a building only a little bloom round the flame: its light is the lamps below, inside the walls)
      const r = Math.min(place.kind === 'building' ? 1.6 : 8, l.r) * 0.75;
      glows.push({ x: l.x, y: l.y, rx: r, ry: r, a: 0, color: FIRE, alpha: 0.32 * fireK });
    }
    // A building at night: lamplight only, dim between the pools of the fires and of the
    // candles on the tables and the bar (only drawn: what anyone can see is the fog's business).
    // (kept inside the walls: none on the grass round the building)
    if (place.kind === 'building' && hour.name === 'night') {
      const lamps: LightSpec['lights'] = [];
      for (const l of sources) lamps.push({ x: l.x, y: l.y, rx: Math.min(8, l.r) * 0.85, ry: Math.min(8, l.r) * 0.85, a: 0, k: 1, kind: 'fire' });
      candles(place.features, lamps, glows);
      for (const f of flamesIn(place.features)) {
        lamps.push({ x: f.x, y: f.y, rx: 2.4, ry: 2.4, a: 0, k: 0.8, kind: 'fire' });
        glows.push({ x: f.x, y: f.y, rx: 0.5, ry: 0.5, a: 0, color: BLOOM, alpha: 0.35 });
      }
      const within = place.features.flatMap((f) => (f.t === 'building' ? outlines(f) : []));
      return { ambient: INDOOR_NIGHT, box, wash: [], sunGlow: null, lights, glows, roofs: [], indoor: { lights: lamps, within }, vignette: hour.vignette, sun: null };
    }
    // A building by day: dim and warm inside, with a soft pool of daylight in from each window.
    if (place.kind === 'building') {
      const buildings = new Map<string, Building>();
      for (const f of place.features) if (f.t === 'building' && f.id) buildings.set(f.id, f);
      for (const f of place.features) {
        if (f.t !== 'window' || !f.bid) continue;
        const b = buildings.get(f.bid);
        let nx = -Math.sin(f.a);
        let ny = Math.cos(f.a);
        if (b && !inBuilding(b, { x: f.x + nx * 0.6, y: f.y + ny * 0.6 })) {
          nx = -nx;
          ny = -ny;
        }
        const deep = 2.4 + Math.min(0.8, f.w * 0.3);
        lights.push({ x: f.x + nx * deep * 0.45, y: f.y + ny * deep * 0.45, rx: deep, ry: Math.max(0.9, f.w * 0.75 + 0.35), a: Math.atan2(ny, nx), k: 1, kind: 'fire', rgb: DAYLIGHT });
      }
      // (and the fires: warm on what stands nearest; over the floor it is in the floor's own shade, board/indoor.ts)
      for (const l of sources) {
        const r = Math.min(6, l.r) * 0.6;
        lights.push({ x: l.x, y: l.y, rx: r, ry: r, a: 0, k: 0.45, kind: 'fire' });
        glows.push({ x: l.x, y: l.y, rx: 1.9, ry: 1.9, a: 0, color: WARMED, alpha: 0.8, warms: true });
      }
      // (each candle a little flame of light of its own)
      for (const f of flamesIn(place.features)) glows.push({ x: f.x, y: f.y, rx: 1, ry: 1, a: 0, color: BLOOM, alpha: 0.2 });
      // (hot in front of an open fire: out from it, so none falls outside its wall)
      for (const f of place.features)
        if (f.t === 'furniture' && (f.kind === 'forge' || f.kind === 'hearth')) {
          const [r, out] = f.kind === 'forge' ? [2.6, 1.3] : [1.7, 0.8];
          glows.push({ x: f.x - Math.sin(f.a) * out, y: f.y + Math.cos(f.a) * out, rx: r, ry: r, a: 0, color: EMBER, alpha: 0.34 });
        }
      const inside = [...buildings.values()].flatMap(outlines);
      return { ambient: INDOOR_DAY, box, wash: [], sunGlow: null, lights: [], indoor: { lights, within: inside }, glows, roofs: [], inside, vignette: hour.vignette, sun: null };
    }
    return { ambient: null, box, wash: [], sunGlow: null, lights, glows, roofs: [], vignette: null, sun: null };
  }
  // Outdoors, as the test scene: the hour's tint, lifted where lamps, fires and windows light
  // the ground (fires show a little by day too), and a soft bloom round the flames.
  const fireK = Math.max(0.25, hour.lamps);
  // Under a closed roof a fire keeps its light to itself: it doesn't glow through the tiles.
  const lifted = new Set(openRoofs?.split(','));
  const closed = place.features.filter((f): f is Building => f.t === 'building' && !f.ruined && !lifted.has(f.id ?? ''));
  const covered = (l: { x: number; y: number }) => closed.some((b) => inBuilding(b, l));
  // A fire warms the colours round it (not a torch in someone's hand), and by day the ground close
  // by glows a little: the day's tint is nearly white, so lifting it hardly shows.
  // (the watch's braziers up on the walls and by the gates: only drawn, sight doesn't count them)
  const watch = wallFires(place).map((p) => ({ ...p, r: 6 }));
  // (and the lamp posts, once they are lit)
  if (hour.lamps > 0.3) watch.push(...lampPosts(place).map((p) => ({ ...p, r: 5 })));
  for (const l of [...lightsOf(place, []), ...watch]) {
    if (covered(l)) continue;
    const r = Math.min(8, l.r) * 0.6;
    glows.push({ x: l.x, y: l.y, rx: r, ry: r, a: 0, color: WARMED, alpha: 0.7, warms: true });
    if (hour.lamps < 0.3) glows.push({ x: l.x, y: l.y, rx: r * 0.5, ry: r * 0.5, a: 0, color: FIRE, alpha: 0.3 });
  }
  for (const l of [...sources, ...watch]) {
    const r = Math.min(8, l.r);
    lights.push({ x: l.x, y: l.y, rx: r, ry: r, a: 0, k: fireK, kind: 'fire' });
    if (!covered(l)) glows.push({ x: l.x, y: l.y, rx: r * 0.45, ry: r * 0.45, a: 0, color: BLOOM, alpha: Math.max(0.15, hour.lamps) * 0.42 });
  }
  if (hour.lamps > 0.3) {
    const buildings = new Map<string, Building>();
    for (const f of place.features) if (f.t === 'building' && f.id && !f.ruined) buildings.set(f.id, f);
    // (a pool's middle must be out in the open: in a packed town the next house may be close)
    // (each building's box, a little grown: wings and bays reach past its outline)
    const all = [...buildings.values()].map((b) => {
      const xs = b.poly.map((q) => q.x);
      const ys = b.poly.map((q) => q.y);
      return { b, x0: Math.min(...xs) - 3, x1: Math.max(...xs) + 3, y0: Math.min(...ys) - 3, y1: Math.max(...ys) + 3 };
    });
    const indoors = (p: { x: number; y: number }) => all.some((o) => p.x > o.x0 && p.x < o.x1 && p.y > o.y0 && p.y < o.y1 && inBuilding(o.b, p));
    // (a short throw, shortened where the next house stands close: the light stays off its roof)
    const throwOf = (x: number, y: number, nx: number, ny: number, len: number, w: number) => {
      const tx = -ny * w * 0.5;
      const ty = nx * w * 0.5;
      for (const k of [len, len * 0.7, len * 0.45]) {
        const ex = x + nx * k;
        const ey = y + ny * k;
        if (![{ x: ex, y: ey }, { x: ex + tx, y: ey + ty }, { x: ex - tx, y: ey - ty }, { x: x + nx * k * 0.5, y: y + ny * k * 0.5 }].some(indoors)) return k;
      }
      return null;
    };
    for (const f of place.features) {
      if (f.t !== 'window' || !f.bid) continue;
      const b = buildings.get(f.bid);
      if (!b) continue;
      if (hour.name === 'night' && !litAtNight(b) && !lit(f.x, f.y)) continue;
      // The light falls outside: the side of the window away from the building.
      let nx = -Math.sin(f.a);
      let ny = Math.cos(f.a);
      if (inBuilding(b, { x: f.x + nx * 0.6, y: f.y + ny * 0.6 })) {
        nx = -nx;
        ny = -ny;
      }
      const big = f.w > 1.2;
      // (an inn or a hall, open late, throws a little more light)
      const more = litAtNight(b) ? 1.15 : 1;
      const w0 = Math.max(0.7, Math.min(1.6, f.w * 0.8));
      const len = throwOf(f.x, f.y, nx, ny, (big ? 2.4 : 2.1) * more, w0 + 0.9);
      if (len === null) continue;
      const beam = { w0, w1: w0 + 0.9 * (len / 2.1), len, panes: big ? 3 : 2 };
      lights.push({ x: f.x + nx * (len / 2 + 0.04), y: f.y + ny * (len / 2 + 0.04), rx: beam.w1 / 2, ry: len / 2, a: Math.atan2(ny, nx), k: Math.min(1, hour.lamps * 1.15), kind: 'window', beam });
      glows.push({ x: f.x + nx * 0.1, y: f.y + ny * 0.1, rx: big ? 1.1 : 0.7, ry: 0.45, a: f.a, color: PANE, alpha: 0.42 * hour.lamps });
    }
  }
  // Light out of each lit house's front door: a fan across the step (the test scene's doors).
  if (hour.lamps > 0.3)
    for (const d of outerDoors(place)) {
      if (!d.front) continue;
      const late = litAtNight(d.building);
      if (hour.name === 'night' && !late && !lit(d.x + 0.5, d.y)) continue;
      const len = late ? 3.0 : 2.6;
      const beam = { w0: 0.95, w1: 2.0, len, panes: 1 };
      lights.push({ x: d.x + d.out.x * len * 0.5, y: d.y + d.out.y * len * 0.5, rx: beam.w1 / 2, ry: len / 2, a: Math.atan2(d.out.y, d.out.x), k: Math.min(1, hour.lamps * (late ? 1.05 : 0.9)), kind: 'window', beam });
      glows.push({ x: d.x + d.out.x * 0.3, y: d.y + d.out.y * 0.3, rx: 0.5, ry: 0.5, a: 0, color: BLOOM, alpha: 0.3 * hour.lamps });
    }
  const grade = tileGrade(hour);
  const gain: [number, number, number] = grade ? [grade.brightness * grade.gain[0], grade.brightness * grade.gain[1], grade.brightness * grade.gain[2]] : [1, 1, 1];
  const sun = { dx: hour.shadow.dx, dy: hour.shadow.dy, alpha: hour.shadow.alpha, gain };
  const roofs: LightSpec['roofs'] = [];
  for (const f of place.features) if (f.t === 'building' && !f.ruined) roofs.push(...outlines(f));
  // A building with its roof lifted, after dark: lamps on its tables and bar, kept inside its walls.
  let indoor: LightSpec['indoor'];
  if (openRoofs && hour.lamps > 0.3) {
    const open = new Set(openRoofs.split(','));
    const lamps: LightSpec['lights'] = [];
    const within: { x: number; y: number }[][] = [];
    for (const b of place.features) {
      if (b.t !== 'building' || !b.id || !open.has(b.id)) continue;
      const parts = outlines(b);
      within.push(...parts);
      candles(
        place.features.filter((f) => f.t === 'furniture' && inBuilding(b, f)),
        lamps,
        glows,
      );
      for (const l of sources) if (inBuilding(b, l)) lamps.push({ x: l.x, y: l.y, rx: Math.min(8, l.r) * 0.85, ry: Math.min(8, l.r) * 0.85, a: 0, k: 1, kind: 'fire' });
    }
    if (lamps.length) indoor = { lights: lamps.map((l) => ({ ...l, k: l.k * hour.lamps })), within };
  }
  // (snow and sand are pale, and would take on the night's whole blue: a greyer night there)
  const climate = climateOf(place);
  const pale = hour.name === 'night' && climate && climate !== 'green' ? PALE_NIGHT[climate] : null;
  const coldRoofs = pale ? { tint: pale[1], shapes: closed.flatMap(outlines), warm: lights.filter((l) => l.beam).map((l) => ({ x: l.x - Math.cos(l.a) * (l.ry + 0.3), y: l.y - Math.sin(l.a) * (l.ry + 0.3) })) } : undefined;
  return { ambient: pale ? pale[0] : hour.ambient, coldRoofs, box, wash: hour.wash, sunGlow: hour.sunGlow, lights, glows, roofs, indoor, vignette: hour.vignette, sun };
}

/**
 * The light map of an outdoor place: the hour's tint, warmer towards the sun, and full colour
 * where lights fall (laid over the map, multiplied). A small picture: light is soft.
 */
export function lightMap(spec: LightSpec): HTMLCanvasElement | null {
  if (spec.ambient === null || typeof document === 'undefined') return null;
  const { box } = spec;
  const px = Math.max(1, Math.min(4, 2048 / Math.max(box.w, box.h)));
  const c = document.createElement('canvas');
  c.width = Math.ceil(box.w * px);
  c.height = Math.ceil(box.h * px);
  const g = c.getContext('2d');
  if (!g) return null;
  const css = (n: number, a = 1) => `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  g.setTransform(px, 0, 0, px, -box.x * px, -box.y * px);
  g.fillStyle = css(spec.ambient);
  if (spec.inside) {
    g.fillStyle = css(YARD);
    g.fillRect(box.x, box.y, box.w, box.h);
    g.fillStyle = css(spec.ambient);
    g.beginPath();
    for (const r of spec.inside) {
      g.moveTo(r[0].x, r[0].y);
      for (const q of r.slice(1)) g.lineTo(q.x, q.y);
      g.closePath();
    }
    g.fill('nonzero');
  } else g.fillRect(box.x, box.y, box.w, box.h);
  if (spec.coldRoofs?.shapes.length) {
    g.save();
    g.beginPath();
    for (const r of spec.coldRoofs.shapes) {
      g.moveTo(r[0].x, r[0].y);
      for (const q of r.slice(1)) g.lineTo(q.x, q.y);
      g.closePath();
    }
    g.fillStyle = css(spec.coldRoofs.tint);
    g.fill('nonzero');
    g.clip('nonzero');
    g.globalCompositeOperation = 'lighter';
    for (const w of spec.coldRoofs.warm) {
      const gr = g.createRadialGradient(w.x, w.y, 0, w.x, w.y, 1.7);
      gr.addColorStop(0, 'rgba(122, 76, 30, 0.85)');
      gr.addColorStop(1, 'rgba(122, 76, 30, 0)');
      g.fillStyle = gr;
      g.fillRect(w.x - 1.7, w.y - 1.7, 3.4, 3.4);
    }
    g.restore();
  }
  // (a soft-light wash: given by the grade's gain per channel instead, see tileGrade)
  g.globalCompositeOperation = 'lighter';
  if (spec.sunGlow) {
    const { dx, dy, color, alpha } = spec.sunGlow;
    const w = box.w - 20;
    const h = box.h - 20;
    const cx = w / 2 + dx * w * 0.6;
    const cy = h / 2 + dy * h;
    const gr = g.createRadialGradient(cx, cy, 0, cx, cy, w * 0.9);
    gr.addColorStop(0, css(color, alpha));
    gr.addColorStop(1, css(color, 0));
    g.fillStyle = gr;
    g.fillRect(box.x, box.y, box.w, box.h);
  }
  // The lights on their own picture, kept off the roofs, then added; the lamps indoors on another, kept inside the walls.
  g.setTransform(1, 0, 0, 1, 0, 0);
  for (const [list, keep] of [[spec.lights, null], [spec.indoor?.lights ?? [], spec.indoor?.within ?? null]] as const) {
    if (keep && !list.length) continue;
    const lc = lightsPicture(spec, list, px, keep);
    if (!lc) continue;
    g.drawImage(lc, 0, 0);
    lc.width = 0;
  }
  return c;
}

/**
 * The round lights on the ground (fires, lamps, carried lights) on a see-through picture (`px`
 * pixels a unit), kept off the roofs. The light out of windows and doors is drawn apart, crisp
 * at any zoom (`beamShapes`).
 */
function lightsPicture(spec: LightSpec, lights: LightSpec['lights'], px: number, keep: readonly { x: number; y: number }[][] | null = null): HTMLCanvasElement | null {
  const { box } = spec;
  const lc = document.createElement('canvas');
  lc.width = Math.ceil(box.w * px);
  lc.height = Math.ceil(box.h * px);
  const lg = lc.getContext('2d');
  if (!lg) return null;
  lg.setTransform(px, 0, 0, px, -box.x * px, -box.y * px);
  lights = lights.filter((l) => !l.beam);
  for (const l of lights) {
    const g = lg;
    g.save();
    g.translate(l.x, l.y);
    g.rotate(l.a);
    g.scale(1, l.ry / l.rx);
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, l.rx);
    const c = (l.rgb ?? [255, 170, 90]).join(',');
    gr.addColorStop(0, `rgba(${c},${0.95 * l.k})`);
    gr.addColorStop(0.35, `rgba(${c},${0.5 * l.k})`);
    gr.addColorStop(1, `rgba(${c},0)`);
    g.fillStyle = gr;
    g.beginPath();
    g.arc(0, 0, l.rx, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  // (indoors: only what falls inside the walls; outdoors: nothing on the roofs)
  const cut = keep ?? spec.roofs;
  if (lights.length && cut.length) {
    lg.globalCompositeOperation = keep ? 'destination-in' : 'destination-out';
    lg.fillStyle = '#000';
    lg.beginPath();
    for (const r of cut) {
      lg.moveTo(r[0].x, r[0].y);
      for (const q of r.slice(1)) lg.lineTo(q.x, q.y);
      lg.closePath();
    }
    lg.fill('nonzero');
  }
  return lc;
}

/** How the light out of a window or door fades along its throw (0 at the wall, 1 at its end): as the test scene. */
export const BEAM_FADE: [number, number][] = [
  [0, 0.95],
  [0.35, 0.55],
  [1, 0],
];
export const BEAM_COLOUR = [255, 178, 96] as const;

/**
 * The light out of windows and doors as sharp-edged shapes (map units): a fan per pane from the
 * wall outwards, each four corners (wall side first) and how bright it is (k). Drawn as shapes,
 * not into the soft light picture, so its edges stay crisp at any zoom.
 */
export function beamShapes(spec: LightSpec): { k: number; quad: [number, number, number, number, number, number, number, number] }[] {
  const out: { k: number; quad: [number, number, number, number, number, number, number, number] }[] = [];
  for (const l of spec.lights) {
    if (!l.beam) continue;
    const { w0, w1, len, panes } = l.beam;
    const c = Math.cos(l.a);
    const s = Math.sin(l.a);
    // (x along the light from the wall, y across it)
    const at = (x: number, y: number): [number, number] => [l.x + (x - len / 2) * c - y * s, l.y + (x - len / 2) * s + y * c];
    for (let i = 0; i < panes; i++) {
      // (the bars between panes: thin dark gaps, wider further out)
      const gap0 = panes > 1 ? 0.035 : 0;
      const gap1 = panes > 1 ? 0.09 : 0;
      const a0 = -w0 / 2 + (w0 * i) / panes + (i ? gap0 : 0);
      const b0 = -w0 / 2 + (w0 * (i + 1)) / panes - (i < panes - 1 ? gap0 : 0);
      const a1 = -w1 / 2 + (w1 * i) / panes + (i ? gap1 : 0);
      const b1 = -w1 / 2 + (w1 * (i + 1)) / panes - (i < panes - 1 ? gap1 : 0);
      out.push({ k: l.k, quad: [...at(0, a0), ...at(0, b0), ...at(len, b1), ...at(len, a1)] });
    }
  }
  return out;
}

/** How much window and door light falls on a point (0…1, for the creatures standing in it). */
export function beamAt(spec: LightSpec, x: number, y: number): number {
  let best = 0;
  for (const l of spec.lights) {
    if (!l.beam) continue;
    const dx = x - l.x;
    const dy = y - l.y;
    if (dx * dx + dy * dy > l.ry * l.ry + l.rx * l.rx) continue;
    const c = Math.cos(l.a);
    const s = Math.sin(l.a);
    const u = (dx * c + dy * s + l.beam.len / 2) / l.beam.len;
    const v = -dx * s + dy * c;
    if (u < 0 || u > 1 || Math.abs(v) > (l.beam.w0 + (l.beam.w1 - l.beam.w0) * u) / 2) continue;
    const f = u < 0.35 ? 0.95 - (0.4 * u) / 0.35 : 0.55 * (1 - (u - 0.35) / 0.65);
    best = Math.max(best, f * l.k);
  }
  return best;
}
