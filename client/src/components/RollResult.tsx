import { useEffect, useRef, useState } from 'react';
import type { DiceRoll } from '../../../shared/protocol.ts';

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

export function outcomeText(r: string) {
  return { hit: 'hit', crit: 'critical hit!', miss: 'miss', saved: 'saved', failed: 'failed the save' }[r] ?? r;
}
