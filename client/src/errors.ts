// Sends errors from any screen to the game server, so they can be found and fixed
// (see /api/errors in worker/index.ts). At most a few per page load.

declare const __APP_VERSION__: string;
export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';

let sent = 0;
const seen = new Set<string>();

export function reportError(error: unknown, where = '') {
  const e = error instanceof Error ? error : new Error(String(error));
  const key = e.message;
  if (sent >= 10 || seen.has(key)) return;
  seen.add(key);
  sent++;
  const role = ['/table', '/join', '/dm'].includes(location.pathname) ? location.pathname.slice(1) : 'page';
  fetch('/api/errors', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: e.message, stack: e.stack, where: `${location.pathname} (${role})${where ? ' · ' + where : ''}`, version: APP_VERSION }),
    keepalive: true,
  }).catch(() => {});
}

export function watchErrors() {
  window.addEventListener('error', (e) => reportError(e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => {
    // Refused requests are shown to the person already; only real crashes are reported.
    if (e.reason instanceof Error && /^(Not allowed|Connection lost)/.test(e.reason.message)) return;
    reportError(e.reason);
  });
}
