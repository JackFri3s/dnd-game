import { useState } from 'react';
import type { RoomState } from '../../../shared/protocol.ts';
import { darkness, lightsOf } from '../../../shared/vision.ts';
import type { GameStore } from '../game.ts';
import { Icon } from './Icon.tsx';

/**
 * Whether the party stands in the dark with nothing to see by: no torch, no Darkvision,
 * no fire nearby. Then the Main Screen shows almost nothing (fog of war), and people
 * should know why.
 */
export function isTooDark(state: RoomState): boolean {
  const place = state.place;
  if (!place || !state.settings.fog) return false;
  const party = state.tokens.filter((t) => t.kind === 'player' && !t.hidden);
  if (!party.length) return false;
  if (party.some((t) => (t.light ?? 0) > 0 || (state.darkvision?.[t.id] ?? 0) > 0)) return false;
  const dark = darkness(place, state.settings.time);
  if (!party.every((t) => dark(t))) return false;
  // A fire or candle close by lights the room.
  const lights = lightsOf(place, state.tokens.filter((t) => t.kind !== 'player'));
  return !party.some((t) => lights.some((l) => Math.hypot(l.x - t.x, l.y - t.y) <= l.r + 2));
}

/** On the DM's device: it's pitch black for the party, and what to do about it. */
export function DarkHint({ store, state }: { store: GameStore; state: RoomState }) {
  const tooDark = isTooDark(state);
  // The DM may want it dark: "Leave it dark" hides the hint until the next place.
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!tooDark || dismissed === state.placeId) return null;
  const party = state.tokens.filter((t) => t.kind === 'player');
  const lightAll = () =>
    Promise.all(party.map((t) => store.request('token:light', { tokenId: t.id, light: 20 }))).then(
      () => setError(null),
      (e: Error) => setError(e.message),
    );
  return (
    <div className="box dark-hint" data-testid="dark-hint">
      <p>
        <strong>It's pitch dark here.</strong> Nobody in the party has a light or Darkvision, so the Main Screen shows almost
        nothing.
      </p>
      <p className="hint">Players can light a torch with the flame button on their phone, or you can do it for them.</p>
      <div className="row-buttons">
        <button className="button small primary" onClick={lightAll} data-testid="dark-torches">
          <Icon name="flame" size={18} />
          Give everyone a torch
        </button>
        <button className="text-button" onClick={() => setDismissed(state.placeId)} data-testid="dark-leave">
          Leave it dark
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
