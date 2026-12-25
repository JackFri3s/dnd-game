import { read, write } from './storage.ts';

// Who this device is. It keeps a secret key, which only goes to the server (worker/devices.ts), so it
// can rejoin the same game after a reload; what others see of it is `myId`, which the server
// says. Everything is read again each time: another tab may have written it meanwhile.

// (not randomUUID: on a phone testing over plain http that isn't there)
const fresh = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');

/** For a browser that keeps nothing (a private window): the same key as long as the page is open. */
let unkept: string | undefined;

/** Two tabs that open together for the first time must end up with one key: whoever comes second finds it, or both take the last one written. */
async function makeKey(): Promise<string> {
  if (!read('dnd.key')) write('dnd.key', fresh());
  await new Promise((r) => setTimeout(r, 50)); // (what one tab writes takes a moment to reach the other)
  return read('dnd.key') ?? (unkept ??= fresh());
}

export async function deviceKey(): Promise<string> {
  const known = read('dnd.key') ?? unkept;
  if (known) return known;
  return navigator.locks ? navigator.locks.request('dnd.key', makeKey).catch(makeKey) : makeKey();
}

let me: string | null = null;
/** This device's member id (null: the server hasn't said yet). */
export const myId = () => me ?? read('dnd.id');

export function setMyId(id: string) {
  me = id;
  // (what it was before keys goes only once the server knows the key)
  if (write('dnd.id', id)) write('dnd.clientId', null);
}

/** What this device shows the server. The id it had before keys goes along until the server has answered. */
export async function credentials(): Promise<{ key: string; old?: string }> {
  const key = await deviceKey();
  const old = read('dnd.clientId');
  return { key, ...(old ? { old } : {}) };
}
