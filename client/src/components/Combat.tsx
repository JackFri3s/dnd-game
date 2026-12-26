import { kindName, packKind, several, turnPlaces } from '../../../shared/groups.ts';
import { downState } from '../down.ts';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { speedWithLoad } from '../../../shared/magic.ts';
import { TurnFace } from './TurnFace.tsx';
import { GroupTurn, type GroupOnMap } from './GroupTurn.tsx';
import { MonsterHelper } from './MonsterHelper.tsx';
import { HelpButton, openRulesHelp } from './RulesHelp.tsx';
import { useReveal } from './reveal.ts';
import type { Advantage, DiceRoll, RoomState, SpellCast, Token, TokenStats, TurnUse } from '../../../shared/protocol.ts';
import type { LocalHighlight } from './Actions.tsx';
import { ABILITIES, ABILITY_NAMES, classLevels, mod, signed, type Ability, type RulesData, type RulesMonster } from '../../../shared/rules.ts';
import { attacksLeft, attacksOf, multiattackNames, useMonster } from '../../../shared/monster-turn.ts';
import { LEGENDARY_ACTIONS, attacksPerAction } from '../../../shared/turns.ts';
import { dist, inRange, type Point } from '../../../shared/geometry.ts';
import { type Step, snapToSquare, spanOf, tapped } from '../../../shared/grid.ts';
import { heightAt } from '../../../shared/rampart.ts';
import type { GameStore } from '../game.ts';
import { monsterSkills } from '../../../shared/checks.ts';
import type { Door } from '../../../shared/places.ts';
import { coverBetween, type CoverLevel } from '../../../shared/cover.ts';
import { formatDistance, useSettings } from '../settings.ts';
import { roundsText, spellsOn } from '../../../shared/spells.ts';
import { SpellPills } from './Vitals.tsx';
import { useComing, type SeenStrike } from './Strikes.tsx';
import { MASTERY_TEXT, type Mastery } from '../../../shared/mastery.ts';
import { isBloodied } from '../../../shared/options.ts';
import { Icon } from './Icon.tsx';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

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

let monstersLoading: Promise<RulesMonster[]> | null = null;
export function useMonsters(): RulesMonster[] | null {
  const [list, setList] = useState<RulesMonster[] | null>(null);
  useEffect(() => {
    monstersLoading ??= import('../rules/monsters-2024.json').then((m) => (m.default as unknown as { monsters: RulesMonster[] }).monsters);
    monstersLoading.then(setList);
  }, []);
  return list;
}

/** Token numbers for a monster from the rules. */
export function monsterStats(m: RulesMonster): TokenStats {
  const saves = Object.fromEntries(ABILITIES.map((a) => [a, m.saves[a] ?? mod(m.abilities[a])])) as Record<Ability, number>;
  return {
    hp: { current: m.hp, max: m.hp, temp: 0 },
    ac: m.ac,
    saves,
    initiative: mod(m.abilities.dex),
    resistances: m.resistances,
    immunities: m.immunities,
    vulnerabilities: m.vulnerabilities,
    monster: m.index,
    mods: Object.fromEntries(ABILITIES.map((a) => [a, mod(m.abilities[a])])) as Record<Ability, number>,
    skills: monsterSkills(m.skills),
    prof: Math.max(2, Math.floor((Math.max(m.cr, 1) - 1) / 4) + 2),
    cr: m.cr,
    xp: m.xp,
    creature: m.type,
    size: m.size,
  };
}

// ---------------------------------------------------------------------------
// Targeting: choose an attack or spell, then tap who it's aimed at
// ---------------------------------------------------------------------------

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
      kind: p.kind === 'attack' || p.kind === 'act' ? 'range' : 'spell',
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

  return { inFight, pending, result, error, start, cancel, tap, doNow, teleportTo, tapDoor, picked, castBuff: () => castBuff(pending, picked), fireMany: () => fireMany(pending, picked), advantage, setAdvantage, sneak, setSneak, useMastery, setUseMastery, coverMarks, show: setResult, clearResult: () => setResult(null) };
}

/** While choosing a target: what's being done, advantage, and Cancel. */
export function TargetBar({ targeting }: { targeting: ReturnType<typeof useTargeting> }) {
  const { pending, error } = targeting;
  const barRef = useRef<HTMLDivElement>(null);
  useReveal(barRef, pending ? `${pending.kind}:${pending.label}` : null);
  if (!pending) return null;
  return (
    <div ref={barRef} className={`action-bar ${pending.kind === 'attack' ? 'range' : 'spell'}`} data-testid="target-bar">
      <div className="action-bar-title">
        <strong>{pending.label}</strong>
        <span className="hint">
          {pending.kind === 'attack'
            ? `${signed(pending.toHit)} to hit · ${pending.damage}${pending.sequence ? ` · ${pending.sequence.length} attacks` : ''}`
            : pending.kind === 'save'
              ? `DC ${pending.dc} ${pending.ability.toUpperCase()} save · ${pending.damage || pending.condition || 'no damage'}`
              : pending.kind === 'buff'
                ? `${pending.text} · up to ${pending.max}`
                : pending.kind === 'missile'
                ? `${pending.darts} darts of 1d4 + 1 force · they always hit`
                : pending.kind === 'weapon'
                ? `${signed(pending.toHit)} to hit · ${pending.dice}${signed(pending.damageBonus)} force${pending.again ? ' · moves 20 ft, then strikes (a Bonus Action)' : ''}`
                : pending.kind === 'teleport'
                ? `teleport up to ${pending.rangeFt} ft`
                : pending.kind === 'potion'
                ? 'give it to someone within 5 ft (a Bonus Action)'
                : pending.kind === 'revive'
                ? pending.text
                : pending.kind === 'act'
                ? { stabilize: 'Wisdom (Medicine) DC 10: they stop dying', help: 'the next attack on that enemy has advantage', grapple: 'it saves (STR or DEX) or is grappled', shove: `it saves (STR or DEX) or is ${pending.shove === 'prone' ? 'knocked prone' : 'pushed 5 ft'}` }[pending.what]
                : `heals ${pending.dice}${pending.bonus ? ` + ${pending.bonus}` : ''}`}
        </span>
      </div>
      <p className="hint">
        {pending.kind === 'buff'
          ? `Tap who it works on (${targeting.picked.length} of ${pending.max} chosen).`
          : pending.kind === 'missile'
            ? `Tap a creature for each dart (${targeting.picked.length} of ${pending.darts} aimed; darts left over go to the last one).`
            : pending.kind === 'attack' && (pending.rays ?? 1) > 1
              ? `Tap a creature for each attack (${targeting.picked.length} of ${pending.rays} aimed; you can tap the same one again).`
              : pending.kind === 'teleport'
                ? 'Tap the spot where you appear.'
                : `Tap the target on the map${pending.kind === 'attack' ? ' (or a door, to break it down)' : ''}.`}
        {AIMED.includes(pending.kind) && <> <HelpButton term="cover" label="cover" /></>}
      </p>
      {(pending.kind === 'missile' || (pending.kind === 'attack' && (pending.rays ?? 1) > 1)) && (
        <button className="button primary block" disabled={!targeting.picked.length} onClick={targeting.fireMany} data-testid="fire-many">
          {pending.kind === 'missile' ? 'Fire the darts' : 'Make the attacks'} ({targeting.picked.length})
        </button>
      )}
      {pending.kind === 'buff' && (
        <button className="button primary block" disabled={!targeting.picked.length} onClick={targeting.castBuff} data-testid="cast-buff">
          Cast on {targeting.picked.length || '…'}
        </button>
      )}
      {pending.kind === 'attack' && (
        <div className="segmented small" role="radiogroup" aria-label="Advantage">
          {([null, 'adv', 'dis'] as Advantage[]).map((a) => (
            <button key={String(a)} role="radio" aria-checked={targeting.advantage === a} className={targeting.advantage === a ? 'on' : ''} onClick={() => targeting.setAdvantage(a)}>
              {a === 'adv' ? 'Advantage' : a === 'dis' ? 'Disadvantage' : 'Normal'}
            </button>
          ))}
        </div>
      )}
      {pending.kind === 'attack' && pending.cleave && <p className="hint" data-testid="cleave-hint">Cleave: tap a second creature within 5 ft of the first one (or Cancel).</p>}
      {pending.kind === 'attack' && pending.mastery && !pending.cleave && FIGHT_ONLY.includes(pending.mastery) && !targeting.inFight && (
        <p className="hint" data-testid="mastery-fight-only">{`Weapon Mastery: ${MASTERY_TEXT[pending.mastery].name} (only in a fight)`}</p>
      )}
      {pending.kind === 'attack' && pending.mastery && !pending.cleave && pending.mastery !== 'nick' && (targeting.inFight || !FIGHT_ONLY.includes(pending.mastery)) && (
        <label className="check" title={MASTERY_TEXT[pending.mastery].text}>
          <input type="checkbox" checked={targeting.useMastery} onChange={(e) => targeting.setUseMastery(e.target.checked)} data-testid="use-mastery" /> {`Weapon Mastery: ${MASTERY_TEXT[pending.mastery].name}`} ({MASTERY_TEXT[pending.mastery].text})
        </label>
      )}
      {pending.kind === 'attack' && pending.sneak && (
        <label className="check">
          <input type="checkbox" checked={targeting.sneak} onChange={(e) => targeting.setSneak(e.target.checked)} /> {`Add Sneak Attack (${pending.sneak}, once per turn)`}
        </label>
      )}
      {error && <p className="error">{error}</p>}
      <div className="button-row">
        <button className="button" onClick={targeting.cancel}>Cancel</button>
      </div>
    </div>
  );
}

/** What cover matters for. */
const AIMED: string[] = ['attack', 'save', 'weapon'];

/** Weapon masteries that only matter in a fight (turns, a second target nearby, the next attack). */
const FIGHT_ONLY: string[] = ['cleave', 'vex', 'sap', 'slow'];

/**
 * What a roll did. On a phone it sits over the open map just under the turn card (`at`) and fades
 * on its own after a few seconds (`fade`), so it never hides End turn; a tap closes it sooner.
 * In a fight it stands in the sheet itself (`inCard`), above what can be done next.
 */
export function RollResult({ roll, onClose, at, fade, inCard }: { roll: DiceRoll | null; onClose: () => void; at?: { top: number; left: number; width: number }; fade?: boolean; inCard?: boolean }) {
  const [fading, setFading] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    setFading(false);
    if (!roll || !fade) return;
    // (counted in short steps, so on a device too busy to draw or take a tap, as during a big spell,
    // the time stands still: it would be gone before anyone could read it)
    let steps = 0;
    const count = setInterval(() => {
      steps++;
      if (steps === 60) setFading(true);
      if (steps === 66) close.current();
    }, 100);
    return () => clearInterval(count);
  }, [roll, fade]);
  if (!roll) return null;
  // Every result says what was rolled: the outcomes' own lines, or else the dice and the total.
  const dice = !roll.outcomes?.some((o) => o.detail) ? diceLine(roll) : null;
  return (
    <div className={inCard ? 'roll-in-card' : `roll-toast result ${at ? 'on-map' : ''} ${fading ? 'fading' : ''}`} style={at ? { top: at.top, left: at.left, maxWidth: at.width } : undefined} onClick={onClose} data-testid="attack-result">
      <div>
        <div className="hint">{roll.label}</div>
        {roll.outcomes?.map((o, i) => (
          <div key={i} data-testid="outcome">
            {o.healed !== undefined ? (
              healedText(o)
            ) : (
              <><strong>{o.target}</strong>: {o.result === 'info' ? o.note : <>
              {outcomeText(o.result)}
              {o.damage > 0 ? `, ${o.damage} damage` : ''}
              {o.note ? ` (${o.note})` : ''}
              </>}</>
            )}
            {o.detail && <div className="hint small roll-detail" data-testid="roll-detail">{o.detail}{o.result !== 'info' && o.healed === undefined ? `: ${outcomeText(o.result)}` : ''}</div>}
          </div>
        ))}
        {dice && (
          <div className="roll-dice" data-testid="roll-dice">
            <span className="roll-detail">{dice}</span> <strong>{roll.total}</strong>
          </div>
        )}
      </div>
    </div>
  );
}

/** "Ana regains 9 HP", or that they were already at full health. */
export function healedText(o: { target: string; healed?: number; note?: string }) {
  const note = o.note ? ` (${o.note})` : '';
  return o.healed ? (
    <><strong>{o.target}</strong>{` regains ${o.healed} HP${note}`}</>
  ) : (
    <><strong>{o.target}</strong>{` is already at full HP${note}`}</>
  );
}

/** The dice of a roll, to show before its total: "d20 14 + 2 =", "2d6 (3, 5) + 3 =", "d20 17 (and 4) + 5 =". */
function diceLine(roll: DiceRoll): string | null {
  if (!roll.groups.length) return null;
  const parts = roll.groups.map((g) => {
    const left = [...g.kept];
    const dropped: number[] = [];
    for (const v of g.rolls) {
      const at = left.indexOf(v);
      if (at >= 0) left.splice(at, 1);
      else dropped.push(v);
    }
    const kept = g.kept.length === 1 ? `d${g.sides} ${g.kept[0]}` : `${g.kept.length}d${g.sides} (${g.kept.join(', ')})`;
    return dropped.length ? `${kept} (and ${dropped.join(', ')})` : kept;
  });
  const mod = roll.modifier ? ` ${roll.modifier < 0 ? '−' : '+'} ${Math.abs(roll.modifier)}` : '';
  return `${parts.join(' + ')}${mod} =`;
}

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
const multiattackSequence = (monster: RulesMonster, prefer?: string) =>
  multiattackNames(monster, prefer).map((n) => strikeStep(attacksOf(monster).find((a) => a.name === n)!));

/** Whether it is this creature's turn: its own, or that of its group. */
const onTurn = (state: RoomState, token: Token) => combatInfo(state).current?.id === token.id || !!state.combat?.together?.includes(token.id);

/** Whether turns count for it: it is in a fight that has begun. */
const inTurns = (state: RoomState, token: Token) => !!state.combat && state.combat.round > 0 && state.combat.order.some((e) => e.tokenId === token.id);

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

/** The DM's way past what a creature has used up: one tap, for the next thing it does this turn. */
function useAnyway(state: RoomState, token: Token) {
  const turn = `${state.combat?.round}:${state.combat?.turn}:${token.id}`;
  const [past, setPast] = useState<string | null>(null);
  return { on: past === turn, allow: () => setPast(turn), done: () => setPast(null) };
}

/** Says plainly that a creature has attacked (or used its Action), with the DM's way past it. */
function SpentNote({ why, anyway }: { why: string; anyway?: ReturnType<typeof useAnyway> }) {
  return (
    <div className="spent-note" data-testid="spent-note">
      <Icon name="check" size={18} />
      <strong className="grow">{anyway?.on ? 'One more, past the rules' : why}</strong>
      {anyway && !anyway.on && (
        <button className="button small" onClick={anyway.allow} data-testid="attack-anyway">Attack anyway</button>
      )}
    </div>
  );
}

export function outcomeText(r: string) {
  return { hit: 'hit', crit: 'critical hit!', miss: 'miss', saved: 'saved', failed: 'failed the save' }[r] ?? r;
}

// ---------------------------------------------------------------------------
// Player: the combat bar on the phone
// ---------------------------------------------------------------------------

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

export function CombatBar({ store, state, token, about, onBack }: {
  store: GameStore;
  state: RoomState;
  token: Token | null;
  /** Who or what was tapped: it takes the title's place (End turn and what's left stay in view). */
  about?: { title: string; name: boolean; sub: string; hurt?: string } | null;
  onBack?: () => void;
}) {
  const { unit } = useSettings();
  const { combat, current, used } = combatInfo(state);
  const [error, setError] = useState<string | null>(null);
  if (!combat) return null;
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));
  const mine = token ? combat.order.find((e) => e.tokenId === token.id) : undefined;
  const myTurn = !!token && current?.id === token.id;
  // (several of one kind have their turn together)
  const together = turnPlaces(combat.order, (id) => state.tokens.find((t) => t.id === id), combat.apart).find((p) => p.some((e) => e.tokenId === current?.id));
  const turnWords = current && (together?.length ?? 1) > 1 ? `${several(current.name)} take their turn` : `${current?.name ?? '…'}'s turn`;
  const u = token ? used(token) : {};
  const ch = token?.characterId ? state.characters.find((c) => c.id === token.characterId) : undefined;
  const { loaded, left } = token ? moveLeft(state, token) : { loaded: { speed: 0, note: '' }, left: 0 };
  const atZero = !!ch && ch.hp.current <= 0;
  // Extra Attack: the attacks still to make with this turn's Attack action.
  const attacksLeft = ch ? attacksPerAction(classLevels(ch)) - (u.attacks ?? 0) : 0;

  return (
    <div className={`combat-bar ${myTurn ? 'my-turn' : ''}`} data-testid="combat-bar" data-token={token?.id}>
      {combat.round === 0 ? (
        <div className="row">
          <strong className="grow">Roll for initiative!</strong>
          {mine && mine.init === null && (
            <button className="button small primary" onClick={() => token && run(store.request('combat:initiative', { tokenId: token.id }))} data-testid="roll-initiative">
              Roll initiative
            </button>
          )}
          {mine && mine.init !== null && <span>You rolled {mine.init}</span>}
        </div>
      ) : myTurn ? (
        <>
          {/* The turn pill: whose turn, how far you can still move, and End turn within thumb reach. */}
          <div className="turn-head">
            {about && onBack && <BackButton onBack={onBack} />}
            <span className="grow">
              {about ? (
                <AboutPick about={about} />
              ) : (
                <>
                  <strong className="turn-title">
                    Your turn <HelpButton term="turn" label="your turn" />
                  </strong>
                  <span className="turn-sub">{`Round ${combat.round}`}</span>
                </>
              )}
            </span>
            <button className="button primary small end-turn" onClick={() => run(store.request('combat:next', { of: current.id }))} data-testid="end-turn">
              End turn
            </button>
          </div>
          {!atZero && loaded.note && <p className="hint" data-testid="load-note">{loaded.note}</p>}
          {/* At 0 HP there is nothing to do but the death save (shown with your hit points). */}
          {!atZero && <>
          {/* What's left this turn, as small chips (Dash, Disengage and Dodge are with the actions). */}
          <UseSigns used={u} attacksLeft={attacksLeft}>
            <b className="turn-feet" title="Movement left this turn" data-testid="feet-left">{`${formatDistance(left, unit)} left`}</b>
          </UseSigns>
          </>}
        </>
      ) : about ? (
        <div className="turn-head">
          {onBack && <BackButton onBack={onBack} />}
          <span className="grow">
            <AboutPick about={about} />
          </span>
          <span className="hint">{turnWords}</span>
        </div>
      ) : (
        <div className="row">
          <span className="grow">
            {`Round ${combat.round}`} · <strong>{turnWords}</strong>
          </span>
          {token && u.reaction ? <span className="hint">Reaction used</span> : null}
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

const USES = ['action', 'bonus', 'reaction'] as const;
const USE_NAMES = { action: 'Action', bonus: 'Bonus', reaction: 'Reaction' };
/** What each is for, in one line, and its entry in the rules help. */
const USE_MEANS = {
  action: { term: 'action', line: 'One each turn: attack, cast a spell, Dash, Dodge, Help or Hide.' },
  bonus: { term: 'bonus-action', line: 'One quick extra a turn, only for what says Bonus.' },
  reaction: { term: 'reaction', line: "One each round, also on someone else's turn. You are asked when you can use it." },
};

/** What's left this turn, as signs: a full mark is ready, an empty one used. A tap says what it is and changes nothing. */
function UseSigns({ used, attacksLeft, children }: { used: TurnUse; attacksLeft: number; children: ReactNode }) {
  const [open, setOpen] = useState<(typeof USES)[number] | null>(null);
  return (
    <>
      <div className="use-signs" data-i18n="turn">
        {USES.map((w) => (
          <button key={w} className={`use-sign ${used[w] ? 'used' : ''}`} onClick={() => setOpen(open === w ? null : w)} aria-expanded={open === w} data-testid={`sign-${w}`}>
            <i aria-hidden="true" />
            <span>{USE_NAMES[w]}</span>
            {/* (ready: just the word; once used it's crossed out and says so) */}
            {w === 'action' && used.attacks && attacksLeft > 0 ? <small>{`${attacksLeft} attack${attacksLeft > 1 ? 's' : ''} left`}</small> : used[w] ? <small>used</small> : null}
          </button>
        ))}
        {children}
      </div>
      {open && (
        <p className="hint use-means" role="status" data-testid="use-means">
          <span>{USE_MEANS[open].line}</span> {used[open] && <span>Used: the DM can give it back.</span>} <HelpButton term={USE_MEANS[open].term} label={USE_NAMES[open]} />
        </p>
      )}
    </>
  );
}

/** Back to everyone around you, from the one tapped. */
function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <button className="icon-btn" onClick={onBack} aria-label="Back" title="Back" data-testid="pick-back">
      <Icon name="chevronLeft" size={20} />
    </button>
  );
}

/** Who was tapped, in the sheet's head: the name, how far, and how it looks. */
function AboutPick({ about }: { about: { title: string; name: boolean; sub: string; hurt?: string } }) {
  return (
    <>
      <strong className="turn-title" translate={about.name ? 'no' : undefined} data-testid="pick-title">{about.title}</strong>
      <span className="turn-sub">
        <span>{about.sub}</span>
        {about.hurt && <> · <b className="hurt">{about.hurt}</b></>}
      </span>
    </>
  );
}

/**
 * Dash, Disengage and Dodge on your turn: a row at the top of the actions card (each takes
 * your Action; the server says so when it's gone).
 */
export function TurnOptions({ store, state, token }: { store: GameStore; state: RoomState; token: Token | null }) {
  const { combat, current, used } = combatInfo(state);
  const [error, setError] = useState<string | null>(null);
  const ch = token?.characterId ? state.characters.find((c) => c.id === token.characterId) : undefined;
  if (!combat || combat.round === 0 || !token || current?.id !== token.id || (ch && ch.hp.current <= 0)) return null;
  const u = used(token);
  const toggle = (what: 'dash' | 'disengage' | 'dodge') =>
    store.request('combat:use', { tokenId: token.id, what, value: !u[what] }).then(() => setError(null), (e: Error) => setError(e.message));
  return (
    <div className="turn-options" data-testid="turn-options">
      <div className="turn-options-row">
        {(['dash', 'disengage', 'dodge'] as const).map((w) => (
          <button key={w} className={`use-button option ${u[w] ? 'on' : ''}`} onClick={() => toggle(w)} aria-pressed={!!u[w]} title={w === 'dash' ? 'Double movement' : w === 'disengage' ? 'No opportunity attacks' : 'Attacks against you have disadvantage'}>
            {w[0].toUpperCase() + w.slice(1)}
          </button>
        ))}
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Screen: the initiative order along the edges
// ---------------------------------------------------------------------------

interface TurnPlace { tokens: Token[]; init: number | null; now: boolean }

/** Who still has turns, in order. Monsters of one kind stand in one place; what is dead or dropped has none any more. */
function turnsLeft(state: RoomState, coming?: { has: (id: string) => boolean }): TurnPlace[] {
  const { combat, current } = combatInfo(state);
  const tokenOf = (id: string) => state.tokens.find((t) => t.id === id);
  return turnPlaces(combat!.order, tokenOf, combat!.apart).flatMap((place) => {
    const all = place.flatMap((e) => tokenOf(e.tokenId) ?? []);
    const tokens = all.filter((t) => t.id === current?.id || coming?.has(t.id) || downState(t, state) !== 'out');
    return tokens.length ? [{ tokens, init: place[0].init, now: !!current && tokens.includes(current) }] : [];
  });
}

/** Too many to show: from the one whose turn it is, so now and next always do. */
function fromNow(order: TurnPlace[], room: number) {
  const now = Math.max(0, order.findIndex((e) => e.now));
  return order.length <= room ? order : [...order.slice(now), ...order.slice(0, now)].slice(0, room);
}

/** The turn order as a row of small pictures, whose turn it is marked. */
function TurnFaces({ state }: { state: RoomState }) {
  const order = turnsLeft(state);
  const shown = fromNow(order, 6);
  return (
    <span className="turn-faces">
      {shown.map((e) => (
        <span key={e.tokens[0].id} className={e.now ? 'now' : ''} title={e.tokens[0].name}>
          <TurnFace state={state} tokens={e.tokens} size={26} />
        </span>
      ))}
      {shown.length < order.length && <small>{`+${order.length - shown.length}`}</small>}
    </span>
  );
}

/** How wide one card of the turn order is, and what stays free at both sides for the game code (Main Screen pixels). */
const TURN_CARD = 96;
const TURN_SIDES = 340;

/** The turn order on the Main Screen: a small picture of each, who is now and who is next. */
export function InitiativeBar({ state, strikes, both, width }: { state: RoomState; strikes: SeenStrike[]; both?: boolean; width: number }) {
  const { combat } = combatInfo(state);
  const coming = useComing(strikes);
  if (!combat) return null;
  const order = turnsLeft(state, coming);
  const now = order.findIndex((e) => e.now);
  const next = now >= 0 && order.length > 1 ? order[(now + 1) % order.length] : null;
  const room = Math.max(4, Math.floor((width - 2 * TURN_SIDES) / TURN_CARD));
  const shown = fromNow(order, room);
  const bar = (
    <div className="initiative-bar" data-testid="initiative-bar">
      {combat.round === 0 && <span className="round">Roll initiative</span>}
      {shown.map((e) => {
        const [token] = e.tokens;
        const down = e.tokens.length === 1 && !coming.has(token.id) ? downState(token, state) : null;
        return (
          <span key={token.id} className={`turn-card ${e.now ? 'now' : ''}`} data-testid={`turn-${token.name}`}>
            <small>{e.now ? 'now' : e === next ? 'next' : combat.round === 0 ? (e.init ?? '…') : ''}</small>
            <TurnFace state={state} tokens={e.tokens} size={48} />
            <strong translate="no">{e.tokens.length > 1 ? several(token.name) : token.name}</strong>
            {(down === 'dying' || down === 'stable') && <em>{down === 'dying' ? 'Dying' : 'Stable'}</em>}
          </span>
        );
      })}
      {shown.length < order.length && <span className="turn-more">{`+${order.length - shown.length}`}</span>}
    </div>
  );
  // At the bottom; with the screen flat on the table, also (upside down) at the top for the players across.
  return (
    <>
      <div className="initiative-edge bottom">{bar}</div>
      {both && <div className="initiative-edge top">{bar}</div>}
    </>
  );
}

// ---------------------------------------------------------------------------
// DM: running the fight
// ---------------------------------------------------------------------------

export function CombatPanel({
  store,
  state,
  onSelect,
  onRoll,
  targeting,
  group,
  calm,
}: {
  store: GameStore;
  state: RoomState;
  onSelect: (id: string) => void;
  group?: GroupOnMap;
  onRoll?: (r: DiceRoll) => void;
  targeting?: ReturnType<typeof useTargeting>;
  /** On a phone: one thing to do, the turn order and everything else about the creature behind a tap. */
  calm?: boolean;
}) {
  const { combat, current, used } = combatInfo(state);
  const { unit } = useSettings();
  const [statBlock, setStatBlock] = useState(false);
  const [opened, setOpened] = useState<string[]>([]);
  const [wholeOrder, setWholeOrder] = useState(false);
  const [about, setAbout] = useState(false);
  const monsters = useMonsters();
  const [error, setError] = useState<string | null>(null);
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));
  // Not the tokens parked because their player left the game.
  const fighters = state.tokens.filter((t) => !t.left);
  // (on a phone what the last one rolled stands here, and goes with its turn)
  useEffect(() => { if (calm) targeting?.clearResult(); }, [current?.id, combat?.round]); // eslint-disable-line react-hooks/exhaustive-deps
  const [chosen, setChosen] = useState<string[]>(() => fighters.map((t) => t.id));
  const [surprised, setSurprised] = useState<string[]>([]);
  if (!combat) {
    return (
      <div className="stack-sm" data-testid="combat-panel">
        <p className="hint">Who is in the fight? Monsters and NPCs roll initiative at once; players roll on their phones.</p>
        <div className="pill-grid">
          {fighters.map((t) => (
            <button key={t.id} className={`pill ${chosen.includes(t.id) ? 'prof on' : ''}`} onClick={() => setChosen(chosen.includes(t.id) ? chosen.filter((x) => x !== t.id) : [...chosen, t.id])}>
              {t.name}
            </button>
          ))}
        </div>
        <SurpriseFold fold={!!calm}>
        <div className="pill-grid" data-testid="surprised">
          {fighters
            .filter((t) => chosen.includes(t.id))
            .map((t) => (
              <button key={t.id} className={`pill ${surprised.includes(t.id) ? 'on' : ''}`} onClick={() => setSurprised(surprised.includes(t.id) ? surprised.filter((x) => x !== t.id) : [...surprised, t.id])}>
                {surprised.includes(t.id) ? 'Surprised: ' : ''}
                {t.name}
              </button>
            ))}
        </div>
        </SurpriseFold>
        {error && <p className="error">{error}</p>}
        <div className="fight-foot">
          <button className="button primary block" disabled={!chosen.length} onClick={() => run(store.request('combat:start', { tokenIds: chosen, surprised: surprised.filter((id) => chosen.includes(id)) }))} data-testid="start-combat">
            Roll for initiative!
          </button>
        </div>
      </div>
    );
  }

  // Several of one kind at once, unless the DM plays them one by one.
  const kind = current && packKind(current);
  const apart = !!kind && !!combat.apart?.includes(kind);
  const grouped = !!group && !!combat.together?.length && !apart;
  const endFight = () => void (confirm('End the fight?') && run(store.request('combat:end', {})));
  const setApart = (value: boolean) => current && run(store.request('combat:apart', { tokenId: current.id, apart: value }));
  const turnRow = (e: { tokenId: string; init: number | null }, inPack = false) => {
    const t = state.tokens.find((x) => x.id === e.tokenId);
    if (!t) return null;
    const hp = hpOfToken(state, t);
    const now = current?.id === t.id;
    // Dying (death saves) or dead/out: said in words, as on the Main Screen.
    const down = downState(t, state);
    return (
      <li key={e.tokenId} className={`${now && !inPack ? 'current-row' : ''} ${inPack ? 'in-pack' : ''}`}>
        <TurnFace state={state} tokens={[t]} size={28} />
        <button className="link grow turn-name" onClick={() => onSelect(t.id)}>
          <span translate="no">{t.name}</span>
          {now && !inPack && <span className="now"> · now</span>}
          {down === 'dying' ? <span className="down-text"> · dying</span> : down === 'stable' ? <span className="hint"> · stable</span> : down === 'out' ? <span className="down-text"> · dead</span> : null}
        </button>
        {hp && (
          <span className="init-hp" title={`${hp.current} of ${hp.max} hit points`}>
            <span className={`hp-meter ${hp.max && hp.current / hp.max <= 0.25 ? 'low' : ''}`} aria-hidden="true">
              <span style={{ width: `${hp.max ? Math.max(0, Math.min(100, (hp.current / hp.max) * 100)) : 0}%` }} />
            </span>
            {hp.current}/{hp.max}
          </span>
        )}
        {e.init === null ? (
          <button className="button small" onClick={() => run(store.request('combat:initiative', { tokenId: t.id }))}>Roll</button>
        ) : null}
        <input
          className="qty init-input"
          type="number"
          value={e.init ?? ''}
          placeholder="–"
          onChange={(ev) => ev.target.value !== '' && run(store.request('combat:initiative', { tokenId: t.id, value: Number(ev.target.value) }))}
          aria-label={`Initiative for ${t.name}`}
        />
      </li>
    );
  };
  const monster = current?.stats?.monster && monsters ? monsters.find((x) => x.index === current.stats!.monster) : undefined;
  const hpNow = current ? hpOfToken(state, current) : null;
  const acNow = current ? (current.characterId ? state.characters.find((c) => c.id === current.characterId)?.summary.ac : current.stats?.ac) : undefined;
  const places = turnPlaces(combat.order, (id) => state.tokens.find((t) => t.id === id), combat.apart);
  const order = (
    <>
      <div className="section-head">
        <h3 className="section-title grow">{combat.round === 0 ? 'Rolling initiative' : 'Turn order'}</h3>
        <button className="text-button" onClick={endFight} data-testid="end-fight">
          End the fight
        </button>
      </div>
      <ul className="list turn-order">
        {places.map((place) => {
          const tokens = place.flatMap((e) => state.tokens.find((t) => t.id === e.tokenId) ?? []);
          if (tokens.length < 2) return place.map((e) => turnRow(e));
          // Monsters of one kind in one row: how many still stand, each one's hit points at a glance; open it for each by name.
          const [first] = tokens;
          const up = tokens.filter((t) => (hpOfToken(state, t)?.current ?? 1) > 0);
          const open = opened.includes(first.id);
          const now = !!current && tokens.includes(current);
          return [
            <li key={`all-${first.id}`} className={`turn-pack ${now ? 'current-row' : ''}`}>
              <button className="turn-open" onClick={() => setOpened(open ? opened.filter((x) => x !== first.id) : [...opened, first.id])} aria-expanded={open} data-testid={`pack-${kindName(first.name)}`}>
                <TurnFace state={state} tokens={up.length ? up : tokens} size={28} />
                <span className="grow turn-name">
                  <span translate="no">{several(first.name)}</span>
                  {now && <span className="now"> · now</span>}
                  {up.length < tokens.length && <span className="hint">{` · ${up.length} of ${tokens.length} standing`}</span>}
                </span>
                <span className="pack-hp" aria-hidden="true">
                  {tokens.map((t) => {
                    const hp = hpOfToken(state, t);
                    const share = hp?.max ? Math.max(0, Math.min(1, hp.current / hp.max)) : 1;
                    return <i key={t.id} className={share <= 0.5 ? 'low' : ''}><i style={{ height: `${share * 100}%` }} /></i>;
                  })}
                </span>
                <b className="pack-init">{place[0].init ?? '–'}</b>
                <Icon name={open ? 'chevronUp' : 'chevronDown'} size={16} />
              </button>
            </li>,
            ...(open ? place.map((e) => turnRow(e, true)) : []),
          ];
        })}
      </ul>
    </>
  );
  const begin = (
    <button className="button primary block" onClick={() => run(store.request('combat:begin', {}))} data-testid="begin-combat">
      Begin the fight
    </button>
  );
  const seals = (
    <>
      {hpNow && (
        <span className="seal" title="Hit points">
          <b>{hpNow.current}</b>
          <small>{`of ${hpNow.max}`}</small>
        </span>
      )}
      {acNow !== undefined && (
        <span className="seal" title="Armor Class">
          <b>{acNow}</b>
          <small>AC</small>
        </span>
      )}
    </>
  );
  const kindOfOne = current && (monster ? `${monster.size} ${monster.type} · speed ${formatDistance(monster.speed.walk ?? current.speedFt ?? 30, unit)}` : current.kind === 'player' ? 'Plays this turn on their phone' : current.kind);
  const again = apart && !!combat.together?.length && <button className="button block" onClick={() => setApart(false)} data-testid="group-again">Back to the group</button>;
  const attacks = monster && targeting && <AttackCards key={`attacks-${current!.id}`} store={store} state={state} monster={monster} token={current!} targeting={targeting} />;
  const statBlockPart = monster && targeting && (
    <>
      <button className="text-button" onClick={() => setStatBlock(!statBlock)} aria-expanded={statBlock} data-testid="stat-block-toggle">
        {statBlock ? 'Hide the stat block' : 'Stat block'}
      </button>
      {statBlock && <MonsterBlock dm store={store} state={state} monster={monster} token={current!} targeting={targeting} />}
    </>
  );
  const endTurn = (primary: boolean, words: string) => (
    <button className={`button ${primary ? 'primary' : ''}`} onClick={() => run(store.request('combat:next', { of: current!.id }))} data-testid="next-turn">
      {words}
    </button>
  );
  const panel = { 'data-testid': 'combat-panel', 'data-turn': `${combat.round}:${combat.turn}`, 'data-now': current?.id };

  if (calm) {
    const waiting = combat.order.filter((e) => e.init === null).flatMap((e) => state.tokens.find((t) => t.id === e.tokenId) ?? []);
    // Every monster is down: ending the fight is what comes next.
    const foes = combat.order.flatMap((e) => state.tokens.find((t) => t.id === e.tokenId && t.kind === 'monster') ?? []);
    const won = combat.round > 0 && foes.length > 0 && foes.every((t) => downState(t, state) === 'out');
    const result = targeting && <RollResult roll={targeting.result} onClose={targeting.clearResult} inCard />;
    const acted = !!current && (monster ? !!whyNotNow(state, current, monster) : !!used(current).action);
    return (
      <div className="stack-sm fight-panel" {...panel}>
        <button className="turn-strip" onClick={() => setWholeOrder(!wholeOrder)} aria-expanded={wholeOrder} aria-label="Turn order" data-testid="turn-strip">
          <span className="turn-round">{combat.round ? `Round ${combat.round}` : 'Turn order'}</span>
          <TurnFaces state={state} />
          <Icon name={wholeOrder ? 'chevronUp' : 'chevronDown'} size={18} />
        </button>
        {wholeOrder && order}
        {error && <p className="error">{error}</p>}
        {combat.round === 0 ? (
          <>
            {waiting.length ? (
              <ul className="list">
                {waiting.map((t) => (
                  <li key={t.id}>
                    <TurnFace state={state} tokens={[t]} size={28} />
                    <span className="grow">{`Waiting for ${t.name}`}</span>
                    <button className="button small" onClick={() => run(store.request('combat:initiative', { tokenId: t.id }))}>Roll for them</button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hint">Everyone has rolled.</p>
            )}
            <div className="fight-foot">{begin}</div>
          </>
        ) : targeting?.pending ? (
          <TargetBar targeting={targeting} />
        ) : won ? (
          <>
            {result}
            <h2 className="fight-now-name" data-testid="fight-now">All enemies are down</h2>
            <div className="fight-foot button-row">
              <button className="button primary" onClick={endFight} data-testid="fight-over">End the fight</button>
              {current && endTurn(false, 'Next turn')}
            </div>
          </>
        ) : grouped && monster ? (
          <>
            {result}
            <GroupTurn key={`${combat.round}/${kind}`} store={store} state={state} monster={monster} group={group} calm onAlone={() => setApart(true)} />
          </>
        ) : current && (
          <>
            <button className="fight-now" onClick={() => setAbout(!about)} aria-expanded={about} data-testid="fight-about">
              <span className="grow">
                <span className="fight-now-name"><span data-testid="fight-now" translate="no">{current.name}</span> <Icon name={about ? 'chevronUp' : 'chevronDown'} size={18} /></span>
                <span className="hint">{kindOfOne}</span>
              </span>
              {seals}
            </button>
            {about && (
              <div className="stack-sm fight-about">
                {hpNow && <HpChange store={store} token={current} onMore={() => onSelect(current.id)} />}
                <TurnLeft key={`use-${current.id}`} store={store} state={state} token={current} monster={monster} />
                <TurnOptions store={store} state={state} token={current} />
                {acted && attacks}
                {statBlockPart}
              </div>
            )}
            {result}
            {monster && targeting ? (
              <MonsterHelper key={current.id} store={store} state={state} token={current} monster={monster} onRoll={(r) => onRoll?.(r)} calm={{ done: acted, end: (next) => endTurn(next, 'End turn') }}>
                {again}
                {!acted && attacks}
              </MonsterHelper>
            ) : (
              <div className="fight-foot button-row">{endTurn(true, 'End turn')}</div>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="stack-sm fight-panel" {...panel}>
      {order}
      {combat.round === 0 && begin}
      {error && <p className="error">{error}</p>}

      {targeting?.pending && <TargetBar targeting={targeting} />}
      {grouped && monster && <GroupTurn key={`${combat.round}/${kind}`} store={store} state={state} monster={monster} group={group} onAlone={() => setApart(true)} />}
      {current && !(grouped && monster) && (
        <>
          <hr className="rule" />
          <div className="fight-now">
            <div className="grow">
              <h2 className="fight-now-name" data-testid="fight-now">{current.name}</h2>
              <div className="hint">{kindOfOne}</div>
            </div>
            {seals}
          </div>
          {hpNow && <HpChange store={store} token={current} onMore={() => onSelect(current.id)} />}
          {monster && targeting && (
            <>
              <div className="section-head">
                <h3 className="section-title grow">Attacks</h3>
              </div>
              {again}
              <MonsterHelper key={current.id} store={store} state={state} token={current} monster={monster} onRoll={(r) => onRoll?.(r)} />
              {attacks}
            </>
          )}
          <h3 className="label-caps">This turn</h3>
          <TurnLeft key={`use-${current.id}`} store={store} state={state} token={current} monster={monster} />
          <TurnOptions store={store} state={state} token={current} />
          {statBlockPart}
          <div className="fight-foot button-row">
            {endTurn(true, `End ${current.kind === 'player' ? current.name : `the ${current.name}`}'s turn`)}
          </div>
        </>
      )}
    </div>
  );
}

/** Who may be surprised: on a phone behind a line of its own, most fights have nobody. */
function SurpriseFold({ fold, children }: { fold: boolean; children: ReactNode }) {
  const words = <>Caught off guard? Surprised creatures roll initiative with disadvantage. <HelpButton term="surprise" /></>;
  if (!fold) return <><p className="hint">{words}</p>{children}</>;
  return (
    <details className="more">
      <summary>Somebody is surprised</summary>
      <p className="hint">{words}</p>
      {children}
    </details>
  );
}

/** Damage or healing for the creature whose turn it is (conditions and the rest: tap its name). */
function HpChange({ store, token, onMore }: { store: GameStore; token: Token; onMore: () => void }) {
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const change = (sign: number) => {
    const n = Math.abs(parseInt(amount, 10));
    if (!n) return;
    store.request('token:hp', { tokenId: token.id, change: sign * n }).then(() => setError(null), (e: Error) => setError(e.message));
    setAmount('');
  };
  return (
    <>
      <div className="row hp-change">
        <input className="qty" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} placeholder="0" aria-label={`Hit points for ${token.name}`} />
        <button className="button small" disabled={!Number(amount)} onClick={() => change(-1)}>Damage</button>
        <button className="button small" disabled={!Number(amount)} onClick={() => change(1)}>Heal</button>
        <span className="grow" />
        <button className="text-button" onClick={onMore} data-testid="fight-conditions">Conditions</button>
      </div>
      {error && <p className="error">{error}</p>}
    </>
  );
}

/** What a creature has left this turn: movement, its action, bonus action and reaction. Marked by hand only on purpose: for a house rule, or something done at the table. */
function TurnLeft({ store, state, token, monster }: { store: GameStore; state: RoomState; token: Token; monster?: RulesMonster }) {
  const { unit } = useSettings();
  const { used } = combatInfo(state);
  const u = used(token);
  const { left } = moveLeft(state, token);
  const more = monster && u.attacks ? attacksLeft(u, monster) : 0;
  const [byHand, setByHand] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mark = (what: (typeof USES)[number]) =>
    store.request('combat:use', { tokenId: token.id, what, value: !u[what] }).then(() => setError(null), (e: Error) => setError(e.message));
  return (
    <>
      <div className="turn-use" data-testid="turn-use" data-i18n="turn">
        <span className="turn-use-box">
          <b>{formatDistance(left, unit)}</b>
          <small>Movement</small>
        </span>
        {USES.map((w) => (
          <span key={w} className={`turn-use-box ${u[w] ? 'used' : ''}`} data-testid={`left-${w}`}>
            <b>{u[w] ? 'Used' : 'Ready'}</b>
            <small>{w === 'action' && more ? `${more} attack${more > 1 ? 's' : ''} left` : USE_NAMES[w]}</small>
          </span>
        ))}
      </div>
      <button className="text-button" onClick={() => setByHand(!byHand)} aria-expanded={byHand} data-testid="mark-by-hand">Mark by hand</button>
      {byHand && (
        <div className="stack-sm">
          <p className="hint">For a house rule, or something done at the table.</p>
          <div className="button-row">
            {USES.map((w) => (
              <button key={w} className="button small" onClick={() => mark(w)} data-testid={`mark-${w}`}>
                {u[w] ? { action: 'Give the Action back', bonus: 'Give the Bonus Action back', reaction: 'Give the Reaction back' }[w] : { action: 'Mark the Action used', bonus: 'Mark the Bonus Action used', reaction: 'Mark the Reaction used' }[w]}
              </button>
            ))}
          </div>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </>
  );
}

/** What a monster's attack does when aimed: the target, the roll, the damage. */
function attackAim(token: Token, a: RulesMonster['actions'][number]): Pending | null {
  return a.attack !== undefined && a.damage?.length ? { kind: 'attack', attackerId: token.id, ...strikeStep(a) } : null;
}

/** Several attacks in a row against one target: what is left of a Multiattack. */
function sequenceAim(token: Token, sequence: ReturnType<typeof multiattackSequence>): Pending {
  return {
    kind: 'attack',
    attackerId: token.id,
    label: 'Multiattack',
    toHit: sequence[0].toHit,
    damage: sequence[0].damage,
    rangeFt: Math.max(...sequence.map((x) => x.rangeFt)),
    melee: sequence.every((x) => x.melee),
    sequence,
  };
}

/** A monster's saving-throw action (a breath, a poison spray), aimed like an attack. */
function saveAim(token: Token, a: RulesMonster['actions'][number]): Pending | null {
  if (!a.dc) return null;
  const main = a.damage?.[0];
  return {
    kind: 'save',
    attackerId: token.id,
    label: a.name,
    ability: a.dc.ability,
    dc: a.dc.value,
    damage: main ? `${main.dice} ${main.type}` : '',
    half: /half as much/i.test(a.desc),
    condition: a.desc.match(/(?:has|have) the (Blinded|Charmed|Deafened|Frightened|Grappled|Incapacitated|Paralyzed|Poisoned|Prone|Restrained|Stunned) condition/)?.[1].toLowerCase(),
    rangeFt: a.range?.normal ?? a.reach ?? 60,
  };
}

/** A monster's spells are only words in its stat block: this says it casts one, for whoever may Counterspell it. */
function CastingButton({ store, token, why, anyway }: { store: GameStore; token: Token; why: string | null; anyway: ReturnType<typeof useAnyway> }) {
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const say = () => {
    setBusy(true);
    store
      .request('combat:casting', { tokenId: token.id, ...(anyway.on ? { anyway: true } : {}) })
      .then((r) => setSaid(r.stopped ? 'Stopped by Counterspell: nothing happens, and its Action is used.' : 'Nobody stops it: go ahead with the spell.'), (e: Error) => setSaid(e.message))
      .finally(() => (setBusy(false), anyway.done()));
  };
  return (
    <>
      <button className="button block" disabled={busy || (!!why && !anyway.on)} onClick={say} data-testid="casts-spell">
        <Icon name="sparkle" size={18} />
        It casts a spell
      </button>
      {said && <p className="hint" role="status">{said}</p>}
    </>
  );
}

/** A monster's attacks as cards: to hit, damage and reach, and a button to aim it (or why it can't now). */
function AttackCards({ store, state, monster, token, targeting }: { store: GameStore; state: RoomState; monster: RulesMonster; token: Token; targeting: ReturnType<typeof useTargeting> }) {
  const { unit } = useSettings();
  const fmt = (ft: number) => formatDistance(ft, unit);
  const anyway = useAnyway(state, token);
  const actions = [...monster.actions, ...monster.bonusActions].filter((a) => (a.attack !== undefined && a.damage?.length) || a.dc);
  const why = whyNotNow(state, token, monster);
  const sequence = anyway.on ? multiattackSequence(monster) : multiattackLeft(state, token, monster);
  const start = (p: Pending) => targeting.start(anyway.on ? { ...p, anyway: true, onDone: async () => anyway.done() } : p);
  // (its spells: only its own turn's Action is counted)
  const noSpell = onTurn(state, token) ? whyNotNow(state, token, monster, 'Spellcasting') : null;
  return (
    <div className="attack-cards">
      {why && <SpentNote why={why} anyway={anyway} />}
      {monster.actions.some((a) => /spellcasting/i.test(a.name)) && <CastingButton store={store} token={token} why={noSpell} anyway={anyway} />}
      {sequence.length > 1 && (
        <div className="attack-card lead">
          <span className="attack-big">
            <b>{sequence.length}</b>
            <small>attacks</small>
          </span>
          <span className="grow">
            <strong>Multiattack</strong>
            <span className="hint">{sequence.map((x) => x.label).join(', ')}</span>
          </span>
          <button className="button primary" onClick={() => start(sequenceAim(token, sequence))} aria-label="Multiattack">
            Attack
          </button>
        </div>
      )}
      {actions.map((a) => {
        const aim = attackAim(token, a) ?? saveAim(token, a);
        if (!aim) return null;
        const main = a.damage?.[0];
        const off = anyway.on ? null : a.dc && a.attack === undefined ? whyNotNow(state, token, monster, a.name) : why;
        const where = a.range ? (a.range.long ? `${fmt(a.range.normal)} / ${fmt(a.range.long)}` : fmt(a.range.normal)) : `reach ${fmt(a.reach ?? 5)}`;
        return (
          <div key={a.name} className="attack-card">
            <span className="attack-big">
              {a.dc && a.attack === undefined ? (
                <>
                  <b>{`DC ${a.dc.value}`}</b>
                  <small>{a.dc.ability.toUpperCase()}</small>
                </>
              ) : (
                <>
                  <b>{signed(a.attack!)}</b>
                  <small>to hit</small>
                </>
              )}
            </span>
            <span className="grow">
              <strong>{a.name}</strong>
              <span className="hint">{off ?? [main ? `${main.dice} ${main.type}` : '', where].filter(Boolean).join(' · ')}</span>
            </span>
            <button className="button" disabled={!!off} onClick={() => start(aim)} aria-label={`${a.dc && a.attack === undefined ? 'Use' : 'Attack with'} ${a.name}`}>
              {a.dc && a.attack === undefined ? 'Use' : 'Attack'}
            </button>
          </div>
        );
      })}
    </div>
  );
}

/** HP and conditions of a token (DM: any; player: their own). */
export function TokenStatus({ store, state, token, rules, dm }: { store: GameStore; state: RoomState; token: Token; rules: RulesData | null; dm?: boolean }) {
  const hp = hpOfToken(state, token);
  /** "(3 rds)" or "(save ends)" after a timed condition. */
  const timing = (c: string) => {
    const t = token.timed?.find((e) => e.condition === c);
    if (!t) return null;
    return <small> ({[t.rounds ? `${t.rounds} rd${t.rounds > 1 ? 's' : ''}` : '', t.save ? 'save ends' : ''].filter(Boolean).join(', ')})</small>;
  };
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));
  const conditions = token.conditions ?? [];
  // A character at 0 HP who is still rolling death saves.
  const character = token.characterId ? state.characters.find((c) => c.id === token.characterId) : undefined;
  const dying = character && character.hp.current <= 0 && !conditions.includes('dead') && !conditions.includes('stable') ? character.deathSaves : null;
  const change = (sign: number) => {
    const n = Math.abs(parseInt(amount, 10));
    if (!n) return;
    run(store.request('token:hp', { tokenId: token.id, change: sign * n }));
    setAmount('');
  };
  return (
    <div className="token-status">
      {hp && (
        <div className="row">
          <span className="grow">
            <strong data-testid="token-hp">{hp.current}</strong> / {hp.max} HP{hp.temp ? ` (+${hp.temp})` : ''}
          </span>
          <input className="qty" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} placeholder="0" aria-label="HP amount" />
          <button className="button small" disabled={!Number(amount)} onClick={() => change(-1)}>Damage</button>
          <button className="button small" disabled={!Number(amount)} onClick={() => change(1)}>Heal</button>
        </div>
      )}
      {spellsOn(token, state.tokens).length > 0 && <SpellPills spells={spellsOn(token, state.tokens)} />}
      {token.concentration && (
        <p className="hint small" data-testid="token-concentration">
          Concentrating on <span translate="no">{token.concentration.spell}</span>{token.concentration.rounds ? ` (${roundsText(token.concentration.rounds)} left)` : ''}
        </p>
      )}
      {dm && dying && (
        <div className="row" data-testid="dm-dying">
          <span className="grow">
            <strong>Dying</strong> · {`${dying.successes} saved, ${dying.failures} failed`}
          </span>
          {/* The DM can roll for anyone, in a fight or not (e.g. a player who isn't at the table). */}
          <button className="button small primary" onClick={() => run(store.request('combat:deathsave', { tokenId: token.id }))} data-testid="dm-death-save">
            Roll a death save
          </button>
        </div>
      )}
      <div className="row exhaustion">
        <span className="grow">Exhaustion {token.exhaustion ? <strong>level {token.exhaustion}</strong> : <span className="hint">none</span>}</span>
        <button className="button small" disabled={!token.exhaustion} onClick={() => run(store.request('token:exhaustion', { tokenId: token.id, level: (token.exhaustion ?? 0) - 1 }))} aria-label="Less exhaustion">−</button>
        <button className="button small" disabled={(token.exhaustion ?? 0) >= 6} onClick={() => run(store.request('token:exhaustion', { tokenId: token.id, level: (token.exhaustion ?? 0) + 1 }))} aria-label="More exhaustion">+</button>
      </div>
      <div className="row">
        <span className="hint grow">Conditions</span>
        <button type="button" className="text-button" onClick={() => openRulesHelp('group:Conditions')}>
          <Icon name="info" size={18} />
          What do they do?
        </button>
      </div>
      <div className="pill-grid conditions">
        {(rules?.conditions ?? []).filter((c) => c.index !== 'exhaustion').map((c) => {
          const on = conditions.includes(c.index);
          return (
            <button
              key={c.index}
              className={`pill ${on ? 'prof on condition-on' : ''}`}
              title={c.description.replace(/\*\*/g, '')}
              onClick={() => run(store.request('token:conditions', { tokenId: token.id, conditions: on ? conditions.filter((x) => x !== c.index) : [...conditions, c.index] }))}
            >
              {c.name}
              {timing(c.index)}
            </button>
          );
        })}
      </div>
      {dm && conditions.filter((c) => c !== 'exhaustion' && c !== 'dead' && c !== 'unconscious').length > 0 && (
        <div className="stack-sm" data-testid="condition-durations">
          {conditions
            .filter((c) => c !== 'exhaustion' && c !== 'dead' && c !== 'unconscious')
            .map((c) => {
              const t = token.timed?.find((e) => e.condition === c);
              return (
                <label key={c} className="row small">
                  <span className="grow">
                    {c}
                    {t?.save ? ` · ${t.save.ability.toUpperCase()} save DC ${t.save.dc} at the end of each turn` : ''}
                  </span>
                  <select
                    value={String(t?.rounds ?? '')}
                    aria-label={`How long ${c} lasts`}
                    onChange={(e) => run(store.request('token:timed', { tokenId: token.id, condition: c, rounds: e.target.value ? Number(e.target.value) : null }))}
                  >
                    <option value="">until removed</option>
                    {t?.rounds && ![1, 2, 3, 10, 100].includes(t.rounds) && <option value={t.rounds}>{t.rounds} rounds left</option>}
                    <option value="1">1 round</option>
                    <option value="2">2 rounds</option>
                    <option value="3">3 rounds</option>
                    <option value="10">1 minute (10 rounds)</option>
                    <option value="100">10 minutes</option>
                  </select>
                </label>
              );
            })}
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/** A monster's stat block, with buttons to attack a target. `dm`: with the way past what it has used up. */
export function MonsterBlock({ store, state, monster, token, targeting, dm }: { store: GameStore; state: RoomState; dm?: boolean; monster: RulesMonster; token: Token; targeting: ReturnType<typeof useTargeting> }) {
  const { unit } = useSettings();
  const used = token.legendary ?? { actions: 0, resist: 0 };
  const resistMax = monster.traits.some((t) => t.name.startsWith('Legendary Resistance')) ? Number(monster.traits.find((t) => t.name.startsWith('Legendary Resistance'))!.desc.match(/(\d+)\/Day/)?.[1] ?? 3) : 0;
  const setUsed = (v: { actions?: number; resist?: number }) => store.request('monster:legendary', { tokenId: token.id, ...v }).catch(() => {});
  const actions = [...monster.actions, ...monster.bonusActions];
  const anyway = useAnyway(state, token);
  const why = whyNotNow(state, token, monster);
  const sequence = anyway.on ? multiattackSequence(monster) : multiattackLeft(state, token, monster);
  const start = (p: Pending) => targeting.start(anyway.on ? { ...p, anyway: true, onDone: async () => anyway.done() } : p);
  const fighting = inTurns(state, token);
  const noLegendary = !fighting ? null : onTurn(state, token) ? "Only after someone else's turn" : used.actions >= LEGENDARY_ACTIONS ? 'None left this round' : null;
  return (
    <div className="monster-block" data-testid="monster-block">
      <div className="hint">
        {monster.size} {monster.type}, {monster.alignment} · CR {monster.cr} · AC {monster.ac} · speed{' '}
        {Object.entries(monster.speed).map(([k, v]) => `${k === 'walk' ? '' : `${k} `}${formatDistance(v, unit)}`).join(', ')}
      </div>
      <div className="monster-abilities">
        {ABILITIES.map((a) => (
          <span key={a}>
            <span className="field-label">{a}</span> {monster.abilities[a]} ({signed(mod(monster.abilities[a]))})
          </span>
        ))}
      </div>
      {monster.senses && <div className="hint">{monster.senses}</div>}
      {[...monster.resistances.map((r) => `resists ${r}`), ...monster.immunities.map((r) => `immune to ${r}`)].length > 0 && (
        <div className="hint">{[...monster.resistances.map((r) => `resists ${r}`), ...monster.immunities.map((r) => `immune to ${r}`)].join(' · ')}</div>
      )}
      {monster.traits.map((t) => (
        <p key={t.name} className="prose">
          <strong>{t.name}.</strong> {t.desc}
        </p>
      ))}
      {resistMax > 0 && (
        <div className="row concentration-row" data-testid="legendary-resistance">
          <span className="grow">
            Legendary Resistance: {resistMax - used.resist} of {resistMax} left today <span className="hint">(turn a failed save into a success)</span>
          </span>
          <button className="button small" disabled={used.resist >= resistMax} onClick={() => setUsed({ resist: used.resist + 1 })}>
            Use one
          </button>
          {used.resist > 0 && (
            <button className="button small" onClick={() => setUsed({ resist: 0 })} title="A new day">
              Reset
            </button>
          )}
        </div>
      )}
      {monster.legendary.length > 0 && (
        <div className="stack-sm legendary" data-testid="legendary-actions">
          <div className="row">
            <strong className="grow">Legendary actions</strong>
            <span className="pips" aria-label={`${LEGENDARY_ACTIONS - used.actions} of ${LEGENDARY_ACTIONS} left this round`}>
              {Array.from({ length: LEGENDARY_ACTIONS }, (_, i) => (
                <span key={i} className={`pip ${i < LEGENDARY_ACTIONS - used.actions ? 'on' : ''}`} />
              ))}
            </span>
            {noLegendary && <span className="hint">{noLegendary}</span>}
          </div>
          <p className="hint small">Used right after another creature's turn; {LEGENDARY_ACTIONS} per round, back at the start of its turn.</p>
          {monster.legendary.map((l) => {
            // "...makes one Rend attack": the attack it names.
            const named = monster.actions.find((a) => a.attack !== undefined && a.damage?.length && new RegExp(`\\b${a.name}\\b`, 'i').test(l.desc));
            return (
              <div key={l.name} className="monster-action">
                <p className="prose">
                  <strong>{l.name}.</strong> {l.desc}
                </p>
                {(named || fighting) && <button
                  className="button small"
                  disabled={!!noLegendary}
                  onClick={() => (named ? targeting.start({ ...attackAim(token, named)!, label: `${l.name} (${named.name})`, legendary: true }) : setUsed({ actions: used.actions + 1 }))}
                  data-testid={`legendary-${l.name}`}
                >
                  Use{named ? `: ${named.name}` : ''}
                </button>}
              </div>
            );
          })}
        </div>
      )}
      {why && <SpentNote why={why} anyway={dm ? anyway : undefined} />}
      {sequence.length > 1 && (
        <button
          className="button primary block"
          onClick={() => start(sequenceAim(token, sequence))}
          data-testid="multiattack"
        >
          Multiattack ({sequence.map((x) => x.label).join(', ')})
        </button>
      )}
      {actions.map((a) => {
        const noSave = a.dc && !anyway.on ? whyNotNow(state, token, monster, a.name) : null;
        return (
          <div key={a.name} className="monster-action">
            <p className="prose">
              <strong>{a.name}.</strong> {a.desc}
            </p>
            {attackAim(token, a) && (
              <button className="button small primary" disabled={!!why && !anyway.on} onClick={() => start(attackAim(token, a)!)}>
                Attack with {a.name}
              </button>
            )}
            {a.dc && (
              <button className="button small primary" disabled={!!noSave} title={noSave ?? undefined} onClick={() => start(saveAim(token, a)!)}>
                {a.name}: DC {a.dc.value} {ABILITY_NAMES[a.dc.ability]} save
              </button>
            )}
            {noSave && <span className="hint">{noSave}</span>}
          </div>
        );
      })}
    </div>
  );
}

/** Find a monster from the rules and put it on the map. */
export function MonsterPicker({ store, onAdded }: { store: GameStore; onAdded: (id: string) => void }) {
  const monsters = useMonsters();
  const [query, setQuery] = useState('');
  const [count, setCount] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const matches = useMemo(
    () => (monsters && query.length >= 2 ? monsters.filter((m) => m.name.toLowerCase().includes(query.toLowerCase())).slice(0, 8) : []),
    [monsters, query],
  );

  async function add(m: RulesMonster) {
    try {
      let last = '';
      for (let i = 1; i <= count; i++) {
        const { tokenId } = await store.request('token:add', {
          name: count > 1 ? `${m.name} ${i}` : m.name,
          kind: 'monster',
          color: '#4d4d4d',
          stats: monsterStats(m),
          speedFt: m.speed.walk ?? 30,
        });
        last = tokenId;
      }
      onAdded(last);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="stack-sm">
      <div className="inline-form">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={monsters ? 'Search 341 monsters, e.g. goblin' : 'Loading monsters…'} aria-label="Search monsters" />
        <input className="qty" type="number" min={1} max={12} value={count} onChange={(e) => setCount(Math.max(1, Math.min(12, Number(e.target.value) || 1)))} aria-label="How many" />
      </div>
      <ul className="list compact">
        {matches.map((m) => (
          <li key={m.index}>
            <span className="grow">
              <strong>{m.name}</strong> <span className="hint">CR {m.cr} · AC {m.ac} · {m.hp} HP</span>
            </span>
            <button className="button small" onClick={() => add(m)}>Add{count > 1 ? ` ${count}` : ''}</button>
          </li>
        ))}
      </ul>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
