// How caves and dungeons are drawn round their floors: black rock all round with a soft glow
// where it meets the floor, a dark rim inside the walls, loose stones along rough rock, mine
// rails, and walls (thick dressed stone round built rooms, a thin dark edge round bare rock).
// The floors, puddles, furniture and the rest are drawn as for any inside (map/art.ts).

import type { Point } from '../../../shared/geometry.ts';
import type { Feature, Place } from '../../../shared/places.ts';
import { makeRng } from '../../../shared/random.ts';
import type { Layer } from './art.ts';

const n2 = (v: number) => Math.round(v * 100) / 100;
const P = (p: Point) => `${n2(p.x)},${n2(p.y)}`;
const polyD = (pts: Point[]) => (pts.length ? `M${pts.map(P).join('L')}Z` : '');

/** The loops of an SVG path made of M…L…Z (cave and dungeon floors). */
export function loopsOf(d: string): Point[][] {
  return d
    .split('M')
    .filter(Boolean)
    .map((part) =>
      part
        .replace(/Z/g, '')
        .split('L')
        .map((xy) => {
          const [x, y] = xy.split(',').map(Number);
          return { x, y };
        })
        .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)),
    )
    .filter((l) => l.length >= 3);
}

/** A wall of a built room: along a grid line, between whole numbers. */
const isBuilt = (x1: number, y1: number, x2: number, y2: number) => [x1, y1, x2, y2].every((v) => Math.abs(v - Math.round(v)) < 0.001) && (x1 === x2 || y1 === y2);

export interface UndergroundLayers {
  /** Under the floors: the glow of the rock round them. */
  under: Layer[];
  /** Just over the floors: the dark rim, loose stones, rails. */
  floor: Layer[];
  /** On top: the walls. */
  walls: Layer[];
}

export function undergroundLayers(place: Place): UndergroundLayers {
  const rng = makeRng(place.seed ^ 0x7a11);
  const cells = place.features.filter((f): f is Extract<Feature, { t: 'cells' }> => f.t === 'cells');
  // The first floor drawn is the outline of the whole place (built rooms are drawn over it).
  const outline = cells[0]?.d ?? '';
  const under: Layer[] = [
    { d: outline, className: 'u-glow u-glow-1', width: 3.4 },
    { d: outline, className: 'u-glow u-glow-2', width: 2.1 },
    { d: outline, className: 'u-glow u-glow-3', width: 1.0 },
  ];
  // Loose stones and grit along bare rock walls (not along dressed stone).
  let stones = '';
  let grit = '';
  for (const loop of loopsOf(outline)) {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      if (isBuilt(a.x, a.y, b.x, b.y)) continue;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 0.01) continue;
      const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
      const inward = { x: -u.y, y: u.x };
      for (let t = rng() * 0.3; t < len; t += 0.22 + rng() * 0.3) {
        const k = rng();
        const off = 0.08 + k * k * 0.7;
        const c = { x: a.x + u.x * t + inward.x * off, y: a.y + u.y * t + inward.y * off };
        const s = (0.06 + rng() * 0.13) * (1 - k * 0.5);
        const rot = rng() * Math.PI;
        const pts = [0, 1, 2, 3, 4].map((j) => ({ x: c.x + Math.cos(rot + j * 1.26) * s * (0.7 + rng() * 0.5), y: c.y + Math.sin(rot + j * 1.26) * s * (0.7 + rng() * 0.5) }));
        if (s > 0.1) stones += polyD(pts);
        else grit += polyD(pts);
      }
    }
  }
  const floor: Layer[] = [
    { d: outline, className: 'u-rim u-rim-1', width: 1.3 },
    { d: outline, className: 'u-rim u-rim-2', width: 0.55 },
    { d: grit, className: 'u-grit' },
    { d: stones, className: 'u-stones' },
  ];
  // Mine rails: sleepers across, two iron rails along.
  let sleepers = '';
  let rails = '';
  for (const f of place.features) {
    if (f.t !== 'rail' || f.pts.length < 2) continue;
    for (const side of [-0.28, 0.28]) {
      const pts = f.pts.map((p, i) => {
        const a = f.pts[Math.max(0, i - 1)];
        const b = f.pts[Math.min(f.pts.length - 1, i + 1)];
        const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        return { x: p.x - ((b.y - a.y) / l) * side, y: p.y + ((b.x - a.x) / l) * side };
      });
      rails += `M${pts.map(P).join('L')}`;
    }
    for (let i = 0; i < f.pts.length - 1; i++) {
      const a = f.pts[i];
      const b = f.pts[i + 1];
      const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const u = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
      for (let t = 0.25; t < l; t += 0.5) {
        const c = { x: a.x + u.x * t, y: a.y + u.y * t };
        sleepers += polyD([
          { x: c.x - u.y * 0.45 - u.x * 0.09, y: c.y + u.x * 0.45 - u.y * 0.09 },
          { x: c.x - u.y * 0.45 + u.x * 0.09, y: c.y + u.x * 0.45 + u.y * 0.09 },
          { x: c.x + u.y * 0.45 + u.x * 0.09, y: c.y - u.x * 0.45 + u.y * 0.09 },
          { x: c.x + u.y * 0.45 - u.x * 0.09, y: c.y - u.x * 0.45 - u.y * 0.09 },
        ]);
      }
    }
  }
  if (rails) floor.push({ d: sleepers, className: 'u-sleepers' }, { d: rails, className: 'u-rails-shadow', width: 0.16 }, { d: rails, className: 'u-rails', width: 0.09 });
  // Walls: dressed stone round built rooms, a thin dark edge round bare rock.
  let built = '';
  let rough = '';
  for (const [x1, y1, x2, y2] of place.walls) {
    const seg = `M${n2(x1)},${n2(y1)}L${n2(x2)},${n2(y2)}`;
    if (isBuilt(x1, y1, x2, y2)) built += seg;
    else rough += seg;
  }
  const walls: Layer[] = [
    { d: rough, className: 'u-wall-rough', width: 0.14 },
    { d: built, className: 'u-wall-dark', width: 0.62 },
    { d: built, className: 'u-wall-stone', width: 0.44 },
  ];
  return { under, floor, walls };
}
