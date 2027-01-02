// Small, failure-proof browser storage helpers.

import { testSeat } from './testSeat.ts';

/** A test seat keeps everything under its own name (see testSeat.ts); these start out as the device's own. */
const TESTS = 'test.';
const STARTS_AS_DEVICE = new Set(['dnd.settings', 'dnd.lang', 'dnd.art']);
const own = (key: string) => (testSeat ? `${TESTS}${testSeat}.${key}` : key);

export function read(key: string): string | null {
  try {
    const value = localStorage.getItem(own(key));
    return value === null && testSeat && STARTS_AS_DEVICE.has(key) ? localStorage.getItem(key) : value;
  } catch {
    return null;
  }
}

/** Whether it was really stored (it isn't in private mode, or when it's full). */
export function write(key: string, value: string | null): boolean {
  try {
    if (value === null) localStorage.removeItem(own(key));
    else localStorage.setItem(own(key), value);
    return true;
  } catch {
    // storage unavailable (private mode): the app still works, it just can't auto-rejoin
    return false;
  }
}

/** Forgets the last test game: every test seat is somebody new again. */
export function forgetTests() {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(TESTS)) localStorage.removeItem(key);
  } catch {
    // no storage: there's nothing to forget
  }
}
