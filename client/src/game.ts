import { useSyncExternalStore } from 'react';
import { heardClock } from './clock.ts';
import { getSettings } from './settings.ts';
import { artLevel, startArt } from './art.ts';
import { withoutFigure } from '../../shared/folk.ts';
import { myId } from './device.ts';
import { keepSame } from './keepSame.ts';
import { keep } from './kept.ts';
import { keepApp, serverVersion } from './update.ts';
import type { DoorState } from '../../shared/places.ts';
import type { Aiming, DiceRoll, Member, RequestName, Requests, Role, RoomState, Strike, StrikeWith } from '../../shared/protocol.ts';
import {
  GameConnection,
  createRoom,
  loadSession,
  saveSession,
  type ConnectionStatus,
  type EndReason,
  type RequestError,
  type DiceAsk,
  type WaitingFor,
} from './socket.ts';

export interface GameSnapshot {
  code: string | null; // the game this device is connected to
  me: Member | null; // set once this device has joined
  state: RoomState | null;
  status: ConnectionStatus;
  ended: EndReason | null;
  notice: string | null;
  /** DM: recent changes that can be undone, newest first. */
  undo: { label: string; at: number }[];
  /** Rolls waiting for this person's real dice. */
  asks: DiceAsk[];
  /** Reactions the fight waits for (DM and Main Screen). */
  waits: WaitingFor[];
  /** What just happened to whom, newest last (by this device's clock). */
  strikes: (Strike & { at: number })[];
  /** The last dice rolled, newest last (only on the Main Screen: the dice are thrown there). */
  thrown: ThrownRoll[];
  /** What others are choosing right now (DM and Main Screen), by member. */
  aims: Record<string, Aiming>;
  /** The last group of monsters that has made all its attacks (Strike.together). */
  struckAll: string | null;
}

/** A roll as it came in: when (by this device's clock), and whether a fight was on. */
export interface ThrownRoll {
  roll: DiceRoll;
  at: number;
  fight: boolean;
}

const EMPTY: GameSnapshot = { code: null, me: null, state: null, status: 'closed', ended: null, notice: null, undo: [], asks: [], waits: [], strikes: [], thrown: [], aims: {}, struckAll: null };

/**
 * Everything one screen knows about its game, plus the actions it can take.
 * Screens read it with `useGame(store)`.
 */
export class GameStore {
  private snap: GameSnapshot = EMPTY;
  private listeners = new Set<() => void>();
  private conn: GameConnection | null = null;
  /** The game as the server last sent it, and the doors this screen shows ahead of it (see `door`). */
  private sent: RoomState | null = null;
  private ahead = new Map<string, Partial<DoorState>>();
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(readonly role: Role) {}

  /** The connection a join is being asked over. */
  private joining: GameConnection | null = null;

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = () => this.snap;

  private set(patch: Partial<GameSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    if (patch.state) {
      this.snap.me = patch.state.members.find((m) => m.id === myId()) ?? null;
      // A player's own things stay readable without a connection (never a DM's or a Main Screen's game).
      if (this.role === 'player' && this.snap.me?.role === 'player' && loadSession('player')?.code === patch.state.code) {
        keep(patch.state, this.snap.me.id);
        keepApp();
      }
    }
    this.listeners.forEach((fn) => fn());
  }

  /** Goes back into the game this device was in last time (if any). Returns whether it tried. */
  resume(): boolean {
    const saved = loadSession(this.role);
    if (!saved || this.conn) return false;
    this.open(saved.code);
    return true;
  }

  /** Main Screen only: start a brand new game. */
  async create() {
    const { code } = await createRoom();
    saveSession({ code }, this.role);
    this.open(code);
  }

  async join(code: string, args: Requests['join']['args']) {
    if (this.conn?.code !== code) this.open(code);
    const conn = this.conn!;
    await conn.ready();
    this.joining = conn;
    const { member } = await conn.request('join', args).finally(() => (this.joining = null));
    saveSession({ code }, this.role);
    this.set({ me: member, notice: null });
    this.syncDice();
    this.loadArt(code);
  }

  async leave() {
    await this.conn?.request('leave', {}).catch(() => {});
    saveSession(null, this.role);
    this.disconnect();
    this.set({ ...EMPTY });
  }

  /** Stops trying to get into a game; this device doesn't forget it. */
  stop() {
    this.disconnect();
    this.set({ ...EMPTY });
  }

  request<K extends RequestName>(type: K, args: Requests[K]['args']) {
    if (!this.conn) return Promise.reject(new Error('Not in a game.'));
    return this.conn.request(type, args);
  }

  /**
   * Asks for a door to be opened, closed or locked, and shows it so on this screen at once. The
   * server still decides: its answer takes over, and a refusal puts the door back as it was.
   */
  async door<K extends 'door:toggle' | 'door:lock'>(type: K, args: Requests[K]['args'], look: Partial<DoorState>): Promise<Requests[K]['result']> {
    const { doorId } = args;
    const answer = this.request(type, args);
    this.ahead.set(doorId, look);
    this.show();
    try {
      return await answer;
    } finally {
      // (the new state comes before the answer; a second tap since then keeps its own look)
      if (this.ahead.get(doorId) === look) {
        this.ahead.delete(doorId);
        this.show();
      }
    }
  }

  /** Shows the game as last sent, with the doors that are ahead of it. What did not change stays the very same object: see keepSame. */
  private show() {
    if (!this.sent) return;
    const doors = { ...this.sent.doors };
    for (const [id, look] of this.ahead) doors[id] = { ...doors[id], ...look };
    const prev = this.snap.state;
    const next = keepSame(prev, { ...this.sent, doors });
    this.sent = { ...next, doors: this.sent.doors };
    if (next !== prev) this.set({ state: next });
  }

  /** Loads the art from the packs, if the game has it (see art.ts): once, after joining. */
  private loadArt(code: string) {
    void startArt(() => this.request('art:ticket', {}), code, artLevel(this.role === 'table'));
  }

  /** Tells the game whether this device rolls real dice (see Settings). */
  syncDice() {
    if (this.role === 'table') return;
    this.request('member:dice', { physical: getSettings().dice === 'real' }).catch(() => {});
  }

  /** The numbers rolled on real dice for a roll the game asked for (null: let the screen roll). */
  answerDice(askId: string, values: number[][] | null, choice?: string, attack?: StrikeWith) {
    this.set({ asks: this.snap.asks.filter((a) => a.askId !== askId) });
    return this.request('dice:answer', { askId, values, ...(choice ? { choice } : {}), ...(attack ? { attack } : {}) });
  }

  dismissNotice() {
    this.set({ notice: null });
  }

  /** Connects to a game without joining it (used to look at it while joining). */
  open(code: string) {
    this.disconnect();
    this.set({ ...EMPTY, code, status: 'connecting' });
    const conn = new GameConnection(code, {
      onOpen: () => {
        // Every time the connection (re)opens, tell the game we're back. (It asks again what is still open.)
        this.set({ asks: [], waits: [], aims: {} });
        if (loadSession(this.role)?.code !== code) return;
        conn.request('rejoin', {}).then(
          ({ member }) => {
            this.set({ me: member, notice: null });
            this.syncDice();
            this.loadArt(code);
          },
          (e: RequestError) => {
            if (conn !== this.conn) return;
            // Only the game's own no ends it here: this device doesn't forget its game over a bad moment.
            if (!e.refused) return conn.again();
            saveSession(null, this.role);
            // (joining anew over this same connection already: that answer counts)
            if (conn === this.joining) return;
            this.disconnect();
            this.set({ ...EMPTY, notice: e.message });
          },
        );
      },
      onState: (state) => {
        if (conn !== this.conn) return;
        // The map of the current place is only sent when it changes: keep the one we have.
        const prev = this.sent;
        if (state.now) heardClock(state.now);
        delete state.now;
        if (!state.place && prev?.place && prev.placeId === state.placeId) state = { ...state, place: prev.place };
        // (someone in the scenery came to life: that one change is made to the map this screen has)
        if (state.woken && state.place) state = { ...state, place: withoutFigure(state.place, state.woken) };
        if (!state.explored && prev?.explored && prev.placeId === state.placeId) state = { ...state, explored: prev.explored };
        this.sent = state;
        this.show();
      },
      onVersion: serverVersion,
      onNotice: (text) => {
        if (conn !== this.conn) return;
        this.set({ notice: text });
        // Messages from the game fade by themselves, so they never sit over the controls.
        clearTimeout(this.noticeTimer);
        this.noticeTimer = setTimeout(() => this.snap.notice === text && this.set({ notice: null }), 7000);
      },
      onStatus: (status) => conn === this.conn && this.set({ status }),
      onUndo: (undo) => conn === this.conn && this.set({ undo }),
      onStrikes: (strikes, ended) => conn === this.conn && this.set({ ...(ended ? { struckAll: ended } : {}), strikes: [...this.snap.strikes, ...strikes.map((s) => ({ ...s, at: Date.now() }))].slice(-40) }),
      onDice: (roll) => conn === this.conn && this.role === 'table' && this.set({ thrown: [...this.snap.thrown, { roll, at: Date.now(), fight: !!this.snap.state?.combat?.round }].slice(-20) }),
      onAim: (by, aim) => {
        if (conn !== this.conn) return;
        const { [by]: _, ...rest } = this.snap.aims;
        this.set({ aims: aim ? { ...rest, [by]: aim } : rest });
      },
      onDiceAsk: (ask) => conn === this.conn && this.set({ asks: [...this.snap.asks.filter((a) => a.askId !== ask.askId), ask] }),
      onDiceDone: (askId) => conn === this.conn && this.set({ asks: this.snap.asks.filter((a) => a.askId !== askId), waits: this.snap.waits.filter((w) => w.askId !== askId) }),
      onWait: (wait) => conn === this.conn && this.set({ waits: [...this.snap.waits.filter((w) => w.askId !== wait.askId), wait] }),
      onEnd: (reason) => {
        if (conn !== this.conn) return;
        this.conn = null;
        this.sent = null;
        this.ahead.clear();
        if (reason !== 'replaced') saveSession(null, this.role);
        const notice =
          reason === 'kicked'
            ? 'The Dungeon Master removed you from the game.'
            : reason === 'replaced'
              ? 'This game was opened in another tab or on another device.'
              : 'That game no longer exists.';
        this.set({ ...EMPTY, code: reason === 'replaced' ? code : null, ended: reason, notice });
      },
    }, loadSession(this.role)?.code === code);
    this.conn = conn;
    conn.start();
  }

  private disconnect() {
    this.conn?.close();
    this.conn = null;
    this.sent = null;
    this.ahead.clear();
  }
}

export function useGame(store: GameStore) {
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}
