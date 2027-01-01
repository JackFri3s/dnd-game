import { useEffect, useMemo, useState } from 'react';
import { parseDamageText } from './fight.ts';
import type { Advantage, DiceRoll, RoomState, SpellCast, Token } from '../../../shared/protocol.ts';
import type { LocalHighlight } from './Actions.tsx';
import { type Ability } from '../../../shared/rules.ts';
import { dist, inRange, type Point } from '../../../shared/geometry.ts';
import { type Step, snapToSquare, spanOf, tapped } from '../../../shared/grid.ts';
import { heightAt } from '../../../shared/rampart.ts';
import type { GameStore } from '../game.ts';
import type { Door } from '../../../shared/places.ts';
import { coverBetween, type CoverLevel } from '../../../shared/cover.ts';
import { sameSide } from '../../../shared/spells.ts';
import { type Mastery } from '../../../shared/mastery.ts';

// Targeting: choose an attack or spell, then tap who it's aimed at.

export type Pending = (
  | {
      kind: 'attack';
      toHit: number;
      damage: string; // "1d8+3 slashing"
      extra?: { count: number; sides: number; type: string }[];
      longFt?: number;
      melee?: boolean;
      sneak?: string; // rogues: "2d6"
      bonusAction?: boolean; // an off-hand attack
      /** Weapon Mastery: the rules weapon and its property (when mastered). */
      weapon?: string;
      mastery?: Mastery;
      cleaveDamage?: string; // Cleave's second attack: no ability modifier
      cleave?: boolean; // this is Cleave's second attack
      nick?: boolean; // the Light weapon's extra attack as part of the Attack action
      /** Monsters' Multiattack: several attacks in a row against the target. */
      sequence?: { label: string; toHit: number; damage: string; extra?: { count: number; sides: number; type: string }[] }[];
      /** Eldritch Blast's beams, Scorching Ray's rays: one attack roll each, at the creatures tapped. */
      rays?: number;
    }
  | { kind: 'save'; ability: Ability; dc: number; damage: string; half: boolean; condition?: string; lasting?: { rounds?: number; repeatSave?: boolean } }
  | { kind: 'heal'; dice: string; bonus: number }
  | { kind: 'act'; what: 'help' | 'grapple' | 'shove' | 'stabilize'; shove?: 'push' | 'prone' }
  | { kind: 'revive'; spell: string; text: string }
  | { kind: 'buff'; spell: string; max: number; slotLevel: number; text: string }
  | { kind: 'potion'; item: number; resist?: string }
  /** Magic Missile: tap a creature once for each dart. */
  | { kind: 'missile'; darts: number }
  /** Spiritual Weapon: cast it next to a creature and strike, or (again) move it and strike. */
  | { kind: 'weapon'; toHit: number; damageBonus: number; dice: string; again?: boolean }
  /** Misty Step: tap where to appear. */
  | { kind: 'teleport' }
) & {
  /** The DM lets a monster do it though it has used that up. */
  anyway?: boolean;
  /** One of its Legendary Actions. */
  legendary?: boolean;
  attackerId: string; label: string; rangeFt: number; concentration?: string; onDone?: () => Promise<void>; cast?: SpellCast;
};

/** While aiming, for each creature it could be meant for: in reach, only at long range (Disadvantage), or not to be chosen. */
export type Targets = Record<string, 'in' | 'far' | 'no'>;

/** Whether this is something one does to that creature (anyone else can still be tapped, but isn't pointed out). */
function meantFor(p: Pending, me: Token, t: Token, fighting: boolean): boolean {
  const is = (c: string) => !!t.conditions?.includes(c);
  if (p.kind === 'revive') return is('dead');
  if (p.kind === 'teleport' || is('dead')) return false;
  if (p.kind === 'heal' || p.kind === 'buff' || p.kind === 'potion') return (t.id !== me.id || p.kind !== 'potion') && (sameSide(me, t) || t.kind === 'npc');
  if (t.id === me.id) return false;
  if (p.kind === 'act' && p.what === 'stabilize') return is('unconscious') && !is('stable');
  // (the party isn't pointed at people who only stand by; people of the place can turn on each other)
  if (t.kind === 'npc' && !t.ownerId) return me.kind === 'monster' || !(me.ownerId || me.kind === 'player') || fighting;
  return !sameSide(me, t);
}

export function useTargeting(store: GameStore, state: RoomState, highlight: LocalHighlight) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [result, setResult] = useState<DiceRoll | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [advantage, setAdvantage] = useState<Advantage>(null);
  const [sneak, setSneak] = useState(false);
  /** Use the weapon's mastery property (Push and Topple are a choice). */
  const [useMastery, setUseMastery] = useState(true);
  /** Spells on several creatures (Bless): the ones picked so far. */
  const [picked, setPicked] = useState<string[]>([]);

  // (in a fight a phone shows it in the sheet, until the next thing is done or the turn moves on)
  const inFight = !!state.combat && state.combat.round > 0;
  useEffect(() => {
    if (!result) return;
    const t = setTimeout(() => setResult(null), inFight ? 20000 : 8000);
    return () => clearTimeout(t);
  }, [result]);

  /** Chooses what to do; whom it is for comes from the map (or `ids`: already picked). */
  function start(p: Pending, ids: string[] = []) {
    setError(null);
    setPicked(ids);
    setAdvantage(null);
    setSneak(false);
    setUseMastery(true);
    setPending(p);
    // The range shows on this screen only.
    highlight.setLocal({
      tokenId: p.attackerId,
      kind: (p.kind === 'attack' && !p.cast) || p.kind === 'act' ? 'range' : 'spell',
      feet: p.rangeFt,
      label: p.label,
      ...(p.kind === 'attack' && p.longFt ? { longFeet: p.longFt } : {}),
    });
  }

  function cancel() {
    setPending(null);
    setError(null);
    setAdvantage(null);
    setSneak(false);
    setUseMastery(true);
    highlight.setLocal(null);
  }

  /** Called with the point tapped on the map: picks the token there (`id`: the one meant in a crowd). */
  async function tap(at: Step, id?: string) {
    if (!pending) return;
    if (pending.kind === 'teleport') return teleportTo(pending, at);
    // (over a gate, one can stand above another: the one tapped, else whoever is there)
    const target = tapped(state.tokens.filter((t) => t.id !== pending.attackerId || pending.kind === 'heal' || pending.kind === 'buff'), at, id);
    if (pending.kind === 'buff') {
      // Tap to pick (or unpick) up to `max` creatures, then Cast.
      if (!target) return setError('Tap the creatures it works on.');
      const attacker = state.tokens.find((t) => t.id === pending.attackerId);
      if (attacker && target.id !== attacker.id && !inRange(attacker, target, pending.rangeFt)) return setError(`${target.name} is out of range.`);
      setError(null);
      setPicked((p) => (p.includes(target.id) ? p.filter((x) => x !== target.id) : p.length < pending.max ? [...p, target.id] : p));
      return;
    }
    // Darts and rays: each tap aims one more at that creature.
    const many = pending.kind === 'missile' ? pending.darts : pending.kind === 'attack' && (pending.rays ?? 1) > 1 ? pending.rays! : 0;
    if (many) {
      if (!target) return setError('Tap the creatures to aim at.');
      const attacker = state.tokens.find((t) => t.id === pending.attackerId);
      if (attacker && !inRange(attacker, target, pending.rangeFt)) return setError(`${target.name} is out of range.`);
      setError(null);
      setPicked((p) => (p.length < many ? [...p, target.id] : p));
      return;
    }
    if (!target && pending.kind === 'attack') {
      // A door can be attacked too.
      const door = state.place?.features.find((f): f is Door => f.t === 'door' && dist(f, at) <= f.w / 2 + 0.3);
      if (door) return tapDoor(door);
    }
    if (!target) return setError('Tap the creature you want to target.');
    await doNow(pending, target);
  }

  /**
   * Does it to that creature now: after a tap while aiming, or straight from the card of
   * someone tapped (`FightSheet`). Darts and rays then all go at this one creature.
   */
  async function doNow(pending: Pending, target: Token): Promise<void> {
    const attacker = state.tokens.find((t) => t.id === pending.attackerId);
    if (attacker && target.id !== attacker.id && !inRange(attacker, target, pending.kind === 'attack' ? (pending.longFt ?? pending.rangeFt) : pending.rangeFt)) {
      return setError(`${target.name} is out of range.`);
    }
    setError(null);
    if (pending.kind === 'missile') return fireMany(pending, [target.id]);
    if (pending.kind === 'attack' && (pending.rays ?? 1) > 1) return fireMany(pending, Array(pending.rays).fill(target.id));
    if (pending.kind === 'buff') return castBuff(pending, [target.id]);
    try {
      let roll: DiceRoll;
      if (pending.kind === 'attack') {
        const steps = pending.sequence ?? [{ label: pending.label, toHit: pending.toHit, damage: pending.damage, extra: pending.extra }];
        let last: DiceRoll | null = null;
        let cleaveFrom: string | undefined;
        const outcomes = [];
        for (const [i, step] of steps.entries()) {
          const d = parseDamageText(step.damage);
          const sneakDice = sneak && pending.sneak ? parseDamageText(pending.sneak).dice[0] : undefined;
          ({ roll: last, cleaveFrom } = await store.request('combat:attack', {
            attackerId: pending.attackerId,
            targetId: target.id,
            label: step.label,
            toHit: step.toHit,
            damage: d.dice,
            damageBonus: d.bonus,
            damageType: d.type,
            melee: !!pending.melee,
            rangeFt: pending.rangeFt,
            longFt: pending.longFt,
            advantage,
            ...(step.extra ? { extra: step.extra } : {}),
            ...(sneakDice ? { sneakAttack: sneakDice } : {}),
            ...(pending.concentration ? { concentration: pending.concentration } : {}),
            ...(pending.cast && i === 0 ? { cast: pending.cast } : {}),
            ...(pending.bonusAction ? { bonusAction: true } : {}),
            ...(pending.weapon ? { weapon: pending.weapon, mastery: useMastery } : {}),
            ...(pending.cleave ? { cleave: true } : {}),
            ...(pending.nick ? { nick: true } : {}),
            ...(pending.anyway ? { anyway: true } : {}),
            ...(pending.legendary ? { legendary: true } : {}),
          }));
          outcomes.push(...(last.outcomes ?? []).map((o) => ({ ...o, target: `${step.label}: ${o.target}` })));
        }
        roll = steps.length > 1 ? { ...last!, label: `${attacker?.name}: ${pending.label}`, outcomes } : last!;
        // Cleave: the hit allows a second attack on a creature next to the first.
        if (cleaveFrom && pending.mastery === 'cleave' && !pending.cleave) {
          await pending.onDone?.();
          setResult(roll);
          start({ ...pending, label: `${pending.label}: Cleave`, damage: pending.cleaveDamage ?? pending.damage, cleave: true, sneak: undefined, onDone: undefined });
          return;
        }
      } else if (pending.kind === 'weapon') {
        ({ roll } = await store.request('spell:weapon', { casterId: pending.attackerId, targetId: target.id, toHit: pending.toHit, damageBonus: pending.damageBonus, ...(pending.cast && !pending.again ? { cast: pending.cast } : {}) }));
      } else if (pending.kind === 'revive') {
        const r = await store.request('spell:revive', { casterId: pending.attackerId, spell: pending.spell, targetId: target.id, ...(pending.cast ? { cast: pending.cast } : {}) });
        await pending.onDone?.();
        if (r.roll) setResult(r.roll);
        cancel();
        return;
      } else if (pending.kind === 'potion') {
        const r = await store.request('item:use', { tokenId: pending.attackerId, item: pending.item, targetId: target.id, ...(pending.resist ? { resist: pending.resist } : {}) });
        if (r.roll) setResult(r.roll);
        cancel();
        return;
      } else if (pending.kind === 'act') {
        const r = await store.request('combat:act', { what: pending.what, tokenId: pending.attackerId, targetId: target.id, ...(pending.shove ? { shove: pending.shove } : {}) });
        await pending.onDone?.();
        if (r.roll) setResult(r.roll);
        cancel();
        return;
      } else if (pending.kind === 'save') {
        const d = parseDamageText(pending.damage);
        ({ roll } = await store.request('combat:save', {
          attackerId: pending.attackerId,
          targetIds: [target.id],
          label: pending.label,
          ability: pending.ability,
          dc: pending.dc,
          damage: d.dice,
          damageBonus: d.bonus,
          damageType: d.type,
          half: pending.half,
          ...(pending.condition ? { condition: pending.condition, ...(pending.lasting ? { lasting: pending.lasting } : {}) } : {}),
          ...(pending.concentration ? { concentration: pending.concentration } : {}),
          ...(pending.cast ? { cast: pending.cast } : {}),
          ...(pending.anyway ? { anyway: true } : {}),
        }));
      } else if (pending.kind !== 'heal') {
        return; // (Misty Step goes to a spot, not a creature)
      } else {
        ({ roll } = await store.request('combat:heal', {
          healerId: pending.attackerId,
          targetId: target.id,
          label: pending.label,
          dice: parseDamageText(pending.dice).dice,
          bonus: pending.bonus,
          ...(pending.cast ? { cast: pending.cast } : {}),
        }));
      }
      await pending.onDone?.();
      setResult(roll);
      cancel();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  // The cover each creature in range has from the attacker (attacks and DEX saves).
  const attacker = pending ? state.tokens.find((t) => t.id === pending.attackerId) : undefined;
  const coverKey = pending && attacker && (pending.kind === 'attack' || (pending.kind === 'save' && pending.ability === 'dex'))
    ? JSON.stringify([pending.attackerId, pending.kind === 'attack' ? (pending.longFt ?? pending.rangeFt) : pending.rangeFt, state.tokens.map((t) => [t.id, t.x, t.y, t.up]), state.doors])
    : null;
  const coverMarks = useMemo(() => {
    if (!coverKey || !pending || !attacker || !state.place) return null;
    const reach = pending.kind === 'attack' ? (pending.longFt ?? pending.rangeFt) : pending.rangeFt;
    const out: Record<string, CoverLevel> = {};
    for (const t of state.tokens) {
      if (t.id === attacker.id || !inRange(attacker, t, reach)) continue;
      const others = state.tokens.filter((o) => o.id !== t.id && o.id !== attacker.id).map((o) => ({ id: o.id, x: o.x, y: o.y, up: o.up, name: o.name }));
      const c = coverBetween({ ...state.place, doors: state.doors }, state.doors, attacker, t, others);
      if (c.level) out[t.id] = c.level;
    }
    return out;
  }, [coverKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const targets = useMemo(() => {
    if (!pending || !attacker) return null;
    const out: Targets = {};
    for (const t of state.tokens) {
      if (t.left || !meantFor(pending, attacker, t, !!state.combat?.order.some((o) => o.tokenId === t.id))) continue;
      const within = (feet: number) => t.id === attacker.id || inRange(attacker, t, feet);
      const far = pending.kind === 'attack' ? pending.longFt : undefined;
      out[t.id] = coverMarks?.[t.id] === 'total' ? 'no' : within(pending.rangeFt) ? 'in' : far && within(far) ? 'far' : 'no';
    }
    return out;
  }, [pending, state.tokens, coverMarks]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Attacking a door instead of a creature: doors have an AC and hit points, and break. */
  async function tapDoor(door: Door) {
    if (!pending || pending.kind !== 'attack' || !door.id) return;
    const attacker = state.tokens.find((t) => t.id === pending.attackerId);
    if (attacker && !inRange(attacker, door, pending.longFt ?? pending.rangeFt)) return setError('The door is out of reach.');
    try {
      const d = parseDamageText(pending.damage);
      const { roll } = await store.request('door:smash', {
        doorId: door.id,
        attackerId: pending.attackerId,
        label: pending.label,
        toHit: pending.toHit,
        damage: d.dice,
        damageBonus: d.bonus,
        damageType: d.type,
        ...(pending.weapon ? { weapon: pending.weapon } : {}),
        ...(pending.bonusAction ? { bonusAction: true } : {}),
        ...(pending.anyway ? { anyway: true } : {}),
      });
      await pending.onDone?.();
      setResult(roll);
      cancel();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  /** Darts or rays aimed at the creatures picked: fire them all. */
  async function fireMany(pending: Pending | null, picked: string[]) {
    if (!pending || !picked.length) return;
    try {
      let roll: DiceRoll;
      if (pending.kind === 'missile') ({ roll } = await store.request('spell:missile', { casterId: pending.attackerId, targetIds: picked, cast: pending.cast! }));
      else if (pending.kind === 'attack') {
        const d = parseDamageText(pending.damage);
        ({ roll } = await store.request('combat:attack', {
          attackerId: pending.attackerId, targetId: picked[0], moreTargetIds: picked.slice(1), label: pending.label, toHit: pending.toHit,
          damage: d.dice, damageBonus: d.bonus, damageType: d.type, melee: !!pending.melee, advantage, ...(pending.cast ? { cast: pending.cast } : {}),
        }));
      } else return;
      await pending.onDone?.();
      setResult(roll);
      cancel();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  /** Misty Step: appear at the spot tapped. */
  async function teleportTo(pending: Pending, at: Point) {
    if (pending.kind !== 'teleport' || !pending.cast) return;
    const caster = state.tokens.find((t) => t.id === pending.attackerId);
    // On squares, counted like any range (the server checks the same).
    const spot = caster ? snapToSquare(at, spanOf(caster) || 1, state.board) : at;
    if (caster && !inRange(caster, { ...caster, ...spot, up: heightAt(state.place?.features, spot, false) }, pending.rangeFt)) return setError(`That is more than ${pending.rangeFt} ft away.`);
    try {
      await store.request('combat:cast', { tokenId: pending.attackerId, cast: pending.cast, to: at });
      await pending.onDone?.();
      cancel();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function castBuff(pending: Pending | null, picked: string[]) {
    if (!pending || pending.kind !== 'buff' || !picked.length) return;
    try {
      const { roll } = await store.request('spell:effect', { casterId: pending.attackerId, spell: pending.spell, targetIds: picked, slotLevel: pending.slotLevel, ...(pending.cast ? { cast: pending.cast } : {}) });
      await pending.onDone?.();
      if (roll) setResult(roll);
      cancel();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return { inFight, pending, result, error, start, cancel, tap, doNow, teleportTo, tapDoor, picked, castBuff: () => castBuff(pending, picked), fireMany: () => fireMany(pending, picked), advantage, setAdvantage, sneak, setSneak, useMastery, setUseMastery, coverMarks, targets, show: setResult, clearResult: () => setResult(null) };
}
