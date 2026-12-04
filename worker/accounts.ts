import { DurableObject } from 'cloudflare:workers';

// Accounts: a DM signs in with a link sent to their email address, and their list of
// campaigns then follows them to every device they sign in on. Campaign keys keep
// working without an account.
//
// One Account object per email address, named by a hash of the address. It keeps the
// address (to show "signed in as…"), the campaign keys, sign-in links waiting to be
// used (hashed, 20 minutes) and the devices' sessions (hashed).

const LINK_MS = 20 * 60 * 1000;
const SESSION_MS = 365 * 24 * 60 * 60 * 1000;
const MAX_LINKS_PER_HOUR = 5;

export async function sha256(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function normalEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

export const accountId = async (email: string) => sha256(`account:${email}`);

interface Pending {
  at: number;
}

export class Account extends DurableObject<Env> {
  /** A new sign-in link (its secret part); null when too many were asked for lately. */
  async startLogin(email: string): Promise<string | null> {
    const now = Date.now();
    const recent = ((await this.ctx.storage.get<number[]>('asked')) ?? []).filter((t) => now - t < 60 * 60 * 1000);
    if (recent.length >= MAX_LINKS_PER_HOUR) return null;
    await this.ctx.storage.put('asked', [...recent, now]);
    if (!(await this.ctx.storage.get('email'))) await this.ctx.storage.put({ email, createdAt: now });
    const token = randomToken();
    await this.ctx.storage.put(`link:${await sha256(token)}`, { at: now } satisfies Pending);
    return token;
  }

  /** Uses a sign-in link (once): a new session for the device, or null. */
  async finishLogin(token: string): Promise<{ session: string; email: string } | null> {
    const key = `link:${await sha256(token)}`;
    const link = await this.ctx.storage.get<Pending>(key);
    if (!link) return null;
    await this.ctx.storage.delete(key);
    if (Date.now() - link.at > LINK_MS) return null;
    const session = randomToken();
    await this.ctx.storage.put(`session:${await sha256(session)}`, { at: Date.now() } satisfies Pending);
    return { session, email: (await this.ctx.storage.get<string>('email'))! };
  }

  /** The address, if this session is good. */
  async check(session: string): Promise<string | null> {
    const s = await this.ctx.storage.get<Pending>(`session:${await sha256(session)}`);
    if (!s || Date.now() - s.at > SESSION_MS) return null;
    return (await this.ctx.storage.get<string>('email')) ?? null;
  }

  async signOut(session: string) {
    await this.ctx.storage.delete(`session:${await sha256(session)}`);
  }

  async campaigns(): Promise<string[]> {
    return (await this.ctx.storage.get<string[]>('campaigns')) ?? [];
  }

  async addCampaigns(keys: string[]) {
    const list = await this.campaigns();
    const added = keys.filter((k) => !list.includes(k));
    if (added.length) await this.ctx.storage.put('campaigns', [...added, ...list]);
  }

  async removeCampaign(key: string) {
    await this.ctx.storage.put('campaigns', (await this.campaigns()).filter((k) => k !== key));
  }
}

/** Sends the sign-in email (through Resend, when its key is set as a secret). */
export async function sendSignInEmail(env: Env, to: string, link: string): Promise<boolean> {
  const e = env as Env & { RESEND_API_KEY?: string; EMAIL_FROM?: string };
  if (!e.RESEND_API_KEY || !e.EMAIL_FROM) return false;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${e.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: e.EMAIL_FROM,
      to,
      subject: 'Your sign-in link',
      text: `Open this link to sign in (it works once, for 20 minutes):\n\n${link}\n\nIf you didn't ask for it, you can ignore this email.`,
      html: `<p>Open this link to sign in (it works once, for 20 minutes):</p><p><a href="${link}">Sign in</a></p><p style="color:#666">If you didn't ask for it, you can ignore this email.</p>`,
    }),
  });
  if (!res.ok) console.error('sign-in email failed', res.status, (await res.text()).slice(0, 300));
  return res.ok;
}
