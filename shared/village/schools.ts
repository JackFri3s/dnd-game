// Where people learn a craft: a library, a training yard and an archery range. Only in a village
// the DM asked them for, and put up before the houses, so each finds room and the houses close up
// round them.

import { dist, type Point } from '../geometry.ts';
import { centreOf, r2, rect } from '../shapes.ts';
import { LOT } from '../settle.ts';
import type { SchoolKind } from '../places.ts';
import type { Builders } from './builders.ts';

const QUARTER = Math.PI / 2;

/** A point in a yard: `a` along its front (the side with the way in), `b` back from it. */
type At = (a: number, b: number) => Point;
type Piece = [kind: string, a: number, b: number, w: number, turn: number, v?: number];

const YARDS: { bid: SchoolKind; W: number; D: number; pieces: (W: number, D: number) => Piece[] }[] = [
  {
    // Dummies to strike out in the open, weapons and armour along the back.
    bid: 'training-yard',
    W: 11,
    D: 9,
    pieces: (W, D) => [
      ['training dummy', W * 0.22, D * 0.42, 1, 0],
      ['training dummy', W * 0.5, D * 0.54, 1, 0],
      ['training dummy', W * 0.78, D * 0.4, 1, 0],
      ['rack', 1.8, D - 0.8, 2, 2, 12],
      ['rack', 4.4, D - 0.8, 2, 2, 14],
      ['armor stand', W - 3.4, D - 0.9, 1, 2],
      ['armor stand', W - 1.8, D - 0.9, 1, 2],
      ['bench', 0.8, 3, 2, 1],
      ['barrel', W - 0.9, 1.1, 1, 0],
    ],
  },
  {
    // Targets at the far end, each with its quiver back at the shooting line.
    bid: 'archery-range',
    W: 9,
    D: 13,
    pieces: (W, D) => [
      ...[1.7, W / 2, W - 1.7].flatMap((a): Piece[] => [
        ['archery target', a, D - 2, 1, 0],
        ['quiver', a, 3, 1, 0],
      ]),
      ['hay', 1.4, D - 0.7, 2, 0],
      ['hay', W - 1.4, D - 0.7, 2, 0],
      ['bench', 0.8, 2.6, 2, 1],
    ],
  },
];

export function placeSchools(village: Builders, wanted: SchoolKind[]) {
  const { R, c, features, fits, grid, lots, rng, spots, sqR, tryAt } = village;

  // The library, by a road just off the square.
  const off = (p: Point) => Math.abs(dist(p, c) - (sqR + 9));
  const near = [...spots].sort((a, b) => off(a.p) - off(b.p));
  if (wanted.includes('library')) for (const [W, D] of [[8, 11], [7, 9]]) if (near.some((s) => tryAt(s, s.side, s.w, W, D, 'library'))) break;

  // The open yards: as near the square as there is room, their way in facing the village.
  const from = rng.range(0, Math.PI * 2);
  for (const yard of YARDS.filter((y) => wanted.includes(y.bid))) {
    let placed = false;
    for (const scale of [1, 0.8]) {
      const W = Math.round(yard.W * scale);
      const D = Math.round(yard.D * scale);
      for (let r = sqR + 5; r < R * 2.2 && !placed; r += 1.5)
        for (let k = 0; k < 32 && !placed; k++) {
          const dir = from + (k * Math.PI) / 16;
          // (n points from the gate to the back: straight away from the village, on the grid)
          const q = Math.round(dir / QUARTER);
          const n = { x: Math.round(Math.cos(q * QUARTER)), y: Math.round(Math.sin(q * QUARTER)) };
          const u = { x: n.y, y: -n.x };
          const wide = n.x ? D : W;
          const high = n.x ? W : D;
          const x0 = Math.round(c.x + Math.cos(dir) * r - wide / 2);
          const y0 = Math.round(c.y + Math.sin(dir) * r - high / 2);
          const poly = rect(x0 + wide / 2, y0 + high / 2, wide, high, 0);
          if (!fits([poly], 1)) continue;
          const mid = centreOf(poly);
          const at: At = (a, b) => ({ x: r2(mid.x + u.x * (a - W / 2) + n.x * (b - D / 2)), y: r2(mid.y + u.y * (a - W / 2) + n.y * (b - D / 2)) });
          const bid = yard.bid;
          // (trodden bare, a fence round it but for the way in)
          features.push({ t: 'road', pts: [at(W / 2, 2), at(W / 2, D - 2)], w: r2(Math.min(W, D) - 2.5) });
          const gate = 2; // (no wider, or the fence's ends are taken for loose ones and run on to a wall)
          features.push({ t: 'fence', look: 'rail', bid, pts: [at((W + gate) / 2, 0), at(W, 0), at(W, D), at(0, D), at(0, 0), at((W - gate) / 2, 0)] });
          const turn = Math.atan2(u.y, u.x);
          for (const [kind, a, b, w, quarters, v] of yard.pieces(W, D)) features.push({ t: 'furniture', kind, ...at(a, b), w, h: 1, a: r2(turn + quarters * QUARTER), bid, ...(v === undefined ? {} : { v }) });
          lots.add(poly, LOT.building);
          grid.markPoly(poly, 2, 0.6);
          placed = true;
        }
      if (placed) break;
    }
  }
}
