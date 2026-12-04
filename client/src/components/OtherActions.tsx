import { useState } from 'react';
import type { DiceRoll, RoomState, Token } from '../../../shared/protocol.ts';
import type { GameStore } from '../game.ts';
import { HelpButton } from './RulesHelp.tsx';

/** Things anyone can do besides attacking and casting: Search (and more to come). */
export function OtherActions({ store, token, onRoll }: { store: GameStore; state: RoomState; token: Token; onRoll?: (roll: DiceRoll) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function act<T extends { roll: DiceRoll }>(p: Promise<T>) {
    setBusy(true);
    try {
      const r = await p;
      onRoll?.(r.roll);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <h4 className="section-label">Other actions</h4>
      <div className="card-grid">
        <button className="action-card" disabled={busy} onClick={() => act(store.request('explore:search', { tokenId: token.id }))} data-testid="action-search">
          <strong>Search</strong>
          <span>Perception</span>
          <span className="hint">traps, secret doors (15 ft)</span>
        </button>
      </div>
      <p className="hint small">
        Walking by, characters notice hidden things with their passive Perception. <HelpButton term="search" />
      </p>
      {error && <p className="error">{error}</p>}
    </>
  );
}
