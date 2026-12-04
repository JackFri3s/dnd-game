import { Component, StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { Home } from './pages/Home.tsx';
import { TableScreen } from './pages/TableScreen.tsx';
import { JoinScreen } from './pages/JoinScreen.tsx';
import { SettingsPage } from './pages/Settings.tsx';
import { SignInPage } from './pages/SignIn.tsx';
import { applyTheme } from './settings.ts';
import { reportError, watchErrors } from './errors.ts';
import { startTranslation } from './i18n.ts';

applyTheme();
watchErrors();
void startTranslation();

/** If a screen crashes: report it, and offer a reload instead of a blank page. */
class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown, info: { componentStack?: string | null }) {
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
  return <Home />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
