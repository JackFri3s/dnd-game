import { useEffect, useRef, useState, type ReactNode } from 'react';
import { type DiceRoll, type RoomState } from '../../../shared/protocol.ts';
import { sound } from '../sound.ts';
import { SIDE_ROTATION, facingSide } from '../seats.ts';
import { healedText, outcomeText } from './Combat.tsx';

const SHOW_MS = 9000;
const INITIATIVE_MS = 4000;

/**
 * On the Main Screen: recent dice rolls, shown at the edge where the roller sits
 * and turned to face them (the DM's rolls appear at the bottom).
 */
/** Where a stack of cards may sit along its edge (fractions of the screen), best first. */
const SPOTS: Record<string, number[]> = { top: [0.5, 0.2, 0.8], bottom: [0.5, 0.8], left: [0.5, 0.3], right: [0.5, 0.3, 0.7] };
const CARD_W = 340;
const CARD_H = 150; // about; a card with outcomes is taller
const TOKEN_PAD = 50; // about a token's radius on the Main Screen

/**
 * Where along its edge a stack of cards hides the fewest tokens (the middle if it's all the
 * same), as a style for the stack. `avoid`: the tokens' places on the screen, in pixels.
 */
function stackSpot(side: string, cards: number, avoid: { x: number; y: number }[], screen: { w: number; h: number }) {
  const along = side === 'top' || side === 'bottom';
  // The cards' box, across the edge and along it (the side stacks are turned a quarter).
  const deep = CARD_H * cards + 8 * (cards - 1);
  const edge = 64; // where the stacks sit (see .roll-top and friends)
  let best: { at: number; hidden: number } | null = null;
  for (const f of SPOTS[side] ?? [0.5]) {
    const box = along
      ? { x0: f * screen.w - CARD_W / 2, x1: f * screen.w + CARD_W / 2, y0: side === 'top' ? edge : screen.h - edge - deep, y1: side === 'top' ? edge + deep : screen.h - edge }
      : { y0: f * screen.h - CARD_W / 2, y1: f * screen.h + CARD_W / 2, x0: side === 'left' ? 130 - deep / 2 : screen.w - 130 - deep / 2, x1: side === 'left' ? 130 + deep / 2 : screen.w - 130 + deep / 2 };
    const hidden = avoid.filter((p) => p.x > box.x0 - TOKEN_PAD && p.x < box.x1 + TOKEN_PAD && p.y > box.y0 - TOKEN_PAD && p.y < box.y1 + TOKEN_PAD).length;
    if (!best || hidden < best.hidden) best = { at: f, hidden };
  }
  const at = `${(best?.at ?? 0.5) * 100}%`;
  return along ? { left: at } : { top: at };
}

/**
 * `flat`: one upright stack at the top (a player's own screen at home).
 * `avoid` (Main Screen): where the tokens are on the screen, so the cards don't cover them.
 */
export function RollToasts({ state, flat, avoid }: { state: RoomState; flat?: boolean; avoid?: { points: { x: number; y: number }[]; screen: { w: number; h: number } } }) {
  const [now, setNow] = useState(Date.now());
  // Rolls from before this screen appeared (a reload, or the lobby's character rolls when play
  // starts) aren't shown again.
  const [old] = useState(() => new Set(state.rolls.map((r) => r.id)));
  // When this screen first saw each roll, by its own clock: a device whose clock is behind the
  // server's would otherwise keep old cards up for a long time.
  const seen = useRef(new Map<string, number>());
  for (const r of state.rolls) if (!seen.current.has(r.id)) seen.current.set(r.id, Date.now());
  // Initiative stays up only briefly: the initiative bar shows it from then on.
  const showFor = (r: DiceRoll) => (/initiative/i.test(r.label) ? INITIATIVE_MS : SHOW_MS);
  const fresh = state.rolls.filter((r) => !old.has(r.id) && now - seen.current.get(r.id)! < showFor(r));

  useEffect(() => {
    if (!fresh.length) return;
    const t = setTimeout(() => setNow(Date.now()), 500);
    return () => clearTimeout(t);
  });
  useEffect(() => setNow(Date.now()), [state.rolls]);

  // Dice clatter for each new roll (when the sound is on).
  const heard = useRef(new Set<string>());
  useEffect(() => {
    for (const r of fresh) {
      if (heard.current.has(r.id)) continue;
      heard.current.add(r.id);
      sound.dice(r.groups.reduce((n, g) => n + g.rolls.length, 0));
    }
  });

  if (!fresh.length) return null;
  // Group by side of the table so several rolls stack neatly.
  const bySide = new Map<string, typeof fresh>();
  for (const r of fresh) {
    const side = flat ? 'top' : facingSide(state.members.find((m) => m.id === r.byId));
    bySide.set(side, [...(bySide.get(side) ?? []), r]);
  }

  return (
    <div className="roll-layer">
      {[...bySide].map(([side, rolls]) => (
        <div key={side} className={`roll-stack roll-${side}`} style={avoid ? stackSpot(side, Math.min(2, rolls.length), avoid.points, avoid.screen) : undefined}>
          <div className="roll-stack-inner" style={{ transform: `rotate(${flat ? 0 : SIDE_ROTATION[side as keyof typeof SIDE_ROTATION]}deg)` }}>
            {rolls.slice(0, 2).map((r) => (
              <div
                key={r.id}
                className={`roll-card ${r.groups.length === 1 && r.groups[0].sides === 20 ? (r.groups[0].rolls[0] === 20 ? 'crit' : r.groups[0].rolls[0] === 1 ? 'fumble' : '') : ''}`}
                data-testid="table-roll"
              >
                <div className="hint">{r.label}</div>
                <Tumble roll={r}>
                {r.groups.length === 0 ? null : r.groups.length > 1 ? (
                  <div className="roll-sets">
                    {r.groups.map((g, i) => (
                      <span key={i}>
                        <strong>{g.total}</strong>
                        <small>{g.rolls.join(' ')}</small>
                      </span>
                    ))}
                  </div>
                ) : (
                  <div className="roll-total">
                    <strong>{r.total}</strong>
                    <small>
                      {r.groups[0].rolls.join(' + ')}
                      {r.modifier ? ` ${r.modifier > 0 ? '+' : '−'} ${Math.abs(r.modifier)}` : ''}
                      {r.groups[0].sides === 20 && r.groups[0].rolls[0] === 20 ? ' · natural 20!' : ''}
                      {r.groups[0].sides === 20 && r.groups[0].rolls[0] === 1 ? ' · natural 1' : ''}
                    </small>
                  </div>
                )}
                {r.outcomes?.map((o, i) => (
                  <div key={i} className="outcome">
                    {o.healed !== undefined ? healedText(o) : <><strong>{o.target}</strong>: {o.result === 'info' ? o.note : `${outcomeText(o.result)}${o.damage > 0 ? ` · ${o.damage} damage` : ''}${o.note ? ` (${o.note})` : ''}`}</>}
                    {o.detail && <div className="hint small">{o.detail}</div>}
                  </div>
                ))}
                </Tumble>
                <div className="hint">{r.byName}</div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

const TUMBLE_MS = 900;
const SHAPES: Record<number, string> = {
  4: '0,-46 44,34 -44,34',
  6: '-36,-36 36,-36 36,36 -36,36',
  8: '0,-48 42,0 0,48 -42,0',
  10: '0,-48 44,-8 26,40 -26,40 -44,-8',
  12: '0,-46 44,-14 27,38 -27,38 -44,-14',
  20: '0,-48 42,-24 42,24 0,48 -42,24 -42,-24',
};

/** A die, drawn flat, with the number on top. */
function Die({ sides, value, spin }: { sides: number; value: number; spin: number }) {
  return (
    <svg className="die" viewBox="-50 -50 100 100" style={{ transform: `rotate(${spin}deg)` }} aria-hidden="true">
      <polygon points={SHAPES[sides] ?? SHAPES[20]} />
      <text y="12" textAnchor="middle" fontSize="34">
        {value}
      </text>
    </svg>
  );
}

/** New rolls tumble for a moment before the result shows. */
function Tumble({ roll, children }: { roll: DiceRoll; children: ReactNode }) {
  const dice = roll.groups.flatMap((g) => g.rolls.map((v) => ({ sides: g.sides, v }))).slice(0, 6);
  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [done, setDone] = useState(() => still || !dice.length || Date.now() - roll.at > 4000);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (done) return;
    const spin = setInterval(() => setTick((n) => n + 1), 70);
    const stop = setTimeout(() => setDone(true), TUMBLE_MS);
    return () => {
      clearInterval(spin);
      clearTimeout(stop);
    };
  }, [done]);
  if (done) return <div className="roll-settled">{children}</div>;
  return (
    <div className="dice-tumble" data-tick={tick}>
      {dice.map((d, i) => (
        <Die key={i} sides={d.sides} value={1 + Math.floor(Math.random() * d.sides)} spin={(tick * (97 + i * 31)) % 360} />
      ))}
    </div>
  );
}
