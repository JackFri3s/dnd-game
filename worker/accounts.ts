import { DurableObject } from 'cloudflare:workers';

// Accounts: a DM signs in with a code or a link sent to their email address (email.ts), and their list of
// campaigns then follows them to every device they sign in on. Campaign keys keep
// working without an account.
//
// One Account object per email address, named by a hash of the address. It keeps the
// address (to show "signed in as…"), the campaign keys, sign-in emails waiting to be
// used (code and link hashed, 20 minutes) and the devices' sessions (hashed).

const LINK_MS = 20 * 60 * 1000;
const SESSION_MS = 365 * 24 * 60 * 60 * 1000;
const MAX_LINKS_PER_HOUR = 5;
/** Wrong codes before an email's code and link are void. */
const MAX_WRONG = 5;

async function sha256(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function normalEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/**
 * Who may ask for a sign-in email: the addresses in the SIGN_IN_ALLOWED secret, set in Cloudflare
 * (never in this public repo). None: signing in is off.
 */
export function signInAllowed(env: Env): string[] {
  const list = (env as Env & { SIGN_IN_ALLOWED?: string }).SIGN_IN_ALLOWED ?? '';
  return list.split(/[\s,;]+/).flatMap((a) => normalEmail(a) ?? []);
}

export const accountId = async (email: string) => sha256(`account:${email}`);

/** Eight digits (a phone shows its number keys for them): a hundred million, for five tries. */
function newDigits(): string {
  // (numbers past the last whole hundred million are left out, so every code is as likely)
  for (;;) {
    const [n] = crypto.getRandomValues(new Uint32Array(1));
    if (n < 4_200_000_000) return String(n % 100_000_000).padStart(8, '0');
  }
}

interface Pending {
  at: number;
}
/** An email that went out: its link, and its code for the device that asked for it (worker/devices.ts). */
interface Sent extends Pending {
  device: string | null;
  digits: string;
  wrong: number;
}

export class Account extends DurableObject<Env> {
  /** A new sign-in email's link (its secret part) and code; null when too many were asked for lately. */
  async startLogin(email: string, device: string | null): Promise<{ token: string; digits: string } | null> {
    const now = Date.now();
    const recent = ((await this.ctx.storage.get<number[]>('asked')) ?? []).filter((t) => now - t < 60 * 60 * 1000);
    if (recent.length >= MAX_LINKS_PER_HOUR) return null;
    await this.ctx.storage.put('asked', [...recent, now]);
    if (!(await this.ctx.storage.get('email'))) await this.ctx.storage.put({ email, createdAt: now });
    // Only the newest email a device asked for counts; what is too old goes.
    const old = [...(await this.ctx.storage.list<Sent>({ prefix: 'link:' }))].filter(([, l]) => now - l.at > LINK_MS || (device && l.device === device));
    if (old.length) await this.ctx.storage.delete(old.map(([k]) => k));
    const token = randomToken();
    const digits = newDigits();
    await this.ctx.storage.put(`link:${await sha256(token)}`, { at: now, device, digits: await sha256(`digits:${digits}`), wrong: 0 } satisfies Sent);
    return { token, digits };
  }

  /** Uses a sign-in link (once, and its code with it): a new session for the device, or null. */
  async finishLogin(token: string): Promise<{ session: string; email: string } | null> {
    const key = `link:${await sha256(token)}`;
    const link = await this.ctx.storage.get<Sent>(key);
    if (!link) return null;
    await this.ctx.storage.delete(key);
    return Date.now() - link.at > LINK_MS ? null : this.newSession();
  }

  /** The same with the code from the email, only on the device that asked for it. `wrong`: it can be tried again; `gone`: nothing (left) to try. */
  async finishWithDigits(device: string, digits: string): Promise<{ session: string; email: string } | 'wrong' | 'gone'> {
    const given = await sha256(`digits:${digits}`);
    // (from here to the end of the count only the storage is waited for: no try slips in between)
    const mine = [...(await this.ctx.storage.list<Sent>({ prefix: 'link:' }))].find(([, l]) => l.device === device && Date.now() - l.at <= LINK_MS);
    if (!mine) return 'gone';
    const [key, sent] = mine;
    if (sent.digits === given) {
      await this.ctx.storage.delete(key);
      return this.newSession();
    }
    const wrong = sent.wrong + 1;
    if (wrong >= MAX_WRONG) await this.ctx.storage.delete(key);
    else await this.ctx.storage.put(key, { ...sent, wrong });
    return wrong >= MAX_WRONG ? 'gone' : 'wrong';
  }

  private async newSession() {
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

  // A device remembers when the account it signed in to was made (`born`): after the account
  // is deleted, a new one for the same address shows nothing on a device from before.

  async born(): Promise<number | null> {
    return (await this.ctx.storage.get<number>('createdAt')) ?? null;
  }

  async campaigns(born: number): Promise<string[]> {
    if ((await this.born()) !== born) return [];
    return (await this.ctx.storage.get<string[]>('campaigns')) ?? [];
  }

  /** Forgets the address, the list of campaigns and every sign-in. The campaigns themselves stay. */
  async delete() {
    await this.ctx.storage.deleteAll();
  }

  async addCampaigns(born: number, keys: string[]) {
    if ((await this.born()) !== born) return;
    const list = await this.campaigns(born);
    const added = keys.filter((k) => !list.includes(k));
    if (added.length) await this.ctx.storage.put('campaigns', [...added, ...list]);
  }

  async removeCampaign(born: number, key: string) {
    if ((await this.born()) !== born) return;
    await this.ctx.storage.put('campaigns', (await this.campaigns(born)).filter((k) => k !== key));
  }
}
