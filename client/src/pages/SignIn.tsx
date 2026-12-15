import { useEffect, useState } from 'react';
import { checkAccount, finishSignIn, signOut, startSignIn, useAccount } from '../account.ts';
import { Icon } from '../components/Icon.tsx';

/** Settings → Account: sign in with an email link, or sign out. */
export function AccountCard() {
  const account = useAccount();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [testLink, setTestLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => checkAccount(), []);

  const send = () => {
    setBusy(true);
    startSignIn(email)
      .then(
        (r) => {
          setSent(true);
          setTestLink(r.link ?? null);
          setError(null);
        },
        (e: Error) => setError(e.message),
      )
      .finally(() => setBusy(false));
  };

  return (
    <section className="card stack-sm" data-testid="account">
      <h2>Account</h2>
      {account ? (
        <>
          <p>
            Signed in as <strong data-testid="account-email">{account.email}</strong>.
          </p>
          <p className="hint">Your campaigns are kept with your account: sign in on another device and they're there too.</p>
          <button className="button" onClick={() => void signOut()} data-testid="sign-out">
            Sign out on this device
          </button>
        </>
      ) : sent ? (
        <>
          <p>
            We sent a sign-in link to <strong>{email}</strong>. Open it on this device (it works once, for 20 minutes).
          </p>
          {testLink && (
            <p className="hint">
              Testing: <a href={testLink} data-testid="test-sign-in-link">open the link</a>
            </p>
          )}
          <button className="text-button" onClick={() => setSent(false)}>
            Use another address
          </button>
        </>
      ) : (
        <>
          <p className="hint">Optional, for Dungeon Masters: sign in so your campaigns follow you to every device. No password: we email you a link. Campaign keys keep working without an account.</p>
          <div className="row">
            <input
              className="grow"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && email && send()}
              placeholder="you@example.com"
              aria-label="Email address"
              data-testid="account-email-input"
            />
            <button className="button primary" onClick={send} disabled={!email || busy} data-testid="send-sign-in">
              Send link
            </button>
          </div>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

// The link works once: read it once per page load (effects can run twice).
const code = window.location.pathname === '/signin' ? window.location.hash.slice(1) : '';
let signingIn: ReturnType<typeof finishSignIn> | null = null;

/** /signin#…: the page the emailed link opens. */
export function SignInPage() {
  const [state, setState] = useState<{ email?: string; error?: string }>({});
  useEffect(() => {
    history.replaceState(null, '', '/signin'); // don't keep the link in the address bar
    if (!code) {
      setState({ error: 'This sign-in link is incomplete. Ask for a new one in Settings.' });
      return;
    }
    (signingIn ??= finishSignIn(code)).then(
      (r) => setState({ email: r.email }),
      (e: Error) => setState({ error: e.message }),
    );
  }, []);
  return (
    <main className="page" data-testid="sign-in-page">
      <header className="page-header">
        <a href="/" className="back"><Icon name="chevronLeft" size={18} />Home</a>
        <h1>Sign in</h1>
      </header>
      <section className="card stack-sm">
        {state.email ? (
          <>
            <p data-testid="signed-in">
              You're signed in as <strong>{state.email}</strong> on this device.
            </p>
            <a className="button primary" href="/">
              Continue
            </a>
          </>
        ) : state.error ? (
          <>
            <p className="error">{state.error}</p>
            <a className="button" href="/settings">
              Settings
            </a>
          </>
        ) : (
          <p className="hint">Signing in…</p>
        )}
      </section>
    </main>
  );
}
