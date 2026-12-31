import { useMemo, useState } from 'react';
import { planMove } from '../../../shared/movement.ts';
import type { RoomState, Token } from '../../../shared/protocol.ts';
import { wayBeside, type WayUp } from '../../../shared/rampart.ts';
import type { GameStore } from '../game.ts';
import { formatDistance, useSettings } from '../settings.ts';
import { moveLeft } from './Combat.tsx';
import { combatInfo } from './fight.ts';

/**
 * A player's character stands by the stairs or a ladder of the wall: one tap to go up, or down.
 * In a fight it goes as far as its movement lets it (the server counts it).
 */
export function WallWayBar({ store, state, token }: { store: GameStore; state: RoomState; token: Token }) {
  const way = useMemo(() => wayBeside(state.place?.features, token), [state.place?.features, token]);
  const { combat, current } = combatInfo(state);
  const fighting = !!combat && combat.round > 0;
  if (!way || (fighting && current?.id !== token.id)) return null;
  return <GoBar store={store} state={state} token={token} way={way} fighting={fighting} />;
}

function GoBar({ store, state, token, way, fighting }: { store: GameStore; state: RoomState; token: Token; way: WayUp; fighting: boolean }) {
  const { unit } = useSettings();
  const [error, setError] = useState<string | null>(null);
  const left = fighting ? moveLeft(state, token).left : Infinity;
  // The furthest square of the way it can get to, the end of it first.
  const spots = useMemo(() => {
    const world = { board: state.board, place: state.place ? { ...state.place, doors: state.doors } : null, areas: state.areas, tokens: state.tokens };
    return way.path.map((to) => ({ to, plan: planMove(world, token, to) })).reverse();
  }, [way, token, state.board, state.place, state.doors, state.areas, state.tokens]);
  const whole = spots[0].plan;
  const go = spots.find((s) => !('error' in s.plan) && s.plan.route.squares > 0 && s.plan.route.squares * 5 <= left);
  const feet = 'error' in whole ? 0 : whole.route.squares * 5;
  return (
    <div className="stack-sm" data-testid="wall-way">
      <div className="entrance-bar">
        <div className="grow">
          <strong>{way.kind === 'stairs' ? 'The stairs of the wall' : 'A ladder on the wall'}</strong>
          {fighting && feet > 0 && <div className="hint">{`Takes ${formatDistance(feet, unit)} of movement`}</div>}
          {'error' in whole && <div className="hint">{whole.error}</div>}
        </div>
        <button
          className="button primary"
          disabled={!go}
          onClick={() => go && store.request('token:move', { tokenId: token.id, x: go.to.x, y: go.to.y }).then(() => setError(null), (e: Error) => setError(e.message))}
          data-testid="wall-go"
        >
          {way.going === 'up' ? 'Go up on the wall' : 'Come down from the wall'}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
