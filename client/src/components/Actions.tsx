import { useMemo, useRef, useState } from 'react';
import { useReveal } from './reveal.ts';
import { REVIVALS, SPELL_EFFECTS, SUMMONINGS } from '../../../shared/effects.ts';
import { SummonPicker } from './SummonPicker.tsx';
import { OtherActions } from './OtherActions.tsx';
import { HelpButton } from './RulesHelp.tsx';
import { useSight } from './FogLayer.tsx';
import type { Area, DiceRoll, Highlight, RoomState, SpellCast, Token } from '../../../shared/protocol.ts';
import { areaSquares, describeArea, dist, fromCaster, inAreaSquares, inRange, type AreaSpec, type Point } from '../../../shared/geometry.ts';
import { spanOf, squaresText } from '../../../shared/grid.ts';
import { derive, signed, spellDiceAt, durationRounds, withSummary, type Ability, type AreaShape, type Character, type RulesData, type RulesSpell } from '../../../shared/rules.ts';
import { combatInfo, parseDamageText, type useTargeting } from './Combat.tsx';
import type { GameStore } from '../game.ts';
import { formatDistance, formatRange, useSettings } from '../settings.ts';
import type { AreaPreview } from './MapBoard.tsx';
import { DAMAGE_TYPES } from '../../../shared/homebrew.ts';
import { asSpellScroll, scrollNumbers, speedWithLoad } from '../../../shared/magic.ts';
import { LASTING, PULSING, SPIRITUAL_WEAPON, TELEPORTS, attackRollsOf, concentrationQuestion, missileDarts, sameSide, spiritualWeaponDice } from '../../../shared/spells.ts';
import { ammoText, noAmmoText, toPickUp } from '../../../shared/ammo.ts';
import { MASTERY_TEXT } from '../../../shared/mastery.ts';

// ---------------------------------------------------------------------------
// Highlights are private first: shown on your own screen, then (if you like) on the table.
// ---------------------------------------------------------------------------

export function useLocalHighlight() {
  const [local, setLocal] = useState<Highlight | null>(null);
  return { local, setLocal };
}
export type LocalHighlight = ReturnType<typeof useLocalHighlight>;

/** Spell slots a character can still use for a spell of `level` (1-9). */
function freeSlotLevels(character: Character | null, rules: RulesData | null, level: number): number[] {
  if (!character || !rules || level < 1) return [];
  const slots = derive(character, rules).spellcasting?.slots ?? [];
  return slots.map((n, i) => (i + 1 >= level && n > (character.spellSlotsUsed[i] ?? 0) ? i + 1 : 0)).filter(Boolean);
}

/** Who is on the caster's side: an area over them is a warning. */
const isAlly = (caster: Token, t: Token) => sameSide(caster, t);

/** A spell or effect being aimed on the map. */
export interface Aim {
  label: string;
  spec: AreaSpec;
  rangeFt: number | null;
  tokenId: string;
  spell?: RulesSpell; // for higher-level casting and concentration
  spellLevel: number; // 0 = cantrip / no slot
  slotLevel: number; // the slot it will be cast with
  target: Point | null;
  /** Spells that ask for a saving throw: everyone in the area rolls when it's cast. */
  save?: { ability: Ability; dc: number; damage: string; half: boolean; condition?: string };
  /** Read from a scroll or cast as a ritual: no slot. */
  via?: SpellCast['via'];
  /** Afterwards (a scroll is used up). */
  onCast?: () => Promise<void>;
  /** A Dragonborn's Breath Weapon: the server works out its numbers and counts the use. */
  breath?: boolean;
}

/** Everything a page needs to aim and cast an area. */
export function useAim(store: GameStore, state: RoomState, highlight: LocalHighlight) {
  const [aim, setAim] = useState<Aim | null>(null);
  const [error, setError] = useState<string | null>(null);
  const token = aim ? state.tokens.find((t) => t.id === aim.tokenId) : undefined;
  // What the caster's player can see (the DM, aiming a monster, sees everything): only needed while aiming.
  const sight = useSight(state, 'mine', token?.ownerId ?? undefined, !!token?.ownerId);

  const preview: AreaPreview | null =
    aim && token && aim.target
      ? {
          tokenId: token.id,
          label: aim.label,
          shape: aim.spec.shape,
          sizeFt: aim.spec.sizeFt,
          widthFt: aim.spec.widthFt,
          rangeFt: aim.rangeFt,
          origin: { x: token.x, y: token.y },
          target: aim.target,
        }
      : null;

  // Who the area covers right now (the caster is left out of shapes that start from them).
  // (the squares it covers: those at least half inside its shape)
  const squares = useMemo(
    () => (aim && preview && token ? areaSquares(aim.spec, preview.origin, preview.target, aim.rangeFt, spanOf(token) || 1) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [aim?.spec.shape, aim?.spec.sizeFt, aim?.spec.widthFt, aim?.rangeFt, preview?.origin.x, preview?.origin.y, preview?.target.x, preview?.target.y, token?.stats?.size],
  );
  // Only creatures the caster's player can see are named (not ones hidden in the dark), and not
  // the dead.
  const seen = (t: Token) => t.kind === 'player' || !token?.ownerId || !sight || sight.sight.sees(t);
  const covered = squares && aim && token
    ? state.tokens
        .filter((t) => inAreaSquares(squares, t) && (t.id !== aim.tokenId || !fromCaster(aim.spec, aim.rangeFt)) && seen(t) && !t.conditions?.includes('dead'))
        .map((t) => ({ token: t, ally: isAlly(token, t) }))
    : [];
  // Spells that only hurt enemies (Spirit Guardians) leave the caster's side out: no warning.
  const spares = !!aim?.spell && PULSING.includes(aim.spell.index);
  const inside = spares ? covered.filter((x) => !x.ally) : covered;
  const spared = spares ? covered.filter((x) => x.ally).map((x) => x.token) : [];

  function tapMap(tapped: Point) {
    if (!aim || !token) return;
    // Spheres and cylinders are centred on a corner of squares (where four squares meet).
    const round = aim.spec.shape === 'sphere' || aim.spec.shape === 'cylinder';
    const at = round ? { x: Math.round(tapped.x), y: Math.round(tapped.y) } : tapped;
    const self = fromCaster(aim.spec, aim.rangeFt);
    if (!self && aim.rangeFt !== null && !inRange(token, at, aim.rangeFt) && dist(token, at) > 0.5) {
      setError('That is out of range.');
      return;
    }
    if (self && dist(token, at) < 0.2) return;
    setError(null);
    setAim({ ...aim, target: at });
  }

  function start(next: Omit<Aim, 'target' | 'slotLevel'> & { slotLevel?: number }) {
    setError(null);
    // An area around the caster (Spirit Guardians) is already where it goes: no tap needed.
    const caster = state.tokens.find((t) => t.id === next.tokenId);
    const around = next.spec.shape === 'emanation' && caster ? { x: caster.x, y: caster.y } : null;
    setAim({ ...next, slotLevel: next.slotLevel ?? next.spellLevel, target: around });
    // Show the spell's range on this screen while aiming.
    if (next.rangeFt && !fromCaster(next.spec, next.rangeFt)) highlight.setLocal({ tokenId: next.tokenId, kind: 'spell', feet: next.rangeFt, label: next.label });
  }

  function cancel() {
    setAim(null);
    setError(null);
    highlight.setLocal(null);
  }

  /** Casts the spell; returns the saving throws' result (who saved, the damage) for the caster to see. */
  async function cast(character: Character | null): Promise<DiceRoll | null> {
    if (!preview || !aim) return null;
    try {
      // The server checks the action it takes and spends the slot.
      const spellCast: SpellCast | undefined = aim.spell ? { spell: aim.spell.index, slotLevel: aim.spellLevel > 0 ? aim.slotLevel : 0, ...(aim.via ? { via: aim.via } : {}) } : undefined;
      // An area stays on the map only while it lasts: concentration, or a duration (Grease).
      // Instant ones are placed just for their saving throws, and cleared after.
      const rounds = aim.spell && !aim.spell.concentration ? durationRounds(aim.spell.duration) : null;
      const keep = !!aim.spell?.concentration || !!rounds || !!aim.save || !aim.spell;
      let areaId: string | undefined;
      if (keep) areaId = (await store.request('area:add', { area: { ...preview, ...(rounds ? { rounds } : {}) }, ...(spellCast ? { cast: spellCast } : {}) })).id;
      else if (spellCast) await store.request('combat:cast', { tokenId: aim.tokenId, cast: spellCast });
      const charLevel = character?.level ?? 1;
      const damage = aim.spell ? spellDiceAt(aim.spell, aim.slotLevel, charLevel) : (aim.save?.damage ?? '');
      let roll: DiceRoll | null = null;
      // Everyone (partly) inside the area makes the saving throw; damage and conditions are applied.
      if (aim.save) {
        const targetIds = inside.map((x) => x.token.id);
        const d = parseDamageText(damage);
        ({ roll } = await store.request('combat:save', {
          attackerId: aim.tokenId,
          targetIds,
          label: aim.label,
          ability: aim.save.ability,
          dc: aim.save.dc,
          damage: d.dice,
          damageBonus: d.bonus,
          damageType: d.type,
          half: aim.save.half,
          ...(aim.breath ? { breath: true } : {}),
          ...(aim.save.condition ? { condition: aim.save.condition, ...(aim.spell ? { lasting: spellLasting(aim.spell) } : {}) } : {}),
          areaId,
          ...(aim.spell?.concentration ? { concentration: aim.label } : {}),
        }));
      } else if (aim.spell?.concentration) {
        await store.request('combat:concentrate', { tokenId: aim.tokenId, spell: aim.label, areaId });
      }
      if (aim.onCast) await aim.onCast();
      cancel();
      return roll;
    } catch (e) {
      setError((e as Error).message);
      return null;
    }
  }

  return { aim, preview, inside, spared, error, tapMap, start, cancel, cast, setSlotLevel: (n: number) => aim && setAim({ ...aim, slotLevel: n }) };
}

/** Choose the spell slot to cast with (higher slots make many spells stronger). */
function SlotPicker({ levels, value, onChange }: { levels: number[]; value: number; onChange: (n: number) => void }) {
  if (levels.length <= 1) return null;
  return (
    <label className="inline-label slot-picker">
      Cast with
      <select value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label="Spell slot level">
        {levels.map((l) => (
          <option key={l} value={l}>
            a level {l} slot
          </option>
        ))}
      </select>
    </label>
  );
}

/** The bar shown while aiming: what is being cast, the slot, and Cast / Cancel. */
export function AimBar({ aimState, character, rules, onRoll }: { aimState: ReturnType<typeof useAim>; character: Character | null; rules: RulesData | null; onRoll?: (r: DiceRoll) => void }) {
  const { unit } = useSettings();
  const { aim, preview, error, inside, spared } = aimState;
  const allies = inside.filter((x) => x.ally);
  // Keep the Cast button in view in a short actions card (again once a spot is picked).
  const barRef = useRef<HTMLDivElement>(null);
  useReveal(barRef, aim ? `${aim.label}:${!!preview}` : null);
  if (!aim) return null;
  const self = fromCaster(aim.spec, aim.rangeFt);
  const levels = freeSlotLevels(character, rules, aim.spellLevel);
  const damage = aim.spell ? spellDiceAt(aim.spell, aim.slotLevel, character?.level ?? 1) : aim.save?.damage;
  return (
    <div className="action-bar spell" data-testid="aim-bar" ref={barRef}>
      <div className="action-bar-title">
        <strong translate={aim.spell ? 'no' : undefined}>{aim.label}</strong>
        <span className="hint">
          {describeArea(aim.spec, (ft) => formatDistance(ft, unit))}
          {damage ? ` · ${damage}` : ''}
          {aim.save ? ` · DC ${aim.save.dc} ${aim.save.ability.toUpperCase()} save` : ''}
          {aim.spell?.concentration ? ' · concentration' : ''}
        </span>
      </div>
      <p className="hint">
        {aim.spec.shape === 'emanation' ? 'It goes with you, centred on you.' : preview ? 'Tap somewhere else to move it, or cast it.' : self ? 'Tap the map to point it.' : `Tap a spot within ${aim.rangeFt === null ? 'range' : formatDistance(aim.rangeFt, unit)} to place it.`}
        {aim.spellLevel > 0 && !aim.via && !levels.length ? ' No spell slots left of this level or higher.' : ''}
      </p>
      {preview && (
        <div className={`area-inside ${allies.length ? 'warn' : ''}`} data-testid="area-inside">
          {inside.length ? (
            <>
              <strong>{inside.length === 1 ? '1 creature inside:' : `${inside.length} creatures inside:`}</strong>{' '}
              {inside.map((x, i) => (
                <span key={x.token.id} className={x.ally ? 'ally' : ''} data-testid={`inside-${x.token.name}`}>
                  {i ? ', ' : ''}
                  {x.ally ? `${x.token.name} (your side)` : x.token.name}
                </span>
              ))}
              {allies.length > 0 && <div className="hint">Careful: the spell hits your own side too.</div>}
            </>
          ) : (
            'Nobody inside yet.'
          )}
          {spared.length > 0 && <div className="hint" data-testid="area-spared">Your side is spared: {spared.map((t) => t.name).join(', ')}.</div>}
        </div>
      )}
      <SlotPicker levels={levels} value={aim.slotLevel} onChange={aimState.setSlotLevel} />
      {error && <p className="error">{error}</p>}
      <div className="button-row">
        <button className="button" onClick={aimState.cancel}>Cancel</button>
        <button className="button primary" disabled={!preview} onClick={() => aimState.cast(character).then((r) => r && onRoll?.(r))} data-testid="cast">
          Cast <span translate={aim.spell ? 'no' : undefined}>{aim.label}</span>
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The action panel
// ---------------------------------------------------------------------------

const GENERIC_RANGES = [30, 60, 120];
const SHAPES: { shape: AreaShape; label: string; size: number }[] = [
  { shape: 'sphere', label: 'Circle', size: 20 },
  { shape: 'cone', label: 'Cone', size: 15 },
  { shape: 'line', label: 'Line', size: 60 },
  { shape: 'cube', label: 'Square', size: 15 },
];

type Selected =
  | { kind: 'move' }
  | { kind: 'weapon'; index: number }
  | { kind: 'spell'; index: string }
  | { kind: 'scroll'; item: number }
  | { kind: 'potion'; item: number }
  | { kind: 'range'; feet: number };

/**
 * What a token can do, as cards: movement, each attack and each spell.
 * Tapping a card shows its range on this screen only; from there it can be
 * shown on the table, or used on a target.
 */
export function ActionPanel({
  store,
  state,
  token,
  character,
  rules,
  aimState,
  canRemoveArea,
  dmTools,
  targeting,
  highlight,
}: {
  store: GameStore;
  state: RoomState;
  token: Token;
  character: Character | null;
  rules: RulesData | null;
  aimState: ReturnType<typeof useAim>;
  canRemoveArea: (a: Area) => boolean;
  /** The DM always gets the general ranges and area shapes, for any token. */
  dmTools?: boolean;
  targeting?: ReturnType<typeof useTargeting>;
  highlight: LocalHighlight;
}) {
  const { unit } = useSettings();
  const [selected, setSelected] = useState<Selected | null>(null);
  // A card picked further down a short actions card: scroll up to what it does and its button.
  const barRef = useRef<HTMLDivElement>(null);
  useReveal(barRef, selected);
  const [slot, setSlot] = useState<number | null>(null);
  const [ritual, setRitual] = useState(false);
  const [resist, setResist] = useState('');
  const [error, setError] = useState<string | null>(null);
  const fmt = (ft: number) => formatDistance(ft, unit);
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));

  const d = character && rules ? derive(character, rules) : null;
  // Speed after what the character carries (the table's encumbrance rule).
  const speed = speedWithLoad(token.speedFt, state.settings.house?.encumbrance, character?.summary.load).speed;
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
  const spellAbility = (index: string): Ability | null => d?.bonusSpells.find((b) => b.index === index)?.ability ?? d?.spellcasting?.ability ?? null;
  const baseSpellDc = (index: string) => {
    const a = spellAbility(index);
    return a && d ? 8 + d.prof + d.mods[a] : 10;
  };
  const spellDc = (index: string) => scrollDc?.dc ?? baseSpellDc(index);
  const baseSpellAttack = (index: string) => {
    const a = spellAbility(index);
    return a && d ? d.prof + d.mods[a] : 0;
  };
  const spellAttack = (index: string) => scrollDc?.attack ?? baseSpellAttack(index);
  const halfOnSave = (text: string) => /half as much damage/i.test(text);
  const shared = state.highlight?.tokenId === token.id ? state.highlight : null;
  const sameAsShared = !!shared && !!highlight.local && shared.kind === highlight.local.kind && shared.feet === highlight.local.feet && shared.label === highlight.local.label;
  const areas = state.areas.filter((a) => canRemoveArea(a));
  const rageNumber = d?.classNumbers.find((n) => n.label === 'Rage damage');
  // Limited uses left (Second Wind, Breath Weapon), from the rules and what's been used.
  const left = (key: string) => {
    const t = d?.trackers.find((x) => x.key === key);
    return t ? { left: Math.max(0, t.max - (character?.autoUsed?.[key] ?? 0)), max: t.max } : null;
  };
  const secondWind = left('second-wind');
  const breathUses = left('breath-weapon');
  const picks = toPickUp(character?.ammoUsed);

  /** Select a card: show its range here (not on the table yet). */
  function select(sel: Selected, h: Highlight | null) {
    setSelected(sel);
    setSlot(null);
    setRitual(false);
    highlight.setLocal(h);
  }
  function close() {
    setSelected(null);
    highlight.setLocal(null);
  }
  function toTable() {
    if (sameAsShared) run(store.request('highlight:set', { highlight: null }));
    else if (highlight.local) run(store.request('highlight:set', { highlight: highlight.local }));
  }

  const weapon = selected?.kind === 'weapon' ? weapons[selected.index] : null;
  const scroll = selected?.kind === 'scroll' ? scrolls.find((x) => x.i === selected.item) ?? null : null;
  const potion = selected?.kind === 'potion' ? potions.find((x) => x.i === selected.item) ?? null : null;
  const spell = selected?.kind === 'spell' ? spells.find((s) => s.index === selected.index) ?? null : scroll?.spell ?? null;
  const slotLevels = spell && !scroll ? freeSlotLevels(character, rules, spell.level) : [];
  const slotLevel = spell ? (scroll ? spell.level : slot ?? slotLevels[0] ?? spell.level) : 0;
  // A ritual takes 10 minutes longer and no slot (not in a fight).
  const asRitual = !!spell && !scroll && spell.ritual && spell.level > 0 && ritual && !state.combat;
  const scrollDc = scroll ? scrollNumbers(scroll.spell.level) : null;
  /** Reading a scroll uses it up. */
  async function useUpScroll(at: number) {
    if (!character || !rules) return;
    const items = character.items.map((x, k) => (k === at ? { ...x, qty: x.qty - 1 } : x)).filter((x) => x.qty > 0);
    await store.request('character:save', { character: withSummary({ ...character, items }, rules) });
  }
  async function drink() {
    if (!potion) return;
    try {
      const r = await store.request('item:use', { tokenId: token.id, item: potion.i, ...(resist ? { resist } : {}) });
      if (r.roll) targeting?.show(r.roll);
      close();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const isMelee = (w: (typeof weapons)[number]) => !w.normalFt || w.reachFt > 0;

  // Spiritual Weapon on the map: on later turns it moves and strikes again as a Bonus Action.
  const weaponToken = token.concentration?.spell === SPIRITUAL_WEAPON ? state.tokens.find((t) => t.summon?.by === token.id && t.summon.spell === SPIRITUAL_WEAPON) : undefined;
  function strikeAgain() {
    if (!weaponToken || !targeting) return;
    const a = spellAbility('spiritual-weapon');
    targeting.start({
      kind: 'weapon', again: true, attackerId: token.id, label: SPIRITUAL_WEAPON, toHit: spellAttack('spiritual-weapon'), damageBonus: a && d ? d.mods[a] : 0,
      dice: spiritualWeaponDice(weaponToken.summon?.slotLevel ?? 2), rangeFt: Math.round(dist(token, weaponToken) * 5) + 25,
    });
  }

  function attackWithWeapon(w: (typeof weapons)[number]) {
    if (!targeting) return;
    if (w.saveAbility && w.dc) {
      aimState.start({ label: w.name, spec: { shape: 'cone', sizeFt: 15 }, rangeFt: 0, tokenId: token.id, spellLevel: 0, save: { ability: w.saveAbility, dc: w.dc, damage: w.damage, half: true }, ...(w.name === 'Breath Weapon' ? { breath: true } : {}) });
      return;
    }
    // Raging: Strength melee attacks deal extra damage.
    const parsed = parseDamageText(w.damage);
    const rage = token.raging && rageNumber && isMelee(w) ? Number(rageNumber.value.replace('+', '')) : 0;
    targeting.start({
      kind: 'attack',
      attackerId: token.id,
      label: w.name,
      toHit: w.toHit,
      damage: rage ? `${parsed.dice.map((x) => `${x.count}d${x.sides}`).join('+')}${signed(parsed.bonus + rage)} ${parsed.type}` : w.damage,
      rangeFt: w.normalFt ?? w.reachFt,
      longFt: w.longFt,
      melee: isMelee(w),
      sneak: d?.classNumbers.find((n) => n.label === 'Sneak Attack')?.value,
      ...('bonusAction' in w ? { bonusAction: true } : {}),
      ...('nick' in w ? { nick: true } : {}),
      ...(w.weapon ? { weapon: w.weapon } : {}),
      ...(w.mastery ? { mastery: w.mastery, ...(w.cleaveDamage ? { cleaveDamage: w.cleaveDamage } : {}) } : {}),
    });
  }

  async function castSpell(s: RulesSpell) {
    // No slot left: say so now, before aiming (the DM's own characters may cast anyway).
    if (s.level > 0 && !scroll && !asRitual && !dmTools && character && !slotLevels.length) {
      setError(`No level ${s.level} spell slot left (or higher).`);
      return;
    }
    const conc = s.concentration ? s.name : undefined;
    // A new concentration spell ends the old one: ask first. (Moving Hunter's Mark from a fallen creature isn't a new casting.)
    const markGone = (() => {
      const m = token.buffs?.find((b) => b.spell === s.name && b.mark)?.mark;
      const was = m && state.tokens.find((t) => t.id === m.targetId);
      return !!m && token.concentration?.spell === s.name && (!was || ((was.characterId ? state.characters.find((c) => c.id === was.characterId)?.hp : was.stats?.hp)?.current ?? 1) <= 0);
    })();
    const question = conc && !markGone ? concentrationQuestion(token.concentration?.spell, s.name) : null;
    if (question && !confirm(question)) return;
    const damage = spellDiceAt(s, slotLevel, character?.level ?? 1);
    const fromScroll = scroll;
    // The server checks the action the spell takes, and spends the slot (not for scrolls and rituals).
    const cast: SpellCast = { spell: s.index, slotLevel: s.level ? slotLevel : 0, ...(fromScroll ? { via: 'scroll' as const } : asRitual ? { via: 'ritual' as const } : {}) };
    const spellDc = (index: string) => scrollDc?.dc ?? baseSpellDc(index);
    const spellAttack = (index: string) => scrollDc?.attack ?? baseSpellAttack(index);
    if (s.area) {
      aimState.start({
        label: s.name,
        spec: { shape: s.area.shape, sizeFt: s.area.size, widthFt: s.area.width },
        rangeFt: s.rangeFt,
        tokenId: token.id,
        spell: s,
        spellLevel: s.level,
        slotLevel,
        ...(cast.via ? { via: cast.via } : {}),
        ...(fromScroll ? { onCast: () => useUpScroll(fromScroll.i) } : {}),
        ...(s.save ? { save: { ability: s.save, dc: spellDc(s.index), damage: s.damage ?? '', half: halfOnSave(s.description), ...(s.condition ? { condition: s.condition } : {}) } } : {}),
      });
      return;
    }
    if (!targeting) return;
    const onCast = async () => {
      if (fromScroll) await useUpScroll(fromScroll.i);
    };
    // Misty Step: tap where to appear.
    if (TELEPORTS[s.index]) {
      targeting.start({ kind: 'teleport', attackerId: token.id, label: s.name, rangeFt: TELEPORTS[s.index], cast, onDone: onCast });
      return;
    }
    // Magic Missile: darts that always hit.
    if (s.index === 'magic-missile') {
      targeting.start({ kind: 'missile', attackerId: token.id, label: s.name, darts: missileDarts(slotLevel), rangeFt: s.rangeFt ?? 120, cast, onDone: onCast });
      return;
    }
    // Spiritual Weapon: it appears within 60 ft next to a creature and strikes it.
    if (s.index === 'spiritual-weapon') {
      const a = spellAbility(s.index);
      targeting.start({ kind: 'weapon', attackerId: token.id, label: s.name, toHit: spellAttack(s.index), damageBonus: a && d ? d.mods[a] : 0, dice: spiritualWeaponDice(slotLevel), rangeFt: (s.rangeFt ?? 60) + 5, cast, onDone: onCast });
      return;
    }
    const revival = REVIVALS[s.index];
    if (revival) {
      targeting.start({ kind: 'revive', attackerId: token.id, label: s.name, spell: s.index, text: `${revival.text}${revival.cost ? ` · uses ${revival.cost}` : ''}`, rangeFt: revival.rangeFt, cast, onDone: onCast });
      return;
    }
    const fx = SPELL_EFFECTS[s.index];
    if (fx) {
      const extra = Math.max(0, slotLevel - s.level);
      targeting.start({ kind: 'buff', attackerId: token.id, label: s.name, spell: s.index, max: fx.targets + (fx.perSlot ?? 0) * extra, slotLevel, text: fx.text, rangeFt: fx.rangeFt, cast, onDone: onCast });
      return;
    }
    if (s.healing) {
      targeting.start({ kind: 'heal', attackerId: token.id, label: s.name, dice: spellDiceAt(s, slotLevel, character?.level ?? 1, 'healing'), bonus: spellAbility(s.index) && d ? d.mods[spellAbility(s.index)!] : 0, rangeFt: s.rangeFt ?? 5, cast, onDone: onCast });
    } else if (s.attack && s.damage) {
      const rays = attackRollsOf(s.index, slotLevel, character?.level ?? 1);
      targeting.start({ kind: 'attack', attackerId: token.id, label: s.name, toHit: spellAttack(s.index), damage, rangeFt: s.rangeFt ?? 5, melee: s.attack === 'melee', concentration: conc, cast, onDone: onCast, ...(rays > 1 ? { rays } : {}) });
    } else if (s.save) {
      targeting.start({
        kind: 'save', attackerId: token.id, label: s.name, ability: s.save, dc: spellDc(s.index), damage, half: halfOnSave(s.description), rangeFt: s.rangeFt ?? 5,
        condition: s.condition, concentration: conc, cast, onDone: onCast, ...(s.condition ? { lasting: spellLasting(s) } : {}),
      });
    } else {
      // Spells without a roll: the action, the slot and concentration.
      try {
        if (conc) await store.request('combat:concentrate', { tokenId: token.id, spell: conc, cast });
        else await store.request('combat:cast', { tokenId: token.id, cast });
        await onCast();
        close();
      } catch (e) {
        setError((e as Error).message);
      }
    }
  }

  return (
    <div className="actions" data-testid="actions">
      {/* ---------- what's selected, and what to do with it ---------- */}
      {selected && (
        <div ref={barRef} className={`action-bar ${selected.kind === 'spell' || selected.kind === 'scroll' || selected.kind === 'potion' ? 'spell' : selected.kind === 'move' ? 'move' : 'range'}`} data-testid="action-bar">
          <div className="action-bar-title">
            <strong translate={spell ? 'no' : undefined}>
              {selected.kind === 'move' ? `Movement ${fmt(speed)}` : weapon ? weapon.name : potion ? potion.it.name : spell ? `${spell.name}${scroll ? ' (scroll)' : ''}` : `Range ${fmt((selected as { feet: number }).feet)}`}
            </strong>
            <span className="hint">
              {weapon && `${weapon.save ?? `${signed(weapon.toHit)} to hit`} · ${weapon.damage} · ${weapon.range}`}
              {weapon?.ammo && !!weapon.ammo.left && ` · ${ammoText(weapon.ammo.left, weapon.ammo)}`}
              {weapon && 'how' in weapon && ` · ${'nick' in weapon ? 'part of your Attack action (Nick)' : 'takes your Bonus Action'}`}
              {spell &&
                [
                  spell.level ? `level ${spell.level}` : 'cantrip',
                  formatRange(spell.range, unit),
                  spellDiceAt(spell, slotLevel, character?.level ?? 1) || spellDiceAt(spell, slotLevel, character?.level ?? 1, 'healing'),
                  spell.save ? `DC ${spellDc(spell.index)} ${spell.save.toUpperCase()}` : spell.attack ? `+${spellAttack(spell.index)} to hit` : '',
                  spell.concentration ? 'concentration' : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              {selected.kind === 'move' && 'Shown on your screen.'}
              {potion && potion.magic?.text}
              {scroll && ' · the scroll crumbles after'}
            </span>
          </div>
          {spell && spell.level > 0 && !scroll && !asRitual && <SlotPicker levels={slotLevels} value={slotLevel} onChange={setSlot} />}
          {spell && spell.level > 0 && !scroll && !asRitual && !dmTools && character && !slotLevels.length && (
            <p className="hint" data-testid="no-slot">{spell.ritual && !state.combat ? `No level ${spell.level} spell slot left (or higher): you can cast it as a ritual. A rest brings slots back.` : `No level ${spell.level} spell slot left (or higher). A rest brings slots back.`}</p>
          )}
          {spell && !scroll && spell.ritual && spell.level > 0 && (
            <label className="inline-label" title={state.combat ? 'Not during a fight: a ritual takes 10 minutes longer.' : ''}>
              <input type="checkbox" checked={asRitual} disabled={!!state.combat} onChange={(e) => setRitual(e.target.checked)} data-testid="as-ritual" />
              As a ritual (10 minutes longer, no spell slot)
            </label>
          )}
          {spell && SUMMONINGS[spell.index] && (
            <SummonPicker
              store={store}
              token={token}
              spell={spell.index}
              slotLevel={slotLevel}
              concentration={spell.concentration ? spell.name : undefined}
              cast={{ spell: spell.index, slotLevel: spell.level ? slotLevel : 0, ...(scroll ? { via: 'scroll' as const } : asRitual ? { via: 'ritual' as const } : {}) }}
              onCast={async () => {
                if (scroll) await useUpScroll(scroll.i);
              }}
              onDone={close}
            />
          )}
          {potion?.magic?.potion?.resist && (
            <label className="inline-label">
              Protects from
              <select value={resist} onChange={(e) => setResist(e.target.value)} aria-label="Damage type">
                <option value="">choose…</option>
                {DAMAGE_TYPES.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </label>
          )}
          {error && <p className="error">{error}</p>}
          <div className="button-row">
            <button className="button" onClick={close}>Close</button>
            {highlight.local && (
              <button className={`button ${sameAsShared ? 'on' : ''}`} onClick={toTable} data-testid="show-table">
                {sameAsShared ? 'Hide from the table' : 'Show the table'}
              </button>
            )}
            {weapon && targeting && (dmTools || weapon.ammo?.left !== 0) && (
              <button className="button primary" onClick={() => attackWithWeapon(weapon)} data-testid="use-action">
                {weapon.save ? 'Aim' : 'Attack a target'}
              </button>
            )}
            {potion && (
              <>
                {targeting && (
                  <button className="button" onClick={() => { targeting.start({ kind: 'potion', attackerId: token.id, label: potion.it.name, item: potion.i, rangeFt: 5, ...(resist ? { resist } : {}) }); close(); }} data-testid="give-potion">
                    Give to someone
                  </button>
                )}
                <button className="button primary" onClick={drink} data-testid="drink">
                  Drink
                </button>
              </>
            )}
            {spell && (spell.area || targeting) && !SUMMONINGS[spell.index] && (
              <button className="button primary" onClick={() => castSpell(spell)} data-testid="use-action">
                {spell.area ? 'Aim' : spell.healing ? 'Heal someone' : spell.attack || spell.save ? 'Choose a target' : 'Cast'}
              </button>
            )}
          </div>
          {/* (last, in the button's place: a short actions card scrolls to its end) */}
          {weapon?.ammo && !weapon.ammo.left && <p className="hint" data-testid="no-ammo">{noAmmoText(weapon.ammo)}</p>}
        </div>
      )}

      {/* After a fight: half the arrows used in it can be found again. */}
      {character && !state.combat && picks.length > 0 && character.hp.current > 0 && (
        <div className="nearby-bar">
          <button className="chip on" onClick={() => run(store.request('ammo:pickup', { characterId: character.id }))} data-testid="pick-up-ammo">
            {`Pick up ${picks.map((x) => ammoText(x.qty, x.kind)).join(', ')} (1 minute)`}
          </button>
        </div>
      )}

      {/* ---------- the cards ---------- */}
      <div className="card-grid">
        <button
          className={`action-card move ${selected?.kind === 'move' ? 'on' : ''}`}
          onClick={() => select({ kind: 'move' }, { tokenId: token.id, kind: 'move', feet: speed })}
          data-testid="card-move"
        >
          <strong>Movement</strong>
          {/* feet first, and the squares to count on the map */}
          <span>
            {fmt(speed)} · {squaresText(speed)}
          </span>
        </button>
        {d?.classNumbers.some((n) => n.label === 'Rage damage') && (
          <button className={`action-card rage ${token.raging ? 'on' : ''}`} onClick={() => run(store.request('combat:rage', { tokenId: token.id, on: !token.raging }))}>
            <strong>{token.raging ? 'Raging' : 'Rage'}</strong>
            <span>{token.raging ? 'tap to end' : `${rageNumber?.value} damage, resist B/P/S`}</span>
          </button>
        )}
        {secondWind && (
          <button
            className="action-card heal"
            disabled={secondWind.left <= 0}
            onClick={() => store.request('combat:second-wind', { tokenId: token.id }).then((r) => { setError(null); targeting?.show(r.roll); }, (e: Error) => setError(e.message))}
            data-testid="card-second-wind"
          >
            <strong>Second Wind</strong>
            <span>1d10 + {d?.levels.find((x) => x.classIndex === 'fighter')?.level ?? 1} HP</span>
            <span className="hint">{secondWind.left}/{secondWind.max} left · bonus action</span>
          </button>
        )}
      </div>

      {weapons.length > 0 && (
        <>
          <h4 className="section-label">Attacks</h4>
          <div className="card-grid">
            {weapons.map((w, i) => (
              <button
                key={i}
                className={`action-card range ${selected?.kind === 'weapon' && selected.index === i ? 'on' : ''}`}
                onClick={() => select({ kind: 'weapon', index: i }, { tokenId: token.id, kind: 'range', feet: w.normalFt ?? w.reachFt, label: w.name, ...(w.longFt ? { longFeet: w.longFt } : {}) })}
                data-testid={`card-${w.name}`}
              >
                <strong>{w.name}</strong>
                <span>
                  {w.save ? w.save : signed(w.toHit)} · {w.damage}
                </span>
                <span className="hint">
                  {w.longFt ? `${fmt(w.normalFt!)}/${fmt(w.longFt)}` : fmt(w.reachFt)}
                  {'how' in w ? ` · ${w.how}` : w.mastery ? ` · ${MASTERY_TEXT[w.mastery].name}` : ''}
                  {w.ammo ? ` · ${w.ammo.left ? ammoText(w.ammo.left, w.ammo) : `no ${w.ammo.many}`}` : ''}
                  {w.name === 'Breath Weapon' && breathUses ? ` · ${breathUses.left}/${breathUses.max} left` : ''}
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      {spells.length > 0 && (
        <>
          <h4 className="section-label">Spells</h4>
          <div className="card-grid">
            {weaponToken && targeting && (
              <button className="action-card spell on" onClick={strikeAgain} data-testid="card-weapon-again">
                <strong>{SPIRITUAL_WEAPON}</strong>
                <span>move 20 ft and strike</span>
                <span className="hint">bonus action</span>
              </button>
            )}
            {spells.map((s) => (
              <button
                key={s.index}
                className={`action-card spell ${selected?.kind === 'spell' && selected.index === s.index ? 'on' : ''}`}
                onClick={() => select({ kind: 'spell', index: s.index }, s.rangeFt ? { tokenId: token.id, kind: 'spell', feet: s.rangeFt, label: s.name } : null)}
                data-testid={`card-${s.name}`}
              >
                <strong translate="no">{s.name}</strong>
                <span>
                  {s.area
                    ? describeArea({ shape: s.area.shape, sizeFt: s.area.size, widthFt: s.area.width }, fmt)
                    : s.rangeFt === 5
                      ? 'touch'
                      : s.rangeFt
                        ? fmt(s.rangeFt)
                        : s.range.toLowerCase()}
                </span>
                <span className="hint">
                  {s.level ? `level ${s.level}` : 'cantrip'}
                  {s.concentration ? ' · conc.' : ''}
                  {s.ritual && s.level > 0 ? ' · ritual' : ''}
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      {(potions.length > 0 || scrolls.length > 0) && (
        <>
          <h4 className="section-label">Potions and scrolls</h4>
          <div className="card-grid">
            {potions.map((x) => (
              <button
                key={x.i}
                className={`action-card spell ${selected?.kind === 'potion' && selected.item === x.i ? 'on' : ''}`}
                onClick={() => select({ kind: 'potion', item: x.i }, null)}
                data-testid={`card-${x.it.name}`}
              >
                <strong>{x.it.name.replace(/^Potion of /, '')}</strong>
                <span>{x.magic?.potion?.heal ? `heals ${x.magic.potion.heal}` : 'potion'}</span>
                <span className="hint">{x.it.qty > 1 ? `${x.it.qty} left · ` : ''}bonus action</span>
              </button>
            ))}
            {scrolls.map((x) => (
              <button
                key={x.i}
                className={`action-card spell ${selected?.kind === 'scroll' && selected.item === x.i ? 'on' : ''}`}
                onClick={() => select({ kind: 'scroll', item: x.i }, x.spell.rangeFt ? { tokenId: token.id, kind: 'spell', feet: x.spell.rangeFt, label: x.spell.name } : null)}
                data-testid={`card-scroll-${x.spell.name}`}
              >
                <strong translate="no">{x.spell.name}</strong>
                <span>scroll · DC {scrollNumbers(x.spell.level).dc}</span>
                <span className="hint">{x.it.qty > 1 ? `${x.it.qty} left · ` : ''}{x.spell.level ? `level ${x.spell.level}` : 'cantrip'}</span>
              </button>
            ))}
          </div>
        </>
      )}

      <OtherActions store={store} state={state} token={token} targeting={targeting} onRoll={targeting?.show} />

      {(!character || dmTools) && (
        <>
          <h4 className="section-label">Ranges and areas</h4>
          <div className="card-grid">
            {[5, ...GENERIC_RANGES].map((ft) => (
              <button
                key={ft}
                className={`action-card range ${selected?.kind === 'range' && selected.feet === ft ? 'on' : ''}`}
                onClick={() => select({ kind: 'range', feet: ft }, { tokenId: token.id, kind: 'range', feet: ft })}
              >
                <strong>{ft === 5 ? 'Reach' : 'Range'}</strong>
                <span>{fmt(ft)}</span>
              </button>
            ))}
            {SHAPES.map((sh) => (
              <button
                key={sh.shape}
                className={`action-card spell ${aimState.aim?.label === sh.label ? 'on' : ''}`}
                onClick={() => aimState.start({ label: sh.label, spec: { shape: sh.shape, sizeFt: sh.size }, rangeFt: sh.shape === 'sphere' ? 120 : 0, tokenId: token.id, spellLevel: 0 })}
              >
                <strong>{sh.label}</strong>
                <span>{fmt(sh.size)}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {(areas.length > 0 || token.concentration) && (
        <>
          <h4 className="section-label">On the map</h4>
          {token.concentration && (
            <div className="row concentration-row">
              <span className="grow">
                Concentrating on <strong translate="no">{token.concentration.spell}</strong> <HelpButton term="concentration" />
              </span>
              <button className="button small" onClick={() => run(store.request('combat:concentrate', { tokenId: token.id, spell: null }))}>
                Stop
              </button>
            </div>
          )}
          <div className="card-grid">
            {areas.map((a) => (
              <button
                key={a.id}
                className="action-card spell on"
                onClick={() => run(store.request('area:remove', { areaId: a.id }))}
                aria-label={`Remove ${a.label}`}
              >
                <strong>{a.label}</strong>
                <span>tap to remove</span>
              </button>
            ))}
          </div>
        </>
      )}
      {!selected && error && <p className="error">{error}</p>}
    </div>
  );
}

/** How long a spell's condition lasts, and whether the target repeats the save each turn. */
function spellLasting(s: RulesSpell) {
  const rounds = durationRounds(s.duration);
  return { ...(rounds ? { rounds } : {}), repeatSave: !!LASTING[s.index]?.repeatSave || /repeats? the sav(e|ing throw) at the end of each of its turns/i.test(s.description) };
}
