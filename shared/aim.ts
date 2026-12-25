// A better place for an area that also catches the caster's own side ("Move it for me").
import { areaSquares, dist, fromCaster, inAreaSquares, inRange, type AreaSpec, type Point } from './geometry.ts';
import type { Spot } from './grid.ts';

export interface BetterSpot {
  target: Point;
  /** How it differs: moved so many feet that way, or pointed another way (cones and lines). */
  move: { ft: number; way: string } | 'turn';
  /** How many enemies are still in it. */
  foes: number;
}

/** How far it looks for a better place, in squares. */
const LOOK = 6;
const WAYS = ['right', 'down and right', 'down', 'down and left', 'left', 'up and left', 'up', 'up and right'];

/** "down and left", as on the screen. */
function wayOf(dx: number, dy: number): string {
  return WAYS[(Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8];
}

/**
 * The nearest place where the area leaves out everyone in `friends` and still catches the most
 * of `foes`; null when there is none that catches anyone. `caster` counts as one of the friends
 * only if the caller puts them there (a cone never catches the one who makes it).
 */
export function spareSpot(spec: AreaSpec, caster: Spot, target: Point, rangeFt: number | null, span: number, friends: Spot[], foes: Spot[]): BetterSpot | null {
  if (spec.shape === 'emanation') return null;
  const tries: { target: Point; cost: number; move: BetterSpot['move'] }[] = [];
  if (fromCaster(spec, rangeFt)) {
    // Pointed another way: a little to either side first.
    const far = Math.max(1, dist(caster, target));
    const now = Math.atan2(target.y - caster.y, target.x - caster.x);
    for (let i = 1; i <= 16; i++) for (const side of i < 16 ? [1, -1] : [1]) {
      const a = now + (side * i * Math.PI) / 16;
      tries.push({ target: { x: caster.x + Math.cos(a) * far, y: caster.y + Math.sin(a) * far }, cost: i, move: 'turn' });
    }
  } else {
    for (let dy = -LOOK; dy <= LOOK; dy++) for (let dx = -LOOK; dx <= LOOK; dx++) {
      const at = { x: target.x + dx, y: target.y + dy };
      if ((!dx && !dy) || (rangeFt !== null && !inRange(caster, at, rangeFt))) continue;
      // (straight moves before slanting ones: easier to say and to follow)
      tries.push({ target: at, cost: Math.max(Math.abs(dx), Math.abs(dy)) + (dx && dy ? 0.5 : 0), move: { ft: Math.max(Math.abs(dx), Math.abs(dy)) * 5, way: wayOf(dx, dy) } });
    }
  }
  let best: (BetterSpot & { cost: number }) | null = null;
  for (const t of tries.sort((a, b) => a.cost - b.cost)) {
    const squares = areaSquares(spec, caster, t.target, rangeFt, span);
    if (friends.some((f) => inAreaSquares(squares, f))) continue;
    const n = foes.filter((f) => inAreaSquares(squares, f)).length;
    if (n > (best?.foes ?? 0)) best = { target: t.target, move: t.move, foes: n, cost: t.cost };
    if (best?.foes === foes.length) break;
  }
  return best && { target: best.target, move: best.move, foes: best.foes };
}
