// What the fight's screens work out from the state and a monster's stat block. No components here, so
// the fight's screens can use them without importing each other.

import { speedWithLoad } from '../../../shared/magic.ts';
import { attacksLeft, attacksOf, multiattackNames, useMonster } from '../../../shared/monster-turn.ts';
import { isBloodied } from '../../../shared/options.ts';
import type { RoomState, Token } from '../../../shared/protocol.ts';
import type { RulesMonster } from '../../../shared/rules.ts';

/** "1d8+3 slashing" -> dice, bonus and type. */
export function parseDamageText(text: string) {
  const dice = [...text.matchAll(/(\d+)d(\d+)/g)].map((m) => ({ count: Number(m[1]), sides: Number(m[2]) }));
  // ("3 bludgeoning", a punch: no dice at all)
  const bonus = Number((dice.length ? undefined : text.match(/^\s*(\d+)\b/)?.[1]) ?? text.match(/d\d+\s*([+-−]\s*\d+)/)?.[1]?.replace('−', '-').replace(/\s/g, '') ?? 0);
  const type = text.match(/[a-zA-Z]+\s*$/)?.[0] ?? '';
  return { dice, bonus, type };
}

/** Whose turn it is, and helpers about the running fight. */
export function combatInfo(state: RoomState) {
  const c = state.combat;
  const current = c && c.round > 0 ? state.tokens.find((t) => t.id === c.order[c.turn]?.tokenId) ?? null : null;
  return {
    combat: c,
    current,
    movedFt: (t: Token) => (c && (current?.id === t.id || c.together?.includes(t.id)) ? (c.moved[t.id] ?? 0) : 0),
    used: (t: Token) => c?.used[t.id] ?? {},
  };
}

/** A token's hit points: its character's, or its own (monsters). */
export function hpOfToken(state: RoomState, t: Token) {
  const ch = t.characterId ? state.characters.find((c) => c.id === t.characterId) : undefined;
  return ch?.hp ?? t.stats?.hp ?? null;
}

/** Half its hit points or less, dropped ones aside: worked out from them, or (a monster, on a player's screen) as the server says. */
export const isHurt = (state: RoomState, t: Token) => t.bloodied ?? isBloodied(hpOfToken(state, t));

/** One of a monster's attacks, ready to roll. */
export const strikeStep = (a: RulesMonster['actions'][number]) => ({
  label: a.name,
  toHit: a.attack!,
  damage: `${a.damage![0].dice} ${a.damage![0].type}`,
  extra: a.damage!.slice(1).filter((x) => !x.conditional).map((x) => ({ ...parseDamageText(x.dice).dice[0], type: x.type })).filter((x) => x.count),
  rangeFt: a.range?.normal ?? a.reach ?? 5,
  longFt: a.range?.long,
  melee: !!a.reach && !a.range,
});

/** The attacks a monster's Multiattack makes, in order (where it may choose: with `prefer`). */
export const multiattackSequence = (monster: RulesMonster, prefer?: string) =>
  multiattackNames(monster, prefer).map((n) => strikeStep(attacksOf(monster).find((a) => a.name === n)!));

/** Whether it is this creature's turn: its own, or that of its group. */
export const onTurn = (state: RoomState, token: Token) => combatInfo(state).current?.id === token.id || !!state.combat?.together?.includes(token.id);

/** Whether turns count for it: it is in a fight that has begun. */
export const inTurns = (state: RoomState, token: Token) => !!state.combat && state.combat.round > 0 && state.combat.order.some((e) => e.tokenId === token.id);

/** Why a creature can't attack now (or use `name` from its stat block), in a few words; null when it can. The server says the same. */
export function whyNotNow(state: RoomState, token: Token, monster: RulesMonster, name?: string): string | null {
  if (!inTurns(state, token)) return null;
  const after = useMonster(combatInfo(state).used(token), monster, { myTurn: onTurn(state, token), name, spent: token.spent });
  return typeof after === 'string' ? after : null;
}

/** What is left of its Multiattack now: all of it outside a fight, none on somebody else's turn. */
export function multiattackLeft(state: RoomState, token: Token, monster: RulesMonster, prefer?: string) {
  const all = multiattackSequence(monster, prefer);
  if (!inTurns(state, token)) return all;
  return onTurn(state, token) ? all.slice(all.length - Math.min(all.length, attacksLeft(combatInfo(state).used(token), monster))) : [];
}

/** How far a creature can still move this turn (Slow, what it carries, Exhaustion and Dash count, as on the server). */
export function moveLeft(state: RoomState, token: Token) {
  const { movedFt, used } = combatInfo(state);
  const ch = token.characterId ? state.characters.find((c) => c.id === token.characterId) : undefined;
  // Slow (weapon mastery): 10 ft less until the attacker's next turn.
  const slowed = token.marks?.some((m) => m.kind === 'slow') ? 10 : 0;
  const loaded = speedWithLoad(Math.max(0, (ch?.summary.speedFt ?? token.speedFt ?? 30) - slowed), state.settings.house?.encumbrance, ch?.summary.load);
  const speed = Math.max(0, loaded.speed - 5 * (token.exhaustion ?? 0)) * (used(token).dash ? 2 : 1);
  return { loaded, left: Math.max(0, speed - movedFt(token)) };
}
