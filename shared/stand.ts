// How creatures stand in the picture: a little off the middle of their square, each turned its
// own way, a gang leaning together, so nobody sees a grid. Only for drawing (and for tapping
// what is drawn): the rules go by the squares. Worked out from who stands where, so every
// screen shows the same, and only from the creatures that screen has: someone hidden can't
// show in how the others stand.

import { type Point, dist } from './geometry.ts';
import { onSquares, spanOf } from './grid.ts';
import type { Feature, Place } from './places.ts';
import type { Token } from './protocol.ts';
import { sameSide } from './spells.ts';
import { placeFits } from './walk.ts';

export interface Stance extends Point {
  /** Which way it looks, in degrees (0 right, 90 down). */
  a: number;
}

/** A number from 0 to 1, always the same for the same words. */
function luck(words: string): number {
  let h = 2166136261;
  for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** At most this far off the middle: two neighbours leaning to each other still have room for their shoulders. */
const MOST = 0.14;
const degrees = (from: Point, to: Point) => (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;

const TABLES = new Set(['table', 'long table', 'bar', 'counter', 'side table', 'desk']);
const tableCache = new WeakMap<Feature[], Point[]>();
/** The nearest point of a table someone could be sitting or standing at. */
export function tableBy(features: Feature[] | undefined, p: Point): Point | null {
  if (!features) return null;
  let tables = tableCache.get(features);
  if (!tables) {
    // (long ones as several points along them)
    tables = features.flatMap((f) => {
      if (f.t !== 'furniture' || !TABLES.has(f.kind)) return [];
      const n = Math.max(1, Math.round(f.w));
      return Array.from({ length: n }, (_, i) => {
        const d = ((i + 0.5) / n - 0.5) * f.w;
        return { x: f.x + Math.cos(f.a) * d, y: f.y + Math.sin(f.a) * d };
      });
    });
    tableCache.set(features, tables);
  }
  let best: Point | null = null;
  for (const t of tables) if (dist(t, p) < 1.7 && (!best || dist(t, p) < dist(best, p))) best = t;
  return best;
}

/** Where everyone stands and looks. `tokens`: those this screen shows. */
export function stances(tokens: Token[], place: Pick<Place, 'walls' | 'features' | 'doors'> | null | undefined, fight: boolean): Map<string, Stance> {
  const out = new Map<string, Stance>();
  const here = tokens.filter((t) => !t.left);
  for (const t of here) {
    const span = spanOf(t) || 1;
    const key = `${t.id}:${t.x},${t.y}`;
    const at = { x: t.x, y: t.y };
    if (t.off) Object.assign(at, { x: t.x + t.off.x, y: t.y + t.off.y });
    // (someone standing between the squares walked there: that is the place)
    else if (onSquares(t, span) && !t.up) {
      let dx = (luck(`x${key}`) - 0.5) * 0.18;
      let dy = (luck(`y${key}`) - 0.5) * 0.18;
      const gang = t.kind === 'monster' ? here.filter((o) => o.id !== t.id && o.kind === 'monster' && !o.up && sameSide(t, o) && dist(o, t) < (span + (spanOf(o) || 1)) / 2 + 0.6) : [];
      if (gang.length) {
        dx += (gang.reduce((s, o) => s + o.x - t.x, 0) / gang.length) * 0.11;
        dy += (gang.reduce((s, o) => s + o.y - t.y, 0) / gang.length) * 0.11;
      }
      const k = Math.min(1, MOST / Math.hypot(dx, dy)) * Math.min(1.5, Math.max(0.5, span));
      const p = { x: t.x + dx * k, y: t.y + dy * k };
      // (not with a shoulder in the wall)
      if (placeFits(place, p, span)) Object.assign(at, p);
    }
    out.set(t.id, { ...at, a: looks(t, here, place?.features, fight) + (luck(`a${key}`) - 0.5) * 18 });
  }
  return out;
}

function looks(t: Token, here: Token[], features: Feature[] | undefined, fight: boolean): number {
  const set = t.faceDm ?? t.face;
  if (set !== undefined) return set;
  if (fight && t.kind !== 'npc') {
    const foe = here.filter((o) => o.kind !== 'npc' && !sameSide(t, o)).sort((a, b) => dist(a, t) - dist(b, t))[0];
    if (foe) return degrees(t, foe);
  }
  const table = t.kind === 'npc' && tableBy(features, t);
  if (table && dist(table, t) > 0.05) return degrees(t, table);
  return 90 + (luck(`look${t.id}`) - 0.5) * 150;
}
