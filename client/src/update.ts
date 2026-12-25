import { useSyncExternalStore } from 'react';
import { APP_VERSION } from './errors.ts';
import { installed } from './install.ts';

// New versions. The server says which build it is as soon as a screen connects, so an open page
// that has grown old notices (GameStore.onVersion); the app's helper in the background
// (client/app/sw.js) notices too, and has the new files ready. Then people are asked
// (UpdateCard.tsx), never in a fight. Opening the app always gives the newest version by itself.

/** After "Later", an app that stays open asks again when it comes back into view after this long. */
const ASK_AGAIN_MS = 60 * 60 * 1000;
/** The first visit has enough to download: the files to keep come after that. */
const START_MS = 4000;

let ready = false;
let later = 0;
let asking = false;
const listeners = new Set<() => void>();
function notify() {
  asking = ready && (!later || Date.now() - later > ASK_AGAIN_MS);
  listeners.forEach((fn) => fn());
}

/** Whether a new version is ready and people haven't said "Later". */
export function useNewVersion(): boolean {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => asking,
  );
}

function found() {
  ready = true;
  notify();
}

export function updateLater() {
  later = Date.now();
  notify();
}

let registration: ServiceWorkerRegistration | undefined;

/** The server's version, as it says when a screen connects. */
export function serverVersion(version: string) {
  if (version === APP_VERSION) return;
  found();
  registration?.update().catch(() => {});
}

/** Which version waits in the background (null: it doesn't say). */
function versionOf(worker: ServiceWorker): Promise<string | null> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = (e) => resolve(String(e.data));
    setTimeout(() => resolve(null), 3000);
    worker.postMessage('version', [port2]);
  });
}

async function lookAtWaiting(reg: ServiceWorkerRegistration) {
  const waiting = reg.waiting;
  if (!waiting) return;
  const version = await versionOf(waiting);
  // (it doesn't say: the helper is being switched off (worker/app.ts), which is no new version)
  if (version === null) return;
  // This page is of that version already (it came from the server): nothing to ask, let it take over.
  if (version === APP_VERSION) waiting.postMessage('take-over');
  else found();
}

/** Into the new version: the helper that waits takes over first, so the page opens with its files even on bad Wi-Fi. */
export async function updateNow() {
  const waiting = registration?.waiting;
  if (waiting) {
    await new Promise<void>((resolve) => {
      waiting.addEventListener('statechange', () => waiting.state === 'activated' && resolve());
      setTimeout(resolve, 3000);
      waiting.postMessage('take-over');
    });
  }
  location.reload();
}

let started = false;
/** Keeps the app's files on this device from now on, and looks for new versions (for players, and wherever the app is installed). */
export function keepApp() {
  if (started || !import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  started = true;
  setTimeout(() => {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then(
      (reg) => {
        registration = reg;
        void lookAtWaiting(reg);
        // (registering alone doesn't look for a newer one: the server may have said so already, or the page came from what is kept)
        reg.update().catch(() => {});
        reg.addEventListener('updatefound', () => {
          const worker = reg.installing;
          // (the very first one has nothing to wait for: it doesn't stay in `waiting`)
          worker?.addEventListener('statechange', () => worker.state === 'installed' && void lookAtWaiting(reg));
        });
      },
      () => {}, // no connection, or not allowed (a private window): the app works without
    );
  }, START_MS);
}

/** Once, when the page opens. */
export function watchVersions() {
  if (installed()) keepApp();
  else if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistration().then((reg) => reg && keepApp(), () => {});
  // An app can stay open for days: it looks again whenever it comes back into view.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    notify();
    registration?.update().catch(() => {});
  });
}
