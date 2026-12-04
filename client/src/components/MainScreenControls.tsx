import { useState } from 'react';
import type { RoomState } from '../../../shared/protocol.ts';
import type { GameStore } from '../game.ts';
import type { Camera } from './MapBoard.tsx';
import { CalibrationControls } from './CalibrationControls.tsx';

/** DM: what the Main Screen shows (following the party, or what the DM points at), and miniatures mode. */
export function MainScreenControls({ store, state, dmCamera }: { store: GameStore; state: RoomState; dmCamera: Camera }) {
  const [error, setError] = useState<string | null>(null);
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));
  const mode = state.table.camera?.mode ?? 'auto';
  const miniatures = !!state.settings?.miniatures;
  const shown = state.table.shown ?? { ...state.view, scale: state.table.camera?.scale ?? 40 };
  const zoom = (factor: number) => run(store.request('view:set', { x: shown.x, y: shown.y, scale: Math.round(shown.scale * factor) }));

  return (
    <div className="stack-sm" data-testid="main-screen-controls">
      <h4 className="section-label">What the Main Screen shows</h4>
      <div className="segmented">
        <button className={mode === 'auto' ? 'on' : ''} onClick={() => run(store.request('view:mode', { mode: 'auto' }))} data-testid="table-auto">
          Follow the party
        </button>
        <button className={mode === 'directed' ? 'on' : ''} onClick={() => run(store.request('view:mode', { mode: 'directed' }))} data-testid="table-directed">
          I choose
        </button>
      </div>
      <p className="hint">
        {mode === 'auto'
          ? 'The Main Screen frames the whole party, and in a fight follows whoever’s turn it is. Point it somewhere yourself at any time; come back here to let it follow again.'
          : 'The Main Screen shows what you point it at. Drag the "Main Screen" frame on your map, or:'}
      </p>
      <div className="button-row">
        <button className="button" onClick={() => run(store.request('view:set', { x: dmCamera.x, y: dmCamera.y, scale: Math.round(dmCamera.scale) }))} data-testid="table-show-mine">
          Show what I'm looking at
        </button>
        {mode === 'directed' && !miniatures && (
          <>
            <button className="button" onClick={() => zoom(1 / 1.25)} aria-label="Zoom the Main Screen out">
              − Zoom out
            </button>
            <button className="button" onClick={() => zoom(1.25)} aria-label="Zoom the Main Screen in">
              + Zoom in
            </button>
          </>
        )}
      </div>

      <h4 className="section-label">Preparing</h4>
      <div className="button-row">
        <button
          className={`button ${state.table.prep ? 'on' : ''}`}
          aria-pressed={!!state.table.prep}
          onClick={() => run(store.request('game:prep', { on: !state.table.prep }))}
          data-testid="prep-toggle"
        >
          {state.table.prep ? 'Preparing: done' : 'Prepare (players wait)'}
        </button>
        {state.tokens.some((t) => t.hidden) && (
          <button className="button" onClick={() => run(store.request('token:reveal-all', {}))} data-testid="reveal-all">
            Show all hidden ({state.tokens.filter((t) => t.hidden).length})
          </button>
        )}
      </div>
      <p className="hint">
        While preparing, the Main Screen and the players' phones show a waiting screen, and monsters and people you add stay hidden from players until you show them
        (one by one, or all at once).
      </p>

      <h4 className="section-label">Miniatures</h4>
      <div className="segmented">
        <button className={!miniatures ? 'on' : ''} onClick={() => run(store.request('campaign:settings', { settings: { miniatures: false } }))} data-testid="mode-digital">
          Fully digital
        </button>
        <button className={miniatures ? 'on' : ''} onClick={() => run(store.request('campaign:settings', { settings: { miniatures: true } }))} data-testid="mode-miniatures">
          Real miniatures
        </button>
      </div>
      <p className="hint">
        {miniatures
          ? 'The Main Screen stays at true size (5 feet = 1 inch, after calibrating) so miniatures fit; it moves but doesn’t zoom.'
          : 'The Main Screen zooms freely to show what matters. Switch to real miniatures to play with figures on the screen.'}
      </p>
      {miniatures && <CalibrationControls store={store} table={state.table} />}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
