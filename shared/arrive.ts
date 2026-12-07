// Where the party stands when it arrives somewhere: walking into a building on the map,
// or going to another place.

import { type BoardSize, type Point, crowds, freeSpotNear } from './geometry.ts';
import { snapToSquare, spanOf, stepBlocked } from './grid.ts';
import { allWalls, crossesWall, goodFooting, type Place } from './places.ts';
import type { Token } from './protocol.ts';

/** How far (in squares) from where they come in the party is looked for room. */
const REACH = 24;

/** Somewhere to put the party: round `at`, and only where `within` says (inside a building). */
export interface Landing {
  at: Point;
  within?: (p: Point) => boolean;
}

/**
 * Puts the party down round where they come in, each on the nearest free square they could
 * walk to from there, not on furniture and with no wall through it. `landings` are tried in
 * turn: inside the building, then (a cramped cottage) outside its door. Only when there's no
 * such square anywhere does anyone end up on a square that doesn't pass.
 * `others` are the creatures already there.
 */
export function setDown(place: Pick<Place, 'walls' | 'features' | 'doors'>, landings: Landing[], party: Token[], others: Token[], board: BoardSize) {
  const mine = new Set(party.map((t) => t.id));
  const taken: Token[] = others.filter((t) => !mine.has(t.id) && !t.left);
  // Only what's near matters: a town has thousands of walls.
  const near = (x: number, y: number) => landings.some(({ at }) => Math.abs(x - at.x) < REACH + 4 && Math.abs(y - at.y) < REACH + 4);
  const local = {
    walls: allWalls(place).filter((w) => near(w[0], w[1]) || near(w[2], w[3])),
    features: place.features.filter((f) => f.t !== 'building' && (!('x' in f) || near(f.x, f.y))),
  };
  // (as if every door were open: a tiny first room shouldn't keep the party out of the next)
  const doorless = { ...place, doors: undefined, features: place.features.filter((f) => f.t !== 'door') };
  for (const t of party) {
    const span = spanOf(t) || 1;
    let spot: Point | null = null;
    for (const { at, within } of landings) {
      const free = (p: Point) => !crowds(p, span, taken) && (!within || within(p)) && goodFooting(local, p, span);
      spot = walkOut(place, at, span, board, free, within) ?? walkOut(doorless, at, span, board, free, within);
      if (spot) break;
    }
    const first = landings[0].at;
    spot ??= freeSpotNear(first, taken, board, (p) => crossesWall(place, first, p), span);
    t.x = spot.x;
    t.y = spot.y;
    taken.push(t);
  }
}

/** The nearest square (counted in steps) that passes `good`, walking out from `at` square by square. */
function walkOut(place: Pick<Place, 'walls' | 'features' | 'doors'>, at: Point, span: number, board: BoardSize, good: (p: Point) => boolean, within?: (p: Point) => boolean): Point | null {
  const start = snapToSquare(at, span, board);
  const key = (p: Point) => `${p.x},${p.y}`;
  const seen = new Set([key(start)]);
  let ring = [start];
  for (let steps = 0; steps <= REACH && ring.length; steps++) {
    // Within the same number of steps, the one nearest to the door first.
    ring.sort((a, b) => Math.hypot(a.x - at.x, a.y - at.y) - Math.hypot(b.x - at.x, b.y - at.y));
    const found = ring.find(good);
    if (found) return found;
    const next: Point[] = [];
    for (const p of ring)
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const q = { x: p.x + dx, y: p.y + dy };
        if (q.x < span / 2 || q.y < span / 2 || q.x > board.w - span / 2 || q.y > board.h - span / 2 || seen.has(key(q))) continue;
        if (within && !within(q)) continue;
        if (stepBlocked(place, p, q)) continue;
        seen.add(key(q));
        next.push(q);
      }
    ring = next;
  }
  return null;
}
