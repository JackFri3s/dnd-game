import { useSyncExternalStore } from 'react';
import { forgetKept } from './kept.ts';
import { credentials } from './device.ts';
import { api, read, write } from './socket.ts';

// Signing in (optional): a link sent by email. The account keeps a DM's list of campaigns,
// so it follows them to every device they sign in on.

const KEY = 'dnd.account';

interface Stored {
  session: string;
  email: string;
}

const listeners = new Set<() => void>();
let current: Stored | null = (() => {
  try {
    return JSON.parse(read(KEY) ?? 'null') as Stored | null;
  } catch {
    return null;
  }
})();

function set(value: Stored | null) {
  current = value;
  write(KEY, value ? JSON.stringify(value) : null);
  listeners.forEach((l) => l());
}

/** Who is signed in on this device (null: nobody). */
export function useAccount(): { email: string } | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

/** Sends the sign-in link. While testing on this computer the server returns it instead. */
export function startSignIn(email: string) {
  return api<{ ok: true; link?: string }>('/api/auth/start', { method: 'POST', body: JSON.stringify({ email }) });
}

/** Uses the link (its part after #) on this device. */
export async function finishSignIn(code: string) {
  const res = await api<Stored>('/api/auth/finish', { method: 'POST', body: JSON.stringify({ code, ...(await credentials()) }) });
  set(res);
  return res;
}

export async function signOut() {
  const s = current;
  set(null);
  forgetKept();
  if (s) await api('/api/auth/signout', { method: 'POST', body: JSON.stringify({ session: s.session, ...(await credentials()) }) }).catch(() => {});
}

/** Checks the session is still good (it can be signed out elsewhere, or expire). */
export function checkAccount() {
  const s = current;
  if (!s) return;
  api<{ email: string }>('/api/auth/me', { method: 'POST', body: JSON.stringify({ session: s.session }) }).then(
    (r) => r.email !== s.email && set({ ...s, email: r.email }),
    (e: Error) => e.message === 'Signed out.' && set(null),
  );
}
