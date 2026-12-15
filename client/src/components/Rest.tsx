import { useState } from 'react';
import type { RoomState } from '../../../shared/protocol.ts';
import type { GameStore } from '../game.ts';
import { Icon } from './Icon.tsx';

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
  const asks = state.restAsks ?? [];
  if (!asks.length) return null;
  // Several players asking: one question for the DM, not one card (and one "whole party") each.
  const askers = asks.map((a) => a.characterId);
  const names = listOf(asks.map((a) => a.name));
  return (
    <div className="stack-sm rest-asks">
      <div className="box rest-ask" data-testid="rest-ask">
        <p>
          <strong>{names}</strong> would like a Long Rest (8 hours).
        </p>
        <div className="row-buttons">
          <button className="button small primary" onClick={() => run(store.request('rest:long', { characterIds: [...new Set([...askers, ...partyIds(state)])] }))} data-testid="rest-party">
            The whole party rests
          </button>
          <button className="button small" onClick={() => run(store.request('rest:long', { characterIds: askers }))} data-testid="rest-one">
            Only {names}
          </button>
          <button className="text-button" onClick={() => run(Promise.all(askers.map((id) => store.request('rest:decline', { characterId: id }))))} data-testid="rest-decline">
            Not now
          </button>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/** "Ana", "Ana and Ben", "Ana, Ben and Cat". */
function listOf(names: string[]) {
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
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
        <Icon name="moon" size={18} />
        Long Rest for the party
      </button>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
