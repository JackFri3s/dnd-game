// A player's turn on the phone: tap who (an enemy, a friend, yourself) or where on the map, and
// the sheet shows only what works there, best first. What can't be used now is greyed, with the
// reason. Everything else a character can do stays one tap away ("All my actions and spells").
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SPELL_EFFECTS, SUMMONINGS } from '../../../shared/effects.ts';
import { describeArea, fromCaster, type Point } from '../../../shared/geometry.ts';
import { feetBetween, spanOf, squaresBetween, type Step } from '../../../shared/grid.ts';
import { foeBeside, planMove, reachable } from '../../../shared/movement.ts';
import { averageOf, bestMoves, rankMoves, warningOf, type Aimed, type Move, type Situation } from '../../../shared/options.ts';
import type { DiceRoll, RoomState, Token } from '../../../shared/protocol.ts';
import { ABILITY_NAMES, classLevels, signed, type Character, type RulesData, type RulesSpell } from '../../../shared/rules.ts';
import { ONLY_ON, sameSide } from '../../../shared/spells.ts';
import { attacksPerAction, castingCost } from '../../../shared/turns.ts';
import { downState } from '../down.ts';
import type { GameStore } from '../game.ts';
import { formatDistance, useSettings } from '../settings.ts';
import { castPlain, type useAim } from './Actions.tsx';
import { moveLeft } from './fight.ts';
import { TurnOptions } from './CombatBar.tsx';
import { type Pending, type useTargeting } from './targeting.ts';
import { combatInfo, hpOfToken, isHurt } from './fight.ts';
import { useSight } from './FogLayer.tsx';
import { Icon } from './Icon.tsx';
import { SomethingElse } from './Attempts.tsx';
import { TokenFace } from './TokenFace.tsx';
import { kitOf, type Kit, type KitWeapon, type Use } from './kit.ts';

/** What the player tapped: someone, a spot on the ground, several creatures close together, or "All my actions and spells". */
export type Pick = { kind: 'token'; id: string } | { kind: 'ground'; at: Step } | { kind: 'crowd'; ids: string[]; at: Point } | { kind: 'all' };

/** How hurt a creature looks, as the players may know it. */
function lookOf(state: RoomState, t: Token): NonNullable<Situation['target']>['state'] {
  const down = downState(t, state);
  if (down) return down === 'out' ? 'dead' : down;
  const hp = hpOfToken(state, t);
  if (isHurt(state, t)) return 'bloodied';
  return hp && hp.current < hp.max ? 'hurt' : 'up';
}

/** How it looks, in a word everyone at the table may know. */
const LOOK_WORDS: Partial<Record<ReturnType<typeof lookOf>, string>> = { bloodied: 'Bloodied', dying: 'Dying', stable: 'Stable', dead: 'Dead' };

/** A move with what its card says and what it does. */
interface FightMove extends Move {
  line: string;
  /** The same in plain words, for someone new: what happens, how far, about how much. */
  plain?: string;
  /** What it costs, on the card's right: "Attack", "Cast", or the spell slot ("2nd"). */
  price: string;
  look: 'range' | 'spell' | 'heal';
  /** Null: the player thought better of it. */
  use?: (aimed: Aimed) => Use | null;
  /** Something without a target: done at once. */
  run?: () => Promise<DiceRoll | null | void>;
}

const slotName = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;
/** Reaction spells the game offers by itself. */
const ASKED = ['shield', 'counterspell'];
/** The chance to hit someone in middling armour, for the order of the list only. */
const hitChance = (toHit: number) => Math.max(0.05, Math.min(0.95, (toHit + 7) / 20));

/** What a weapon does, for someone who doesn't know the dice yet. */
function plainWeapon(w: KitWeapon, n: number, fmt: (ft: number) => string): string {
  if (w.saveAbility) return `Hits everyone in front of you, about ${n} damage`;
  if ('nick' in w || 'bonusAction' in w) return `One more quick strike, about ${n} damage`;
  if (w.ammo) return `${w.ammo.many === 'arrows' ? 'Shoot an arrow' : 'Shoot'}, up to ${fmt(w.normalFt ?? w.reachFt)}, about ${n} damage`;
  if (w.normalFt) return `Strike, or throw it up to ${fmt(w.normalFt)}, about ${n} damage`;
  return `Strike someone within ${fmt(w.reachFt)}, about ${n} damage`;
}

function weaponMove(kit: Kit, w: KitWeapon, fmt: (ft: number) => string): FightMove {
  const breath = w.name === 'Breath Weapon' ? kit.left('breath-weapon') : null;
  const damage = kit.damageOf(w);
  return {
    id: `weapon-${w.name}`,
    name: w.name,
    on: w.saveAbility ? ['enemy', 'ground'] : ['enemy'],
    cost: 'nick' in w ? 'nick' : 'bonusAction' in w ? 'offhand' : 'attack',
    rangeFt: w.saveAbility ? 15 : (w.longFt ?? w.normalFt ?? w.reachFt),
    ...(w.longFt && w.normalFt ? { normalFt: w.normalFt } : {}),
    ...(w.normalFt ? { shootsPast: w.reachFt || 0 } : {}),
    worth: averageOf(damage) * (w.saveAbility ? 0.8 : hitChance(w.toHit)) || 0.5,
    ...(w.ammo && !w.ammo.left ? { gone: `No ${w.ammo.many} left` } : {}),
    ...(breath && !breath.left ? { gone: 'No uses left until a Long Rest' } : {}),
    line: w.saveAbility ? `${damage} · ${w.save}` : `${signed(w.toHit)} to hit · ${damage}`,
    plain: plainWeapon(w, Math.round(averageOf(damage)), fmt),
    price: 'nick' in w ? 'Extra' : 'bonusAction' in w ? 'Bonus' : 'Attack',
    look: 'range',
    use: () => kit.useWeapon(w),
  };
}

function spellMove(kit: Kit, s: RulesSpell, minSlot: number, fmt: (ft: number) => string, scroll?: Kit['scrolls'][number]): FightMove {
  const free = scroll || !s.level ? [] : kit.freeSlots(s.level);
  // The smallest slot that will do, or the one picked at the top of the sheet.
  const slotLevel = free.find((n) => n >= minSlot) ?? free[free.length - 1] ?? s.level;
  const u = kit.useSpell(s, { slotLevel, scroll });
  const p = 'pending' in u ? u.pending : null;
  let on: Aimed[] = s.rangeFt === 0 ? ['self'] : ['friend', 'self'];
  let line = s.level ? `Level ${s.level} spell` : 'Cantrip';
  let plain: string | undefined;
  const about = (text: string) => Math.round(averageOf(text));
  let worth = 1;
  let rangeFt = s.rangeFt === 0 ? null : s.rangeFt;
  let extra: Partial<FightMove> = {};
  if ('aim' in u) {
    const around = u.aim.spec.shape === 'emanation';
    on = around ? ['self', 'enemy', 'ground'] : ['enemy', 'ground'];
    if (fromCaster(u.aim.spec, u.aim.rangeFt)) rangeFt = u.aim.spec.sizeFt;
    const damage = p ? '' : (kit.dice(s, slotLevel) ?? '');
    line = [describeArea(u.aim.spec, fmt), damage || s.condition, u.aim.save ? `${ABILITY_NAMES[u.aim.save.ability]} save of ${u.aim.save.dc}` : ''].filter(Boolean).join(' · ');
    worth = (averageOf(damage) || 6) * (u.aim.save ? 0.8 : 0.5);
    const front = ['cone', 'line', 'cube'].includes(u.aim.spec.shape);
    const where = rangeFt === u.aim.spec.sizeFt ? `${front ? 'in front of you, up to' : 'within'} ${fmt(rangeFt)}${front ? '' : ' of you'}` : `in the area, up to ${fmt(u.aim.rangeFt ?? 60)} away`;
    if (damage) plain = `Hits everyone ${where}, friends too, about ${about(damage)} damage`;
  } else if (p) {
    rangeFt = p.rangeFt;
    if (p.kind === 'attack') {
      on = ['enemy'];
      line = `${p.rays ? `${p.rays} attacks, ` : ''}${signed(p.toHit)} to hit · ${p.damage}`;
      worth = averageOf(p.damage) * hitChance(p.toHit) * (p.rays ?? 1);
      plain = p.rays && p.rays > 1 ? `${p.rays} rays, up to ${fmt(p.rangeFt ?? 5)}, about ${about(p.damage)} damage each` : `Hit one enemy, up to ${fmt(p.rangeFt ?? 5)}, about ${about(p.damage)} damage`;
      if ((p.rangeFt ?? 0) > 10) extra = { shootsPast: 0 };
    } else if (p.kind === 'missile') {
      on = ['enemy'];
      line = `${p.darts} darts that always hit · 1d4+1 force`;
      worth = p.darts * 3.5;
      plain = `${p.darts} darts that never miss, up to ${fmt(p.rangeFt ?? 120)}, about ${Math.round(p.darts * 3.5)} damage`;
    } else if (p.kind === 'weapon') {
      on = ['enemy'];
      line = `${signed(p.toHit)} to hit · ${p.dice}${signed(p.damageBonus)} force`;
      worth = averageOf(`${p.dice}${signed(p.damageBonus)}`) * hitChance(p.toHit);
    } else if (p.kind === 'save') {
      on = ['enemy'];
      line = `${p.damage || p.condition || 'an effect'} · ${ABILITY_NAMES[p.ability]} save of ${p.dc}`;
      worth = averageOf(p.damage) * 0.65 || 6;
      if (p.damage) plain = `One enemy, up to ${fmt(p.rangeFt ?? 60)}, about ${about(p.damage)} damage unless it gets out of the way`;
    } else if (p.kind === 'heal') {
      line = `Heals ${p.dice}${p.bonus ? signed(p.bonus) : ''}`;
      worth = averageOf(p.dice) + p.bonus;
      plain = `Gives back about ${Math.round(averageOf(p.dice) + p.bonus)} hit points`;
      extra = { heals: true, look: 'heal' };
    } else if (p.kind === 'revive') {
      on = ['friend'];
      line = p.text;
      worth = 12;
      extra = { look: 'heal', only: s.index === 'spare-the-dying' ? 'dying' : 'dead' };
    } else if (p.kind === 'teleport') {
      on = ['ground'];
      line = `Appear up to ${p.rangeFt} ft away`;
      worth = 4;
    } else if (p.kind === 'buff') {
      const fx = SPELL_EFFECTS[s.index];
      on = fx.save || fx.mark ? ['enemy'] : ['friend', 'self'];
      line = p.text;
      worth = 6;
    }
  }
  if (s.concentration) line += ' · Concentration';
  if (scroll) line += ' · scroll';
  const only = ONLY_ON[s.index];
  return {
    id: scroll ? `scroll-${s.name}` : s.name,
    name: s.name,
    on,
    cost: castingCost(s.castingTime),
    ...(scroll ? {} : { slot: { level: s.level, free } }),
    rangeFt,
    worth,
    look: 'spell',
    ...(only ? { onlyOn: { type: only.type, plural: 'Humanoids' } } : {}),
    ...(ASKED.includes(s.index) ? { gone: 'Asks you by itself when it can help' } : {}),
    ...extra,
    line,
    ...(plain ? { plain } : {}),
    price: s.level && !scroll ? slotName(slotLevel) : 'Cast',
    use: () => {
      const question = kit.endsConcentration(s);
      return question && !confirm(question) ? null : u;
    },
  };
}

/** Everything the character could do in a fight that has a target, or is done on the spot. */
function movesOf(store: GameStore, state: RoomState, kit: Kit, minSlot: number, fmt: (ft: number) => string): FightMove[] {
  const me = kit.token;
  const act = (what: Extract<Pending, { kind: 'act' }>['what'], label: string, shove?: 'push' | 'prone') => (): Use => ({
    pending: { kind: 'act', what, attackerId: me.id, label, rangeFt: 5, ...(shove ? { shove } : {}) },
  });
  const other = (id: string, name: string, line: string, worth: number, more: Partial<FightMove>): FightMove => ({ id, name, line, worth, on: ['enemy'], cost: 'attack', rangeFt: 5, price: 'Attack', look: 'range', ...more });
  const wind = kit.left('second-wind');
  const again = kit.strikeAgain;
  return [
    ...kit.weapons.map((w) => weaponMove(kit, w, fmt)),
    // (summoning needs a choice of creature: that's with all the spells)
    ...kit.spells.filter((s) => !SUMMONINGS[s.index]).map((s) => spellMove(kit, s, minSlot, fmt)),
    ...kit.scrolls.filter((x) => !SUMMONINGS[x.spell.index]).map((x) => spellMove(kit, x.spell, 0, fmt, x)),
    ...kit.potions
      .filter((x) => !x.magic?.potion?.resist)
      .map((x): FightMove => {
        const heal = x.magic?.potion?.heal;
        return {
          id: `potion-${x.it.name}`, name: x.it.name, on: ['friend', 'self'], cost: 'bonus', rangeFt: 5, worth: heal ? averageOf(heal) : 3, look: 'heal', price: 'Bonus',
          ...(heal ? { heals: true } : {}),
          line: heal ? `Heals ${heal}` : (x.magic?.text ?? 'potion'),
          use: () => ({ pending: { kind: 'potion', attackerId: me.id, label: x.it.name, item: x.i, rangeFt: 5 } }),
        };
      }),
    ...(again ? [other('weapon-again', 'Spiritual Weapon', 'It moves 20 ft and strikes again', 8, { cost: 'bonus', rangeFt: 'pending' in again ? again.pending.rangeFt : 60, look: 'spell', price: 'Bonus', use: () => again })] : []),
    other('grapple', 'Grapple', 'Hold it: Strength or Dexterity save', 1.6, { use: act('grapple', 'Grapple') }),
    other('trip', 'Knock prone', 'Strength or Dexterity save', 1.5, { use: act('shove', 'Shove: knock prone', 'prone') }),
    other('shove', 'Shove', 'Push it 5 ft away', 1.2, { use: act('shove', 'Shove: push', 'push') }),
    other('help', 'Help', "An ally's next attack on it has advantage", 1.4, { cost: 'action', price: 'Action', use: act('help', 'Help') }),
    other('stabilize', 'Stabilize', 'Medicine check of 10: they stop dying', 3, { on: ['friend'], cost: 'action', price: 'Action', look: 'heal', only: 'dying', use: act('stabilize', 'Stabilize') }),
    ...(wind
      ? [other('second-wind', 'Second Wind', `Heals 1d10+${kit.d?.levels.find((x) => x.classIndex === 'fighter')?.level ?? 1}`, 8, {
          on: ['self'], cost: 'bonus', rangeFt: null, price: 'Bonus', look: 'heal', heals: true, ...(wind.left ? {} : { gone: 'No uses left until a rest' }),
          run: () => store.request('combat:second-wind', { tokenId: me.id }).then((r) => r.roll),
        })]
      : []),
    ...(kit.rageNumber && !me.raging
      ? [other('rage', 'Rage', `${kit.rageNumber.value} damage, resist B/P/S`, 9, {
          on: ['self'], cost: 'bonus', rangeFt: null, price: 'Bonus',
          run: () => store.request('combat:rage', { tokenId: me.id, on: true }).then(() => null),
        })]
      : []),
    other('hide', 'Hide', 'Stealth check of 15, out of sight first', 2, { on: ['self'], cost: 'action', rangeFt: null, price: 'Action', run: () => store.request('combat:act', { what: 'hide', tokenId: me.id }).then((r) => r.roll) }),
  ];
}

/** How many cards show before "N more". */
const SHOWN = 3;

export function FightSheet({ store, state, token, character, rules, pick, onPick, targeting, aimState, result, all, onTalk }: {
  store: GameStore;
  state: RoomState;
  token: Token;
  character: Character | null;
  rules: RulesData | null;
  pick: Pick | null;
  onPick: (p: Pick | null) => void;
  targeting: ReturnType<typeof useTargeting>;
  aimState: ReturnType<typeof useAim>;
  /** What the last roll did, in the same card. */
  result: ReactNode;
  /** All the character's cards, for "All my actions and spells". */
  all: ReactNode;
  onTalk: (t: Token) => void;
}) {
  const { unit } = useSettings();
  const [more, setMore] = useState(false);
  const fmt = (ft: number) => formatDistance(ft, unit);
  const target = pick?.kind === 'token' ? state.tokens.find((t) => t.id === pick.id) : undefined;
  // What a roll did stands at the top: back up there when the list was scrolled.
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (targeting.result) top.current?.closest('.sheet-body')?.scrollTo({ top: 0 });
  }, [targeting.result]);
  if (pick?.kind === 'all') {
    return (
      <div className="stack-sm" data-testid="fight-all" ref={top}>
        {result}
        {all}
      </div>
    );
  }
  const spot = pick?.kind === 'ground' ? pick.at : null;
  return (
    <div className="stack-sm fight-sheet" data-testid="fight-sheet" ref={top}>
      {result}
      {target || spot ? (
        <Choices key={target?.id ?? 'spot'} {...{ store, state, token, character, rules, target, spot, targeting, aimState, fmt, onPick, onTalk }} />
      ) : (
        <>
          <Moment {...{ store, state, token, character, rules, targeting, aimState, fmt }} />
          <button className="text-button fight-more moment-more" onClick={() => setMore(!more)} aria-expanded={more} data-testid="fight-more">
            {more ? 'Show less' : 'More'}
            <Icon name={more ? 'chevronUp' : 'chevronDown'} size={16} />
          </button>
          {more && (
            <>
              <Nearby state={state} token={token} fmt={fmt} onPick={(id) => onPick({ kind: 'token', id })} />
              <TurnOptions store={store} state={state} token={token} />
              <SomethingElse store={store} state={state} token={token} />
            </>
          )}
        </>
      )}
      {(target || spot || more) && <button className="button block" onClick={() => onPick({ kind: 'all' })} data-testid="all-actions">
        <Icon name="book" size={18} />
        All my actions and spells
      </button>}
    </div>
  );
}

/** The few good choices for this moment, each on whom it suits best; a tap does it. Everything else is under "More". */
function Moment({ store, state, token, character, rules, targeting, aimState, fmt }: { store: GameStore; state: RoomState; token: Token; character: Character | null; rules: RulesData | null; targeting: ReturnType<typeof useTargeting>; aimState: ReturnType<typeof useAim>; fmt: (ft: number) => string }) {
  const kit = kitOf(store, state, token, character, rules);
  const { choose, busy, error } = useChoose(store, token, targeting, aimState);
  const { used } = combatInfo(state);
  const near = useNear(state, token);
  const foes = near.filter((n) => !n.mine && n.t.kind === 'monster');
  const around = [...foes.slice(0, 6), ...near.filter((n) => n.mine)];
  const best = bestMoves(movesOf(store, state, kit, 0, fmt), around.map(({ t, mine }) => situationOf(state, token, character, t, t.id === token.id ? 'self' : mine ? 'friend' : 'enemy')), 3);
  const canAct = !used(token).action;
  const slots = kit.d?.spellcasting?.slots ?? [];
  return (
    <div className="move-list moment" data-testid="moment">
      {best.map(({ move: m, at }) => {
        const { t } = around[at];
        const level = m.slot?.level ?? 0;
        const left = level ? (slots[level - 1] ?? 0) - (character?.spellSlotsUsed[level - 1] ?? 0) : null;
        return (
          <button key={m.id} className={`move-card ${m.look}`} disabled={busy} onClick={() => void choose(m, t.id === token.id ? 'self' : sameSide(token, t) ? 'friend' : 'enemy', t, t)} data-testid={`best-${m.id}`}>
            <span className="grow">
              <strong translate={m.look === 'spell' ? 'no' : undefined}>{m.name}</strong>
              <span>{m.plain ?? m.line}</span>
              {left !== null && <span className="move-uses">{`Uses a spell slot: ${left} left`}</span>}
            </span>
            {t.id !== token.id && (
              <span className="move-who">
                <TokenFace token={t} state={state} size={24} />
                <small translate="no">{t.label ?? t.name}</small>
              </span>
            )}
          </button>
        );
      })}
      {canAct && foes.length > 0 && !best.some((x) => !around[x.at].mine) && <WalkCard store={store} state={state} token={token} to={foes[0].t} beside={foes[0].t} fmt={fmt} onDone={() => undefined} />}
      {canAct && best.length < 3 && <DodgeCard store={store} token={token} />}
      {!canAct && !best.length && <p className="hint">You have acted. Move if you like, then tap End turn.</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/** Dodge as one of the few choices: always possible, and good when nothing else is. */
function DodgeCard({ store, token }: { store: GameStore; token: Token }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <button className="move-card" onClick={() => store.request('combat:use', { tokenId: token.id, what: 'dodge', value: true }).then(() => setError(null), (e: Error) => setError(e.message))} data-testid="best-dodge">
      <span className="grow">
        <strong>Dodge</strong>
        <span className={error ? 'error' : ''}>{error ?? 'You are harder to hit until your next turn'}</span>
      </span>
    </button>
  );
}

/** The creatures around you, nearest first: the same choice as tapping them on the map. */
function Nearby({ state, token, fmt, onPick }: { state: RoomState; token: Token; fmt: (ft: number) => string; onPick: (id: string) => void }) {
  const near = useNear(state, token);
  return (
    <div>
      <p className="hint fight-hint">Tap someone or a spot on the map, or choose here:</p>
      <div className="near-row" data-testid="near-row">
        {near.map(({ t, feet, mine }) => (
          <button key={t.id} className={`near-chip ${mine ? 'friend' : 'foe'}`} onClick={() => onPick(t.id)} data-testid={`near-${t.name}`}>
            <TokenFace token={t} state={state} size={34} />
            <span className="near-name" translate="no">{t.name}</span>
            <small>{t.id === token.id ? 'you' : fmt(feet)}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Enemies this player sees, then friends, then themselves; nearest first. */
function useNear(state: RoomState, token: Token) {
  const sight = useSight(state, 'mine', token.ownerId ?? undefined);
  return state.tokens
    .filter((t) => !t.left && (t.kind === 'player' || !sight || sight.sight.sees(t)) && lookOf(state, t) !== 'dead')
    .map((t) => ({ t, feet: t.id === token.id ? 0 : feetBetween(token, t), mine: sameSide(token, t) }))
    // Enemies first, then friends, and yourself last.
    .sort((a, b) => Number(a.t.id === token.id) - Number(b.t.id === token.id) || Number(a.mine) - Number(b.mine) || a.feet - b.feet)
    .slice(0, 24);
}

/** A tap where several creatures stand close: a picture of each, to pick the one that was meant. */
export function WhichOne({ state, me, ids, onPick, onCloser }: { state: RoomState; me: Token; ids: string[]; onPick: (t: Token) => void; onCloser: () => void }) {
  const { unit } = useSettings();
  const there = ids.map((id) => state.tokens.find((t) => t.id === id)).filter((t): t is Token => !!t);
  return (
    <div className="stack-sm" data-testid="which-one">
      <div className="which-grid">
        {there.map((t) => {
          const look = lookOf(state, t);
          const words = LOOK_WORDS[look];
          return (
            <button key={t.id} className={`near-chip ${sameSide(me, t) ? 'friend' : 'foe'}`} onClick={() => onPick(t)} data-testid={`which-${t.name}`}>
              <TokenFace token={t} state={state} size={44} />
              <span className="near-name" translate="no">{t.name}</span>
              {words ? <small className="hurt">{words}</small> : <small>{t.id === me.id ? 'you' : formatDistance(feetBetween(me, t), unit)}</small>}
            </button>
          );
        })}
      </div>
      <button className="button block" onClick={onCloser} data-testid="look-closer">
        <Icon name="search" size={18} />
        Look closer
      </button>
    </div>
  );
}

/** What was tapped, for the top of the sheet: "Goblin Boss", "30 ft away · Bloodied". */
export function pickHead(state: RoomState, me: Token, pick: Pick | null, fmt: (ft: number) => string): { title: string; name: boolean; sub: string; hurt?: string } | null {
  if (pick?.kind === 'crowd') return { title: 'Which one?', name: false, sub: `${pick.ids.length} of them where you tapped` };
  if (pick?.kind === 'all') return { title: 'Everything', name: false, sub: 'All your actions and spells' };
  if (pick?.kind === 'ground') return { title: 'This spot', name: false, sub: `${fmt(feetBetween(me, { ...pick.at, speedFt: 0 }))} away` };
  const t = pick?.kind === 'token' ? state.tokens.find((x) => x.id === pick.id) : undefined;
  if (!t) return null;
  const look = lookOf(state, t);
  const hp = sameSide(me, t) ? hpOfToken(state, t) : null;
  return {
    title: t.name,
    name: true,
    sub: [t.id === me.id ? 'Yourself' : `${fmt(feetBetween(me, t))} away`, hp && look !== 'dying' ? `${hp.current} of ${hp.max} HP` : ''].filter(Boolean).join(' · '),
    ...(LOOK_WORDS[look] ? { hurt: LOOK_WORDS[look] } : {}),
  };
}

/** What the rules need to know about using something on them (or on a spot) now. */
function situationOf(state: RoomState, token: Token, character: Character | null, on: Token | Step, aimed: Aimed): Situation {
  const { used, current } = combatInfo(state);
  const target = 'id' in on ? on : undefined;
  return {
    aimed,
    feet: aimed === 'self' ? 0 : feetBetween(token, target ?? { ...on, speedFt: 0 }),
    use: used(token),
    perAction: character ? attacksPerAction(classLevels(character)) : 1,
    myTurn: current?.id === token.id,
    foeBeside: !!foeBeside(token, state.tokens, state.place && { ...state.place, doors: state.doors }),
    ...(target ? { target: { state: lookOf(state, target), creature: target.stats?.creature } } : {}),
  };
}

/** Does what a card says, to them or at that spot. */
function useChoose(store: GameStore, token: Token, targeting: ReturnType<typeof useTargeting>, aimState: ReturnType<typeof useAim>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function choose(m: FightMove, aimed: Aimed, at: Step, target?: Token) {
    setError(null);
    targeting.clearResult();
    const use = m.run ? null : m.use?.(aimed);
    if (!m.run && !use) return;
    setBusy(true);
    try {
      if (m.run) {
        const roll = await m.run();
        if (roll) targeting.show(roll);
      } else if (use && 'aim' in use) aimState.start(use.aim, at);
      else if (use && 'pending' in use) {
        const p = use.pending;
        // Misty Step goes to the spot; a blessing for several asks who else; the rest just happens.
        if (p.kind === 'teleport') await targeting.teleportTo(p, at);
        else if (p.kind === 'buff' && p.max > 1) targeting.start(p, [target!.id]);
        else await targeting.doNow(p, target!);
      } else if (use) await castPlain(store, token.id, use);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return { choose, busy, error };
}

function Choices({ store, state, token, character, rules, target, spot, targeting, aimState, fmt, onPick, onTalk }: {
  store: GameStore; state: RoomState; token: Token; character: Character | null; rules: RulesData | null;
  target?: Token; spot: Step | null; targeting: ReturnType<typeof useTargeting>; aimState: ReturnType<typeof useAim>;
  fmt: (ft: number) => string; onPick: (p: Pick | null) => void; onTalk: (t: Token) => void;
}) {
  const [more, setMore] = useState(false);
  const [minSlot, setMinSlot] = useState(0);
  const { choose, busy, error } = useChoose(store, token, targeting, aimState);
  const kit = kitOf(store, state, token, character, rules);
  const aimed: Aimed = spot ? 'ground' : target!.id === token.id ? 'self' : target!.kind === 'monster' && !sameSide(token, target!) ? 'enemy' : 'friend';
  const at: Step = spot ?? target!;
  const situation = situationOf(state, token, character, target ?? spot!, aimed);
  const moves = movesOf(store, state, kit, minSlot, fmt);
  const list = rankMoves(moves, situation);
  // A bystander can be helped, or (further down) attacked.
  if (aimed === 'friend' && !sameSide(token, target!)) list.push(...rankMoves(moves, { ...situation, aimed: 'enemy' }));
  const usable = list.filter((x) => !x.why).length;
  // (what can't be used now fills up a short list; the rest waits under "N more")
  const first = Math.max(Math.min(usable, SHOWN), Math.min(list.length, 3));
  const shown = more ? list : list.slice(0, first);
  // (choosing the slot only where it can make a difference)
  const choice = list.some((x) => !x.why && (x.move.slot?.free.length ?? 0) > 1);
  const slots = (kit.d?.spellcasting?.slots ?? []).map((n, i) => ({ level: i + 1, left: n - (character?.spellSlotsUsed[i] ?? 0), total: n })).filter((s) => s.total > 0);
  const tooFar = !!target && situation.feet > 5 && list.some((x) => x.why?.startsWith('Too far'));

  const weaponsHere = shown.some((x) => x.move.cost === 'attack' && !x.why);
  return (
    <>
      {choice && (
        <div className="slot-row" role="radiogroup" aria-label="Spell slots to use">
          {slots.map((s) => (
            <button key={s.level} role="radio" aria-checked={minSlot === s.level} className={minSlot === s.level ? 'on' : ''} disabled={s.left <= 0} onClick={() => setMinSlot(minSlot === s.level ? 0 : s.level)} title="Cast with a slot of this level" data-testid={`slot-${s.level}`}>
              <span>{slotName(s.level)}</span>
              {Array.from({ length: s.total }, (_, i) => <i key={i} className={`hero-slot ${i < s.left ? 'on' : ''}`} />)}
            </button>
          ))}
        </div>
      )}
      {(error ?? targeting.error) && <p className="error">{error ?? targeting.error}</p>}
      <div className="move-list" data-testid="move-list">
        {shown.map(({ move: m, why }) => (
          <button key={m.id} className={`move-card ${m.look} ${why ? 'cant' : ''}`} disabled={busy || !!why} onClick={() => void choose(m, aimed, at, target)} data-testid={`do-${m.id}`}>
            <span className="grow">
              <strong translate={m.look === 'spell' ? 'no' : undefined}>{m.name}</strong>
              <span>{why ?? m.plain ?? m.line}</span>
              {!why && more && m.plain && <span className="move-uses">{m.line}</span>}
              {!why && warningOf(m, situation) && <span className="error">{warningOf(m, situation)}</span>}
            </span>
            {!why && <b>{m.price}</b>}
          </button>
        ))}
        {(spot || tooFar) && situation.myTurn && <WalkCard store={store} state={state} token={token} to={at} beside={target} fmt={fmt} onDone={() => (spot ? onPick(null) : undefined)} />}
        {!list.length && !spot && <p className="hint">Nothing you have works here.</p>}
      </div>
      {list.length > first && (
        <button className="text-button fight-more" onClick={() => setMore(!more)} aria-expanded={more} data-testid="more-moves">
          {more ? 'Show less' : `${list.length - first} more`}
        </button>
      )}
      {weaponsHere && aimed === 'enemy' && <AttackChoices targeting={targeting} sneak={kit.d?.classNumbers.find((n) => n.label === 'Sneak Attack')?.value} mastery={kit.weapons.some((w) => w.mastery && w.mastery !== 'nick')} />}
      {target?.kind === 'npc' && !target.summon && (
        <button className="button block" onClick={() => onTalk(target)} data-testid="fight-talk">
          <Icon name="letter" size={18} />
          Talk
        </button>
      )}
      <SomethingElse store={store} state={state} token={token} target={target} />
    </>
  );
}

/** For the next attack: Sneak Attack, Advantage the game doesn't know about, and Weapon Mastery off. */
function AttackChoices({ targeting, sneak, mastery }: { targeting: ReturnType<typeof useTargeting>; sneak?: string; mastery: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="stack-sm">
      {sneak && (
        <label className="check">
          <input type="checkbox" checked={targeting.sneak} onChange={(e) => targeting.setSneak(e.target.checked)} data-testid="add-sneak" /> {`Add Sneak Attack (${sneak}, once per turn)`}
        </label>
      )}
      <button className="text-button fight-more" onClick={() => setOpen(!open)} aria-expanded={open} data-testid="attack-choices">Advantage and other choices</button>
      {open && (
        <>
          <div className="segmented small" role="radiogroup" aria-label="Advantage">
            {([null, 'adv', 'dis'] as const).map((a) => (
              <button key={String(a)} role="radio" aria-checked={targeting.advantage === a} className={targeting.advantage === a ? 'on' : ''} onClick={() => targeting.setAdvantage(a)}>
                {a === 'adv' ? 'Advantage' : a === 'dis' ? 'Disadvantage' : 'Normal'}
              </button>
            ))}
          </div>
          <p className="hint small">Conditions and cover count by themselves.</p>
          {mastery && (
            <label className="check">
              <input type="checkbox" checked={targeting.useMastery} onChange={(e) => targeting.setUseMastery(e.target.checked)} /> Use Weapon Mastery
            </label>
          )}
        </>
      )}
    </div>
  );
}

/** Walking to the spot tapped, or next to the creature tapped: as far as this turn's movement lets it. */
function WalkCard({ store, state, token, to, beside, fmt, onDone }: { store: GameStore; state: RoomState; token: Token; to: Step; beside?: Token; fmt: (ft: number) => string; onDone: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const { left } = moveLeft(state, token);
  const go = useMemo(() => {
    const world = { board: state.board, place: state.place ? { ...state.place, doors: state.doors } : null, areas: state.areas, tokens: state.tokens };
    const span = spanOf(token) || 1;
    const goal = beside ?? { ...to, speedFt: 0 };
    const gap = (s: Step) => squaresBetween({ ...token, ...s, up: s.up }, goal);
    // The nearest square it can stand on: the spot itself, or one beside the creature.
    const spots = reachable(world, token, left).filter((r) => r.squares > 0);
    const best = spots.sort((a, b) => Math.max(gap(a.at), beside ? 1 : 0) - Math.max(gap(b.at), beside ? 1 : 0) || a.squares - b.squares)[0];
    if (!best || gap(best.at) >= gap(token)) return null;
    const there = beside ? gap(best.at) <= 1 : gap(best.at) === 0;
    // (how much further it is, when this turn's movement doesn't get there)
    const whole = there || beside || span !== 1 ? null : planMove(world, token, to);
    const short = whole && !('error' in whole) ? whole.route.squares * 5 - best.squares * 5 : 0;
    return { ...best, there, short };
  }, [state.board, state.place, state.doors, state.areas, state.tokens, token, to.x, to.y, to.up, beside, left]);
  if (!go) return null;
  const text = go.there ? `${fmt(go.squares * 5)} of the ${fmt(left)} you have left` : go.short > 0 ? `You can go ${fmt(go.squares * 5)}: ${fmt(go.short)} short` : `You can go ${fmt(go.squares * 5)} that way`;
  return (
    <button className="move-card move" onClick={() => store.request('token:move', { tokenId: token.id, x: go.at.x, y: go.at.y }).then(onDone, (e: Error) => setError(e.message))} data-testid="walk-here">
      <span className="grow">
        <strong>{beside ? 'Walk closer' : 'Walk here'}</strong>
        <span className={error ? 'error' : ''}>{error ?? text}</span>
      </span>
      <b>Go</b>
    </button>
  );
}
