// Small things worked out from the seed, never stored in the map (shared/rooms.ts keeps the
// map small): mugs, plates and food along a bar or counter, a mug left on a bench, coal and slag on the floor round
// a forge; rows of barrels or crates drawn one a square; and, without the art, which drawn
// shape stands in for the newer kinds of furniture. Every screen works out the same.

import type { Feature } from '../../../shared/places.ts';
import { furnitureKey, hashKey, placeSalt } from '../../../shared/art.ts';
import { pointInPoly } from '../../../shared/shapes.ts';

type Furniture = Extract<Feature, { t: 'furniture' }>;

/** A small picture: the art key, its middle, size and turn (map units, radians). */
export interface Bit {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
  a: number;
  /** Which of its pictures (else from the seed). */
  v?: number;
}

/** Rows of one thing (a record `w` squares long): the thing each square holds. */
export const ROWS: Record<string, string> = { barrels: 'barrel', crates: 'crate' };

/** Without the art: the drawn shape a newer kind borrows. */
export const DRAWN_AS: Record<string, string> = {
  stool: 'chair',
  armchair: 'chair',
  cupboard: 'shelf',
  'side table': 'table',
  'wine rack': 'rack',
  'tool rack': 'rack',
  keg: 'barrel',
  cauldron: 'urn',
  quench: 'urn',
  bellows: 'sack',
  coal: 'ore',
  wardrobe: 'shelf',
  nightstand: 'chest',
  washstand: 'chest',
  cradle: 'chest',
  loom: 'desk',
  'saddle stand': 'chest',
  'armor stand': 'urn',
  'candle stand': 'urn',
  lantern: 'crate',
  hoist: 'crate',
  font: 'urn',
  'spinning wheel': 'grindstone',
  'training dummy': 'urn',
  'archery target': 'barrel',
  quiver: 'urn',
  orb: 'urn',
  'magic circle': 'circle',
  bookshelf: 'shelf',
  stage: 'rug',
  lute: 'urn',
  harp: 'urn',
  drum: 'barrel',
  mushrooms: 'urn',
  herbs: 'urn',
};

/** Without the art: heaps drawn as the things in them, one a square. */
export const HEAP_OF: Record<string, string[]> = { heap: ['crate', 'sack', 'barrel', 'crate'], stores: ['crate', 'sack', 'barrel'] };

/**
 * From this `v` on, a piece is one of a second list of pictures: a rack one of the pack's big weapon
 * racks (the smaller ones hang tools), the others a set piece (scripts/art/rooms.ts): a workbench
 * with work on it, a made bed, a forge under its hood.
 */
const SECOND = 12;
const SECOND_KEY: Record<string, string> = {
  rack: 'wall-rack', forge: 'set-forge', bellows: 'set-bellows', anvil: 'set-anvil', quench: 'set-quench', coal: 'set-coal', workbench: 'set-bench', 'tool rack': 'set-tools',
  'side table': 'set-ware', goods: 'set-iron', stores: 'set-stores', millstone: 'set-mill', hearth: 'set-hearth', bed: 'set-bed', cupboard: 'set-cupboard',
  sack: 'set-sack', heap: 'set-heap', hay: 'set-hay', wheelbarrow: 'set-barrow', 'plant pot': 'set-flowers',
};

/** The picture a piece of furniture gets: its key and which one. (What lies about, map/lived.ts, has keys of its own.) */
export const pictureOf = (f: Furniture): { key: string; v?: number } => {
  const second = f.v !== undefined && f.v >= SECOND ? SECOND_KEY[f.kind] : undefined;
  return second ? { key: second, v: f.v! - SECOND } : { key: /^(lie|hang)-/.test(f.kind) ? f.kind : furnitureKey(f.kind), v: f.v };
};
/** Whether it is a set piece: everything on it is already in its picture. */
const isSet = (f: Furniture) => pictureOf(f).key.startsWith('set-');

/** What lies on a shop's counter, by its wares (a counter's `v` in threes: shared/rooms.ts): a bit of everything, cloth and papers, food, tools. */
const WARES: [key: string, v?: number][][] = [
  [['top-bar', 1], ['top-tools'], ['top-bar', 4]],
  [['top-bar', 4], ['top-bar', 3]],
  [['top-bar', 2], ['top-bar', 1], ['top-kitchen']],
  [['top-tools'], ['top-tools'], ['top-bar', 4]],
];

const SEATS = new Set(['chair', 'armchair', 'stool']);

/**
 * Where a piece is drawn: benches and chairs drawn up to their table (the pictures are narrower
 * than their square), a seat turned well off square (someone just got up: shared/tavern.ts)
 * pushed back a little instead, one turned the most the grid allows pushed back further and turned
 * more; seats kept turned at all (an inn's) a little off their marks; everything else where it is.
 * (Drawing only: what blocks stays on its squares.)
 */
export function drawnAt(f: Furniture, base = 0): Furniture {
  // (the pictures are narrower than their square: drawn up to the table's or the bar's edge)
  const pull = f.kind === 'bench' ? 0.22 : f.kind === 'chair' ? 0.2 : f.kind === 'stool' ? 0.32 : 0;
  if (!pull && !SEATS.has(f.kind)) return f;
  // (square to its building, which may stand turned in a village: `base`)
  const q = base + (Math.PI / 2) * Math.round((f.a - base) / (Math.PI / 2));
  const off = f.a - q;
  // (its back is towards (sin q, -cos q); a little off its mark each, from its own turn: two
  // numbers in [-1, 1))
  const j = (k: number) => ((Math.abs(Math.sin(f.a * k + f.x * 1.7 + f.y * 2.3)) * 1000) % 2) - 1;
  const loose = off === 0 ? 0 : f.kind === 'stool' ? 0.12 : f.kind === 'bench' ? 0.04 : 0.05;
  // (a chair kept turned 0.44, the most the grid allows: someone just got up, it's turned further)
  const away = f.kind === 'chair' && Math.abs(off) > 0.43;
  const by = (Math.abs(off) < 0.33 || f.kind === 'stool' ? -pull : away ? 0.25 : 0.08) + (f.kind === 'bench' ? Math.abs(j(37)) * loose * 2 : j(37) * loose);
  const side = j(53) * loose;
  const a = away ? f.a + Math.sign(off) * (0.15 + Math.abs(j(71)) * 0.5) : f.a;
  return by || side ? { ...f, a, x: f.x + Math.sin(q) * by + Math.cos(q) * side, y: f.y - Math.cos(q) * by + Math.sin(q) * side } : f;
}

/** The turn of the building each piece stands in (by its `bid`): 0 for one standing square. */
export function buildingTurns(features: readonly { t: string }[]): (f: Furniture) => number {
  const turn = new Map<string, number>();
  for (const b of features) if (b.t === 'building') {
    const bb = b as Extract<Feature, { t: 'building' }>;
    const [p, q] = bb.poly;
    if (bb.id) turn.set(bb.id, bb.spec?.u ? Math.atan2(bb.spec.u.y, bb.spec.u.x) : bb.poly.length === 4 ? Math.atan2(q.y - p.y, q.x - p.x) : 0);
  }
  return (f) => (f.bid ? (turn.get(f.bid) ?? 0) : 0);
}

/** A number in [0, 1) from the seed, the thing's place and a counter. */
const rand = (seed: number, f: { x: number; y: number }, i: number) => hashKey(`${placeSalt(f.x, f.y)}:${i}`, seed) / 4294967296;

/** A chair knocked over now and then (one in about twenty-five), drawn lying beside its place. */
export const fallenChair = (f: Furniture, seed: number) => f.kind === 'chair' && rand(seed, f, 77) < 0.04;

/** The middles of the squares of a piece `w` long (along its own x), as furniture of `kind` (1×1). */
export function squaresOf(f: Furniture, kind: string, seed: number): Furniture[] {
  const ux = Math.cos(f.a);
  const uy = Math.sin(f.a);
  const vx = -uy;
  const vy = ux;
  const out: Furniture[] = [];
  for (let j = 0; j < Math.round(f.h); j++)
    for (let i = 0; i < Math.round(f.w); i++) {
      const s = i - (f.w - 1) / 2;
      const t = j - (f.h - 1) / 2;
      const x = f.x + ux * s + vx * t;
      const y = f.y + uy * s + vy * t;
      const k = rand(seed, { x, y }, 7);
      out.push({ t: 'furniture', kind, x, y, w: 1, h: 1, a: f.a + (k - 0.5) * 0.5, s: 0.9 + k * 0.15 });
    }
  return out;
}

/**
 * The small things on or round a piece of furniture (none for most); `room`: the floor it stands
 * on, if known, and what that room is for.
 */
export function bitsOf(f: Furniture, seed: number, room?: { x: number; y: number }[], use?: string): Bit[] {
  const ux = Math.cos(f.a);
  const uy = Math.sin(f.a);
  // (the way it faces: away from the wall at its back)
  const fx = -uy;
  const fy = ux;
  const out: Bit[] = [];
  if (isSet(f)) return out;
  if (f.kind === 'counter' && use === 'kitchen') {
    // A kitchen's counter: boards of chopped food and a pan along it, and hams and sausages hung
    // from the beam over its back.
    for (let i = 0; i < Math.round(f.w); i++) {
      if (rand(seed, f, i) > 0.85) continue;
      const s = i - (f.w - 1) / 2 + (rand(seed, f, i + 20) - 0.5) * 0.25;
      out.push({ key: 'top-kitchen', x: f.x + ux * s + fx * 0.08, y: f.y + uy * s + fy * 0.08, w: 0.9, h: 0.9, a: f.a + (rand(seed, f, i + 40) - 0.5) * 0.6 });
    }
    const n = 2 + Math.floor(rand(seed, f, 7) * 3);
    for (let i = 0; i < n; i++) {
      const s = ((i + 0.5) / n - 0.5) * (f.w - 0.4) + (rand(seed, f, i + 120) - 0.5) * 0.1;
      const o = -f.h / 2 + 0.5;
      const k = 0.75 + rand(seed, f, i + 130) * 0.2;
      out.push({ key: 'top-hung', x: f.x + ux * s + fx * o, y: f.y + uy * s + fy * o, w: k, h: k, a: f.a + (rand(seed, f, i + 140) - 0.5) * 0.7 });
    }
  } else if (f.kind === 'counter' && use === 'shop floor') {
    // A shop's: what it sells, one lot a square, and a gap to pay over.
    const wares = WARES[Math.floor((f.v ?? 0) / 3) % WARES.length];
    for (let i = 0; i < Math.round(f.w); i++) {
      if (rand(seed, f, i) > 0.8) continue;
      const s = i - (f.w - 1) / 2 + (rand(seed, f, i + 20) - 0.5) * 0.2;
      const [key, v] = wares[Math.floor(rand(seed, f, i + 60) * wares.length)];
      out.push({ key, v, x: f.x + ux * s, y: f.y + uy * s, w: 0.72, h: 0.72, a: f.a + (rand(seed, f, i + 40) - 0.5) * 0.6 });
    }
  } else if (f.kind === 'desk') {
    // Books, papers, a pen.
    const s = (rand(seed, f, 2) - 0.5) * (f.w - 1.1);
    out.push({ key: 'top-bar', v: rand(seed, f, 1) < 0.6 ? 3 : 4, x: f.x + ux * s, y: f.y + uy * s, w: 0.72, h: 0.72, a: f.a + (rand(seed, f, 3) - 0.5) * 0.5 });
  } else if (f.kind === 'table' && (use === 'guard room' || use === 'barracks' || use === 'lookout')) {
    // The watch's game of dominoes.
    out.push({ key: 'top-bar', v: 0, x: f.x, y: f.y, w: 0.8, h: 0.8, a: f.a + (rand(seed, f, 3) - 0.5) * 0.8 });
  } else if (f.kind === 'bar' || f.kind === 'counter') {
    for (let i = 0; i < Math.round(f.w); i++) {
      if (rand(seed, f, i) > 0.7) continue;
      const s = i - (f.w - 1) / 2 + (rand(seed, f, i + 20) - 0.5) * 0.3;
      // (a bar holds mugs and a jug, now and then a plate: not a laid table)
      const mug = f.kind === 'bar' && rand(seed, f, i + 60) < 0.7;
      out.push({ key: mug ? 'top-mug' : 'top-bar', x: f.x + ux * s, y: f.y + uy * s, w: mug ? 1 : 0.8, h: mug ? 1 : 0.8, a: f.a + (rand(seed, f, i + 40) - 0.5) * 0.8 });
    }
  } else if (f.kind === 'table' && rand(seed, f, 1) < 0.3) {
    // A mug left on a small table now and then (on a cleared one: someone's still drinking).
    const s = (rand(seed, f, 2) - 0.5) * (f.w - 0.7);
    out.push({ key: 'top-mug', x: f.x + ux * s, y: f.y + uy * s, w: 1, h: 1, a: rand(seed, f, 3) * Math.PI * 2 });
  } else if (f.kind === 'bench' && rand(seed, f, 1) < 0.3) {
    // A mug left on a bench, now and then.
    const s = (rand(seed, f, 2) - 0.5) * (f.w - 0.6);
    out.push({ key: 'top-mug', x: f.x + ux * s, y: f.y + uy * s, w: 1, h: 1, a: rand(seed, f, 3) * Math.PI * 2 });
  } else if (f.kind === 'chair' && room && !fallenChair(f, seed) && rand(seed, f, 1) < 0.09) {
    // Now and then something on the floor by a chair: a mug on its side, a dropped cloak, a broom.
    const side = rand(seed, f, 2) < 0.5 ? -1 : 1;
    const back = 0.15 + rand(seed, f, 4) * 0.2;
    const x = f.x + ux * side * 0.6 - fx * back;
    const y = f.y + uy * side * 0.6 - fy * back;
    if (pointInPoly({ x, y }, room)) {
      const mug = rand(seed, f, 3) < 0.55;
      out.push({ key: mug ? 'top-mug' : 'floor-litter', x, y, w: mug ? 0.85 : 0.8, h: mug ? 0.85 : 0.8, a: rand(seed, f, 5) * Math.PI * 2 });
    }
  } else if (f.kind === 'workbench') {
    // A toolbox at one end, a hammer or clamp at the other.
    const end = rand(seed, f, 3) < 0.5 ? -1 : 1;
    const half = f.w / 2 - 0.45;
    out.push({ key: 'top-tools', x: f.x + ux * half * end, y: f.y + uy * half * end, w: 0.8, h: 0.8, a: f.a + (rand(seed, f, 4) - 0.5) * 0.6 });
    out.push({ key: 'top-tools', x: f.x - ux * half * end * 0.6, y: f.y - uy * half * end * 0.6, w: 0.65, h: 0.65, a: f.a + rand(seed, f, 5) * Math.PI * 2 });
  } else if (f.kind === 'oven') {
    // Hams and strings of sausages hung from the beam by the oven, to smoke: a row along the wall
    // at one side of it, now and then a shorter one at the other.
    const first = rand(seed, f, 3) < 0.5 ? -1 : 1;
    for (const [side, n] of [[first, 3 + Math.floor(rand(seed, f, 4) * 2)], [-first, rand(seed, f, 5) < 0.5 ? 2 : 0]]) {
      for (let i = 0; i < n; i++) {
        const s = side * (f.w / 2 + 0.3 + i * 0.36 + (rand(seed, f, i + 80) - 0.5) * 0.08);
        const o = -f.h / 2 + 0.32 + (rand(seed, f, i + 90) - 0.5) * 0.12;
        const k = 0.75 + rand(seed, f, i + 100) * 0.2;
        // (only inside its own room, a little clear of the wall at the row's end)
        const far = s + side * 0.3;
        if (!room || !pointInPoly({ x: f.x + ux * far + fx * o, y: f.y + uy * far + fy * o }, room)) break;
        out.push({ key: 'top-hung', x: f.x + ux * s + fx * o, y: f.y + uy * s + fy * o, w: k, h: k, a: f.a + (rand(seed, f, i + 110) - 0.5) * 0.7 });
      }
    }
  } else if (f.kind === 'forge') {
    const n = 4 + Math.floor(rand(seed, f, 0) * 4);
    for (let i = 0; i < n; i++) {
      const out1 = f.h / 2 + 0.2 + rand(seed, f, i + 10) * 1.4;
      const side = (rand(seed, f, i + 30) - 0.5) * (f.w + 1);
      const k = 0.35 + rand(seed, f, i + 50) * 0.35;
      out.push({ key: 'coal-bits', x: f.x + fx * out1 + ux * side, y: f.y + fy * out1 + uy * side, w: k, h: k, a: rand(seed, f, i + 70) * Math.PI * 2 });
    }
  }
  return out;
}

/** A piece's drawing size (small clutter is drawn 0.85 to 1.15 times, around its centre). */
export const sizeOf = (f: { s?: number }) => (typeof f.s === 'number' && Number.isFinite(f.s) ? Math.min(1.15, Math.max(0.85, f.s)) : 1);
