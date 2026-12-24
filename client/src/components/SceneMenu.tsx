import type { CampaignSettings, RoomState } from '../../../shared/protocol.ts';
import type { Weather } from '../../../shared/vision.ts';
import type { GameStore } from '../game.ts';
import { updateSettings, useSettings } from '../settings.ts';

type Fog = 'land' | 'open' | 'none';
const FOGS: { id: Fog; label: string; text: string }[] = [
  { id: 'land', label: 'Lay of the land', text: 'Players see the streets and buildings; creatures only when in sight.' },
  { id: 'open', label: 'Map open, creatures hidden', text: 'The whole map is shown; monsters stay hidden until seen.' },
  { id: 'none', label: 'No fog', text: 'Everyone sees everything.' },
];
const TIMES = [
  { id: 'morning', label: 'Morning', title: 'Daylight, the low sun of the morning' },
  { id: 'day', label: 'Day', title: 'Full daylight' },
  { id: 'evening', label: 'Evening', title: 'Still daylight, with the lamps coming on' },
  { id: 'night', label: 'Night', title: 'Dark: torches and lamps light the way' },
] as const;
const WEATHERS: { weather: Weather; label: string }[] = [
  { weather: 'clear', label: 'Clear' },
  { weather: 'rain', label: 'Rain' },
  { weather: 'snow', label: 'Snow' },
  { weather: 'fog', label: 'Fog' },
];
const PASS = [
  { minutes: 10, label: '10 min' },
  { minutes: 60, label: '1 hour' },
  { minutes: 480, label: '8 hours' },
];

const fogOf = (s: CampaignSettings): Fog => (!s.fog ? 'none' : s.fogLook === 'open' ? 'open' : 'land');
const timeOf = (s: CampaignSettings) => (s.time === 'night' ? 'night' : s.daylight === 'morning' ? 'morning' : s.daylight === 'evening' ? 'evening' : 'day');

/** The scene in a few words, for the DM's top bar: "Day · Clear · Lay of the land". */
export function sceneSummary(s: CampaignSettings) {
  return [TIMES.find((t) => t.id === timeOf(s))!.label, WEATHERS.find((w) => w.weather === s.weather)?.label ?? 'Clear', FOGS.find((f) => f.id === fogOf(s))!.label].join(' · ');
}

/** The DM's Scene menu: fog of war, time of day, weather, the grid, and letting time pass. */
export function SceneMenu({ store, state, run }: { store: GameStore; state: RoomState; run: (p: Promise<unknown>) => void }) {
  const s = state.settings;
  const set = (settings: Partial<CampaignSettings>) => run(store.request('campaign:settings', { settings }));
  const fog = fogOf(s);
  const time = timeOf(s);
  const { dmRoofs } = useSettings();
  return (
    <div className="stack-sm scene-menu" data-testid="sight-controls">
      <h3 className="label-caps">Fog</h3>
      <div className="stack-sm" role="radiogroup" aria-label="Fog">
        {FOGS.map((f) => (
          <button
            key={f.id}
            role="radio"
            aria-checked={fog === f.id}
            className={`card choice fog-choice ${fog === f.id ? 'on' : ''}`}
            onClick={() => set(f.id === 'none' ? { fog: false } : { fog: true, fogLook: f.id })}
            data-testid={`fog-${f.id}`}
          >
            <strong>{f.label}</strong>
            <span className="hint">{f.text}</span>
          </button>
        ))}
      </div>
      {fog !== 'none' && (
        <div className="row-buttons">
          <button className="text-button" onClick={() => run(store.request('fog:reset', { reveal: true }))} data-testid="fog-reveal" title="Players see the whole map as explored">
            Show the whole map
          </button>
          <button className="text-button" onClick={() => confirm('Forget what the party has explored here?') && run(store.request('fog:reset', { reveal: false }))}>
            Forget explored
          </button>
        </div>
      )}
      <h3 className="label-caps">Time of day</h3>
      <div className="segmented" role="group" aria-label="Time of day">
        {TIMES.map((t) => (
          <button
            key={t.id}
            className={time === t.id ? 'on' : ''}
            title={t.title}
            onClick={() => set(t.id === 'night' ? { time: 'night' } : { time: 'day', daylight: t.id === 'day' ? 'midday' : t.id })}
            data-testid={`time-${t.id}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <h3 className="label-caps">Weather</h3>
      <div className="segmented" role="group" aria-label="Weather">
        {WEATHERS.map((w) => (
          <button key={w.weather} className={s.weather === w.weather ? 'on' : ''} onClick={() => set({ weather: w.weather })} data-testid={`weather-${w.weather}`}>
            {w.label}
          </button>
        ))}
      </div>
      {!state.combat && (
        <div className="row pass-time" data-testid="time-pass">
          <span className="hint grow">Pass time</span>
          {PASS.map((x) => (
            <button key={x.minutes} className="button small" onClick={() => run(store.request('time:pass', { minutes: x.minutes }))} title="Spells and effects that last that long end" data-testid={`time-pass-${x.minutes}`}>
              {x.label}
            </button>
          ))}
        </div>
      )}
      {/* Saved with the campaign: every screen shows (or hides) the squares. */}
      <label className="check grid-check">
        <input type="checkbox" checked={s.grid !== false} onChange={() => set({ grid: s.grid === false })} data-testid="grid-toggle" />
        Show the grid on every screen
      </label>
      {/* Kept on this device only: the Main Screen and the phones keep their roofs. */}
      <label className="check">
        <input type="checkbox" checked={dmRoofs === 'on'} onChange={() => updateSettings({ dmRoofs: dmRoofs === 'on' ? 'off' : 'on' })} data-testid="roofs-toggle" />
        Show roofs on my map (only this screen)
      </label>
    </div>
  );
}
