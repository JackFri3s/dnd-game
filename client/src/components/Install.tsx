import { useEffect, useRef, useState } from 'react';
import type { GameStore } from '../game.ts';
import { hideInvite, install, isApple, useInstallWay, useInviteHidden, type InstallWay } from '../install.ts';
import { carryOver, isFreshDevice } from '../socket.ts';
import { Icon, type IconName } from './Icon.tsx';

function Step({ icon, children }: { icon: IconName; children: React.ReactNode }) {
  return (
    <li>
      <Icon name={icon} size={22} />
      <span className="grow">{children}</span>
    </li>
  );
}

/** How to install the game on this device: a button, or the steps. */
function InstallHow({ way }: { way: InstallWay }) {
  if (way === 'button') return <button type="button" className="button primary block" onClick={() => void install()} data-testid="install">Install</button>;
  if (way === 'apple')
    return (
      <ol className="install-steps" data-testid="install-steps">
        <Step icon="share">Tap Share. If you don't see it, tap the three dots first.</Step>
        <Step icon="plus">Choose "Add to Home Screen"</Step>
        <Step icon="check">Tap Add, then open it from there</Step>
      </ol>
    );
  return <p className="hint">In your browser's menu, choose "Install app" or "Add to Home screen".</p>;
}

/**
 * The invitation to install, on a player's phone: on the first page and in the lobby, so never
 * during a fight. "No, thanks" puts it away for good; Settings still has it.
 */
export function InstallInvite({ store }: { store?: GameStore }) {
  const way = useInstallWay();
  const hidden = useInviteHidden();
  // (phones and tablets: a laptop or a TV has it in Settings)
  if (hidden || (way !== 'button' && way !== 'apple') || !matchMedia('(pointer: coarse)').matches) return null;
  return (
    <section className="card install-card" data-testid="install-invite">
      <div className="install-head">
        <img src="/icon-192.png" alt="" width={56} height={56} />
        <span className="grow">
          <strong className="card-title">{way === 'apple' ? 'Put the game on your Home Screen' : 'Put the game on this phone'}</strong>
          <span className="hint block">Its own icon, the full screen, and your character without a connection.</span>
        </span>
      </div>
      <InstallHow way={way} />
      {store && way === 'apple' && (
        <>
          <p className="hint">The app starts empty. This code makes you the same player there:</p>
          <CarryCode store={store} />
        </>
      )}
      <button type="button" className="text-button" onClick={hideInvite} data-testid="install-hide">No, thanks</button>
    </section>
  );
}

/** In Settings: the same, for whenever they want it. */
export function InstallRow() {
  const way = useInstallWay();
  if (!way) return null;
  return (
    <div className="setting-row install-row" data-testid="install-row">
      <span className="grow">
        <span className="setting-name">Install as an app</span>
        <span className="hint block">Its own icon, the full screen, and your character without a connection.</span>
        <InstallHow way={way} />
        {isApple() && <span className="hint block">Already in a game? Get a code in the game's menu first ("Another phone"), so you stay the same player.</span>}
      </span>
    </div>
  );
}

/** The device someone plays on: a code that makes the app or a new phone theirs as well. */
export function CarryCode({ store }: { store: GameStore }) {
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  // (in the game's menu it opens at the bottom, out of sight)
  useEffect(() => {
    if (code || box.current?.closest('.game-menu')) box.current?.scrollIntoView({ block: 'nearest' });
  }, [code]);
  const get = () =>
    store.request('member:carry', {}).then(
      (r) => (setCode(r.code), setError(null)),
      (e: Error) => setError(e.message),
    );
  return (
    <div className="carry-code" ref={box} data-testid="carry">
      {code && (
        <>
          <strong className="carry-letters" translate="no" data-testid="carry-code">{spaced(code)}</strong>
          <span className="hint">Works once, for 10 minutes. Only for your own devices: whoever types it in plays as you. A phone you carried over to before stops being you then.</span>
        </>
      )}
      <button type="button" className={code ? 'text-button' : 'button block'} onClick={get} data-testid="carry-get">{code ? 'Make a new code' : 'Get my code'}</button>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/** "ABCDEFGHJK" as "ABCD EFG HJK": easier to read across from one device to the other. */
const spaced = (code: string) => [code.slice(0, 4), code.slice(4, 7), code.slice(7)].filter(Boolean).join(' ');

/** The new device, before anyone has joined on it: "I already play, here is my code". */
export function CarryOver({ button = false }: { button?: boolean }) {
  const [fresh] = useState(isFreshDevice);
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!fresh) return null;
  if (!open) return <button type="button" className={`${button ? 'button block' : 'text-button'} carry-open`} onClick={() => setOpen(true)} data-testid="carry-open">I already play on this phone or another one</button>;
  const letters = code.replace(/ /g, '');
  const go = () => {
    setBusy(true);
    carryOver(letters).then(
      // (who this device is, is read when the page opens)
      () => location.replace('/join'),
      (e: Error) => {
        setError(e.message);
        setBusy(false);
      },
    );
  };
  return (
    <section className="card stack-sm carry-over" data-testid="carry-over">
      <strong className="card-title">Go on as yourself</strong>
      <p className="hint">On the device you play on, open the game's menu and choose "Another phone". Type the code it shows here.</p>
      <input
        value={code}
        onChange={(e) => setCode(spaced(e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 10)))}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault(); // (it sits in the form for joining)
          if (letters.length === 10) go();
        }}
        placeholder="ABCD EFG HJK"
        aria-label="Your code"
        autoCapitalize="characters"
        autoComplete="off"
        data-testid="carry-input"
      />
      {error && <p className="error" data-testid="carry-error">{error}</p>}
      <button type="button" className="button primary block" disabled={busy || letters.length !== 10} onClick={go} data-testid="carry-go">Go on as me</button>
    </section>
  );
}
