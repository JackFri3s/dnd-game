import { useState } from 'react';
import type { RoomState } from '../../../shared/protocol.ts';
import type { GameStore } from '../game.ts';

/** The characters of the party on the map, each once. */
function partyIds(state: RoomState) {
  return [...new Set(state.tokens.filter((t) => t.kind === 'player' && t.characterId).map((t) => t.characterId!))];
}

/**
 * The DM's answer to players asking for a Long Rest: the whole party rests, only that
 * character, or not now. A Long Rest is 8 hours and at most one a day, so the DM decides.
 */
export function RestAsks({ store, state }: { store: GameStore; state: RoomState }) {
  const [error, setError] = useState<string | null>(null);
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));
  if (!state.restAsks?.length) return null;
  return (
    <div className="stack-sm rest-asks">
      {state.restAsks.map((a) => (
        <div key={a.characterId} className="box rest-ask" data-testid="rest-ask">
          <p>
            <strong>{a.name}</strong> would like a Long Rest (8 hours).
          </p>
          <div className="row-buttons">
            <button className="button small primary" onClick={() => run(store.request('rest:long', { characterIds: [...new Set([a.characterId, ...partyIds(state)])] }))} data-testid="rest-party">
              The whole party rests
            </button>
            <button className="button small" onClick={() => run(store.request('rest:long', { characterIds: [a.characterId] }))} data-testid="rest-one">
              Only {a.name}
            </button>
            <button className="text-button" onClick={() => run(store.request('rest:decline', { characterId: a.characterId }))} data-testid="rest-decline">
              Not now
            </button>
          </div>
        </div>
      ))}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/** The DM gives the party a Long Rest (e.g. they camp for the night). */
export function PartyRest({ store, state }: { store: GameStore; state: RoomState }) {
  const [error, setError] = useState<string | null>(null);
  const ids = partyIds(state);
  if (!ids.length) return null;
  return (
    <div className="stack-sm">
      <button
        className="button block"
        onClick={() => {
          if (!confirm('The party has a Long Rest (8 hours)? Everyone gets all their Hit Points, Hit Dice, spell slots and features back. Only one Long Rest a day.')) return;
          store.request('rest:long', { characterIds: ids }).then(() => setError(null), (e: Error) => setError(e.message));
        }}
        data-testid="party-long-rest"
      >
        🌙 Long Rest for the party
      </button>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
