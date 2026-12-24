// The start of a village or a town: its size, where its middle is, the wall's line, the square's
// shape, and the lists the other stages fill in.

import type { Point } from '../geometry.ts';
import { makeNoise, makeRng, placeName } from '../random.ts';
import { readContext } from '../folk.ts';
import { Occupancy } from './occupancy.ts';
import type { Entrance, Feature, Npc, PlaceContext, SquareShape } from '../places.ts';
import { distToPolyline, pointInPoly, r2 } from '../shapes.ts';
import { villageDefence, type Defence } from './walls.ts';

const TOWN = {
  // Capped so a town stays well under what one message can carry (the editor sends the whole map).
  small: { w: 180, h: 132, R: 30, max: 75 },
  medium: { w: 225, h: 162, R: 38, max: 125 },
  large: { w: 275, h: 198, R: 49, max: 175 },
};

const VILLAGE = {
  small: { w: 100, h: 70, R: 18, max: 60 },
  medium: { w: 136, h: 94, R: 25, max: 120 },
  large: { w: 180, h: 126, R: 33, max: 220 },
};

export function start(seed: number, ctx: PlaceContext, name: string | undefined, town: boolean) {
  const rng = makeRng(seed);
  const f = readContext(ctx, rng);
  // Towns: a stone wall, a market, a keep; streets packed with houses.
  if (town) {
    f.market = true;
  }
  const text = `${ctx.description} ${ctx.mood}`.toLowerCase();
  // How it is walled (villages: by their own random numbers, so one without a wall is as it always was).
  const defence: Defence | null = town
    ? /\bcity\b/.test(text) ? 'city' : 'town'
    : villageDefence(makeRng(seed ^ 0x3a11), { asked: f.walled, text, size: ctx.size, rich: f.market, level: ctx.level });
  const noise = makeNoise(seed);
  const { w, h, R, max } = (town ? TOWN : VILLAGE)[ctx.size];
  const villageName = name || placeName(rng);
  const c = { x: w * rng.range(0.42, 0.58), y: h * rng.range(0.42, 0.58) };
  const grid = new Occupancy(w, h);
  const features: Feature[] = [];
  const walls: number[][] = []; // [x1, y1, x2, y2]
  const entrances: Entrance[] = [];
  const npcs: Npc[] = [];
  const clampIn = (p: Point, m: number) => ({ x: Math.min(w - m, Math.max(m, p.x)), y: Math.min(h - m, Math.max(m, p.y)) });

  // Where a town wall or a palisade goes: round the middle, following the lie of the land.
  const wobble = [rng.range(0, Math.PI * 2), rng.range(0, Math.PI * 2), rng.range(0.03, 0.07), rng.range(0.02, 0.05)];
  const ringOf = (rx: number, ry: number, m: number) => wallRing(c, rx, ry, wobble, w, h, m);
  const ring = town ? ringOf(R * 1.4, R * 1.25, 3) : defence ? ringOf(R * 1.45, R * 1.3, 4) : [];
  const ringLine = ring.length ? [...ring, ring[0]] : [];
  const insideRing = (p: Point, m: number) => pointInPoly(p, ring) && distToPolyline(p, ringLine) > m;

  // Villages: the square's shape and how clearly it is one (its own rng: towns stay as they are).
  // A long market place, a rounded one, an oval green, a wedge where a road forks off, an L, or
  // just the road widening; crisp (houses tight all round, a clear edge) to loose (the edge fades).
  const shapeRng = makeRng(seed ^ 0x5a5a);
  const sqShape: SquareShape = town ? 'rounded' : shapeRng.pick(['long', 'long', 'long', 'rounded', 'rounded', 'oval', 'oval', 'wedge', 'wedge', 'L', 'widening'] as const);
  const crisp = town ? 1 : sqShape === 'widening' ? shapeRng.range(0, 0.35) : shapeRng.range(0.15, 1);

  return {
    seed, ctx, town, rng, f, noise, w, h, R, max, villageName, c, clampIn,
    grid, features, walls, entrances, npcs,
    defence, ring, ringOf, insideRing, shapeRng, sqShape, crisp,
    // (counted as the stages go: buildings put up, farms with a farmer, inns and where the first is)
    count: 0,
    farms: 0,
    inns: 0,
    innAt: null as Point | null,
  };
}

export type Start = ReturnType<typeof start>;

/**
 * A wall round a village: an ellipse (radii rx, ry round c) with a gentle wobble, as points
 * about a square and a half apart, kept `m` squares inside the map.
 */
function wallRing(c: Point, rx: number, ry: number, wobble: number[], w: number, h: number, m: number): Point[] {
  const [p1, p2, a1, a2] = wobble;
  const n = Math.max(24, Math.ceil((Math.PI * (rx + ry)) / 1.5));
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    const k = 1 + a1 * Math.sin(3 * a + p1) + a2 * Math.sin(5 * a + p2);
    return { x: r2(Math.min(w - m, Math.max(m, c.x + Math.cos(a) * rx * k))), y: r2(Math.min(h - m, Math.max(m, c.y + Math.sin(a) * ry * k))) };
  });
}
