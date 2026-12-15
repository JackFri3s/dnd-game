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

/** The look of an hour: the tint, how much the lamps are lit (0..1), an extra wash, and where shadows fall. */
export interface Hour {
  name: 'morning' | 'midday' | 'evening' | 'night';
  /** Multiplied over the map (0xRRGGBB); white changes nothing. */
  ambient: number;
  /** Fires and windows: 0 off, 1 fully lit. */
  lamps: number;
  /** A colour laid over everything at low strength (screen), for the evening's glow. */
  wash: { color: number; alpha: number } | null;
  /** Where shadows fall (map units of shadow per unit of height). */
  shadow: { dx: number; dy: number; alpha: number; color: string };
}

export const HOURS: Record<Hour['name'], Hour> = {
  morning: { name: 'morning', ambient: 0xffe8cc, lamps: 0.15, wash: { color: 0xffd696, alpha: 0.06 }, shadow: { dx: 0.55, dy: 1.1, alpha: 0.5, color: 'rgb(52,62,98)' } },
  midday: { name: 'midday', ambient: 0xffffff, lamps: 0, wash: null, shadow: { dx: 0.32, dy: 0.42, alpha: 0.55, color: 'rgb(48,56,86)' } },
  evening: { name: 'evening', ambient: 0xf4d8d4, lamps: 0.6, wash: { color: 0xff8c78, alpha: 0.05 }, shadow: { dx: 1.5, dy: 0.7, alpha: 0.58, color: 'rgb(62,66,156)' } },
  night: { name: 'night', ambient: 0x5a6c9c, lamps: 1, wash: null, shadow: { dx: 0.25, dy: 0.3, alpha: 0.28, color: 'rgb(20,26,50)' } },
};

export function hourOf(time: TimeOfDay, daylight: Daylight | undefined): Hour {
  return time === 'night' ? HOURS.night : HOURS[daylight ?? 'midday'];
}

/** What the light layer draws for a place at an hour. */
export interface LightSpec {
  /** The tint (null: none, as inside, in caves and dungeons). */
  ambient: number | null;
  box: { x: number; y: number; w: number; h: number };
  wash: Hour['wash'];
  /** Glows (map units): fires and carried lights, window spills (a turned ellipse). */
  glows: { x: number; y: number; rx: number; ry: number; a: number; color: number; alpha: number }[];
}

const FIRE = 0xffaa5a;
const WINDOW = 0xffb45a;

/** A little hash of a window's place: at night only some houses have their lamps still lit. */
const lit = (x: number, y: number) => (Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1) < 0.55;

export function lightFor(place: Place, hour: Hour, carried: { x: number; y: number; light?: number }[]): LightSpec {
  const outdoors = place.kind !== 'building' && !alwaysDark(place);
  const box = { x: -10, y: -10, w: place.size.w + 20, h: place.size.h + 20 };
  const glows: LightSpec['glows'] = [];
  // Fires burn whatever the hour (fainter by day); in the dark places they always show.
  const fireK = alwaysDark(place) || !outdoors ? Math.max(0.35, hour.lamps) : Math.max(0.2, hour.lamps);
  for (const l of lightsOf(place, carried)) {
    const r = Math.min(8, l.r) * 0.75;
    glows.push({ x: l.x, y: l.y, rx: r, ry: r, a: 0, color: FIRE, alpha: 0.32 * fireK });
  }
  if (outdoors && hour.lamps > 0.3) {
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
      glows.push({ x: f.x + nx * 0.7, y: f.y + ny * 0.7, rx: (big ? 1.3 : 0.95) * f.w, ry: 0.75, a: f.a, color: WINDOW, alpha: 0.42 * hour.lamps });
    }
  }
  return { ambient: outdoors ? hour.ambient : null, box, wash: outdoors ? hour.wash : null, glows };
}
