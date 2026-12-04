import { useState } from 'react';
import { HOUSE_DEFAULTS, type HouseRules, type RoomState } from '../../../shared/protocol.ts';
import type { GameStore } from '../game.ts';

/** Optional rules the table plays with: the DM switches them on for the whole campaign. */
export function HouseRulesPanel({ store, state }: { store: GameStore; state: RoomState }) {
  const [error, setError] = useState<string | null>(null);
  const rules = { ...HOUSE_DEFAULTS, ...(state.settings.house ?? {}) };
  const set = (house: Partial<HouseRules>) =>
    store.request('campaign:settings', { settings: { house: { ...rules, ...house } } }).then(
      () => setError(null),
      (e: Error) => setError(e.message),
    );
  return (
    <div className="stack" data-testid="house-rules">
      <p className="hint">Optional rules for this campaign. Everything else follows the 2024 rules.</p>
      <div className="card stack-sm">
        <strong>Carrying weight</strong>
        <div className="segmented small" role="group" aria-label="Encumbrance">
          {(
            [
              ['off', 'Ignore it'],
              ['capacity', 'Capacity (2024)'],
              ['variant', 'Encumbrance variant'],
            ] as const
          ).map(([v, label]) => (
            <button key={v} className={rules.encumbrance === v ? 'on' : ''} onClick={() => set({ encumbrance: v })} data-testid={`encumbrance-${v}`}>
              {label}
            </button>
          ))}
        </div>
        <p className="hint">
          {rules.encumbrance === 'off'
            ? 'Nobody counts pounds.'
            : rules.encumbrance === 'capacity'
              ? 'Over Strength × 15 lb, Speed drops to 5 ft; over twice that, they can’t move.'
              : 'Over Strength × 5 lb: −10 ft. Over Strength × 10 lb: −20 ft and disadvantage on attack rolls.'}
        </p>
      </div>
      <label className="check-row card">
        <input type="checkbox" checked={rules.flanking} onChange={() => set({ flanking: !rules.flanking })} data-testid="flanking-toggle" />
        <span>
          <strong>Flanking</strong>
          <span className="hint"> · melee attacks have advantage when an ally stands on the far side of the target</span>
        </span>
      </label>
      <div className="card stack-sm">
        <strong>Critical hits</strong>
        <div className="segmented small" role="group" aria-label="Critical hits">
          <button className={rules.crits === 'double' ? 'on' : ''} onClick={() => set({ crits: 'double' })} data-testid="crits-double">
            Roll the dice twice
          </button>
          <button className={rules.crits === 'max' ? 'on' : ''} onClick={() => set({ crits: 'max' })} data-testid="crits-max">
            Extra dice at max
          </button>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
