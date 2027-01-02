import { useState } from 'react';
import { SCHOOL_KINDS } from '../../../shared/places.ts';
import type { RoomState } from '../../../shared/protocol.ts';
import type { GameStore } from '../game.ts';

/** Reminds the DM of players who are new and have no class yet, until they are somewhere they can learn one. */
export function NewPlayers({ store, state }: { store: GameStore; state: RoomState }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fresh = state.members.filter((m) => m.isNew && !state.characters.some((c) => c.ownerId === m.id));
  if (!fresh.length || state.combat || (state.phase === 'playing' && state.place?.schools?.length)) return null;

  async function start() {
    setBusy(true);
    setError(null);
    try {
      await store.request('place:generate', { kind: 'village', seed: Math.floor(Math.random() * 1e9), context: { description: '', mood: 'peaceful', size: 'medium', level: 1, schools: [...SCHOOL_KINDS] }, go: true });
      if (state.phase !== 'playing') await store.request('game:phase', { phase: 'playing' });
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  return (
    <div className="card stack-sm" data-testid="new-players">
      {fresh.map((m) => (
        <strong key={m.id}>{m.name} is new.</strong>
      ))}
      {error && <p className="error">{error}</p>}
      <button className="button primary block" onClick={start} disabled={busy}>
        {busy ? 'Making the village…' : 'Start on the tutorial map'}
      </button>
    </div>
  );
}
