import { useEffect, useState } from 'react';

/** The browser's offer to install the app (Chrome, Edge, Android), kept until used. */
type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

function useInstall() {
  const [offer, setOffer] = useState<InstallPrompt | null>(null);
  const standalone = typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true);
  useEffect(() => {
    const keep = (e: Event) => {
      e.preventDefault();
      setOffer(e as InstallPrompt);
    };
    window.addEventListener('beforeinstallprompt', keep);
    return () => window.removeEventListener('beforeinstallprompt', keep);
  }, []);
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes('Mac') && navigator.maxTouchPoints > 1);
  return { offer, standalone, apple, used: () => setOffer(null) };
}

export function Home() {
  const install = useInstall();
  return (
    <main className="page home">
      <section className="hero-card">
        <svg className="crest" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
          <path d="M32 4 56 18v28L32 60 8 46V18z M32 4 20 26h24z M20 26 8 46 M44 26l12 20 M20 26l12 34 12-34 M8 18l12 8 M56 18l-12 8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
        </svg>
        <h1 className="title">dnd</h1>
        <p className="subtitle">Play D&amp;D together at one table: a shared map on a TV, the players on their phones, the Dungeon Master on a tablet or laptop.</p>
        <nav className="menu">
          <a className="menu-item main" href="/join">
            <strong>Join a game</strong>
            <span>As a player or as the Dungeon Master, with the code on the Main Screen.</span>
          </a>
          <a className="menu-item" href="/table">
            <strong>Main Screen</strong>
            <span>Use this device as the shared map everyone sees: a TV or monitor on or by the table.</span>
          </a>
          <a className="menu-item" href="/settings">
            <strong>Settings</strong>
            <span>Language, your account, feet or metres, and the look.</span>
          </a>
        </nav>
      </section>
      {!install.standalone && (
        <section className="card stack-sm install-hint" data-testid="install-hint">
          <strong>Put it on your home screen</strong>
          {install.offer ? (
            <>
              <span className="hint">It then opens like an app, full screen.</span>
              <button
                className="button"
                onClick={() => {
                  void install.offer!.prompt();
                  install.used();
                }}
                data-testid="install-app"
              >
                Install the app
              </button>
            </>
          ) : install.apple ? (
            <span className="hint">In Safari, tap Share, then “Add to Home Screen”. It then opens like an app, full screen.</span>
          ) : (
            <span className="hint">Use your browser’s menu: “Install app” or “Add to Home screen”. It then opens like an app, full screen.</span>
          )}
        </section>
      )}
      <p className="hint credits">
        Includes material from the System Reference Document 5.2.1 by Wizards of the Coast LLC, licensed under{' '}
        <a href="https://creativecommons.org/licenses/by/4.0/legalcode">CC BY 4.0</a>.
      </p>
    </main>
  );
}
