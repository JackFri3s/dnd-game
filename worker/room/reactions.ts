// Reactions: Shield, an Opportunity Attack, Counterspell. Whoever has one to spend is asked with
// a card, and the fight waits for the answer (the DM can go on without it: see game.askReaction).

import { inRange } from '../../shared/geometry.ts';
import { type Step } from '../../shared/grid.ts';
import { leavesReach } from '../../shared/movement.ts';
import type { ReactionCard, RollOutcome, Token } from '../../shared/protocol.ts';
import { SAVE_MEANS } from '../../shared/spells.ts';
import type { Game } from './game.ts';
import { playersSee } from './players.ts';
import type { Sight } from '../../shared/vision.ts';
import { characterOf, coverOf, hasCondition, hpOf, markUsed, rollSave, spellDcOf, useSlot } from './rules.ts';
import type { StoredRoom } from './types.ts';

const ORDINAL = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th'];

/** Whether a creature can take a Reaction now. */
export function canReact(room: StoredRoom, t: Token): boolean {
  if (t.left || room.combat?.used[t.id]?.reaction || (hpOf(room, t)?.current ?? 1) <= 0) return false;
  return !hasCondition(t, 'unconscious', 'dead', 'incapacitated', 'paralyzed', 'stunned', 'petrified');
}

/** A character's lowest free slot of at least this level, and how many of those are left. */
function slotFor(room: StoredRoom, t: Token, spell: string, level: number): { level: number; left: number } | null {
  const c = characterOf(room, t);
  if (!c?.spells.includes(spell)) return null;
  const slots = c.summary.slots ?? [];
  const i = slots.findIndex((n, k) => k + 1 >= level && n > (c.spellSlotsUsed[k] ?? 0));
  return i < 0 ? null : { level: i + 1, left: slots[i] - (c.spellSlotsUsed[i] ?? 0) };
}

const slotCost = (slot: { level: number; left: number }) => `Uses your Reaction and one ${ORDINAL[slot.level]}-level slot (${slot.left} left)`;

/** Its name, or "Something" for a creature the players can't see. */
const nameFor = (game: Game, room: StoredRoom, t: Token) => (playersSee(game.partySight(room), t) ? t.name : 'Something');

/** Shield: when a hit would miss against AC + 5 (`roll`), or Magic Missile is aimed at its caster. */
export async function offerShield(game: Game, room: StoredRoom, target: Token, by: Token, what: { roll: { hits: number; ac: number } } | 'missile'): Promise<boolean> {
  if (!target.ownerId || target.shielded || !canReact(room, target)) return false;
  const slot = slotFor(room, target, 'shield', 1);
  if (!slot) return false;
  const card: ReactionCard = {
    kind: 'shield',
    tokenId: target.id,
    title: 'Cast Shield?',
    text: what === 'missile' ? [`${nameFor(game, room, by)} sends Magic Missile at you.`, 'Shield stops every dart.'] : [`${nameFor(game, room, by)} hits you.`, 'Shield would turn this hit into a miss.'],
    ...(what === 'missile' ? {} : { roll: { ...what.roll, then: what.roll.ac + 5 } }),
    cost: slotCost(slot),
    yes: 'Cast Shield',
    no: 'Take the hit',
  };
  if ((await game.askReaction(room, target, card))?.choice !== 'yes') return false;
  // (a lot can have changed while they were deciding)
  const now = room.tokens[target.id] === target && canReact(room, target) ? slotFor(room, target, 'shield', 1) : null;
  if (!now) return false;
  useSlot(room, characterOf(room, target)!, now.level);
  // It lasts until the start of its next turn (outside a fight: just this attack).
  if (room.combat) target.shielded = true;
  if (room.combat) markUsed(room.combat, target.id, { reaction: true });
  return true;
}

/**
 * Counterspell: a creature casts a spell within 60 ft of someone who sees it and has the spell.
 * The caster makes a Constitution save; failing it, the spell does nothing. Which spell it is
 * isn't told. Returns whether it was stopped.
 */
export async function offerCounterspell(game: Game, room: StoredRoom, caster: Token): Promise<boolean> {
  const sight = game.partySight(room);
  if (!playersSee(sight, caster)) return false;
  for (const t of Object.values(room.tokens)) {
    if (!t.ownerId || t.id === caster.id || !canReact(room, t) || !inRange(t, caster, 60)) continue;
    const slot = slotFor(room, t, 'counterspell', 3);
    if (!slot) continue;
    const dc = spellDcOf(room, t);
    const answer = await game.askReaction(room, t, {
      kind: 'counterspell',
      tokenId: t.id,
      title: `${caster.name} is casting a spell`,
      text: ['Stop it?', `It works unless ${caster.name} makes a Constitution save of ${dc}.`, "You don't know yet which spell it is."],
      cost: slotCost(slot),
      yes: 'Counterspell',
      no: 'Let it happen',
    });
    if (room.tokens[caster.id] !== caster) return false;
    const now = answer?.choice === 'yes' && room.tokens[t.id] === t && canReact(room, t) ? slotFor(room, t, 'counterspell', 3) : null;
    if (!now) continue;
    useSlot(room, characterOf(room, t)!, now.level);
    if (room.combat) markUsed(room.combat, t.id, { reaction: true });
    const r = rollSave(room, caster, 'con');
    const saved = r.total >= dc && !r.autoFail;
    const outcome: RollOutcome = { target: caster.name, targetId: caster.id, result: saved ? 'saved' : 'failed', damage: 0, note: SAVE_MEANS.counterspell[saved ? 'saved' : 'failed'] };
    const roll = game.recordRoll(room, {
      id: crypto.randomUUID(), byId: t.ownerId, byName: t.name, label: `${t.name} casts Counterspell`,
      groups: [], modifier: 0, total: 0, at: Date.now(), outcomes: [outcome],
    }, undefined, t);
    game.struck(room, roll, t, { with: 'Counterspell', how: 'spell', spell: 'counterspell' });
    if (!saved) return true;
  }
  return false;
}

/** The enemies that may strike as a creature leaves their reach, in the order it does, with the last step still inside. */
export function reachLeft(room: StoredRoom, mover: Token, steps: Step[], sight: Sight | null): { by: Token; at: Step }[] {
  return Object.values(room.tokens)
    .flatMap((other) => {
      const enemies = (mover.kind === 'player') !== (other.kind === 'player') && other.kind !== 'npc' && mover.kind !== 'npc';
      if (other.id === mover.id || !enemies || other.hidden || !canReact(room, other) || !leavesReach(other, mover, steps)) return [];
      // (only a creature you can see; asking would also give an unseen one away)
      if (other.kind === 'player' && !playersSee(sight, mover)) return [];
      // (walking past a foe, in and out of its reach, counts too: so square by square)
      const out = Math.max(1, steps.findIndex((_, i) => leavesReach(other, mover, steps.slice(0, i + 1))));
      const at = steps[out - 1];
      // (not through a wall)
      return coverOf(room, other, { ...mover, x: at.x, y: at.y, up: at.up }, [mover.id]).level === 'total' ? [] : [{ by: other, at, out }];
    })
    .sort((a, b) => a.out - b.out)
    .map(({ by, at }) => ({ by, at }));
}
