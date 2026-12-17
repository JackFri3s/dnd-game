// The light of the time of day over the map (drawn by PixiJS over the tiles, under the tokens):
// the whole map is tinted by the hour (multiplied: warm in the morning, white at midday, rosy in
// the evening, blue at night), and at dusk and night fires glow and windows spill warm patches of
// light onto the ground outside (added). Worked out from the place, so every screen shows the
// same. Caves, dungeons and building insides keep their own look (the fog makes them dark).

import type { Feature, Place } from '../../../shared/places.ts';
import { inBuilding } from '../../../shared/places.ts';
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
export function tileGrade(hour: Hour): Grade | null {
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
   * fires, lamps and carried lights (round), window spills (a turned ellipse).
   */
  lights: { x: number; y: number; rx: number; ry: number; a: number; k: number; kind: 'fire' | 'window' }[];
  /** Glows added on top (bloom round flames, glowing window panes), or all the light indoors. */
  glows: { x: number; y: number; rx: number; ry: number; a: number; color: number; alpha: number }[];
  vignette: Hour['vignette'] | null;
  /**
   * The sun on creatures standing on the map (outdoors): which way and how dark their shadow on
   * the ground falls, and the hour's brightness (the map's grade), so tokens sit in the same light.
   */
  sun: { dx: number; dy: number; alpha: number; gain: [number, number, number] } | null;
}

const FIRE = 0xffaa5a;
const BLOOM = 0xffbe6e;
const PANE = 0xffb45a;

/** A little hash of a window's place: at night only some houses have their lamps still lit. */
const lit = (x: number, y: number) => (Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1) < 0.55;

export function lightFor(place: Place, hour: Hour, carried: { x: number; y: number; light?: number }[]): LightSpec {
  const outdoors = place.kind !== 'building' && !alwaysDark(place);
  const box = { x: -10, y: -10, w: place.size.w + 20, h: place.size.h + 20 };
  const glows: LightSpec['glows'] = [];
  const lights: LightSpec['lights'] = [];
  const sources = lightsOf(place, carried);
  if (!outdoors) {
    // Inside and underground: the fires glow as they always have (the fog makes the rest dark).
    const fireK = Math.max(0.35, hour.lamps);
    for (const l of sources) {
      const r = Math.min(8, l.r) * 0.75;
      glows.push({ x: l.x, y: l.y, rx: r, ry: r, a: 0, color: FIRE, alpha: 0.32 * fireK });
    }
    return { ambient: null, box, wash: [], sunGlow: null, lights, glows, vignette: null, sun: null };
  }
  // Outdoors, as the test scene: the hour's tint, lifted where lamps, fires and windows light
  // the ground (fires show a little by day too), and a soft bloom round the flames.
  const fireK = Math.max(0.25, hour.lamps);
  for (const l of sources) {
    const r = Math.min(8, l.r);
    lights.push({ x: l.x, y: l.y, rx: r, ry: r, a: 0, k: fireK, kind: 'fire' });
    glows.push({ x: l.x, y: l.y, rx: r * 0.45, ry: r * 0.45, a: 0, color: BLOOM, alpha: Math.max(0.3, hour.lamps) * 0.42 });
  }
  if (hour.lamps > 0.3) {
    const buildings = new Map<string, Building>();
    for (const f of place.features) if (f.t === 'building' && f.id && !f.ruined) buildings.set(f.id, f);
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
      lights.push({ x: f.x + nx * 0.8, y: f.y + ny * 0.8, rx: (big ? 1.5 : 1.1) * Math.max(1, f.w), ry: 1.2, a: f.a, k: Math.min(1, hour.lamps * 1.15), kind: 'window' });
      glows.push({ x: f.x + nx * 0.1, y: f.y + ny * 0.1, rx: big ? 1.1 : 0.7, ry: 0.45, a: f.a, color: PANE, alpha: 0.42 * hour.lamps });
    }
  }
  const grade = tileGrade(hour);
  const gain: [number, number, number] = grade ? [grade.brightness * grade.gain[0], grade.brightness * grade.gain[1], grade.brightness * grade.gain[2]] : [1, 1, 1];
  const sun = { dx: hour.shadow.dx, dy: hour.shadow.dy, alpha: hour.shadow.alpha, gain };
  return { ambient: hour.ambient, box, wash: hour.wash, sunGlow: hour.sunGlow, lights, glows, vignette: hour.vignette, sun };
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
  g.fillRect(box.x, box.y, box.w, box.h);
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
  for (const l of spec.lights) {
    g.save();
    g.translate(l.x, l.y);
    g.rotate(l.a);
    g.scale(1, l.ry / l.rx);
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, l.rx);
    gr.addColorStop(0, `rgba(255,170,90,${0.95 * l.k})`);
    gr.addColorStop(0.35, `rgba(255,170,90,${0.5 * l.k})`);
    gr.addColorStop(1, 'rgba(255,170,90,0)');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(0, 0, l.rx, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  return c;
}
