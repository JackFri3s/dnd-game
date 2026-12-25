import { useSyncExternalStore } from 'react';
import { read, write } from './storage.ts';

// Installing the game as an app: the browser's own button where it offers one (Chrome, Edge and
// Samsung Internet), and which steps to show where it doesn't (iPhone, iPad, Firefox).

/** The browser's offer to install (not in the standard types: only some browsers have it). */
interface InstallOffer extends Event {
  prompt: () => Promise<unknown>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const HIDDEN = 'dnd.install.hidden';
let offer: InstallOffer | null = null;
let hidden = read(HIDDEN) === 'yes';
let done = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

/** Whether this page runs as the installed app. */
export function installed(): boolean {
  // (a page put on the full screen by its own button counts as "fullscreen" too)
  if ((navigator as { standalone?: boolean }).standalone) return true; // iPhone and iPad
  return matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches && !document.fullscreenElement;
}

/** An iPhone or iPad (an iPad says it's a Mac, but one with a touch screen). */
export function isApple(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

/** How this device installs the game: with a button, with Apple's steps, from the browser's menu, or not (it is installed). */
export type InstallWay = 'button' | 'apple' | 'menu' | null;
const way = (): InstallWay => (done || installed() ? null : offer ? 'button' : isApple() ? 'apple' : 'menu');

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const useInstallWay = (): InstallWay => useSyncExternalStore(subscribe, way);
/** Whether the invitation was put away (for good: Settings still has it). */
export const useInviteHidden = (): boolean => useSyncExternalStore(subscribe, () => hidden);

export function hideInvite() {
  hidden = true;
  write(HIDDEN, 'yes');
  notify();
}

/** Asks the browser to install; it shows its own question. */
export async function install() {
  const o = offer;
  if (!o) return;
  await o.prompt();
  await o.userChoice;
  // (an offer works once: after a "no" the browser makes a new one when it sees fit)
  offer = null;
  notify();
}

/** Once, as early as possible: the browser makes its offer while the page loads. */
export function watchInstall() {
  window.addEventListener('beforeinstallprompt', (e) => {
    // (no banner of the browser's own over the game: the game asks, at a calm moment)
    e.preventDefault();
    offer = e as InstallOffer;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    done = true;
    notify();
  });
}
