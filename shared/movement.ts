// Moving a creature across the squares: what is in its way, what is slow going, and the
// cheapest way there. Used by the server to check a move, and by the screens to show the
// squares a creature can reach and the path while it is dragged (the same answer on both).

import { type BoardSize, type Point, inRange } from './geometry.ts';
import { type MoveRules, type Obstacle, type Route, type Step, boxOf, findRoute, freeToStop, obstacleFor, reachableSpots, snapToSquare, spanOf, stepBlocked } from './grid.ts';
import { blockedBy, type Place } from './places.ts';
import type { Area, Token } from './protocol.ts';
import { heightAt, wallTops } from './rampart.ts';
import { filled } from './solid.ts';
import { SPIRITUAL_WEAPON, sameSide } from './spells.ts';
import { difficultSquare } from './terrain.ts';

/** What a move needs to know about the map. */
export interface MoveWorld {
  board: BoardSize;
  /** The place, with its doors as they are now. */
  place?: Pick<Place, 'walls' | 'features' | 'doors'> | null;
  areas: Area[];
  tokens: Token[];
  /** Those the one who asks can't see: never named. */
  unseen?: (t: Token) => boolean;
  /** A limit on the search for a way (a screen asks again and again while someone is dragged): used up, the error is empty. */
  budget?: { left: number };
  /** Walking freely: people only block the ground they really stand on. */
  loose?: boolean;
}

/** What someone in the way is called: an unseen creature must not be given away by its name. */
export const calledIn = (w: MoveWorld, t: Token) => (t.hidden || w.unseen?.(t) ? 'Someone' : t.name);

const OUT = ['incapacitated', 'unconscious', 'paralyzed', 'stunned', 'petrified', 'dead'];

/** Who stands in the way of a creature (a Spiritual Weapon floats: it is no creature). */
function othersFor(w: MoveWorld, mover: Token): (Obstacle & { token: Token })[] {
  const span = spanOf(mover);
  return w.tokens
    .filter((t) => t.id !== mover.id && !t.left && t.summon?.spell !== SPIRITUAL_WEAPON)
    .map((t) => {
      const s = spanOf(t);
      const incapacitated = (t.conditions ?? []).some((c) => OUT.includes(c));
      return { token: t, box: boxOf(t, w.loose ? s * 0.5 : s), up: !!t.up, ...obstacleFor(span, { span: s, ally: sameSide(mover, t), incapacitated }) };
    });
}

/**
 * The rules of the way for one creature. `dm`: the Dungeon Master moves things anywhere
 * (through walls and creatures); the squares still cost what they cost.
 */
function moveRulesFor(w: MoveWorld, mover: Token, dm = false): MoveRules {
  // Spirit Guardians halve an enemy's Speed inside: like difficult ground, moving there costs double.
  const slowing = w.areas.map((a) => {
    const caster = a.tokenId ? w.tokens.find((t) => t.id === a.tokenId) : undefined;
    return a.pulse && caster && !sameSide(caster, mover) && a.tokenId !== mover.id ? { ...a, label: 'difficult' } : a;
  });
  const others = othersFor(w, mover).map((o) => (dm ? { ...o, pass: true } : o));
  return {
    board: w.board,
    ...(w.budget ? { budget: w.budget } : {}),
    ...(dm || !w.place ? {} : { place: w.place, filled: (p: Point) => filled(w.place!.features, p) }),
    difficult: difficultSquare(w.place, slowing, w.tokens),
    // (up on the wall the ground below doesn't matter, spells do)
    ...(dm ? {} : { tops: wallTops(w.place?.features), difficultUp: difficultSquare(null, slowing, w.tokens) }),
    others,
  };
}

export type MovePlan = { route: Route; to: Step } | { error: string; to: Step };

/**
 * The cheapest way for `mover` to `to` (snapped to the squares), or why it can't go there.
 * Doesn't count the creature's speed: the caller compares `route.squares` with what's left.
 * A square the wall fills is one up on it; on the bridge over a gate one stays up if one is up.
 */
export function planMove(w: MoveWorld, mover: Token, to: Point, dm = false): MovePlan {
  const span = spanOf(mover) || 1;
  const flat = snapToSquare(to, span, w.board);
  const height = heightAt(w.place?.features, flat, !!mover.up, span);
  const end: Step = height ? { ...flat, up: height } : flat;
  const rules = moveRulesFor(w, mover, dm);
  const others = othersFor(w, mover);
  if (!freeToStop(end, span, others)) {
    const who = others.find((o) => !freeToStop(end, span, [o]))!.token;
    return { error: `${calledIn(w, who)} is in the way.`, to: end };
  }
  // (the DM's creatures take the stairs too, where they can)
  const route = (dm && (mover.up || height) ? findRoute(moveRulesFor(w, mover), mover, end, span) : null) ?? findRoute(rules, mover, end, span);
  if (route) return { route, to: end };
  if (w.budget && w.budget.left <= 0) return { error: '', to: end };
  // Shut doors on the way (not only on the straight line): with them open, could it go?
  if (!dm && w.place?.features.some((f) => f.t === 'door' && f.id)) {
    const open = Object.fromEntries(w.place.features.flatMap((f) => (f.t === 'door' && f.id ? [[f.id, { open: true }]] : [])));
    if (findRoute(moveRulesFor({ ...w, place: { ...w.place, doors: open } }, mover, dm), mover, end, span)) return { error: 'A closed door is in the way.', to: end };
  }
  if (!dm && filled(w.place?.features, end)) return { error: 'There is no room to stand there.', to: end };
  if (mover.up || height) return { error: height ? 'There is no way up there from here.' : 'There is no way down there from here.', to: end };
  const straight = dm ? null : blockedBy(w.place ?? undefined, mover, end);
  return { error: straight === 'door' ? 'A closed door is in the way.' : straight === 'wall' ? 'A wall is in the way.' : 'There is no way through from here.', to: end };
}

/** The way over the squares for a creature that stands freely (walk.ts straightens it), or null. `avoid`: squares better walked round. */
export function squareWay(w: MoveWorld, mover: Token, to: Point, avoid?: (p: Point) => boolean): Step[] | null {
  const span = spanOf(mover) || 1;
  const rules = moveRulesFor(w, mover);
  // From and to the middle of a square that isn't behind a wall from where it really stands.
  const lined = (p: Point) => {
    const s = snapToSquare(p, span, w.board);
    if (!w.place || !stepBlocked(w.place, p, s)) return s;
    const near = [-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dy) => snapToSquare({ x: s.x + dx, y: s.y + dy }, span, w.board)));
    return near.sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y)).find((q) => !stepBlocked(w.place!, p, q)) ?? s;
  };
  const route = findRoute({ ...rules, ...(avoid ? { avoid } : {}) }, lined(mover), lined(to), span);
  return route && (route.steps.length > 1 ? route.steps : [route.steps[0], route.steps[0]]);
}

/** The spots a creature can still reach this turn (`feet` of movement left). */
export function reachable(w: MoveWorld, mover: Token, feet: number, dm = false) {
  return reachableSpots(moveRulesFor(w, mover, dm), mover, spanOf(mover) || 1, Math.floor(feet / 5 + 1e-6));
}

/**
 * An enemy too close for a clean shot: "When you make a ranged attack roll with a weapon, a
 * spell, or some other means, you have Disadvantage on the roll if you are within 5 feet of an
 * enemy who can see you and doesn't have the Incapacitated condition."
 */
export function foeBeside(shooter: Token, tokens: Token[], place?: Pick<Place, 'walls' | 'features' | 'doors'> | null): Token | undefined {
  if (shooter.conditions?.includes('invisible') || shooter.stealth !== undefined) return undefined;
  return tokens.find(
    (t) =>
      t.id !== shooter.id && !t.left && (t.kind === 'monster') !== (shooter.kind === 'monster') && !sameSide(shooter, t) && inRange(shooter, t, 5) &&
      !t.conditions?.some((c) => OUT.includes(c) || c === 'blinded') && (t.stats?.hp?.current ?? 1) > 0 && !blockedBy(place ?? undefined, shooter, t),
  );
}

/**
 * Whether a creature walking these steps (its centre at each square) leaves `foe`'s reach on
 * the way: square by square, so going round a foe and away counts, and walking along beside
 * it doesn't. ("You can make an Opportunity Attack when a creature that you can see leaves your reach.")
 */
export function leavesReach(foe: Token, mover: Token, steps: Step[], reachFt = 5): boolean {
  const at = (p: Step) => ({ ...mover, x: p.x, y: p.y, up: p.up });
  return steps.some((p, i) => i > 0 && inRange(foe, at(steps[i - 1]), reachFt) && !inRange(foe, at(p), reachFt));
}
