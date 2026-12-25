// Which way creatures look. One small number each, kept with the game, so every screen and
// every save shows the same. A creature must never give away someone the players can't see by
// looking at them: that look goes into `faceDm`, which only the DM's screen gets.

import { type Point, dist } from '../../shared/geometry.ts';
import { spanOf } from '../../shared/grid.ts';
import { sameSide } from '../../shared/spells.ts';
import type { Token } from '../../shared/protocol.ts';
import type { Sight } from '../../shared/vision.ts';
import type { Game } from './game.ts';
import { playersSee } from './players.ts';
import { hasCondition } from './rules.ts';
import type { StoredRoom } from './types.ts';

const towards = (from: Point, to: Point) => (Math.round((Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI) + 360) % 360;

/** Someone lying there out cold doesn't turn round. */
const canTurn = (t: Token) => !hasCondition(t, 'unconscious', 'dead', 'petrified', 'paralyzed');

function turn(t: Token, to: Point, secret = false) {
  if (!canTurn(t) || dist(t, to) < 0.05) return;
  if (secret) t.faceDm = towards(t, to);
  else {
    t.face = towards(t, to);
    delete t.faceDm;
  }
}

/** It looks where it walked. */
export function turnAlong(t: Token, from: Point, to: Point) {
  if (dist(from, to) < 0.05) return;
  t.face = towards(from, to);
  delete t.faceDm;
}

/** `t` turns to `other`; when the players can't see that one, only the DM sees the turn. */
export function turnTo(sight: Sight | null, t: Token, other: Token) {
  turn(t, other, !playersSee(sight, other));
}

/** Whoever attacks (or helps) looks at whom, and they look back. */
export function faceEachOther(sight: Sight | null, by: Token, others: (Token | undefined)[]) {
  const there = others.filter((t): t is Token => !!t && t.id !== by.id);
  if (!there.length) return;
  // (several at once: at the middle of them, those the players see apart from the rest)
  const seen = there.filter((t) => playersSee(sight, t));
  const all = seen.length ? seen : there;
  turn(by, { x: all.reduce((s, t) => s + t.x, 0) / all.length, y: all.reduce((s, t) => s + t.y, 0) / all.length }, !seen.length);
  for (const t of there) if (!sameSide(by, t)) turnTo(sight, t, by);
}

/** A party standing about looks at each other: whoever just walked up or in, and those standing there. */
export function turnToParty(room: StoredRoom, came: Token[]) {
  const near = Object.values(room.tokens).filter((t) => t.kind === 'player' && !t.left && !t.hidden && came.some((c) => dist(t, c) < 3));
  if (near.length < 2) return;
  for (const t of near) {
    const rest = near.filter((o) => o.id !== t.id && dist(o, t) < 3);
    if (rest.length) turn(t, { x: rest.reduce((s, o) => s + o.x, 0) / rest.length, y: rest.reduce((s, o) => s + o.y, 0) / rest.length });
  }
}

/** The fight begins: everyone looks at the nearest enemy (someone in sight, if there is one). */
export function turnToFoes(room: StoredRoom, sight: Sight | null) {
  const all = Object.values(room.tokens).filter((t) => !t.left);
  for (const t of all) {
    const foes = all.filter((o) => !sameSide(t, o) && o.kind !== 'npc').sort((a, b) => dist(a, t) - dist(b, t));
    const foe = foes.find((o) => playersSee(sight, o)) ?? foes[0];
    if (foe && t.kind !== 'npc') turnTo(sight, t, foe);
  }
}

/**
 * Someone stopped here in a fight: it stands on its squares now, and those next to it who still
 * stood where they were before the fight step onto theirs. (Not for someone the players can't see.)
 */
export function makeRoom(game: Game, room: StoredRoom, mover: Token) {
  delete mover.off;
  if (!playersSee(game.partySight(room), mover)) return;
  for (const t of Object.values(room.tokens)) if (t.off && dist(t, mover) < (spanOf(t) + spanOf(mover)) / 2 + 1) delete t.off;
}
