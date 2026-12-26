// What a creature can still do on a turn: its Action, Bonus Action and Reaction, the attacks of
// its Attack action, the one spell slot a turn, and its one death saving throw.
// Pure functions: the server uses them to decide, the tests check them.
import type { TurnUse } from './protocol.ts';

/** What casting a spell takes, from its casting time ("Action", "Bonus Action", "Reaction, which…"). */
export type ActionCost = 'action' | 'bonus' | 'reaction';

export function castingCost(castingTime: string | undefined): ActionCost {
  const t = (castingTime ?? '').trim().toLowerCase();
  if (t.startsWith('bonus action')) return 'bonus';
  if (t.startsWith('reaction')) return 'reaction';
  // "Action", and longer casting times (1 minute…), which in a fight take your action too.
  return 'action';
}

/**
 * Attacks one Attack action gives (Extra Attack). Fighters get more at levels 11 and 20;
 * Barbarians, Monks, Paladins and Rangers get a second attack at level 5. Extra Attack from
 * several classes doesn't add up, so the best one counts.
 */
export function attacksPerAction(classes: { classIndex: string; level: number }[]): number {
  let best = 1;
  for (const { classIndex, level } of classes) {
    if (classIndex === 'fighter') best = Math.max(best, level >= 20 ? 4 : level >= 11 ? 3 : level >= 5 ? 2 : 1);
    else if (['barbarian', 'monk', 'paladin', 'ranger'].includes(classIndex) && level >= 5) best = Math.max(best, 2);
  }
  return best;
}

/** Legendary Actions a round, for the monsters that have them. */
export const LEGENDARY_ACTIONS = 3;

const NO_ACTION = "You've already used your action this turn.";
const NO_BONUS = "You've already used your Bonus Action this turn.";
const NO_REACTION = "You've already used your reaction this round.";
export const ONE_SLOT = 'On a turn you can expend only one spell slot to cast a spell, and you already have this turn.';

/**
 * An attack with a weapon (or an unarmed strike). On your own turn it is part of the Attack
 * action: the first attack uses the action, Extra Attack lets you make the rest with the same
 * action. An off-hand attack uses the Bonus Action. On someone else's turn it is an
 * opportunity attack (or a readied attack): it uses your reaction.
 * Returns what is used afterwards, or why it isn't allowed.
 */
export function useAttack(use: TurnUse, o: { myTurn: boolean; perAction: number; bonusAction?: boolean }): TurnUse | string {
  if (!o.myTurn) return use.reaction ? NO_REACTION : { ...use, reaction: true };
  if (o.bonusAction) return use.bonus ? NO_BONUS : { ...use, bonus: true };
  const made = use.attacks ?? 0;
  // The action went on something else (a spell, Dash, Help…).
  if (use.action && made === 0 && !use.extras) return NO_ACTION;
  if (made >= o.perAction) return o.perAction > 1 ? `You've made all ${o.perAction} attacks of your Attack action this turn.` : NO_ACTION;
  return { ...use, action: true, attacks: made + 1 };
}

/**
 * Casting a spell: it takes its casting time (Action, Bonus Action or Reaction), and on your
 * turn you can expend only one spell slot to cast a spell (cantrips, scrolls and rituals use
 * no slot). On someone else's turn only a reaction is possible.
 */
export function useSpell(use: TurnUse, o: { myTurn: boolean; cost: ActionCost; slot: boolean }): TurnUse | string {
  if (!o.myTurn) return use.reaction ? NO_REACTION : { ...use, reaction: true };
  if (o.slot && use.slot) return ONE_SLOT;
  const after: TurnUse = { ...use, ...(o.slot ? { slot: true } : {}) };
  if (o.cost === 'bonus') return use.bonus ? NO_BONUS : { ...after, bonus: true };
  if (o.cost === 'reaction') return use.reaction ? NO_REACTION : { ...after, reaction: true };
  return use.action ? NO_ACTION : { ...after, action: true };
}

/**
 * A death saving throw: in a fight, one at the start of each of your turns. Outside a fight
 * there are no turns, so they are rolled one after another (that comes to the same thing).
 * Returns why it isn't allowed, or null.
 */
export function deathSaveProblem(o: { inFight: boolean; myTurn: boolean; use: TurnUse }): string | null {
  if (!o.inFight) return null;
  if (!o.myTurn) return 'Death saves are rolled at the start of your turn.';
  if (o.use.deathSave) return "You've already rolled your death save this turn.";
  return null;
}

/**
 * Nick (weapon mastery): the extra attack of a Light weapon is made as part of the Attack
 * action instead of with the Bonus Action, once per turn. It follows an attack of that action.
 * Returns what is used afterwards, or why it isn't allowed.
 */
export function useNick(use: TurnUse, myTurn: boolean): TurnUse | string {
  if (!myTurn) return 'Nick works on your own turn, with your Attack action.';
  if (!use.attacks) return 'Attack first: Nick adds the extra Light weapon attack to your Attack action.';
  if (!use.light) return 'The extra attack comes after an attack with a Light weapon this turn.';
  if (use.nick) return "You've already used Nick this turn (the next extra attack takes your Bonus Action).";
  return { ...use, nick: true };
}

/**
 * Something that takes a Bonus Action, like drinking a potion or Second Wind: only on your own
 * turn, and once a turn. Returns what is used afterwards, or why it isn't allowed.
 */
export function useBonusAction(use: TurnUse, o: { myTurn: boolean }): TurnUse | string {
  if (!o.myTurn) return 'A Bonus Action is taken on your own turn.';
  return use.bonus ? NO_BONUS : { ...use, bonus: true };
}

/**
 * Dash, Disengage or Dodge: each takes your Action. A Rogue's Cunning Action (level 2) lets them
 * Dash or Disengage with the Bonus Action instead (used first, so the Action is kept for attacking).
 * Returns what is used afterwards, or why it isn't allowed.
 */
export function useMoveAction(use: TurnUse, what: 'dash' | 'disengage' | 'dodge', o: { myTurn: boolean; cunningAction?: boolean }): TurnUse | string {
  if (!o.myTurn) return 'You can do that on your own turn.';
  if (use[what]) return { ...use };
  // A Rogue keeps the Action for attacking: Cunning Action takes the Bonus Action first.
  if (o.cunningAction && what !== 'dodge' && !use.bonus) return { ...use, bonus: true, [what]: true, paid: { ...use.paid, [what]: 'bonus' } };
  if (!use.action) return { ...use, action: true, [what]: true, paid: { ...use.paid, [what]: 'action' } };
  return NO_ACTION;
}

/** Switching Dash, Disengage or Dodge back off (a mis-tap) gives back what it took this turn. */
export function undoMoveAction(use: TurnUse, what: 'dash' | 'disengage' | 'dodge'): TurnUse {
  if (!use[what]) return { ...use };
  const paid = use.paid?.[what];
  const next: TurnUse = { ...use, [what]: false, paid: { ...use.paid, [what]: undefined } };
  if (paid === 'bonus') next.bonus = false;
  if (paid === 'action' && !use.attacks) next.action = false;
  return next;
}
