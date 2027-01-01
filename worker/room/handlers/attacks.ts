import { foeBeside } from '../../../shared/movement.ts';
import { type Cover, coverBonus, coverText } from '../../../shared/cover.ts';
import { REVIVALS, SPELL_EFFECTS, SUMMONINGS } from '../../../shared/effects.ts';
import { crowds, dist, fromCaster, inRange, onBoard, toUnits } from '../../../shared/geometry.ts';
import { type Step, putAt, snapToSquare, spanOf, spanOfSize } from '../../../shared/grid.ts';
import { heightAt } from '../../../shared/rampart.ts';
import type { Area, DiceRoll, Requests, RollOutcome, SpellCast, Strike, TimedEffect, Token } from '../../../shared/protocol.ts';
import { IGNORES_COVER, LASTING, ONLY_ON, PULSING, PUSHES_FT, REVIVIFY_ROUNDS, SAVE_MEANS, SPIRITUAL_WEAPON, SPIRITUAL_WEAPON_MOVE_FT, TELEPORTS, attackRollsOf, damageLine, missileDarts, rollLine, spellRounds, spiritualWeaponDice } from '../../../shared/spells.ts';
import { castOf, cleanName, cleanTitle, num, requireDmOrOwner, requirePerson, requireRole, sanitizeStats } from '../clean.ts';
import { diceList } from '../dice.ts';
import { AREA_FLARE_MS, type Game } from '../game.ts';
import { randomInt } from '../dice.ts';
import { acOf, addCondition, carriesShield, isLightWeapon, attackAdvantage, buffRoll, characterOf, concentrate, coverOf, damage, deleteToken, endConcentration, exhaustionPenalty, hasCondition, heal, house, hpOf, isTurnOf, markUsed, monsterOf, planAmmo, planUse, profOf, pushAway, rollSave, saveMode, sheetOf, spellDcOf, spellInfo, stabilize, useUpMarks, weaponMasteryOf } from '../rules.ts';
import { addToken, freeSpot, rollerOf } from '../tokens.ts';
import { filled } from '../../../shared/solid.ts';
import { magicShows, playersSee } from '../players.ts';
import { canReact, offerCounterspell, offerShield } from '../reactions.ts';
import { type Ctx, GameError, type Handlers, type StoredMember, type StoredRoom } from '../types.ts';
import { usesLeft } from '../../../shared/rest.ts';
import { ABILITIES, classLevels } from '../../../shared/rules.ts';
import { critRange, discipleOfLife } from '../../../shared/features.ts';
import { LEGENDARY_ACTIONS, useNick } from '../../../shared/turns.ts';

/**
 * Dragonborn Breath Weapon: it replaces one attack of the Attack action, and can be used
 * Proficiency Bonus times per Long Rest. Returns its DC and damage (worked out from the
 * character), and a function that counts the use once the request has gone through.
 */
function planBreath(room: StoredRoom, me: StoredMember, attacker: Token) {
  const c = characterOf(room, attacker);
  if (!c) throw new GameError('Only characters have a Breath Weapon.');
  const sheet = sheetOf(room, c);
  const b = sheet.attacks.find((a) => a.name === 'Breath Weapon');
  const m = b?.damage.match(/^(\d+)d(\d+)\s*(\w*)/);
  if (!b?.dc || !m) throw new GameError(`${c.name} has no Breath Weapon.`);
  if (usesLeft(sheet.trackers, c.autoUsed, 'breath-weapon') <= 0 && me.role === 'player') throw new GameError('No Breath Weapon uses left: they come back after a Long Rest.');
  const markAttack = planUse(room, me, attacker, {});
  return {
    dc: b.dc,
    dice: [{ count: Number(m[1]), sides: Number(m[2]) }],
    type: m[3] ? m[3][0].toUpperCase() + m[3].slice(1) : '',
    mark() {
      markAttack();
      c.autoUsed = { ...c.autoUsed, 'breath-weapon': (c.autoUsed?.['breath-weapon'] ?? 0) + 1 };
    },
  };
}

/** What a player is told when aiming at something they can't see (nothing about what's there). */
const UNSEEN = "You can't see anything there.";

/**
 * A player can only aim at a creature their screen shows: one out of the party's sight (in the
 * dark, round a corner) or hidden by the DM isn't on it, and the answer mustn't give it away.
 * (The 2024 rules let you attack a square you guess at, with Disadvantage; the screens have no
 * way to aim at an empty-looking square, so that's left to the DM.)
 */
export function requireSeen(ctx: Ctx, t: Token | undefined): asserts t is Token {
  if (ctx.me?.role === 'player' && (!t || !playersSee(ctx.game.partySight(ctx.room), t))) throw new GameError(UNSEEN);
}

/**
 * A weapon's mastery property, after an attack roll: Sap, Slow and Vex leave a mark until the
 * attacker's next turn, Topple asks for a Constitution save, Push moves the target, Cleave
 * allows a second attack, Graze deals damage on a miss. Returns extra damage and a note.
 */
async function masteryEffect(
  game: Game,
  room: StoredRoom,
  myId: string,
  o: { attacker: Token; target: Token; hit: boolean; dealt: number; melee: boolean; myTurn: boolean; mastery: NonNullable<ReturnType<typeof weaponMasteryOf>>; damageType: string; cleaving: boolean },
): Promise<{ damage: number; note: string; cleaveFrom?: string }> {
  const { attacker, target, mastery: m } = o;
  const combat = room.combat;
  const none = { damage: 0, note: '' };
  if (!o.hit) {
    if (m.mastery !== 'graze' || m.mod <= 0 || hasCondition(target, 'dead')) return none;
    const d = damage(room, target, m.mod, o.damageType, false);
    return { damage: d.dealt, note: `Graze: ${d.dealt} damage even on the miss` };
  }
  // Nothing more happens to a creature that just went down (Cleave still moves on to the next).
  if (m.mastery !== 'cleave' && (hpOf(room, target)?.current ?? 1) <= 0) return none;
  const mark = (t: Token, kind: 'sap' | 'slow' | 'vex', extra: { targetId?: string; ends?: number } = {}) => {
    t.marks = [...(t.marks ?? []).filter((x) => !(x.kind === kind && x.by === attacker.id && x.targetId === extra.targetId)), { kind, by: attacker.id, ...extra }];
  };
  switch (m.mastery) {
    case 'sap':
      if (!combat) return none;
      mark(target, 'sap');
      return { damage: 0, note: `Sap: ${target.name} has disadvantage on its next attack roll` };
    case 'slow':
      if (!combat || o.dealt <= 0) return none;
      mark(target, 'slow');
      return { damage: 0, note: `Slow: ${target.name}'s speed is 10 ft lower until ${attacker.name}'s next turn` };
    case 'vex':
      if (!combat || o.dealt <= 0) return none;
      // Until the end of the attacker's next turn: two turn ends if it's their turn now.
      mark(attacker, 'vex', { targetId: target.id, ends: o.myTurn ? 2 : 1 });
      return { damage: 0, note: `Vex: ${attacker.name} has advantage on the next attack against ${target.name}` };
    case 'topple': {
      const dc = 8 + m.mod + profOf(room, attacker);
      const { mode, autoFail } = saveMode(room, target, 'con');
      const [dice] = autoFail ? [[1]] : await game.askDice(room, rollerOf(room, target, myId), `${target.name}: CON save against Topple (DC ${dc})`, [{ sides: 20, count: mode ? 2 : 1 }]);
      const r = rollSave(room, target, 'con', dice);
      const falls = r.autoFail || r.total < dc;
      if (falls) addCondition(target, 'prone');
      return { damage: 0, note: `Topple: CON save ${r.total} against DC ${dc}, ${falls ? `${target.name} falls prone` : 'stays standing'}` };
    }
    case 'push': {
      const size = target.stats?.size ?? characterOf(room, target)?.summary.load?.size ?? 'Medium';
      if (size === 'Huge' || size === 'Gargantuan') return { damage: 0, note: `Push: ${target.name} is too big to push` };
      const pushed = pushAway(room, attacker, target, 2);
      return { damage: 0, note: pushed ? `Push: ${target.name} ${pushed.replace(/^pushed \d+ ft/, 'is $& away')}` : `Push: something is in the way, ${target.name} isn't moved` };
    }
    case 'cleave': {
      if (!combat || !o.myTurn || !o.melee || o.cleaving || combat.used[attacker.id]?.cleave) return none;
      combat.used[attacker.id] = { ...(combat.used[attacker.id] ?? {}), cleaveFrom: target.id };
      return { damage: 0, note: `Cleave: ${attacker.name} can attack another creature within 5 ft of ${target.name}`, cleaveFrom: target.id };
    }
    default:
      return none; // Nick works when the attack is made
  }
}

/** Beyond a ranged or thrown weapon's normal range, as far as its long range: Disadvantage. A character's weapon by its own sheet, a monster's as in its stat block. */
function longShot(room: StoredRoom, attacker: Token, target: Token, msg: AttackMsg): boolean {
  if (msg.cast) return false;
  const c = characterOf(room, attacker);
  const own = c && msg.weapon ? sheetOf(room, c).attacks.find((a) => a.weapon === msg.weapon) : undefined;
  const normal = own?.normalFt ?? (msg.longFt ? num(msg.rangeFt, 5, 2000) : 0);
  return normal > 0 && !inRange(attacker, target, normal);
}

/** The spell or weapon of a blow by its index in the rules, for the screens (see Strike). */
const struckWith = (spell: unknown, weapon?: unknown) => (spell ? { spell: String(spell).slice(0, 60) } : weapon ? { weapon: String(weapon).slice(0, 60) } : {});

type AttackMsg = Pick<Requests['combat:attack']['args'], 'label' | 'toHit' | 'damage' | 'damageBonus' | 'damageType'> & Partial<Requests['combat:attack']['args']>;

/**
 * One attack roll against a target's AC, and its damage on a hit: advantage from conditions,
 * cover, Bless, Shield, critical hits, Sneak Attack, Hunter's Mark. Records the roll (shown on
 * every screen) and returns it; the caller saves the game. `spend` replaces what the attack
 * normally uses (its action, or the spell's casting); `from` is where it comes from, if not
 * the attacker (a Spiritual Weapon).
 */
async function attackWith(ctx: Ctx, attacker: Token, target: Token, msg: AttackMsg, opts: { spend?: () => void; from?: Token; spellBeam?: string } = {}): Promise<{ roll: DiceRoll; cleaveFrom?: string }> {
  const { game, room, me } = ctx;
  requireSeen(ctx, target);
  const melee = !!msg.melee;
  const from = opts.from ?? attacker;
  // Cover from walls, furniture and creatures in the way (the DM can wave it).
  const cover: Cover = msg.ignoreCover && me?.role === 'dm' ? { level: 0, by: [] } : coverOf(room, from, target, [attacker.id, from.id]);
  if (cover.level === 'total') throw new GameError(`${target.name} is behind ${cover.by[0] ?? 'something solid'} (total cover): you can't aim at it from there.`);
  const attackCast = castOf(msg.cast);
  const combat = room.combat;
  const myTurn = isTurnOf(combat, attacker.id);
  const player = me?.role === 'player';
  // Weapon Mastery: the weapon's property, if the attacker carries it and has mastered it.
  const mastery = attackCast || opts.from ? null : weaponMasteryOf(room, attacker, msg.weapon);
  const useMastery = !!mastery && msg.mastery !== false;
  let spendAttack: () => void;
  if (opts.spend) spendAttack = opts.spend;
  else if (msg.cleave) {
    // Cleave: right after a hit with the weapon, a second creature within 5 ft of the first.
    const use = combat?.used[attacker.id] ?? {};
    const first = use.cleaveFrom ? room.tokens[use.cleaveFrom] : undefined;
    if (mastery?.mastery !== 'cleave') throw new GameError('Cleave needs a weapon with the Cleave mastery that you have mastered.');
    if (!combat || !myTurn || !first || use.cleave) throw new GameError('Cleave comes right after a hit with that weapon, once per turn.');
    if (target.id === first.id || target.id === attacker.id) throw new GameError('Cleave: choose another creature.');
    if (!inRange(first, target, 5)) throw new GameError(`${target.name} has to be within 5 ft of ${first.name}.`);
    if (!inRange(attacker, target, mastery.reachFt)) throw new GameError(`${target.name} is out of reach.`);
    spendAttack = () => {
      combat.used[attacker.id] = { ...combat.used[attacker.id], cleave: true };
      delete combat.used[attacker.id].cleaveFrom;
    };
  } else if (msg.legendary && me?.role === 'dm' && !characterOf(room, attacker)) {
    // A Legendary Action: right after someone else's turn, three a round.
    const { actions, resist } = attacker.legendary ?? { actions: 0, resist: 0 };
    const fighting = !!combat && combat.round > 0;
    if (fighting && !msg.anyway && (myTurn || actions >= LEGENDARY_ACTIONS)) throw new GameError(`${attacker.name}: ${myTurn ? "Only after someone else's turn" : 'No Legendary Actions left this round'}`);
    spendAttack = () => {
      if (fighting) attacker.legendary = { actions: Math.min(LEGENDARY_ACTIONS, actions + 1), resist };
    };
  } else if (msg.nick) {
    // Nick: a Light weapon's extra attack as part of the Attack action.
    if (mastery?.mastery !== 'nick') throw new GameError('Nick needs a weapon with the Nick mastery that you have mastered.');
    const inFight = !!combat && combat.round > 0 && combat.order.some((e) => e.tokenId === attacker.id);
    const next = inFight ? useNick(combat.used[attacker.id] ?? {}, myTurn) : null;
    if (typeof next === 'string' && player) throw new GameError(next);
    spendAttack = () => {
      if (next && typeof next !== 'string') combat!.used[attacker.id] = next;
    };
  } else {
    // The off-hand attack (two Light weapons) follows an attack with a Light weapon this turn.
    const inFight = !!combat && combat.round > 0 && combat.order.some((e) => e.tokenId === attacker.id);
    if (msg.bonusAction && !attackCast && player && inFight) {
      if (msg.weapon && !isLightWeapon(msg.weapon)) throw new GameError('The off-hand attack needs a Light weapon.');
      if (!combat!.used[attacker.id]?.light) throw new GameError('The off-hand attack comes after an attack with a Light weapon this turn.');
    }
    const spend = planUse(room, me, attacker, attackCast ? { cast: attackCast } : { bonusAction: !!msg.bonusAction, anyway: !!msg.anyway });
    const light = !attackCast && !msg.bonusAction && isLightWeapon(msg.weapon);
    // Another attack: the chance to Cleave has passed.
    spendAttack = () => {
      spend();
      if (light && combat?.used[attacker.id]) combat.used[attacker.id].light = true;
      if (combat?.used[attacker.id]?.cleaveFrom) delete combat.used[attacker.id].cleaveFrom;
    };
  }
  const spendAmmo = attackCast || opts.from ? () => {} : planAmmo(room, me, attacker, msg.weapon);
  // Help: an ally distracted the target (used up by this attack).
  const helper = room.combat?.helped?.[target.id];
  const helped = !!helper && helper !== attacker.id;
  if (helped) delete room.combat!.helped![target.id];
  // (only an enemy the players can see: anything else would tell them someone hides beside them)
  const sight = game.partySight(room);
  const close = !melee && !opts.from && foeBeside(attacker, Object.values(room.tokens).filter((t) => attacker.kind === 'monster' || playersSee(sight, t)), room.places[room.placeId]);
  const adv = attackAdvantage(room, attacker, target, melee, msg.advantage ?? null, helped ? [`helped by ${room.tokens[helper!]?.name ?? 'an ally'}`] : [], [...(longShot(room, attacker, target, msg) ? ['long range'] : []), ...(close ? ['an enemy within 5 ft'] : [])]);
  useUpMarks(attacker, target);
  // Guiding Bolt's glow helps one attack roll only.
  if (target.buffs?.some((b) => b.exposed)) {
    target.buffs = target.buffs.filter((b) => !b.exposed);
    if (!target.buffs.length) delete target.buffs;
  }
  // Attacking gives a hidden creature away (after this attack).
  const wasHidden = attacker.stealth !== undefined;
  spendAttack();
  spendAmmo();
  const toHit = Math.round(num(msg.toHit, -10, 40)) - exhaustionPenalty(attacker);
  const attackLabel = `${attacker.name}: ${cleanTitle(msg.label) || 'Attack'}${adv.mode === 'adv' ? ' (advantage: roll two d20, the higher counts)' : adv.mode === 'dis' ? ' (disadvantage: roll two d20, the lower counts)' : ''}`;
  const [d20s] = await game.askDice(room, me!.id, attackLabel, [{ sides: 20, count: adv.mode ? 2 : 1 }]);
  const d1 = d20s[0];
  const d2 = adv.mode ? d20s[1] : d1;
  const d20 = adv.mode === 'adv' ? Math.max(d1, d2) : adv.mode === 'dis' ? Math.min(d1, d2) : d1;
  // Bless, Bane: dice added to the roll.
  const blessed = buffRoll(attacker, 'attack');
  const rollTotal = d20 + toHit + blessed.total;
  let ac = acOf(room, target) + coverBonus(cover);
  // Improved Critical (Champion): weapon attacks are critical on 19 too.
  const attackerChar = characterOf(room, attacker);
  // Improved Critical is for weapons and Unarmed Strikes: not spells (nor their later beams).
  const critMin = !attackCast && !opts.spellBeam && !opts.from && attackerChar ? critRange(classLevels(attackerChar)) : 20;
  let hit = d20 >= critMin || (d20 !== 1 && rollTotal >= ac);
  // Reactions: Shield can turn a hit into a miss.
  let shieldNote = '';
  // (every other miss lands on the shield they carry: never worked out from the roll, it would give their AC away)
  let guard: Strike['guard'] = target.shielded ? 'spell' : carriesShield(room, target) && randomInt(2) === 1 ? 'shield' : undefined;
  if (hit && d20 < critMin && rollTotal < ac + 5 && (await offerShield(game, room, target, attacker, { roll: { hits: rollTotal, ac } }))) {
    ac += 5;
    hit = false;
    shieldNote = `${target.name} casts Shield`;
    guard = 'spell';
  }
  // Hits on a paralyzed or unconscious creature from within 5 ft are critical.
  const crit = hit && (d20 >= critMin || (melee && hasCondition(target, 'paralyzed', 'unconscious')));
  const outcome: RollOutcome = { target: target.name, targetId: target.id, result: crit ? 'crit' : hit ? 'hit' : 'miss', damage: 0 };
  const details = [rollLine({ d20, ...(adv.mode ? { both: [d1, d2] as [number, number] } : {}), bonus: toHit, extras: blessed.notes, total: rollTotal, against: `AC ${ac}` })];
  const groups = [{ sides: 20, rolls: adv.mode ? [d1, d2] : [d1], kept: [d20], total: d20 }];
  const notes: string[] = adv.reasons.length ? [`${adv.mode === 'adv' ? 'advantage' : adv.mode === 'dis' ? 'disadvantage' : 'cancelled out'}: ${adv.reasons.join(', ')}`] : [];
  if (cover.level) notes.push(`${coverText(cover.level)} from ${cover.by.join(', ')}`);
  if (shieldNote) notes.push(shieldNote);
  let damageDice: DiceRoll['damageDice'];
  if (hit) {
    const sneak = msg.sneakAttack && !(combat?.used[attacker.id]?.sneak) ? diceList([msg.sneakAttack]) : [];
    if (sneak.length && combat) markUsed(combat, attacker.id, { sneak: true });
    const parts = [
      { dice: diceList(msg.damage), bonus: Math.round(num(msg.damageBonus, -20, 50)), type: String(msg.damageType ?? '') },
      ...(Array.isArray(msg.extra) ? msg.extra.slice(0, 4) : []).map((x) => ({ dice: diceList([x]), bonus: 0, type: String(x?.type ?? '') })),
      ...(sneak.length ? [{ dice: sneak, bonus: 0, type: String(msg.damageType ?? '') }] : []),
      // Hunter's Mark, Hex: the caster's hits on the marked creature.
      ...(attacker.buffs ?? []).filter((b) => b.mark?.targetId === target.id).map((b) => ({ dice: diceList([{ count: Number(b.mark!.dice.split('d')[0]), sides: Number(b.mark!.dice.split('d')[1]) }]), bonus: 0, type: b.mark!.type })),
    ];
    if ((attacker.buffs ?? []).some((b) => b.mark?.targetId === target.id)) notes.push((attacker.buffs ?? []).find((b) => b.mark?.targetId === target.id)!.spell);
    if (sneak.length) notes.push('Sneak Attack');
    // All the damage dice at once (doubled on a critical hit; or, as a house rule, the
    // extra dice count as their maximum).
    const critMax = crit && house(room).crits === 'max';
    const asked = await game.askDice(
      room,
      me!.id,
      `${attacker.name}: damage${crit ? (critMax ? ' (critical hit: extra dice at their maximum)' : ' (critical hit: dice doubled)') : ''}`,
      parts.flatMap((p) => p.dice.map((g) => ({ sides: g.sides, count: g.count * (crit && !critMax ? 2 : 1) }))),
    );
    damageDice = parts.flatMap((p) => p.dice).map((g, i) => ({ sides: g.sides, rolls: asked[i] ?? [] }));
    let k = 0;
    const allRolls: number[] = [];
    let bonusTotal = 0;
    let rolledTotal = 0;
    for (const p of parts) {
      const rolls = p.dice.flatMap(() => asked[k++] ?? []);
      const maxed = critMax ? p.dice.reduce((a, g) => a + g.count * g.sides, 0) : 0;
      const amount = Math.max(0, rolls.reduce((a, b) => a + b, 0) + p.bonus + maxed);
      allRolls.push(...rolls, ...(maxed ? [maxed] : []));
      bonusTotal += p.bonus;
      rolledTotal += amount;
      const dealt = damage(room, target, amount, p.type, crit);
      outcome.damage += dealt.dealt;
      if (dealt.fell) outcome.fell = true;
      if (dealt.note) notes.push(dealt.note);
    }
    if (allRolls.length) details.push(`damage ${damageLine(allRolls, bonusTotal, rolledTotal)}`);
    if (msg.concentration) concentrate(room, attacker, cleanTitle(msg.concentration));
    // Guiding Bolt: the next attack roll against it has Advantage, until the end of the caster's next turn.
    if (attackCast?.spell === 'guiding-bolt' && (hpOf(room, target)?.current ?? 1) > 0) {
      target.buffs = [...(target.buffs ?? []).filter((b) => !b.exposed), { spell: 'Guiding Bolt', by: attacker.id, exposed: isTurnOf(room.combat, attacker.id) ? 2 : 1 }];
      notes.push('the next attack roll against it has advantage');
    }
  }
  // Weapon Mastery: what the property does after the roll.
  let cleaveFrom: string | undefined;
  if (useMastery && mastery) {
    const r = await masteryEffect(game, room, me!.id, { attacker, target, hit, dealt: outcome.damage, melee, myTurn, mastery, damageType: String(msg.damageType ?? ''), cleaving: !!msg.cleave });
    outcome.damage += r.damage;
    if (r.note) notes.push(r.note);
    cleaveFrom = r.cleaveFrom;
  }
  if (wasHidden) {
    delete attacker.stealth;
    attacker.conditions = (attacker.conditions ?? []).filter((c) => c !== 'invisible');
    notes.push(`${attacker.name} is no longer hidden`);
  }
  if (notes.length) outcome.note = [...new Set(notes)].join(', ');
  outcome.detail = details.join(' · ');
  const roll = game.recordRoll(room, {
    id: crypto.randomUUID(), byId: me!.id, byName: attacker.name,
    label: `${attacker.name} attacks ${target.name}: ${cleanTitle(msg.label) || 'attack'} (AC ${ac})`,
    groups, modifier: toHit + blessed.total, total: rollTotal, at: Date.now(), outcomes: [outcome], ...(damageDice?.length ? { damageDice } : {}),
  }, undefined, attacker);
  // (a hit that was no spell and not from close by was shot or thrown)
  game.struck(room, roll, attacker, { with: cleanTitle(msg.label) || 'attack', how: attackCast || opts.spellBeam || opts.from ? 'spell' : melee ? 'melee' : 'ranged', ...struckWith(attackCast?.spell ?? opts.spellBeam, msg.weapon), ...(msg.damageType ? { damageType: String(msg.damageType).slice(0, 20) } : {}) }, () => (guard && !hit ? { guard } : {}));
  return { roll, ...(cleaveFrom ? { cleaveFrom } : {}) };
}

/**
 * An Opportunity Attack: whoever controls the creature is asked, and strikes with what their
 * screen offers (a character's own weapon, a monster's own attack). Checked like any attack.
 */
export async function offerStrike(ctx: Ctx, attacker: Token, mover: Token): Promise<void> {
  const { game, room } = ctx;
  if (attacker.ownerId && !playersSee(game.partySight(room), mover)) return; // (only what you can see)
  const answer = await game.askReaction(room, attacker, {
    kind: 'strike',
    tokenId: attacker.id,
    targetId: mover.id,
    title: 'Opportunity Attack?',
    text: [`${mover.name} walks out of ${attacker.ownerId ? 'your' : `${attacker.name}'s`} reach.`],
    cost: attacker.ownerId ? 'Uses your Reaction' : 'Uses its Reaction',
    yes: 'Strike',
    no: attacker.ownerId ? 'Let it go' : 'Let them go',
  });
  const me = answer && room.members[answer.by];
  if (answer?.choice !== 'yes' || !answer.attack || !me || room.tokens[mover.id] !== mover || room.tokens[attacker.id] !== attacker || !canReact(room, attacker)) return;
  game.reacting = attacker.name;
  try {
    await attackWith({ ...ctx, me }, attacker, mover, { ...answer.attack, melee: true, cast: undefined, cleave: undefined, nick: undefined, bonusAction: undefined }, { spend: () => room.combat && markUsed(room.combat, attacker.id, { reaction: true }) });
  } catch (e) {
    // (an attack that can't be made after all doesn't stop anyone from walking on)
    if (!(e instanceof GameError)) throw e;
  } finally {
    game.reacting = null;
  }
}

/** An instant area is marked done and taken off the map a few seconds later (after its flare). */
function clearAreaSoon(game: Game, room: StoredRoom, area: Area) {
  area.done = Date.now();
  setTimeout(() => {
    if (game.room !== room || !room.areas.some((a) => a.id === area.id)) return;
    room.areas = room.areas.filter((a) => a.id !== area.id);
    game.commit(room).catch(() => {});
  }, AREA_FLARE_MS);
}

/** The spell a request casts: as the screen sent it, or the request's own spell and slot level. */
function castFrom(msg: { cast?: SpellCast; spell: string; slotLevel?: number }): SpellCast {
  return castOf(msg.cast) ?? { spell: String(msg.spell ?? ''), slotLevel: Math.round(num(msg.slotLevel, 0, 9)) };
}

/** Attacks, saving throws, healing and spells. */
export const attacksRequests = {
  'combat:casting': async (ctx, msg) => {
    const { game, room, me } = ctx;
    // The DM says a monster casts a spell (its stat block only describes them): anyone who can
    // may answer with Counterspell before the DM goes on.
    requireRole(me, 'dm');
    const caster = room.tokens[msg.tokenId];
    if (!caster) throw new GameError('Token not found.');
    // On its own turn that is its Action (or one attack of its Multiattack); a Legendary Action isn't.
    if (isTurnOf(room.combat, caster.id)) planUse(room, me, caster, { part: 'Spellcasting', anyway: !!msg.anyway })();
    const stopped = await offerCounterspell(game, room, caster);
    await game.commit(room);
    return { stopped } satisfies Requests['combat:casting']['result'];
  },

  'spell:effect': async (ctx, msg) => {
    const { game, room, me } = ctx;
    // Bless, Bane, Shield of Faith, Hunter's Mark…: they work on every roll until concentration ends.
    requirePerson(me);
    const caster = room.tokens[msg.casterId];
    const key = String(msg.spell ?? '');
    const fx = SPELL_EFFECTS[key];
    if (!caster || !fx) throw new GameError('Unknown spell.');
    if (me.role === 'player' && caster.ownerId !== me.id) throw new GameError('You can only cast with your own character.');
    const name = fx.name;
    const info = spellInfo(room, key);
    const slotLevel = Math.round(num(msg.slotLevel, 0, 9));
    const extra = Math.max(0, slotLevel - (info?.level ?? 9));
    const max = fx.targets + (fx.perSlot ?? 0) * extra;
    const targets = (Array.isArray(msg.targetIds) ? msg.targetIds : []).map((id) => room.tokens[id]).filter((t): t is Token => !!t).slice(0, max);
    if (!targets.length) throw new GameError('Choose who it works on.');
    const far = targets.find((t) => t.id !== caster.id && !inRange(caster, t, fx.rangeFt));
    if (far) throw new GameError(`${far.name} is out of range.`);
    // Hunter's Mark: when the marked creature drops to 0 HP, the mark moves to a new one as a
    // Bonus Action, without casting it again.
    const marked = fx.mark && caster.concentration?.spell === name ? caster.buffs?.find((b) => b.spell === name && b.mark)?.mark : undefined;
    const moving = !!marked && (!room.tokens[marked.targetId] || (hpOf(room, room.tokens[marked.targetId])?.current ?? 1) <= 0);
    if (moving) planUse(room, me, caster, { bonusAction: true })();
    else {
      planUse(room, me, caster, { cast: castFrom(msg) })();
      // A new concentration spell ends the caster's old one; Longstrider needs none and simply lasts its hour.
      if (info?.concentration ?? true) concentrate(room, caster, name, undefined, undefined, info ? spellRounds(info, slotLevel) : null);
    }
    const lasts = info && !info.concentration ? spellRounds(info, slotLevel) : null;
    const outcomes: RollOutcome[] = [];
    const resisted: string[] = [];
    for (const t of targets) {
      let affected = true;
      let note = fx.text;
      let detail: string | undefined;
      if (fx.save) {
        const r = rollSave(room, t, fx.save);
        const dc = spellDcOf(room, caster);
        affected = r.total < dc || r.autoFail;
        note = affected ? fx.text : 'resists';
        detail = r.autoFail ? 'fails automatically' : rollLine({ d20: r.d20, bonus: r.bonus, extras: r.buffNotes, total: r.total, against: `DC ${dc}` });
      }
      if (!affected) resisted.push(t.id);
      if (affected) {
        if (fx.mark) caster.buffs = [...(caster.buffs ?? []).filter((b) => b.spell !== name), { spell: name, by: caster.id, mark: { targetId: t.id, ...fx.mark } }];
        else t.buffs = [...(t.buffs ?? []).filter((b) => !(b.spell === name && b.by === caster.id)), { spell: name, by: caster.id, ...fx.buff, ...(lasts ? { rounds: lasts } : {}) }];
      }
      outcomes.push({ target: t.name, targetId: t.id, result: fx.save ? (affected ? 'failed' : 'saved') : 'info', damage: 0, note: moving ? `the mark moves to ${t.name}: ${note}` : note, ...(detail ? { detail } : {}) });
    }
    const roll = game.recordRoll(room, {
      id: crypto.randomUUID(), byId: me.id, byName: caster.name, label: `${caster.name} casts ${name}`,
      groups: [], modifier: 0, total: 0, at: Date.now(), outcomes,
    }, undefined, caster, !magicShows(room, game.partySight(room), caster, targets.map((t) => t.id)));
    game.cast(room, caster, { with: name, spell: key }, targets, roll.id, resisted);
    await game.commit(room);
    return { roll } satisfies Requests['spell:effect']['result'];
  },

  'combat:cast': async (ctx, msg) => {
    const { game, room, me } = ctx;
    // A spell with nothing to roll: it still takes its action, and its slot.
    requirePerson(me);
    const token = room.tokens[msg.tokenId];
    const cast = castOf(msg.cast);
    if (!token || !cast) throw new GameError('Unknown spell.');
    if (me.role === 'player' && token.ownerId !== me.id) throw new GameError('You can only cast with your own character.');
    // Misty Step: a teleport to a free spot within range (walls and movement don't matter).
    const reach = TELEPORTS[cast.spell];
    const asked = reach && msg.to ? { x: num(msg.to.x, -1e6, 1e6), y: num(msg.to.y, -1e6, 1e6) } : null;
    if (reach && !asked) throw new GameError('Choose where to appear.');
    // It lands on squares, counted from where it stands like any range.
    const span = spanOf(token) || 1;
    const flat = asked && snapToSquare(asked, span, room.board);
    // (onto a wall too)
    const to = flat && { ...flat, up: heightAt(room.places[room.placeId]?.features, flat, false, span) || undefined };
    if (asked && to) {
      if (!onBoard(asked, room.board)) throw new GameError('That is off the map.');
      if (!inRange(token, { ...token, ...to }, reach)) throw new GameError(`That is more than ${reach} ft away.`);
      const blocker = Object.values(room.tokens).find((t) => t.id !== token.id && !t.left && crowds(to, span, [t]));
      if (blocker) throw new GameError(`${me.role === 'player' && !playersSee(game.partySight(room), blocker) ? 'Someone' : blocker.name} is there.`);
      if (!to.up && filled(room.places[room.placeId]?.features, to)) throw new GameError('There is no room to stand there.');
    }
    planUse(room, me, token, { cast })();
    game.cast(room, token, { with: spellInfo(room, cast.spell)?.name ?? 'Magic', spell: cast.spell });
    if (to) putAt(token, to);
    // Shield cast by hand (a reaction): +5 AC until the start of its next turn.
    if (cast.spell === 'shield' && room.combat) token.shielded = true;
    return game.commit(room);
  },

  'combat:concentrate': async (ctx, msg) => {
    const { game, room, me } = ctx;
    const token = room.tokens[msg.tokenId];
    if (!token) throw new GameError('Token not found.');
    requireDmOrOwner(me, token.ownerId);
    const concCast = msg.spell ? castOf(msg.cast) : null;
    if (concCast) planUse(room, me, token, { cast: concCast })();
    // (without a cast it is only the holding on: the spell itself was seen already)
    if (msg.spell && concCast && !msg.areaId) game.cast(room, token, { with: cleanTitle(msg.spell), ...struckWith(concCast.spell) });
    const old = token.concentration;
    if (old) endConcentration(room, token);
    // It lasts the spell's duration (rounds, counted down as time passes).
    const info = msg.spell ? spellInfo(room, concCast?.spell ?? cleanTitle(msg.spell)) : undefined;
    if (msg.spell) concentrate(room, token, cleanTitle(msg.spell), msg.areaId ? String(msg.areaId) : undefined, undefined, info ? spellRounds(info, concCast?.slotLevel ?? 0) : null);
    if (old && msg.spell) game.notifyMagic(room, token, `${token.name} stops concentrating on ${old.spell}.`);
    return game.commit(room);
  },

  'spell:summon': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requirePerson(me);
    const caster = room.tokens[msg.casterId];
    const spell = SUMMONINGS[String(msg.spell ?? '')];
    if (!caster || !spell) throw new GameError('Unknown spell.');
    if (me.role === 'player' && caster.ownerId !== me.id) throw new GameError('You can only cast with your own character.');
    const monster = String(msg.monster ?? '');
    if (!spell.options.includes(monster)) throw new GameError('That creature can\'t be summoned with this spell.');
    planUse(room, me, caster, { cast: castFrom(msg) })();
    const count = Math.max(1, Math.min(spell.count(Math.round(num(msg.slotLevel, 0, 9))), Math.round(num(msg.count, 1, 20))));
    // A familiar or steed: a new one replaces the old.
    if (spell.single) {
      for (const t of Object.values(room.tokens)) if (t.summon?.by === caster.id && t.summon.spell === spell.name) {
        deleteToken(room, t.id);
      }
    }
    game.cast(room, caster, { with: spell.name, spell: String(msg.spell) });
    const name = cleanName(msg.name) || 'Summon';
    const added: Token[] = [];
    for (let i = 0; i < count; i++) {
      // Next to the caster, on as many squares as its size takes.
      const stats = sanitizeStats(msg.stats);
      const token = addToken(room, { name: count > 1 ? `${name} ${i + 1}` : name, kind: 'npc', color: caster.color, ownerId: caster.ownerId, ...freeSpot(room, caster, undefined, spanOfSize(stats.size)) });
      token.stats = stats;
      token.speedFt = num(msg.speedFt, 0, 300);
      token.summon = { by: caster.id, spell: spell.name };
      if (caster.hidden) token.hidden = true;
      added.push(token);
    }
    // In a fight, they act right after their summoner.
    if (room.combat) {
      const at = room.combat.order.findIndex((e) => e.tokenId === caster.id);
      const init = at >= 0 ? room.combat.order[at].init : null;
      const where = at >= 0 ? at + 1 : room.combat.order.length;
      room.combat.order.splice(where, 0, ...added.map((t) => ({ tokenId: t.id, init })));
      if (where <= room.combat.turn && room.combat.round > 0) room.combat.turn += added.length;
    }
    const said = `${caster.name} casts ${spell.name}: ${added.map((t) => t.name).join(', ')} appear${added.length === 1 ? 's' : ''}.`;
    if (playersSee(game.partySight(room), caster)) game.notify(room, said);
    else game.notifyRole(room, 'dm', said);
    return game.commit(room);
  },

  'spell:revive': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requirePerson(me);
    const caster = room.tokens[msg.casterId];
    const target = room.tokens[msg.targetId];
    const spell = REVIVALS[String(msg.spell ?? '')];
    if (!caster || !target || !spell) throw new GameError('Unknown spell.');
    if (me.role === 'player' && caster.ownerId !== me.id) throw new GameError('You can only cast with your own character.');
    if (target.id !== caster.id && !inRange(caster, target, spell.rangeFt)) throw new GameError(`${target.name} is out of range.`);
    const hp = hpOf(room, target);
    const c = characterOf(room, target);
    let note: string;
    if (spell.stabilize) {
      if (!hp || hp.current > 0 || hasCondition(target, 'dead')) throw new GameError(`${spell.name} only works on someone dying (at 0 HP, not dead).`);
      stabilize(room, target);
      planUse(room, me, caster, { cast: castFrom(msg) })();
      note = 'stable';
    } else {
      if (!hasCondition(target, 'dead')) throw new GameError(`${target.name} isn't dead.`);
      if (String(msg.spell) === 'revivify' && target.deadFor !== undefined && target.deadFor > REVIVIFY_ROUNDS) throw new GameError(`Revivify only works within a minute of dying, and ${target.name} died longer ago.`);
      planUse(room, me, caster, { cast: castFrom(msg) })();
      delete target.deadFor;
      target.conditions = (target.conditions ?? []).filter((x) => !['dead', 'unconscious', 'stable'].includes(x));
      if (hp) hp.current = spell.hp === 'max' ? hp.max : 1;
      if (c) c.deathSaves = { successes: 0, failures: 0 };
      note = `back to life with ${hp?.current ?? 1} HP${spell.cost ? ` (uses ${spell.cost})` : ''}`;
    }
    const roll = game.recordRoll(room, {
      id: crypto.randomUUID(), byId: me.id, byName: caster.name, label: `${caster.name} casts ${spell.name} on ${target.name}`,
      groups: [], modifier: 0, total: 0, at: Date.now(), outcomes: [{ target: target.name, targetId: target.id, result: 'info', damage: 0, note: `${target.name} is ${note}` }],
    }, undefined, caster);
    game.cast(room, caster, { with: spell.name, spell: String(msg.spell) }, [target], roll.id);
    await game.commit(room);
    return { roll } satisfies Requests['spell:revive']['result'];
  },

  'combat:heal': async (ctx, msg) => {
    const { game, room, me } = ctx;
    const target = room.tokens[msg.targetId];
    const healer = msg.healerId ? room.tokens[msg.healerId] : null;
    if (!target) throw new GameError('Token not found.');
    requireDmOrOwner(me, healer?.ownerId);
    if (hasCondition(target, 'dead')) throw new GameError(`${target.name} is dead: healing can't help, only magic like Revivify.`);
    const healCast = castOf(msg.cast);
    const spendHeal = healer && healCast ? planUse(room, me, healer, { cast: healCast }) : () => {};
    const dice = diceList(msg.dice);
    const rolls = (await game.askDice(room, me!.id, `${healer?.name ?? me!.name}: ${cleanTitle(msg.label) || 'Healing'}`, dice)).flat();
    // Disciple of Life (Life Domain): a spell cast with a slot heals 2 + the slot's level more.
    const healerChar = healer ? characterOf(room, healer) : undefined;
    const disciple = healerChar && healCast && !healCast.via ? discipleOfLife(classLevels(healerChar), healCast.slotLevel) : 0;
    const bonus = Math.round(num(msg.bonus, -10, 50)) + disciple;
    const total = Math.max(0, rolls.reduce((a, b) => a + b, 0) + bonus);
    const before = hpOf(room, target)?.current ?? 0;
    heal(room, target, total);
    spendHeal();
    // What they really got back (no more than their maximum).
    const regained = Math.max(0, (hpOf(room, target)?.current ?? 0) - Math.max(0, before));
    const detail = `${damageLine(rolls, bonus, total) || total}${regained < total ? ` (no more than the maximum)` : ''}`;
    // (a healing spell someone works on itself: see magicShows)
    const sight = game.partySight(room);
    const quiet = !!healer && !!healCast && playersSee(sight, healer) && !magicShows(room, sight, healer, [target.id]);
    const roll = game.recordRoll(room, {
      id: crypto.randomUUID(), byId: me!.id, byName: healer?.name ?? me!.name,
      label: `${healer ? `${healer.name} heals ` : ''}${target.name}: ${cleanTitle(msg.label) || 'Healing'}`,
      groups: dice.length ? [{ sides: dice[0].sides, rolls, kept: rolls, total }] : [], modifier: 0, total, at: Date.now(),
      outcomes: [{ target: target.name, targetId: target.id, result: 'info', damage: 0, healed: regained, detail, ...(disciple ? { note: `Disciple of Life +${disciple}` } : {}) }],
    }, undefined, healer, quiet);
    game.struck(room, roll, healer, { with: cleanTitle(msg.label) || 'Healing', how: 'heal', ...struckWith(healCast?.spell) });
    await game.commit(room);
    return { roll } satisfies Requests['combat:heal']['result'];
  },

  'combat:attack': async (ctx, msg) => {
    const { game, room, me } = ctx;
    const attacker = room.tokens[msg.attackerId];
    const target = room.tokens[msg.targetId];
    if (!attacker) throw new GameError('Token not found.');
    requireDmOrOwner(me, attacker.ownerId, 'You can only attack with your own character.');
    requireSeen(ctx, target);
    if (!target) throw new GameError('Token not found.');
    const cast = castOf(msg.cast);
    // Eldritch Blast's beams and Scorching Ray's rays: one attack roll each, at one target or several.
    const rolls = cast ? attackRollsOf(cast.spell, cast.slotLevel, characterOf(room, attacker)?.level ?? 1) : 1;
    const more = (Array.isArray(msg.moreTargetIds) ? msg.moreTargetIds : []).slice(0, rolls - 1).map((id) => room.tokens[id]);
    for (const t of more) requireSeen(ctx, t);
    if (more.some((t) => !t)) throw new GameError('Token not found.');
    const { roll: first, cleaveFrom } = await attackWith(ctx, attacker, target, msg);
    if (!more.length) {
      await game.commit(room);
      return { roll: first, ...(cleaveFrom ? { cleaveFrom } : {}) } satisfies Requests['combat:attack']['result'];
    }
    // The later ones are part of the same casting (no new action or slot).
    const all = [first];
    for (const t of more) all.push((await attackWith(ctx, attacker, t!, { ...msg, cast: undefined }, { spend: () => {}, spellBeam: cast!.spell })).roll);
    await game.commit(room);
    const roll: DiceRoll = { ...first, label: `${attacker.name}: ${cleanTitle(msg.label) || 'attack'} (${all.length} attacks)`, outcomes: all.flatMap((r) => r.outcomes ?? []) };
    return { roll } satisfies Requests['combat:attack']['result'];
  },

  'spell:weapon': async (ctx, msg) => {
    const { game, room, me } = ctx;
    // Spiritual Weapon: a floating weapon of force. Cast (a Bonus Action), it appears next to a
    // creature within 60 ft and strikes it; on later turns it moves 20 ft and strikes again (a
    // Bonus Action, no slot) while the caster concentrates.
    requirePerson(me);
    const caster = room.tokens[msg.casterId];
    const target = room.tokens[msg.targetId];
    if (!caster) throw new GameError('Token not found.');
    if (me.role === 'player' && caster.ownerId !== me.id) throw new GameError('You can only cast with your own character.');
    requireSeen(ctx, target);
    const cast = castOf(msg.cast);
    let weapon = Object.values(room.tokens).find((t) => t.summon?.by === caster.id && t.summon.spell === SPIRITUAL_WEAPON);
    let spend: () => void;
    if (cast) {
      if (cast.spell !== 'spiritual-weapon') throw new GameError('Unknown spell.');
      if (!inRange(caster, target, 60 + 5)) throw new GameError(`${target.name} is out of range (the weapon appears within 60 ft and strikes within 5 ft of it).`);
      spend = planUse(room, me, caster, { cast });
      weapon = undefined;
    } else {
      if (!weapon || caster.concentration?.spell !== SPIRITUAL_WEAPON) throw new GameError(`${caster.name} has no Spiritual Weapon to strike with.`);
      if (!inRange(weapon, target, SPIRITUAL_WEAPON_MOVE_FT + 5)) throw new GameError(`${target.name} is too far from the weapon (it moves 20 ft, then strikes within 5 ft).`);
      if (me.role === 'player' && room.combat && room.combat.round > 0 && room.combat.order.some((e) => e.tokenId === caster.id) && !isTurnOf(room.combat, caster.id)) throw new GameError('The weapon strikes again on your turn.');
      spend = planUse(room, me, caster, { bonusAction: true });
    }
    const slotLevel = cast ? Math.max(2, cast.slotLevel) : (weapon?.summon?.slotLevel ?? 2);
    if (cast) {
      // A new casting: the old weapon (and whatever else the caster concentrated on) ends.
      concentrate(room, caster, SPIRITUAL_WEAPON);
      weapon = addToken(room, { name: SPIRITUAL_WEAPON, kind: 'npc', color: caster.color, ownerId: null, x: target.x, y: target.y });
      weapon.summon = { by: caster.id, spell: SPIRITUAL_WEAPON, slotLevel };
      weapon.label = 'SW';
      if (caster.hidden) weapon.hidden = true;
    }
    // It moves next to the target, on the side it comes from.
    const from = weapon!.x === target.x && weapon!.y === target.y ? caster : weapon!;
    const d = dist(from, target) || 1;
    const reachOut = (spanOf(target) || 1) / 2 + 0.5;
    const spot = freeSpot(room, { x: target.x + ((from.x - target.x) / d) * reachOut, y: target.y + ((from.y - target.y) / d) * reachOut, up: target.up }, weapon!.id);
    putAt(weapon!, spot);
    const { roll } = await attackWith(ctx, caster, target, {
      label: SPIRITUAL_WEAPON, toHit: msg.toHit, melee: true, damageType: 'force',
      damage: [{ count: Number(spiritualWeaponDice(slotLevel).split('d')[0]), sides: 8 }], damageBonus: msg.damageBonus,
    }, { spend, from: weapon! });
    await game.commit(room);
    return { roll } satisfies Requests['spell:weapon']['result'];
  },

  'spell:missile': async (ctx, msg) => {
    const { game, room, me } = ctx;
    // Magic Missile: darts of force that always hit, one creature or several (1d4 + 1 each).
    requirePerson(me);
    const caster = room.tokens[msg.casterId];
    const cast = castOf(msg.cast);
    if (!caster || cast?.spell !== 'magic-missile') throw new GameError('Unknown spell.');
    if (me.role === 'player' && caster.ownerId !== me.id) throw new GameError('You can only cast with your own character.');
    const darts = missileDarts(Math.max(1, cast.slotLevel));
    const aimed = (Array.isArray(msg.targetIds) ? msg.targetIds : []).slice(0, darts).map((id) => room.tokens[id]);
    // ("a creature of your choice that you can see")
    for (const t of aimed) requireSeen(ctx, t);
    if (!aimed.length || aimed.some((t) => !t)) throw new GameError('Choose who the darts strike.');
    // Darts not aimed go to the last creature chosen.
    const perDart = [...aimed, ...Array(darts - aimed.length).fill(aimed[aimed.length - 1])] as Token[];
    for (const t of new Set(perDart)) {
      if (!inRange(caster, t, 120)) throw new GameError(`${t.name} is out of range.`);
      if (coverOf(room, caster, t, [caster.id]).level === 'total') throw new GameError(`${t.name} is behind total cover: you can't aim at it from there.`);
    }
    planUse(room, me, caster, { cast })();
    // Shield (a reaction) stops the darts aimed at its caster.
    const shielded = new Set<string>();
    for (const t of new Set(perDart)) {
      // (cast earlier this round it still stands: no new Reaction needed)
      if (t.shielded || (await offerShield(game, room, t, caster, 'missile'))) shielded.add(t.id);
    }
    const [rolls] = await game.askDice(room, me.id, `${caster.name}: Magic Missile (${darts} darts, 1d4 + 1 each)`, [{ sides: 4, count: darts }]);
    const outcomes: RollOutcome[] = [];
    let total = 0;
    for (const t of new Set(perDart)) {
      const mine = perDart.map((x, i) => (x === t ? rolls[i] : null)).filter((v): v is number => v !== null);
      const amount = mine.reduce((a, b) => a + b + 1, 0);
      total += amount;
      const parts = mine.map((v) => `${v} + 1`).join(', ');
      if (shielded.has(t.id)) {
        outcomes.push({ target: t.name, targetId: t.id, result: 'miss', damage: 0, note: 'Shield: the darts vanish', detail: `${mine.length} dart${mine.length > 1 ? 's' : ''}` });
        continue;
      }
      const dealt = damage(room, t, amount, 'force', false);
      outcomes.push({ target: t.name, targetId: t.id, ...(dealt.fell ? { fell: true } : {}), result: 'hit', damage: dealt.dealt, detail: `${mine.length} dart${mine.length > 1 ? 's' : ''}: ${parts} = ${amount}`, ...(dealt.note ? { note: dealt.note } : {}) });
    }
    const roll = game.recordRoll(room, {
      id: crypto.randomUUID(), byId: me.id, byName: caster.name, label: `${caster.name} casts Magic Missile`,
      groups: [{ sides: 4, rolls, kept: rolls, total }], modifier: 0, total, at: Date.now(), outcomes,
    }, undefined, caster);
    game.struck(room, roll, caster, { with: 'Magic Missile', how: 'spell', spell: 'magic-missile', damageType: 'force' }, (id) => ({ darts: perDart.filter((t) => t.id === id).length, ...(shielded.has(id) ? { guard: 'spell' as const } : {}) }));
    await game.commit(room);
    return { roll } satisfies Requests['spell:missile']['result'];
  },

  'combat:save': async (ctx, msg) => {
    const { game, room, me } = ctx;
    requirePerson(me);
    const attacker = msg.attackerId ? room.tokens[msg.attackerId] : null;
    if (me.role === 'player' && attacker?.ownerId !== me.id) throw new GameError('You can only do this for your own character.');
    // A Breath Weapon's numbers come from the character, not from the device.
    const breath = msg.breath && attacker ? planBreath(room, me, attacker) : null;
    const ability = breath ? 'dex' : (ABILITIES as string[]).includes(msg.ability) ? msg.ability : 'dex';
    const dc = breath ? breath.dc : Math.round(num(msg.dc, 1, 40));
    const saveCast = castOf(msg.cast);
    // Which spell this is (from the casting, or the area's name), for what the rules say about it.
    const spell = spellInfo(room, saveCast?.spell ?? cleanTitle(msg.label))?.index ?? '';
    const targets = (Array.isArray(msg.targetIds) ? msg.targetIds : []).slice(0, 30).map((id) => room.tokens[id]).filter((x): x is Token => !!x);
    const only = ONLY_ON[spell];
    if (only) {
      const wrong = targets.find((t) => !characterOf(room, t) && t.stats?.creature && !only.type.test(t.stats.creature));
      if (wrong) throw new GameError(`${only.text} ${wrong.name} isn't one.`);
    }
    if (saveCast && attacker) planUse(room, me, attacker, { cast: saveCast })();
    // A monster's breath, its Constrict: whatever its stat block says that takes.
    const part = attacker && !characterOf(room, attacker) ? [...(monsterOf(attacker)?.actions ?? []), ...(monsterOf(attacker)?.bonusActions ?? [])].find((a) => a.dc && a.name === msg.label) : undefined;
    if (part) planUse(room, me, attacker!, { part: part.name, anyway: !!msg.anyway })();
    breath?.mark();
    const dice = breath ? breath.dice : diceList(msg.damage);
    const damageType = breath ? breath.type : String(msg.damageType ?? '');
    const half = breath ? true : !!msg.half;
    const damageRolls = dice.length ? (await game.askDice(room, me.id, `${attacker?.name ?? me.name}: ${cleanTitle(msg.label) || 'damage'}`, dice)).flat() : [];
    const damageBonus = breath ? 0 : Math.round(num(msg.damageBonus, -20, 50));
    const total = Math.max(0, damageRolls.reduce((a, b) => a + b, 0) + damageBonus);
    const condition = typeof msg.condition === 'string' ? msg.condition.slice(0, 30) : '';
    const applied: { tokenId: string; condition: string }[] = [];
    const outcomes: RollOutcome[] = [];
    // Everyone rolls their saving throw at the same time (on screen, or with real dice).
    const saveDice = await Promise.all(
      targets.map((target) => {
        const { mode, autoFail } = saveMode(room, target, ability);
        if (autoFail) return Promise.resolve([[1]]);
        const roller = rollerOf(room, target, me.id);
        return game.askDice(room, roller, `${target.name}: ${ability.toUpperCase()} saving throw against ${cleanTitle(msg.label) || 'an effect'}${mode ? ` (${mode === 'adv' ? 'advantage' : 'disadvantage'}: roll two d20)` : ''}`, [{ sides: 20, count: mode ? 2 : 1 }]);
      }),
    );
    // DEX saves get the cover bonus against the effect's point of origin (not against Sacred Flame).
    const area = msg.areaId ? room.areas.find((a) => a.id === msg.areaId) : undefined;
    const origin: Step | null = area ? (fromCaster({ shape: area.shape, sizeFt: area.sizeFt }, area.rangeFt) ? { ...area.origin, up: attacker?.up } : area.target) : attacker;
    const coverCounts = ability === 'dex' && !IGNORES_COVER.includes(spell);
    const lasting = { ...msg.lasting, ...LASTING[spell] };
    for (const [i, target] of targets.entries()) {
      const r = rollSave(room, target, ability, saveDice[i][0]);
      const cover = coverCounts && origin && !r.autoFail ? coverOf(room, origin, target, attacker ? [attacker.id] : []) : null;
      if (cover?.level && cover.level !== 'total') r.total += cover.level;
      const saved = (r.total >= dc && !r.autoFail) || cover?.level === 'total';
      const amount = saved ? (half ? Math.floor(total / 2) : 0) : total;
      const dealt = amount > 0 ? damage(room, target, amount, damageType, false) : { dealt: 0, note: '', fell: false };
      if (!saved && condition) {
        addCondition(target, condition);
        applied.push({ tokenId: target.id, condition });
        // How long it lasts: some rounds, and/or a new save at the end of each of its turns.
        const rounds = lasting.rounds ? Math.round(num(lasting.rounds, 1, 14400)) : undefined;
        if (rounds || lasting.repeatSave) {
          const effect: TimedEffect = {
            condition, label: cleanTitle(msg.label) || condition, ...(rounds ? { rounds } : {}), ...(lasting.repeatSave ? { save: { ability, dc } } : {}),
            ...('then' in lasting && lasting.then ? { then: lasting.then } : {}), ...('endsOnDamage' in lasting && lasting.endsOnDamage ? { endsOnDamage: true } : {}),
          };
          target.timed = [...(target.timed ?? []).filter((e) => e.condition !== condition), effect];
        }
      }
      // Thunderwave: pushed away from the caster.
      const pushed = !saved && attacker && PUSHES_FT[spell] ? pushAway(room, attacker, target, toUnits(PUSHES_FT[spell])) : '';
      const means = SAVE_MEANS[spell]?.[saved ? 'saved' : 'failed'];
      outcomes.push({
        target: target.name,
        targetId: target.id,
        ...(dealt.fell ? { fell: true } : {}),
        result: saved ? 'saved' : 'failed',
        damage: dealt.dealt,
        note: [cover?.level === 'total' ? `out of reach behind ${cover.by[0]}` : '', cover?.level && cover.level !== 'total' ? `${coverText(cover.level)} from ${cover.by.join(', ')}` : '', r.mode ? (r.mode === 'adv' ? 'advantage' : 'disadvantage') : '', !saved && condition ? condition : '', pushed, means ?? '', dealt.note].filter(Boolean).join(', '),
        detail: [
          r.autoFail ? 'fails automatically' : rollLine({ d20: r.d20, bonus: r.bonus + (cover?.level && cover.level !== 'total' ? cover.level : 0), extras: r.buffNotes, total: r.total, against: `DC ${dc}` }),
          amount > 0 && damageRolls.length ? `damage ${damageLine(damageRolls, damageBonus, total)}${amount !== total ? `, halved to ${amount}` : ''}` : '',
        ].filter(Boolean).join(' · '),
      });
    }
    if (attacker && msg.concentration) concentrate(room, attacker, cleanTitle(msg.concentration), msg.areaId ? String(msg.areaId) : undefined, applied);
    // Spirit Guardians: the area keeps hurting enemies who end their turn in it, and moves with its caster.
    if (area && attacker && PULSING.includes(spell)) area.pulse = { ability, dc, damage: dice, damageType: damageType.slice(0, 20), half };
    // An instant area (Burning Hands) has done its work: it flares on the screens, then goes.
    if (area && !msg.concentration && !area.rounds) clearAreaSoon(game, room, area);
    const rollRecord = game.recordRoll(room, {
      id: crypto.randomUUID(), byId: me.id, byName: attacker?.name ?? me.name,
      label: `${attacker ? `${attacker.name}: ` : ''}${cleanTitle(msg.label) || 'Saving throw'} (DC ${dc} ${ability.toUpperCase()})`,
      groups: dice.length ? [{ sides: dice[0].sides, rolls: damageRolls, kept: damageRolls, total }] : [],
      modifier: 0, total, at: Date.now(), outcomes,
    }, undefined, attacker);
    game.struck(room, rollRecord, attacker, { with: cleanTitle(msg.label) || 'Saving throw', how: 'spell', ...struckWith(spell), ...(area ? { areaId: area.id } : {}), ...(damageType ? { damageType: damageType.slice(0, 20) } : {}) }, (id) => (condition && applied.some((a) => a.tokenId === id) ? { condition } : {}));
    await game.commit(room);
    return { roll: rollRecord } satisfies Requests['combat:save']['result'];
  },
} satisfies Handlers;
