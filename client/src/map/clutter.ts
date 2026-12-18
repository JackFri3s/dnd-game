// Small things worked out from the seed, never stored in the map (shared/furnish.ts keeps the
// map small): mugs, plates and food along a bar or counter, coal and slag on the floor round
// a forge; rows of barrels or crates drawn one a square; and, without the art, which drawn
// shape stands in for the newer kinds of furniture. Every screen works out the same.

import type { Feature } from '../../../shared/places.ts';
import { hashKey, placeSalt } from '../../../shared/art.ts';

type Furniture = Extract<Feature, { t: 'furniture' }>;

/** A small picture: the art key, its middle, size and turn (map units, radians). */
export interface Bit {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
  a: number;
}

/** Rows of one thing (a record `w` squares long): the thing each square holds. */
export const ROWS: Record<string, string> = { barrels: 'barrel', crates: 'crate' };

/** Without the art: the drawn shape a newer kind borrows. */
export const DRAWN_AS: Record<string, string> = {
  stool: 'chair',
  cupboard: 'shelf',
  'side table': 'table',
  'wine rack': 'rack',
  'tool rack': 'rack',
  keg: 'barrel',
  cauldron: 'urn',
  quench: 'urn',
  bellows: 'sack',
  coal: 'ore',
};

/** Without the art: heaps drawn as the things in them, one a square. */
export const HEAP_OF: Record<string, string[]> = { heap: ['crate', 'sack', 'barrel', 'crate'], stores: ['crate', 'sack', 'barrel'] };

/** A number in [0, 1) from the seed, the thing's place and a counter. */
const rand = (seed: number, f: { x: number; y: number }, i: number) => hashKey(`${placeSalt(f.x, f.y)}:${i}`, seed) / 4294967296;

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

/** The small things on or round a piece of furniture (none for most). */
export function bitsOf(f: Furniture, seed: number): Bit[] {
  const ux = Math.cos(f.a);
  const uy = Math.sin(f.a);
  // (the way it faces: away from the wall at its back)
  const fx = -uy;
  const fy = ux;
  const out: Bit[] = [];
  if (f.kind === 'bar' || f.kind === 'counter') {
    for (let i = 0; i < Math.round(f.w); i++) {
      if (rand(seed, f, i) > 0.7) continue;
      const s = i - (f.w - 1) / 2 + (rand(seed, f, i + 20) - 0.5) * 0.3;
      out.push({ key: 'top-bar', x: f.x + ux * s, y: f.y + uy * s, w: 0.8, h: 0.8, a: f.a + (rand(seed, f, i + 40) - 0.5) * 0.8 });
    }
  } else if (f.kind === 'workbench') {
    // A toolbox at one end, a hammer or clamp at the other.
    const end = rand(seed, f, 3) < 0.5 ? -1 : 1;
    const half = f.w / 2 - 0.45;
    out.push({ key: 'top-tools', x: f.x + ux * half * end, y: f.y + uy * half * end, w: 0.8, h: 0.8, a: f.a + (rand(seed, f, 4) - 0.5) * 0.6 });
    out.push({ key: 'top-tools', x: f.x - ux * half * end * 0.6, y: f.y - uy * half * end * 0.6, w: 0.65, h: 0.65, a: f.a + rand(seed, f, 5) * Math.PI * 2 });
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
