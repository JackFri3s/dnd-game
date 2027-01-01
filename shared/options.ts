// In a fight you tap who (or where), then what: which of a character's moves work on the
// creature or spot tapped, best first, and in a few words why the others can't be used now.
// Pure functions: the phone shows them, the tests check them. The server still decides.
import { ONE_SLOT, useAttack, useBonusAction, useNick, useSpell, type ActionCost } from './turns.ts';
import type { TurnUse } from './protocol.ts';

/** What was tapped, as seen by whoever acts. */
export type Aimed = 'enemy' | 'friend' | 'self' | 'ground';

/** One thing a character can do (an attack, a spell, a potion…), with what the choice needs to know. */
export interface Move {
  id: string;
  name: string;
  /** What it can be aimed at. */
  on: Aimed[];
  /** How it is paid for: an attack of the Attack action, or the action, Bonus Action or Reaction. */
  cost: 'attack' | 'offhand' | 'nick' | ActionCost;
  /** The spell slot it takes (0: none), and the levels still free that it could take. */
  slot?: { level: number; free: number[] };
  /** How far it reaches (null: it has no range to check). */
  rangeFt: number | null;
  /** Beyond this it's a long shot: Disadvantage. */
  normalFt?: number;
  /** From further than this it is a ranged attack roll (0: always). */
  shootsPast?: number;
  /** Expected damage, healing, or a rough worth for the rest. Only for the order. */
  worth: number;
  /** Heals: first in line for someone hurt, last for someone unhurt. */
  heals?: boolean;
  /** Only for someone at 0 HP (Stabilize), or only for the dead (Revivify). */
  only?: 'dying' | 'dead';
  /** Only on some creatures: "Humanoids" for Hold Person. */
  onlyOn?: { type: RegExp; plural: string };
  /** Out of arrows, or of uses: already a reason in words. */
  gone?: string;
}

export interface Situation {
  aimed: Aimed;
  /** Feet between the two (0 for yourself). */
  feet: number;
  use: TurnUse;
  /** Attacks one Attack action gives. */
  perAction: number;
  myTurn: boolean;
  /** An enemy within 5 ft who sees them: Disadvantage on ranged attack rolls. */
  foeBeside?: boolean;
  target?: { state: 'up' | 'hurt' | 'bloodied' | 'dying' | 'stable' | 'dead'; creature?: string };
}

/** Half its Hit Points or less (and not down): what everyone at the table can see. */
export const isBloodied = (hp: { current: number; max: number } | null | undefined): boolean => !!hp && hp.current > 0 && hp.current * 2 <= hp.max;

/** The turn's own reasons, shorter than the server's: they stand on a small card. */
function paid(m: Move, s: Situation): string | null {
  const short = (r: TurnUse | string, text: string) => (typeof r === 'string' ? (r === ONE_SLOT ? 'One spell slot a turn, and yours is used' : text) : null);
  if (m.cost === 'attack' || m.cost === 'offhand') {
    // (the off-hand attack follows one with a Light weapon)
    if (m.cost === 'offhand' && !s.myTurn) return 'Only on your turn';
    if (m.cost === 'offhand' && !s.use.bonus && !s.use.light) return 'Attack with a Light weapon first';
    return short(useAttack(s.use, { myTurn: s.myTurn, perAction: s.perAction, bonusAction: m.cost === 'offhand' }), !s.myTurn ? 'Your Reaction is used' : m.cost === 'offhand' ? 'Your Bonus Action is used' : s.use.attacks ? 'Your attacks are used' : 'Your Action is used');
  }
  if (m.cost === 'nick') {
    const r = useNick(s.use, s.myTurn);
    return typeof r === 'string' ? (s.myTurn ? 'Attack with a Light weapon first' : 'Only on your turn') : null;
  }
  // On someone else's turn only a Reaction is possible.
  if (!s.myTurn && m.cost !== 'reaction') return 'Only on your turn';
  if (m.cost === 'bonus' && !m.slot) return short(useBonusAction(s.use, { myTurn: s.myTurn }), 'Your Bonus Action is used');
  return short(useSpell(s.use, { myTurn: s.myTurn, cost: m.cost, slot: !!m.slot?.level }), { action: 'Your Action is used', bonus: 'Your Bonus Action is used', reaction: 'Your Reaction is used' }[m.cost]);
}

/** Why a move can't be used on what was tapped right now, in a few words (null: it can). */
export function whyNot(m: Move, s: Situation): string | null {
  if (m.gone) return m.gone;
  const creature = s.target?.creature;
  if (m.onlyOn && creature && !m.onlyOn.type.test(creature)) return `Only works on ${m.onlyOn.plural}`;
  if (m.slot && m.slot.level > 0 && !m.slot.free.length) return `No level ${m.slot.level} spell slot left`;
  const spent = paid(m, s);
  if (spent) return spent;
  if (m.rangeFt !== null && s.feet > m.rangeFt) return m.rangeFt <= 5 ? 'Too far: get within 5 ft first' : `Too far: it reaches ${m.rangeFt} ft`;
  return null;
}

/** What to know before choosing it, in a few words: a shot this far, or with an enemy beside them, has Disadvantage. */
export const warningOf = (m: Move, s: Situation): string | null => 
  m.normalFt && s.feet > m.normalFt ? 'Long range: Disadvantage' : m.shootsPast !== undefined && s.feet > m.shootsPast && s.foeBeside ? 'An enemy is right beside you: Disadvantage' : null;

/** Whether a move makes sense at all on what was tapped (the rest isn't even listed). */
function fits(m: Move, s: Situation): boolean {
  if (!m.on.includes(s.aimed)) return false;
  const state = s.target?.state;
  if (state === 'dead') return m.only === 'dead';
  if (m.only === 'dead') return false;
  if (m.only === 'dying') return state === 'dying';
  // Someone down needs healing, not a blessing.
  if (state === 'dying' || state === 'stable') return s.aimed === 'enemy' || !!m.heals;
  return true;
}

/**
 * The moves that make sense on what was tapped, best first: what can be used now before what
 * can't, more before less, and what costs a big spell slot a little later than what is free.
 */
export function rankMoves<T extends Move>(moves: T[], s: Situation): { move: T; why: string | null }[] {
  return moves
    .filter((m) => fits(m, s))
    .map((move, i) => ({ move, why: whyNot(move, s), v: valueOf(move, s), i }))
    .sort((a, b) => Number(!!a.why) - Number(!!b.why) || b.v - a.v || a.i - b.i)
    .map(({ move, why }) => ({ move, why }));
}

/** How good a move is right now. */
function valueOf(m: Move, s: Situation): number {
  const state = s.target?.state;
  // (two d20 and the lower counts: about a third fewer hits)
  let v = (m.worth * (warningOf(m, s) ? 0.65 : 1)) / (1 + 0.15 * (m.slot?.level ?? 0));
  if (m.only === 'dying') v += 4;
  // Healing leads for someone hurt or down, and trails for someone unhurt.
  if (m.heals) v += state === 'dying' || state === 'bloodied' ? 100 : state === 'hurt' ? 5 : -100;
  return v;
}

/** What kind of choice it is: two that do much the same don't both need to be offered. */
const sortOf = (m: Move) => (m.heals ? 'heal' : m.cost === 'offhand' || m.cost === 'nick' ? 'second' : !m.slot ? (m.shootsPast === undefined ? 'strike' : 'shoot') : m.slot.level ? (m.on.includes('ground') ? 'area' : 'spell') : 'cantrip');

/**
 * The few good choices at the start of a turn, before anyone is tapped: the best move of each kind,
 * with whom it suits best. Small tricks (Grapple, Shove) and what can't be used now are left out.
 */
export function bestMoves<T extends Move>(moves: T[], around: Situation[], most: number): { move: T; at: number }[] {
  const all = around.flatMap((s, at) => moves.filter((m) => m.worth >= 2 && fits(m, s) && !whyNot(m, s)).map((move) => ({ move, at, v: valueOf(move, s) }))).filter((x) => x.v > 0).sort((a, b) => b.v - a.v || a.at - b.at);
  const sorts = new Set<string>();
  return all.filter((x) => !sorts.has(sortOf(x.move)) && sorts.add(sortOf(x.move))).slice(0, most).map(({ move, at }) => ({ move, at }));
}

/** The average of dice in words: "2d6+3 fire" is 10. */
export function averageOf(text: string): number {
  let sum = 0;
  for (const m of text.matchAll(/(\d+)d(\d+)/g)) sum += Number(m[1]) * ((Number(m[2]) + 1) / 2);
  return sum + Number(text.match(/d\d+\s*([+−-]\s*\d+)/)?.[1]?.replace('−', '-').replace(/\s/g, '') ?? 0);
}
