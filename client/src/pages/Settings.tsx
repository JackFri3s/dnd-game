import { APP_VERSION } from '../errors.ts';
import { AccountCard } from './SignIn.tsx';
import { LANGS, getLang, setLang } from '../i18n.ts';
import { artLevel } from '../art.ts';
import { settingsBack, useSettings, updateSettings, type DistanceUnit, type Look, type PanelSide, type Settings } from '../settings.ts';
import { Icon } from '../components/Icon.tsx';

const UNITS: { id: DistanceUnit; label: string; hint: string }[] = [
  { id: 'ft', label: 'Feet', hint: 'As in the rule books' },
  { id: 'm', label: 'Metres', hint: '5 ft = 1.5 m' },
];
const LOOKS: { id: Look; label: string; hint: string }[] = [
  { id: 'parchment', label: 'Parchment', hint: 'Old paper and red ink, for a bright room' },
  { id: 'candlelight', label: 'Candlelight', hint: 'The same pages, darker, for a dim room' },
];
const PANELS: { id: PanelSide; label: string }[] = [
  { id: 'auto', label: 'Automatic' },
  { id: 'bottom', label: 'Bottom' },
  { id: 'right', label: 'Right' },
  { id: 'left', label: 'Left' },
];
const GRAPHICS: { id: Settings['graphics']; label: string; hint: string }[] = [
  { id: 'auto', label: 'Automatic', hint: 'Picked for this device' },
  { id: 'low', label: 'Low', hint: 'Fastest · 2 MB' },
  { id: 'medium', label: 'Medium', hint: '6 MB' },
  { id: 'high', label: 'High', hint: '13 MB' },
  { id: 'ultra', label: 'Ultra', hint: 'Sharpest · 19 MB' },
];
const LEVEL_NAMES = { low: 'Low', medium: 'Medium', high: 'High', ultra: 'Ultra' } as const;

/** Settings for this device. */
export function SettingsPage() {
  const settings = useSettings();
  const back = settingsBack();
  return (
    <main className="page settings-page">
      <header className="page-header">
        <a href={back ?? '/'} className="back" data-testid="settings-back"><Icon name="chevronLeft" size={18} />
          {back ? 'Back to the game' : 'Back'}</a>
        <h1>Settings</h1>
      </header>
      <section className="card stack-sm" data-testid="language">
        <h2>Language</h2>
        <div className="segmented" translate="no">
          {LANGS.map((l) => (
            <button key={l.lang} type="button" className={getLang() === l.lang ? 'on' : ''} onClick={() => getLang() !== l.lang && setLang(l.lang)} data-testid={`lang-${l.lang}`}>
              {l.label}
            </button>
          ))}
        </div>
        <p className="hint">For this device. Names, what people write and the rules text stay as they are.</p>
      </section>

      <section className="card">
        <h2>Distances</h2>
        <p className="hint">How movement and ranges are shown on this device.</p>
        <div className="segmented" role="radiogroup" aria-label="Distances">
          {UNITS.map((u) => (
            <button
              key={u.id}
              role="radio"
              aria-checked={settings.unit === u.id}
              className={settings.unit === u.id ? 'on' : ''}
              onClick={() => updateSettings({ unit: u.id })}
            >
              {u.label}
              <small>{u.hint}</small>
            </button>
          ))}
        </div>
      </section>
      <section className="card">
        <h2>Dice</h2>
        <p className="hint">Roll real dice and type in what they show, or let the screen roll for you.</p>
        <div className="segmented" role="radiogroup" aria-label="Dice">
          {(
            [
              { id: 'screen', label: 'Roll on screen' },
              { id: 'real', label: 'I roll real dice' },
            ] as const
          ).map((d) => (
            <button key={d.id} role="radio" aria-checked={settings.dice === d.id} className={settings.dice === d.id ? 'on' : ''} onClick={() => updateSettings({ dice: d.id })} data-testid={`dice-${d.id}`}>
              {d.label}
            </button>
          ))}
        </div>
      </section>
      <section className="card">
        <h2>Appearance</h2>
        <p className="hint">How the screens look on this device.</p>
        <div className="segmented looks" role="radiogroup" aria-label="Appearance">
          {LOOKS.map((l) => (
            <button key={l.id} role="radio" aria-checked={settings.look === l.id} className={settings.look === l.id ? 'on' : ''} onClick={() => updateSettings({ look: l.id })} data-testid={`look-${l.id}`}>
              <LookPreview look={l.id} />
              {l.label}
              <small>{l.hint}</small>
            </button>
          ))}
        </div>
      </section>
      <section className="card" data-testid="graphics">
        <h2>Map quality</h2>
        <p className="hint">How sharp the map pictures are on this device. Sharper looks better but downloads more and needs a stronger device.</p>
        <div className="segmented" role="radiogroup" aria-label="Map quality">
          {GRAPHICS.map((g) => (
            <button key={g.id} role="radio" aria-checked={settings.graphics === g.id} className={settings.graphics === g.id ? 'on' : ''} onClick={() => updateSettings({ graphics: g.id })} data-testid={`graphics-${g.id}`}>
              {g.label}
              <small>{g.hint}</small>
            </button>
          ))}
        </div>
        {settings.graphics === 'auto' && <p className="hint" data-testid="graphics-auto-note">On this device: {LEVEL_NAMES[artLevel(false)]}</p>}
        <p className="hint">A change shows the next time the map loads.</p>
      </section>
      <section className="card">
        <h2>Controls during play</h2>
        <p className="hint">Where the buttons sit around the map. Automatic: at the side when the screen is wide, at the bottom when it's tall. You can also move them during play (in the menu on a phone).</p>
        <div className="segmented four" role="radiogroup" aria-label="Controls position">
          {PANELS.map((p) => (
            <button key={p.id} role="radio" aria-checked={settings.panel === p.id} className={settings.panel === p.id ? 'on' : ''} onClick={() => updateSettings({ panel: p.id })}>
              {p.label}
            </button>
          ))}
        </div>
      </section>
      <AccountCard />
      <p className="hint">Settings are saved on this device only. · Version <span translate="no">{APP_VERSION}</span></p>
    </main>
  );
}

/** A small picture of a look: a page with a heading, a line of text, a button and a seal. */
function LookPreview({ look }: { look: Look }) {
  return (
    <span className={`look-preview ${look}`} aria-hidden="true">
      <span className="lp-title">Aa</span>
      <span className="lp-line" />
      <span className="lp-line short" />
      <span className="lp-button" />
      <span className="lp-seal">15</span>
    </span>
  );
}
