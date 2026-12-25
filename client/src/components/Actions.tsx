import { useMemo, useRef, useState } from 'react';
import { useReveal } from './reveal.ts';
import { SUMMONINGS } from '../../../shared/effects.ts';
import { SummonPicker } from './SummonPicker.tsx';
import { OtherActions } from './OtherActions.tsx';
import { HelpButton } from './RulesHelp.tsx';
import { useSight } from './FogLayer.tsx';
import { kindName, several } from '../../../shared/groups.ts';
import type { Area, DiceRoll, Highlight, RoomState, SpellCast, Token } from '../../../shared/protocol.ts';
import { Icon } from './Icon.tsx';
import { spareSpot } from '../../../shared/aim.ts';
import { areaSquares, describeArea, dist, fromCaster, inAreaSquares, inRange, type AreaSpec, type Point } from '../../../shared/geometry.ts';
import { spanOf, squaresText } from '../../../shared/grid.ts';
import { signed, spellDiceAt, durationRounds, type Ability, type AreaShape, type Character, type RulesData, type RulesSpell } from '../../../shared/rules.ts';
import { parseDamageText, type useTargeting } from './Combat.tsx';
import { freeSlotLevels, kitOf, spellLasting, type Use } from './kit.ts';
import type { GameStore } from '../game.ts';
import { formatDistance, formatRange, useSettings } from '../settings.ts';
import type { AreaPreview } from './MapBoard.tsx';
import { DAMAGE_TYPES } from '../../../shared/homebrew.ts';
import { scrollNumbers, speedWithLoad } from '../../../shared/magic.ts';
import { PULSING, SPIRITUAL_WEAPON, sameSide } from '../../../shared/spells.ts';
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

/** What starts an aim: the spot comes from the map. */
export type AimStart = Omit<Aim, 'target' | 'slotLevel'> & { slotLevel?: number };

/** Where an area really goes when this spot is meant: a ball on a corner where four squares meet, a cube along the squares. */
function onGrid({ spec, rangeFt }: Pick<AimStart, 'spec' | 'rangeFt'>, p: Point): Point {
  if (spec.shape === 'sphere' || spec.shape === 'cylinder') return { x: Math.round(p.x), y: Math.round(p.y) };
  if (spec.shape === 'cube' && !fromCaster(spec, rangeFt)) {
    const half = Math.max(1, Math.round(spec.sizeFt / 5)) / 2;
    return { x: Math.round(p.x - half) + half, y: Math.round(p.y - half) + half };
  }
  return { x: Math.round(p.x * 4) / 4, y: Math.round(p.y * 4) / 4 };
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
          damage: (aim.spell ? spellDiceAt(aim.spell, aim.slotLevel, 1) : aim.save?.damage) || undefined,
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

  // Its own side is in it: is there a spot close by that spares them?
  const friends = inside.filter((x) => x.ally).map((x) => x.token);
  const better = useMemo(() => {
    if (!friends.length || !aim?.target || !token) return null;
    // (all of the side has to stay out, not just the ones in it now)
    const own = fromCaster(aim.spec, aim.rangeFt);
    const around = state.tokens.filter((t) => seen(t) && !t.conditions?.includes('dead') && dist(t, aim.target!) < 40);
    return spareSpot(aim.spec, token, aim.target, aim.rangeFt, spanOf(token) || 1, around.filter((t) => isAlly(token, t) && (t.id !== token.id || !own)), around.filter((t) => !isAlly(token, t)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [squares, state.tokens]);

  function tapMap(tapped: Point) {
    if (!aim || !token) return;
    const at = onGrid(aim, tapped);
    // (dragged, but still over the same squares)
    if (aim.target && dist(aim.target, at) < 0.01) return;
    const self = fromCaster(aim.spec, aim.rangeFt);
    if (!self && aim.rangeFt !== null && !inRange(token, at, aim.rangeFt) && dist(token, at) > 0.5) {
      setError('That is out of range.');
      return;
    }
    if (self && dist(token, at) < 0.2) return;
    setError(null);
    setAim({ ...aim, target: at });
  }

  /** Starts aiming; the spot comes from the map (or `at`: it was tapped before the spell was chosen). */
  function start(next: AimStart, at?: Point) {
    setError(null);
    // An area around the caster (Spirit Guardians) is already where it goes: no tap needed.
    const caster = state.tokens.find((t) => t.id === next.tokenId);
    const target = next.spec.shape === 'emanation' && caster ? { x: caster.x, y: caster.y } : at ? onGrid(next, at) : null;
    setAim({ ...next, slotLevel: next.slotLevel ?? next.spellLevel, target });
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
      const { damage: _, ...where } = preview;
      if (keep) areaId = (await store.request('area:add', { area: { ...where, ...(rounds ? { rounds } : {}) }, ...(spellCast ? { cast: spellCast } : {}) })).id;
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

  return { aim, preview, squares, inside, spared, better, error, tapMap, start, cancel, cast, setSlotLevel: (n: number) => aim && setAim({ ...aim, slotLevel: n }) };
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
  const { aim, preview, error, inside, spared, better } = aimState;
  const allies = inside.filter((x) => x.ally);
  const foes = inside.length - allies.length;
  const chips: { first: Token; ally: boolean; count: number }[] = allies.map((x) => ({ first: x.token, ally: true, count: 1 }));
  for (const { token } of inside.filter((x) => !x.ally)) {
    const same = chips.find((c) => !c.ally && kindName(c.first.name) === kindName(token.name));
    if (same) same.count += 1;
    else chips.push({ first: token, ally: false, count: 1 });
  }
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
      <p className={`hint ${preview ? 'placed' : ''}`}>
        {aim.spec.shape === 'emanation' ? 'It goes with you, centred on you.' : preview ? self ? 'Drag it round to point it, then cast it.' : 'Drag it to move it, then cast it.' : self ? 'Tap the map to point it.' : `Tap a spot within ${aim.rangeFt === null ? 'range' : formatDistance(aim.rangeFt, unit)} to place it.`}
        {aim.spellLevel > 0 && !aim.via && !levels.length ? ' No spell slots left of this level or higher.' : ''}
      </p>
      {preview && (
        <div className={`area-inside ${allies.length ? 'warn' : ''}`} data-testid="area-inside">
          {inside.length ? (
            <div className="inside-chips">
              {/* (your own side each by name, enemies of one kind together) */}
              {chips.map(({ first, ally, count }) => (
                <span key={first.id} className={ally ? 'ally' : ''} data-testid={`inside-${first.name}`}>
                  {ally && <Icon name="warning" size={14} />}
                  <span translate="no">{count > 1 ? several(first.name) : first.name}</span>
                  {count > 1 && <b>{count}</b>}
                  {ally && <small>your side</small>}
                </span>
              ))}
            </div>
          ) : (
            'Nobody inside yet.'
          )}
          {allies.length > 0 && (
            <p className="inside-warning" data-testid="area-warning">
              <strong>Your own side is in it too.</strong>{' '}
              {better && <span>{better.move === 'turn' ? 'Turn it a little and they are safe.' : `Move it ${formatDistance(better.move.ft, unit)} ${better.move.way} and they are safe.`}</span>}{' '}
              {better && better.foes < foes && <span>{`Then ${better.foes} of the ${foes} enemies stay in it.`}</span>}
            </p>
          )}
          {spared.length > 0 && <div className="hint" data-testid="area-spared">Your side is spared: {spared.map((t) => t.name).join(', ')}.</div>}
        </div>
      )}
      <SlotPicker levels={levels} value={aim.slotLevel} onChange={aimState.setSlotLevel} />
      {error && <p className="error">{error}</p>}
      <div className="button-row aim-buttons">
        <button className="button" onClick={aimState.cancel}>Cancel</button>
        {better && (
          <button className="button primary" onClick={() => aimState.tapMap(better.target)} data-testid="move-area">
            Move it for me
          </button>
        )}
        <button className={`button ${better ? '' : 'primary'}`} disabled={!preview} onClick={() => aimState.cast(character).then((r) => r && onRoll?.(r))} data-testid="cast">
          {allies.length ? 'Cast anyway' : <>Cast <span translate={aim.spell ? 'no' : undefined}>{aim.label}</span></>}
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

  const kit = kitOf(store, state, token, character, rules);
  const { d, weapons, spells, potions, scrolls, rageNumber } = kit;
  // Speed after what the character carries (the table's encumbrance rule).
  const speed = speedWithLoad(token.speedFt, state.settings.house?.encumbrance, character?.summary.load).speed;
  const shared = state.highlight?.tokenId === token.id ? state.highlight : null;
  const sameAsShared = !!shared && !!highlight.local && shared.kind === highlight.local.kind && shared.feet === highlight.local.feet && shared.label === highlight.local.label;
  const areas = state.areas.filter((a) => canRemoveArea(a));
  const secondWind = kit.left('second-wind');
  const breathUses = kit.left('breath-weapon');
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
  /** Starts using something: aimed as an area, or at a creature. */
  async function start(use: Use) {
    if ('aim' in use) return aimState.start(use.aim);
    if ('pending' in use) return targeting?.start(use.pending);
    try {
      await castPlain(store, token.id, use);
      close();
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function castSpell(s: RulesSpell) {
    // No slot left: say so now, before aiming (the DM's own characters may cast anyway).
    if (s.level > 0 && !scroll && !asRitual && !dmTools && character && !slotLevels.length) {
      setError(`No level ${s.level} spell slot left (or higher).`);
      return;
    }
    const question = kit.endsConcentration(s);
    if (question && !confirm(question)) return;
    void start(kit.useSpell(s, { slotLevel, scroll, ritual: asRitual }));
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
                  spell.save ? `DC ${kit.spellNumbers(spell, scroll).dc} ${spell.save.toUpperCase()}` : spell.attack ? `+${kit.spellNumbers(spell, scroll).attack} to hit` : '',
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
                if (scroll) await kit.useUpScroll(scroll.i);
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
              <button className="button primary" onClick={() => void start(kit.useWeapon(weapon))} data-testid="use-action">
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
            {kit.strikeAgain && targeting && (
              <button className="action-card spell on" onClick={() => void start(kit.strikeAgain!)} data-testid="card-weapon-again">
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

/** A spell without a roll: the action it takes, the slot, and concentration. */
export async function castPlain(store: GameStore, tokenId: string, use: Extract<Use, { cast: SpellCast }>) {
  if (use.concentration) await store.request('combat:concentrate', { tokenId, spell: use.concentration, cast: use.cast });
  else await store.request('combat:cast', { tokenId, cast: use.cast });
  await use.onCast();
}
