import { useEffect, useState } from 'react';
import { checkAccount, finishSignIn, signOut, startSignIn, useAccount } from '../account.ts';
import { Icon } from '../components/Icon.tsx';

/** Settings: the account, one row (signed in as… / sign in). */
export function AccountRow() {
  const account = useAccount();
  useEffect(() => checkAccount(), []);
  return (
    <div className="setting-row" data-testid="account">
      <span className="grow">
        <span className="setting-name">Account</span>
        {account ? (
          <span className="hint block">
            Signed in as <strong data-testid="account-email">{account.email}</strong>
          </span>
        ) : (
          <span className="hint block">For Dungeon Masters: your campaigns on every device</span>
        )}
      </span>
      {account ? (
        <button className="pill" onClick={() => void signOut()} data-testid="sign-out">
          Sign out
        </button>
      ) : (
        <a className="pill" href="/signin" data-testid="open-sign-in">
          Sign in
        </a>
      )}
    </div>
  );
}

// The emailed link works once: read it once per page load (effects can run twice).
const code = window.location.pathname === '/signin' ? window.location.hash.slice(1) : '';
let signingIn: ReturnType<typeof finishSignIn> | null = null;

/**
 * /signin: a Dungeon Master asks for a sign-in link by email; /signin#… is the page that link
 * opens, which signs this device in.
 */
export function SignInPage() {
  // The link opened in this same tab (pasted, or the test server's link): only the part after #
  // changes, so load the page again to read it.
  useEffect(() => {
    const again = () => location.reload();
    window.addEventListener('hashchange', again);
    return () => window.removeEventListener('hashchange', again);
  }, []);
  return (
    <main className="sheet-desk">
      <section className="sheet-page sheet-form" data-testid="sign-in-page">
        <div className="topline">
          <a href="/settings" className="text-button back-link">
            <Icon name="chevronLeft" size={18} />
            Back
          </a>
        </div>
        <h1 className="page-title">Your campaigns, everywhere</h1>
        <hr />
        {code ? <FinishSignIn /> : <AskForLink />}
      </section>
    </main>
  );
}

function AskForLink() {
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

  if (account)
    return (
      <>
        <p className="lede">
          You're signed in as <strong>{account.email}</strong> on this device.
        </p>
        <div className="grow" />
        <div className="sheet-actions">
          <a className="button primary block big" href="/">Continue</a>
        </div>
      </>
    );
  if (sent)
    return (
      <>
        <p className="lede">
          We sent a sign-in link to <strong>{email}</strong>. Open it on this device: it works once, for 20 minutes.
        </p>
        {testLink && (
          <p className="hint">
            Testing: <a href={testLink} data-testid="test-sign-in-link">open the link</a>
          </p>
        )}
        <div className="grow" />
        <div className="sheet-actions">
          <button className="text-button" onClick={() => setSent(false)}>
            Use another address
          </button>
        </div>
      </>
    );
  return (
    <form
      className="sheet-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (email) send();
      }}
    >
      <p className="lede">For Dungeon Masters. Sign in and your campaigns open on any phone, tablet or laptop. No password: we email you a link.</p>
      <label className="field">
        <span className="label-caps">Email</span>
        <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" data-testid="account-email-input" />
        <span className="hint">Players never need this. Campaign keys keep working without an account.</span>
      </label>
      {error && <p className="error">{error}</p>}
      <div className="grow" />
      <div className="sheet-actions">
        <button className="button primary block big" disabled={!email || busy} data-testid="send-sign-in">
          Email me a link
        </button>
      </div>
    </form>
  );
}

function FinishSignIn() {
  const [state, setState] = useState<{ email?: string; error?: string }>({});
  useEffect(() => {
    history.replaceState(null, '', '/signin'); // don't keep the link in the address bar
    (signingIn ??= finishSignIn(code)).then(
      (r) => setState({ email: r.email }),
      (e: Error) => setState({ error: e.message }),
    );
  }, []);
  return state.email ? (
    <>
      <p className="lede" data-testid="signed-in">
        You're signed in as <strong>{state.email}</strong> on this device.
      </p>
      <div className="grow" />
      <div className="sheet-actions">
        <a className="button primary block big" href="/">
          Continue
        </a>
      </div>
    </>
  ) : state.error ? (
    <>
      <p className="error">{state.error}</p>
      <div className="grow" />
      <div className="sheet-actions">
        <a className="button block" href="/signin">
          Ask for a new link
        </a>
      </div>
    </>
  ) : (
    <p className="hint">Signing in…</p>
  );
}
