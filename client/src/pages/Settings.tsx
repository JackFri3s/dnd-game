import { APP_VERSION } from '../errors.ts';
import { AccountCard } from './SignIn.tsx';
import { LANGS, getLang, setLang } from '../i18n.ts';
import { settingsBack, useSettings, updateSettings, type DistanceUnit, type PanelSide, type Style, type Theme } from '../settings.ts';

const UNITS: { id: DistanceUnit; label: string; hint: string }[] = [
  { id: 'ft', label: 'Feet', hint: 'As in the rule books' },
  { id: 'm', label: 'Metres', hint: '5 ft = 1.5 m' },
];
const STYLES: { id: Style; label: string; hint: string }[] = [
  { id: 'fantasy', label: 'Fantasy', hint: 'Dark, with gold trim' },
  { id: 'minimal', label: 'Minimal', hint: 'Clean black, white and grey' },
  { id: 'parchment', label: 'Parchment', hint: 'Fantasy, aged paper and ink' },
];
const PANELS: { id: PanelSide; label: string }[] = [
  { id: 'auto', label: 'Automatic' },
  { id: 'bottom', label: 'Bottom' },
  { id: 'right', label: 'Right' },
  { id: 'left', label: 'Left' },
];
const THEMES: { id: Theme; label: string }[] = [
  { id: 'auto', label: 'Automatic' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];

/** Settings for this device. */
export function SettingsPage() {
  const settings = useSettings();
  const back = settingsBack();
  return (
    <main className="page">
      <header className="page-header">
        <a href={back ?? '/'} className="back" data-testid="settings-back">{back ? '← Back to the game' : '← Back'}</a>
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
        <div className="segmented" role="radiogroup" aria-label="Style">
          {STYLES.map((s) => (
            <button
              key={s.id}
              role="radio"
              aria-checked={settings.style === s.id}
              className={settings.style === s.id ? 'on' : ''}
              onClick={() => updateSettings({ style: s.id, styleChosen: true })}
              data-testid={`style-${s.id}`}
            >
              {s.label}
              <small>{s.hint}</small>
            </button>
          ))}
        </div>
        <div className="segmented" role="radiogroup" aria-label="Light or dark" data-i18n="theme" data-testid="theme">
          {THEMES.map((t) => (
            <button
              key={t.id}
              role="radio"
              aria-checked={settings.theme === t.id}
              className={settings.theme === t.id ? 'on' : ''}
              disabled={settings.style === 'fantasy'}
              onClick={() => updateSettings({ theme: t.id })}
            >
              {t.label}
            </button>
          ))}
        </div>
        {settings.style === 'fantasy' && <p className="hint">Fantasy is always dark. Light or dark is for the other styles.</p>}
      </section>
      <section className="card">
        <h2>Controls during play</h2>
        <p className="hint">Where the buttons sit around the map. Automatic: at the side when the screen is wide, at the bottom when it's tall. You can also move them during play (in the menu on a phone).</p>
        <div className="segmented" role="radiogroup" aria-label="Controls position">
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
