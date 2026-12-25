// How creatures stand in the picture: a little off the middle of their square, each turned its
// own way, so nobody sees a grid. Only for drawing (and for tapping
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
  /** Drawn a touch bigger or smaller than others of its kind. */
  size?: number;
}

/** A number from 0 to 1, always the same for the same words. */
export function luck(words: string): number {
  let h = 2166136261;
  for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** At most this far off the middle of their squares. */
const MOST = 0.34;
/** How far apart two neighbours' middles stay, for each square across: room for their shoulders. */
const ROOM = 0.82;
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
  const here = tokens.filter((t) => !t.left);
  const all = here
    .map((t) => {
      const span = spanOf(t) || 1;
      const key = `${t.id}:${t.x},${t.y}`;
      const at = { x: t.x + (t.off?.x ?? 0), y: t.y + (t.off?.y ?? 0) };
      // (someone standing between the squares walked there: that is the place)
      const loose = !t.off && !t.up && onSquares(t, span);
      if (loose) {
        const [turn, far] = [luck(`turn${key}`) * Math.PI * 2, (0.35 + 0.65 * luck(`far${key}`)) * MOST * Math.min(1, span)];
        at.x += Math.cos(turn) * far;
        at.y += Math.sin(turn) * far;
      }
      return { t, span, key, at, loose };
    })
    .sort((a, b) => (a.t.id < b.t.id ? -1 : 1));
  // Nobody stands in anybody: those too close step apart, still within their own squares. (Those
  // the players see never step aside for someone hidden: it would show where that one is.)
  for (let round = 0; round < 8; round++)
    for (const a of all)
      for (const b of all) {
        if (a === b || !a.loose || !!a.t.up !== !!b.t.up || (b.t.hidden && !a.t.hidden)) continue;
        const d = dist(a.at, b.at) || 0.01;
        const short = ((a.span + b.span) / 2) * ROOM - d;
        if (short <= 0) continue;
        const k = (short / d) * (b.loose ? 0.5 : 1);
        a.at.x += (a.at.x - b.at.x) * k;
        a.at.y += (a.at.y - b.at.y) * k;
        const out = Math.hypot(a.at.x - a.t.x, a.at.y - a.t.y);
        const most = MOST * Math.min(1, a.span);
        if (out > most) Object.assign(a.at, { x: a.t.x + ((a.at.x - a.t.x) * most) / out, y: a.t.y + ((a.at.y - a.t.y) * most) / out });
      }
  return new Map(
    all.map(({ t, span, key, at, loose }) => {
      // (not with a shoulder in the wall)
      const fits = loose ? ([1, 0.5, 0].map((k) => ({ x: t.x + (at.x - t.x) * k, y: t.y + (at.y - t.y) * k })).find((p) => placeFits(place, p, span)) ?? t) : at;
      return [t.id, { x: fits.x, y: fits.y, a: looks(t, here, place?.features, fight) + (luck(`a${key}`) - 0.5) * 34, size: t.kind === 'monster' ? 0.93 + 0.14 * luck(`size${t.id}`) : 1 }];
    }),
  );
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
