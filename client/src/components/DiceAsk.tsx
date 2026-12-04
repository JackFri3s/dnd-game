import { useEffect, useState } from 'react';
import type { GameStore } from '../game.ts';
import type { DiceAsk } from '../socket.ts';

/**
 * The game asks for a roll and this person rolls real dice: they type in what each
 * die shows (or let the screen roll after all).
 */
export function DiceAskDialog({ store, asks }: { store: GameStore; asks: DiceAsk[] }) {
  const ask = asks[0];
  const [values, setValues] = useState<string[][]>([]);
  useEffect(() => {
    setValues(ask ? ask.groups.map((g) => Array.from({ length: g.count }, () => '')) : []);
  }, [ask?.askId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (ask?.choices) {
    // A reaction: do it now, or not.
    return (
      <div className="overlay dice-ask" role="dialog" aria-modal="true" aria-labelledby="react-title" data-testid="react-ask">
        <div className="overlay-inner card stack-sm">
          <h3 id="react-title">React?</h3>
          <p>{ask.label}</p>
          <div className="button-row">
            {ask.choices.map((c) => (
              <button key={c.id} className="button primary important-red" onClick={() => store.answerDice(ask.askId, null, c.id)} data-testid={`react-${c.id}`}>
                {c.label}
              </button>
            ))}
            <button className="button" onClick={() => store.answerDice(ask.askId, null, 'no')} data-testid="react-no">
              No
            </button>
          </div>
        </div>
      </div>
    );
  }
  if (!ask || values.length !== ask.groups.length) return null;

  const valid = ask.groups.every((g, gi) => values[gi].every((v) => Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= g.sides && v !== ''));
  const set = (gi: number, i: number, v: string) => setValues(values.map((row, r) => (r === gi ? row.map((x, c) => (c === i ? v.replace(/\D/g, '').slice(0, 3) : x)) : row)));
  const total = valid ? values.flat().reduce((a, v) => a + Number(v), 0) : null;

  return (
    <div className="overlay dice-ask" role="dialog" aria-modal="true" aria-labelledby="dice-ask-title" data-testid="dice-ask">
      <form
        className="overlay-inner card stack-sm"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) store.answerDice(ask.askId, values.map((row) => row.map(Number)));
        }}
      >
        <h3 id="dice-ask-title">Roll your dice</h3>
        <p>{ask.label}</p>
        {ask.groups.map((g, gi) => (
          <div key={gi} className="dice-row">
            <span className="dice-name">
              {g.count} × d{g.sides}
            </span>
            {values[gi].map((v, i) => (
              <input
                key={i}
                inputMode="numeric"
                value={v}
                onChange={(e) => set(gi, i, e.target.value)}
                aria-label={`d${g.sides} number ${i + 1}`}
                className={`die-input ${v && (Number(v) < 1 || Number(v) > g.sides) ? 'bad' : ''}`}
                autoFocus={gi === 0 && i === 0}
                placeholder={`1–${g.sides}`}
              />
            ))}
          </div>
        ))}
        <p className="hint">Type what each die shows. The game adds the bonuses.{total !== null && ` Dice total: ${total}.`}</p>
        <div className="button-row">
          <button className="button primary" disabled={!valid} data-testid="dice-ask-done">
            Done
          </button>
          <button type="button" className="button" onClick={() => store.answerDice(ask.askId, null)} data-testid="dice-ask-screen">
            Roll on screen instead
          </button>
        </div>
      </form>
    </div>
  );
}
