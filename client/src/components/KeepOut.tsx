// Removing a player: just removed (they can join again with the code, e.g. after a mix-up), or
// removed and kept out until the DM lets them back in.
import type { GameStore } from '../game.ts';
import type { Member, RoomState } from '../../../shared/protocol.ts';

export function RemoveButtons({ store, player, run, note = '' }: { store: GameStore; player: Member; run: (p: Promise<unknown>) => void; note?: string }) {
  return (
    <>
      <button
        className="button small"
        onClick={() => confirm(`Remove ${player.name} from the game?${note}`) && run(store.request('dm:kick', { memberId: player.id }))}
        data-testid={`remove-${player.name}`}
      >
        Remove
      </button>
      <button
        className="button small danger"
        onClick={() => confirm(`Remove ${player.name} and keep them out until you let them back in?${note}`) && run(store.request('dm:kick', { memberId: player.id, keepOut: true }))}
        data-testid={`keep-out-${player.name}`}
      >
        Keep out
      </button>
    </>
  );
}

/** Players kept out of this game, each with a way back in. */
export function KeptOutList({ store, state, run }: { store: GameStore; state: RoomState; run: (p: Promise<unknown>) => void }) {
  const kept = state.keptOut ?? [];
  if (!kept.length) return null;
  return (
    <>
      <p className="hint">Kept out of this game:</p>
      <ul className="list" data-testid="kept-out">
        {kept.map((k) => (
          <li key={k.id}>
            <span className="grow">{k.name}</span>
            <button className="button small" onClick={() => run(store.request('dm:letBackIn', { memberId: k.id }))} data-testid={`let-in-${k.name}`}>
              Let back in
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
