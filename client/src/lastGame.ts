import { loadSession, saveSession } from './socket.ts';

// The game this phone or DM's device was in last time: straight back after a dropped connection or a
// reload, but after a longer time away it asks first (pages/GoBack.tsx).

export interface LastGame {
  role: 'player' | 'dm';
  code: string;
  /** The campaign's name, once this device has seen it. */
  name?: string;
  /** When this device was last in the game. */
  at?: number;
}

/** Shorter than this isn't being away: a phone throws a page away in the background, in the middle of a game. */
const AWAY_MS = 10 * 60_000;
const NOT_NOW = 'dnd.notnow';

/** The game this device was in last time, and in which role (never the Main Screen's: nobody can tap an answer there). */
export function lastGame(): LastGame | null {
  for (const role of ['dm', 'player'] as const) {
    const saved = loadSession(role);
    if (saved?.code) return { role, ...saved };
  }
  return null;
}

/** Whether this device was away from its game for a while. */
export const wasAway = (last: LastGame, now = Date.now()) => Math.abs(now - (last.at ?? 0)) > AWAY_MS;

/** This device is in its game right now. */
export function stillHere(role: LastGame['role'], code: string, name: string | undefined) {
  if (loadSession(role)?.code === code) saveSession({ code, name }, role);
}

/** "Not now" counts for this visit: the next page doesn't ask the same again. */
export function sayNotNow(code: string | null) {
  try {
    if (code) sessionStorage.setItem(NOT_NOW, code);
    else sessionStorage.removeItem(NOT_NOW);
  } catch {
    // (no storage: it asks again on the next page)
  }
}
export function saidNotNow(last: LastGame): boolean {
  try {
    return sessionStorage.getItem(NOT_NOW) === last.code;
  } catch {
    return false;
  }
}
