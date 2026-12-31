import { actingNow } from '../../shared/groups.ts';
import srd from '../../client/src/rules/srd-2024.json' with { type: 'json' };
import monsterData from '../../client/src/rules/monsters-2024.json' with { type: 'json' };
import { type Cover, coverBetween } from '../../shared/cover.ts';
import { rollBuffDice } from '../../shared/effects.ts';
import { xpForCr } from '../../shared/encounters.ts';
import { type Point, crowds, freeSpotNear, inRange } from '../../shared/geometry.ts';
import { type Step, putAt, snapToSquare, spanOf, stepBlocked } from '../../shared/grid.ts';
import { goodFooting } from '../../shared/places.ts';
import { heightAt, overBattlements } from '../../shared/rampart.ts';
import { filled } from '../../shared/solid.ts';
import { encumbrance } from '../../shared/magic.ts';
import { type Combat, type DiceRoll, HOUSE_DEFAULTS, type SpellCast, type Token, type TurnUse } from '../../shared/protocol.ts';
import { mergeHomebrew } from '../../shared/homebrew.ts';
import { withMagic } from '../../shared/magic.ts';
import { ammoFor, ammoLeft, noAmmoText, withoutOne } from '../../shared/ammo.ts';
import { ABILITIES, type Ability, type Character, type RulesData, type RulesItem, type RulesMonster, carriedWeight, classLevels, derive, mod, profBonus } from '../../shared/rules.ts';
import { MASTERY_TEXT, WEAPON_MASTERY, type Mastery, masteredWeapons, weaponAbility } from '../../shared/mastery.ts';
import { spendSlot } from '../../shared/rest.ts';
import { rechargesOn, useMonster } from '../../shared/monster-turn.ts';
import { attacksPerAction, castingCost, useAttack, useBonusAction, useSpell } from '../../shared/turns.ts';
import { SPIRITUAL_WEAPON, spellRounds } from '../../shared/spells.ts';
import { num } from './clean.ts';
import { randomInt } from './dice.ts';
import { GameError, type StoredMember, type StoredRoom } from './types.ts';

/** Darkvision by species, for characters saved before it was worked out with them. */
const SPECIES_DARKVISION: Record<string, number> = { dragonborn: 60, dwarf: 120, elf: 60, gnome: 60, orc: 120, tiefling: 60 };

/** The cover `target` has against something coming from `from`. */
export function coverOf(room: StoredRoom, from: Step, target: Token, except: string[]): Cover {
  const place = room.places[room.placeId];
  const others = Object.values(room.tokens)
    .filter((t) => t.id !== target.id && !except.includes(t.id) && t.summon?.spell !== SPIRITUAL_WEAPON)
    .map((t) => ({ id: t.id, x: t.x, y: t.y, up: t.up, name: t.name }));
  // (a spell's point on the wall is up there)
  const up = from.up ?? heightAt(place?.features, from, false);
  return coverBetween(place, place?.doors, { x: from.x, y: from.y, up }, target, others);
}

export function darkvisionOf(room: StoredRoom, t: Token) {
  const c = characterOf(room, t);
  if (!c) return 0;
  return c.summary.darkvision ?? SPECIES_DARKVISION[c.speciesIndex] ?? 0;
}

export function speedOf(room: StoredRoom, t: Token) {
  const c = characterOf(room, t);
  const load = loadOf(room, t);
  // Slow (weapon mastery): 10 ft less, however many times it was hit.
  const slowed = t.marks?.some((m) => m.kind === 'slow') ? 10 : 0;
  const base = (c?.summary.speedFt ?? t.speedFt ?? 30) + buffsOf(t).reduce((a, b) => a + (b.speed ?? 0), 0) - load.minus - slowed;
  const speed = Math.max(0, Math.floor(buffsOf(t).reduce((a, b) => a * (b.speedTimes ?? 1), base)));
  return load.speed === null ? speed : Math.min(speed, load.speed);
}

/** What a character's load does under the table's encumbrance rule. */
function loadOf(room: StoredRoom, t: Token) {
  const c = characterOf(room, t);
  const l = c?.summary.load;
  return l ? encumbrance(room.settings?.house?.encumbrance, l.carried, l.str, l.size) : encumbrance('off', 0, 10);
}

/** The table's house rules, with the official rules for anything not set. */
export function house(room: StoredRoom) {
  return { ...HOUSE_DEFAULTS, ...(room.settings?.house ?? {}) };
}

/** A caster's spell save DC (characters: from their sheet; monsters: 8 + proficiency + their best mental ability). */
export function spellDcOf(room: StoredRoom, t: Token): number {
  const c = characterOf(room, t);
  const mods = c?.summary.mods ?? t.stats?.mods;
  const best = Math.max(mods?.int ?? 0, mods?.wis ?? 0, mods?.cha ?? 0);
  return 8 + profOf(room, t) + best;
}

/**
 * The spells working on a creature, each spell once: the effects of the same spell cast more
 * than once (two clerics' Bless) don't add up.
 */
function buffsOf(t: Token) {
  const seen = new Set<string>();
  return (t.buffs ?? []).filter((b) => !seen.has(b.spell) && !!seen.add(b.spell));
}

/** Rolls the dice its spells add (Bless +1d4, Bane −1d4) to an attack roll or a save. */
export function buffRoll(t: Token, what: 'attack' | 'save'): { total: number; notes: string[] } {
  let total = 0;
  const notes: string[] = [];
  for (const b of buffsOf(t)) {
    const dice = b[what];
    if (!dice) continue;
    const v = rollBuffDice(dice, randomInt);
    total += v;
    notes.push(`${b.spell} ${v >= 0 ? '+' : ''}${v}`);
  }
  return { total, notes };
}

export function acOf(room: StoredRoom, t: Token) {
  const c = characterOf(room, t);
  return (c?.summary.ac ?? t.stats?.ac ?? 10) + (t.shielded ? 5 : 0) + buffsOf(t).reduce((a, b) => a + (b.ac ?? 0), 0);
}

export function saveOf(room: StoredRoom, t: Token, ability: Ability) {
  const c = characterOf(room, t);
  return c?.summary.saves?.[ability] ?? t.stats?.saves?.[ability] ?? 0;
}

/** The rules' spells: casting times and levels, for the action a spell takes. */
const MONSTERS = new Map((monsterData as unknown as { monsters: RulesMonster[] }).monsters.map((m) => [m.index, m]));
/** A creature's stat block, when it comes from the rules. */
export const monsterOf = (t: Token) => MONSTERS.get(t.stats?.monster ?? '');

const SPELLS = (srd as unknown as { spells: { index: string; name: string; level: number; castingTime: string; duration: string; concentration: boolean; save?: string }[] }).spells;
/** The rules' weapons, for weapon mastery. */
const ITEMS = (srd as unknown as { items: RulesItem[] }).items;

/** A spell from the rules or the table's own (homebrew), by index or by name. */
export function spellInfo(room: StoredRoom, key: string): { index: string; name: string; level: number; castingTime: string; duration: string; concentration: boolean } | undefined {
  const hb = room.homebrew.spells.find((s) => `hb-${s.id}` === key || s.name === key);
  return SPELLS.find((s) => s.index === key || s.name === key) ?? (hb ? { index: `hb-${hb.id}`, name: hb.name, level: hb.level, castingTime: hb.castingTime, duration: hb.duration, concentration: hb.concentration } : undefined);
}

/** Whether this spell of the rules calls for a saving throw. */
export const needsSave = (index: string) => !!SPELLS.find((s) => s.index === index)?.save;

/** Whether a character has a shield on the arm. */
export const carriesShield = (room: StoredRoom, t: Token) => !!characterOf(room, t)?.items.some((i) => i.equipped && ITEMS.find((r) => r.index === i.index)?.kind === 'shield');

/**
 * The mastery property an attacker can use with a weapon: the character must carry it and
 * have chosen it for Weapon Mastery. With the ability modifier the attack uses (Topple's DC,
 * Graze's damage), the weapon's bonus and its reach. Null for anyone else.
 */
/** Whether a rules weapon (item index) has the Light property. */
export function isLightWeapon(index: unknown): boolean {
  return typeof index === 'string' && !!ITEMS.find((r) => r.index === index)?.weapon?.properties.includes('Light');
}

export function weaponMasteryOf(room: StoredRoom, attacker: Token, weaponIndex: unknown) {
  const c = characterOf(room, attacker);
  const index = typeof weaponIndex === 'string' ? weaponIndex : '';
  const item = ITEMS.find((r) => r.index === index && r.weapon);
  if (!c || !item || !WEAPON_MASTERY[index]) return null;
  const carried = c.items.find((i) => i.index === index && i.qty > 0);
  if (!carried || !masteredWeapons(c.choices?.weaponMasteries, classLevels(c)).includes(index)) return null;
  const mods = c.summary.mods ?? (Object.fromEntries(ABILITIES.map((a) => [a, mod(c.abilities[a])])) as Record<Ability, number>);
  const mastery: Mastery = WEAPON_MASTERY[index];
  return {
    mastery,
    name: MASTERY_TEXT[mastery].name,
    item,
    mod: mods[weaponAbility(item, mods)],
    plus: carried.plus ?? 0,
    reachFt: item.weapon!.ranged ? 0 : item.weapon!.properties.includes('Reach') ? 10 : 5,
  };
}

/**
 * Pushes a creature away from a point, up to `units` squares (5 ft each), square by square in
 * the nearest of the eight grid directions, stopping before walls and other creatures.
 * Up on a wall the battlements stop it, but over the open inner edge it falls. Returns what
 * happened ("pushed 5 ft"), or '' when it didn't move.
 */
export function pushAway(room: StoredRoom, from: Point, target: Token, units: number): string {
  const dx = target.x - from.x;
  const dy = target.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  // The nearest of the eight directions (straight or diagonal: both are 5 ft a square).
  const sx = Math.abs(dx / len) > 0.383 ? Math.sign(dx) : 0;
  const sy = Math.abs(dy / len) > 0.383 ? Math.sign(dy) : 0;
  if (!sx && !sy) return '';
  const span = spanOf(target) || 1;
  const place = room.places[room.placeId];
  const others = Object.values(room.tokens).filter((t) => t.id !== target.id && !t.left && t.summon?.spell !== SPIRITUAL_WEAPON);
  let at: Step = { x: target.x, y: target.y, up: target.up };
  let squares = 0;
  for (let u = 1; u <= Math.floor(units + 1e-6); u++) {
    const next = snapToSquare({ x: at.x + sx, y: at.y + sy }, span, room.board);
    if (next.x === at.x && next.y === at.y) break;
    const up = at.up ? heightAt(place?.features, next, true, span) : 0;
    if (at.up && !up) {
      if (overBattlements(place?.features, at, { x: next.x + sx, y: next.y + sy })) break;
      putAt(target, at);
      return [squares ? `pushed ${squares * 5} ft` : '', fallFrom(room, target, next)].filter(Boolean).join(', ');
    }
    if ((!at.up && (stepBlocked(place, at, next) || filled(place?.features, next))) || crowds({ ...next, up }, span, others)) break;
    at = up ? { ...next, up } : next;
    squares = u;
  }
  if (squares) putAt(target, at);
  return squares ? `pushed ${squares * 5} ft` : '';
}

/**
 * Falls off a wall to the ground by `over`: "takes 1d6 Bludgeoning damage at the end of the fall
 * for every 10 feet it fell ... it has the Prone condition unless it avoids taking damage" (SRD 5.2.1).
 */
function fallFrom(room: StoredRoom, t: Token, over: Point): string {
  const feet = t.up ?? 0;
  const place = room.places[room.placeId];
  const others = Object.values(room.tokens).filter((o) => o.id !== t.id && !o.left);
  putAt(t, freeSpotNear(over, others, room.board, (p) => !goodFooting(place, p) || filled(place?.features, p), spanOf(t) || 1));
  let amount = 0;
  for (let i = 0; i < Math.floor(feet / 10); i++) amount += randomInt(6);
  if (!amount) return `falls ${feet} ft off the wall`;
  const hurt = damage(room, t, amount, 'bludgeoning', false);
  if (hurt.dealt > 0) addCondition(t, 'prone');
  return [`falls ${feet} ft off the wall: ${hurt.dealt} bludgeoning damage${hurt.dealt > 0 ? ', prone' : ''}`, hurt.note].filter(Boolean).join(', ');
}

/** The start of a creature's turn: the Sap and Slow it caused wear off. */
export function marksAtTurnStart(room: StoredRoom, tokenId: string) {
  for (const t of Object.values(room.tokens)) {
    if (!t.marks) continue;
    t.marks = t.marks.filter((m) => !(m.by === tokenId && (m.kind === 'sap' || m.kind === 'slow')));
    if (!t.marks.length) delete t.marks;
  }
}

/** The end of a creature's turn: its Vex runs down (it lasts until the end of its next turn). */
export function marksAtTurnEnd(t: Token) {
  if (!t.marks) return;
  t.marks = t.marks.map((m) => (m.kind === 'vex' ? { ...m, ends: (m.ends ?? 1) - 1 } : m)).filter((m) => m.kind !== 'vex' || (m.ends ?? 0) > 0);
  if (!t.marks.length) delete t.marks;
}

/** An attack roll uses up the attacker's Sap, and its Vex on that target. */
export function useUpMarks(attacker: Token, target: Token) {
  if (!attacker.marks) return;
  attacker.marks = attacker.marks.filter((m) => !(m.kind === 'sap' || (m.kind === 'vex' && m.targetId === target.id)));
  if (!attacker.marks.length) delete attacker.marks;
}

/**
 * What an attack, a spell or a Bonus Action (a potion, Second Wind) uses on this turn (Action,
 * Bonus Action, Reaction, the one spell slot a turn), checked before anything is rolled. Players are held to it, and so are
 * monsters and summoned creatures, unless the DM says so (`anyway`); a character the DM may always act
 * with (and can fix things by hand). `part`: something else than an attack from its stat block. Spell slots are spent here too. Returns a
 * function that marks it all used, called once the request has gone through.
 */
export function planUse(room: StoredRoom, me: StoredMember | undefined, token: Token, what: { bonusAction?: boolean; anyway?: boolean } | { part: string; anyway?: boolean } | { cast: SpellCast } | { takes: 'bonus' }): () => void {
  const player = me?.role === 'player';
  const c = characterOf(room, token);
  if (player && ((c && c.hp.current <= 0) || hasCondition(token, 'unconscious', 'dead'))) throw new GameError(`${token.name} is at 0 hit points and can't act.`);
  const combat = room.combat;
  const inFight = !!combat && combat.round > 0 && combat.order.some((e) => e.tokenId === token.id);
  const myTurn = inFight && isTurnOf(combat, token.id);
  let slotLevel = 0;
  let next: TurnUse | string = combat?.used[token.id] ?? {};
  if ('cast' in what) {
    const cast = what.cast;
    const hb = room.homebrew.spells.find((s) => `hb-${s.id}` === cast.spell);
    const spell = SPELLS.find((s) => s.index === cast.spell) ?? (hb ? { level: hb.level, castingTime: hb.castingTime } : undefined);
    const via = cast.via === 'scroll' || cast.via === 'ritual' ? cast.via : undefined;
    if (via === 'ritual' && combat && player) throw new GameError('A ritual takes 10 minutes longer: not during a fight.');
    slotLevel = via || !spell?.level ? 0 : Math.max(spell.level, Math.round(num(cast.slotLevel, 1, 9)));
    // A slot of that level must be free (the DM's characters may cast anyway).
    const slots = c?.summary.slots;
    if (c && slotLevel && slots && (slots[slotLevel - 1] ?? 0) <= (c.spellSlotsUsed[slotLevel - 1] ?? 0)) {
      if (player) throw new GameError(`No level ${slotLevel} spell slot left.`);
      slotLevel = 0;
    }
    if (inFight) next = useSpell(next, { myTurn, cost: castingCost(spell?.castingTime), slot: slotLevel > 0 });
  } else if ('takes' in what) {
    if (inFight) next = useBonusAction(next, { myTurn });
  } else if (inFight && c) {
    if (!('part' in what)) next = useAttack(next, { myTurn, perAction: attacksPerAction(classLevels(c)), bonusAction: what.bonusAction });
  } else if (inFight) {
    const after = useMonster(next as TurnUse, monsterOf(token), { myTurn, spent: token.spent, ...('part' in what ? { name: what.part } : {}) });
    if (typeof after === 'string' && !(what.anyway && me?.role === 'dm')) throw new GameError(`${token.name}: ${after}`);
    next = after;
  }
  if (typeof next === 'string' && player) throw new GameError(next);
  return () => {
    if (inFight && typeof next !== 'string') combat!.used[token.id] = next;
    if (inFight && 'part' in what && rechargesOn(monsterOf(token), what.part)) token.spent = [...new Set([...(token.spent ?? []), what.part])];
    if (c && slotLevel) useSlot(room, c, slotLevel);
  };
}

/** The rules as the character screens have them (magic items added), for working out a sheet on the server. */
const RULES: RulesData = { ...(srd as unknown as RulesData), items: withMagic((srd as unknown as RulesData).items) };

/**
 * A character's sheet worked out from the rules (with the campaign's custom content), as on
 * the character screen: limited-use features, Hit Dice, Breath Weapon… so the server can check
 * uses instead of trusting what a device says.
 */
export function sheetOf(room: StoredRoom, c: Character) {
  return derive(c, mergeHomebrew(RULES, room.homebrew));
}

/** After items or coins change on the server: what the character carries now. */
export function reweigh(c: Character) {
  if (!c.summary?.load) return;
  c.summary.load = { ...c.summary.load, carried: carriedWeight(c.items, c.gold, RULES.items) };
}

/**
 * The arrow, bolt or bullet an attack with this weapon fires, checked before anything is rolled.
 * Players need one; the DM may always shoot. Returns a function that uses it up (and in a fight
 * counts it, so half can be picked up afterwards).
 */
export function planAmmo(room: StoredRoom, me: StoredMember | undefined, attacker: Token, weapon: unknown): () => void {
  const c = characterOf(room, attacker);
  const kind = c && typeof weapon === 'string' ? ammoFor(mergeHomebrew(RULES, room.homebrew).items.find((r) => r.index === weapon)) : null;
  if (!c || !kind) return () => {};
  const none = ammoLeft(c.items, kind) <= 0;
  if (none && me?.role === 'player') throw new GameError(noAmmoText(kind));
  return () => {
    if (none) return;
    c.items = withoutOne(c.items, kind);
    reweigh(c);
    if (characterInFight(room, c)) c.ammoUsed = { ...c.ammoUsed, [kind.index]: (c.ammoUsed?.[kind.index] ?? 0) + 1 };
  };
}

/** A character spends a spell slot (only a Warlock's sheet says which slots are Pact Magic). */
export function useSlot(room: StoredRoom, c: Character, level: number) {
  const warlock = classLevels(c).some((x) => x.classIndex === 'warlock');
  Object.assign(c, spendSlot(c, level, warlock ? sheetOf(room, c).spellcasting : null));
}

/** Whether a character is in a fight that has begun (no resting then). */
export function characterInFight(room: StoredRoom, c: Character) {
  const combat = room.combat;
  if (!combat || combat.round <= 0) return false;
  return combat.order.some((e) => room.tokens[e.tokenId]?.characterId === c.id);
}

/** The token standing for a character, if it is on the map. */
export function tokenOf(room: StoredRoom, c: Character) {
  return Object.values(room.tokens).find((t) => t.characterId === c.id);
}

/** The character a token stands for, if any. */
export function characterOf(room: StoredRoom, t: Token) {
  return t.characterId ? room.characters[t.characterId] : undefined;
}

export function hpOf(room: StoredRoom, t: Token) {
  const c = characterOf(room, t);
  return c?.hp ?? t.stats?.hp ?? null;
}

/** A dying creature stops making death saves (it stays at 0 HP, unconscious). */
export function stabilize(room: StoredRoom, t: Token) {
  addCondition(t, 'stable');
  const c = characterOf(room, t);
  if (c) c.deathSaves = { successes: 3, failures: 0 };
}

export function addCondition(t: Token, c: string) {
  // Revivify works only within a minute of dying: count from now.
  if (c === 'dead' && !t.conditions?.includes('dead')) t.deadFor = 0;
  t.conditions = [...new Set([...(t.conditions ?? []), c])];
}

/** Applies damage (resistance halves, immunity stops, vulnerability doubles; temp HP first). */
function applyDamage(room: StoredRoom, t: Token, amount: number, type: string): { dealt: number; note: string } {
  const c = characterOf(room, t);
  const lower = type.toLowerCase();
  const has = (list: string[] | undefined) => !!lower && (list ?? []).some((x) => x.toLowerCase().includes(lower));
  let dealt = amount;
  let note = '';
  if (has(t.stats?.immunities)) {
    dealt = 0;
    note = 'immune';
  } else if (has(c?.summary.resistances) || has(t.stats?.resistances) || has((t.buffs ?? []).map((b) => b.resist ?? '').filter(Boolean)) || (t.raging && ['bludgeoning', 'piercing', 'slashing'].includes(lower))) {
    dealt = Math.floor(amount / 2);
    note = 'resisted';
  } else if (has(t.stats?.vulnerabilities)) {
    dealt = amount * 2;
    note = 'vulnerable';
  }
  const hp = hpOf(room, t);
  if (!hp || dealt <= 0) return { dealt, note };
  const fromTemp = Math.min(hp.temp, dealt);
  hp.temp -= fromTemp;
  const left = hp.current - (dealt - fromTemp);
  hp.current = Math.max(0, left);
  if (hp.current === 0) {
    addCondition(t, 'unconscious');
    t.raging = false;
    // Massive damage: what's left over after 0 HP is at least their HP maximum.
    if (c && -left >= hp.max) {
      addCondition(t, 'dead');
      c.deathSaves = { successes: 0, failures: 3 };
      note = [note, 'killed outright (massive damage)'].filter(Boolean).join(', ');
    } else note = [note, 'down!'].filter(Boolean).join(', ');
    if (!c && t.kind === 'monster' && !t.summon && room.combat) {
      const beaten = (room.combat.defeated ??= []);
      if (!beaten.some((b) => b.id === t.id)) beaten.push({ id: t.id, name: t.name, xp: monsterXp(t) });
    }
  }
  return { dealt, note };
}

/** Damage plus what follows from it: concentration saves, and death save failures at 0 HP. */
export function damage(room: StoredRoom, t: Token, amount: number, type: string, crit: boolean) {
  const c = characterOf(room, t);
  const wasDown = (c?.hp.current ?? t.stats?.hp.current ?? 1) <= 0;
  const dealt = applyDamage(room, t, amount, type);
  const notes = [dealt.note];
  if (wasDown && dealt.dealt > 0) t.conditions = (t.conditions ?? []).filter((x) => x !== 'stable');
  if (wasDown && c && dealt.dealt > 0) {
    c.deathSaves.failures = Math.min(3, c.deathSaves.failures + (crit ? 2 : 1));
    notes.push(`death save failure${crit ? 's' : ''}`);
    if (c.deathSaves.failures >= 3) addCondition(t, 'dead');
  }
  // Sleep ends when the sleeper takes damage.
  if (dealt.dealt > 0 && t.timed?.some((e) => e.endsOnDamage)) {
    const woken = t.timed.filter((e) => e.endsOnDamage);
    const stillDown = (hpOf(room, t)?.current ?? 1) <= 0;
    t.conditions = (t.conditions ?? []).filter((c) => !woken.some((e) => e.condition === c) || (c === 'unconscious' && stillDown));
    t.timed = t.timed.filter((e) => !e.endsOnDamage);
    if (!t.timed.length) delete t.timed;
    if (!stillDown) notes.push(`wakes up from ${woken[0].label}`);
  }
  if (t.concentration && dealt.dealt > 0) {
    const hp = hpOf(room, t);
    const dc = Math.min(30, Math.max(10, Math.floor(dealt.dealt / 2)));
    const r = rollSave(room, t, 'con');
    if ((hp && hp.current <= 0) || r.autoFail || r.total < dc) {
      // Say why, with the numbers, like a kept one.
      const why = hp && hp.current <= 0 ? 'down to 0 HP' : r.autoFail ? `fails automatically, DC ${dc}` : `${r.total} vs DC ${dc}`;
      // (which spell a creature that isn't the players' was keeping up is for the DM alone)
      notes.push(t.kind === 'player' || t.ownerId ? `lost concentration on ${t.concentration.spell} (${why})` : `lost concentration (${why})`);
      endConcentration(room, t);
    } else notes.push(`kept concentration (${r.total} vs DC ${dc})`);
  }
  return { dealt: dealt.dealt, note: notes.filter(Boolean).join(', '), ...(!wasDown && (hpOf(room, t)?.current ?? 1) <= 0 ? { fell: true } : {}) };
}

/**
 * Starts concentrating on a spell (ending the one before). It lasts the spell's duration
 * ("up to 1 minute" = 10 rounds), counted down as time passes; `rounds` overrides it.
 */
export function concentrate(room: StoredRoom, t: Token, spell: string, areaId?: string, conditions?: { tokenId: string; condition: string }[], rounds?: number | null) {
  if (t.concentration) endConcentration(room, t);
  const info = spellInfo(room, spell);
  const left = rounds ?? (info ? spellRounds(info) : null);
  t.concentration = { spell, ...(areaId ? { areaId } : {}), ...(conditions?.length ? { conditions } : {}), ...(left ? { rounds: left } : {}) };
}

/** Restores hit points (up to the maximum); returns how many were actually regained. */
export function heal(room: StoredRoom, t: Token, amount: number): number {
  const hp = hpOf(room, t);
  if (!hp) return 0;
  const wasDown = hp.current <= 0;
  const before = Math.max(0, hp.current);
  hp.current = Math.min(hp.max, before + amount);
  if (wasDown && hp.current > 0) {
    t.conditions = (t.conditions ?? []).filter((c) => c !== 'unconscious');
    const c = characterOf(room, t);
    if (c) c.deathSaves = { successes: 0, failures: 0 };
  }
  return Math.max(0, hp.current - before);
}

export function rollInitiative(room: StoredRoom, t: Token, me: StoredMember, rolled?: number[], surprised = false): DiceRoll {
  const c = characterOf(room, t);
  const bonus = c?.summary.initiative ?? t.stats?.initiative ?? 0;
  const rolls = Array.from({ length: surprised ? 2 : 1 }, (_, i) => rolled?.[i] ?? randomInt(20));
  const d20 = Math.min(...rolls);
  return {
    id: crypto.randomUUID(), byId: t.ownerId ?? me.id, byName: t.name, label: `${t.name}: Initiative${surprised ? ' (surprised)' : ''}`,
    groups: [{ sides: 20, rolls, kept: [d20], total: d20 }], modifier: bonus, total: d20 + bonus, at: Date.now(),
  };
}

/** Proficiency bonus: a character's (by level), a monster's (by challenge rating). */
export function profOf(room: StoredRoom, t: Token): number {
  const c = characterOf(room, t);
  return c?.summary.prof ?? (c ? profBonus(c.level) : (t.stats?.prof ?? 2));
}

/** Drops timings of conditions the creature no longer has. */
export function tidyTimed(t: Token) {
  if (!t.timed) return;
  t.timed = t.timed.filter((e) => t.conditions?.includes(e.condition));
  if (!t.timed.length) delete t.timed;
}

export function releaseGrapple(t: Token) {
  delete t.grappledBy;
  t.conditions = (t.conditions ?? []).filter((c) => c !== 'grappled');
}

/** Highest initiative first; ties go to the higher bonus (players before monsters). */
export function sortOrder(room: StoredRoom, combat: Combat) {
  const current = combat.order[combat.turn]?.tokenId;
  combat.order = combat.order.filter((e) => room.tokens[e.tokenId]);
  combat.order.sort((a, b) => (b.init ?? -99) - (a.init ?? -99) || Number(room.tokens[b.tokenId].kind === 'player') - Number(room.tokens[a.tokenId].kind === 'player'));
  if (combat.round > 0 && current) combat.turn = Math.max(0, combat.order.findIndex((e) => e.tokenId === current));
  actTogether(room, combat);
}

/** Monsters of one kind act at the same time: those next in the order after the one whose turn it is share its turn. */
export function actTogether(room: StoredRoom, combat: Combat) {
  const ids = actingNow(combat, (id) => room.tokens[id]);
  if (ids.length > 1) combat.together = ids;
  else delete combat.together;
}

/** Whether it is this creature's turn in a fight that has begun (its own, or its group's). */
export function isTurnOf(combat: Combat | null | undefined, tokenId: string): combat is Combat {
  return !!combat && combat.round > 0 && (combat.order[combat.turn]?.tokenId === tokenId || !!combat.together?.includes(tokenId));
}

/** Marks part of a creature's turn as used (its action, its reaction…). */
export function markUsed(combat: Combat, tokenId: string, used: TurnUse) {
  combat.used[tokenId] = { ...(combat.used[tokenId] ?? {}), ...used };
}

/** Takes a token off the map (and out of the fight). */
export function deleteToken(room: StoredRoom, tokenId: string) {
  delete room.tokens[tokenId];
  if (room.combat) removeFromCombat(room.combat, tokenId);
}

export function removeFromCombat(combat: Combat, tokenId: string) {
  const i = combat.order.findIndex((e) => e.tokenId === tokenId);
  if (i < 0) return;
  combat.order.splice(i, 1);
  if (combat.together) combat.together = combat.together.filter((id) => id !== tokenId);
  if ((combat.together?.length ?? 0) < 2) delete combat.together;
  if (i < combat.turn) combat.turn -= 1;
  if (combat.turn >= combat.order.length) combat.turn = 0;
}

/** A monster's experience points. */
export function monsterXp(t: Token) {
  return t.stats?.xp ?? (t.stats?.cr !== undefined ? xpForCr(t.stats.cr) : 0);
}

/** A creature's bonus for a check: a skill (by index) or a bare ability. */
export function checkBonus(room: StoredRoom, t: Token, skill: string | null, ability: Ability): number {
  const c = characterOf(room, t);
  const skills = c?.summary.skills ?? t.stats?.skills;
  const mods = c?.summary.mods ?? (c ? (Object.fromEntries(ABILITIES.map((a) => [a, mod(c.abilities[a])])) as Record<string, number>) : t.stats?.mods);
  const base = mods?.[ability] ?? t.stats?.saves?.[ability] ?? 0;
  return (skill ? (skills?.[skill] ?? base) : base) - exhaustionPenalty(t);
}

export function hasCondition(t: Token, ...names: string[]) {
  return (t.conditions ?? []).some((c) => names.includes(c));
}

export function exhaustionPenalty(t: Token) {
  return 2 * (t.exhaustion ?? (hasCondition(t, 'exhaustion') ? 1 : 0));
}

/** Advantage or disadvantage on an attack, from the choice made and both creatures' conditions. */
export function attackAdvantage(room: StoredRoom, attacker: Token, target: Token, melee: boolean, chosen: 'adv' | 'dis' | null, more: string[] = [], against: string[] = []) {
  const adv: string[] = [...more];
  const dis: string[] = [...against];
  if (chosen === 'adv') adv.push('chosen');
  if (chosen === 'dis') dis.push('chosen');
  if (hasCondition(attacker, 'blinded')) dis.push('blinded');
  if (hasCondition(attacker, 'poisoned')) dis.push('poisoned');
  if (hasCondition(attacker, 'prone')) dis.push('prone');
  if (hasCondition(attacker, 'restrained')) dis.push('restrained');
  if (hasCondition(attacker, 'frightened')) dis.push('frightened');
  if (hasCondition(attacker, 'invisible')) adv.push('unseen attacker');
  // Weapon mastery: Sap on the attacker, the attacker's Vex on this target.
  if (attacker.marks?.some((m) => m.kind === 'sap')) dis.push('sapped');
  if (attacker.marks?.some((m) => m.kind === 'vex' && m.targetId === target.id)) adv.push('Vex');
  if (hasCondition(target, 'blinded')) adv.push('target blinded');
  if (hasCondition(target, 'paralyzed', 'stunned', 'unconscious', 'petrified', 'restrained')) adv.push(`target ${(target.conditions ?? []).find((c) => ['paralyzed', 'stunned', 'unconscious', 'petrified', 'restrained'].includes(c))}`);
  if (hasCondition(target, 'prone')) (melee ? adv : dis).push(melee ? 'target prone' : 'target prone (ranged)');
  if (hasCondition(target, 'invisible')) dis.push('target invisible');
  if (target.buffs?.some((b) => b.exposed)) adv.push(`${target.buffs.find((b) => b.exposed)!.spell} glow`);
  if (room.combat?.used[target.id]?.dodge) dis.push('target dodging');
  if (loadOf(room, attacker).heavy && room.settings?.house?.encumbrance === 'variant') dis.push('heavily encumbered');
  if (melee && house(room).flanking) {
    const ally = flankingAlly(room, attacker, target);
    if (ally) adv.push(`flanking with ${ally.name}`);
  }
  const mode: 'adv' | 'dis' | null = adv.length && !dis.length ? 'adv' : dis.length && !adv.length ? 'dis' : null;
  return { mode, reasons: [...adv, ...dis] };
}

/** Flanking (optional rule): an ally within 5 ft of the target, on the far side from the attacker. */
function flankingAlly(room: StoredRoom, attacker: Token, target: Token): Token | undefined {
  if (!inRange(attacker, target, 5)) return undefined;
  const side = (t: Token) => (t.kind === 'player' ? 'party' : t.kind === 'npc' ? 'npc' : 'foe');
  const ax = attacker.x - target.x;
  const ay = attacker.y - target.y;
  return Object.values(room.tokens).find((o) => {
    if (o.id === attacker.id || o.id === target.id || side(o) !== side(attacker) || o.hidden) return false;
    if (hasCondition(o, 'incapacitated', 'unconscious', 'paralyzed', 'stunned', 'petrified', 'dead')) return false;
    if (!inRange(o, target, 5)) return false;
    const bx = o.x - target.x;
    const by = o.y - target.y;
    // Opposite sides: the angle between them, seen from the target, is at least 135°.
    return (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by) || 1) <= -0.7;
  });
}

/** Paralyzed etc. fail STR/DEX saves; Restrained has disadvantage on DEX; Dodging gives advantage on DEX. */
export function saveMode(room: StoredRoom, t: Token, ability: Ability) {
  const autoFail = (ability === 'str' || ability === 'dex') && hasCondition(t, 'paralyzed', 'stunned', 'unconscious', 'petrified');
  // Gnomish Cunning (INT, WIS, CHA) and Danger Sense (DEX, not while incapacitated).
  const feature = !!characterOf(room, t)?.summary.saveAdvantage?.includes(ability) && !(ability === 'dex' && hasCondition(t, 'incapacitated'));
  const adv = (room.combat?.used[t.id]?.dodge && ability === 'dex') || feature;
  const dis = ability === 'dex' && hasCondition(t, 'restrained');
  const mode: 'adv' | 'dis' | null = adv && !dis ? 'adv' : dis && !adv ? 'dis' : null;
  return { autoFail, mode };
}

/** A saving throw with its conditions (the d20s can come from real dice). */
export function rollSave(room: StoredRoom, t: Token, ability: Ability, rolled?: number[]) {
  const { autoFail, mode } = saveMode(room, t, ability);
  const d1 = rolled?.[0] ?? randomInt(20);
  const d2 = mode ? (rolled?.[1] ?? randomInt(20)) : d1;
  const d20 = mode === 'adv' ? Math.max(d1, d2) : mode === 'dis' ? Math.min(d1, d2) : d1;
  const bonus = saveOf(room, t, ability) - exhaustionPenalty(t);
  const buff = buffRoll(t, 'save');
  return { total: d20 + bonus + buff.total, autoFail, mode, d20, bonus, buffNotes: buff.notes };
}

/** Ends a creature's concentration: its spell area disappears and the conditions it caused end. */
export function endConcentration(room: StoredRoom, t: Token) {
  const conc = t.concentration;
  if (!conc) return;
  // Creatures summoned with that spell (Giant Insect) vanish.
  for (const s of Object.values(room.tokens)) if (s.summon?.by === t.id && s.summon.spell === conc.spell) {
    deleteToken(room, s.id);
  }
  if (conc.areaId) room.areas = room.areas.filter((a) => a.id !== conc.areaId);
  // Its spell stops working on everyone.
  for (const other of Object.values(room.tokens)) {
    if (!other.buffs) continue;
    other.buffs = other.buffs.filter((b) => !(b.by === t.id && b.spell === conc.spell));
    if (!other.buffs.length) delete other.buffs;
  }
  for (const { tokenId, condition } of conc.conditions ?? []) {
    const other = room.tokens[tokenId];
    if (other) other.conditions = (other.conditions ?? []).filter((c) => c !== condition);
  }
  delete t.concentration;
}

/** Prices by how each shopkeeper here feels about each character: shop key → character → change. */
export function shopMoods(room: StoredRoom): Record<string, Record<string, number>> {
  const place = room.places[room.placeId];
  const out: Record<string, Record<string, number>> = {};
  for (const n of place?.npcs ?? []) {
    const home = place.entrances.find((e) => e.id === n.entranceId);
    const conv = room.talks?.[n.id];
    if (!home?.bid || !conv) continue;
    for (const [cid, a] of Object.entries(conv.attitude)) {
      const mod = a === 'friendly' ? -0.1 : a === 'hostile' ? 0.2 : 0;
      if (mod) (out[home.bid] ??= {})[cid] = mod;
    }
  }
  return out;
}
