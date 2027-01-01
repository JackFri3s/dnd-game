import { Component, StrictMode, Suspense, lazy, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { Home } from './pages/Home.tsx';
import { applyLook } from './settings.ts';
import { reportError, watchErrors } from './errors.ts';
import { startTranslation } from './i18n.ts';
import { watchInstall } from './install.ts';
import { keepNow } from './kept.ts';
import { lastGame, saidNotNow, wasAway } from './lastGame.ts';
import { watchVersions } from './update.ts';
import { UpdateCard } from './components/UpdateCard.tsx';

// Each page is downloaded only when it is opened: a phone joining a game never loads the
// Main Screen, and the Main Screen never loads the DM's tools.
const TableScreen = lazy(() => import('./pages/TableScreen.tsx').then((m) => ({ default: m.TableScreen })));
const JoinScreen = lazy(() => import('./pages/JoinScreen.tsx').then((m) => ({ default: m.JoinScreen })));
const SettingsPage = lazy(() => import('./pages/Settings.tsx').then((m) => ({ default: m.SettingsPage })));
const SignInPage = lazy(() => import('./pages/SignIn.tsx').then((m) => ({ default: m.SignInPage })));
const TestTable = lazy(() => import('./pages/TestTable.tsx').then((m) => ({ default: m.TestTable })));
// A hidden page for measuring how fast a device draws the map (it brings its own graphics library).
const SpeedTestPage = lazy(() => import('./pages/SpeedTest.tsx').then((m) => ({ default: m.SpeedTestPage })));

applyLook();
watchErrors();
watchInstall();
watchVersions();
// (a phone can put the app away without another word)
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && keepNow());
window.addEventListener('pagehide', keepNow);
void startTranslation();

// After a new version goes live, a part of the old one may no longer be there to download:
// reload once into the new version (the game carries on where it was).
const MISSING_PART = /dynamically imported module|Importing a module script failed|Failed to fetch dynamically/i;
function reloadIntoNewVersion(): boolean {
  try {
    const last = Number(sessionStorage.getItem('dnd.reloaded') ?? 0);
    if (Date.now() - last < 30_000) return false; // just did: don't loop
    sessionStorage.setItem('dnd.reloaded', String(Date.now()));
  } catch {
    // no storage: still reload once for this page
  }
  location.reload();
  return true;
}
window.addEventListener('vite:preloadError', (e) => {
  if (reloadIntoNewVersion()) e.preventDefault();
});

/** If a screen crashes: report it, and offer a reload instead of a blank page. */
class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown, info: { componentStack?: string | null }) {
    if (MISSING_PART.test(String((error as Error)?.message ?? error)) && reloadIntoNewVersion()) return;
    reportError(error, (info.componentStack ?? '').split('\n').slice(0, 4).join(' ').trim());
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="page center">
        <h2>Something went wrong</h2>
        <p className="hint">The problem has been reported. Your game is saved: reloading brings you back where you were.</p>
        <button className="button primary" onClick={() => location.reload()}>
          Reload
        </button>
      </main>
    );
  }
}

function App() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/table') return <TableScreen />;
  if (path === '/join') return <JoinScreen initialRole="player" />;
  if (path === '/dm') return <JoinScreen initialRole="dm" />;
  if (path === '/settings') return <SettingsPage />;
  if (path === '/signin') return <SignInPage />;
  if (path === '/test') return <TestTable />;
  if (path === '/speedtest') return <SpeedTestPage />;
  const start = (
    <>
      <Home />
      <UpdateCard />
    </>
  );
  // The app on the Home Screen opens here too: straight back into the game this device is in, or asking first.
  const last = lastGame();
  if (last && !saidNotNow(last) && (wasAway(last) || new URLSearchParams(location.search).has('app'))) return <JoinScreen initialRole="player" start={start} />;
  return start;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <Suspense fallback={<p className="hint center">Loading…</p>}>
        <App />
      </Suspense>
    </ErrorBoundary>
  </StrictMode>,
);
