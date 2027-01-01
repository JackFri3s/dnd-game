import { useEffect, useRef, useState } from 'react';
import type { DiceRoll, RoomState, Side } from '../../../shared/protocol.ts';
import { DiceView, FADE_MS, type Shown } from '../dice/draw.ts';
import { numbersOf, throwDice, type Busy } from '../dice/throw.ts';
import { READABLE, canThrow, diceOf, diceStill, readingTime, rollsFor } from '../dice/when.ts';
import type { ThrownRoll } from '../game.ts';
import { SIDE_ROTATION, facingSide } from '../seats.ts';
import { sound } from '../sound.ts';
import { rollOutcome } from './RollToasts.tsx';

/** The dice in the DM's hand: dark, with gold. */
const DM_DICE = '#332b36';
/** The strikes and the game's new state come right behind a roll: then it's known what else tells it (ms). */
const HOLD = 50;
/** How long the total of an attack stays by its die (the line below says the rest), and Initiative, which the bar shows from then on (ms). */
const SHORT_MS = 1500;
const INITIATIVE_MS = 1900;

interface Told {
  roll: DiceRoll;
  x: number;
  y: number;
  reads: Side;
  colour: string;
  /** From when to when it stands there (Date.now()). */
  from: number;
  to: number;
  small: boolean;
  felt: Shown['felt'];
}

/** A natural 20 or 1 on the one d20 that counts. */
function feltOf(roll: DiceRoll): Shown['felt'] {
  const [g] = roll.groups;
  if (roll.groups.length !== 1 || g.sides !== 20 || g.kept.length !== 1 || /initiative/i.test(roll.label)) return null;
  return g.kept[0] === 20 ? 'best' : g.kept[0] === 1 ? 'worst' : null;
}

/** Which edge someone throws from: their seat's, or (nobody sits around an upright screen) the DM from below, the players from both sides. */
function handOf(state: RoomState, byId: string, upright: boolean): { side: Side; along: number } {
  const who = state.members.find((m) => m.id === byId);
  if (!who || who.role === 'dm') return { side: 'bottom', along: 0.5 };
  if (!upright && who.seat && !who.autoSeat) return { side: facingSide(who), along: 0.5 };
  const i = state.members.filter((m) => m.role === 'player').indexOf(who);
  return { side: i % 2 ? 'right' : 'left', along: 0.62 - 0.2 * (Math.floor(i / 2) % 3) };
}

/** What stands on the screen that dice shouldn't come to lie on. */
const PLATES = '.initiative-bar, .table-corner, .table-join, .strike-line, .attempt-result, .table-dark-hint, .roll-card';

/**
 * Dice thrown over the map: every roll everyone may know of, from the side of who rolled, until
 * they lie there with the number the game rolled. Then a small line by them says what it came to.
 * `told`: rolls something else tells (the line of a fight, the result of an idea): only the total.
 * `points`: where the creatures are on this screen, with their size.
 */
export function DiceThrows({ state, thrown, told, points, screen, upright, onBroken }: { state: RoomState; thrown: ThrownRoll[]; told: Set<string>; points: { x: number; y: number; r: number }[]; screen: { w: number; h: number }; upright: boolean; onBroken: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<DiceView | null>(null);
  const seen = useRef(new Set(thrown.map((t) => t.roll.id)));
  const [says, setSays] = useState<Told[]>([]);
  const [, again] = useState(0);
  const now = useRef({ state, told, points, screen, upright });
  now.current = { state, told, points, screen, upright };

  useEffect(() => {
    let gone = false;
    void DiceView.on(canvas.current!).then((v) => {
      if (gone) return v?.end();
      view.current = v;
      if (!v) onBroken();
    });
    return () => {
      gone = true;
      view.current?.end();
      view.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    for (const t of thrown) {
      if (seen.current.has(t.roll.id)) continue;
      seen.current.add(t.roll.id);
      if (diceOf(t.roll).length) setTimeout(() => go(t), HOLD);
    }
  }, [thrown]);

  const go = ({ roll, at, fight }: ThrownRoll) => {
    const v = view.current;
    const { state, told, points, screen, upright } = now.current;
    if (!canThrow(roll.id, v, told) || !v) return v ? onBroken() : undefined;
    const dice = diceOf(roll);
    const still = diceStill();
    const small = told.has(roll.id);
    const ms = still ? 1 : Math.max(500, at + rollsFor(roll, fight) - Date.now());
    const hand = handOf(state, roll.byId, upright);
    const reads: Side = upright ? 'bottom' : hand.side;
    const busy: Busy[] = [...points, ...points.map(numbersOf)];
    for (const el of document.querySelectorAll(PLATES)) {
      const b = el.getBoundingClientRect();
      if (b.width) busy.push({ x0: b.left - 8, y0: b.top - 8, x1: b.right + 8, y1: b.bottom + 8 });
    }
    // (where the line about a fight comes)
    if (state.combat) busy.push({ x0: screen.w * 0.27, x1: screen.w * 0.73, y0: screen.h - 236, y1: screen.h - 150 });
    for (const s of v.shown) busy.push(s.says, ...s.thrown.dice.map((d) => ({ ...d.rest, r: d.size })));
    const text = small ? '' : roll.label + (roll.outcomes ?? []).map((o) => `${o.target} ${o.note ?? ''}`).join('');
    const label = small ? { w: 96, h: 58 } : { w: Math.min(420, 150 + text.length * 5), h: 96 + (roll.outcomes?.length ? 30 : 0) };
    const plan = throwDice({ dice, side: hand.side, reads, along: hand.along, screen, busy, label, ms, seed: roll.id, short: fight });
    const who = state.members.find((m) => m.id === roll.byId);
    const colour = !who || who.role === 'dm' ? DM_DICE : who.color;
    const felt = feltOf(roll);
    const from = Date.now() + (still ? 0 : ms - READABLE / 2);
    const to = from + (small ? SHORT_MS + 130 * (dice.length - 1) : /initiative/i.test(roll.label) ? INITIATIVE_MS : readingTime(text)) + (felt ? 700 : 0);
    const start = performance.now();
    v.dim = state.settings?.time === 'night' ? 0.8 : 1;
    const [halfW, halfH] = reads === 'left' || reads === 'right' ? [label.h / 2, label.w / 2] : [label.w / 2, label.h / 2];
    const says = { x0: plan.label.x - halfW, x1: plan.label.x + halfW, y0: plan.label.y - halfH, y1: plan.label.y + halfH };
    v.shown.push({ thrown: plan, says, start, goes: start + (to - Date.now()), colour, felt, still });
    v.wake();
    sound.roll(still ? [{ at: 0, hard: 0.8, across: 0.5, small: false }] : plan.hits, felt && { kind: felt, at: ms });
    setSays((all) => [...all.filter((o) => o.to > Date.now()), { roll, ...plan.label, reads, colour, from, to, small, felt }]);
  };

  // Drawn again when the next line comes or goes.
  const next = Math.min(...says.flatMap((s) => [s.from, s.to]).filter((t) => t > Date.now()));
  useEffect(() => {
    if (next === Infinity) return;
    const t = setTimeout(() => again((n) => n + 1), next - Date.now() + 5);
    return () => clearTimeout(t);
  }, [next, says]);

  return (
    <div className="dice-layer" aria-live="polite">
      <canvas ref={canvas} aria-hidden="true" />
      {says.filter((s) => Date.now() >= s.from && Date.now() < s.to).map((s) => (
        <div key={s.roll.id} className="dice-told-at" style={{ left: s.x, top: s.y, rotate: `${upright ? 0 : SIDE_ROTATION[s.reads]}deg` }}>
          <DiceTold told={s} attempt={!!state.attempts?.some((a) => a.rollIds?.includes(s.roll.id))} />
        </div>
      ))}
    </div>
  );
}

function DiceTold({ told: { roll, colour, small, felt, from, to }, attempt }: { told: Told; attempt: boolean }) {
  const look = `dice-told ${felt ?? ''}`;
  const style = { borderColor: colour, animationDelay: `0ms, ${Math.max(0, to - from - FADE_MS)}ms` };
  if (small)
    return (
      <div className={`${look} small`} style={style} data-testid="dice-total">
        <strong>{roll.total}</strong>
        {attempt && <span translate="no">{roll.byName}</span>}
      </div>
    );
  const one = roll.groups.length === 1 ? roll.groups[0] : null;
  return (
    <div className={look} style={style} data-testid="table-roll">
      <div className="roll-total">
        <strong>{roll.total}</strong>
        {one && roll.modifier !== 0 && <small>{`${one.total} ${roll.modifier > 0 ? '+' : '−'} ${Math.abs(roll.modifier)}`}</small>}
      </div>
      <div className="dice-what">
        {felt && <b>{felt === 'best' ? 'Natural 20!' : 'Natural 1'}</b>}
        <span>{roll.label}</span>
        {!roll.label.includes(roll.byName) && <small translate="no">{roll.byName}</small>}
        {roll.outcomes?.slice(0, 3).map((o, i) => <em key={i}>{rollOutcome(o)}</em>)}
      </div>
    </div>
  );
}
