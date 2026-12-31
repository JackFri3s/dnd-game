import { strip, woken as wokenRules } from '../../shared/audience.ts';
import { ART_TICKET_MS, artBucket, newTicket } from '../art.ts';
import { publicPlace, summarize } from '../../shared/places.ts';
import type { Aiming, CampaignSummary, DiceRoll, Member, ReactionCard, RoomState, ServerMessage, StoredPlace, Strike, StrikeWith, Token, World } from '../../shared/protocol.ts';
import type { Woken } from '../../shared/folk.ts';
import { markExplored, sightBlockers, sightOf, type Sight, type Viewer } from '../../shared/vision.ts';
import { type Carry, carryCode, giveCarry, takeCarry } from './carry.ts';
import { deviceIndex } from '../devices.ts';
import { randomInt } from './dice.ts';
import { updateIds, updateRoomIds } from './ids.ts';
import { forPlayers, fullState, personal, partys, playersSee, rollSeen, strikesSeen } from './players.ts';
import { darkvisionOf } from './rules.ts';
import { seatParty, settleOnSquares } from './tokens.ts';
import { faceEachOther } from './turning.ts';
import { GameError, type Attachment, type StoredMember, type StoredRoom } from './types.ts';
import { restoreUndo, undoEntry, type UndoEntry, type UndoSnapshot } from './undo.ts';
import { knownPlaces, regionSeed } from './places.ts';
import { applyWorld, emptyWorld, newCampaignKey, withDefaults, worldOf } from './world.ts';

/** A game nobody has connected to for this long is deleted. */
/** How many of the DM's changes can be undone. */
const UNDO_KEPT = 20;
const INACTIVE_GAME_TTL_MS = 180 * 24 * 60 * 60 * 1000; // ~6 months

/** How long an instant spell's area stays on the map after it is resolved (it flares, then goes). */
export const AREA_FLARE_MS = 4000;

/**
 * Sends text to a device. A page from before device keys looks for itself under its older id: it
 * gets that one for itself (what it sends is turned round in GameRoom), so it goes on until it is
 * opened again.
 */
function say(ws: WebSocket, text: string) {
  const { memberId, oldId } = (ws.deserializeAttachment() ?? {}) as Partial<Attachment>;
  ws.send(oldId && memberId ? text.replaceAll(memberId, oldId) : text);
}

export function send(ws: WebSocket, msg: ServerMessage) {
  try {
    say(ws, JSON.stringify(msg));
  } catch {
    // socket already closed
  }
}

/** How long the fight waits for a Reaction when nobody goes on. */
const REACTION_MS = 5 * 60_000;
/** How long a question waits for a device that lost its connection. */
const GONE_MS = 20_000;

/** For whom the fight waits, and for what. `dm`: it's the DM's creature, so the Main Screen isn't told which. */
interface Waiting {
  name: string;
  what: string;
  dm?: boolean;
}
/** What the Main Screen says: never which monster, it could be one nobody has seen. */
const waitingFor = (w: Waiting, role: Member['role']) => (w.dm && role !== 'dm' ? { name: 'the DM', what: '' } : { name: w.name, what: w.what });

/** A question on someone's device: dice to roll, or a Reaction to take or not. */
type AskQuestion = Pick<Extract<ServerMessage, { type: 'dice:ask' }>, 'label' | 'groups' | 'reaction'>;
interface AskAnswer {
  by: string;
  values: unknown[] | null;
  /** An Opportunity Attack: with what. */
  attack?: StrikeWith;
}

/** What the screens are told about a blow or a spell, beside who and whom (see Strike). */
type StrikeWhat = Pick<Strike, 'with' | 'how' | 'damageType' | 'weapon' | 'spell' | 'areaId'>;

/**
 * What the request handlers work with: the game's state, its storage, the connected
 * devices and the campaign it is saved to. The Durable Object (GameRoom) owns one.
 */
export class Game {
  room: StoredRoom | null | undefined; // undefined = not loaded from storage yet
  /** Places saved since the last save (each place is stored under its own key), and places deleted. */
  private changedPlaces = new Set<string>();
  private removedPlaces = new Set<string>();
  /** The party's sight, worked out again only when something it depends on changes. */
  lastSight = '';
  private sight: Sight | null = null;
  /** The change that made this version of the current place, when it was only someone coming to life. */
  private woken: { rev: number; change: Woken } | null = null;
  /** Rolls and questions waiting for someone to answer on their device. */
  asks = new Map<string, { members: string[]; question: AskQuestion; waiting?: Waiting; resolve: (answer: AskAnswer | null) => void }>();
  /**
   * The DM's recent changes, newest last, each stored under its own key (undo:…). Not only in
   * memory: a game nobody touches for a few seconds goes to sleep and forgets what it held, and
   * the DM's Undo must still work after that. null: not read from storage yet.
   */
  private undoLog: { key: string; entry: UndoEntry }[] | null = null;

  // (written out, not in the constructor's brackets: the unit tests run this file as it is)
  private ctx: DurableObjectState;
  private env: Env;

  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
  }

  // ---------- storage ----------

  /** (once, however many ask at the same time: they must all get the very same game) */
  async load(): Promise<StoredRoom | null> {
    if (this.room !== undefined) return this.room;
    this.loading ??= this.read().finally(() => (this.loading = null));
    return this.loading;
  }
  private loading: Promise<StoredRoom | null> | null = null;

  private async read(): Promise<StoredRoom | null> {
    const stored = await this.ctx.storage.get<StoredRoom>('room');
    if (stored) {
      const places = await this.ctx.storage.list<StoredPlace>({ prefix: 'place:' });
      stored.places = Object.fromEntries([...places.values()].map((p) => [p.id, p]));
      const before = new Set(Object.keys(stored.places));
      // (open land from before it had edges is converted: saved again, with the game)
      const oldLand = Object.values(stored.places).filter((p) => (p.kind as string) === 'land').map((p) => p.id);
      const oldIds = await updateRoomIds(stored);
      const room = withDefaults(stored);
      // (saved in the middle of a fight, before the squares: everyone steps onto them)
      settleOnSquares(room);
      // Places made or changed by the migration of an older game still need saving; those it left out, deleting.
      for (const id of Object.keys(room.places)) if (!before.has(id)) this.changedPlaces.add(id);
      for (const id of oldLand) if (room.places[id]) this.changedPlaces.add(id);
      if (oldIds) for (const [id, p] of Object.entries(room.places)) if (p.parked) this.changedPlaces.add(id);
      for (const id of before) if (!room.places[id]) this.removedPlaces.add(id);
      return (this.room = room);
    }
    return (this.room = null);
  }

  /** A brand new game: everything in it is saved. */
  async create(room: StoredRoom) {
    this.room = room;
    for (const id of Object.keys(room.places)) this.changedPlaces.add(id);
    await this.save();
  }

  async save() {
    const room = this.room;
    if (!room) return;
    const { places, ...rest } = room;
    const entries: Record<string, unknown> = { room: { ...rest, places: {} } };
    for (const id of this.changedPlaces) if (places[id]) entries[`place:${id}`] = places[id];
    const keys = Object.keys(entries);
    for (let i = 0; i < keys.length; i += 100) await this.ctx.storage.put(Object.fromEntries(keys.slice(i, i + 100).map((k) => [k, entries[k]])));
    if (this.removedPlaces.size) await this.ctx.storage.delete([...this.removedPlaces].map((id) => `place:${id}`));
    this.changedPlaces.clear();
    this.removedPlaces.clear();
    await this.scheduleCleanup();
  }

  async scheduleCleanup() {
    await this.ctx.storage.setAlarm(Date.now() + INACTIVE_GAME_TTL_MS);
  }

  // ---------- passes for the art (worker/art.ts) ----------

  /** Whether this server has the art switched on (its storage is bound). */
  get artOn() {
    return !!artBucket(this.env);
  }

  /** A new pass for a member to download the art; their older or expired passes are dropped. */
  async newArtTicket(memberId: string): Promise<string> {
    const old = await this.ctx.storage.list<{ memberId: string; until: number }>({ prefix: 'art:' });
    const drop = [...old].filter(([, t]) => t.memberId === memberId || t.until < Date.now()).map(([k]) => k);
    if (drop.length) await this.ctx.storage.delete(drop);
    const ticket = newTicket();
    await this.ctx.storage.put(`art:${ticket}`, { memberId, until: Date.now() + ART_TICKET_MS });
    return ticket;
  }

  /** Whether a pass is good: made here, not expired, and its member still in the game. */
  async artTicketOk(ticket: string): Promise<boolean> {
    const room = await this.load();
    const t = await this.ctx.storage.get<{ memberId: string; until: number }>(`art:${ticket}`);
    return !!room && !!t && t.until > Date.now() && !!room.members[t.memberId];
  }

  // ---------- carrying a player over to another device (carry.ts) ----------

  /** A code for this player to become themselves on another device. */
  async newCarry(who: { memberId: string; from: string }): Promise<string> {
    const code = carryCode();
    await this.ctx.storage.put('carry', giveCarry(await this.ctx.storage.get<Carry>('carry'), who, code, Date.now()));
    return code;
  }

  /** Whose code this is (it's used up now); null when it's wrong, or they are no longer a player here. */
  async takeCarry(code: string): Promise<{ member: StoredMember; from: string } | null> {
    const room = await this.load();
    const { who, left } = takeCarry(await this.ctx.storage.get<Carry>('carry'), code, Date.now());
    await this.ctx.storage.put('carry', left);
    const member = who ? room?.members[who.memberId] : undefined;
    return who && member?.role === 'player' ? { member, from: who.from } : null;
  }

  /** Marks a place for saving; `resend` (default) also sends the map to every screen again. */
  touchPlace(room: StoredRoom, id: string, resend = true) {
    this.changedPlaces.add(id);
    if (resend && id === room.placeId) room.placeRev++;
  }

  /** Someone in the scenery came to life: screens that have the map up to now get only that change. */
  touchWoken(room: StoredRoom, id: string, woken: Woken) {
    this.touchPlace(room, id);
    this.woken = { rev: room.placeRev, change: woken };
  }

  /** Deletes a place (from the game, its storage and the campaign). */
  forgetPlace(room: StoredRoom, id: string) {
    delete room.places[id];
    this.removedPlaces.add(id);
    this.changedPlaces.delete(id);
  }

  /** A whole new world was loaded (campaign opened, save point restored...): every place is saved again. */
  replacedWorld(room: StoredRoom, oldIds: string[]) {
    this.dropAsks();
    this.clearUndo(room);
    for (const id of oldIds) if (!room.places[id]) this.removedPlaces.add(id);
    for (const id of Object.keys(room.places)) this.changedPlaces.add(id);
  }

  /**
   * Set while several things happen as one (a group's attacks): nothing is saved or sent after
   * each of them, only at the end, or before a question someone has to answer.
   */
  asOne = false;

  /** Saves the game (and its campaign) and sends the new state to everyone. */
  async commit(room: StoredRoom, except?: WebSocket): Promise<null> {
    if (this.asOne) return null;
    // In a fight every creature stands on squares of its own.
    settleOnSquares(room, (t) => playersSee(this.partySight(room), t));
    // Instant areas that have had their moment (in case the timer didn't run).
    if (room.areas.some((a) => a.done && Date.now() - a.done > AREA_FLARE_MS)) room.areas = room.areas.filter((a) => !a.done || Date.now() - a.done <= AREA_FLARE_MS);
    if (room.campaign) {
      const changed = [...this.changedPlaces].map((id) => room.places[id]).filter(Boolean);
      const saved = await this.campaignStub(room.campaign.key).saveWorld(room.code, { ...worldOf(room), places: {} }, changed, [...this.removedPlaces]);
      if (!saved) {
        // The campaign was opened in another game since: this game must stop using it.
        const name = room.campaign.name;
        room.campaign = null;
        room.phase = 'lobby';
        const oldIds = Object.keys(room.places);
        applyWorld(room, emptyWorld());
        this.replacedWorld(room, oldIds);
        this.notify(room, `"${name}" was opened in another game, so it was closed here.`);
      }
    }
    await this.save();
    this.broadcast(room, except);
    return null;
  }

  // ---------- campaigns ----------

  campaignStub(key: string) {
    return this.env.CAMPAIGN.get(this.env.CAMPAIGN.idFromName(key));
  }

  dmIndex(deviceId: string) {
    return deviceIndex(this.env, deviceId);
  }

  backups(key: string) {
    return this.env.BACKUPS.get(this.env.BACKUPS.idFromName(key));
  }

  async createCampaign(name: string, world: World): Promise<CampaignSummary> {
    for (let attempt = 0; attempt < 10; attempt++) {
      const key = newCampaignKey();
      const stub = this.campaignStub(key);
      if (await stub.create(key, name, world)) {
        await this.registerForBackups(key);
        return (await stub.summary())!;
      }
    }
    throw new GameError('Could not create a campaign. Please try again.');
  }

  /** Campaigns are backed up every night (see worker/index.ts). */
  private async registerForBackups(key: string) {
    try {
      await this.env.OPS.get(this.env.OPS.idFromName('ops')).register(key);
    } catch (err) {
      console.error('could not register campaign for backups', err);
    }
  }

  /** Opens a campaign in this game: its world replaces what's on the board. */
  async loadCampaign(room: StoredRoom, key: string) {
    const opened = await this.campaignStub(key).open(room.code);
    if (!opened) throw new GameError('No campaign found with that key.');
    await this.registerForBackups(key);
    room.campaign = { key, name: opened.summary.name };
    await updateIds(opened.world);
    const oldIds = Object.keys(room.places);
    const dropped = applyWorld(room, opened.world);
    this.replacedWorld(room, [...oldIds, ...dropped]);
    if (room.phase === 'playing') seatParty(room);
    await this.commit(room);
  }

  // ---------- devices ----------

  sockets(memberId?: string) {
    return this.ctx.getWebSockets(memberId);
  }

  isConnected(memberId: string, except?: WebSocket) {
    return this.ctx.getWebSockets(memberId).some((s) => s !== except && s.readyState === WebSocket.OPEN);
  }

  toMember(m: StoredMember, except?: WebSocket): Member {
    const { deviceId: _, ...shown } = m;
    return { ...shown, connected: this.isConnected(m.id, except) };
  }

  /** Sends a message to every connected device of a member for whom `to` is true. */
  sendTo(room: StoredRoom, to: (member: StoredMember) => boolean, msg: ServerMessage) {
    for (const s of this.ctx.getWebSockets()) {
      const { memberId } = s.deserializeAttachment() as Attachment;
      const member = room.members[memberId];
      if (member && to(member)) send(s, msg);
    }
  }

  notify(room: StoredRoom, text: string) {
    this.sendTo(room, () => true, { type: 'notice', text });
  }

  /** Says something about a creature's magic: to everyone for one of the players', only to the DM for anyone else's. */
  notifyMagic(room: StoredRoom, of: Token, text: string) {
    if (partys(of) && playersSee(this.partySight(room), of)) this.notify(room, text);
    else this.notifyRole(room, 'dm', text);
  }

  notifyRole(room: StoredRoom, role: Member['role'], text: string) {
    this.sendTo(room, (m) => m.role === role, { type: 'notice', text });
  }

  notifyMember(room: StoredRoom, memberId: string, text: string) {
    this.sendTo(room, (m) => m.id === memberId, { type: 'notice', text });
  }

  /** Keeps a roll in the game's roll history and shows it on every screen (`secret`: only on the DM's). */
  recordRoll(room: StoredRoom, rolled: DiceRoll, initiativeEntry?: { init: number | null }, by?: Token | null, secret = false): DiceRoll {
    if (initiativeEntry) initiativeEntry.init = rolled.total;
    // Whom the players can't see right now: kept with the roll, so it stays out of theirs for good.
    const sight = this.partySight(room);
    const targets = (rolled.outcomes ?? []).flatMap((o) => (o.targetId && room.tokens[o.targetId] && (secret || !playersSee(sight, room.tokens[o.targetId])) ? [o.targetId] : []));
    const byUnseen = secret || (!!by && !playersSee(sight, by));
    const roll = targets.length || byUnseen ? { ...rolled, unseen: { ...(byUnseen ? { by: true } : {}), targets } } : rolled;
    room.rolls = [roll, ...room.rolls].slice(0, 20);
    this.sendTo(room, (m) => m.role === 'dm', { type: 'dice', roll });
    const seen = rollSeen(roll);
    if (seen) this.sendTo(room, (m) => m.role !== 'dm', { type: 'dice', roll: seen });
    return roll;
  }

  /** While monsters of one kind attack together: what they do is told as one. */
  together: { id: string; ids: string[] } | null = null;

  /**
   * Tells every screen what a roll did to whom (see Strike): players only about creatures they
   * can see, and not who did it when that one is out of their sight.
   */
  struck(room: StoredRoom, roll: DiceRoll, by: Token | null, what: StrikeWhat, more: (targetId: string) => Pick<Strike, 'condition' | 'darts' | 'guard'> = () => ({})) {
    const struck = (roll.outcomes ?? []).flatMap((o): Strike[] =>
      o.targetId
        ? [{ id: roll.id, ...(by ? { by: by.id } : {}), to: o.targetId, ...what, ...more(o.targetId), result: o.result, damage: o.damage, ...(o.healed !== undefined ? { healed: o.healed } : {}), ...(o.fell ? { fell: true } : {}), ...(by && this.together?.ids.includes(by.id) ? { together: this.together.id } : {}) }]
        : [],
    );
    // (an area bursts whether or not it caught anyone: that nobody they see was in it tells players nothing)
    const all = what.areaId && by ? [{ id: roll.id, by: by.id, to: by.id, ...what, how: 'cast' as const, result: 'info' as const, damage: 0 }, ...struck] : struck;
    if (!all.length) return;
    this.tell(room, all);
    if (by && struck.length) faceEachOther(this.partySight(room), by, struck.map((s) => room.tokens[s.to]));
  }

  /** Magic that neither hurts nor heals, for the screens to show: on these creatures (`resisted`: it did nothing to those), or on the caster. */
  cast(room: StoredRoom, by: Token, what: Omit<StrikeWhat, 'how'>, on: Token[] = [by], id: string = crypto.randomUUID(), resisted: string[] = []) {
    this.tell(room, on.map((t) => ({ id, by: by.id, to: t.id, ...what, how: 'cast', result: resisted.includes(t.id) ? 'saved' : 'info', damage: 0 })));
  }

  private tell(room: StoredRoom, all: Strike[]) {
    this.sendTo(room, (m) => m.role === 'dm', { type: 'strikes', strikes: all });
    const sight = this.partySight(room);
    const strikes = strikesSeen(all, room, sight);
    if (strikes.length) this.sendTo(room, (m) => m.role !== 'dm', { type: 'strikes', strikes });
  }

  /**
   * Shows what someone is choosing on the DM's screens and the Main Screen (what a player
   * chooses, only there: the other phones stay quiet). Nothing of a creature the players can't see.
   */
  showAim(room: StoredRoom, by: Pick<StoredMember, 'id'>, aim: Aiming | null, token?: Token) {
    const sight = this.partySight(room);
    const spot = aim && (aim.kind === 'move' ? aim.to : aim.area.target);
    // (nor where the DM means to send a creature, or a spell, when that is out of the party's sight)
    const lit = !spot || !sight || room.members[by.id]?.role !== 'dm' || sight.sees(spot);
    const open = !aim || (!!token && playersSee(sight, token) && lit);
    this.sendTo(room, (m) => m.id !== by.id && m.role === 'dm', { type: 'aim', by: by.id, aim });
    this.sendTo(room, (m) => m.id !== by.id && m.role === 'table', { type: 'aim', by: by.id, aim: open ? aim : null });
  }

  /** The group has made its last attack: the screens can add it all up. */
  endTogether(room: StoredRoom) {
    if (this.together) this.sendTo(room, () => true, { type: 'strikes', strikes: [], ended: this.together.id });
    this.together = null;
  }

  /**
   * The dice for a roll: rolled by the server, or, when this person rolls real dice,
   * asked from their device (they type in the numbers, or let the screen roll).
   * After two minutes without an answer the server rolls.
   */
  async askDice(room: StoredRoom, memberId: string, label: string, groups: { sides: number; count: number }[]): Promise<number[][]> {
    const member = room.members[memberId];
    if (!groups.length || !member?.physicalDice || !this.isConnected(memberId)) return groups.map((g) => Array.from({ length: g.count }, () => randomInt(g.sides)));
    // (the dice of a Reaction: the fight still waits, and the DM can go on, which rolls them here)
    const answer = (await this.ask([memberId], 120_000, { label, groups }, this.reacting ? { name: member.role === 'dm' ? this.reacting : member.name, what: 'rolling dice', dm: member.role === 'dm' } : undefined))?.values;
    // Each value must be a real result of that die; anything missing is rolled by the server.
    return groups.map((g, gi) => {
      const given = Array.isArray(answer?.[gi]) ? (answer![gi] as unknown[]) : [];
      return Array.from({ length: g.count }, (_, i) => {
        const v = Number(given[i]);
        return Number.isInteger(v) && v >= 1 && v <= g.sides ? v : randomInt(g.sides);
      });
    });
  }

  /**
   * Asks whoever controls a creature whether it uses its Reaction, and waits: the fight stands
   * still meanwhile (see `held`), and the DM and the Main Screen see for whom. Null when nobody
   * is there to answer, or the DM goes on without.
   */
  async askReaction(room: StoredRoom, token: Token, card: ReactionCard): Promise<{ by: string; choice: string; attack?: StrikeWith } | null> {
    const askers = token.ownerId ? [token.ownerId] : Object.values(room.members).filter((m) => m.role === 'dm').map((m) => m.id);
    const there = askers.filter((id) => this.isConnected(id));
    if (!there.length) return null;
    const answer = await this.ask(there, REACTION_MS, { label: card.title, groups: [], reaction: card }, { name: token.name, what: card.title, dm: !token.ownerId });
    const choice = answer?.values?.[0];
    return answer && typeof choice === 'string' ? { by: answer.by, choice, ...(answer.attack ? { attack: answer.attack } : {}) } : null;
  }

  /** Who makes an attack as a Reaction right now: the fight waits for its dice too. */
  reacting: string | null = null;

  /** Whether the fight waits for someone's Reaction. */
  held(): boolean {
    return !!this.reacting || [...this.asks.values()].some((a) => a.waiting);
  }

  /** Someone's connection closed: questions only they could answer end, unless they are back soon. */
  checkAsks(gone?: WebSocket, graceMs = GONE_MS) {
    for (const [askId, a] of this.asks) {
      if (a.members.some((id) => this.isConnected(id, gone))) continue;
      setTimeout(() => {
        const still = this.asks.get(askId);
        if (still && !still.members.some((id) => this.isConnected(id))) still.resolve(null);
      }, graceMs);
    }
  }

  /** Another world was loaded: nobody has to answer for the old one any more. */
  private dropAsks() {
    for (const a of this.asks.values()) a.resolve(null);
  }

  /** The DM goes on without waiting for an answer. False when there is no such question (any more). */
  skipAsk(askId: string): boolean {
    const ask = this.asks.get(askId);
    if (ask?.waiting) ask.resolve(null);
    return !!ask;
  }

  /** A device that (re)joins in the middle of a question gets it again. */
  resendAsks(member: StoredMember) {
    for (const [askId, a] of this.asks) {
      const to = this.ctx.getWebSockets(member.id);
      if (a.members.includes(member.id)) for (const s of to) send(s, { type: 'dice:ask', askId, ...a.question });
      else if (a.waiting && member.role !== 'player') for (const s of to) send(s, { type: 'dice:wait', askId, ...waitingFor(a.waiting, member.role) });
    }
  }

  /** Asks someone's devices (the first of `members` to answer) and waits; null after `timeoutMs`. `waiting`: the whole fight waits, for this. */
  private async ask(members: string[], timeoutMs: number, question: AskQuestion, waiting?: Waiting): Promise<AskAnswer | null> {
    const askId = crypto.randomUUID();
    // (what happened so far has to show before anyone can decide on it)
    const asOne = this.asOne;
    this.asOne = false;
    if (asOne && this.room) await this.commit(this.room);
    const others = (m: StoredMember) => !!waiting && m.role !== 'player' && !members.includes(m.id);
    const answer = await new Promise<AskAnswer | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), timeoutMs);
      this.asks.set(askId, {
        members,
        question,
        ...(waiting ? { waiting } : {}),
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
      });
      for (const id of members) for (const s of this.ctx.getWebSockets(id)) send(s, { type: 'dice:ask', askId, ...question });
      if (waiting && this.room) for (const role of ['dm', 'table'] as const) this.sendTo(this.room, (m) => m.role === role && others(m), { type: 'dice:wait', askId, ...waitingFor(waiting, role) });
    });
    this.asks.delete(askId);
    this.asOne = asOne;
    if (this.room) this.sendTo(this.room, (m) => members.includes(m.id) || others(m), { type: 'dice:done', askId });
    return answer;
  }

  // ---------- the DM's undo log ----------

  /** The undo log, read from storage after the game has slept. */
  private async undos() {
    if (!this.undoLog) {
      const stored = await this.ctx.storage.list<UndoEntry>({ prefix: 'undo:' });
      const log = [...stored].map(([key, entry]) => ({ key, entry }));
      await updateIds(log);
      this.undoLog = log;
    }
    return this.undoLog;
  }

  /** Nothing can be undone any more (the party moved on, another world was loaded). */
  clearUndo(room: StoredRoom) {
    this.undoLog = [];
    this.sendUndo(room);
    // (only the keys there now: one written after this is a new change, and stays)
    void this.ctx.storage.list({ prefix: 'undo:' }).then((old) => old.size && this.ctx.storage.delete([...old.keys()]));
  }

  async recordUndo(room: StoredRoom, before: UndoSnapshot) {
    if (room.placeId !== before.placeId) {
      // The party moved to another place: older changes can't be undone safely any more.
      this.clearUndo(room);
      return;
    }
    const entry = undoEntry(room, before);
    if (!entry) return;
    const log = await this.undos();
    // (keys in order, newest highest, from the clock: never the key of an older one being cleared away)
    const last = log.length ? Number(log[log.length - 1].key.slice(5)) : 0;
    const key = `undo:${String(Math.max(Date.now() * 100, last + 1)).padStart(16, '0')}`;
    log.push({ key, entry });
    const dropped = log.splice(0, Math.max(0, log.length - UNDO_KEPT));
    try {
      await this.ctx.storage.put(key, entry);
    } catch (e) {
      // (too big to keep: the change itself still stands, it just can't be undone)
      console.warn('undo entry not stored', e);
      log.pop();
    }
    if (dropped.length) await this.ctx.storage.delete(dropped.map((d) => d.key));
    this.sendUndo(room);
  }

  async applyUndo(room: StoredRoom) {
    const item = (await this.undos()).pop();
    if (!item) throw new GameError('Nothing to undo.');
    await this.ctx.storage.delete(item.key);
    const placeId = restoreUndo(room, item.entry);
    if (placeId) this.touchPlace(room, placeId);
    await this.commit(room);
    this.sendUndo(room);
    return item.entry.label;
  }

  /** Tells the DM's devices what they can undo. */
  private sendUndo(room: StoredRoom) {
    const items = (this.undoLog ?? []).map(({ entry: e }) => ({ label: e.label, at: e.at })).reverse();
    this.sendTo(room, (m) => m.role === 'dm', { type: 'undo', items });
  }

  // ---------- sending the state ----------

  partySight(room: StoredRoom): Sight | null {
    if (!room.settings.fog) return null;
    const place = room.places[room.placeId];
    if (!place) return null;
    const party = Object.values(room.tokens).filter((t) => t.kind === 'player' && !t.hidden);
    const viewers: Viewer[] = party.map((t) => ({ x: t.x, y: t.y, up: t.up, darkvision: darkvisionOf(room, t), light: t.light ?? 0 }));
    const carried = Object.values(room.tokens).filter((t) => t.kind !== 'player' && t.light && !t.hidden);
    const key = JSON.stringify([room.placeId, room.placeRev, viewers, carried.map((t) => [t.x, t.y, t.light, t.up]), place.doors ?? {}, room.settings.time, room.settings.weather]);
    if (key === this.lastSight && this.sight) return this.sight;
    this.lastSight = key;
    this.sight = sightOf(place, viewers, room.settings.time, room.settings.weather, place.doors, carried);
    // What the party sees now stays explored.
    place.explored ??= {};
    if (markExplored(place.explored, this.sight, viewers, this.sight.range ?? 60, sightBlockers(place, place.doors))) {
      room.exploredRev = (room.exploredRev ?? 0) + 1;
      this.touchPlace(room, place.id, false);
    }
    return this.sight;
  }

  /** The game as the DM sees it, with who is connected right now. */
  state(room: StoredRoom, except?: WebSocket): RoomState {
    return fullState(room, Object.values(room.members).map((m) => this.toMember(m, except)));
  }

  /**
   * Sends the latest game state to every connected device (except a closing one).
   * The map of the current place is only sent to devices that don't have this version yet,
   * and players and the Main Screen get it without the DM's secrets. `only`: just that role.
   */
  broadcast(room: StoredRoom, except?: WebSocket, only?: Member['role']) {
    // (a Main Screen that is gone plays nothing)
    const playing = room.playing && this.isConnected(room.playing.by, except) ? room.playing.files : null;
    const sight = this.partySight(room);
    const forDm = { ...this.state(room, except), places: Object.values(room.places).map(summarize), travel: { pins: room.pins ?? {}, trip: room.trip ?? null, region: regionSeed(room), known: knownPlaces(room), shown: !!room.regionShown }, keptOut: room.keptOut ?? [], playing };
    // Players and the Main Screen don't get what's hidden from them (or what the party can't see).
    const base = forPlayers(forDm, room, sight);
    const { parked: _, explored, ...current } = room.places[room.placeId];
    const exploredRev = room.exploredRev ?? 0;
    const cache = new Map<string, string>();
    // (made once, however many screens get it)
    let shownPlace: ReturnType<typeof publicPlace> | undefined;
    // (a small change to a map they already have, instead of the whole map again)
    const woken = this.woken?.rev === room.placeRev ? this.woken.change : null;
    const message = (dm: boolean, withPlace: 'all' | 'woken' | '', withExplored: boolean, player?: string) => {
      const key = `${dm}-${withPlace}-${withExplored}-${player ?? ''}`;
      if (!cache.has(key)) {
        const state: RoomState = {
          ...(dm ? forDm : base),
          ...(player ? personal(room, player) : {}),
          ...(withPlace === 'all' ? { place: dm ? current : (shownPlace ??= publicPlace(current)) } : {}),
          ...(withPlace === 'woken' && woken ? { woken: dm ? woken : strip(woken, wokenRules) } : {}),
          ...(withExplored ? { explored: explored ?? {} } : {}),
        };
        cache.set(key, JSON.stringify({ type: 'room:state', state } satisfies ServerMessage));
      }
      return cache.get(key)!;
    };
    for (const s of this.ctx.getWebSockets()) {
      if (s === except) continue;
      const att = s.deserializeAttachment() as Attachment;
      const member = room.members[att.memberId];
      if (!member) continue; // only devices that joined see the game
      if (only && member.role !== only) continue;
      const withPlace = att.placeRev === room.placeRev ? '' : woken && att.placeRev === room.placeRev - 1 ? 'woken' : 'all';
      const withExplored = withPlace === 'all' || att.exploredRev !== exploredRev;
      try {
        say(s, message(member.role === 'dm', withPlace, withExplored, member.role === 'player' ? member.id : undefined));
        if (withPlace || withExplored) s.serializeAttachment({ ...att, placeRev: room.placeRev, exploredRev } satisfies Attachment);
      } catch {
        // socket already closed
      }
    }
  }
}
