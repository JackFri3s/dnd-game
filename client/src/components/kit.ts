// What a character can do in a fight (weapons, spells, potions, scrolls) and how each of them is
// used: aimed on the map as an area, or at a creature. The cards (Actions.tsx) and "tap who,
// then what" (FightSheet.tsx) both work from this, so they always do the same thing.
import { REVIVALS, SPELL_EFFECTS } from '../../../shared/effects.ts';
import { dist } from '../../../shared/geometry.ts';
import { asSpellScroll, scrollNumbers } from '../../../shared/magic.ts';
import type { RoomState, SpellCast, Token } from '../../../shared/protocol.ts';
import { derive, durationRounds, signed, spellDiceAt, withSummary, type Ability, type Character, type RulesData, type RulesSpell } from '../../../shared/rules.ts';
import { LASTING, SPIRITUAL_WEAPON, TELEPORTS, attackRollsOf, concentrationQuestion, missileDarts, spiritualWeaponDice } from '../../../shared/spells.ts';
import type { GameStore } from '../game.ts';
import type { AimStart } from './Actions.tsx';
import { type Pending } from './targeting.ts';
import { combatInfo, hpOfToken, parseDamageText } from './fight.ts';

/** How something is used once it is chosen. */
export type Use = { aim: AimStart } | { pending: Pending } | { cast: SpellCast; concentration?: string; onCast: () => Promise<void> };

/** Spell slots a character can still use for a spell of `level` (1-9). */
export function freeSlotLevels(character: Character | null, rules: RulesData | null, level: number): number[] {
  if (!character || !rules || level < 1) return [];
  const slots = derive(character, rules).spellcasting?.slots ?? [];
  return slots.map((n, i) => (i + 1 >= level && n > (character.spellSlotsUsed[i] ?? 0) ? i + 1 : 0)).filter(Boolean);
}

/** How long a spell's condition lasts, and whether the target repeats the save each turn. */
export function spellLasting(s: RulesSpell) {
  const rounds = durationRounds(s.duration);
  return { ...(rounds ? { rounds } : {}), repeatSave: !!LASTING[s.index]?.repeatSave || /repeats? the sav(e|ing throw) at the end of each of its turns/i.test(s.description) };
}

const halfOnSave = (text: string) => /half as much damage/i.test(text);

export type Kit = ReturnType<typeof kitOf>;
export type KitWeapon = Kit['weapons'][number];
/** A spell scroll in the pack: where, and its spell. */
type KitScroll = { i: number; spell: RulesSpell };

/** A character's weapons, spells, potions and scrolls, and how to use each. */
export function kitOf(store: GameStore, state: RoomState, token: Token, character: Character | null, rules: RulesData | null) {
  const d = character && rules ? derive(character, rules) : null;
  // Two light weapons: an extra off-hand attack as a Bonus Action.
  const lights = d ? d.attacks.filter((a) => a.light) : [];
  const twoLights = lights.length >= 2 || (!!character && lights.some((a) => (character.items.find((i) => i.name === a.name)?.qty ?? 1) >= 2));
  // One off-hand card per Light weapon. With the Nick mastery it is part of the Attack action
  // (once per turn); otherwise, or once Nick is used this turn, it takes the Bonus Action.
  const nickUsed = !!combatInfo(state).used(token).nick;
  const offhands = twoLights
    ? lights.map((a) =>
        a.mastery === 'nick' && !nickUsed
          ? { ...a, name: `${a.name} (off-hand)`, damage: a.offhand ?? a.damage, nick: true, how: 'Nick: no Bonus Action' }
          : { ...a, name: `${a.name} (off-hand)`, damage: a.offhand ?? a.damage, bonusAction: true, how: 'Bonus Action' },
      )
    : [];
  const weapons = d ? [...d.attacks, ...offhands] : [];
  const spells =
    character && rules
      ? [...new Set([...character.cantrips, ...character.spells, ...(d?.bonusSpells ?? []).map((b) => b.index)])]
          .map((id) => rules.spells.find((s) => s.index === id))
          .filter((s): s is RulesSpell => !!s)
      : [];
  // Potions and spell scrolls in the pack (a scroll typed in by name, "Scroll of Fire Bolt", counts too).
  const packItems = character && rules
    ? character.items
        .map((raw, i) => {
          const it = asSpellScroll(raw, rules.spells);
          return { it, i, magic: it.index ? rules.items.find((r) => r.index === it.index)?.magic : undefined };
        })
        .filter((x) => x.it.qty > 0)
    : [];
  const potions = packItems.filter((x) => x.magic?.potion);
  const scrolls = packItems
    .filter((x) => x.magic?.scrollLevel !== undefined && x.it.spell)
    .map((x) => ({ ...x, spell: rules!.spells.find((s) => s.index === x.it.spell) }))
    .filter((x): x is typeof x & { spell: RulesSpell } => !!x.spell);

  const abilityFor = (index: string): Ability | null => d?.bonusSpells.find((b) => b.index === index)?.ability ?? d?.spellcasting?.ability ?? null;
  const abilityMod = (index: string) => {
    const a = abilityFor(index);
    return a && d ? d.mods[a] : 0;
  };
  /** The save DC and attack bonus of a spell (a scroll has its own). */
  const spellNumbers = (s: RulesSpell, scroll?: KitScroll | null) => {
    if (scroll) return scrollNumbers(s.level);
    const a = abilityFor(s.index);
    return a && d ? { dc: 8 + d.prof + d.mods[a], attack: d.prof + d.mods[a] } : { dc: 10, attack: 0 };
  };
  const rageNumber = d?.classNumbers.find((n) => n.label === 'Rage damage');
  const isMelee = (w: KitWeaponLike) => !w.normalFt || w.reachFt > 0;
  /** Limited uses left (Second Wind, Breath Weapon), from the rules and what's been used. */
  const left = (key: string) => {
    const t = d?.trackers.find((x) => x.key === key);
    return t ? { left: Math.max(0, t.max - (character?.autoUsed?.[key] ?? 0)), max: t.max } : null;
  };

  /** Reading a scroll uses it up. */
  async function useUpScroll(at: number) {
    if (!character || !rules) return;
    const items = character.items.map((x, k) => (k === at ? { ...x, qty: x.qty - 1 } : x)).filter((x) => x.qty > 0);
    await store.request('character:save', { character: withSummary({ ...character, items }, rules) });
  }

  /** An attack with a weapon (or a breath, which is an area). */
  function useWeapon(w: (typeof weapons)[number]): Use {
    if (w.saveAbility && w.dc) {
      return { aim: { label: w.name, spec: { shape: 'cone', sizeFt: 15 }, rangeFt: 0, tokenId: token.id, spellLevel: 0, save: { ability: w.saveAbility, dc: w.dc, damage: w.damage, half: true }, ...(w.name === 'Breath Weapon' ? { breath: true } : {}) } };
    }
    return {
      pending: {
        kind: 'attack',
        attackerId: token.id,
        label: w.name,
        toHit: w.toHit,
        damage: damageOf(w),
        rangeFt: w.normalFt ?? w.reachFt,
        longFt: w.longFt,
        melee: isMelee(w),
        sneak: d?.classNumbers.find((n) => n.label === 'Sneak Attack')?.value,
        ...('bonusAction' in w ? { bonusAction: true } : {}),
        ...('nick' in w ? { nick: true } : {}),
        ...(w.weapon ? { weapon: w.weapon } : {}),
        ...(w.mastery ? { mastery: w.mastery, ...(w.cleaveDamage ? { cleaveDamage: w.cleaveDamage } : {}) } : {}),
      },
    };
  }
  /** A weapon's damage now. Raging: Strength melee attacks deal extra damage. */
  function damageOf(w: (typeof weapons)[number]): string {
    const rage = token.raging && rageNumber && isMelee(w) ? Number(rageNumber.value.replace('+', '')) : 0;
    if (!rage) return w.damage;
    const parsed = parseDamageText(w.damage);
    return `${parsed.dice.map((x) => `${x.count}d${x.sides}`).join('+')}${signed(parsed.bonus + rage)} ${parsed.type}`;
  }

  /** Casting a spell with a slot, from a scroll or as a ritual. */
  function useSpell(s: RulesSpell, o: { slotLevel: number; scroll?: KitScroll | null; ritual?: boolean }): Use {
    const { slotLevel, scroll } = o;
    const conc = s.concentration ? s.name : undefined;
    const level = character?.level ?? 1;
    const damage = spellDiceAt(s, slotLevel, level);
    const { dc, attack } = spellNumbers(s, scroll);
    // The server checks the action the spell takes, and spends the slot (not for scrolls and rituals).
    const cast: SpellCast = { spell: s.index, slotLevel: s.level ? slotLevel : 0, ...(scroll ? { via: 'scroll' as const } : o.ritual ? { via: 'ritual' as const } : {}) };
    const onDone = async () => {
      if (scroll) await useUpScroll(scroll.i);
    };
    if (s.area) {
      return {
        aim: {
          label: s.name,
          spec: { shape: s.area.shape, sizeFt: s.area.size, widthFt: s.area.width },
          rangeFt: s.rangeFt,
          tokenId: token.id,
          spell: s,
          spellLevel: s.level,
          slotLevel,
          ...(cast.via ? { via: cast.via } : {}),
          ...(scroll ? { onCast: onDone } : {}),
          ...(s.save ? { save: { ability: s.save, dc, damage: s.damage ?? '', half: halfOnSave(s.description), ...(s.condition ? { condition: s.condition } : {}) } } : {}),
        },
      };
    }
    const base = { attackerId: token.id, label: s.name, cast, onDone };
    // Misty Step: tap where to appear.
    if (TELEPORTS[s.index]) return { pending: { ...base, kind: 'teleport', rangeFt: TELEPORTS[s.index] } };
    // Magic Missile: darts that always hit.
    if (s.index === 'magic-missile') return { pending: { ...base, kind: 'missile', darts: missileDarts(slotLevel), rangeFt: s.rangeFt ?? 120 } };
    // Spiritual Weapon: it appears within 60 ft next to a creature and strikes it.
    if (s.index === 'spiritual-weapon') return { pending: { ...base, kind: 'weapon', toHit: attack, damageBonus: abilityMod(s.index), dice: spiritualWeaponDice(slotLevel), rangeFt: (s.rangeFt ?? 60) + 5 } };
    const revival = REVIVALS[s.index];
    if (revival) return { pending: { ...base, kind: 'revive', spell: s.index, text: `${revival.text}${revival.cost ? ` · uses ${revival.cost}` : ''}`, rangeFt: revival.rangeFt } };
    const fx = SPELL_EFFECTS[s.index];
    if (fx) return { pending: { ...base, kind: 'buff', spell: s.index, max: fx.targets + (fx.perSlot ?? 0) * Math.max(0, slotLevel - s.level), slotLevel, text: fx.text, rangeFt: fx.rangeFt } };
    if (s.healing) return { pending: { ...base, kind: 'heal', dice: spellDiceAt(s, slotLevel, level, 'healing'), bonus: abilityMod(s.index), rangeFt: s.rangeFt ?? 5 } };
    if (s.attack && s.damage) {
      const rays = attackRollsOf(s.index, slotLevel, level);
      return { pending: { ...base, kind: 'attack', toHit: attack, damage, rangeFt: s.rangeFt ?? 5, melee: s.attack === 'melee', concentration: conc, ...(rays > 1 ? { rays } : {}) } };
    }
    if (s.save) return { pending: { ...base, kind: 'save', ability: s.save, dc, damage, half: halfOnSave(s.description), rangeFt: s.rangeFt ?? 5, condition: s.condition, concentration: conc, ...(s.condition ? { lasting: spellLasting(s) } : {}) } };
    // Spells without a roll: the action, the slot and concentration.
    return { cast, ...(conc ? { concentration: conc } : {}), onCast: onDone };
  }

  /**
   * A new concentration spell ends the old one: what to ask first (null: nothing to ask).
   * Moving Hunter's Mark from a fallen creature isn't a new casting.
   */
  function endsConcentration(s: RulesSpell): string | null {
    if (!s.concentration) return null;
    const m = token.buffs?.find((b) => b.spell === s.name && b.mark)?.mark;
    const was = m && state.tokens.find((t) => t.id === m.targetId);
    const markGone = !!m && token.concentration?.spell === s.name && (!was || isOut(state, was));
    return markGone ? null : concentrationQuestion(token.concentration?.spell, s.name);
  }

  /** Spiritual Weapon on the map: on later turns it moves and strikes again as a Bonus Action. */
  const weaponToken = token.concentration?.spell === SPIRITUAL_WEAPON ? state.tokens.find((t) => t.summon?.by === token.id && t.summon.spell === SPIRITUAL_WEAPON) : undefined;
  const strikeAgain: Use | null = weaponToken
    ? {
        pending: {
          kind: 'weapon', again: true, attackerId: token.id, label: SPIRITUAL_WEAPON, toHit: spellNumbers({ index: 'spiritual-weapon' } as RulesSpell).attack, damageBonus: abilityMod('spiritual-weapon'),
          dice: spiritualWeaponDice(weaponToken.summon?.slotLevel ?? 2), rangeFt: Math.round(dist(token, weaponToken) * 5) + 25,
        },
      }
    : null;

  const freeSlots = (level: number) => freeSlotLevels(character, rules, level);
  /** A spell's damage dice with that slot. */
  const dice = (s: RulesSpell, slotLevel: number) => spellDiceAt(s, slotLevel, character?.level ?? 1);

  return { d, token, weapons, spells, potions, scrolls, rageNumber, left, freeSlots, dice, spellNumbers, damageOf, useWeapon, useSpell, useUpScroll, endsConcentration, strikeAgain };
}

type KitWeaponLike = { normalFt?: number; reachFt: number };

/** At 0 hit points or dead, as far as this screen knows (a monster's exact numbers stay with the DM). */
function isOut(state: RoomState, t: Token): boolean {
  if (t.conditions?.includes('dead')) return true;
  const hp = hpOfToken(state, t);
  return hp ? hp.current <= 0 : !!t.conditions?.includes('unconscious');
}
