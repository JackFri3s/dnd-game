import {
  type Aiming,
  CLOSE_KICKED,
  CLOSE_NO_ROOM,
  CLOSE_REPLACED,
  CODE_LENGTH,
  type RequestName,
  type Requests,
  type Role,
  type RoomPeek,
  type RoomState,
  type ServerMessage,
  type ReactionCard,
  type Strike,
  type DiceRoll,
} from '../../shared/protocol.ts';
import { credentials, deviceKey, setMyId } from './device.ts';
import { forgetKept } from './kept.ts';
import { read, write } from './storage.ts';

export { read, write };

export interface SavedSession {
  code: string;
  /** The campaign's name (phones and the DM's device). */
  name?: string;
  /** When this device was last in the game. */
  at?: number;
}
export function loadSession(role: Role): SavedSession | null {
  try {
    return JSON.parse(read(`dnd.session.${role}`) ?? 'null');
  } catch {
    return null;
  }
}
export function saveSession(session: SavedSession | null, role: Role) {
  // Left, removed or in another game: what was kept of the old one to read offline goes too.
  if (role === 'player' && session?.code !== loadSession('player')?.code) forgetKept();
  write(`dnd.session.${role}`, session ? JSON.stringify({ ...session, at: Date.now() }) : null);
}

// ---- HTTP ----
/** An error from the server, with its HTTP status (404: no such game). */
export type ApiError = Error & { status?: number };

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers: { 'content-type': 'application/json' } });
  } catch {
    throw new Error('Could not reach the server. Check your connection.');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error ?? 'Something went wrong.'), { status: res.status }) as ApiError;
  return body as T;
}

export const createRoom = async () =>
  api<{ code: string }>('/api/rooms', { method: 'POST', body: JSON.stringify(await credentials()) });
export const peekRoom = (code: string) => api<RoomPeek>(`/api/rooms/${code}`);

// ---- carrying a player over to the installed app or a new phone (worker/room/carry.ts) ----

/** Whether nobody has played on this device yet: only then may it become someone's other device. */
export const isFreshDevice = () => !['dnd.name', 'dnd.account', 'dnd.session.player', 'dnd.session.dm', 'dnd.session.table'].some((k) => read(k));

/** Uses the code from the device someone plays on: this one is theirs too from now on. The page has to open again for it. */
export async function carryOver(typed: string) {
  const letters = typed.toUpperCase().replace(/[^A-Z]/g, '');
  const code = letters.slice(0, CODE_LENGTH);
  const { id, name } = await api<{ id: string; name: string }>(`/api/rooms/${code}/carry`, { method: 'POST', body: JSON.stringify({ code: letters.slice(CODE_LENGTH), key: await deviceKey() }) });
  if (!write('dnd.id', id)) throw new Error('This browser keeps nothing here (a private window?), so it can\'t remember you.');
  write('dnd.name', name);
  saveSession({ code }, 'player');
}

// ---- live connection to one game ----

/** An error from a request; `refused`: the game itself said no (not a lost connection or a fault). */
export type RequestError = Error & { refused?: boolean };

/** The pause before a device asks once more. */
const AGAIN_MS = 4000;

export type ConnectionStatus = 'connecting' | 'open' | 'closed';
export type EndReason = 'kicked' | 'replaced' | 'no-room';

interface Handlers {
  onOpen: () => void; // connected (again): a good moment to rejoin
  onState: (state: RoomState) => void;
  onStatus: (status: ConnectionStatus) => void;
  onEnd: (reason: EndReason) => void; // the game won't reconnect by itself
  onVersion: (version: string) => void; // which build the server is
  onNotice: (text: string) => void; // a message from the game, e.g. "campaign opened elsewhere"
  onAim?: (by: string, aim: Aiming | null) => void; // what someone else is choosing
  onStrikes?: (strikes: Strike[], ended?: string) => void; // who was just hit, missed or healed
  onDice?: (roll: DiceRoll) => void; // dice were rolled, just before what they did
  onUndo?: (items: { label: string; at: number }[]) => void; // DM: what can be undone
  onDiceAsk?: (ask: DiceAsk) => void; // roll your real dice
  onWait?: (wait: WaitingFor) => void; // the fight waits for someone's Reaction
  onDiceDone?: (askId: string) => void;
}

export interface DiceAsk {
  askId: string;
  label: string;
  groups: { sides: number; count: number }[];
  /** A Reaction to take or not, instead of dice to roll. */
  reaction?: ReactionCard;
}

/** The fight waits for someone's Reaction (what the DM and the Main Screen know of it). */
export interface WaitingFor {
  askId: string;
  name: string;
  what: string;
}

/**
 * Keeps one WebSocket open to a game and reconnects automatically
 * (phone locked, Wi-Fi dropped, server update), with growing pauses.
 */
export class GameConnection {
  private ws: WebSocket | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; busy: () => void }>();
  private retry = 0;
  private retryTimer: number | undefined;
  private stopped = false;
  private askedAgain = false;
  private waiters: { resolve: () => void; reject: (e: Error) => void }[] = [];
  readonly code: string;
  private handlers: Handlers;

  /** The game this device was in: "no such game" is asked once more before it is believed. */
  private known: boolean;

  constructor(code: string, handlers: Handlers, known = false) {
    this.code = code;
    this.handlers = handlers;
    this.known = known;
  }

  start() {
    this.connect();
    window.addEventListener('online', this.reconnectNow);
    document.addEventListener('visibilitychange', this.onVisible);
  }

  /** Resolves once the connection is open (or rejects if the game ends first). */
  ready(): Promise<void> {
    if (this.ws?.readyState === WebSocket.OPEN) return Promise.resolve();
    if (this.stopped) return Promise.reject(new Error('Not connected.'));
    return new Promise((resolve, reject) => this.waiters.push({ resolve, reject }));
  }

  request<K extends RequestName>(type: K, args: Requests[K]['args']): Promise<Requests[K]['result']> {
    return new Promise((resolve, reject) => {
      if (this.ws?.readyState !== WebSocket.OPEN) {
        reject(new Error('Not connected to the game right now. Trying again…'));
        return;
      }
      const id = this.nextId++;
      const giveUp = () => {
        this.pending.delete(id);
        reject(new Error('The server did not answer. Check your connection.'));
      };
      let timer = window.setTimeout(giveUp, 8000);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v as Requests[K]['result']);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
        // (the server is still at it: someone is rolling real dice, or deciding on a Reaction)
        busy: () => {
          clearTimeout(timer);
          timer = window.setTimeout(giveUp, 8000);
        },
      });
      this.ws.send(JSON.stringify({ id, type, ...args }));
    });
  }

  close() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    window.removeEventListener('online', this.reconnectNow);
    document.removeEventListener('visibilitychange', this.onVisible);
    this.ws?.close(1000);
    this.ws = null;
    // (no answer comes any more: whoever waits for one hears it now)
    for (const p of this.pending.values()) p.reject(new Error('Not connected.'));
    this.pending.clear();
    for (const w of this.waiters.splice(0)) w.reject(new Error('Not connected.'));
  }

  /** The game answered with something odd (e.g. in the middle of an update): connects afresh in a moment. */
  again() {
    const ws = this.ws;
    if (ws) setTimeout(() => this.ws === ws && ws.close(), AGAIN_MS);
  }

  private async connect() {
    if (this.stopped) return;
    this.handlers.onStatus('connecting');
    const { key, old } = await credentials();
    if (this.stopped || this.ws) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws/${this.code}`, ['dnd', `key.${key}`, ...(old ? [`old.${old}`] : [])]);
    this.ws = ws;

    ws.onopen = () => {
      this.retry = 0;
      this.handlers.onStatus('open');
      for (const w of this.waiters.splice(0)) w.resolve();
      this.handlers.onOpen();
    };
    ws.onmessage = (e) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      if (msg.type === 'reply') {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.ok) p?.resolve(msg.data);
        else p?.reject(Object.assign(new Error(msg.error), { refused: !msg.broken }) as RequestError);
      } else if (msg.type === 'busy') this.pending.get(msg.id)?.busy();
      else if (msg.type === 'room:state') this.handlers.onState(msg.state);
      else if (msg.type === 'version') {
        setMyId(msg.you);
        this.askedAgain = false;
        this.handlers.onVersion(msg.version);
      }
      else if (msg.type === 'notice') this.handlers.onNotice(msg.text);
      else if (msg.type === 'aim') this.handlers.onAim?.(msg.by, msg.aim);
      else if (msg.type === 'strikes') this.handlers.onStrikes?.(msg.strikes, msg.ended);
      else if (msg.type === 'dice') this.handlers.onDice?.(msg.roll);
      else if (msg.type === 'undo') this.handlers.onUndo?.(msg.items);
      else if (msg.type === 'dice:ask') this.handlers.onDiceAsk?.({ askId: msg.askId, label: msg.label, groups: msg.groups, ...(msg.reaction ? { reaction: msg.reaction } : {}) });
      else if (msg.type === 'dice:wait') this.handlers.onWait?.({ askId: msg.askId, name: msg.name, what: msg.what });
      else if (msg.type === 'dice:done') this.handlers.onDiceDone?.(msg.askId);
    };
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      this.ws = null;
      const end: EndReason | null =
        e.code === CLOSE_KICKED ? 'kicked' : e.code === CLOSE_REPLACED ? 'replaced' : e.code === CLOSE_NO_ROOM ? 'no-room' : null;
      const message =
        end === 'no-room' ? (e.reason || 'No game found with this code.') : end === 'kicked' ? 'You were removed from the game.' : end ? 'Opened somewhere else.' : 'Connection lost.';
      // Requests still waiting get the real reason (e.g. no such game), not a vague one.
      for (const p of this.pending.values()) p.reject(new Error(message));
      this.pending.clear();
      this.handlers.onStatus('closed');
      if (end === 'no-room' && this.known && !this.askedAgain) {
        this.askedAgain = true;
        this.retryTimer = window.setTimeout(() => void this.connect(), AGAIN_MS);
        return;
      }
      if (end) {
        for (const w of this.waiters.splice(0)) w.reject(new Error(message));
        this.close();
        this.handlers.onEnd(end);
        return;
      }
      // Try again after 0.5s, 1s, 2s, 4s ... up to 15s.
      const delay = Math.min(15000, 500 * 2 ** this.retry++);
      this.retryTimer = window.setTimeout(() => void this.connect(), delay);
    };
  }

  private reconnectNow = () => {
    if (this.stopped || this.ws) return;
    clearTimeout(this.retryTimer);
    void this.connect();
  };

  private onVisible = () => {
    if (document.visibilityState === 'visible') this.reconnectNow();
  };
}
