// Travelling between places on the regional map (2024 rules: travel pace). How long a
// trip takes at each pace, where the party camps, and what it meets on the way; and the
// stretch of road where a fight on the way happens.

import type { Point } from './geometry.ts';
import type { PlaceContext } from './places.ts';
import { makeNoise, makeRng } from './random.ts';
import { onGrid, onSquare, r2, rockOn } from './shapes.ts';
import { Occupancy, chaikin, distToPolyline, wobblyPath, type GeneratedPlace } from './generate.ts';
import { partyBudget, xpForCr } from './encounters.ts';

export type Pace = 'slow' | 'normal' | 'fast';
export type Ground = 'road' | 'rough';

/** Travel pace (SRD 5.2.1): miles per hour and per day, and what it costs. */
export const PACES: Record<Pace, { mph: number; perDay: number; label: string; effect: string }> = {
  slow: { mph: 2, perDay: 18, label: 'Slow', effect: 'Advantage on Wisdom (Perception or Survival) checks.' },
  normal: { mph: 3, perDay: 24, label: 'Normal', effect: 'Disadvantage on Dexterity (Stealth) checks.' },
  fast: { mph: 4, perDay: 30, label: 'Fast', effect: 'Disadvantage on Wisdom (Perception or Survival) checks.' },
};

export const GROUNDS: Record<Ground, { label: string; factor: number }> = {
  road: { label: 'By road or open land', factor: 1 },
  rough: { label: 'Rough country (forest, hills, marsh): half speed', factor: 0.5 },
};

/** The regional map, in miles. */
export const REGION = { w: 120, h: 80 };

/** Where a place sits on the regional map until the DM moves it: round the middle. */
export function defaultPin(index: number): Point {
  if (index === 0) return { x: REGION.w / 2, y: REGION.h / 2 };
  const a = index * 2.4;
  const r = 10 + index * 3.2;
  return { x: r2(Math.min(REGION.w - 4, Math.max(4, REGION.w / 2 + Math.cos(a) * r))), y: r2(Math.min(REGION.h - 4, Math.max(4, REGION.h / 2 + Math.sin(a) * r * 0.7))) };
}

export const milesBetween = (a: Point, b: Point) => Math.round(Math.hypot(a.x - b.x, a.y - b.y) * 10) / 10;

/** Who might be met on the road: [monster id, name, CR]. */
const ROAD_MONSTERS: [string, string, number][] = [
  ['wolf', 'wolves', 0.25],
  ['bandit', 'bandits', 0.125],
  ['goblin-warrior', 'goblins', 0.25],
  ['boar', 'wild boars', 0.25],
  ['scout', 'scouts', 0.5],
  ['black-bear', 'a black bear', 0.5],
  ['hobgoblin-warrior', 'hobgoblins', 0.5],
  ['giant-wolf-spider', 'giant wolf spiders', 0.25],
  ['worg', 'worgs', 0.5],
  ['brown-bear', 'a brown bear', 1],
  ['dire-wolf', 'dire wolves', 1],
  ['gnoll-warrior', 'gnolls', 0.5],
  ['bugbear-warrior', 'bugbears', 1],
  ['harpy', 'harpies', 1],
  ['bandit-captain', 'a bandit captain', 2],
  ['ogre', 'an ogre', 2],
  ['ankheg', 'an ankheg', 2],
  ['owlbear', 'an owlbear', 3],
  ['manticore', 'a manticore', 3],
  ['green-hag', 'a green hag', 3],
  ['troll', 'a troll', 5],
  ['hill-giant', 'a hill giant', 5],
  ['wyvern', 'a wyvern', 6],
];

export interface TripEncounter {
  day: number;
  when: 'morning' | 'afternoon' | 'night';
  monster: string;
  count: number;
  /** What it is, e.g. "4 wolves". */
  text: string;
  /** How far along the way, 0–1. */
  along: number;
}

export interface Trip {
  miles: number;
  /** Hours on the move. */
  hours: number;
  /** Days on the road (1 for a trip done in a day). */
  days: number;
  /** Nights camped on the way (a long rest each). */
  nights: number;
  encounters: TripEncounter[];
  /** When the party gets there: day of the trip and hour of that day. */
  arrive: { day: number; hour: number };
}

/**
 * Works out a trip. The party sets off at 8 in the morning (the next morning if it's
 * night), walks up to 8 hours a day and camps at night. Every 4 hours on the move and
 * every night there's a check for an encounter (a d20, 18 or more).
 */
export function planTrip(seed: number, miles: number, pace: Pace, ground: Ground, levels: number[], encounters = true): Trip {
  const rng = makeRng(seed);
  const p = PACES[pace];
  const factor = GROUNDS[ground].factor;
  const perDay = p.perDay * factor;
  const budget = partyBudget(levels.length ? levels : [1]);
  const out: TripEncounter[] = [];
  let left = miles;
  let day = 1;
  let hours = 0;
  let lastHours = 0;
  const check = (when: TripEncounter['when'], along: number) => {
    const roll = rng.int(1, 20);
    if (!encounters || roll < 18) return;
    const fits = ROAD_MONSTERS.filter(([, , cr]) => xpForCr(cr) <= budget.moderate && xpForCr(cr) * 8 >= budget.low);
    const [monster, name, cr] = rng.pick(fits.length ? fits : ROAD_MONSTERS.slice(0, 3));
    const single = name.startsWith('a ') || name.startsWith('an ');
    const count = single ? 1 : Math.max(2, Math.min(8, Math.round(budget.moderate / Math.max(10, xpForCr(cr)) / (rng.chance(0.5) ? 1.5 : 1))));
    out.push({ day, when, monster, count, text: single ? name : `${count} ${name}`, along: Math.min(1, Math.max(0, along)) });
  };
  if (miles <= 0) return { miles: 0, hours: 0, days: 1, nights: 0, encounters: [], arrive: { day: 1, hour: 8 } };
  for (;;) {
    const today = Math.min(left, perDay);
    const h = (8 * today) / perDay;
    const doneBefore = miles - left;
    check('morning', (doneBefore + today * 0.25) / miles);
    if (h > 4) check('afternoon', (doneBefore + today * 0.75) / miles);
    hours += h;
    left = Math.round((left - today) * 1000) / 1000;
    lastHours = h;
    if (left <= 0) break;
    check('night', (miles - left) / miles);
    day++;
  }
  return { miles, hours: Math.round(hours * 10) / 10, days: day, nights: day - 1, encounters: out, arrive: { day, hour: Math.round((8 + lastHours) * 2) / 2 } };
}

const hourText = (h: number) => `${String(Math.floor(h) % 24).padStart(2, '0')}:${h % 1 ? '30' : '00'}`;

export function tripText(t: Trip) {
  const time = t.hours < 1 ? `${Math.round(t.hours * 60)} minutes` : t.days === 1 ? `${t.hours} hours` : `${t.days} days`;
  const camp = t.nights ? `, camping ${t.nights === 1 ? 'one night' : `${t.nights} nights`} on the way` : '';
  return `${t.miles} miles: ${time}${camp}. Arriving ${t.days > 1 ? `on day ${t.days} ` : ''}at about ${hourText(t.arrive.hour)}.`;
}

/** A stretch of road through the woods, with whoever the party meets on it waiting ahead. */
export function generateRoadside(seed: number, name: string, ctx: PlaceContext, meet?: { monster: string; count: number }): GeneratedPlace {
  const rng = makeRng(seed);
  const noise = makeNoise(seed);
  const w = 72;
  const h = 44;
  const grid = new Occupancy(w, h);
  const road = chaikin(wobblyPath(rng, { x: -2, y: h * rng.range(0.35, 0.65) }, { x: w + 2, y: h * rng.range(0.35, 0.65) }, 5, 8), 3);
  grid.markLine(road, 3, 1);
  const features: GeneratedPlace['features'] = [{ t: 'road', pts: road.map((p) => ({ x: r2(p.x), y: r2(p.y) })), w: 3 }];
  const walls: number[][] = [];
  // Rocks, then woods on both sides (thinner near the road).
  for (let i = 0; i < rng.int(3, 7); i++) {
    const c = onSquare({ x: rng.range(4, w - 4), y: rng.range(4, h - 4) });
    const poly = rockOn(rng, c, rng.chance(0.5) ? 1 : 3, 7);
    if (!grid.free(poly) || distToPolyline(c, road) < 5) continue;
    features.push({ t: 'rock', poly });
    for (let k = 0; k < poly.length; k++) walls.push([r2(poly[k].x), r2(poly[k].y), r2(poly[(k + 1) % poly.length].x), r2(poly[(k + 1) % poly.length].y)]);
    grid.markPoly(poly, 6, 0.8);
  }
  const forest = ctx.description && /plain|field|meadow|open|grass/i.test(ctx.description) ? 0.68 : 0.5;
  for (let y = 1.5; y < h - 1; y += 2.6)
    for (let x = 1.5; x < w - 1; x += 2.6) {
      const t = onGrid({ x: x + rng.range(-1, 1), y: y + rng.range(-1, 1) }, rng.range(1.2, 2.2));
      const p = { x: t.x, y: t.y };
      const r = t.r;
      const d = distToPolyline(p, road);
      const thick = noise(p.x, p.y, 22) + Math.min(0.25, d / 60);
      if (d < r + 2.5 || !(thick > forest || rng.chance(0.04))) continue;
      const probe = [p, { x: p.x + r * 0.6, y: p.y }, { x: p.x - r * 0.6, y: p.y }, { x: p.x, y: p.y + r * 0.6 }, { x: p.x, y: p.y - r * 0.6 }];
      if (!grid.free(probe)) continue;
      features.push({ t: 'tree', x: p.x, y: p.y, r });
      grid.markPoly(probe, 7);
    }
  const along = (x: number) => road.reduce((best, p) => (Math.abs(p.x - x) < Math.abs(best.x - x) ? p : best), road[0]);
  const start = along(6);
  const ahead = along(w * 0.62);
  return {
    name,
    kind: 'land',
    seed,
    size: { w, h },
    ground: 'grass',
    features,
    walls,
    entrances: [],
    npcs: [],
    start: onSquare(start),
    context: ctx,
    ...(meet ? { encounters: [{ monster: meet.monster, count: meet.count, ...onSquare(ahead) }] } : {}),
  };
}
