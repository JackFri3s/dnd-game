// Small hand-arranged groups of things (pieces) that the village generator puts at named spots:
// beside a door, against a side or back wall, in a yard, on the square, by a stall row, at the
// well, by the street, in a farmyard or at a field gate. Structure (roads, plots, houses, yards)
// comes from rules in shared/generate.ts; the detail comes from these pieces, never from
// scattering things about.
//
// HOW TO ADD A PIECE: add an entry to PIECES below.
// - `fits`: the spot kinds it may stand at (Spot), `size`: its box in squares [along, out].
// - The box: x runs along the spot's line (a wall, the street, a stall row), 0 in the middle;
//   y runs out from it (0 at the wall). With `centred` the box is centred on the spot instead
//   (free spots: a yard, the square, the well).
// - Items: furniture kinds from FURNITURE_KINDS in shared/art.ts (art is already mapped for them).
//   `k` lists alternatives (one is picked), `p` is the chance it appears (default always), `w`/`h`
//   whole squares (w along its angle), `a` its angle in degrees (0 = along x), `j` how much its
//   angle may wobble in degrees (default 6). Items in a piece never overlap: keep their boxes
//   (each about w × h) apart by at least 0.05.
// - `bed` makes a garden bed (a small field with rows), `pen` a fenced pen with a gap for a gate,
//   `track` a short track (1 square wide) running out along y.
// - Every piece can be mirrored and, at free spots, turned a quarter at a time (8 ways); it is
//   all or nothing: if a required item doesn't fit, the piece isn't put down.
// Keep pieces small (1–4 squares or so) so they combine without being recognised.
import type { Point } from './geometry.ts';
import type { Rng } from './random.ts';

export type Spot = 'door' | 'shop door' | 'side wall' | 'back wall' | 'yard' | 'square edge' | 'stall row' | 'square' | 'well' | 'street' | 'farmyard' | 'smithy' | 'field gate';

export interface PieceItem {
  k?: string[];
  x: number;
  y: number;
  w?: number;
  h?: number;
  a?: number;
  p?: number;
  j?: number;
  bed?: ('green' | 'soil' | 'gold')[];
  pen?: boolean;
  track?: boolean;
}

export interface Piece {
  name: string;
  fits: Spot[];
  size: [number, number];
  centred?: boolean;
  /** How often it's picked among the pieces for a spot (default 1). */
  weight?: number;
  items: PieceItem[];
}

const STOCK = ['goods', 'crate', 'sack'];

export const PIECES: Piece[] = [
  // ---- the market ----
  {
    name: 'stall with crates',
    fits: ['stall row'],
    size: [5, 2],
    weight: 2,
    items: [
      { k: ['market stall'], x: -0.75, y: 1, w: 3, h: 2, j: 3 },
      { k: STOCK, x: 1.55, y: 0.55 },
      { k: ['crate', 'barrel', 'goods'], x: 1.55, y: 1.6, p: 0.7 },
    ],
  },
  {
    name: 'pair of stalls with sacks',
    fits: ['stall row'],
    size: [6, 2],
    items: [
      { k: ['small stall'], x: -1.95, y: 1, w: 2, h: 2, j: 3 },
      { k: ['sack', 'goods'], x: 0, y: 0.55 },
      { k: ['sack', 'bucket'], x: 0, y: 1.6, p: 0.6 },
      { k: ['small stall'], x: 1.95, y: 1, w: 2, h: 2, j: 3 },
    ],
  },
  {
    name: 'stall and handcart',
    fits: ['stall row'],
    size: [6, 3],
    items: [
      { k: ['market stall'], x: -1.4, y: 1, w: 3, h: 2, j: 3 },
      { k: ['handcart'], x: 1.9, y: 1.5, w: 2, h: 3, a: 0, j: 14 },
    ],
  },
  {
    name: 'parked wagon',
    fits: ['square', 'farmyard'],
    size: [8, 3.4],
    centred: true,
    items: [
      { k: ['wagon'], x: -1, y: 0, w: 3, h: 6, a: 90, j: 3 },
      { k: STOCK, x: 2.6, y: -0.55 },
      { k: ['crate', 'barrel'], x: 2.6, y: 0.55, p: 0.6 },
    ],
  },
  {
    name: 'handcart with sacks',
    fits: ['square', 'square edge', 'yard', 'farmyard'],
    size: [4.4, 3.4],
    centred: true,
    items: [
      { k: ['handcart', 'farm cart'], x: -0.9, y: 0, w: 2, h: 3, j: 10 },
      { k: ['sack', 'goods'], x: 1.3, y: -0.6, p: 0.8 },
      { k: ['sack', 'crate'], x: 1.3, y: 0.55, p: 0.4 },
    ],
  },
  {
    name: 'well corner',
    fits: ['well'],
    size: [7, 6],
    centred: true,
    items: [
      { k: ['bench'], x: 0, y: 2.1, w: 2, h: 1, j: 8 },
      { k: ['bucket'], x: 1.9, y: 0.6, p: 0.8 },
      { k: ['trough'], x: -2.4, y: 0, w: 2, h: 1, a: 90, p: 0.7, j: 4 },
      { k: ['barrel', 'bucket'], x: 1.2, y: -1.8, p: 0.6 },
    ],
  },
  {
    name: 'heap of goods',
    fits: ['square', 'square edge', 'door', 'back wall'],
    size: [3, 1],
    items: [
      { k: ['barrel', 'crate'], x: -1.08, y: 0.55, p: 0.7 },
      { k: STOCK, x: 0, y: 0.55 },
      { k: ['sack', 'barrel', 'goods'], x: 1.08, y: 0.55, p: 0.6 },
    ],
  },
  // ---- by the doors ----
  {
    name: 'barrels by the door',
    fits: ['door', 'side wall', 'smithy'],
    size: [2, 1],
    weight: 1.5,
    items: [
      { k: ['barrel'], x: -0.55, y: 0.55 },
      { k: ['barrel', 'bucket'], x: 0.55, y: 0.55, p: 0.7 },
    ],
  },
  {
    name: 'crate and sack',
    fits: ['door', 'back wall', 'square edge'],
    size: [2, 1],
    items: [
      { k: ['crate'], x: -0.55, y: 0.55 },
      { k: ['sack', 'goods'], x: 0.55, y: 0.55, p: 0.8 },
    ],
  },
  {
    name: 'bench and pot',
    fits: ['door'],
    size: [3, 1],
    weight: 1.2,
    items: [
      { k: ['bench'], x: -0.5, y: 0.55, w: 2, h: 1, j: 2 },
      { k: ['urn', 'bucket'], x: 1, y: 0.55, p: 0.6 },
    ],
  },
  {
    name: 'shop sign and wares',
    fits: ['shop door'],
    size: [3, 1],
    items: [
      { k: ['sign'], x: -1.05, y: 0.55, j: 0 },
      { k: ['goods'], x: 0, y: 0.55 },
      { k: ['crate', 'barrel', 'goods'], x: 1.05, y: 0.55, p: 0.6 },
    ],
  },
  // ---- against the walls, in the yards ----
  {
    name: 'woodpile',
    fits: ['side wall', 'back wall'],
    size: [3.4, 2],
    weight: 1.5,
    items: [
      { k: ['firewood'], x: -0.5, y: 0.55, w: 2, h: 1, j: 3 },
      { k: ['wheelbarrow'], x: 1.15, y: 1, w: 1, h: 2, p: 0.35, j: 8 },
    ],
  },
  {
    name: 'washing line',
    fits: ['yard'],
    size: [4, 2],
    centred: true,
    items: [
      { k: ['clothes line'], x: 0, y: -0.55, w: 3, h: 1, j: 4 },
      { k: ['bucket'], x: 1.2, y: 0.55, p: 0.5 },
    ],
  },
  {
    name: 'vegetable garden',
    fits: ['yard'],
    size: [4, 4],
    centred: true,
    weight: 1.4,
    items: [
      { bed: ['green', 'green', 'soil'], x: 0, y: -0.5, w: 4, h: 3 },
      { k: ['bucket'], x: 1.4, y: 1.5, p: 0.5, j: 10 },
    ],
  },
  {
    name: 'animal pen',
    fits: ['yard', 'farmyard'],
    size: [4, 4],
    centred: true,
    items: [
      { pen: true, x: 0, y: 0, w: 4, h: 4 },
      { k: ['hay'], x: -0.5, y: -0.9, w: 2, h: 1, j: 10 },
      { k: ['trough'], x: 0.5, y: 0.9, w: 2, h: 1, p: 0.8, j: 4 },
    ],
  },
  {
    name: 'farmyard corner',
    fits: ['farmyard'],
    size: [5, 3],
    centred: true,
    items: [
      { k: ['hay'], x: -1.5, y: -0.6, w: 2, h: 1, j: 4 },
      { k: ['hay'], x: -1.5, y: 0.6, w: 2, h: 1, p: 0.7, j: 4 },
      { k: ['trough'], x: 1.4, y: -0.55, w: 2, h: 1, p: 0.8, j: 4 },
      { k: ['wheelbarrow'], x: 1.4, y: 0.9, w: 1, h: 2, a: 90, p: 0.5, j: 6 },
    ],
  },
  {
    name: 'smithy corner',
    fits: ['smithy'],
    size: [3, 2],
    items: [
      { k: ['anvil'], x: -1.05, y: 1.2 },
      { k: ['barrel'], x: 0, y: 0.55 },
      { k: ['sack', 'crate'], x: 1.05, y: 0.55, p: 0.7 },
    ],
  },
  {
    name: 'field gate',
    fits: ['field gate'],
    size: [3, 4],
    items: [
      { track: true, x: 0, y: 2, w: 1, h: 4 },
      { k: ['hay'], x: 1, y: 1, w: 2, h: 1, a: 90, p: 0.4, j: 4 },
    ],
  },
  {
    name: 'lamp post',
    fits: ['street'],
    size: [1, 1],
    items: [{ k: ['lamp post'], x: 0, y: 0.5, j: 0 }],
  },
];

/** What a piece puts down, in the map's squares. */
export type Laid =
  | { t: 'thing'; kind: string; x: number; y: number; w: number; h: number; a: number; need: boolean }
  | { t: 'bed'; crop: 'green' | 'soil' | 'gold'; poly: Point[] }
  | { t: 'pen'; poly: Point[]; gate: number }
  | { t: 'track'; pts: Point[] };

/** One of the pieces for a spot, by weight. */
export function pickPiece(rng: Rng, spot: Spot, fits: (p: Piece) => boolean = () => true): Piece | null {
  const list = PIECES.filter((p) => p.fits.includes(spot) && fits(p));
  if (!list.length) return null;
  let roll = rng() * list.reduce((a, p) => a + (p.weight ?? 1), 0);
  for (const p of list) if ((roll -= p.weight ?? 1) < 0) return p;
  return list[list.length - 1];
}

/**
 * Lays a piece out at `at` with its x along u and y along n (n points out from the wall, or for
 * a centred piece any way: turning u and n a quarter turns the piece); `mirror` flips x.
 * Picks its alternatives and optional items, with a little wobble.
 */
export function layPiece(rng: Rng, piece: Piece, at: Point, u: Point, n: Point, mirror = false): Laid[] {
  const out: Laid[] = [];
  const sx = mirror ? -1 : 1;
  const base = Math.atan2(u.y, u.x);
  // (a mirrored frame turns the other way)
  const turnSign = sx * (u.x * n.y - u.y * n.x >= 0 ? 1 : -1);
  const P = (x: number, y: number) => ({ x: at.x + u.x * x * sx + n.x * y, y: at.y + u.y * x * sx + n.y * y });
  const box = (it: PieceItem) => {
    const w = it.w ?? 1;
    const h = it.h ?? 1;
    return [P(it.x - w / 2, it.y - h / 2), P(it.x + w / 2, it.y - h / 2), P(it.x + w / 2, it.y + h / 2), P(it.x - w / 2, it.y + h / 2)];
  };
  for (const it of piece.items) {
    if (it.p !== undefined && !(rng() < it.p)) continue;
    if (it.bed) {
      out.push({ t: 'bed', crop: it.bed[Math.floor(rng() * it.bed.length)], poly: box(it) });
      continue;
    }
    if (it.pen) {
      out.push({ t: 'pen', poly: box(it), gate: Math.floor(rng() * 4) });
      continue;
    }
    if (it.track) {
      out.push({ t: 'track', pts: [P(it.x, it.y - (it.h ?? 1) / 2), P(it.x, it.y + (it.h ?? 1) / 2)] });
      continue;
    }
    const kind = it.k![Math.floor(rng() * it.k!.length)];
    const j = ((it.j ?? 4) * Math.PI) / 180;
    const a = base + turnSign * ((it.a ?? 0) * Math.PI) / 180 + (rng() * 2 - 1) * j;
    const p = P(it.x + (rng() * 2 - 1) * 0.04, it.y + (rng() * 2 - 1) * 0.04);
    out.push({ t: 'thing', kind, x: p.x, y: p.y, w: it.w ?? 1, h: it.h ?? 1, a, need: it.p === undefined });
  }
  return out;
}

/** The box a piece takes up at `at` (as laid out by layPiece). */
export function pieceBox(piece: Piece, at: Point, u: Point, n: Point): Point[] {
  const [w, h] = piece.size;
  const y0 = piece.centred ? -h / 2 : 0;
  const P = (x: number, y: number) => ({ x: at.x + u.x * x + n.x * y, y: at.y + u.y * x + n.y * y });
  return [P(-w / 2, y0), P(w / 2, y0), P(w / 2, y0 + h), P(-w / 2, y0 + h)];
}
