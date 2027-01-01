import { useState } from 'react';
import type { RoomState } from '../../../shared/protocol.ts';
import type { GameStore } from '../game.ts';
import type { Camera } from './mapboard/types.ts';
import { CalibrationControls } from './CalibrationControls.tsx';
import { Icon } from './Icon.tsx';
import { autoFocus, shownView } from '../camera.ts';
import { updateSettings, useSettings } from '../settings.ts';
import { sound } from '../sound.ts';
import { AMBIENCES, MUSICS, SOUND_DEFAULTS, soundScene } from '../sounds.ts';
import type { SoundSettings } from '../../../shared/protocol.ts';

/**
 * DM, the Main Screen menu: what it shows (following the party, or what the DM points at),
 * the curtain, how it lies on the table, sound, and miniatures.
 */
export function MainScreenControls({ store, state, dmCamera, onCentre }: { store: GameStore; state: RoomState; dmCamera: Camera; onCentre: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const run = (p: Promise<unknown>) => p.then(() => setError(null), (e: Error) => setError(e.message));
  const mode = state.table.camera?.mode ?? 'auto';
  const miniatures = !!state.settings?.miniatures;
  const shown = shownView(state);
  const followZoom = state.table.camera?.zoom ?? 1;
  // Following: the zoom is a step closer or further than it would choose itself, and it keeps following.
  const zoom = (factor: number) =>
    run(
      mode === 'auto'
        ? store.request('view:mode', { mode: 'auto', zoom: Math.round(followZoom * factor * 100) / 100 })
        : store.request('view:set', { x: shown.x, y: shown.y, scale: Math.round(shown.scale * factor) }),
    );
  const nobody = mode === 'auto' && !autoFocus(state).length;

  return (
    <div className="stack-sm" data-testid="main-screen-controls">
      <h3 className="label-caps">What the Main Screen shows</h3>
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
          ? 'The Main Screen stays with whoever moved last, and in a fight with whoever’s turn it is, and shows who is near them. Zooming keeps it following. Dragging its frame on your map points it somewhere yourself.'
          : 'The Main Screen shows what you point it at. Drag the "Main Screen" frame on your map, or:'}
      </p>
      {nobody && <p className="hint" data-testid="table-nobody">No characters on the map yet: the Main Screen stays where you pointed it.</p>}
      <div className="button-row">
        <button className="button" onClick={() => run(store.request('view:set', { x: dmCamera.x, y: dmCamera.y, scale: Math.round(dmCamera.scale) }))} data-testid="table-show-mine">
          Show what I'm looking at
        </button>
        <button className="button" onClick={onCentre} title="Centre your map on what the Main Screen shows" data-testid="table-centre">
          <Icon name="target" size={16} />
          Find it on my map
        </button>
        {!miniatures && (
          <>
            <button className="button" onClick={() => zoom(1 / 1.25)} aria-label="Zoom the Main Screen out" data-testid="table-zoom-out">
              − Zoom out
            </button>
            <button className="button" onClick={() => zoom(1.25)} aria-label="Zoom the Main Screen in" data-testid="table-zoom-in">
              + Zoom in
            </button>
            {mode === 'auto' && followZoom !== 1 && (
              <button className="text-button" onClick={() => run(store.request('view:mode', { mode: 'auto', zoom: 1 }))} data-testid="table-zoom-reset">
                Usual zoom
              </button>
            )}
          </>
        )}
      </div>

      <h3 className="label-caps">Waiting</h3>
      <div className="button-row">
        <button
          className={`button ${state.table.curtain ? 'on' : ''}`}
          onClick={() => run(store.request('table:curtain', { on: !state.table.curtain }))}
          aria-pressed={!!state.table.curtain}
          title="Hide the Main Screen behind a waiting scene"
          data-testid="curtain-toggle"
        >
          <Icon name="curtain" size={16} />
          {state.table.curtain ? 'Open the curtain' : 'Close the curtain'}
        </button>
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
        The curtain hides the map behind a waiting scene. While preparing, the players' phones wait too, and monsters and people you add stay hidden from players until you
        show them (one by one, or all at once).
      </p>

      <h3 className="label-caps">On the table</h3>
      <label className="check">
        <input type="checkbox" checked={!!state.table.flat} onChange={() => run(store.request('table:flat', { on: !state.table.flat }))} data-testid="table-flat" />
        The Main Screen lies flat on the table
      </label>
      <p className="hint">
        {state.table.flat
          ? 'Players pick their seat around it, and their names and dice face them.'
          : 'Everything on it faces the bottom edge. Turn this on when players sit all around a screen lying flat.'}
      </p>

      <label className="check">
        <input type="checkbox" checked={state.settings.rollingDice !== false} onChange={(e) => run(store.request('campaign:settings', { settings: { rollingDice: e.target.checked } }))} data-testid="rolling-dice" />
        Rolling dice
      </label>
      <p className="hint">Rolls are thrown as dice over the map. Off: they show as cards.</p>

      <SoundControls state={state} set={(sound) => run(store.request('campaign:settings', { settings: { sound } }))} />

      <h3 className="label-caps">Miniatures</h3>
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

/** DM: what the Main Screen plays. "Automatic" picks from the place, the time, the weather and fights. */
function SoundControls({ state, set }: { state: RoomState; set: (s: SoundSettings) => void }) {
  const s = { ...SOUND_DEFAULTS, ...(state.settings.sound ?? {}) };
  const here = useSettings();
  const now = soundScene(state);
  const switchHere = (on: boolean) => {
    // (right inside the tap: phones and tablets allow sound only then)
    if (on) void sound.start();
    updateSettings({ dmSound: on ? 'on' : 'off' });
  };
  const label = (list: { id: string; label: string }[], id: string) => list.find((x) => x.id === id)?.label ?? id;
  return (
    <div className="stack-sm" data-testid="sound-controls">
      <h3 className="label-caps">Sound on the Main Screen</h3>
      <label className="field">
        <span>Sounds of the place</span>
        <select value={s.ambience} onChange={(e) => set({ ambience: e.target.value as SoundSettings['ambience'] })} data-testid="sound-ambience">
          <option value="auto">Automatic (now: {label(AMBIENCES, now.ambience)})</option>
          {AMBIENCES.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Music</span>
        <select value={s.music} onChange={(e) => set({ music: e.target.value as SoundSettings['music'] })} data-testid="sound-music">
          <option value="auto">Automatic (now: {label(MUSICS, now.music)})</option>
          {MUSICS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Volume</span>
        <input type="range" min={0} max={1} step={0.05} defaultValue={s.volume} onChange={(e) => set({ volume: Number(e.target.value) })} aria-label="Volume" data-testid="sound-volume" />
      </label>
      <label className="check">
        <input type="checkbox" checked={s.dice} onChange={(e) => set({ dice: e.target.checked })} /> Dice sounds
      </label>
      <p className="hint">The Main Screen starts its sound at the first tap or key press on it (browsers ask for that). It can be turned off in its Settings.</p>
      <label className="check">
        <input type="checkbox" checked={here.dmSound === 'on'} onChange={(e) => switchHere(e.target.checked)} data-testid="sound-here" /> Also play sound on this device
      </label>
      {here.dmSound === 'on' && (
        <label className="field">
          <span>Volume on this device</span>
          <input type="range" min={0} max={1} step={0.05} value={here.dmVolume} onChange={(e) => updateSettings({ dmVolume: Number(e.target.value) })} aria-label="Volume on this device" data-testid="sound-here-volume" />
        </label>
      )}
    </div>
  );
}
