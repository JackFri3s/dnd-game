import { DurableObject } from 'cloudflare:workers';

// Behind-the-scenes services: limits against spam and code guessing (Guard, one per
// visitor), the error log and the list of campaigns to back up (Ops, one in total),
// and the nightly backups of each campaign (Backups, one per campaign).

/** Counts what one visitor (IP address) does, to stop spam and guessing of game codes. */
export class Guard extends DurableObject<Env> {
  private counts = new Map<string, { start: number; n: number }>();

  /** Counts one more `kind`; false once more than `limit` happened within `windowMs`. */
  async hit(kind: string, limit: number, windowMs: number): Promise<boolean> {
    const now = Date.now();
    const c = this.counts.get(kind);
    if (!c || now - c.start > windowMs) {
      this.counts.set(kind, { start: now, n: 1 });
      return true;
    }
    c.n++;
    return c.n <= limit;
  }

  /** Whether `kind` is over its limit right now (without counting). */
  async over(kind: string, limit: number, windowMs: number): Promise<boolean> {
    const c = this.counts.get(kind);
    return !!c && Date.now() - c.start <= windowMs && c.n > limit;
  }
}

export interface ErrorReport {
  at: number;
  message: string;
  stack?: string;
  where?: string; // page and screen, e.g. "/join (player)"
  version?: string;
  agent?: string;
}

const MAX_ERRORS = 300;

/** One for the whole game: the error log and the list of campaigns to back up. */
export class Ops extends DurableObject<Env> {
  async logError(report: ErrorReport) {
    const list = ((await this.ctx.storage.get<ErrorReport[]>('errors')) ?? []).slice(-(MAX_ERRORS - 1));
    list.push(report);
    await this.ctx.storage.put('errors', list);
  }

  async errors(): Promise<ErrorReport[]> {
    return (await this.ctx.storage.get<ErrorReport[]>('errors')) ?? [];
  }

  async register(key: string) {
    if (await this.ctx.storage.get(`c:${key}`)) return;
    await this.ctx.storage.put(`c:${key}`, Date.now());
  }

  async campaigns(): Promise<string[]> {
    return [...(await this.ctx.storage.list({ prefix: 'c:' })).keys()].map((k) => k.slice(2));
  }
}

export interface BackupInfo {
  id: string;
  at: number;
  size: number;
}

const KEEP_BACKUPS = 30;
const CHUNK = 1_000_000; // storage values are limited in size: big backups are split

/** The nightly backups of one campaign, kept apart from the campaign itself. */
export class Backups extends DurableObject<Env> {
  async list(): Promise<BackupInfo[]> {
    return (await this.ctx.storage.get<BackupInfo[]>('list')) ?? [];
  }

  async lastAt(): Promise<number> {
    return (await this.list())[0]?.at ?? 0;
  }

  async add(json: string) {
    const info: BackupInfo = { id: crypto.randomUUID(), at: Date.now(), size: json.length };
    const entries: Record<string, unknown> = {};
    for (let i = 0; i * CHUNK < json.length; i++) entries[`b:${info.id}:${i}`] = json.slice(i * CHUNK, (i + 1) * CHUNK);
    entries[`n:${info.id}`] = Math.ceil(json.length / CHUNK);
    await this.ctx.storage.put(entries);
    const list = [info, ...(await this.list())];
    const dropped = list.slice(KEEP_BACKUPS);
    await this.ctx.storage.put('list', list.slice(0, KEEP_BACKUPS));
    for (const old of dropped) {
      const n = (await this.ctx.storage.get<number>(`n:${old.id}`)) ?? 0;
      await this.ctx.storage.delete([`n:${old.id}`, ...Array.from({ length: n }, (_, i) => `b:${old.id}:${i}`)]);
    }
  }

  async get(id: string): Promise<string | null> {
    const n = await this.ctx.storage.get<number>(`n:${id}`);
    if (!n) return null;
    let json = '';
    for (let i = 0; i < n; i++) json += (await this.ctx.storage.get<string>(`b:${id}:${i}`)) ?? '';
    return json;
  }
}
