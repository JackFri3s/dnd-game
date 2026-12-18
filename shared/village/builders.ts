// Putting up buildings: where there is open ground, how each building looks, its owner and name,
// and the spots along the roads and round the square that suit each kind of building.

import { dist, type Point } from '../geometry.ts';
import { innName, makeRng, personName } from '../random.ts';
import { hashKey } from '../art.ts';
import { freshName, makeNpc } from '../folk.ts';
import type { Way } from './roads.ts';
import type { BuildingType, Roof, RoofLook } from '../places.ts';
import { boxOf, centreOf, distToPolyline, overlaps, pointInPoly, r2, rect, segmentIntersection, walker } from '../shapes.ts';
import { buildingFrame, hasUpstairs, makeBuilding, pickShape, type Shape } from '../buildings.ts';
import { LOT, Lots, groundWarp, probesOf, type Frame } from '../settle.ts';
import type { Squared } from './square.ts';

/** Who keeps each kind of building (houses have nobody in particular). */
const ROLE: Partial<Record<BuildingType, string>> = {
  inn: 'innkeeper',
  smithy: 'blacksmith',
  temple: 'priest',
  shop: 'merchant',
  hall: 'village elder',
  farm: 'farmer',
  keep: 'captain of the guard',
  mill: 'miller',
  stable: 'stablehand',
  tower: 'guard',
};

/** The coarser roof choice (towns, older maps) for each roof look. */
const ROOF_OF: Record<RoofLook, Roof> = { thatch: 'thatch', 'tile-red': 'wood', 'tile-brown': 'wood', shingle: 'wood', slate: 'slate' };

/** Footprint in the village (along the road × depth), in squares (1 square = 5 ft). */
export const BIG: Partial<Record<BuildingType, [number, number]>> = {
  inn: [12, 9],
  smithy: [8, 7],
  temple: [8, 13],
  shop: [8, 6],
  hall: [11, 9],
  keep: [14, 12],
  mill: [7, 7],
  stable: [10, 7],
  tower: [5, 5],
};

/**
 * How big an inn is for where it stands, from the seed (not the village's rng, so nothing else
 * moves): a roadside alehouse in a hamlet, a fair inn in a village, a big tavern in a town (its
 * common room about twice a hamlet's). `n` tells a town's inns apart.
 */
export const INN_SCALE: Record<'small' | 'medium' | 'large' | 'town', [number, number]> = { small: [0.85, 1], medium: [1, 1.2], large: [1.05, 1.3], town: [1.3, 1.6] };
export function innScale(seed: number, where: keyof typeof INN_SCALE, n = 0): number {
  const [lo, hi] = INN_SCALE[where];
  return lo + ((hi - lo) * hashKey(`inn-size:${n}`, seed)) / 4294967296;
}

/** A building's footprint (along the road × depth): an inn's as big as its place calls for. */
export function footprint(type: BuildingType, seed: number, where: keyof typeof INN_SCALE, n = 0): [number, number] {
  const [w, d] = BIG[type]!;
  if (type !== 'inn') return [w, d];
  const k = innScale(seed, where, n);
  return [w * k, d * k];
}

/** What was built, for the yards and the things outside. */
export type Built = {
  frame: Frame;
  type: BuildingType;
  bid: string;
  door: number;
  rich: boolean;
  poor: boolean;
  barn?: boolean;
  /** Its lean-tos' outlines, and how far back it reaches without them (its yard goes round them). */
  leans?: Point[][];
  backMain?: number;
};

/** A place beside a road (or the square) where a building could stand, on one side of it. */
export type Spot = { p: Point; dir: number; side: number; w: number; main: boolean; sq?: boolean };

export function builders(village: Squared) {
  const { ARRIVAL_CLEAR, R, arrive, c, ctx, entrances, f, features, gates, grid, h, npcs, piers, ringLine, river, riverW, rng, roads, seed, sqR, square, town, villageName, w } = village;
  // ---- buildings along the roads and round the square, facing them (with their insides: walk
  // straight in); yards behind them, things outside them ----
  const lots = new Lots();
  // Road outlines in short pieces with their boxes, so a check only looks at the roads nearby.
  const roadBoxes = roads.flatMap((r) => {
    const out: { pts: Point[]; w: number; box: number[]; of: Way }[] = [];
    for (let i = 0; i < r.pts.length - 1; i += 6) {
      const pts = r.pts.slice(i, i + 7);
      out.push({ pts, w: r.w, box: boxOf(pts, r.w), of: r });
    }
    return out;
  });
  const ringBand = Math.max(5, Math.round(R * 0.3));
  // Whether a line (a road's middle, the town wall) runs across an outline, even between the probes.
  const cutsAcross = (poly: Point[], box: number[], line: Point[]) => {
    for (let j = 0; j < line.length - 1; j++) {
      const p = line[j];
      const q = line[j + 1];
      if (Math.max(p.x, q.x) < box[0] || Math.min(p.x, q.x) > box[2] || Math.max(p.y, q.y) < box[1] || Math.min(p.y, q.y) > box[3]) continue;
      if (poly.some((a, i) => !!segmentIntersection(a, poly[(i + 1) % poly.length], p, q)) || pointInPoly(p, poly)) return true;
    }
    return false;
  };
  // The town wall in short pieces with their boxes, like the roads.
  const ringPieces: { pts: Point[]; box: number[] }[] = [];
  for (let i = 0; i < ringLine.length - 1; i += 8) {
    const pts = ringLine.slice(i, i + 9);
    ringPieces.push({ pts, box: boxOf(pts, 2.5) });
  }
  // Points every square round an outline.
  const alongEdges = (poly: Point[]) =>
    poly.flatMap((a, i) => {
      const b = poly[(i + 1) % poly.length];
      const n = Math.max(1, Math.ceil(dist(a, b)));
      return Array.from({ length: n }, (_, k) => ({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n }));
    });
  const nearRing = (poly: Point[], reach = 2.2) => {
    const own = boxOf(poly, 0);
    const pieces = ringPieces.filter((r) => overlaps(r.box, own));
    if (!pieces.length) return false;
    const pts = alongEdges(poly);
    return pieces.some((r) => cutsAcross(poly, own, r.pts) || pts.some((p) => distToPolyline(p, r.pts) < reach));
  };
  const ringDist = (p: Point) => Math.hypot((p.x - c.x) / 1.4, (p.y - c.y) / 1.25);
  /**
   * Whether ground is open: in the map, off the roads (by `roadM` beyond their edge), the river,
   * the town wall and the piers; and off the square unless `squareOk`.
   */
  const openGround = (poly: Point[], roadM: number, squareOk = false) => {
    const probes = probesOf(poly);
    if (probes.some((p) => p.x < 1 || p.y < 1 || p.x > w - 1 || p.y > h - 1)) return false;
    const box = boxOf(probes, 3);
    const own = boxOf(poly, 0);
    if (roadBoxes.some((r) => overlaps(r.box, box) && (probes.some((p) => distToPolyline(p, r.pts) < r.w / 2 + roadM) || (roadM >= 0 && cutsAcross(poly, own, r.pts))))) return false;
    if (river && probes.some((p) => distToPolyline(p, river!) < riverW / 2 + 1.2)) return false;
    if (!squareOk && probes.some((p) => pointInPoly(p, square))) return false;
    const cc = centreOf(poly);
    if (ringLine.length && Math.abs(ringDist(cc) - R) < ringBand * 1.5 + 4 && nearRing(poly, 1.8)) return false;
    if (piers.some((q) => probes.some((p) => distToPolyline(p, q) < 1.4))) return false;
    return true;
  };
  const fits = (polys: Point[][], gap = 0.45) =>
    polys.every((poly) => {
      if (poly.some((p) => p.x < 2 || p.y < 2 || p.x > w - 2 || p.y > h - 2)) return false;
      const cc = centreOf(poly);
      const rad = Math.max(...poly.map((p) => dist(p, cc)));
      if (dist(cc, arrive) < rad + ARRIVAL_CLEAR) return false;
      if (lots.hits(poly, gap, [LOT.building])) return false;
      const probes = [...poly, cc, ...poly.map((p, i) => ({ x: (p.x + poly[(i + 1) % poly.length].x) / 2, y: (p.y + poly[(i + 1) % poly.length].y) / 2 }))];
      const box = boxOf(probes, 3);
      const own = boxOf(poly, 0);
      if (roadBoxes.some((r) => overlaps(r.box, box) && (probes.some((p) => distToPolyline(p, r.pts) < r.w / 2 + 0.25) || cutsAcross(poly, own, r.pts)))) return false;
      if (river && probes.some((p) => distToPolyline(p, river!) < riverW / 2 + 1.2)) return false;
      if (probes.some((p) => pointInPoly(p, square))) return false;
      if (ringLine.length && Math.abs(ringDist(cc) - R) < rad + ringBand * 1.5 && nearRing(poly)) return false;
      if (piers.some((q) => probes.some((p) => distToPolyline(p, q) < 1.4))) return false;
      return true;
    });
  // ---- how the buildings look (their own rng, so the layout doesn't hang on it): a village has
  // its own style of roof, thatch for the poor, tiles or slate for the rich, the inn, the hall ----
  const lookRng = makeRng(seed ^ 0x700f);
  // (fields' and fences' gentle bends: a function of where they are, so the layout is the same)
  const warp = groundWarp(seed, 0.4, 7);
  const yardWarp = groundWarp(seed ^ 0x99, 0.28, 5);
  const style = lookRng.pick(['thatch', 'tile', 'mixed'] as const);
  const lookOf = (type: BuildingType, o: { rich?: boolean; poor?: boolean; barn?: boolean }): RoofLook => {
    const r = lookRng;
    if (type === 'temple') return 'slate';
    if (type === 'hall' || type === 'keep') return r.chance(0.5) ? 'slate' : 'tile-red';
    if (o.barn || type === 'farm' || type === 'stable') return r.chance(0.6) ? 'thatch' : 'shingle';
    if (type === 'inn' || type === 'shop' || o.rich) return r.pick(style === 'thatch' ? ['tile-brown', 'shingle', 'slate'] : ['tile-red', 'tile-red', 'tile-brown', 'slate']);
    if (o.poor) return r.chance(0.7) ? 'thatch' : 'shingle';
    if (style === 'thatch') return r.chance(0.6) ? 'thatch' : r.chance(0.6) ? 'shingle' : 'tile-brown';
    if (style === 'tile') return r.chance(0.45) ? 'tile-red' : r.chance(0.65) ? 'tile-brown' : 'thatch';
    return r.pick(['thatch', 'tile-red', 'tile-brown', 'shingle']);
  };
  const roofFor = (type: BuildingType): Roof =>
    type === 'temple' || type === 'hall' ? 'slate' : type === 'farm' ? (rng.chance(0.6) ? 'thatch' : 'wood') : type === 'inn' ? 'wood' : rng.chance(0.62) ? 'wood' : rng.chance(0.6) ? 'slate' : 'thatch';
  const gardenTrees: Point[] = [];
  const hedges: Point[] = [];
  const built: Built[] = [];
  /** Puts up a building with its main part centred on cc, its front along u, n pointing back. */
  const build = (cc: Point, u: Point, n: Point, W: number, D: number, type: BuildingType, opts: { rich?: boolean; poor?: boolean; barn?: boolean; tight?: boolean; snug?: boolean } = {}): Built | null => {
    // A quick check of the main part before working out the whole building.
    if (!fits([buildingFrame(cc, u, n, W, D).main], opts.snug ? 0.04 : 0.45)) return null;
    const ruined = type === 'ruin' || (f.ruined && rng.chance(0.2));
    const label = type === 'keep' ? `${villageName} Keep` : type === 'inn' ? innName(rng) : type === 'temple' ? `${town ? 'Temple' : 'Shrine'} of ${rng.pick(['the Dawn', 'the Harvest', 'Saint ' + personName(rng).split(' ')[0], 'the Quiet Moon', 'the Old Oak'])}` : undefined;
    const cellar = (type === 'inn' || type === 'hall' || type === 'temple' || type === 'ruin') && rng.chance(0.55);
    const upstairs = !ruined && !opts.barn && hasUpstairs(type, W, D);
    // (in a row of houses wings go out the back, never to the sides where the neighbours stand)
    const picked = pickShape(rng, type);
    const shape: Shape = opts.barn ? 'rect' : opts.tight && (type === 'house' || type === 'shop') && (picked === 'tower' || picked === 'round' || picked === 'bay') ? 'rect' : picked;
    const look = town ? null : lookOf(type, opts);
    const made = makeBuilding(rng, { id: `b${village.count + 1}`, type, c: cc, u, n, W, D, shape, roof: town ? (opts.barn ? (rng.chance(0.5) ? 'thatch' : 'wood') : roofFor(type)) : ROOF_OF[look!], label, ruined, cellar, upstairs, seed: rng.int(1, 1e9) });
    if (!fits(made.footprint, opts.snug ? 0.04 : 0.45)) return null;
    // (never in front of another building's door, and its own door never up against a wall)
    const dp = made.door.front;
    if (lots.hits(rect(dp.x, dp.y, 0.6, 0.6, 0), 0.7, [LOT.building])) return null;
    if (entrances.some((e) => e.kind === 'building' && made.footprint.some((poly) => pointInPoly(e, poly) || distToPolyline(e, [...poly, poly[0]]) < 1.2))) return null;
    village.count++;
    for (const poly of made.footprint) {
      lots.add(poly, LOT.building);
      grid.markPoly(poly, 2, 0.6);
    }
    features.push(made.building, ...made.inside);
    {
      // (for drawing: the roof's covering, its height, chimneys and their smoke)
      const mb = made.building;
      const roof = mb.roof ?? 'wood';
      mb.roofLook = look ?? (roof === 'wood' ? lookRng.pick(['tile-red', 'tile-brown', 'shingle']) : roof);
      mb.storeys = made.upstairs ? 2 : 1;
      if (!ruined && !opts.barn && type !== 'temple' && type !== 'stable' && type !== 'tower' && type !== 'mill') {
        const m = mb.poly;
        const mc = centreOf(m);
        const eu = { x: (m[1].x - m[0].x) / W, y: (m[1].y - m[0].y) / W };
        const en = { x: (m[3].x - m[0].x) / D, y: (m[3].y - m[0].y) / D };
        const ends = type === 'inn' || type === 'hall' || opts.rich ? [-1, 1] : [lookRng.chance(0.5) ? -1 : 1];
        mb.chimneys = ends.map((sx) => {
          const along = sx * Math.max(0.5, W / 2 - lookRng.range(0.9, 1.4));
          const across = lookRng.range(-0.25, 0.25) * D;
          return { x: r2(mc.x + eu.x * along + en.x * across), y: r2(mc.y + eu.y * along + en.y * across) };
        });
        if (type === 'smithy' || lookRng.chance(f.dark ? 0.15 : 0.55)) mb.smoke = true;
      }
    }
    const id = `e${entrances.length}`;
    const owner = !opts.barn && ROLE[type] && (type !== 'farm' || village.farms++ < 3) ? makeNpc(rng, ROLE[type]!, f, id, npcs) : null;
    // Houses and village.farms are named after families who don't live elsewhere in the village.
    const families = [...npcs, ...entrances.map((e) => ({ name: ` ${e.name.split(' ')[0]}` }))];
    const named =
      label ??
      (opts.barn
        ? `${freshName(rng, families).split(' ')[1]} Barn`
        : type === 'smithy'
          ? `${owner?.name.split(' ')[0]}'s Smithy`
          : type === 'shop'
            ? `${owner?.name.split(' ')[0]}'s ${rng.pick(['General Store', 'Bakery', 'Apothecary', 'Tailor', 'Trading Post', 'Butcher', 'Cobbler'])}`
            : type === 'hall'
              ? town
                ? 'Guildhall'
                : 'Village Hall'
              : type === 'mill'
                ? river
                  ? 'Watermill'
                  : 'Windmill'
                : type === 'stable'
                  ? `${(owner?.name ?? personName(rng)).split(' ')[0]}'s Stables`
                  : type === 'tower'
                    ? 'Watchtower'
                    : type === 'farm'
                      ? `${(owner?.name ?? freshName(rng, families)).split(' ')[1]} Farm`
                      : type === 'ruin'
                        ? 'Burned-out house'
                        : `${freshName(rng, families).split(' ')[1]} house`);
    // No two places in the village with the same name (a second watchtower is the east one).
    const taken = new Set(entrances.map((e) => e.name));
    const entranceName = taken.has(named) ? (['East', 'West', 'North', 'South', 'Old', 'New'].map((w) => `${w} ${named}`).find((n) => !taken.has(n)) ?? `${named} ${village.count}`) : named;
    // The building is part of the village: no separate map behind its door.
    entrances.push({ id, name: entranceName, kind: 'building', building: type, x: made.door.front.x, y: made.door.front.y, targetId: null, embedded: true, bid: made.building.id });
    if (made.upstairs) entrances.push({ id: `u${village.count}`, name: `${entranceName}: upstairs`, kind: 'up', x: made.upstairs.x, y: made.upstairs.y, targetId: null, bid: made.building.id });
    if (made.cellar) entrances.push({ id: `c${village.count}`, name: `${entranceName}: ${type === 'temple' ? 'crypt' : 'cellar'}`, kind: 'deeper', x: made.cellar.x, y: made.cellar.y, targetId: null, hidden: true, bid: made.building.id });
    if (owner) npcs.push(owner);
    // (its own frame from its main part as built: squared to the grid and moved, if it was)
    const m = made.building.poly;
    const fu = { x: (m[1].x - m[0].x) / W, y: (m[1].y - m[0].y) / W };
    const fn = { x: (m[3].x - m[0].x) / D, y: (m[3].y - m[0].y) / D };
    const fc = centreOf(m);
    const back = Math.max(D, ...made.footprint.flat().map((q) => (q.x - fc.x) * fn.x + (q.y - fc.y) * fn.y + D / 2));
    const frame: Frame = { c: fc, u: fu, n: fn, W, D, back };
    const backMain = Math.max(D, ...made.footprint.filter((q) => !made.leans?.includes(q)).flat().map((q) => (q.x - fc.x) * fn.x + (q.y - fc.y) * fn.y + D / 2));
    const door = (made.door.at.x - frame.c.x) * fu.x + (made.door.at.y - frame.c.y) * fu.y;
    const b: Built = { frame, type, bid: made.building.id!, door, rich: !!opts.rich, poor: !!opts.poor, barn: opts.barn, ...(made.leans ? { leans: made.leans, backMain } : {}) };
    if (!ruined) built.push(b);
    return b;
  };
  /** A building beside a road (or the square) at s, on one side of it, facing it. */
  const tryAt = (s: { p: Point; dir: number }, side: number, roadW: number, W: number, D: number, type: BuildingType, opts: { rich?: boolean; poor?: boolean; barn?: boolean; turn?: number; tight?: boolean; snug?: boolean } = {}) => {
    // The front faces the road, give or take a little (now and then a lot, in villages); a
    // building at an angle to the road stands back more, so its near corner keeps off it.
    const away = Math.atan2(Math.cos(s.dir) * side, -Math.sin(s.dir) * side);
    // (in the middle the fronts keep to the street line, a square back for the doorsteps and what
    // stands by the doors; out at the edges they stand as they please)
    const loose = !town && dist(s.p, c) > R * 1.3;
    const turn = opts.turn ?? (town ? rng.range(-0.04, 0.04) : loose && rng.chance(0.3) ? rng.range(-0.4, 0.4) : rng.range(-0.06, 0.06));
    const nn = { x: Math.cos(away + turn), y: Math.sin(away + turn) };
    const u = { x: nn.y, y: -nn.x };
    const setback = roadW / 2 + 1.4 + rng.range(0, loose ? 1.6 : 0.3) + (W / 2) * Math.abs(Math.sin(turn));
    const cc = { x: s.p.x + nn.x * (setback + D / 2), y: s.p.y + nn.y * (setback + D / 2) };
    return build(cc, u, nn, W, D, type, { ...opts, tight: opts.tight ?? !loose });
  };
  const spots: Spot[] = roads.flatMap((r, ri) => {
    const walk = walker(r.pts);
    const out: Spot[] = [];
    for (let d = 2; d < walk.length - 2; d += 1.5) for (const side of [1, -1]) out.push({ ...walk.at(d), side, w: r.w, main: ri === 0 });
    return out;
  });
  // Round the square: the side away from its middle.
  const squareLoop = [...square, square[0]];
  const squareSpots: Spot[] = (() => {
    const walk = walker(squareLoop);
    const out: Spot[] = [];
    for (let d = 0; d < walk.length; d += 1.5) {
      const s = walk.at(d);
      const side = -Math.sin(s.dir) * (s.p.x - c.x) + Math.cos(s.dir) * (s.p.y - c.y) > 0 ? 1 : -1;
      out.push({ ...s, side, w: 0.4, main: false, sq: true });
    }
    // (starting somewhere along it, so the first big building isn't always on the same side)
    const k = rng.int(0, out.length - 1);
    return [...out.slice(k), ...out.slice(0, k)];
  })();
  /** Spots sorted by a key (worked out once each); `keep` filters them first. */
  const sorted = (list: Spot[], key: (s: Spot) => number, keep: (s: Spot) => boolean = () => true) =>
    list
      .filter(keep)
      .map((s) => [key(s), s] as const)
      .sort((a, b) => a[0] - b[0])
      .map(([, s]) => s);
  const byCentre = sorted(spots, (s) => dist(s.p, c));
  // The important buildings first: the temple and the hall on the square, shops round it and
  // along the main road, the inn on the main road near the middle, the smithy and the stables
  // by a gate or where the main road comes in, the keep a little way off, the mill by the water.
  const keepDir = rng.range(0, Math.PI * 2);
  const keepAt = { x: c.x + Math.cos(keepDir) * R * 0.85, y: c.y + Math.sin(keepDir) * R * 0.75 };
  const inside = (p: Point) => (town ? ringDist(p) < R - 4 : dist(p, c) < R * 1.4);
  const nearGate = (p: Point) => (gates.length ? Math.min(...gates.map((g) => dist(p, g))) : Math.abs(dist(p, c) - R * 0.95));
  const spotsFor = (type: BuildingType): Spot[] => {
    switch (type) {
      case 'temple':
      case 'hall':
        return [...squareSpots, ...byCentre];
      case 'shop':
        return [...squareSpots, ...sorted(spots, (s) => dist(s.p, c), (s) => s.main)];
      case 'inn':
        return village.inns === 0
          ? [...sorted(spots, (s) => dist(s.p, c), (s) => s.main && dist(s.p, c) > sqR + 2), ...squareSpots]
          : sorted(spots, (s) => nearGate(s.p), (s) => s.main && inside(s.p));
      case 'smithy':
        return sorted(spots, (s) => nearGate(s.p) + (s.main ? 0 : 12), (s) => inside(s.p) && dist(s.p, c) > sqR + 4);
      case 'stable':
        return village.innAt ? sorted(spots, (s) => dist(s.p, village.innAt!), (s) => inside(s.p)) : sorted(spots, (s) => nearGate(s.p), (s) => inside(s.p));
      case 'keep':
        return sorted(spots, (s) => dist(s.p, keepAt), (s) => dist(s.p, c) < R * 1.2);
      case 'mill':
        return river ? sorted(spots, (s) => distToPolyline(s.p, river!), (s) => dist(s.p, c) < R * 1.8) : sorted(spots, (s) => Math.abs(dist(s.p, c) - R * 1.7));
      case 'tower':
        return sorted(spots, (s) => -dist(s.p, c), (s) => dist(s.p, c) < R * 1.2);
      default:
        return byCentre;
    }
  };
  const important: BuildingType[] = town
    ? ['keep', 'temple', 'hall', 'inn', 'shop', 'shop', 'shop', 'shop', 'shop', 'shop', 'shop', 'smithy', 'stable', 'smithy', 'inn', 'mill', 'tower']
    : [
        ...(f.holy || rng.chance(0.65) ? (['temple'] as const) : []),
        'inn',
        ...(ctx.size !== 'small' ? (['hall'] as const) : []),
        ...(f.market ? (['shop', 'shop', 'shop'] as const) : (['shop', 'shop'] as const)),
        'smithy',
        ...(ctx.size !== 'small' && rng.chance(0.6) ? (['stable'] as const) : []),
      ];
  return { build, cutsAcross, important, lots, roadBoxes, squareLoop, squareSpots, tryAt, ringDist, spotsFor, openGround, built, hedges, yardWarp, fits, gardenTrees, lookRng, keepDir, warp };
}

export type Builders = Squared & ReturnType<typeof builders>;
