// What a monster (or a summoned creature) can still do on its turn: one attack, or all of its
// Multiattack, one Bonus Action, one Reaction. A breath has to come back before it's used again.
// Pure functions: the server holds everyone to them, the DM's screen shows them.
import type { TurnUse } from './protocol.ts';
import type { RulesMonster } from './rules.ts';
import { useAttack, useBonusAction } from './turns.ts';

const NUMBERS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
/** A hydra bites once for each head: it starts with five. */
const HEADS = 5;

type Stats = Pick<RulesMonster, 'index' | 'actions' | 'bonusActions'>;

const multiattackOf = (m: Stats | undefined) => m?.actions.find((a) => a.name === 'Multiattack')?.desc ?? '';

/** A monster's attacks that roll to hit and do damage. */
export const attacksOf = (m: Stats) => m.actions.filter((a) => a.attack !== undefined && a.damage?.length);

/**
 * The attacks a Multiattack makes, by name and in order. Where it may choose ("using Scimitar or
 * Shortbow in any combination") all are the one named first, or `prefer`.
 */
export function multiattackNames(m: Stats, prefer?: string): string[] {
  // ("…, or it makes three Poison Ray attacks": the first way to do it)
  const desc = multiattackOf(m).split(/,? or (?:it makes|uses) /)[0].replace('as many Bite attacks as it has heads', `${Object.keys(NUMBERS)[HEADS - 1]} Bite attacks`);
  const names = attacksOf(m).map((a) => a.name);
  const pick = (from: string[]) => (prefer && from.includes(prefer) ? prefer : from[0]);
  const times = (n: string, from: string[]) => (from.length ? Array<string>(NUMBERS[n]).fill(pick(from)) : []);
  const known = (text: string) => names.filter((n) => text.includes(n)).sort((a, b) => text.indexOf(a) - text.indexOf(b));
  const out: string[] = [];
  // "makes two Scimitar attacks", "one Bite attack and two Claw or Tail attacks"
  for (const [, n, what] of desc.matchAll(/(one|two|three|four|five|six) ([A-Z][\w' -]*?) attacks?/g)) out.push(...times(n, what.split(' or ').filter((x) => names.includes(x))));
  // "makes three (other) attacks, using Claw or Tail in any combination"
  const free = desc.match(/(one|two|three|four|five|six) (?:other )?attacks, using ([^.]*)/);
  if (free) out.push(...times(free[1], known(free[2])));
  return out;
}

/** How many attacks one Action gives it. */
export const monsterAttacks = (m: Stats | undefined): number => Math.max(1, m ? multiattackNames(m).length : 1);

/** Whether its Action goes on Multiattack (or a single attack), so the rest of that can still follow. */
const attacking = (use: TurnUse) => !!use.attacks || !!use.extras;

/** The attacks it still has this turn. */
export const attacksLeft = (use: TurnUse, m: Stats | undefined): number => (use.action && !attacking(use) ? 0 : Math.max(0, monsterAttacks(m) - (use.attacks ?? 0)));

/** From what roll of a d6, at the start of its turn, a breath comes back (null: it never runs out). */
export function rechargesOn(m: Stats | undefined, name: string): number | null {
  // (the rules data has lost its "Recharge 5-6"; in the rules every breath that does damage has one)
  if (!/ Breath$/.test(name) || !m?.actions.some((a) => a.name === name && a.damage?.length)) return null;
  return /golem|mephit/.test(m.index) ? 6 : 5;
}

/**
 * What is used after it attacks (`name` left out), or does something else its stat block names.
 * A reason in a few words when it can't.
 */
export function useMonster(use: TurnUse, m: Stats | undefined, o: { myTurn: boolean; name?: string; spent?: string[] }): TurnUse | string {
  if (!o.name) {
    const after = useAttack(use, { myTurn: o.myTurn, perAction: monsterAttacks(m) });
    return typeof after !== 'string' ? after : !o.myTurn ? 'Reaction used this round' : use.attacks ? 'Attacked this turn' : 'Action used this turn';
  }
  if (!o.myTurn) return 'Only on its own turn';
  if (m?.bonusActions.some((a) => a.name === o.name)) {
    const after = useBonusAction(use, o);
    return typeof after === 'string' ? 'Bonus Action used this turn' : after;
  }
  if (o.spent?.includes(o.name)) return 'Not back yet';
  const taken = use.attacks ? 'Attacked this turn' : 'Action used this turn';
  if (use.action && !attacking(use)) return taken;
  const desc = multiattackOf(m);
  const name = o.name.replace(/ \(.*/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // "It can replace one attack with a use of Roar": it takes the place of that attack.
  const instead = desc.match(new RegExp(`replace (one|two|any|the [\\w ]+?) attacks? with [^.]*\\b${name}\\b`));
  if (instead) {
    const cost = NUMBERS[instead[1]] ?? 1;
    return attacksLeft(use, m) < cost ? taken : { ...use, action: true, attacks: (use.attacks ?? 0) + cost };
  }
  // "...and uses Constrict": it comes on top of the attacks.
  const extra = desc.match(new RegExp(`\\buses? [^.]*\\b${name}\\b( twice)?`));
  if (extra && !desc.includes(`or uses ${o.name}`)) return (use.extras ?? 0) >= (extra[1] ? 2 : 1) ? taken : { ...use, action: true, extras: (use.extras ?? 0) + 1 };
  return use.action ? taken : { ...use, action: true };
}
