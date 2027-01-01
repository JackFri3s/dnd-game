import { useEffect, useState } from 'react';
import { askedFor, checkAccount, deleteAccount, finishSignIn, finishWithCode, forgetAsked, signOut, startSignIn, useAccount, useSignInOn } from '../account.ts';
import { Icon } from '../components/Icon.tsx';

/** Settings: the account, one row (signed in as… / sign in). Hidden while the site can't send email. */
export function AccountRow() {
  const account = useAccount();
  const on = useSignInOn();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => checkAccount(), []);
  if (!account && !on) return null;
  const remove = () =>
    confirm('Delete your account and its email address? You are signed out everywhere. This device keeps its campaigns; your other devices may need the campaign key.') &&
    deleteAccount().catch((e: Error) => setError(e.message));
  return (
    <div className="setting-row" data-testid="account">
      <span className="grow">
        <span className="setting-name">Account</span>
        {account ? (
          <>
            <span className="hint block">
              Signed in as <strong data-testid="account-email">{account.email}</strong>
            </span>
            <button className="text-button danger" onClick={() => void remove()} data-testid="delete-account">
              Delete account
            </button>
            {error && <span className="error block">{error}</span>}
          </>
        ) : (
          <span className="hint block">For Dungeon Masters: your campaigns on every device</span>
        )}
      </span>
      {account ? (
        <button className="pill" onClick={() => void signOut().catch((e: Error) => setError(e.message))} data-testid="sign-out">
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

// The link's secret part, read before it is taken out of the address.
const code = window.location.pathname === '/signin' ? window.location.hash.slice(1) : '';

/**
 * /signin: a Dungeon Master asks for an email and types in the code it holds; /signin#… is the
 * page the link in it opens, which signs that device in.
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
        {code ? <FinishSignIn /> : <AskForEmail />}
      </section>
    </main>
  );
}

function SignedIn({ email }: { email: string }) {
  return (
    <>
      <p className="lede" data-testid="signed-in">
        You're signed in as <strong translate="no">{email}</strong> on this device.
      </p>
      <div className="grow" />
      <div className="sheet-actions">
        <a className="button primary block big" href="/">Continue</a>
      </div>
    </>
  );
}

function AskForEmail() {
  const account = useAccount();
  const on = useSignInOn();
  const [email, setEmail] = useState(() => askedFor() ?? '');
  const [sent, setSent] = useState(() => !!askedFor());
  const [test, setTest] = useState<{ link?: string; digits?: string }>({});
  const [digits, setDigits] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => checkAccount(), []);

  const run = (p: Promise<void>) => {
    setBusy(true);
    setError(null);
    p.catch((e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  const send = () =>
    run(
      startSignIn(email).then((r) => {
        setSent(true);
        setTest(r);
        setDigits('');
      }),
    );

  if (account) return <SignedIn email={account.email} />;
  if (on === false) return <p className="lede">Signing in by email isn't set up on this site yet. Campaign keys work without it.</p>;
  if (sent)
    return (
      <form
        className="sheet-form"
        onSubmit={(e) => {
          e.preventDefault();
          run(finishWithCode(email, digits));
        }}
      >
        <p className="lede">
          We sent an email to <strong translate="no">{email}</strong>. Type in the code from it here.
        </p>
        <label className="field">
          <span className="label-caps">Code from the email</span>
          <input
            className="sign-in-code"
            value={digits}
            onChange={(e) => setDigits(spaced(e.target.value))}
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="1234 5678"
            data-testid="sign-in-code"
          />
          <span className="hint">It works once, for 20 minutes. Nothing there? Look in your spam folder. The link in the email signs in the device you open it on.</span>
        </label>
        {test.link && (
          <p className="hint">
            Testing: <span data-testid="test-sign-in-code">{test.digits}</span> <a href={test.link} data-testid="test-sign-in-link">open the link</a>
          </p>
        )}
        {error && <p className="error" data-testid="sign-in-error">{error}</p>}
        <div className="grow" />
        <div className="sheet-actions">
          <button className="button primary block big" disabled={digits.length !== 9 || busy} data-testid="use-sign-in-code">
            Sign in
          </button>
          <button type="button" className="text-button" disabled={busy} onClick={send}>
            Send a new email
          </button>
          <button
            type="button"
            className="text-button"
            onClick={() => {
              forgetAsked();
              setSent(false);
              setError(null);
            }}
          >
            Use another address
          </button>
        </div>
      </form>
    );
  return (
    <form
      className="sheet-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (email) send();
      }}
    >
      <p className="lede">For Dungeon Masters. Sign in and your campaigns open on any phone, tablet or laptop. No password: we email you a code.</p>
      <label className="field">
        <span className="label-caps">Email</span>
        <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" data-testid="account-email-input" />
        <span className="hint">Players never need this. Campaign keys keep working without an account.</span>
      </label>
      {error && <p className="error" data-testid="sign-in-error">{error}</p>}
      <div className="grow" />
      <div className="sheet-actions">
        <button className="button primary block big" disabled={!email || busy} data-testid="send-sign-in">
          Email me a code
        </button>
      </div>
    </form>
  );
}

/** "12345678" as "1234 5678", as it stands in the email. */
const spaced = (typed: string) => typed.replace(/\D/g, '').slice(0, 8).replace(/^(\d{4})(?=\d)/, '$1 ');

function FinishSignIn() {
  const [state, setState] = useState<{ email?: string; error?: string; busy?: boolean }>({});
  useEffect(() => history.replaceState(null, '', '/signin'), []); // don't keep the link in the address bar
  // Only on a tap: opening the link alone (a mail scanner, or a link someone else sent) does nothing.
  const use = () => {
    setState({ busy: true });
    finishSignIn(code).then(
      (r) => setState({ email: r.email }),
      (e: Error) => setState({ error: e.message }),
    );
  };
  return state.email ? (
    <SignedIn email={state.email} />
  ) : state.error ? (
    <>
      <p className="error">{state.error}</p>
      <div className="grow" />
      <div className="sheet-actions">
        <a className="button block" href="/signin">
          Ask for a new email
        </a>
      </div>
    </>
  ) : (
    <>
      <p className="lede">Sign in on this device? Only do this if you asked for the email yourself.</p>
      <div className="grow" />
      <div className="sheet-actions">
        <button className="button primary block big" disabled={state.busy} onClick={use} data-testid="use-sign-in-link">
          Sign in
        </button>
      </div>
    </>
  );
}
