import { useEffect, useState, useSyncExternalStore } from 'react';
import { getLang } from './i18n.ts';
import { forgetKept } from './kept.ts';
import { credentials } from './device.ts';
import { api, read, write } from './socket.ts';

// Signing in (optional): a code or a link sent by email. The account keeps a DM's list of campaigns,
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

/** Whether this site can send sign-in emails yet (null: not known yet). */
export function useSignInOn(): boolean | null {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    api<{ on: boolean }>('/api/auth/ready', { method: 'POST' }).then(
      (r) => setOn(r.on),
      () => {},
    );
  }, []);
  return on;
}

/** The email this device waits for, kept because an installed app may be closed while its owner looks for the code. */
const ASKED = 'dnd.signin';
const ASKED_MS = 20 * 60 * 1000;
export function askedFor(): string | null {
  try {
    const { email, at } = JSON.parse(read(ASKED) ?? '') as { email: string; at: number };
    return Date.now() - at < ASKED_MS ? email : null;
  } catch {
    return null;
  }
}
export const forgetAsked = () => void write(ASKED, null);

/** Sends the sign-in email. While testing on this computer the server returns what it says instead. */
export async function startSignIn(email: string) {
  const res = await api<{ ok: true; link?: string; digits?: string }>('/api/auth/start', { method: 'POST', body: JSON.stringify({ email, lang: getLang(), ...(await credentials()) }) });
  write(ASKED, JSON.stringify({ email, at: Date.now() }));
  return res;
}

/** Uses the code from the email, on the device that asked for it. */
export async function finishWithCode(email: string, digits: string) {
  const res = await api<Stored>('/api/auth/finish', { method: 'POST', body: JSON.stringify({ email, digits, ...(await credentials()) }) });
  forgetAsked();
  set(res);
}

/** Uses the link (its part after #) on this device. */
export async function finishSignIn(code: string) {
  const res = await api<Stored>('/api/auth/finish', { method: 'POST', body: JSON.stringify({ code, ...(await credentials()) }) });
  forgetAsked();
  set(res);
  return res;
}

/** Signs out. The server first: if it can't be reached, the device stays signed in and can try again. */
export async function signOut() {
  const s = current;
  if (s) await api('/api/auth/signout', { method: 'POST', body: JSON.stringify({ session: s.session, ...(await credentials()) }) });
  set(null);
  forgetKept();
}

/** Deletes the account and its email address; this device keeps its campaigns. */
export async function deleteAccount() {
  const s = current;
  if (!s) return;
  await api('/api/auth/delete', { method: 'POST', body: JSON.stringify({ session: s.session, ...(await credentials()) }) });
  set(null);
  forgetKept();
}

/** Checks the session is still good (it can be signed out elsewhere, or expire). */
export function checkAccount() {
  const s = current;
  if (!s) return;
  void credentials()
    .then((c) => api<{ email: string }>('/api/auth/me', { method: 'POST', body: JSON.stringify({ session: s.session, ...c }) }))
    .then(
      (r) => r.email !== s.email && set({ ...s, email: r.email }),
      (e: Error) => e.message === 'Signed out.' && set(null),
    );
}
