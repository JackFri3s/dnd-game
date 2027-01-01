import { useState } from 'react';
import type { Music, RoomState, SoundSettings } from '../../../shared/protocol.ts';
import type { GameStore } from '../game.ts';
import { updateSettings, useSettings } from '../settings.ts';
import { sound } from '../sound.ts';
import { AMBIENCES, CUES, MUSIC, MUSICS, songTitle, SOUND_DEFAULTS, soundScene } from '../sounds.ts';
import { Icon } from './Icon.tsx';

const GAPS = [
  { id: 'none', label: 'None' },
  { id: 'short', label: 'Short' },
  { id: 'long', label: 'Long' },
] as const;
const LEVELS = [
  { key: 'volume', label: 'Everything' },
  { key: 'musicVolume', label: 'Music' },
  { key: 'placeVolume', label: 'Place' },
  { key: 'effectsVolume', label: 'Effects' },
  { key: 'diceVolume', label: 'Dice' },
] as const;
const MOODS = MUSICS.filter((m) => m.id !== 'off') as { id: Exclude<Music, 'off'>; label: string }[];
const label = (list: { id: string; label: string }[], id: string) => list.find((x) => x.id === id)?.label ?? id;

/** DM: everything the Main Screen plays. "Automatic" picks from the place, the time, the weather and fights. */
export function SoundPage({ store, state }: { store: GameStore; state: RoomState }) {
  const s = { ...SOUND_DEFAULTS, ...(state.settings.sound ?? {}) };
  const now = soundScene(state);
  const here = useSettings();
  const [picking, setPicking] = useState(false);
  const [mood, setMood] = useState<Exclude<Music, 'off'>>('town');
  const [error, setError] = useState<string | null>(null);
  const set = (change: SoundSettings) => void store.request('campaign:settings', { settings: { sound: change } }).then(() => setError(null), (e: Error) => setError(e.message));
  const file = state.playing?.music;
  const switchHere = (on: boolean) => {
    // (right inside the tap: phones and tablets allow sound only then)
    if (on) void sound.start();
    updateSettings({ dmSound: on ? 'on' : 'off' });
  };

  if (picking) {
    return (
      <div className="stack-sm" data-testid="song-list">
        <h3 className="label-caps">Pick a song</h3>
        <div className="segmented moods">
          {MOODS.map((m) => (
            <button key={m.id} className={mood === m.id ? 'on' : ''} onClick={() => setMood(m.id)}>
              {m.label}
            </button>
          ))}
        </div>
        {MUSIC[mood].map((f) => (
          <button key={f} className={`button song ${f === file ? 'on' : ''}`} onClick={() => set({ song: { file: f, n: Date.now() }, paused: false })}>
            <span translate="no">{songTitle(f)}</span>
            <Icon name={f === file ? 'speakerOn' : 'play'} size={16} />
          </button>
        ))}
        <p className="hint">After this song, the music carries on by itself.</p>
        <button className="button" onClick={() => setPicking(false)}>
          Back
        </button>
        {error && <p className="error">{error}</p>}
      </div>
    );
  }

  return (
    <div className="stack-sm" data-testid="sound-controls">
      <h3 className="label-caps">Music</h3>
      <div>
        <div className="song-now" data-testid="song-now">
          {file ? <span translate="no">{songTitle(file)}</span> : <span>No music playing</span>}
        </div>
      </div>
      <div className="button-row even">
        <button className="button" onClick={() => set({ paused: !s.paused })} aria-pressed={s.paused} data-testid="music-pause">
          <Icon name={s.paused ? 'play' : 'pause'} size={16} />
          {s.paused ? 'Play' : 'Pause'}
        </button>
        <button className="button" onClick={() => set({ skip: Date.now(), paused: false })} data-testid="music-next">
          <Icon name="next" size={16} />
          Next song
        </button>
      </div>
      <label className="field">
        <span>Kind of music</span>
        <select value={s.music} onChange={(e) => set({ music: e.target.value as SoundSettings['music'] })} data-testid="sound-music">
          <option value="auto">Automatic (now: {label(MUSICS, now.music)})</option>
          {MUSICS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </label>
      <button className="button" onClick={() => (setMood(now.music === 'off' ? 'town' : now.music), setPicking(true))} data-testid="pick-song">
        Pick a song
      </button>
      <span>Quiet between songs</span>
      <div className="segmented">
        {GAPS.map((g) => (
          <button key={g.id} className={s.gap === g.id ? 'on' : ''} onClick={() => set({ gap: g.id })} data-testid={`gap-${g.id}`}>
            {g.label}
          </button>
        ))}
      </div>

      <h3 className="label-caps">Sounds of the place</h3>
      <label className="field">
        <span>Place</span>
        <select value={s.ambience} onChange={(e) => set({ ambience: e.target.value as SoundSettings['ambience'] })} data-testid="sound-ambience">
          <option value="auto">Automatic (now: {label(AMBIENCES, now.ambience)})</option>
          {AMBIENCES.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
      </label>
      <button className="button" onClick={() => set({ reroll: Date.now() })} data-testid="place-next">
        <Icon name="next" size={16} />
        Another recording
      </button>

      <h3 className="label-caps">Play a sound now</h3>
      <div className="cue-grid">
        {CUES.map((c) => (
          <button key={c.file} className="button" onClick={() => set({ cue: { file: c.file, n: Date.now() } })}>
            {c.label}
          </button>
        ))}
      </div>

      <h3 className="label-caps">Volume</h3>
      {LEVELS.map(({ key, label }) => (
        <label className="level" key={key}>
          <span>{label}</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            defaultValue={key === 'diceVolume' && !s.dice ? 0 : s[key]}
            onChange={(e) => set({ [key]: Number(e.target.value), ...(key === 'diceVolume' ? { dice: Number(e.target.value) > 0 } : {}) })}
            data-testid={`sound-${key}`}
          />
        </label>
      ))}
      <p className="hint">The Main Screen starts its sound at the first tap or key press on it (browsers ask for that). It can be turned off in its Settings.</p>

      <h3 className="label-caps">This device</h3>
      <label className="check">
        <input type="checkbox" checked={here.dmSound === 'on'} onChange={(e) => switchHere(e.target.checked)} data-testid="sound-here" /> Also play sound on this device
      </label>
      {here.dmSound === 'on' && (
        <label className="level">
          <span>Volume here</span>
          <input type="range" min={0} max={1} step={0.05} value={here.dmVolume} onChange={(e) => updateSettings({ dmVolume: Number(e.target.value) })} data-testid="sound-here-volume" />
        </label>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
