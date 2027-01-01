import { APP_VERSION } from '../errors.ts';
import { AccountRow } from './SignIn.tsx';
import { LANGS, getLang, setLang } from '../i18n.ts';
import { artLevel, forgetArtFit } from '../art.ts';
import { settingsBack, useSettings, updateSettings, type Look, type Settings } from '../settings.ts';
import { CC_BY_SOUNDS, KEVIN_MACLEOD } from '../sounds.ts';
import { Icon } from '../components/Icon.tsx';
import { InstallRow } from '../components/Install.tsx';

const LOOKS: { id: Look; label: string }[] = [
  { id: 'parchment', label: 'Parchment' },
  { id: 'candlelight', label: 'Candlelight' },
];
const GRAPHICS: { id: Settings['graphics']; label: string }[] = [
  { id: 'auto', label: 'Automatic' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'ultra', label: 'Ultra' },
];
const LEVEL_NAMES = { low: 'Low', medium: 'Medium', high: 'High', ultra: 'Ultra' } as const;

/** One setting: its name (and a short note) on the left, the choices on the right. */
function Row({ name, note, children, testId }: { name: string; note?: string; children: React.ReactNode; testId?: string }) {
  return (
    <div className="setting-row" data-testid={testId}>
      <span className="grow">
        <span className="setting-name">{name}</span>
        {note && <span className="hint block">{note}</span>}
      </span>
      <span className="pill-choices">{children}</span>
    </div>
  );
}

/** A choice in a row: a pill, the chosen one marked. */
function Pick({ on, onClick, children, testId }: { on: boolean; onClick: () => void; children: React.ReactNode; testId?: string }) {
  return (
    <button type="button" role="radio" aria-checked={on} className={`pill ${on ? 'on' : ''}`} onClick={onClick} data-testid={testId}>
      {children}
    </button>
  );
}

/** Settings for this device. */
export function SettingsPage() {
  const settings = useSettings();
  const back = settingsBack();
  return (
    <main className="sheet-desk settings-page" data-i18n="settings">
      <section className="sheet-page">
        <div className="topline">
          <a href={back ?? '/'} className="text-button back-link" data-testid="settings-back">
            <Icon name="chevronLeft" size={18} />
            {back ? 'Back to the game' : 'Back'}
          </a>
        </div>
        <h1 className="page-title">Settings</h1>
        <hr />
        <h3 className="label-caps">Look</h3>
        <div className="looks" role="radiogroup" aria-label="Look">
          {LOOKS.map((l) => (
            <button key={l.id} role="radio" aria-checked={settings.look === l.id} className={`card choice ${settings.look === l.id ? 'on' : ''}`} onClick={() => updateSettings({ look: l.id })} data-testid={`look-${l.id}`}>
              <LookPreview look={l.id} />
              <strong>{l.label}</strong>
            </button>
          ))}
        </div>

        <h3 className="label-caps">Playing</h3>
        <Row name="Dice">
          <Pick on={settings.dice === 'screen'} onClick={() => updateSettings({ dice: 'screen' })} testId="dice-screen">On screen</Pick>
          <Pick on={settings.dice === 'real'} onClick={() => updateSettings({ dice: 'real' })} testId="dice-real">My own</Pick>
        </Row>
        <Row name="Distances" note="5 ft = 1.5 m">
          <Pick on={settings.unit === 'ft'} onClick={() => updateSettings({ unit: 'ft' })}>Feet</Pick>
          <Pick on={settings.unit === 'm'} onClick={() => updateSettings({ unit: 'm' })}>Metres</Pick>
        </Row>
        <Row name="Sound" note="On the Main Screen: places, music, dice">
          <Pick on={settings.sound !== 'off'} onClick={() => updateSettings({ sound: 'on' })} testId="sound-on">On</Pick>
          <Pick on={settings.sound === 'off'} onClick={() => updateSettings({ sound: 'off' })} testId="sound-off">Off</Pick>
        </Row>
        <Row name="Living map" note="Wind, water, smoke and animals">
          <Pick on={settings.living === 'on'} onClick={() => updateSettings({ living: 'on' })} testId="living-on">On</Pick>
          <Pick on={settings.living === 'off'} onClick={() => updateSettings({ living: 'off' })} testId="living-off">Off</Pick>
        </Row>
        <Row name="Fight effects" note="Calm: no flashes or flickering light">
          <Pick on={settings.effects === 'full'} onClick={() => updateSettings({ effects: 'full' })} testId="effects-full">Full</Pick>
          <Pick on={settings.effects === 'calm'} onClick={() => updateSettings({ effects: 'calm' })} testId="effects-calm">Calm</Pick>
        </Row>
        <Row name="Blood">
          <Pick on={settings.blood === 'on'} onClick={() => updateSettings({ blood: 'on' })} testId="blood-on">On</Pick>
          <Pick on={settings.blood === 'off'} onClick={() => updateSettings({ blood: 'off' })} testId="blood-off">Off</Pick>
        </Row>

        <h3 className="label-caps">This device</h3>
        <Row name="Language" testId="language">
          <span className="pill-choices" translate="no">
            {LANGS.map((l) => (
              <Pick key={l.lang} on={getLang() === l.lang} onClick={() => getLang() !== l.lang && setLang(l.lang)} testId={`lang-${l.lang}`}>
                {l.label}
              </Pick>
            ))}
          </span>
        </Row>
        <Row name="Map detail" note={settings.graphics === 'auto' ? `Lower loads faster · now ${LEVEL_NAMES[artLevel(false)]}` : 'Lower loads faster'} testId="graphics">
          {GRAPHICS.map((g) => (
            <Pick key={g.id} on={settings.graphics === g.id} onClick={() => (forgetArtFit(), updateSettings({ graphics: g.id }))} testId={`graphics-${g.id}`}>
              {g.label}
            </Pick>
          ))}
        </Row>
        <InstallRow />
        <AccountRow />
        <a className="text-button" href="/test" data-testid="test-table-link">
          Test table: play a game by yourself
        </a>
        <details className="hint" data-testid="sound-credits">
          <summary>Who made the music and sounds</summary>
          <p>
            <span translate="no">{KEVIN_MACLEOD.map((t) => `“${t}”`).join(', ')}</span>: by{' '}
            <span translate="no">Kevin MacLeod</span> (<a href="https://incompetech.com" target="_blank" rel="noreferrer">incompetech.com</a>), licensed under{' '}
            <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">Creative Commons: By Attribution 4.0</a>. The volume was changed.
          </p>
          <p>
            {CC_BY_SOUNDS.map((c, i) => (
              <span key={c.url} translate="no">
                {i > 0 && ', '}
                <a href={c.url} target="_blank" rel="noreferrer">“{c.title}”</a> ({c.by})
              </span>
            ))}
            : <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">Creative Commons: By Attribution 4.0</a>. <span>Shortened and made as loud as the rest.</span>
          </p>
          <p>The other music and the sounds of places were given away freely by musicians and recordists on freesound.org and opengameart.org. Thank you!</p>
        </details>

        <div className="grow" />
        <hr />
        <footer className="sheet-foot">
          <span className="fine">Saved on this device</span>
          <span className="fine">
            Version <span translate="no">{APP_VERSION}</span>
          </span>
        </footer>
      </section>
    </main>
  );
}

/** A small picture of a look: a page with a heading, two lines of text, a seal and a button. */
function LookPreview({ look }: { look: Look }) {
  return (
    <span className={`look-preview ${look}`} aria-hidden="true">
      <span className="lp-title">Redby</span>
      <span className="lp-line" />
      <span className="lp-line short" />
      <span className="lp-button" />
      <span className="lp-seal" />
    </span>
  );
}
