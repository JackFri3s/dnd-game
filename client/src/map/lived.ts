// What lies about where people live and work: the mat inside the door, boots by the bed, clothes on
// their pegs, herbs drying over the hearth, ash and coal and scrap round a fire, straw, a broom in
// the corner. Worked out from where the furniture stands, never stored, the same on every screen;
// nothing to bump into. A stable has its straw and tack, a temple its banners and candles, a study its
// papers. Each thing gets a free piece of floor (or of wall) of its own: it never
// touches furniture (a hide may run in under a bed), a wall, a door or a window.

import type { Point } from '../../../shared/geometry.ts';
import type { BuildingType, Feature } from '../../../shared/places.ts';
import { hashKey, placeSalt } from '../../../shared/art.ts';
import { makeRng } from '../../../shared/random.ts';
import { pointInPoly } from '../../../shared/shapes.ts';

type Furniture = Extract<Feature, { t: 'furniture' }>;
type Turned = { x: number; y: number; w: number; h: number; a: number };

const LIVED = (b: { type: BuildingType; ruined?: boolean }) => b.type !== 'ruin' && !b.ruined;

/** Each thing's squares, as its picture is made (w, h), and how much of them it covers (tests/unit/interiors.test.ts holds this to the pictures). */
export const LYING: Record<string, { w: number; h: number; drawn: [number, number] }> = {
  'lie-mat': { w: 2, h: 1, drawn: [1.25, 0.78] },
  'lie-boots': { w: 1, h: 1, drawn: [0.6, 0.55] },
  'lie-clothes': { w: 1, h: 1, drawn: [0.5, 0.5] },
  'lie-flour': { w: 2, h: 2, drawn: [1.6, 1.35] },
  'lie-flowers': { w: 1, h: 1, drawn: [0.6, 0.4] },
  'lie-dung': { w: 1, h: 1, drawn: [0.55, 0.48] },
  'lie-hooves': { w: 2, h: 1, drawn: [1.5, 0.52] },
  'lie-straw': { w: 2, h: 2, drawn: [1.1, 1.3] },
  'lie-ash': { w: 1, h: 1, drawn: [0.84, 0.84] },
  'lie-coal': { w: 1, h: 1, drawn: [0.46, 0.84] },
  'lie-scrap': { w: 1, h: 1, drawn: [0.7, 0.48] },
  'lie-chips': { w: 1, h: 1, drawn: [0.62, 0.54] },
  'lie-pelt': { w: 2, h: 2, drawn: [1.3, 1.3] },
  'lie-toys': { w: 1, h: 1, drawn: [0.66, 0.52] },
  'lie-candle': { w: 1, h: 1, drawn: [0.72, 0.36] },
  'lie-books': { w: 1, h: 1, drawn: [0.5, 0.5] },
  'lie-yarn': { w: 1, h: 1, drawn: [0.45, 0.45] },
  'lie-candles': { w: 1, h: 1, drawn: [0.8, 0.62] },
  'lie-cushion': { w: 1, h: 1, drawn: [0.6, 0.5] },
  'lie-papers': { w: 1, h: 1, drawn: [0.6, 0.6] },
  'lie-rope': { w: 1, h: 1, drawn: [0.6, 0.6] },
  'lie-grain': { w: 1, h: 1, drawn: [0.8, 0.9] },
  'lie-arrows': { w: 1, h: 1, drawn: [0.6, 0.7] },
  'lie-greens': { w: 1, h: 1, drawn: [0.5, 0.5] },
  'lie-broom': { w: 1, h: 2, drawn: [0.32, 1.32] },
  'hang-clothes': { w: 2, h: 1, drawn: [1.58, 0.9] },
  'hang-banner': { w: 2, h: 1, drawn: [2.02, 0.56] },
  'hang-meat': { w: 2, h: 1, drawn: [1.6, 0.5] },
  'hang-tack': { w: 2, h: 1, drawn: [1.6, 0.6] },
  'hang-wares': { w: 2, h: 1, drawn: [1.6, 0.6] },
  'hang-herbs': { w: 2, h: 1, drawn: [1.62, 0.2] },
};
/** What a shop hangs up, by the wares on its table (`v`, ON_TABLE in shared/rooms.ts). */
const HUNG: Record<number, string> = { 16: 'hang-clothes', 17: 'hang-herbs', 18: 'hang-tack', 19: 'hang-meat' };
/** Flat on the floor: it runs in under what stands there (never under a fire). */
export const FLAT = new Set(['lie-pelt', 'lie-flour', 'lie-straw', 'lie-dung', 'lie-hooves']);
/** What may lie on the stones before a fire; the rest keeps off them. */
const ON_STONES = new Set(['lie-ash', 'lie-chips', 'lie-broom']);
/** Buildings with a mat inside the door. */
const MATS: ReadonlySet<BuildingType> = new Set(['house', 'farm', 'shop', 'inn', 'smithy']);
/** How far in from a wall's middle things keep. */
const OFF_WALL = 0.32;

type Shape = Point[] & { c?: Point; r?: number };
function corners(b: Turned): Shape {
  const [ux, uy, vx, vy] = [(Math.cos(b.a) * b.w) / 2, (Math.sin(b.a) * b.w) / 2, (-Math.sin(b.a) * b.h) / 2, (Math.cos(b.a) * b.h) / 2];
  const out: Shape = [{ x: b.x - ux - vx, y: b.y - uy - vy }, { x: b.x + ux - vx, y: b.y + uy - vy }, { x: b.x + ux + vx, y: b.y + uy + vy }, { x: b.x - ux + vx, y: b.y - uy + vy }];
  out.c = b;
  out.r = Math.hypot(b.w, b.h) / 2;
  return out;
}
/** Whether two turned boxes meet. */
function meet(a: Shape, b: Shape) {
  // (most are far apart)
  if ((a.c!.x - b.c!.x) ** 2 + (a.c!.y - b.c!.y) ** 2 > (a.r! + b.r!) ** 2) return false;
  for (const p of [a, b])
    for (let i = 0; i < 2; i++) {
      const n = { x: p[i + 1].x - p[i].x, y: p[i + 1].y - p[i].y };
      const span = (q: Point[]) => q.map((c) => c.x * n.x + c.y * n.y);
      const [s, t] = [span(a), span(b)];
      if (Math.min(...s) >= Math.max(...t) || Math.min(...t) >= Math.max(...s)) return false;
    }
  return true;
}

/** What lies about in the buildings among `features`; `walls`: all there are. */
export function livedIn(features: readonly Feature[], walls: number[][]): Furniture[] {
  const out: Furniture[] = [];
  const own = new Map<string, Feature[]>();
  for (const b of features) if (b.t === 'building' && b.id && LIVED(b)) own.set(b.id, []);
  for (const f of features) if (f.bid) own.get(f.bid)?.push(f);
  for (const b of features) if (b.t === 'building' && b.id && LIVED(b)) house(own.get(b.id) ?? [], b.walls ?? walls, b.id, b.type, out);
  return out;
}

function house(own: Feature[], walls: number[][], bid: string, type: BuildingType, out: Furniture[]) {
  const of = <T extends Feature['t']>(t: T) => own.filter((f): f is Extract<Feature, { t: T }> => f.t === t);
  const furniture = of('furniture').filter((f) => f.kind !== 'townsfolk');
  const doors = of('door');
  const taken = [
    // (pictures reach a little past their squares: a table's edge, coal spilt before the forge, what hangs off a bed)
    ...furniture.map((f) => {
      const more = f.kind === 'forge' ? 1 : f.kind === 'long table' ? 0.8 : f.kind === 'table' || f.kind === 'bed' ? 0.45 : f.kind === 'pew' || f.kind === 'hearth' ? 0.3 : f.kind === 'side table' || f.kind === 'coal' || f.kind === 'altar' || f.kind === 'oven' || f.kind === 'cradle' || f.kind === 'throne' ? 0.5 : 0.24;
      return corners({ ...f, w: f.w + more, h: f.h + more });
    }),
    ...of('stairs').map((s) => corners({ ...s, w: Math.max(s.w, s.h), h: Math.max(s.w, s.h) })),
    ...of('column').map((c) => corners({ x: c.x, y: c.y, w: 1, h: 1, a: 0 })),
    ...of('window').map((w) => corners({ ...w, w: w.w + 0.3, h: 0.7 })),
  ];
  const hot = furniture.filter((f) => f.kind === 'hearth' || f.kind === 'forge' || f.kind === 'oven').map((f) => corners({ ...f, w: f.w + 0.16, h: f.h + 0.3 }));
  // (the flagstones before a hearth, as they are drawn: a step wider and deeper than it)
  const stones = furniture.filter((f) => f.kind === 'hearth' || f.kind === 'oven').map((f) => corners({ x: f.x - Math.sin(f.a) * 0.5, y: f.y + Math.cos(f.a) * 0.5, w: f.w + 1.3, h: f.h + 1, a: f.a }));
  const rugs = of('rug').map((r) => corners(r));
  const doorways = doors.map((d) => corners({ ...d, w: d.w + 0.4, h: 2 }));
  for (const [n, room] of of('floor').entries()) {
    if (!room.room || room.raised) continue;
    const { poly } = room;
    const c = { x: poly.reduce((s, p) => s + p.x, 0) / poly.length, y: poly.reduce((s, p) => s + p.y, 0) / poly.length };
    // (its own numbers, one after the other)
    const roll = makeRng(hashKey(`${placeSalt(c.x, c.y)}:${n}`, 71));
    const here = furniture.filter((f) => pointInPoly(f, poly));
    const area = Math.abs(poly.reduce((s, p, j) => s + p.x * poly[(j + 1) % poly.length].y - p.y * poly[(j + 1) % poly.length].x, 0)) / 2;
    const edges = walls.filter((w) => gapTo(c, w[0], w[1], w[2], w[3]) < 12).map((w) => corners(asBox(w)));
    /** Lays a thing down if its place is free. */
    const lay = (kind: string, x: number, y: number, a: number, onDoor = false) => {
      const { w, h, drawn } = LYING[kind];
      const box = corners({ x, y, w: drawn[0], h: drawn[1], a });
      if (!box.every((p) => pointInPoly(p, poly))) return false;
      // (what hangs: a little less, for the wall it hangs on)
      const wide = corners({ x, y, w: drawn[0] + OFF_WALL * 2, h: drawn[1] + (kind.startsWith('hang') ? 0.5 : OFF_WALL * 2), a });
      if (edges.some((e) => meet(wide, e))) return false;
      if (!ON_STONES.has(kind) && stones.some((t) => meet(box, t))) return false;
      // (boots stand by the bed, not out on a rug)
      if (kind === 'lie-boots' && rugs.some((t) => meet(box, t))) return false;
      const under = FLAT.has(kind);
      if ((under ? hot : taken).some((t) => meet(box, t)) || (!onDoor && doorways.some((t) => meet(box, t)))) return false;
      if (under) {
        if (rugs.some((t) => meet(box, t))) return false;
        // (something may lie on it, but not dirt on dirt)
        rugs.push(box);
      } else taken.push(box);
      out.push({ t: 'furniture', kind, x, y, w, h, a, bid });
      return true;
    };
    /** Near a thing: beside it, `n` tries. */
    const by = (kind: string, f: Turned, tries = 16, far = 0.5) => {
      for (let t = 0; t < tries; t++) {
        const s = LYING[kind].drawn;
        const pelt = kind === 'lie-pelt';
        const r = pelt ? 0.35 + roll() * far : Math.max(...s) / 2 + 0.08 + roll() * far;
        const side = Math.floor(roll() * 4);
        const [u, v] = side % 2 ? [(side - 2) * (f.w / 2 + r), (roll() - 0.5) * f.h] : [(roll() - 0.5) * f.w, (side - 1) * (f.h / 2 + r)];
        if (lay(kind, f.x + Math.cos(f.a) * u - Math.sin(f.a) * v, f.y + Math.sin(f.a) * u + Math.cos(f.a) * v, pelt ? f.a + (roll() - 0.5) * 0.5 : roll() * Math.PI * 2)) return true;
      }
      return false;
    };
    /** On or against a free stretch of the room's walls: near a thing, if given. */
    const along = (kind: string, near?: Point) => {
      const { drawn } = LYING[kind];
      const hung = kind.startsWith('hang');
      const spots: (Turned & { d: number })[] = [];
      poly.forEach((p, j) => {
        const q = poly[(j + 1) % poly.length];
        const L = Math.hypot(q.x - p.x, q.y - p.y);
        const u = { x: (q.x - p.x) / L, y: (q.y - p.y) / L };
        // (into the room)
        const s = pointInPoly({ x: (p.x + q.x) / 2 - u.y * 0.1, y: (p.y + q.y) / 2 + u.x * 0.1 }, poly) ? 1 : -1;
        const m = { x: -u.y * s, y: u.x * s };
        const deep = (hung ? drawn[1] : drawn[0]) / 2 + (hung ? 0.3 : OFF_WALL + 0.02);
        const long = hung ? drawn[0] : drawn[1];
        for (let t = long / 2 + OFF_WALL; t <= L - long / 2 - OFF_WALL; t += 0.5) {
          const at = { x: p.x + u.x * t, y: p.y + u.y * t };
          // (only where there is a wall: not at a bay's open side)
          if (![-0.45, 0, 0.45].every((k) => walls.some((w) => gapTo({ x: at.x + u.x * k * long, y: at.y + u.y * k * long }, w[0], w[1], w[2], w[3]) < 0.1))) continue;
          const x = at.x + m.x * deep;
          const y = at.y + m.y * deep;
          spots.push({ x, y, w: 0, h: 0, a: Math.atan2(-m.x, m.y) + (hung ? 0 : Math.PI / 2), d: roll() * 2 + (near ? Math.hypot(near.x - x, near.y - y) : 0) });
        }
      });
      return spots.sort((a, b) => a.d - b.d).some((z) => lay(kind, z.x, z.y, z.a));
    };
    /** Anywhere out on the floor. */
    const about = (kind: string, n: number) => {
      const xs = poly.map((p) => p.x);
      const ys = poly.map((p) => p.y);
      const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
      for (let j = 0; j < n; j++) for (let t = 0; t < 30; t++) if (lay(kind, x0 + roll() * (Math.max(...xs) - x0), y0 + roll() * (Math.max(...ys) - y0), roll() * Math.PI * 2, kind === 'lie-straw')) break;
    };
    const find = (...kinds: string[]) => here.find((f) => kinds.includes(f.kind));

    // ---- what there is, by what stands in the room ----
    for (const d of doors) {
      // (the front door's: it leads out)
      const out1 = [1, -1].map((s) => ({ x: d.x - Math.sin(d.a) * s * 0.7, y: d.y + Math.cos(d.a) * s * 0.7 }));
      const inn = out1.find((p) => pointInPoly(p, poly));
      if (!inn || !MATS.has(type) || room.room === 'forge' || of('floor').some((q) => q !== room && out1.some((p) => p !== inn && pointInPoly(p, q.poly)))) continue;
      lay('lie-mat', d.x + (inn.x - d.x) * 1.2, d.y + (inn.y - d.y) * 1.2, d.a, true);
    }
    const forge = find('forge');
    const anvil = find('anvil');
    if (forge) {
      for (const f of here.filter((q) => q.kind === 'coal')) by('lie-coal', f);
      if (anvil) for (let k = 0; k < 3; k++) by('lie-scrap', anvil);
      by('lie-ash', forge, 50, 0.9);
      by('lie-coal', forge, 50, 0.9);
      for (const f of here.filter((q) => q.kind === 'workbench' || q.kind === 'goods')) by('lie-scrap', f);
      along('lie-broom');
      // (what was swept or thrown aside: at the foot of the walls)
      along('lie-coal', forge);
      along('lie-scrap');
      along('lie-scrap');
    }
    const at = room.room;
    const kitchen = at === 'kitchen' || at === 'main room';
    const hearth = find('hearth', 'oven');
    if (hearth) {
      if (hearth.kind === 'hearth') {
        if (at !== 'kitchen' && roll() < 0.7) by('lie-pelt', hearth, 60, 1.8);
        by('lie-ash', hearth, 4);
      }
      if (kitchen) along('hang-herbs', hearth);
      if (at === 'kitchen' && type !== 'house') along('hang-meat', hearth);
      along('lie-broom', hearth);
    }
    for (const f of here.filter((q) => q.kind === 'firewood')) by('lie-chips', f);
    const beds = here.filter((f) => f.kind === 'bed');
    for (const [j, f] of beds.entries()) {
      // (a row of bunks: something by every other one)
      if (beds.length > 3 && j % 2) continue;
      if (beds.length <= 3 && roll() < 0.75) by('lie-pelt', f, 40);
      by('lie-boots', f, 40, 0.15);
      if (roll() < 0.6) by('lie-clothes', f);
    }
    // (something underfoot by a home's table)
    if (at === 'main room' || at === 'living room') for (const f of here.filter((q) => q.kind === 'table').slice(0, 1)) if (roll() < 0.8) by('lie-pelt', f, 40);
    // (a corner to sit in: a tall candle by the chair, books and yarn along the wall)
    const chair = find('armchair');
    if (chair) {
      by('lie-pelt', chair, 60);
      along('lie-candle', chair);
      along('lie-books', chair);
      along('lie-yarn', chair);
    }
    if (beds.length) along('hang-clothes', beds[0]);
    if (find('cradle') || (beds.length > 1 && roll() < 0.6)) by('lie-toys', find('cradle') ?? beds[1], 16);
    if (kitchen) for (const f of here.filter((q) => q.kind === 'counter').slice(0, 1)) by('lie-greens', f);
    const desk = find('desk');
    if (desk) {
      by('lie-papers', desk);
      along('lie-books', desk);
    }
    if (at === 'library') for (let j = 0; j < 3; j++) along('lie-books');
    if (at === 'nave' || at === 'great hall') {
      const altar = find('altar');
      if (altar) for (let j = 0; j < 6; j++) by(['lie-candles', 'lie-cushion', 'lie-flowers'][j % 3], altar, 30, 1);
      for (let j = 0; j < 6; j++) along('hang-banner');
      // (to kneel on, here and there by the pews; flowers and candles where people stop)
      for (const f of here.filter((q) => q.kind === 'pew')) for (const u of [-0.5, 0.5]) if (roll() < 0.45) lay('lie-cushion', f.x + Math.cos(f.a) * u - Math.sin(f.a) * 0.95, f.y + Math.sin(f.a) * u + Math.cos(f.a) * 0.95, f.a);
      for (const f of here.filter((q) => q.kind === 'candle stand' || q.kind === 'font')) by(roll() < 0.6 ? 'lie-flowers' : 'lie-candles', f, 24, 0.2);
    }
    if (at === 'stable' || at === 'barn' || at === 'tack room') {
      for (let j = 0; j < 3; j++) along('hang-tack');
      for (const f of here.filter((q) => q.kind === 'stall')) {
        by('lie-dung', f, 20, 1);
        by('lie-hooves', f, 20, 1.6);
      }
      for (const f of here.filter((q) => q.kind === 'stall' || q.kind === 'hay')) by('lie-straw', f, 12, 1.2);
      about('lie-straw', Math.min(12, Math.round(area / 5)));
      along('lie-rope');
      along('lie-broom');
    }
    if (at === 'mill floor' || (type === 'mill' && at === 'storeroom')) {
      const stones = find('millstone');
      if (stones) for (let j = 0; j < 3; j++) by(j ? 'lie-flour' : 'lie-grain', stones, 30, 0.8);
      for (const f of here.filter((q) => q.kind === 'heap' || q.kind === 'stores')) by('lie-flour', f, 20, 0.4);
      for (let j = 0; j < 2; j++) along('lie-grain');
      along('lie-rope');
      along('lie-broom');
    }
    if (/guard room|armoury|lookout|tower room|barracks/.test(at) && type !== 'temple') {
      if (type === 'keep' || type === 'tower') along('hang-banner');
      along('lie-arrows');
      along('lie-rope');
    }
    if (at === 'shop floor') {
      const ware = here.find((q) => q.kind === 'side table')?.v ?? 0;
      for (let j = 0; j < 2; j++) along(HUNG[ware] ?? 'hang-wares');
      for (const f of here.filter((q) => q.kind === 'goods')) by('lie-straw', f, 20, 0.3);
      along('lie-broom');
    }
    if (at === 'woodshed') about('lie-chips', Math.min(4, Math.round(area / 5)));
    if (type !== 'mill' && /storeroom|woodshed|pantry/.test(at) && here.length) {
      if (type !== 'house') along('lie-rope');
      by('lie-straw', here[Math.floor(roll() * here.length)], 16);
      along('lie-broom');
    }
    if (room.room === 'workshop') for (const f of here.filter((q) => q.kind === 'workbench')) by('lie-scrap', f);
  }
}

const asBox = ([x1, y1, x2, y2]: number[]): Turned => ({ x: (x1 + x2) / 2, y: (y1 + y2) / 2, w: Math.hypot(x2 - x1, y2 - y1), h: 0.01, a: Math.atan2(y2 - y1, x2 - x1) });
/** How far a point is from a wall. */
function gapTo(p: Point, x1: number, y1: number, x2: number, y2: number) {
  const l = (x2 - x1) ** 2 + (y2 - y1) ** 2;
  const t = l ? Math.max(0, Math.min(1, ((p.x - x1) * (x2 - x1) + (p.y - y1) * (y2 - y1)) / l)) : 0;
  return Math.hypot(p.x - x1 - (x2 - x1) * t, p.y - y1 - (y2 - y1) * t);
}
