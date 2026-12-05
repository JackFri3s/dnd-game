import { DurableObject } from 'cloudflare:workers';
import {
  CLOSE_KICKED,
  CLOSE_NO_ROOM,
  CLOSE_REPLACED,
  DEFAULT_HEX_MM,
  DEFAULT_PX_PER_MM,
  MAX_NAME_LENGTH,
  PLAYER_COLORS,
  SEATS,
  type ClientMessage,
  type Member,
  type Requests,
  type RoomState,
  type SeatId,
  type ServerMessage,
  type Highlight,
  type Phase,
  type TableSettings,
  type Token,
  type World,
  type CampaignSummary,
  type Character,
  type DiceRoll,
  type Area,
  type Combat,
  type RollOutcome,
  type TokenStats,
  type StoredPlace,
  type CampaignSettings,
  type PartyStash,
  type PendingXp,
  DEFAULT_SETTINGS,
} from '../shared/protocol.ts';
import srd from '../client/src/rules/srd-2024.json';
import { classLevels, type CharacterItem, type RulesItem } from '../shared/rules.ts';
import { attacksPerAction, castingCost, deathSaveProblem, useAttack, useSpell } from '../shared/turns.ts';
import type { SpellCast, TurnUse } from '../shared/protocol.ts';
import { addItems, canReach, coinsText, containersOf, lootText, rollCarried, rollLoot, roundGp, type Loot } from '../shared/treasure.ts';
import { haggleResult, isOpen, sellPrice, shopAt, stockFor, withDeal } from '../shared/shops.ts';
import { levelForXp, xpForCr } from '../shared/encounters.ts';
import { makeRng } from '../shared/random.ts';
import { ATTITUDES, SOCIAL_DC, TALK_OPTIONS, afterCheck, factsFor, npcReply, playerLine, type Attitude, type Conversation, type TalkFacts, type TalkKind } from '../shared/talk.ts';
import { makeQuest, type Quest, type QuestStatus } from '../shared/quests.ts';
import type { Handout, LogEntry, Message, PendingTrip, Recap, SoundSettings } from '../shared/protocol.ts';
import { defaultPin, generateRoadside, milesBetween, planTrip, REGION as TRAVEL_REGION, tripText } from '../shared/travel.ts';
import { growLand } from '../shared/land.ts';
import { coverBetween, coverBonus, coverText, type Cover } from '../shared/cover.ts';
import { fromCaster, inRange } from '../shared/geometry.ts';
import { SKILLS, doorStrength, skillName } from '../shared/checks.ts';
import { moveCostFt } from '../shared/terrain.ts';
import { REVIVALS, SPELL_EFFECTS, SUMMONINGS, rollBuffDice } from '../shared/effects.ts';
import { MAX_ATTUNED, encumbrance, magicOf, scrollNumbers, withMagic } from '../shared/magic.ts';
import { HOUSE_DEFAULTS } from '../shared/protocol.ts';
import { TRAPS, TRAP_KINDS, armed, crossesTrap, type Trap, type TrapKind } from '../shared/traps.ts';
import { CELL, REGION, markExplored, sightOf, type Sight, type Viewer } from '../shared/vision.ts';
import { blockedBy, crossesWall, doorState, isHiddenDoor, ensureDoorIds, insideDoor, publicPlace, summarize, type Door, type Npc, type PlaceContext, type PlaceKind, type GenerateKind } from '../shared/places.ts';
import { generateFor, generatePlace } from '../shared/generate.ts';
import type { CampaignExport, SnapshotWorld } from './campaign.ts';
import type { TimedEffect } from '../shared/protocol.ts';
import { checkHomebrew, emptyHomebrew, DAMAGE_TYPES, WEAPON_PROPERTIES, SCHOOLS, type Homebrew, type HomebrewKind } from '../shared/homebrew.ts';
import { inParty, tokenForCharacter, tokensOfLeaver } from '../shared/party.ts';
import { MIN_TOKEN_GAP, clampToBoard, dist, freeSpotNear, fromHex, onBoard, type Point } from '../shared/geometry.ts';

const MAX_PLACES = 300;

/** A game nobody has connected to for this long is deleted. */
const INACTIVE_GAME_TTL_MS = 180 * 24 * 60 * 60 * 1000; // ~6 months

type StoredMember = Omit<Member, 'connected'>;
interface StoredRoom {
  code: string;
  tableId: string; // device id of the Main Screen that created the game
  members: Record<string, StoredMember>;
  createdAt: number;
  phase: Phase;
  table: TableSettings;
  view: { x: number; y: number };
  board: { w: number; h: number };
  tokens: Record<string, Token>;
  highlight: Highlight | null;
  nextTokenId: number;
  /** The campaign loaded in this game; its world is saved to it after every change. */
  campaign: { key: string; name: string } | null;
  characters: Record<string, Character>;
  rolls: DiceRoll[];
  areas: Area[];
  homebrew: Homebrew;
  combat: Combat | null;
  places: Record<string, StoredPlace>;
  placeId: string;
  /** Goes up whenever the current place changes, so devices know to fetch it again. */
  placeRev: number;
  /** Goes up whenever the party explores more of the current place. */
  exploredRev?: number;
  settings: CampaignSettings;
  party?: PartyStash;
  xpPending?: PendingXp | null;
  quests?: Quest[];
  talks?: Record<string, Conversation>;
  log?: LogEntry[];
  /** The recap while the DM shows it (not saved). */
  recap?: Recap | null;
  handouts?: Handout[];
  messages?: Message[];
  /** The handout on the Main Screen (not saved). */
  /** Where each place sits on the regional map (miles), and a trip broken off for a fight. */
  pins?: Record<string, Point>;
  trip?: PendingTrip | null;
  showing?: string | null;
}

/** The rules' items with their prices and weights (for shops, selling and carrying). */
const ITEMS: RulesItem[] = withMagic((srd as unknown as { items: RulesItem[] }).items);

const KEY_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const KEY_LENGTH = 10;

function emptyWorld(): World {
  const board = DEFAULT_BOARD;
  const first = blankPlace('p1', board);
  return { board, tokens: {}, view: { x: board.w / 2, y: board.h / 2 }, highlight: null, nextTokenId: 1, characters: {}, areas: [], homebrew: emptyHomebrew(), combat: null, places: { [first.id]: first }, placeId: first.id };
}

/** The plain map every campaign starts with (and older campaigns get). */
function blankPlace(id: string, board: { w: number; h: number }): StoredPlace {
  return {
    id,
    name: 'Open ground',
    kind: 'blank',
    seed: 0,
    parentId: null,
    parentEntranceId: null,
    size: { w: board.w, h: board.h },
    ground: 'paper',
    features: [],
    walls: [],
    entrances: [],
    npcs: [],
    start: { x: board.w / 2, y: board.h / 2 },
    context: { description: '', mood: 'peaceful', size: 'medium', level: 1 },
  };
}

/**
 * Worlds saved before the map went gridless used hexes (q, r) and a board of
 * columns and rows: convert them to free positions.
 */
function migrateWorld<T extends Partial<World>>(w: T): T {
  const board = w.board as unknown as { cols?: number; rows?: number; w?: number; h?: number } | undefined;
  if (board && board.cols !== undefined) {
    w.board = { w: board.cols + 1, h: (board.rows ?? 28) * (Math.sqrt(3) / 2) + 0.6 };
    if (w.view) w.view = { x: w.view.x + 0.5, y: w.view.y + 0.6 };
  }
  for (const t of Object.values(w.tokens ?? {})) {
    const old = t as unknown as { q?: number; r?: number };
    if (old.q !== undefined && old.r !== undefined) {
      Object.assign(t, fromHex(old.q, old.r));
      delete old.q;
      delete old.r;
    }
  }
  for (const a of w.areas ?? []) {
    const o = a.origin as unknown as { q?: number; r?: number };
    const t = a.target as unknown as { q?: number; r?: number };
    if (o.q !== undefined) a.origin = fromHex(o.q, o.r!);
    if (t.q !== undefined) a.target = fromHex(t.q, t.r!);
  }
  for (const p of Object.values(w.places ?? {})) ensureDoorIds(p.features);
  // Worlds from before places existed: their board becomes the first place.
  if (!w.places || !Object.keys(w.places).length || !w.placeId || !w.places[w.placeId]) {
    const first = blankPlace(w.placeId ?? 'p1', w.board ?? DEFAULT_BOARD);
    w.places = { ...(w.places ?? {}), [first.id]: first };
    w.placeId = first.id;
  }
  return w;
}

function worldOf(room: StoredRoom): World {
  return {
    board: room.board,
    tokens: room.tokens,
    view: room.view,
    highlight: room.highlight,
    nextTokenId: room.nextTokenId,
    characters: room.characters,
    areas: room.areas,
    homebrew: room.homebrew,
    combat: room.combat,
    places: room.places,
    placeId: room.placeId,
    settings: room.settings,
    party: room.party,
    xpPending: room.xpPending ?? null,
    quests: room.quests ?? [],
    talks: room.talks ?? {},
    log: room.log ?? [],
    handouts: room.handouts ?? [],
    messages: room.messages ?? [],
    pins: room.pins ?? {},
    trip: room.trip ?? null,
  };
}

function applyWorld(room: StoredRoom, world: World) {
  migrateWorld(world);
  room.board = world.board;
  room.tokens = world.tokens;
  room.view = world.view;
  room.highlight = world.highlight;
  room.nextTokenId = world.nextTokenId;
  room.characters = world.characters ?? {};
  room.areas = world.areas ?? [];
  room.homebrew = { ...emptyHomebrew(), ...(world.homebrew ?? {}) };
  room.combat = world.combat ?? null;
  room.places = world.places;
  room.placeId = world.placeId;
  room.placeRev = (room.placeRev ?? 0) + 1;
  room.settings = { ...DEFAULT_SETTINGS, ...(world.settings ?? {}) };
  room.party = world.party ?? { gold: 0, items: [] };
  room.xpPending = world.xpPending ?? null;
  room.quests = world.quests ?? [];
  room.talks = world.talks ?? {};
  room.log = world.log ?? [];
  room.recap = null;
  room.handouts = world.handouts ?? [];
  room.messages = world.messages ?? [];
  room.showing = null;
  room.pins = Object.fromEntries(Object.entries(world.pins ?? {}).filter(([, p]) => p && Number.isFinite(p.x) && Number.isFinite(p.y)).map(([k, p]) => [k, { x: Number(p.x), y: Number(p.y) }]));
  room.trip = world.trip && typeof world.trip.to === 'string' ? world.trip : null;
}

const DEFAULT_BOARD = { w: 40, h: 25 };

/** Fills in anything missing, e.g. for games saved by an older version of the app. */
function withDefaults(room: Partial<StoredRoom> & Pick<StoredRoom, 'code' | 'tableId' | 'members' | 'createdAt'>): StoredRoom {
  migrateWorld(room);
  const board = room.board ?? DEFAULT_BOARD;
  return {
    phase: 'lobby',
    view: { x: board.w / 2, y: board.h / 2 },
    tokens: {},
    highlight: null,
    nextTokenId: 1,
    campaign: null,
    characters: {},
    rolls: [],
    areas: [],
    combat: null,
    places: {},
    placeId: 'p1',
    placeRev: 1,
    ...room,
    settings: { ...DEFAULT_SETTINGS, ...(room.settings ?? {}) },
    homebrew: { ...emptyHomebrew(), ...(room.homebrew ?? {}) },
    board,
    table: {
      pxPerMm: DEFAULT_PX_PER_MM,
      hexMm: DEFAULT_HEX_MM,
      calibrated: false,
      calibrating: false,
      viewport: null,
      ...room.table,
    },
  };
}
interface Attachment {
  clientId: string;
  placeRev?: number; // the version of the current place this device has
  exploredRev?: number; // and of what the party has explored there
}

/** Mistakes caused by the user (shown to them as a friendly message). */
class GameError extends Error {}

/**
 * One game. Every device in the game holds a WebSocket to the same GameRoom,
 * which keeps the game's state and saves it in its own storage, so a game
 * survives restarts and can be resumed later.
 */
export class GameRoom extends DurableObject<Env> {
  private room: StoredRoom | null | undefined; // undefined = not loaded from storage yet

  // ---------- called by the Worker ----------

  /** Creates the game. Returns false if this code is already used. */
  async init(code: string, tableId: string): Promise<boolean> {
    if (await this.load()) return false;
    this.room = withDefaults({
      code,
      tableId,
      createdAt: Date.now(),
      members: {
        [tableId]: { id: tableId, role: 'table', name: 'Main Screen', seat: null, color: '' },
      },
    });
    for (const id of Object.keys(this.room.places)) this.changedPlaces.add(id);
    await this.save();
    return true;
  }

  /** Whether this game exists (used to stop people guessing codes). */
  async exists(): Promise<boolean> {
    return !!(await this.load());
  }

  async getState(): Promise<RoomState | null> {
    const room = await this.load();
    return room ? forPlayers(this.state(room), room, this.partySight(room)) : null;
  }

  /** WebSocket connections arrive here. */
  async fetch(request: Request): Promise<Response> {
    const clientId = new URL(request.url).searchParams.get('clientId') ?? '';
    const { 0: client, 1: server } = new WebSocketPair();
    if (!clientId || clientId.length > 100 || !(await this.load())) {
      // Not kept by the game (there is none): a plain accept, so the device really gets
      // this close (a hibernating socket closed this early was never told, and waited forever).
      server.accept();
      server.close(CLOSE_NO_ROOM, 'No game found with this code.');
      return new Response(null, { status: 101, webSocket: client });
    }
    // Hibernation API: the game can sleep between messages without dropping connections.
    this.ctx.acceptWebSocket(server, [clientId]);
    server.serializeAttachment({ clientId } satisfies Attachment);
    // The same device opened the game again (e.g. a second tab): the old one stops.
    for (const old of this.ctx.getWebSockets(clientId)) {
      if (old !== server) old.close(CLOSE_REPLACED, 'Opened on another tab or device.');
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  // ---------- WebSocket events ----------

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    } catch {
      return;
    }
    if (typeof msg?.id !== 'number') return;
    const { clientId } = ws.deserializeAttachment() as Attachment;
    try {
      // The DM's changes can be undone: remember what they changed.
      const room = await this.load();
      const before = room && room.members[clientId]?.role === 'dm' && UNDOABLE.has(msg.type) ? this.snapshotForUndo(room, msg) : null;
      const data = await this.handle(ws, clientId, msg);
      if (before && this.room) this.recordUndo(this.room, before, msg);
      send(ws, { type: 'reply', id: msg.id, ok: true, data });
    } catch (err) {
      if (!(err instanceof GameError)) console.error(err);
      const error = err instanceof GameError ? err.message : 'Something went wrong on the server.';
      send(ws, { type: 'reply', id: msg.id, ok: false, error });
    }
  }

  async webSocketClose(ws: WebSocket) {
    const room = await this.load();
    if (room) this.broadcast(room, ws);
  }

  async webSocketError(ws: WebSocket) {
    await this.webSocketClose(ws);
  }

  async alarm() {
    if (this.ctx.getWebSockets().length > 0) {
      await this.scheduleCleanup();
      return;
    }
    await this.ctx.storage.deleteAll();
    this.room = null;
  }

  // ---------- game logic ----------

  private async handle(ws: WebSocket, clientId: string, msg: ClientMessage): Promise<unknown> {
    const room = await this.load();
    if (!room) throw new GameError('This game no longer exists.');
    const me = room.members[clientId];

    switch (msg.type) {
      case 'rejoin': {
        if (!me) throw new GameError('You are no longer in this game.');
        ws.serializeAttachment({ clientId } satisfies Attachment);
        this.broadcast(room);
        await this.scheduleCleanup();
        return { member: this.toMember(me) } satisfies Requests['rejoin']['result'];
      }

      case 'join': {
        const member = await this.join(room, clientId, msg);
        ws.serializeAttachment({ clientId } satisfies Attachment);
        await this.commit(room);
        return { member: this.toMember(member) } satisfies Requests['join']['result'];
      }

      case 'leave': {
        // The Main Screen stays a member so it can come back; others are removed.
        // Their character's token is parked out of sight (it belongs to the campaign); they get it back when they rejoin.
        if (me && me.role !== 'table') {
          delete room.members[clientId];
          parkTokensOf(room, clientId);
        }
        await this.commit(room, ws);
        return null;
      }

      case 'seat:change': {
        if (me?.role !== 'player') throw new GameError('Only players have seats.');
        assertSeatFree(room, msg.seat, clientId);
        me.seat = msg.seat;
        await this.save();
        this.broadcast(room);
        return null;
      }

      case 'dm:kick': {
        if (me?.role !== 'dm') throw new GameError('Only the Dungeon Master can do that.');
        const target = room.members[msg.memberId];
        // Players, and a co-DM (by the main DM).
        if (!target || !(target.role === 'player' || (target.role === 'dm' && target.coDm && !me.coDm))) throw new GameError('Player not found.');
        delete room.members[target.id];
        parkTokensOf(room, target.id);
        for (const s of this.ctx.getWebSockets(target.id)) {
          send(s, { type: 'room:kicked' });
          s.close(CLOSE_KICKED, 'Removed by the Dungeon Master.');
        }
        // The parked token is part of the campaign: save it there too.
        return this.commit(room);
      }

      case 'game:phase': {
        requireRole(me, 'dm');
        if (msg.phase !== 'lobby' && msg.phase !== 'playing') throw new GameError('Unknown phase.');
        if (msg.phase === 'playing' && !room.campaign) throw new GameError('Choose or create a campaign first.');
        const starting = msg.phase === 'playing' && room.phase !== 'playing';
        room.phase = msg.phase;
        if (starting) addLog(room, `Session ${(room.log ?? []).filter((l) => l.session).length + 1}`, true);
        if (msg.phase === 'playing') {
          seatParty(room);
        }
        await this.commit(room);
        if (starting) {
          const date = new Date().toISOString().slice(0, 10);
          await this.campaignStub(room.campaign!.key).snapshot(`Session started ${date}`, worldOf(room), true);
        }
        return null;
      }

      case 'table:calibrate': {
        requireRole(me, 'dm', 'table');
        const t = room.table;
        if (msg.pxPerMm !== undefined) t.pxPerMm = num(msg.pxPerMm, 0.5, 40);
        if (msg.hexMm !== undefined) t.hexMm = num(msg.hexMm, 10, 80);
        if (msg.calibrating !== undefined) t.calibrating = !!msg.calibrating;
        if (msg.done) {
          t.calibrating = false;
          t.calibrated = true;
        }
        return this.commit(room);
      }

      case 'table:viewport': {
        requireRole(me, 'table');
        room.table.viewport = { w: num(msg.w, 100, 20000), h: num(msg.h, 100, 20000) };
        // null: the Main Screen left the map (lobby, calibration), so the DM's frame stops showing an old view.
        if (msg.shown === null) room.table.shown = null;
        else if (msg.shown) room.table.shown = { x: num(msg.shown.x, -1e5, 1e5), y: num(msg.shown.y, -1e5, 1e5), scale: num(msg.shown.scale, 1, 1000) };
        // Only the game's own record changes (not the campaign): no campaign save needed.
        await this.save();
        this.broadcast(room);
        return null;
      }

      case 'view:set': {
        requireRole(me, 'dm', 'table');
        room.view = { x: num(msg.x, 0, room.board.w), y: num(msg.y, 0, room.board.h) };
        if (me!.role === 'dm') {
          room.table.camera = { ...room.table.camera, mode: 'directed', scale: msg.scale !== undefined ? num(msg.scale, 4, 300) : (room.table.camera?.scale ?? 40) };
        }
        return this.commit(room);
      }

      case 'view:mode': {
        requireRole(me, 'dm');
        // The follow zoom stays with follow mode, so pulling back doesn't mean leaving it.
        const zoom = msg.zoom !== undefined ? num(msg.zoom, 0.25, 4) : room.table.camera?.zoom;
        room.table.camera = { mode: msg.mode === 'directed' ? 'directed' : 'auto', scale: room.table.camera?.scale ?? 40, ...(zoom !== undefined && { zoom }) };
        return this.commit(room);
      }

      case 'door:toggle': {
        if (!me || me.role === 'table') throw new GameError('Not allowed.');
        const place = room.places[room.placeId];
        const door = place.features.find((f): f is Door => f.t === 'door' && f.id === msg.doorId);
        if (!door) throw new GameError('Door not found.');
        const state = doorState(place.doors, door);
        if (state.broken) throw new GameError('The door is broken: it won\'t close any more.');
        if (me.role === 'player' && isHiddenDoor(place.doors, door)) throw new GameError('Door not found.');
        if (me.role === 'player') {
          // A player's character has to be next to the door, and it mustn't be locked.
          const mine = Object.values(room.tokens).filter((t) => t.ownerId === me.id && (!msg.tokenId || t.id === msg.tokenId));
          if (!mine.some((t) => dist(t, door) <= door.w / 2 + 1.3)) throw new GameError('Too far away to reach the door.');
          if (state.locked) {
            this.notifyRole(room, 'dm', `${mine[0]?.name ?? me.name} tried a locked door.`);
            throw new GameError("It's locked.");
          }
          if (state.open && Object.values(room.tokens).some((t) => dist(t, door) < 0.55)) throw new GameError('Someone is standing in the doorway.');
        }
        place.doors = { ...(place.doors ?? {}), [door.id!]: { ...(place.doors?.[door.id!] ?? {}), open: !state.open } };
        this.touchPlace(room, place.id, false);
        await this.commit(room);
        return { open: !state.open } satisfies Requests['door:toggle']['result'];
      }

      case 'door:force': {
        // Force a stuck or locked door open (Athletics), or pick its lock (thieves' tools: Sleight of Hand).
        if (!me || me.role === 'table') throw new GameError('Not allowed.');
        const place = room.places[room.placeId];
        const door = place.features.find((f): f is Door => f.t === 'door' && f.id === msg.doorId);
        const token = room.tokens[msg.tokenId];
        if (!door || !token) throw new GameError('Door not found.');
        if (me.role === 'player' && token.ownerId !== me.id) throw new GameError('You can only do this with your own character.');
        if (dist(token, door) > door.w / 2 + 1.3) throw new GameError('Too far away to reach the door.');
        const state = doorState(place.doors, door);
        if (state.broken || state.open) throw new GameError('The door is already open.');
        const pick = msg.how === 'pick';
        if (pick && !state.locked) throw new GameError("It isn't locked.");
        const strength = doorStrength(place.kind);
        const dc = pick ? strength.pickDc : strength.forceDc;
        const skill = pick ? 'sleight-of-hand' : 'athletics';
        const bonus = checkBonus(room, token, skill, pick ? 'dex' : 'str');
        const [[d20]] = await this.askDice(room, token.ownerId ?? me.id, `${token.name}: ${pick ? 'pick the lock' : 'force the door'} (${skillName(skill)})`, [{ sides: 20, count: 1 }]);
        const success = d20 + bonus >= dc;
        if (success) {
          place.doors = {
            ...(place.doors ?? {}),
            [door.id!]: pick ? { ...(place.doors?.[door.id!] ?? {}), locked: false } : { ...(place.doors?.[door.id!] ?? {}), broken: true, open: true, locked: false },
          };
          this.touchPlace(room, place.id, false);
        } else if (!pick) {
          this.notifyRole(room, 'dm', `${token.name} tried to force a door and made a lot of noise.`);
        }
        const roll = this.recordRoll(room, {
          id: crypto.randomUUID(), byId: me.id, byName: token.name,
          label: `${token.name}: ${pick ? 'pick the lock' : 'force the door'} (${skillName(skill)}, DC ${dc})`,
          groups: [{ sides: 20, rolls: [d20], kept: [d20], total: d20 }], modifier: bonus, total: d20 + bonus, at: Date.now(),
          outcomes: [{ target: strength.name, result: success ? 'hit' : 'miss', damage: 0, note: success ? (pick ? 'the lock clicks open' : 'it bursts open') : pick ? 'the lock holds' : "it holds (and that was loud)" }],
        });
        await this.commit(room);
        return { roll, success } satisfies Requests['door:force']['result'];
      }

      case 'door:smash': {
        // Attack a door: it has an AC and hit points; at 0 it breaks.
        if (!me || me.role === 'table') throw new GameError('Not allowed.');
        const place = room.places[room.placeId];
        const door = place.features.find((f): f is Door => f.t === 'door' && f.id === msg.doorId);
        const attacker = room.tokens[msg.attackerId];
        if (!door || !attacker) throw new GameError('Door not found.');
        if (me.role === 'player' && attacker.ownerId !== me.id) throw new GameError('You can only attack with your own character.');
        const state = doorState(place.doors, door);
        if (state.broken) throw new GameError('The door is already broken.');
        const strength = doorStrength(place.kind);
        const toHit = Math.round(num(msg.toHit, -10, 40)) - exhaustionPenalty(attacker);
        const [[d20]] = await this.askDice(room, me.id, `${attacker.name}: ${cleanTitle(msg.label) || 'attack'} the door`, [{ sides: 20, count: 1 }]);
        const hit = d20 === 20 || (d20 !== 1 && d20 + toHit >= strength.ac);
        let dealt = 0;
        let note = hit ? '' : 'it glances off';
        if (hit) {
          const type = String(msg.damageType ?? '').toLowerCase();
          const dice = diceList(msg.damage);
          const rolls = dice.length ? (await this.askDice(room, me.id, `${attacker.name}: damage to the door`, dice.map((g) => ({ sides: g.sides, count: g.count * (d20 === 20 ? 2 : 1) })))).flat() : [];
          // Objects aren't hurt by poison or psychic damage.
          dealt = type === 'poison' || type === 'psychic' ? 0 : Math.max(0, rolls.reduce((a, b) => a + b, 0) + Math.round(num(msg.damageBonus, -20, 50)));
          const damage = state.damage + dealt;
          const broken = damage >= strength.hp;
          place.doors = { ...(place.doors ?? {}), [door.id!]: { ...(place.doors?.[door.id!] ?? {}), damage, ...(broken ? { broken: true, open: true, locked: false } : {}) } };
          note = broken ? 'the door breaks!' : dealt ? `${damage} of ${strength.hp} damage: it's splintering` : 'no effect';
          this.touchPlace(room, place.id, false);
        }
        const roll = this.recordRoll(room, {
          id: crypto.randomUUID(), byId: me.id, byName: attacker.name,
          label: `${attacker.name} → ${strength.name}: ${cleanTitle(msg.label) || 'attack'} (AC ${strength.ac})`,
          groups: [{ sides: 20, rolls: [d20], kept: [d20], total: d20 }], modifier: toHit, total: d20 + toHit, at: Date.now(),
          outcomes: [{ target: strength.name, result: hit ? (d20 === 20 ? 'crit' : 'hit') : 'miss', damage: dealt, note }],
        });
        await this.commit(room);
        return { roll } satisfies Requests['door:smash']['result'];
      }

      case 'explore:search': {
        // The Search action: a Wisdom (Perception) check to find hidden traps and secret doors within 15 ft.
        if (!me || me.role === 'table') throw new GameError('Not allowed.');
        const token = room.tokens[msg.tokenId];
        if (!token) throw new GameError('Token not found.');
        if (me.role === 'player' && token.ownerId !== me.id) throw new GameError('You can only search with your own character.');
        const combat = room.combat;
        if (combat && combat.round > 0 && combat.order[combat.turn]?.tokenId === token.id) {
          combat.used[token.id] = { ...(combat.used[token.id] ?? {}), action: true };
        }
        const bonus = checkBonus(room, token, 'perception', 'wis');
        const [[d20]] = await this.askDice(room, token.ownerId ?? me.id, `${token.name}: search (Perception)`, [{ sides: 20, count: 1 }]);
        const found = this.discover(room, token, d20 + bonus, 3);
        const roll = this.recordRoll(room, {
          id: crypto.randomUUID(), byId: me.id, byName: token.name,
          label: `${token.name}: search (Perception)`,
          groups: [{ sides: 20, rolls: [d20], kept: [d20], total: d20 }], modifier: bonus, total: d20 + bonus, at: Date.now(),
          outcomes: [{ target: 'Search', result: found.length ? 'hit' : 'miss', damage: 0, note: found.length ? `found ${found.join(', ')}` : 'nothing found nearby' }],
        });
        await this.commit(room);
        return { roll, found } satisfies Requests['explore:search']['result'];
      }

      case 'loot:search': {
        // Searching a chest, a desk, a fallen foe…: an Intelligence (Investigation) check;
        // what's in plain sight is always found, a good search (15+) finds what's tucked away.
        const { token, c } = ownCharacter(room, me, msg.tokenId);
        if ((hpOf(room, token)?.current ?? 1) <= 0) throw new GameError(`${c.name} can't search right now.`);
        const place = room.places[room.placeId];
        const rng = makeRng((Math.random() * 2 ** 32) >>> 0);
        let loot: Loot;
        let what: string;
        if (msg.bodyId) {
          const body = room.tokens[msg.bodyId];
          if (!body || body.kind === 'player' || (body.hidden && me!.role !== 'dm')) throw new GameError('Not found.');
          if ((hpOf(room, body)?.current ?? 1) > 0) throw new GameError(`${body.name} isn't down.`);
          if (dist(token, body) > 1.6) throw new GameError(`Get next to ${body.name} first.`);
          if (body.looted) throw new GameError(`${body.name} has already been searched.`);
          body.looted = true;
          loot = rollCarried(rng, body.stats?.cr ?? 0.5, body.stats?.creature);
          what = body.name;
        } else {
          const box = containersOf(place).find((k) => k.key === msg.key);
          if (!box) throw new GameError('There is nothing to search there.');
          if (!canReach(box, token)) throw new GameError(`Get next to the ${box.name} first.`);
          const have = place.loot?.[box.key];
          if (have?.searchedBy) throw new GameError(`The ${box.name} has already been searched${have.searchedBy ? ` by ${have.searchedBy}` : ''}.`);
          loot = have ?? rollLoot(rng, box.kind, partyLevel(room));
          // Taken now, so two people can't empty it at once.
          place.loot = { ...(place.loot ?? {}), [box.key]: { gold: 0, items: [], searchedBy: c.name } };
          this.touchPlace(room, place.id, false);
          what = `the ${box.name}`;
        }
        const combat = room.combat;
        if (combat && combat.round > 0 && combat.order[combat.turn]?.tokenId === token.id) combat.used[token.id] = { ...(combat.used[token.id] ?? {}), action: true };
        const bonus = checkBonus(room, token, 'investigation', 'int');
        const [[d20]] = await this.askDice(room, token.ownerId ?? me!.id, `${c.name}: search ${what} (Investigation)`, [{ sides: 20, count: 1 }]);
        const total = d20 + bonus;
        const found = { gold: loot.gold, items: loot.items.map((i) => ({ ...i })) };
        const tucked = loot.hidden && (loot.hidden.gold > 0 || loot.hidden.items.length) ? loot.hidden : null;
        if (tucked && total >= 15) {
          found.gold = roundGp(found.gold + tucked.gold);
          found.items.push(...tucked.items.map((i) => ({ ...i })));
        }
        c.gold = roundGp(c.gold + found.gold);
        addItems(c.items, found.items);
        reweigh(c);
        const roll = this.recordRoll(room, {
          id: crypto.randomUUID(), byId: me!.id, byName: c.name,
          label: `${c.name}: search ${what} (Investigation)`,
          groups: [{ sides: 20, rolls: [d20], kept: [d20], total: d20 }], modifier: bonus, total, at: Date.now(),
          outcomes: [{ target: what, result: 'info', damage: 0, note: `found ${lootText(found)}${tucked && total >= 15 ? ' (some of it well hidden)' : ''}` }],
        });
        if (found.gold || found.items.length) addLog(room, `${c.name} found ${lootText(found)} (${what}).`);
        if (tucked && total < 15) this.notifyRole(room, 'dm', `${c.name} missed something hidden in ${what}: ${lootText(tucked)}.`);
        await this.commit(room);
        return { roll, found } satisfies Requests['loot:search']['result'];
      }

      case 'loot:set': {
        requireRole(me, 'dm');
        const place = room.places[room.placeId];
        if (!containersOf(place).some((k) => k.key === msg.key)) throw new GameError('There is nothing to fill there.');
        const loot = { ...(place.loot ?? {}) };
        if (msg.clear) delete loot[msg.key];
        else loot[msg.key] = { gold: Math.min(1_000_000, Math.max(0, roundGp(Number(msg.gold) || 0))), items: (Array.isArray(msg.items) ? msg.items : []).slice(0, 30).map(cleanItem).filter((i) => i.qty > 0), set: true };
        place.loot = loot;
        this.touchPlace(room, place.id, false);
        return this.commit(room);
      }

      case 'shop:buy':
      case 'shop:sell':
      case 'shop:haggle': {
        const { token, c } = ownCharacter(room, me, msg.tokenId);
        const place = room.places[room.placeId];
        const shop = shopAt(place, token);
        if (!shop) throw new GameError('Go into a shop first.');
        if (!isOpen(shop.kind, room.settings.time)) throw new GameError(`${shop.name} is closed for the night.`);
        const here = { deals: { ...(place.shops?.[shop.key]?.deals ?? {}) }, sold: { ...(place.shops?.[shop.key]?.sold ?? {}) } };
        const deal = (here.deals[c.id] ?? 0) + (shopMoods(room)[shop.key]?.[c.id] ?? 0);
        const save = () => {
          place.shops = { ...(place.shops ?? {}), [shop.key]: here };
          this.touchPlace(room, place.id, false);
        };
        if (msg.type === 'shop:buy') {
          const line = stockFor(shop.kind, ITEMS, partyLevel(room), here.sold).find((l) => l.index === msg.index);
          if (!line) throw new GameError('They don’t sell that here.');
          const qty = Math.min(100, Math.max(1, Math.floor(Number(msg.qty) || 1)));
          if (line.left !== null && qty > line.left) throw new GameError(line.left ? `They only have ${line.left} left.` : 'They’ve sold out.');
          const paid = roundGp(withDeal(line.price, deal) * qty);
          if (c.gold + 1e-9 < paid) throw new GameError(`That costs ${coinsText(paid)}, and ${c.name} has ${coinsText(c.gold)}.`);
          c.gold = roundGp(c.gold - paid);
          addItems(c.items, [{ index: line.index, name: line.name, qty }]);
          if (line.left !== null) here.sold[line.index] = (here.sold[line.index] ?? 0) + qty;
          reweigh(c);
          save();
          this.notifyRole(room, 'dm', `${c.name} bought ${qty > 1 ? `${qty} × ` : ''}${line.name} at ${shop.name} for ${coinsText(paid)}.`);
          await this.commit(room);
          return { paid } satisfies Requests['shop:buy']['result'];
        }
        if (msg.type === 'shop:sell') {
          const item = c.items[Math.floor(Number(msg.item))];
          if (!item) throw new GameError('Item not found.');
          if (item.equipped || item.attuned) throw new GameError(`Take off the ${item.name} first.`);
          const each = sellPrice(item, ITEMS, deal);
          if (!each) throw new GameError(`Nobody here wants to buy the ${item.name}.`);
          const qty = Math.min(item.qty, Math.max(1, Math.floor(Number(msg.qty) || 1)));
          const got = roundGp(each * qty);
          item.qty -= qty;
          if (item.qty <= 0) c.items.splice(c.items.indexOf(item), 1);
          c.gold = roundGp(c.gold + got);
          reweigh(c);
          save();
          this.notifyRole(room, 'dm', `${c.name} sold ${qty > 1 ? `${qty} × ` : ''}${item.name} at ${shop.name} for ${coinsText(got)}.`);
          await this.commit(room);
          return { got } satisfies Requests['shop:sell']['result'];
        }
        // Haggling: a Charisma (Persuasion) check, once per shop.
        if (here.deals[c.id] !== undefined) throw new GameError(`${c.name} has already haggled here.`);
        const bonus = checkBonus(room, token, 'persuasion', 'cha');
        const [[d20]] = await this.askDice(room, token.ownerId ?? me!.id, `${c.name}: haggle at ${shop.name} (Persuasion)`, [{ sides: 20, count: 1 }]);
        const total = d20 + bonus;
        const result = haggleResult(total);
        here.deals[c.id] = result.deal;
        save();
        const roll = this.recordRoll(room, {
          id: crypto.randomUUID(), byId: me!.id, byName: c.name,
          label: `${c.name}: haggle at ${shop.name} (Persuasion)`,
          groups: [{ sides: 20, rolls: [d20], kept: [d20], total: d20 }], modifier: bonus, total, at: Date.now(),
          outcomes: [{ target: shop.name, result: 'info', damage: 0, note: result.text }],
        });
        await this.commit(room);
        return { roll } satisfies Requests['shop:haggle']['result'];
      }

      case 'party:put':
      case 'party:take': {
        const c = room.characters[msg.characterId];
        if (!c) throw new GameError('Character not found.');
        if (me?.role !== 'dm' && !(me?.role === 'player' && c.ownerId === me.id)) throw new GameError('You can only do this with your own character.');
        const party = (room.party ??= { gold: 0, items: [] });
        const [from, to] = msg.type === 'party:put' ? [c, party] : [party, c];
        if (msg.gold) {
          const gold = roundGp(Math.min(from.gold, Math.max(0, Number(msg.gold) || 0)));
          if (gold <= 0) throw new GameError('There is no gold to move.');
          from.gold = roundGp(from.gold - gold);
          to.gold = roundGp(to.gold + gold);
        }
        moveItem(from.items, msg.item, msg.qty, to.items);
        reweigh(c);
        return this.commit(room);
      }

      case 'party:add': {
        requireRole(me, 'dm');
        const party = (room.party ??= { gold: 0, items: [] });
        const gold = Math.min(1_000_000, Math.max(0, roundGp(Number(msg.gold) || 0)));
        const items = (Array.isArray(msg.items) ? msg.items : []).slice(0, 30).map(cleanItem).filter((i) => i.qty > 0);
        if (!gold && !items.length) throw new GameError('Nothing to add.');
        party.gold = roundGp(party.gold + gold);
        addItems(party.items, items);
        this.notify(room, `The party gets ${lootText({ gold, items })}.`);
        return this.commit(room);
      }

      case 'party:split': {
        requireRole(me, 'dm');
        const party = (room.party ??= { gold: 0, items: [] });
        const takers = [...new Set(Object.values(room.tokens).filter((t) => inParty(t) && t.characterId && room.characters[t.characterId] && !(t.conditions ?? []).includes('dead')).map((t) => t.characterId!))];
        if (!takers.length || party.gold <= 0) throw new GameError('Nothing to share out.');
        const each = Math.floor((party.gold * 100) / takers.length) / 100;
        for (const id of takers) {
          room.characters[id].gold = roundGp(room.characters[id].gold + each);
          reweigh(room.characters[id]);
        }
        party.gold = roundGp(party.gold - each * takers.length);
        this.notify(room, `The party's gold is shared out: ${coinsText(each)} each.`);
        return this.commit(room);
      }

      case 'item:give': {
        const from = room.characters[msg.fromId];
        const to = room.characters[msg.toId];
        if (!from || !to || from === to) throw new GameError('Character not found.');
        if (me?.role !== 'dm' && !(me?.role === 'player' && from.ownerId === me.id)) throw new GameError('You can only give your own things.');
        let what = '';
        if (msg.gold) {
          const gold = roundGp(Math.min(from.gold, Math.max(0, Number(msg.gold) || 0)));
          if (gold <= 0) throw new GameError('There is no gold to give.');
          from.gold = roundGp(from.gold - gold);
          to.gold = roundGp(to.gold + gold);
          what = coinsText(gold);
        }
        const moved = moveItem(from.items, msg.item, msg.qty, to.items);
        if (moved) what = [what, moved.qty > 1 ? `${moved.qty} × ${moved.name}` : moved.name].filter(Boolean).join(' and ');
        if (!what) throw new GameError('Nothing to give.');
        reweigh(from);
        reweigh(to);
        this.notify(room, `${from.name} gives ${to.name} ${what}.`);
        return this.commit(room);
      }

      case 'xp:award': {
        requireRole(me, 'dm');
        const amount = Math.min(1_000_000, Math.max(0, Math.floor(Number(msg.amount) || 0)));
        const ids = (Array.isArray(msg.characterIds) ? msg.characterIds : []).filter((id) => room.characters[id]);
        if (!ids.length) throw new GameError('Choose who gets the experience.');
        const ready: string[] = [];
        for (const id of ids) {
          const c = room.characters[id];
          c.xp = Math.min(10_000_000, c.xp + amount);
          if (levelForXp(c.xp) > c.level) ready.push(c.name);
        }
        room.xpPending = null;
        if (ready.length) addLog(room, `${ready.join(' and ')} reached a new level.`);
        this.notify(room, `${amount} XP each for ${ids.map((id) => room.characters[id].name).join(', ')}.${ready.length ? ` ${ready.join(' and ')} can level up!` : ''}`);
        return this.commit(room);
      }

      case 'xp:dismiss': {
        requireRole(me, 'dm');
        room.xpPending = null;
        return this.commit(room);
      }

      case 'quest:save': {
        requireRole(me, 'dm');
        const q = msg.quest ?? ({} as Quest);
        const quests = (room.quests ??= []);
        const old = q.id ? quests.find((x) => x.id === q.id) : undefined;
        if (!old && quests.length >= 200) throw new GameError('Too many quests.');
        const clean = cleanQuest({ ...(old ?? {}), ...q, id: old?.id ?? crypto.randomUUID().slice(0, 8), createdAt: old?.createdAt ?? Date.now() } as Quest, room);
        if (old) Object.assign(old, clean);
        else {
          quests.push(clean);
          if (clean.status !== 'secret') addLog(room, `New quest: ${clean.title} (from ${clean.giver}).`);
        }
        await this.commit(room);
        return { questId: clean.id } satisfies Requests['quest:save']['result'];
      }

      case 'quest:make': {
        requireRole(me, 'dm');
        const place = room.places[room.placeId];
        const giver = msg.giverId ? place.npcs.find((n) => n.id === msg.giverId) : undefined;
        const made = makeQuest(makeRng((Math.random() * 2 ** 32) >>> 0), place, giver);
        const quest = cleanQuest({ ...made, status: 'secret', id: crypto.randomUUID().slice(0, 8), createdAt: Date.now(), placeId: place.id }, room);
        (room.quests ??= []).push(quest);
        await this.commit(room);
        return { questId: quest.id } satisfies Requests['quest:make']['result'];
      }

      case 'quest:delete': {
        requireRole(me, 'dm');
        room.quests = (room.quests ?? []).filter((q) => q.id !== msg.questId);
        return this.commit(room);
      }

      case 'quest:update': {
        if (!me || me.role === 'table') throw new GameError('Not allowed.');
        const q = (room.quests ?? []).find((x) => x.id === msg.questId);
        if (!q || (me.role === 'player' && q.status === 'secret')) throw new GameError('Quest not found.');
        if (msg.step !== undefined) {
          const step = q.steps[Math.floor(Number(msg.step))];
          if (!step) throw new GameError('Step not found.');
          if (me.role === 'player' && q.status !== 'active') throw new GameError('Take on the quest first.');
          step.done = !step.done;
        }
        if (msg.status) {
          const to = (['secret', 'offered', 'active', 'done', 'failed'] as const).find((x) => x === msg.status);
          if (!to) throw new GameError('Unknown.');
          // Players can only take on a quest they've been offered.
          if (me.role === 'player' && !(q.status === 'offered' && to === 'active')) throw new GameError('Only the Dungeon Master can do that.');
          if (to !== q.status) {
            const was = q.status;
            q.status = to;
            if (to === 'active') addLog(room, `The party took on a quest: ${q.title}.`);
            if (to === 'offered' && was === 'secret') addLog(room, `${q.giver} asked for help: ${q.title}.`);
            if (to === 'failed') addLog(room, `Quest failed: ${q.title}.`);
            if (to === 'done') {
              addLog(room, `Quest done: ${q.title}.`);
              for (const s of q.steps) s.done = true;
              // The reward: gold into the party's pot, XP for whoever is playing.
              if (!q.paid) {
                q.paid = true;
                if (q.gold) {
                  room.party ??= { gold: 0, items: [] };
                  room.party.gold = roundGp(room.party.gold + q.gold);
                }
                const players = [...new Set(Object.values(room.tokens).filter((t) => inParty(t) && t.characterId && room.characters[t.characterId]).map((t) => t.characterId!))];
                if (q.xp && players.length) for (const id of players) room.characters[id].xp += q.xp;
                this.notify(room, `Quest done: ${q.title}!${q.gold ? ` ${coinsText(q.gold)} for the party's pot.` : ''}${q.xp && players.length ? ` ${q.xp} XP each.` : ''}`);
              }
            }
          }
        }
        return this.commit(room);
      }

      case 'talk:say': {
        const { token, c } = ownCharacter(room, me, msg.tokenId);
        const npcToken = room.tokens[msg.npcTokenId];
        if (!npcToken || npcToken.kind === 'player' || npcToken.summon || (npcToken.hidden && me!.role !== 'dm')) throw new GameError('There is nobody there to talk to.');
        if (dist(token, npcToken) > 8) throw new GameError(`Get closer to ${npcToken.name} to talk (within 40 ft).`);
        const option = TALK_OPTIONS.find((o) => o.kind === msg.kind) ?? (msg.kind === 'say' ? { kind: 'say' as TalkKind, label: 'Say' } : null);
        if (!option) throw new GameError('Unknown.');
        const text = typeof msg.text === 'string' ? msg.text.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
        if (option.kind === 'say' && !text) throw new GameError('Say something first.');
        const place = room.places[room.placeId];
        const npc = npcFor(place, npcToken);
        const conv = conversation(room, npcToken, npc);
        const attitude = conv.attitude[c.id] ?? startingAttitude(npc.personality);
        conv.lines.push({ from: 'player', who: c.name, text: playerLine(option.kind, text), at: Date.now(), characterId: c.id });
        // A social check: rolled by the server against the person's attitude.
        let roll: DiceRoll | null = null;
        let success: boolean | undefined;
        if ('check' in option && option.check) {
          const { skill, ability } = option.check;
          const dc = option.kind === 'insight' ? (/terrible liar/.test(npc.personality) ? 8 : 13) : SOCIAL_DC[attitude];
          const bonus = checkBonus(room, token, skill, ability);
          const label = `${c.name}: ${option.label.replace(/ \(.*\)$/, '')} ${npc.name.split(' ')[0]} (${skill[0].toUpperCase() + skill.slice(1)})`;
          const [[d20]] = await this.askDice(room, token.ownerId ?? me!.id, label, [{ sides: 20, count: 1 }]);
          const total = d20 + bonus;
          success = total >= dc;
          const after = afterCheck(option.kind, attitude, success);
          conv.attitude[c.id] = after;
          conv.lines[conv.lines.length - 1].check = { label: option.label, total, success };
          roll = this.recordRoll(room, {
            id: crypto.randomUUID(), byId: me!.id, byName: c.name, label,
            groups: [{ sides: 20, rolls: [d20], kept: [d20], total: d20 }], modifier: bonus, total, at: Date.now(),
            outcomes: [{ target: npc.name.split(' ')[0], result: 'info', damage: 0, note: success ? 'it works' : 'it doesn’t work' }],
          });
          if (after !== attitude) addLog(room, `${c.name} ${option.kind === 'persuade' ? 'won over' : option.kind === 'intimidate' ? 'frightened' : 'upset'} ${npc.name} (${place.name}).`);
        } else conv.attitude[c.id] = attitude;
        const auto = room.settings.voices === 'auto' && !conv.dmTook;
        if (auto) {
          const facts = talkFacts(room, npcToken, npc);
          const reply = npcReply(npc, option.kind, conv.attitude[c.id], facts, makeRng((Math.random() * 2 ** 32) >>> 0), success === undefined ? undefined : { success }, c.name);
          conv.lines.push({ from: 'npc', who: npc.name, text: reply, at: Date.now() });
          // Asking about work: the quest they have is now offered.
          if (option.kind === 'work' && conv.attitude[c.id] !== 'hostile') {
            const q = (room.quests ?? []).find((x) => x.giverId === npc.id && (x.status === 'secret' || x.status === 'offered'));
            if (q && q.status === 'secret') {
              q.status = 'offered';
              addLog(room, `${npc.name} asked for help: ${q.title}.`);
            }
          }
          conv.waiting = false;
        } else {
          conv.waiting = true;
          this.notifyRole(room, 'dm', `${c.name} is talking to ${npc.name}.`);
        }
        conv.lines = conv.lines.slice(-80);
        conv.updatedAt = Date.now();
        await this.commit(room);
        return { roll } satisfies Requests['talk:say']['result'];
      }

      case 'talk:reply': {
        requireRole(me, 'dm');
        const conv = room.talks?.[msg.key];
        if (!conv) throw new GameError('Conversation not found.');
        const text = typeof msg.text === 'string' ? msg.text.replace(/\s+/g, ' ').trim().slice(0, 500) : '';
        if (!text) throw new GameError('Write something first.');
        conv.lines = [...conv.lines, { from: 'npc' as const, who: conv.name, text, at: Date.now() }].slice(-80);
        conv.waiting = false;
        conv.updatedAt = Date.now();
        return this.commit(room);
      }

      case 'talk:take': {
        requireRole(me, 'dm');
        const conv = room.talks?.[msg.key];
        if (!conv) throw new GameError('Conversation not found.');
        conv.dmTook = !!msg.on || undefined;
        return this.commit(room);
      }

      case 'talk:attitude': {
        requireRole(me, 'dm');
        const conv = room.talks?.[msg.key];
        if (!conv || !room.characters[msg.characterId]) throw new GameError('Conversation not found.');
        conv.attitude[msg.characterId] = ATTITUDES.find((a) => a === msg.attitude) ?? 'indifferent';
        return this.commit(room);
      }

      case 'recap:show': {
        requireRole(me, 'dm');
        room.recap = msg.on ? makeRecap(room) : null;
        return this.commit(room);
      }

      case 'log:add': {
        requireRole(me, 'dm');
        const text = typeof msg.text === 'string' ? msg.text.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
        if (!text) throw new GameError('Write something first.');
        addLog(room, text);
        return this.commit(room);
      }

      case 'handout:save': {
        requireRole(me, 'dm');
        if (!room.campaign) throw new GameError('Open a campaign first.');
        const title = cleanText(msg.handout?.title, 80);
        const text = typeof msg.handout?.text === 'string' ? msg.handout.text.replace(/\r/g, '').slice(0, 4000).trim() : '';
        const handouts = (room.handouts ??= []);
        let h = handouts.find((x) => x.id === msg.handout?.id);
        if (!h) {
          if (handouts.length >= MAX_HANDOUTS) throw new GameError(`There are already ${MAX_HANDOUTS} handouts. Delete some first.`);
          h = { id: crypto.randomUUID(), title: '', text: '', given: {}, createdAt: Date.now() };
          handouts.push(h);
        }
        if (!title && !text && !msg.image && !h.image) throw new GameError('Give it a title, some words or a picture.');
        h.title = title || 'A note';
        h.text = text;
        if (msg.image !== undefined) {
          const old = h.image;
          if (msg.image === null) delete h.image;
          else {
            if (typeof msg.image !== 'string' || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(msg.image)) throw new GameError('That picture can\'t be used. Try a JPEG or PNG.');
            if (msg.image.length > MAX_IMAGE_LENGTH) throw new GameError('That picture is too big.');
            h.image = crypto.randomUUID();
            await this.campaignStub(room.campaign.key).putImage(h.image, msg.image);
          }
          if (old) await this.campaignStub(room.campaign.key).deleteImage(old);
        }
        this.commit(room);
        return { id: h.id };
      }

      case 'handout:delete': {
        requireRole(me, 'dm');
        const h = room.handouts?.find((x) => x.id === msg.handoutId);
        if (!h) throw new GameError('Handout not found.');
        room.handouts = room.handouts!.filter((x) => x !== h);
        if (room.showing === h.id) room.showing = null;
        if (h.image && room.campaign) await this.campaignStub(room.campaign.key).deleteImage(h.image);
        return this.commit(room);
      }

      case 'handout:give': {
        requireRole(me, 'dm');
        const h = room.handouts?.find((x) => x.id === msg.handoutId);
        if (!h) throw new GameError('Handout not found.');
        const now = Date.now();
        const playing = Object.values(room.characters).filter((c) => c.ownerId && room.members[c.ownerId]?.role === 'player');
        if (msg.to === 'table') {
          // On the Main Screen everyone has seen it: it goes in their handouts too (without popping up).
          room.showing = h.id;
          for (const c of playing) h.given[c.id] ??= now;
          addLog(room, `The party saw "${h.title}".`);
        } else if (msg.to === 'everyone') {
          if (!playing.length) throw new GameError('Nobody is playing a character yet.');
          for (const c of playing) h.given[c.id] = now;
          addLog(room, `The party was given "${h.title}".`);
        } else {
          const c = room.characters[msg.to];
          if (!c) throw new GameError('Character not found.');
          h.given[c.id] = now;
          addLog(room, `${c.name} was given "${h.title}".`);
        }
        return this.commit(room);
      }

      case 'handout:hide': {
        requireRole(me, 'dm');
        room.showing = null;
        return this.commit(room);
      }

      // ---------- travel ----------

      case 'travel:pin': {
        requireRole(me, 'dm');
        if (!room.places[msg.placeId]) throw new GameError('Place not found.');
        room.pins = { ...(room.pins ?? {}), [msg.placeId]: { x: Math.round(num(msg.x, 0, TRAVEL_REGION.w) * 10) / 10, y: Math.round(num(msg.y, 0, TRAVEL_REGION.h) * 10) / 10 } };
        return this.commit(room);
      }

      case 'travel:go': {
        requireRole(me, 'dm');
        const dest = room.places[msg.placeId];
        if (!dest) throw new GameError('Place not found.');
        const from = rootOf(room, room.placeId);
        if (from === msg.placeId) throw new GameError('The party is already there.');
        const trip: PendingTrip = {
          to: msg.placeId,
          from,
          pace: (['slow', 'normal', 'fast'] as const).find((p) => p === msg.pace) ?? 'normal',
          ground: msg.ground === 'rough' ? 'rough' : 'road',
          seed: Math.floor(num(msg.seed, 0, 2 ** 31)),
          encounters: msg.encounters !== false,
          after: -1,
        };
        this.travel(room, trip, msg.stopAt === undefined ? undefined : Math.floor(num(msg.stopAt, 0, 100)));
        return this.commit(room);
      }

      case 'travel:resume': {
        requireRole(me, 'dm');
        if (!room.trip || !room.places[room.trip.to]) throw new GameError('No trip to carry on.');
        this.travel(room, room.trip);
        return this.commit(room);
      }

      case 'travel:cancel': {
        requireRole(me, 'dm');
        room.trip = null;
        return this.commit(room);
      }

      case 'msg:send': {
        if (!me || me.role === 'table') throw new GameError('Not allowed.');
        const c = room.characters[msg.characterId];
        if (!c) throw new GameError('Character not found.');
        if (me.role === 'player' && c.ownerId !== me.id) throw new GameError('You can only write as your own character.');
        const text = typeof msg.text === 'string' ? msg.text.replace(/\s+/g, ' ').trim().slice(0, 1000) : '';
        if (!text) throw new GameError('Write something first.');
        const messages = (room.messages ??= []);
        messages.push({ id: crypto.randomUUID(), characterId: c.id, fromDm: me.role === 'dm', text, at: Date.now() });
        if (messages.length > MAX_MESSAGES) messages.splice(0, messages.length - MAX_MESSAGES);
        if (me.role === 'player') this.notifyRole(room, 'dm', `${c.name} sent you a message.`);
        else if (c.ownerId) this.notifyMember(room, c.ownerId, 'A private message from the DM.');
        return this.commit(room);
      }

      case 'trap:disarm': {
        if (!me || me.role === 'table') throw new GameError('Not allowed.');
        const place = room.places[room.placeId];
        const trap = place.traps?.find((t) => t.id === msg.trapId);
        const token = room.tokens[msg.tokenId];
        if (!trap || !token || (me.role === 'player' && !trap.found)) throw new GameError('Trap not found.');
        if (me.role === 'player' && token.ownerId !== me.id) throw new GameError('You can only do this with your own character.');
        if (!armed(trap)) throw new GameError('It can\'t go off any more.');
        if (dist(token, trap) > trap.r + 1.5) throw new GameError('Get next to it first.');
        const rules = TRAPS[trap.kind];
        const bonus = checkBonus(room, token, 'sleight-of-hand', 'dex');
        const [[d20]] = await this.askDice(room, token.ownerId ?? me.id, `${token.name}: disarm the ${rules.name.toLowerCase()} (thieves' tools)`, [{ sides: 20, count: 1 }]);
        const total = d20 + bonus;
        const success = total >= rules.disarmDc;
        // Failing badly sets it off.
        const oops = total <= rules.disarmDc - 5;
        if (success) trap.disarmed = true;
        const roll = this.recordRoll(room, {
          id: crypto.randomUUID(), byId: me.id, byName: token.name,
          label: `${token.name}: disarm the ${rules.name.toLowerCase()} (DC ${rules.disarmDc})`,
          groups: [{ sides: 20, rolls: [d20], kept: [d20], total: d20 }], modifier: bonus, total, at: Date.now(),
          outcomes: [{ target: rules.name, result: success ? 'hit' : 'miss', damage: 0, note: success ? 'disarmed' : oops ? 'it goes off!' : 'not this time' }],
        });
        if (oops) this.springTrap(room, place, trap, token);
        this.touchPlace(room, place.id, false);
        await this.commit(room);
        return { roll, success } satisfies Requests['trap:disarm']['result'];
      }

      case 'trap:add': {
        requireRole(me, 'dm');
        const place = room.places[room.placeId];
        const kind: TrapKind = TRAP_KINDS.find((k) => k === msg.kind) ?? 'pit';
        if ((place.traps?.length ?? 0) >= 200) throw new GameError('Too many traps here.');
        const trap: Trap = { id: crypto.randomUUID().slice(0, 8), kind, x: num(msg.x, 0, place.size.w), y: num(msg.y, 0, place.size.h), r: TRAPS[kind].r };
        place.traps = [...(place.traps ?? []), roundNumbers(trap)];
        this.touchPlace(room, place.id, false);
        await this.commit(room);
        return { trapId: trap.id } satisfies Requests['trap:add']['result'];
      }

      case 'trap:update': {
        requireRole(me, 'dm');
        const place = room.places[room.placeId];
        const trap = place.traps?.find((t) => t.id === msg.trapId);
        if (!trap) throw new GameError('Trap not found.');
        if (msg.remove) place.traps = place.traps!.filter((t) => t !== trap);
        else {
          if (msg.found !== undefined) trap.found = !!msg.found || undefined;
          // Re-arm: set again, not disarmed.
          if (msg.rearm) {
            delete trap.sprung;
            delete trap.disarmed;
          }
        }
        this.touchPlace(room, place.id, false);
        return this.commit(room);
      }

      case 'door:secret': {
        requireRole(me, 'dm');
        const place = room.places[room.placeId];
        const door = place.features.find((f): f is Door => f.t === 'door' && f.id === msg.doorId);
        if (!door) throw new GameError('Door not found.');
        const prev = place.doors?.[door.id!] ?? {};
        place.doors = { ...(place.doors ?? {}), [door.id!]: msg.secret ? { ...prev, secret: true, found: false, open: false } : { ...prev, secret: false } };
        this.touchPlace(room, place.id);
        return this.commit(room);
      }

      case 'door:repair': {
        requireRole(me, 'dm');
        const place = room.places[room.placeId];
        const door = place.features.find((f): f is Door => f.t === 'door' && f.id === msg.doorId);
        if (!door) throw new GameError('Door not found.');
        place.doors = { ...(place.doors ?? {}), [door.id!]: { open: true } };
        this.touchPlace(room, place.id, false);
        return this.commit(room);
      }

      case 'door:lock': {
        requireRole(me, 'dm');
        const place = room.places[room.placeId];
        const door = place.features.find((f): f is Door => f.t === 'door' && f.id === msg.doorId);
        if (!door) throw new GameError('Door not found.');
        place.doors = { ...(place.doors ?? {}), [door.id!]: { ...(place.doors?.[door.id!] ?? {}), locked: !!msg.locked, ...(msg.locked ? { open: false } : {}) } };
        this.touchPlace(room, place.id, false);
        return this.commit(room);
      }

      case 'table:curtain': {
        requireRole(me, 'dm');
        room.table.curtain = !!msg.on || undefined;
        return this.commit(room);
      }

      case 'game:prep': {
        requireRole(me, 'dm');
        room.table.prep = !!msg.on || undefined;
        return this.commit(room);
      }

      case 'token:hidden': {
        requireRole(me, 'dm');
        const token = room.tokens[msg.tokenId];
        if (!token) throw new GameError('Token not found.');
        token.hidden = !!msg.hidden || undefined;
        return this.commit(room);
      }

      case 'token:reveal-all': {
        requireRole(me, 'dm');
        for (const t of Object.values(room.tokens)) delete t.hidden;
        return this.commit(room);
      }

      case 'campaign:settings': {
        requireRole(me, 'dm');
        const s = msg.settings ?? {};
        room.settings = {
          ...room.settings,
          ...(typeof s.miniatures === 'boolean' ? { miniatures: s.miniatures } : {}),
          ...(typeof s.fog === 'boolean' ? { fog: s.fog } : {}),
          ...(s.time === 'day' || s.time === 'night' ? { time: s.time } : {}),
          ...((['clear', 'rain', 'fog', 'snow'] as const).find((w) => w === s.weather) ? { weather: s.weather } : {}),
          ...(s.house && typeof s.house === 'object' ? { house: cleanHouse({ ...room.settings.house, ...s.house }) } : {}),
          ...(s.voices === 'dm' || s.voices === 'auto' ? { voices: s.voices } : {}),
          ...(s.sound && typeof s.sound === 'object' ? { sound: cleanSound({ ...room.settings.sound, ...s.sound }) } : {}),
        };
        if (s.time === 'day' || s.time === 'night') dailyLife(room);
        return this.commit(room);
      }

      case 'token:move': {
        const token = room.tokens[msg.tokenId];
        if (!token) throw new GameError('Token not found.');
        if (!me) throw new GameError('You are not in this game.');
        if (me.role === 'player' && token.ownerId !== me.id) throw new GameError('You can only move your own token.');
        // At 0 hit points a character is unconscious: it can't move (others can carry it: the DM moves it).
        if (me.role === 'player' && (hpOf(room, token)?.current ?? 1) <= 0 && token.characterId) throw new GameError(`${token.name} is at 0 hit points and can't move.`);
        const to = { x: num(msg.x, -1e6, 1e6), y: num(msg.y, -1e6, 1e6) };
        if (!onBoard(to, room.board)) throw new GameError('That is off the map.');
        const spot = clampToBoard(to, room.board);
        const blocker = Object.values(room.tokens).find((t) => t.id !== token.id && dist(t, spot) < MIN_TOKEN_GAP);
        if (blocker) throw new GameError(`${blocker.name} is in the way.`);
        // Walls block players (the DM can put tokens anywhere).
        const blocked = me.role === 'player' ? blockedBy(room.places[room.placeId], token, spot) : null;
        if (blocked) throw new GameError(blocked === 'door' ? 'A closed door is in the way.' : 'A wall is in the way.');
        // In combat, movement is counted per turn; players may only move on their own turn.
        const combat = room.combat;
        if (combat && combat.round > 0) {
          const current = combat.order[combat.turn]?.tokenId;
          if (me.role === 'player' && current !== token.id) throw new GameError("It's not your turn.");
          if (current === token.id) {
            if (me.role === 'player' && hasCondition(token, 'grappled', 'restrained', 'paralyzed', 'stunned', 'unconscious', 'petrified', 'dead')) {
              throw new GameError(`${token.name} can't move right now (${(token.conditions ?? []).join(', ')}).`);
            }
            // Standing up from Prone costs half your speed.
            if (hasCondition(token, 'prone')) {
              combat.moved[token.id] = (combat.moved[token.id] ?? 0) + Math.floor(speedOf(room, token) / 2);
              token.conditions = (token.conditions ?? []).filter((c) => c !== 'prone');
            }
            // Difficult terrain (rubble, mud, a river, Web…) costs double.
            const cost = moveCostFt(room.places[room.placeId], room.areas, token, spot);
            // Dragging someone you grapple costs double too.
            const dragging = Object.values(room.tokens).some((t) => t.grappledBy?.id === token.id);
            const moved = (combat.moved[token.id] ?? 0) + cost.feet * (dragging ? 2 : 1);
            const limit = Math.max(0, speedOf(room, token) - 5 * (token.exhaustion ?? 0)) * (combat.used[token.id]?.dash ? 2 : 1);
            if (me.role === 'player' && moved > limit + 0.5) {
              throw new GameError(`Only ${Math.max(0, Math.floor(limit - (combat.moved[token.id] ?? 0)))} ft of movement left this turn${cost.difficult ? ' (difficult terrain costs double)' : ''}.`);
            }
            combat.moved[token.id] = moved;
          }
        }
        if (combat && combat.round > 0 && !combat.used[token.id]?.disengage) this.opportunityAlerts(room, token, spot);
        // A grappler drags whoever it holds along; anyone else moving apart breaks the hold.
        for (const held of Object.values(room.tokens)) {
          if (held.grappledBy?.id !== token.id) continue;
          const to = clampToBoard({ x: held.x + spot.x - token.x, y: held.y + spot.y - token.y }, room.board);
          if (!blockedBy(room.places[room.placeId], held, to) && !Object.values(room.tokens).some((t) => t.id !== held.id && t.id !== token.id && dist(t, to) < MIN_TOKEN_GAP)) {
            held.x = to.x;
            held.y = to.y;
          } else releaseGrapple(held);
        }
        // Walking into a trap sets it off (a pit stops you where it is).
        const place = room.places[room.placeId];
        const trap = token.kind === 'player' ? (place.traps ?? []).filter((t) => armed(t) && crossesTrap(t, token, spot)).sort((a, b) => dist(token, a) - dist(token, b))[0] : undefined;
        const end = trap && (trap.kind === 'pit' || trap.kind === 'spiked-pit') ? { x: trap.x, y: trap.y } : spot;
        token.x = end.x;
        token.y = end.y;
        if (token.grappledBy && (!room.tokens[token.grappledBy.id] || dist(token, room.tokens[token.grappledBy.id]) > 1.7)) releaseGrapple(token);
        if (trap) this.springTrap(room, place, trap, token);
        if (token.kind === 'player') {
          this.notice(room, token);
          this.growLand(room, [end]);
        }
        return this.commit(room);
      }

      case 'token:light': {
        const token = room.tokens[msg.tokenId];
        if (!token) throw new GameError('Token not found.');
        if (!me || me.role === 'table' || (me.role === 'player' && token.ownerId !== me.id)) throw new GameError('You can only light your own token.');
        const light = Math.round(num(msg.light, 0, 120));
        if (light) token.light = light;
        else delete token.light;
        return this.commit(room);
      }

      case 'fog:reset': {
        requireRole(me, 'dm');
        const place = room.places[room.placeId];
        if (msg.reveal) {
          // Everything on the map counts as explored.
          const explored: Record<string, string> = {};
          const full = '/'.repeat(Math.ceil((REGION * REGION) / 24) * 4);
          for (let y = 0; y < place.size.h; y += CELL * REGION) for (let x = 0; x < place.size.w; x += CELL * REGION) explored[`${x / (CELL * REGION)},${y / (CELL * REGION)}`] = full;
          place.explored = explored;
        } else place.explored = {};
        this.lastSight = '';
        room.exploredRev = (room.exploredRev ?? 0) + 1;
        this.touchPlace(room, place.id, false);
        return this.commit(room);
      }

      case 'land:explore': {
        requireRole(me, 'dm');
        const x = num(msg.x, 0, 1e6);
        const y = num(msg.y, 0, 1e6);
        this.growLand(room, [{ x, y }]);
        return this.commit(room);
      }

      case 'token:add': {
        requireRole(me, 'dm');
        const kind = msg.kind === 'npc' || msg.kind === 'monster' ? msg.kind : 'monster';
        const name = cleanName(msg.name) || (kind === 'npc' ? 'NPC' : 'Monster');
        const wanted = msg.x !== undefined && msg.y !== undefined ? { x: num(msg.x, 0, room.board.w), y: num(msg.y, 0, room.board.h) } : room.view;
        const hex = freeSpot(room, wanted);
        const token = addToken(room, {
          name,
          kind,
          color: typeof msg.color === 'string' && /^#[0-9a-f]{6}$/i.test(msg.color) ? msg.color : '#555555',
          ownerId: null,
          ...hex,
        });
        if (msg.stats) token.stats = sanitizeStats(msg.stats);
        if (msg.speedFt !== undefined) token.speedFt = num(msg.speedFt, 0, 300);
        if (typeof msg.npcId === 'string' && room.places[room.placeId].npcs.some((n) => n.id === msg.npcId)) token.npcId = msg.npcId;
        // While preparing, what the DM puts down stays hidden until revealed.
        if (room.table.prep) token.hidden = true;
        this.commit(room);
        return { tokenId: token.id };
      }

      case 'token:remove': {
        requireRole(me, 'dm');
        const token = room.tokens[msg.tokenId];
        if (!token) throw new GameError('Token not found.');
        if (token.concentration) endConcentration(room, token);
        delete room.tokens[token.id];
        if (room.highlight?.tokenId === token.id) room.highlight = null;
        if (room.combat) removeFromCombat(room.combat, token.id);
        return this.commit(room);
      }

      case 'highlight:set': {
        if (!me || me.role === 'table') throw new GameError('Not allowed.');
        const h = msg.highlight;
        if (h === null) {
          const current = room.highlight && room.tokens[room.highlight.tokenId];
          if (me.role === 'player' && current && current.ownerId !== me.id) throw new GameError('Not your highlight.');
          room.highlight = null;
        } else {
          const token = room.tokens[h?.tokenId];
          if (!token) throw new GameError('Token not found.');
          if (me.role === 'player' && token.ownerId !== me.id) throw new GameError('You can only do that for your own token.');
          room.highlight = {
            tokenId: token.id,
            kind: h.kind === 'range' || h.kind === 'spell' ? h.kind : 'move',
            feet: num(h.feet, 0, 6000),
            ...(h.longFeet ? { longFeet: num(h.longFeet, 0, 6000) } : {}),
            ...(h.label ? { label: cleanTitle(h.label) } : {}),
          };
        }
        return this.commit(room);
      }

      case 'token:assign': {
        requireRole(me, 'dm');
        const token = room.tokens[msg.tokenId];
        if (!token || token.kind !== 'player') throw new GameError('Player token not found.');
        const target = msg.memberId ? room.members[msg.memberId] : null;
        if (msg.memberId && target?.role !== 'player') throw new GameError('Player not found.');
        if (target) {
          // They take over this one (their other player token is put away).
          takeToken(room, token, target);
        } else {
          token.ownerId = null;
        }
        return this.commit(room);
      }

      // ---------- characters ----------

      case 'character:save': {
        if (!me || me.role === 'table') throw new GameError('Not allowed.');
        const incoming = sanitizeCharacter(msg.character);
        const existing = incoming.id ? room.characters[incoming.id] : undefined;
        if (me.role === 'player') {
          if (existing && existing.ownerId !== me.id) throw new GameError('You can only change your own character.');
          incoming.ownerId = me.id;
        } else {
          // The DM keeps the current player, or makes an unplayed (pre-made) character.
          incoming.ownerId = existing ? existing.ownerId : null;
        }
        // At most three attuned items.
        let attuned = 0;
        for (const i of incoming.items) if (i.attuned && ++attuned > MAX_ATTUNED) delete i.attuned;
        if (!existing) incoming.id = `c${crypto.randomUUID().slice(0, 8)}`;
        incoming.updatedAt = Date.now();
        room.characters[incoming.id] = incoming;
        syncCharacterToken(room, incoming);
        await this.commit(room);
        return { id: incoming.id } satisfies Requests['character:save']['result'];
      }

      case 'character:delete': {
        const c = room.characters[String(msg.characterId)];
        if (!c) throw new GameError('Character not found.');
        if (me?.role !== 'dm' && !(me?.role === 'player' && c.ownerId === me.id)) throw new GameError('Not allowed.');
        delete room.characters[c.id];
        // A player token stands for a character: without it, it goes (others just forget it).
        for (const t of Object.values(room.tokens)) {
          if (t.characterId !== c.id) continue;
          if (t.kind === 'player') {
            delete room.tokens[t.id];
            if (room.combat) removeFromCombat(room.combat, t.id);
          } else delete t.characterId;
        }
        return this.commit(room);
      }

      case 'character:assign': {
        requireRole(me, 'dm');
        const c = room.characters[String(msg.characterId)];
        if (!c) throw new GameError('Character not found.');
        const target = msg.memberId ? room.members[msg.memberId] : null;
        if (msg.memberId && target?.role !== 'player') throw new GameError('Player not found.');
        // A player plays one character: hand any other one back.
        if (target) for (const other of Object.values(room.characters)) if (other.ownerId === target.id && other.id !== c.id) other.ownerId = null;
        c.ownerId = target?.id ?? null;
        const token = Object.values(room.tokens).find((t) => t.characterId === c.id);
        // E.g. a player back on another phone: they get the character's own token back, no second one.
        if (token && target) takeToken(room, token, target);
        else if (token) token.ownerId = null;
        else if (target && room.phase === 'playing') syncCharacterToken(room, c);
        return this.commit(room);
      }

      // ---------- hit points and conditions ----------

      case 'token:hp': {
        const token = room.tokens[msg.tokenId];
        if (!token) throw new GameError('Token not found.');
        if (me?.role !== 'dm' && !(me?.role === 'player' && token.ownerId === me.id)) throw new GameError('Not allowed.');
        const change = Math.round(num(msg.change, -9999, 9999));
        if (change < 0) applyDamage(room, token, -change, '');
        else if (change > 0) heal(room, token, change);
        if (msg.temp !== undefined) {
          const hp = hpOf(room, token);
          if (hp) hp.temp = Math.max(hp.temp, Math.round(num(msg.temp, 0, 999)));
        }
        return this.commit(room);
      }

      case 'token:conditions': {
        const token = room.tokens[msg.tokenId];
        if (!token) throw new GameError('Token not found.');
        if (me?.role !== 'dm' && !(me?.role === 'player' && token.ownerId === me.id)) throw new GameError('Not allowed.');
        token.conditions = (Array.isArray(msg.conditions) ? msg.conditions : []).filter((c) => typeof c === 'string').slice(0, 20).map((c) => c.slice(0, 30));
        tidyTimed(token);
        return this.commit(room);
      }

      case 'spell:effect': {
        // Bless, Bane, Shield of Faith, Hunter's Mark…: they work on every roll until concentration ends.
        if (!me || me.role === 'table') throw new GameError('Not allowed.');
        const caster = room.tokens[msg.casterId];
        const key = String(msg.spell ?? '');
        const fx = SPELL_EFFECTS[key];
        if (!caster || !fx) throw new GameError('Unknown spell.');
        if (me.role === 'player' && caster.ownerId !== me.id) throw new GameError('You can only cast with your own character.');
        const name = fx.name;
        const extra = Math.max(0, Math.round(num(msg.slotLevel, 0, 9)) - (key === 'bless' || key === 'bane' || key === 'longstrider' ? 1 : 9));
        const max = fx.targets + (fx.perSlot ?? 0) * extra;
        const targets = (Array.isArray(msg.targetIds) ? msg.targetIds : []).map((id) => room.tokens[id]).filter((t): t is Token => !!t).slice(0, max);
        if (!targets.length) throw new GameError('Choose who it works on.');
        const far = targets.find((t) => t.id !== caster.id && !inRange(caster, t, fx.rangeFt));
        if (far) throw new GameError(`${far.name} is out of range.`);
        planUse(room, me, caster, { cast: castOf(msg.cast) ?? { spell: key, slotLevel: Math.round(num(msg.slotLevel, 0, 9)) } })();
        // A new casting ends the caster's other concentration (all these spells need it).
        this.concentrate(room, caster, name);
        const outcomes: RollOutcome[] = [];
        for (const t of targets) {
          let affected = true;
          let note = fx.text;
          if (fx.save) {
            const r = rollSave(room, t, fx.save);
            const dc = spellDcOf(room, caster);
            affected = r.total < dc || r.autoFail;
            note = `${fx.save.toUpperCase()} save ${r.total} against DC ${dc}${affected ? `: ${fx.text}` : ': resists'}`;
          }
          if (affected) {
            if (fx.mark) caster.buffs = [...(caster.buffs ?? []).filter((b) => b.spell !== name), { spell: name, by: caster.id, mark: { targetId: t.id, ...fx.mark } }];
            else t.buffs = [...(t.buffs ?? []).filter((b) => !(b.spell === name && b.by === caster.id)), { spell: name, by: caster.id, ...fx.buff }];
          }
          outcomes.push({ target: t.name, result: fx.save ? (affected ? 'failed' : 'saved') : 'hit', damage: 0, note });
        }
        const roll = this.recordRoll(room, {
          id: crypto.randomUUID(), byId: me.id, byName: caster.name, label: `${caster.name} casts ${name}`,
          groups: [], modifier: 0, total: 0, at: Date.now(), outcomes,
        });
        await this.commit(room);
        return { roll } satisfies Requests['spell:effect']['result'];
      }

      case 'monster:legendary': {
        requireRole(me, 'dm');
        const token = room.tokens[msg.tokenId];
        if (!token) throw new GameError('Token not found.');
        const prev = token.legendary ?? { actions: 0, resist: 0 };
        token.legendary = {
          actions: msg.actions === undefined ? prev.actions : Math.round(num(msg.actions, 0, 5)),
          resist: msg.resist === undefined ? prev.resist : Math.round(num(msg.resist, 0, 5)),
        };
        return this.commit(room);
      }

      case 'token:timed': {
        requireRole(me, 'dm');
        const token = room.tokens[msg.tokenId];
        if (!token) throw new GameError('Token not found.');
        const condition = String(msg.condition ?? '').slice(0, 30);
        if (!token.conditions?.includes(condition)) throw new GameError('It doesn\'t have that condition.');
        const others = (token.timed ?? []).filter((e) => e.condition !== condition);
        const old = token.timed?.find((e) => e.condition === condition);
        const rounds = msg.rounds ? Math.round(num(msg.rounds, 1, 14400)) : undefined;
        token.timed = rounds || old?.save ? [...others, { condition, label: old?.label ?? condition, ...(rounds ? { rounds } : {}), ...(old?.save ? { save: old.save } : {}) }] : others;
        if (!token.timed.length) delete token.timed;
        return this.commit(room);
      }

      // ---------- combat ----------

      case 'combat:start': {
        requireRole(me, 'dm');
        // Not a parked token (its player left the game).
        const ids = (Array.isArray(msg.tokenIds) ? msg.tokenIds : []).filter((id) => room.tokens[id] && !room.tokens[id].left);
        if (!ids.length) throw new GameError('Choose who is in the fight.');
        const surprised = (Array.isArray(msg.surprised) ? msg.surprised : []).filter((id) => ids.includes(id));
        room.combat = { round: 0, turn: 0, order: ids.map((tokenId) => ({ tokenId, init: null })), moved: {}, used: {}, ...(surprised.length ? { surprised } : {}) };
        // Monsters and NPCs roll straight away; players roll on their phones.
        for (const entry of room.combat.order) {
          const t = room.tokens[entry.tokenId];
          if (t.kind !== 'player') this.recordRoll(room, rollInitiative(room, t, me!, undefined, surprised.includes(t.id)), entry);
        }
        return this.commit(room);
      }

      case 'combat:initiative': {
        const combat = room.combat;
        const entry = combat?.order.find((e) => e.tokenId === msg.tokenId);
        const token = room.tokens[msg.tokenId];
        if (!combat || !entry || !token) throw new GameError('Not in this fight.');
        if (me?.role !== 'dm' && !(me?.role === 'player' && token.ownerId === me.id)) throw new GameError('Not allowed.');
        if (msg.value !== undefined) entry.init = Math.round(num(msg.value, -10, 50));
        else {
          // Surprised: disadvantage (roll two d20, the lower counts).
          const surprised = !!combat.surprised?.includes(token.id);
          const [d20s] = await this.askDice(room, me!.id, `${token.name}: Initiative${surprised ? ' (surprised: roll two d20, the lower counts)' : ''}`, [{ sides: 20, count: surprised ? 2 : 1 }]);
          this.recordRoll(room, rollInitiative(room, token, me!, d20s, surprised), entry);
        }
        if (combat.round > 0) sortOrder(room, combat);
        await this.commit(room);
        return { init: entry.init! } satisfies Requests['combat:initiative']['result'];
      }

      case 'combat:begin': {
        requireRole(me, 'dm');
        const combat = room.combat;
        if (!combat) throw new GameError('No fight to begin.');
        for (const entry of combat.order) {
          if (entry.init === null) this.recordRoll(room, rollInitiative(room, room.tokens[entry.tokenId], me!, undefined, !!combat.surprised?.includes(entry.tokenId)), entry);
        }
        sortOrder(room, combat);
        Object.assign(combat, { round: 1, turn: 0, moved: {}, used: {} });
        return this.commit(room);
      }

      case 'combat:next': {
        const combat = room.combat;
        if (!combat || combat.round === 0) throw new GameError('The fight has not begun.');
        const current = room.tokens[combat.order[combat.turn]?.tokenId];
        if (me?.role !== 'dm' && !(me?.role === 'player' && current?.ownerId === me.id)) throw new GameError("It's not your turn.");
        // The end of its turn: effects run down, and it repeats saves against what holds it.
        if (current) this.endOfTurn(room, current);
        // Next in line; defeated monsters and NPCs are skipped (players at 0 HP still roll death saves).
        for (let i = 0; i < combat.order.length; i++) {
          combat.turn += 1;
          if (combat.turn >= combat.order.length) {
            combat.turn = 0;
            combat.round += 1;
          }
          const t = room.tokens[combat.order[combat.turn].tokenId];
          if (t && !(t.kind !== 'player' && (t.conditions ?? []).includes('unconscious'))) break;
        }
        const next = combat.order[combat.turn]?.tokenId;
        if (next) {
          delete combat.moved[next];
          delete combat.used[next];
          // Legendary actions come back at the start of the monster's turn.
          const nt = room.tokens[next];
          if (nt?.legendary) nt.legendary.actions = 0;
          if (nt) delete nt.shielded;
          // Help and Ready last until your next turn.
          if (combat.readied) delete combat.readied[next];
          if (combat.helped) for (const [k, v] of Object.entries(combat.helped)) if (v === next) delete combat.helped[k];
        }
        return this.commit(room);
      }

      case 'combat:end': {
        requireRole(me, 'dm');
        // Experience for the monsters beaten, for the DM to share out.
        const beaten = [...(room.combat?.defeated ?? [])];
        for (const o of room.combat?.order ?? []) {
          const t = room.tokens[o.tokenId];
          if (t && t.kind === 'monster' && !t.summon && !t.characterId && (hpOf(room, t)?.current ?? 1) <= 0 && !beaten.some((b) => b.id === t.id)) beaten.push({ id: t.id, name: t.name, xp: monsterXp(t) });
        }
        const total = beaten.reduce((a, b) => a + b.xp, 0);
        if (total > 0) room.xpPending = { total: total + (room.xpPending?.total ?? 0), from: [...(room.xpPending?.from ?? []), ...beaten.map((b) => b.name)].slice(0, 60) };
        if (room.combat) addLog(room, beaten.length ? `A fight in ${room.places[room.placeId].name}: ${beaten.map((b) => b.name).join(', ')} beaten.` : `A fight in ${room.places[room.placeId].name}.`);
        room.combat = null;
        for (const t of Object.values(room.tokens)) delete t.shielded;
        return this.commit(room);
      }

      case 'combat:use': {
        const combat = room.combat;
        const token = room.tokens[msg.tokenId];
        if (!combat || !token) throw new GameError('Not in a fight.');
        if (me?.role !== 'dm' && !(me?.role === 'player' && token.ownerId === me.id)) throw new GameError('Not allowed.');
        if (!['action', 'bonus', 'reaction', 'dash', 'disengage', 'dodge', 'sneak', 'slot'].includes(msg.what)) throw new GameError('Unknown.');
        // Players can mark something used, but only the DM gives it back (fixing a mistake).
        if (me.role !== 'dm' && !msg.value && ['action', 'bonus', 'reaction', 'slot'].includes(msg.what)) throw new GameError('Only the DM can give that back.');
        combat.used[token.id] = { ...(combat.used[token.id] ?? {}), [msg.what]: !!msg.value };
        // Giving the action back (the DM fixing a mistake) gives its attacks back too.
        if (msg.what === 'action' && !msg.value) delete combat.used[token.id].attacks;
        return this.commit(room);
      }

      case 'combat:cast': {
        // A spell with nothing to roll: it still takes its action, and its slot.
        if (!me || me.role === 'table') throw new GameError('Not allowed.');
        const token = room.tokens[msg.tokenId];
        const cast = castOf(msg.cast);
        if (!token || !cast) throw new GameError('Unknown spell.');
        if (me.role === 'player' && token.ownerId !== me.id) throw new GameError('You can only cast with your own character.');
        planUse(room, me, token, { cast })();
        return this.commit(room);
      }

      case 'combat:act': {
        if (!me || me.role === 'table') throw new GameError('Not allowed.');
        const token = room.tokens[msg.tokenId];
        if (!token) throw new GameError('Token not found.');
        if (me.role === 'player' && token.ownerId !== me.id) throw new GameError('You can only act with your own character.');
        const target = msg.targetId ? room.tokens[msg.targetId] : undefined;
        const combat = room.combat;
        const myTurn = !!combat && combat.round > 0 && combat.order[combat.turn]?.tokenId === token.id;
        // Grapple and Shove are Unarmed Strikes: they count as attacks of the Attack action.
        // The others take the whole action (a player whose action is gone is told so).
        const strike = msg.what === 'grapple' || msg.what === 'shove';
        const spendStrike = strike ? planUse(room, me, token, {}) : () => {};
        if (!strike && myTurn && me.role === 'player' && msg.what !== 'release' && msg.what !== 'readied' && combat!.used[token.id]?.action) {
          throw new GameError("You've already used your action this turn.");
        }
        const useAction = () => {
          if (strike) spendStrike();
          else if (myTurn) combat!.used[token.id] = { ...(combat!.used[token.id] ?? {}), action: true };
        };
        const roller = token.ownerId ?? me.id;
        const check = async (label: string, skill: string | null, ability: (typeof ABILITY_KEYS)[number], who: Token = token) => {
          const bonus = checkBonus(room, who, skill, ability);
          const [[d20]] = await this.askDice(room, who.ownerId ?? Object.values(room.members).find((m) => m.role === 'dm')?.id ?? me.id, `${who.name}: ${label}`, [{ sides: 20, count: 1 }]);
          return { d20, bonus, total: d20 + bonus };
        };
        const record = (label: string, r: { d20: number; bonus: number; total: number }, outcome: RollOutcome) =>
          this.recordRoll(room, {
            id: crypto.randomUUID(), byId: me.id, byName: token.name, label,
            groups: [{ sides: 20, rolls: [r.d20], kept: [r.d20], total: r.d20 }], modifier: r.bonus, total: r.total, at: Date.now(), outcomes: [outcome],
          });
        let roll: DiceRoll | null = null;

        switch (msg.what) {
          case 'stabilize': {
            // Wisdom (Medicine) DC 10 on a dying creature within 5 ft.
            const hp = target ? hpOf(room, target) : null;
            if (!target || !hp || hp.current > 0 || hasCondition(target, 'dead', 'stable')) throw new GameError('Choose someone who is dying (at 0 HP).');
            if (dist(token, target) > 1.9) throw new GameError(`${target.name} has to be within 5 ft.`);
            const r = await check('stabilize (Medicine)', 'medicine', 'wis');
            const ok = r.total >= 10;
            if (ok) stabilize(room, target);
            useAction();
            roll = record(`${token.name}: stabilize ${target.name} (Medicine, DC 10)`, r, { target: target.name, result: ok ? 'hit' : 'miss', damage: 0, note: ok ? 'stable' : 'still dying' });
            break;
          }
          case 'help': {
            // The next attack roll by an ally against this enemy has advantage.
            if (!target || target.id === token.id) throw new GameError('Choose the enemy to help against.');
            if (dist(token, target) > 1.6) throw new GameError(`${target.name} has to be within 5 ft of ${token.name}.`);
            if (!combat) throw new GameError('Help counts in a fight (outside one, just roll with advantage).');
            combat.helped = { ...(combat.helped ?? {}), [target.id]: token.id };
            useAction();
            this.notify(room, `${token.name} helps: the next attack on ${target.name} has advantage.`);
            break;
          }
          case 'hide': {
            // Only out of sight: every enemy's view blocked by three-quarters or total cover.
            const enemies = Object.values(room.tokens).filter((t) => t.id !== token.id && (token.kind === 'player' ? t.kind === 'monster' : t.kind === 'player') && !t.hidden && !hasCondition(t, 'unconscious', 'dead', 'blinded'));
            const seer = enemies.find((e) => {
              const c = coverOf(room, e, token, [e.id]);
              return c.level !== 'total' && c.level !== 5;
            });
            if (seer) throw new GameError(`${seer.name} can see you: get behind something solid first.`);
            const r = await check('hide (Stealth)', 'stealth', 'dex');
            const success = r.total >= 15;
            if (success) {
              addCondition(token, 'invisible');
              token.stealth = r.total;
            }
            useAction();
            roll = record(`${token.name}: hide (Stealth, DC 15)`, r, { target: 'Hide', result: success ? 'hit' : 'miss', damage: 0, note: success ? `hidden (found with Perception ${r.total})` : 'not hidden' });
            break;
          }
          case 'grapple':
          case 'shove': {
            // An Unarmed Strike option: the target saves (Strength or Dexterity, its choice) against 8 + Strength + proficiency.
            if (!target || target.id === token.id) throw new GameError('Choose who to grab.');
            if (dist(token, target) > 1.6) throw new GameError(`${target.name} is out of reach (5 ft).`);
            const dc = 8 + checkBonus(room, token, null, 'str') + profOf(room, token);
            const ability = saveOf(room, target, 'str') >= saveOf(room, target, 'dex') ? 'str' : 'dex';
            const { mode, autoFail } = saveMode(room, target, ability);
            const [dice] = autoFail ? [[1]] : await this.askDice(room, target.ownerId ?? Object.values(room.members).find((m) => m.role === 'dm')?.id ?? me.id, `${target.name}: ${ability.toUpperCase()} save against ${msg.what === 'grapple' ? 'a grapple' : 'a shove'}`, [{ sides: 20, count: mode ? 2 : 1 }]);
            const r = rollSave(room, target, ability, dice);
            const resisted = r.total >= dc && !r.autoFail;
            let note = resisted ? 'resists' : '';
            if (!resisted && msg.what === 'grapple') {
              addCondition(target, 'grappled');
              target.grappledBy = { id: token.id, dc };
              note = 'grappled';
            } else if (!resisted && msg.shove === 'prone') {
              addCondition(target, 'prone');
              note = 'knocked prone';
            } else if (!resisted) {
              // Pushed 5 ft straight away (not through walls or into someone).
              const dx = target.x - token.x;
              const dy = target.y - token.y;
              const len = Math.hypot(dx, dy) || 1;
              const to = clampToBoard({ x: target.x + dx / len, y: target.y + dy / len }, room.board);
              const free = !blockedBy(room.places[room.placeId], target, to) && !Object.values(room.tokens).some((t) => t.id !== target.id && dist(t, to) < MIN_TOKEN_GAP);
              if (free) {
                target.x = to.x;
                target.y = to.y;
                note = 'pushed 5 ft';
              } else note = "can't be pushed: something is in the way";
            }
            useAction();
            const d20 = r.autoFail ? 1 : (mode === 'adv' ? Math.max(...dice) : mode === 'dis' ? Math.min(...dice) : dice[0]);
            roll = this.recordRoll(room, {
              id: crypto.randomUUID(), byId: me.id, byName: token.name,
              label: `${token.name} → ${target.name}: ${msg.what === 'grapple' ? 'grapple' : 'shove'} (DC ${dc} ${ability.toUpperCase()} save)`,
              groups: [{ sides: 20, rolls: dice, kept: [d20], total: d20 }], modifier: r.total - d20, total: r.total, at: Date.now(),
              outcomes: [{ target: target.name, result: resisted ? 'saved' : 'failed', damage: 0, note }],
            });
            break;
          }
          case 'escape': {
            if (!token.grappledBy) throw new GameError(`${token.name} isn't grappled.`);
            const dc = token.grappledBy.dc;
            const athletics = checkBonus(room, token, 'athletics', 'str');
            const acrobatics = checkBonus(room, token, 'acrobatics', 'dex');
            const skill = athletics >= acrobatics ? 'athletics' : 'acrobatics';
            const r = await check(`escape the grapple (${skillName(skill)})`, skill, skill === 'athletics' ? 'str' : 'dex');
            const success = r.total >= dc;
            if (success) releaseGrapple(token);
            useAction();
            roll = record(`${token.name}: escape the grapple (${skillName(skill)}, DC ${dc})`, r, { target: 'Escape', result: success ? 'hit' : 'miss', damage: 0, note: success ? 'breaks free' : 'still held' });
            break;
          }
          case 'release': {
            // Let go of everyone this creature holds.
            for (const t of Object.values(room.tokens)) if (t.grappledBy?.id === token.id) releaseGrapple(t);
            break;
          }
          case 'ready': {
            if (!combat) throw new GameError('Ready is for fights.');
            const text = cleanTitle(msg.text) || 'an action';
            combat.readied = { ...(combat.readied ?? {}), [token.id]: text };
            useAction();
            this.notify(room, `${token.name} readies: ${text}.`);
            break;
          }
          case 'readied': {
            // The trigger happened: the readied action goes off, using the reaction.
            if (!combat?.readied?.[token.id]) throw new GameError('Nothing readied.');
            const text = combat.readied[token.id];
            delete combat.readied[token.id];
            combat.used[token.id] = { ...(combat.used[token.id] ?? {}), reaction: true };
            this.notify(room, `${token.name} acts: ${text}.`);
            break;
          }
          default:
            throw new GameError('Unknown action.');
        }
        await this.commit(room);
        return { roll } satisfies Requests['combat:act']['result'];
      }

      case 'combat:rage': {
        const token = room.tokens[msg.tokenId];
        if (!token) throw new GameError('Token not found.');
        if (me?.role !== 'dm' && !(me?.role === 'player' && token.ownerId === me.id)) throw new GameError('Not allowed.');
        token.raging = !!msg.on;
        return this.commit(room);
      }

      case 'token:exhaustion': {
        const token = room.tokens[msg.tokenId];
        if (!token) throw new GameError('Token not found.');
        if (me?.role !== 'dm' && !(me?.role === 'player' && token.ownerId === me.id)) throw new GameError('Not allowed.');
        token.exhaustion = Math.round(num(msg.level, 0, 6));
        token.conditions = (token.conditions ?? []).filter((c) => c !== 'exhaustion');
        if (token.exhaustion > 0) addCondition(token, 'exhaustion');
        if (token.exhaustion >= 6) addCondition(token, 'dead');
        return this.commit(room);
      }

      case 'combat:concentrate': {
        const token = room.tokens[msg.tokenId];
        if (!token) throw new GameError('Token not found.');
        if (me?.role !== 'dm' && !(me?.role === 'player' && token.ownerId === me.id)) throw new GameError('Not allowed.');
        const concCast = msg.spell ? castOf(msg.cast) : null;
        if (concCast) planUse(room, me, token, { cast: concCast })();
        const old = token.concentration;
        if (old) endConcentration(room, token);
        if (msg.spell) token.concentration = { spell: cleanTitle(msg.spell), ...(msg.areaId ? { areaId: String(msg.areaId) } : {}) };
        if (old && msg.spell) this.notify(room, `${token.name} stops concentrating on ${old.spell}.`);
        return this.commit(room);
      }

      case 'combat:deathsave': {
        const token = room.tokens[msg.tokenId];
        const c = token?.characterId ? room.characters[token.characterId] : undefined;
        if (!token || !c) throw new GameError('Only characters roll death saves.');
        if (me?.role !== 'dm' && !(me?.role === 'player' && token.ownerId === me.id)) throw new GameError('Not allowed.');
        if (c.hp.current > 0) throw new GameError('Only at 0 hit points.');
        if (hasCondition(token, 'dead', 'stable')) throw new GameError(hasCondition(token, 'dead') ? `${token.name} is dead.` : `${token.name} is stable: no more death saves.`);
        // In a fight: one death save, on your own turn (the DM can roll for anyone).
        const fight = room.combat;
        const inFight = !!fight && fight.round > 0 && fight.order.some((e) => e.tokenId === token.id);
        const onTurn = inFight && fight!.order[fight!.turn]?.tokenId === token.id;
        const problem = deathSaveProblem({ inFight, myTurn: onTurn, use: fight?.used[token.id] ?? {} });
        if (problem && me?.role === 'player') throw new GameError(problem);
        if (onTurn) fight!.used[token.id] = { ...(fight!.used[token.id] ?? {}), deathSave: true };
        const [[d20]] = await this.askDice(room, me!.id, `${token.name}: Death saving throw`, [{ sides: 20, count: 1 }]);
        let note: string;
        if (d20 === 20) {
          c.hp.current = 1;
          c.deathSaves = { successes: 0, failures: 0 };
          token.conditions = (token.conditions ?? []).filter((x) => x !== 'unconscious' && x !== 'stable');
          note = 'natural 20: back up with 1 HP!';
        } else if (d20 === 1) {
          c.deathSaves.failures = Math.min(3, c.deathSaves.failures + 2);
          note = 'natural 1: two failures';
        } else if (d20 >= 10) {
          c.deathSaves.successes = Math.min(3, c.deathSaves.successes + 1);
          note = 'success';
        } else {
          c.deathSaves.failures = Math.min(3, c.deathSaves.failures + 1);
          note = 'failure';
        }
        if (c.deathSaves.successes >= 3) {
          addCondition(token, 'stable');
          note += ' · stable';
        }
        if (c.deathSaves.failures >= 3) {
          addLog(room, `${c.name} died.`);
          addCondition(token, 'dead');
          note += ' · dead';
        }
        const roll = this.recordRoll(room, {
          id: crypto.randomUUID(), byId: token.ownerId ?? me!.id, byName: token.name, label: `${token.name}: Death saving throw`,
          groups: [{ sides: 20, rolls: [d20], kept: [d20], total: d20 }], modifier: 0, total: d20, at: Date.now(),
          outcomes: [{ target: token.name, result: d20 >= 10 ? 'saved' : 'failed', damage: 0, note: `${note} (${c.deathSaves.successes}✓ ${c.deathSaves.failures}✗)` }],
        });
        await this.commit(room);
        return { roll } satisfies Requests['combat:deathsave']['result'];
      }

      case 'spell:summon': {
        if (!me || me.role === 'table') throw new GameError('Not allowed.');
        const caster = room.tokens[msg.casterId];
        const spell = SUMMONINGS[String(msg.spell ?? '')];
        if (!caster || !spell) throw new GameError('Unknown spell.');
        if (me.role === 'player' && caster.ownerId !== me.id) throw new GameError('You can only cast with your own character.');
        const monster = String(msg.monster ?? '');
        if (!spell.options.includes(monster)) throw new GameError('That creature can\'t be summoned with this spell.');
        planUse(room, me, caster, { cast: castOf(msg.cast) ?? { spell: String(msg.spell), slotLevel: Math.round(num(msg.slotLevel, 0, 9)) } })();
        const count = Math.max(1, Math.min(spell.count(Math.round(num(msg.slotLevel, 0, 9))), Math.round(num(msg.count, 1, 20))));
        // A familiar or steed: a new one replaces the old.
        if (spell.single) {
          for (const t of Object.values(room.tokens)) if (t.summon?.by === caster.id && t.summon.spell === spell.name) {
            delete room.tokens[t.id];
            if (room.combat) removeFromCombat(room.combat, t.id);
          }
        }
        const name = cleanName(msg.name) || 'Summon';
        const added: Token[] = [];
        for (let i = 0; i < count; i++) {
          const token = addToken(room, { name: count > 1 ? `${name} ${i + 1}` : name, kind: 'npc', color: caster.color, ownerId: caster.ownerId, ...freeSpot(room, caster) });
          token.stats = sanitizeStats(msg.stats);
          token.speedFt = num(msg.speedFt, 0, 300);
          token.summon = { by: caster.id, spell: spell.name };
          if (caster.hidden) token.hidden = true;
          added.push(token);
        }
        // In a fight, they act right after their summoner.
        if (room.combat) {
          const at = room.combat.order.findIndex((e) => e.tokenId === caster.id);
          const init = at >= 0 ? room.combat.order[at].init : null;
          const where = at >= 0 ? at + 1 : room.combat.order.length;
          room.combat.order.splice(where, 0, ...added.map((t) => ({ tokenId: t.id, init })));
          if (where <= room.combat.turn && room.combat.round > 0) room.combat.turn += added.length;
        }
        this.notify(room, `${caster.name} casts ${spell.name}: ${added.map((t) => t.name).join(', ')} appear${added.length === 1 ? 's' : ''}.`);
        return this.commit(room);
      }

      case 'spell:revive': {
        if (!me || me.role === 'table') throw new GameError('Not allowed.');
        const caster = room.tokens[msg.casterId];
        const target = room.tokens[msg.targetId];
        const spell = REVIVALS[String(msg.spell ?? '')];
        if (!caster || !target || !spell) throw new GameError('Unknown spell.');
        if (me.role === 'player' && caster.ownerId !== me.id) throw new GameError('You can only cast with your own character.');
        if (target.id !== caster.id && !inRange(caster, target, spell.rangeFt)) throw new GameError(`${target.name} is out of range.`);
        const hp = hpOf(room, target);
        const c = target.characterId ? room.characters[target.characterId] : undefined;
        let note: string;
        if (spell.stabilize) {
          if (!hp || hp.current > 0 || hasCondition(target, 'dead')) throw new GameError(`${spell.name} only works on someone dying (at 0 HP, not dead).`);
          stabilize(room, target);
          planUse(room, me, caster, { cast: castOf(msg.cast) ?? { spell: String(msg.spell), slotLevel: Math.round(num(msg.slotLevel, 0, 9)) } })();
          note = 'stable';
        } else {
          if (!hasCondition(target, 'dead')) throw new GameError(`${target.name} isn't dead.`);
          planUse(room, me, caster, { cast: castOf(msg.cast) ?? { spell: String(msg.spell), slotLevel: Math.round(num(msg.slotLevel, 0, 9)) } })();
          target.conditions = (target.conditions ?? []).filter((x) => !['dead', 'unconscious', 'stable'].includes(x));
          if (hp) hp.current = spell.hp === 'max' ? hp.max : 1;
          if (c) c.deathSaves = { successes: 0, failures: 0 };
          note = `back to life with ${hp?.current ?? 1} HP${spell.cost ? ` (uses ${spell.cost})` : ''}`;
        }
        const roll = this.recordRoll(room, {
          id: crypto.randomUUID(), byId: me.id, byName: caster.name, label: `${caster.name} casts ${spell.name} on ${target.name}`,
          groups: [], modifier: 0, total: 0, at: Date.now(), outcomes: [{ target: target.name, result: 'hit', damage: 0, note }],
        });
        await this.commit(room);
        return { roll } satisfies Requests['spell:revive']['result'];
      }

      case 'character:retire': {
        if (!me || me.role === 'table') throw new GameError('Not allowed.');
        const c = room.characters[String(msg.characterId)];
        if (!c) throw new GameError('Character not found.');
        if (me.role === 'player' && c.ownerId !== me.id) throw new GameError('You can only retire your own character.');
        // The character (and its body on the map) stays, for the DM; the player can make another.
        c.ownerId = null;
        for (const t of Object.values(room.tokens)) if (t.characterId === c.id) t.ownerId = null;
        this.notify(room, `${c.name} leaves the party.`);
        return this.commit(room);
      }

      case 'item:use': {
        // Potions: drink one, or give it to someone within 5 ft (a Bonus Action in a fight).
        if (!me || me.role === 'table') throw new GameError('Not allowed.');
        const token = room.tokens[msg.tokenId];
        const c = token?.characterId ? room.characters[token.characterId] : undefined;
        if (!token || !c) throw new GameError('Only characters carry items.');
        if (me.role === 'player' && token.ownerId !== me.id) throw new GameError('You can only use your own things.');
        const at = Math.round(num(msg.item, 0, 199));
        const item = c.items[at];
        const p = magicOf(item?.index)?.potion;
        if (!item || item.qty < 1 || !p) throw new GameError('That isn\'t a potion.');
        const target = msg.targetId ? room.tokens[msg.targetId] : token;
        if (!target) throw new GameError('Token not found.');
        if (target.id !== token.id && dist(token, target) > 1 + 0.9) throw new GameError(`${target.name} is too far away: get within 5 feet to give it.`);
        const combat = room.combat;
        if (combat && combat.used[token.id]?.bonus) throw new GameError('You already used your Bonus Action this turn.');
        const notes: string[] = [];
        let total = 0;
        const groups: DiceRoll['groups'] = [];
        if (p.heal && hasCondition(target, 'dead')) throw new GameError(`${target.name} is dead: a potion can't help.`);
        if (p.heal) {
          const m = p.heal.match(/^(\d+)d(\d+)([+-]\d+)?$/)!;
          const dice = [{ count: Number(m[1]), sides: Number(m[2]) }];
          const rolls = (await this.askDice(room, me.id, `${token.name}: ${item.name}`, dice)).flat();
          total = rolls.reduce((a, b) => a + b, 0) + Number(m[3] ?? 0);
          heal(room, target, total);
          groups.push({ sides: dice[0].sides, rolls, kept: rolls, total });
          notes.push(`healed ${total} HP`);
        }
        const rounds = p.rounds;
        if (p.temp) {
          const hp = hpOf(room, target);
          if (hp) hp.temp = Math.max(hp.temp ?? 0, p.temp);
          notes.push(`${p.temp} temporary HP`);
        }
        if (p.spell && SPELL_EFFECTS[p.spell]) {
          const fx = SPELL_EFFECTS[p.spell];
          target.buffs = [...(target.buffs ?? []).filter((b) => b.spell !== fx.name || b.by !== target.id), { spell: fx.name, by: target.id, ...fx.buff, ...(rounds ? { rounds } : {}) }];
          notes.push(fx.text);
        }
        if (p.condition) {
          addCondition(target, p.condition);
          target.timed = [...(target.timed ?? []).filter((e) => e.condition !== p.condition), { condition: p.condition, label: item.name, ...(rounds ? { rounds } : {}) }];
          notes.push(p.condition);
        }
        if (p.resist) {
          const type = DAMAGE_TYPES.find((d) => d.toLowerCase() === String(msg.resist ?? '').toLowerCase());
          if (!type) throw new GameError('Choose the damage type it protects from.');
          target.buffs = [...(target.buffs ?? []).filter((b) => b.spell !== item.name), { spell: item.name, by: target.id, resist: type, ...(rounds ? { rounds } : {}) }];
          notes.push(`resistance to ${type.toLowerCase()} damage`);
        }
        if (!notes.length) notes.push(magicOf(item.index)?.text ?? 'it works');
        item.qty -= 1;
        if (item.qty <= 0) c.items.splice(at, 1);
        if (combat) combat.used[token.id] = { ...(combat.used[token.id] ?? {}), bonus: true };
        const roll = this.recordRoll(room, {
          id: crypto.randomUUID(), byId: me.id, byName: token.name,
          label: target.id === token.id ? `${token.name} drinks a ${item.name}` : `${token.name} gives ${target.name} a ${item.name}`,
          groups, modifier: 0, total, at: Date.now(),
          outcomes: [{ target: target.name, result: 'hit', damage: 0, note: notes.join(', ') }],
        });
        await this.commit(room);
        return { roll } satisfies Requests['item:use']['result'];
      }

      case 'combat:heal': {
        const target = room.tokens[msg.targetId];
        const healer = msg.healerId ? room.tokens[msg.healerId] : null;
        if (!target) throw new GameError('Token not found.');
        if (me?.role !== 'dm' && !(me?.role === 'player' && healer?.ownerId === me.id)) throw new GameError('Not allowed.');
        if (hasCondition(target, 'dead')) throw new GameError(`${target.name} is dead: healing can't help, only magic like Revivify.`);
        const healCast = castOf(msg.cast);
        const spendHeal = healer && healCast ? planUse(room, me, healer, { cast: healCast }) : () => {};
        const dice = diceList(msg.dice);
        const rolls = (await this.askDice(room, me!.id, `${healer?.name ?? me!.name}: ${cleanTitle(msg.label) || 'Healing'}`, dice)).flat();
        const total = Math.max(0, rolls.reduce((a, b) => a + b, 0) + Math.round(num(msg.bonus, -10, 50)));
        heal(room, target, total);
        spendHeal();
        const roll = this.recordRoll(room, {
          id: crypto.randomUUID(), byId: me!.id, byName: healer?.name ?? me!.name,
          label: `${healer ? `${healer.name} → ` : ''}${target.name}: ${cleanTitle(msg.label) || 'Healing'}`,
          groups: dice.length ? [{ sides: dice[0].sides, rolls, kept: rolls, total }] : [], modifier: 0, total, at: Date.now(),
          outcomes: [{ target: target.name, result: 'hit', damage: 0, note: `healed ${total} HP` }],
        });
        await this.commit(room);
        return { roll } satisfies Requests['combat:heal']['result'];
      }

      case 'combat:attack': {
        const attacker = room.tokens[msg.attackerId];
        const target = room.tokens[msg.targetId];
        if (!attacker || !target) throw new GameError('Token not found.');
        if (me?.role !== 'dm' && !(me?.role === 'player' && attacker.ownerId === me.id)) throw new GameError('You can only attack with your own character.');
        const melee = !!msg.melee;
        // Cover from walls, furniture and creatures in the way (the DM can wave it).
        const cover: Cover = msg.ignoreCover && me?.role === 'dm' ? { level: 0, by: [] } : coverOf(room, attacker, target, [attacker.id]);
        if (cover.level === 'total') throw new GameError(`${target.name} is behind ${cover.by[0] ?? 'something solid'} (total cover): you can't aim at it from there.`);
        const attackCast = castOf(msg.cast);
        const spendAttack = planUse(room, me, attacker, attackCast ? { cast: attackCast } : { bonusAction: !!msg.bonusAction });
        // Help: an ally distracted the target (used up by this attack).
        const helper = room.combat?.helped?.[target.id];
        const helped = !!helper && helper !== attacker.id;
        if (helped) delete room.combat!.helped![target.id];
        const adv = attackAdvantage(room, attacker, target, melee, msg.advantage ?? null, helped ? [`helped by ${room.tokens[helper!]?.name ?? 'an ally'}`] : []);
        // Attacking gives a hidden creature away (after this attack).
        const wasHidden = attacker.stealth !== undefined;
        spendAttack();
        const toHit = Math.round(num(msg.toHit, -10, 40)) - exhaustionPenalty(attacker);
        const attackLabel = `${attacker.name}: ${cleanTitle(msg.label) || 'Attack'}${adv.mode === 'adv' ? ' (advantage: roll two d20, the higher counts)' : adv.mode === 'dis' ? ' (disadvantage: roll two d20, the lower counts)' : ''}`;
        const [d20s] = await this.askDice(room, me!.id, attackLabel, [{ sides: 20, count: adv.mode ? 2 : 1 }]);
        const d1 = d20s[0];
        const d2 = adv.mode ? d20s[1] : d1;
        const d20 = adv.mode === 'adv' ? Math.max(d1, d2) : adv.mode === 'dis' ? Math.min(d1, d2) : d1;
        // Bless, Bane: dice added to the roll.
        const blessed = buffRoll(attacker, 'attack');
        const rollTotal = d20 + toHit + blessed.total;
        let ac = acOf(room, target) + coverBonus(cover);
        let hit = d20 === 20 || (d20 !== 1 && rollTotal >= ac);
        // Reactions: Shield can turn a hit into a miss.
        let shieldNote = '';
        if (hit && d20 !== 20 && (await this.offerShield(room, target, rollTotal, ac))) {
          ac += 5;
          hit = false;
          shieldNote = `${target.name} casts Shield`;
        }
        // Hits on a paralyzed or unconscious creature from within 5 ft are critical.
        const crit = hit && (d20 === 20 || (melee && hasCondition(target, 'paralyzed', 'unconscious')));
        const outcome: RollOutcome = { target: target.name, result: crit ? 'crit' : hit ? 'hit' : 'miss', damage: 0 };
        const groups = [{ sides: 20, rolls: adv.mode ? [d1, d2] : [d1], kept: [d20], total: d20 }];
        const notes: string[] = adv.reasons.length ? [`${adv.mode === 'adv' ? 'advantage' : adv.mode === 'dis' ? 'disadvantage' : 'cancelled out'}: ${adv.reasons.join(', ')}`] : [];
        if (cover.level) notes.push(`${coverText(cover.level)} from ${cover.by.join(', ')}`);
        if (shieldNote) notes.push(shieldNote);
        notes.push(...blessed.notes);
        if (hit) {
          const combat = room.combat;
          const sneak = msg.sneakAttack && !(combat?.used[attacker.id]?.sneak) ? diceList([msg.sneakAttack]) : [];
          if (sneak.length && combat) combat.used[attacker.id] = { ...(combat.used[attacker.id] ?? {}), sneak: true };
          const parts = [
            { dice: diceList(msg.damage), bonus: Math.round(num(msg.damageBonus, -20, 50)), type: String(msg.damageType ?? '') },
            ...(Array.isArray(msg.extra) ? msg.extra.slice(0, 4) : []).map((x) => ({ dice: diceList([x]), bonus: 0, type: String(x?.type ?? '') })),
            ...(sneak.length ? [{ dice: sneak, bonus: 0, type: String(msg.damageType ?? '') }] : []),
            // Hunter's Mark, Hex: the caster's hits on the marked creature.
            ...(attacker.buffs ?? []).filter((b) => b.mark?.targetId === target.id).map((b) => ({ dice: diceList([{ count: Number(b.mark!.dice.split('d')[0]), sides: Number(b.mark!.dice.split('d')[1]) }]), bonus: 0, type: b.mark!.type })),
          ];
          if ((attacker.buffs ?? []).some((b) => b.mark?.targetId === target.id)) notes.push((attacker.buffs ?? []).find((b) => b.mark?.targetId === target.id)!.spell);
          if (sneak.length) notes.push('Sneak Attack');
          // All the damage dice at once (doubled on a critical hit; or, as a house rule, the
          // extra dice count as their maximum).
          const critMax = crit && house(room).crits === 'max';
          const asked = await this.askDice(
            room,
            me!.id,
            `${attacker.name}: damage${crit ? (critMax ? ' (critical hit: extra dice at their maximum)' : ' (critical hit: dice doubled)') : ''}`,
            parts.flatMap((p) => p.dice.map((g) => ({ sides: g.sides, count: g.count * (crit && !critMax ? 2 : 1) }))),
          );
          let k = 0;
          for (const p of parts) {
            const rolls = p.dice.flatMap(() => asked[k++] ?? []);
            const maxed = critMax ? p.dice.reduce((a, g) => a + g.count * g.sides, 0) : 0;
            const amount = Math.max(0, rolls.reduce((a, b) => a + b, 0) + p.bonus + maxed);
            const dealt = this.damage(room, target, amount, p.type, crit);
            outcome.damage += dealt.dealt;
            if (dealt.note) notes.push(dealt.note);
          }
          if (msg.concentration) this.concentrate(room, attacker, cleanTitle(msg.concentration));
        }
        if (wasHidden) {
          delete attacker.stealth;
          attacker.conditions = (attacker.conditions ?? []).filter((c) => c !== 'invisible');
          notes.push(`${attacker.name} is no longer hidden`);
        }
        if (notes.length) outcome.note = [...new Set(notes)].join(', ');
        const roll = this.recordRoll(room, {
          id: crypto.randomUUID(), byId: me!.id, byName: attacker.name,
          label: `${attacker.name} → ${target.name}: ${cleanTitle(msg.label) || 'attack'} (AC ${ac})`,
          groups, modifier: toHit + blessed.total, total: rollTotal, at: Date.now(), outcomes: [outcome],
        });
        await this.commit(room);
        return { roll } satisfies Requests['combat:attack']['result'];
      }

      case 'combat:save': {
        if (!me || me.role === 'table') throw new GameError('Not allowed.');
        const attacker = msg.attackerId ? room.tokens[msg.attackerId] : null;
        if (me.role === 'player' && attacker?.ownerId !== me.id) throw new GameError('You can only do this for your own character.');
        const ability = (ABILITY_KEYS as readonly string[]).includes(msg.ability) ? msg.ability : 'dex';
        const dc = Math.round(num(msg.dc, 1, 40));
        const saveCast = castOf(msg.cast);
        if (saveCast && attacker) planUse(room, me, attacker, { cast: saveCast })();
        const dice = diceList(msg.damage);
        const damageRolls = dice.length ? (await this.askDice(room, me.id, `${attacker?.name ?? me.name}: ${cleanTitle(msg.label) || 'damage'}`, dice)).flat() : [];
        const total = Math.max(0, damageRolls.reduce((a, b) => a + b, 0) + Math.round(num(msg.damageBonus, -20, 50)));
        const condition = typeof msg.condition === 'string' ? msg.condition.slice(0, 30) : '';
        const applied: { tokenId: string; condition: string }[] = [];
        const outcomes: RollOutcome[] = [];
        const targets = (Array.isArray(msg.targetIds) ? msg.targetIds : []).slice(0, 30).map((id) => room.tokens[id]).filter((x): x is Token => !!x);
        // Everyone rolls their saving throw at the same time (on screen, or with real dice).
        const saveDice = await Promise.all(
          targets.map((target) => {
            const { mode, autoFail } = saveMode(room, target, ability);
            if (autoFail) return Promise.resolve([[1]]);
            const roller = target.ownerId ?? Object.values(room.members).find((m) => m.role === 'dm')?.id ?? me.id;
            return this.askDice(room, roller, `${target.name}: ${ability.toUpperCase()} saving throw against ${cleanTitle(msg.label) || 'an effect'}${mode ? ` (${mode === 'adv' ? 'advantage' : 'disadvantage'}: roll two d20)` : ''}`, [{ sides: 20, count: mode ? 2 : 1 }]);
          }),
        );
        // DEX saves get the cover bonus against the effect's point of origin.
        const area = msg.areaId ? room.areas.find((a) => a.id === msg.areaId) : undefined;
        const origin: Point | null = area ? (fromCaster({ shape: area.shape, sizeFt: area.sizeFt }, area.rangeFt) ? area.origin : area.target) : attacker;
        for (const [i, target] of targets.entries()) {
          const r = rollSave(room, target, ability, saveDice[i][0]);
          const cover = ability === 'dex' && origin && !r.autoFail ? coverOf(room, origin, target, attacker ? [attacker.id] : []) : null;
          if (cover?.level && cover.level !== 'total') r.total += cover.level;
          const saved = (r.total >= dc && !r.autoFail) || cover?.level === 'total';
          const amount = saved ? (msg.half ? Math.floor(total / 2) : 0) : total;
          const dealt = amount > 0 ? this.damage(room, target, amount, String(msg.damageType ?? ''), false) : { dealt: 0, note: '' };
          if (!saved && condition) {
            addCondition(target, condition);
            applied.push({ tokenId: target.id, condition });
            // How long it lasts: some rounds, and/or a new save at the end of each of its turns.
            const rounds = msg.lasting?.rounds ? Math.round(num(msg.lasting.rounds, 1, 14400)) : undefined;
            if (rounds || msg.lasting?.repeatSave) {
              const effect: TimedEffect = { condition, label: cleanTitle(msg.label) || condition, ...(rounds ? { rounds } : {}), ...(msg.lasting?.repeatSave ? { save: { ability, dc } } : {}) };
              target.timed = [...(target.timed ?? []).filter((e) => e.condition !== condition), effect];
            }
          }
          outcomes.push({
            target: target.name,
            result: saved ? 'saved' : 'failed',
            damage: dealt.dealt,
            note: [cover?.level === 'total' ? `out of reach behind ${cover.by[0]}` : '', cover?.level && cover.level !== 'total' ? `${coverText(cover.level)} from ${cover.by.join(', ')}` : '', r.autoFail ? 'fails automatically' : `rolled ${r.total}${r.mode ? ` (${r.mode === 'adv' ? 'advantage' : 'disadvantage'})` : ''}`, !saved && condition ? condition : '', dealt.note].filter(Boolean).join(', '),
          });
        }
        if (attacker && msg.concentration) this.concentrate(room, attacker, cleanTitle(msg.concentration), msg.areaId ? String(msg.areaId) : undefined, applied);
        // An instant area (Burning Hands) has done its work: it flares on the screens, then goes.
        if (area && !msg.concentration && !area.rounds) this.clearAreaSoon(room, area);
        const rollRecord = this.recordRoll(room, {
          id: crypto.randomUUID(), byId: me.id, byName: attacker?.name ?? me.name,
          label: `${attacker ? `${attacker.name}: ` : ''}${cleanTitle(msg.label) || 'Saving throw'} (DC ${dc} ${ability.toUpperCase()})`,
          groups: dice.length ? [{ sides: dice[0].sides, rolls: damageRolls, kept: damageRolls, total }] : [],
          modifier: 0, total, at: Date.now(), outcomes,
        });
        await this.commit(room);
        return { roll: rollRecord } satisfies Requests['combat:save']['result'];
      }

      // ---------- custom content ----------

      case 'homebrew:save': {
        if (!me || me.role === 'table') throw new GameError('Not allowed.');
        requireCampaign(room);
        const kind = msg.kind;
        if (!['species', 'classes', 'spells', 'items'].includes(kind)) throw new GameError('Unknown kind of content.');
        const list = room.homebrew[kind] as { id: string; byId: string }[];
        const existing = list.find((x) => x.id === msg.entry?.id);
        if (existing && me.role !== 'dm' && existing.byId !== me.id) throw new GameError('Only the Dungeon Master or its maker can change this.');
        const entry = sanitizeHomebrew(kind, msg.entry);
        const problem = checkHomebrew(kind, entry);
        if (problem) throw new GameError(problem);
        entry.id = existing?.id ?? crypto.randomUUID().slice(0, 8);
        entry.by = existing ? (existing as unknown as { by: string }).by : me.name;
        entry.byId = existing?.byId ?? me.id;
        (room.homebrew[kind] as unknown[]) = existing ? list.map((x) => (x.id === existing.id ? entry : x)) : [...list, entry].slice(-100);
        await this.commit(room);
        return { entryId: entry.id as string } satisfies Requests['homebrew:save']['result'];
      }

      case 'homebrew:delete': {
        const list = (room.homebrew[msg.kind] ?? []) as { id: string; byId: string }[];
        const entry = list.find((x) => x.id === msg.entryId);
        if (!entry) return null;
        if (me?.role !== 'dm' && entry.byId !== me?.id) throw new GameError('Only the Dungeon Master or its maker can delete this.');
        (room.homebrew[msg.kind] as unknown[]) = list.filter((x) => x.id !== entry.id);
        return this.commit(room);
      }

      // ---------- areas ----------

      case 'area:add': {
        if (!me || me.role === 'table') throw new GameError('Not allowed.');
        const a = msg.area;
        const token = a?.tokenId ? room.tokens[a.tokenId] : undefined;
        if (me.role === 'player' && token?.ownerId !== me.id) throw new GameError('You can only cast from your own token.');
        const shapes = ['sphere', 'cone', 'cube', 'cylinder', 'emanation', 'line'] as const;
        if (!shapes.includes(a?.shape)) throw new GameError('Unknown area shape.');
        const areaCast = castOf(msg.cast);
        if (areaCast && token) planUse(room, me, token, { cast: areaCast })();
        const area: Area = {
          id: `a${crypto.randomUUID().slice(0, 8)}`,
          tokenId: token?.id ?? null,
          placedBy: me.id,
          label: cleanTitle(a.label) || 'Area',
          shape: a.shape,
          sizeFt: num(a.sizeFt, 5, 500),
          ...(a.widthFt ? { widthFt: num(a.widthFt, 5, 100) } : {}),
          rangeFt: a.rangeFt === null ? null : num(a.rangeFt, 0, 30000),
          origin: { x: num(a.origin?.x, -1e4, 1e4), y: num(a.origin?.y, -1e4, 1e4) },
          target: { x: num(a.target?.x, -1e4, 1e4), y: num(a.target?.y, -1e4, 1e4) },
          at: Date.now(),
          ...(a.rounds ? { rounds: Math.round(num(a.rounds, 1, 14400)) } : {}),
        };
        room.areas = [...room.areas, area].slice(-30);
        await this.commit(room);
        return { id: area.id } satisfies Requests['area:add']['result'];
      }

      case 'area:remove': {
        const area = room.areas.find((x) => x.id === msg.areaId);
        if (!area) return null;
        if (me?.role !== 'dm' && area.placedBy !== me?.id) throw new GameError('Only the Dungeon Master or the caster can remove this.');
        room.areas = room.areas.filter((x) => x.id !== area.id);
        for (const t of Object.values(room.tokens)) if (t.concentration?.areaId === area.id) endConcentration(room, t);
        return this.commit(room);
      }

      // ---------- dice ----------

      case 'member:dice': {
        if (!me || me.role === 'table') throw new GameError('Not allowed.');
        me.physicalDice = !!msg.physical || undefined;
        await this.save();
        this.broadcast(room);
        return null;
      }

      case 'dice:answer': {
        const ask = this.asks.get(String(msg.askId));
        if (!ask || ask.memberId !== clientId) return null;
        ask.resolve(typeof msg.choice === 'string' ? [msg.choice] : Array.isArray(msg.values) ? msg.values : null);
        return null;
      }

      case 'dice:roll': {
        if (!me || me.role === 'table') throw new GameError('Not allowed.');
        const groups = Array.isArray(msg.groups) ? msg.groups.slice(0, 10) : [];
        const asked = await this.askDice(room, me.id, cleanTitle(msg.label) || 'Roll', groups.map((g) => ({ sides: Number(g?.sides), count: Math.round(num(g?.count, 1, 20)) })).filter((g) => DICE.has(g.sides)));
        const roll = rollDice(msg, me, asked);
        room.rolls = [roll, ...room.rolls].slice(0, 20);
        await this.save();
        for (const s of this.ctx.getWebSockets()) {
          const { clientId: id } = s.deserializeAttachment() as Attachment;
          if (room.members[id]) send(s, { type: 'dice', roll });
        }
        this.broadcast(room);
        return { roll } satisfies Requests['dice:roll']['result'];
      }

      // ---------- campaigns ----------

      case 'campaign:list': {
        requireRole(me, 'dm');
        const keys = await this.dmIndex(clientId).list();
        const summaries = await Promise.all(keys.map((k) => this.campaignStub(k).summary()));
        const campaigns = summaries.filter((c): c is CampaignSummary => !!c).sort((a, b) => b.updatedAt - a.updatedAt);
        return { campaigns, current: room.campaign?.key ?? null } satisfies Requests['campaign:list']['result'];
      }

      case 'campaign:create': {
        requireRole(me, 'dm');
        requireMainDm(me!);
        const name = cleanTitle(msg.name) || 'New campaign';
        const campaign = await this.createCampaign(name, emptyWorld());
        await this.dmIndex(clientId).add(campaign.key);
        await this.loadCampaign(room, campaign.key);
        return { campaign } satisfies Requests['campaign:create']['result'];
      }

      case 'campaign:load': {
        requireRole(me, 'dm');
        requireMainDm(me!);
        await this.loadCampaign(room, cleanKey(msg.key));
        await this.dmIndex(clientId).add(cleanKey(msg.key));
        return null;
      }

      case 'campaign:add': {
        requireRole(me, 'dm');
        const key = cleanKey(msg.key);
        const campaign = await this.campaignStub(key).summary();
        if (!campaign) throw new GameError('No campaign found with that key.');
        await this.dmIndex(clientId).add(key);
        return { campaign } satisfies Requests['campaign:add']['result'];
      }

      case 'campaign:forget': {
        requireRole(me, 'dm');
        await this.dmIndex(clientId).remove(cleanKey(msg.key));
        return null;
      }

      case 'campaign:rename': {
        requireRole(me, 'dm');
        const campaign = requireCampaign(room);
        campaign.name = cleanTitle(msg.name) || campaign.name;
        await this.campaignStub(campaign.key).rename(campaign.name);
        return this.commit(room);
      }

      case 'campaign:snapshots': {
        requireRole(me, 'dm');
        const snapshots = await this.campaignStub(requireCampaign(room).key).listSnapshots();
        return { snapshots } satisfies Requests['campaign:snapshots']['result'];
      }

      case 'campaign:snapshot': {
        requireRole(me, 'dm');
        const name = cleanTitle(msg.name) || `Save point ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;
        const snapshot = await this.campaignStub(requireCampaign(room).key).snapshot(name, worldOf(room), false);
        return { snapshot } satisfies Requests['campaign:snapshot']['result'];
      }

      case 'campaign:restore': {
        requireRole(me, 'dm');
        requireMainDm(me!);
        const stub = this.campaignStub(requireCampaign(room).key);
        const world = await stub.getSnapshot(String(msg.snapshotId));
        if (!world) throw new GameError('Save point not found.');
        // Keep a safety copy of the current situation first, so a restore can be undone.
        await stub.snapshot('Before restoring a save point', worldOf(room), true);
        const oldIds = Object.keys(room.places);
        applyWorld(room, world);
        this.replacedWorld(room, oldIds);
        if (room.phase === 'playing') {
          seatParty(room);
        }
        return this.commit(room);
      }

      case 'campaign:delete-snapshot': {
        requireRole(me, 'dm');
        await this.campaignStub(requireCampaign(room).key).deleteSnapshot(String(msg.snapshotId));
        return null;
      }

      case 'campaign:export': {
        requireRole(me, 'dm');
        const data = await this.campaignStub(requireCampaign(room).key).exportAll();
        if (!data) throw new GameError('Campaign not found.');
        return { data, name: data.name } satisfies Requests['campaign:export']['result'];
      }

      case 'dm:undo': {
        requireRole(me, 'dm');
        const label = await this.applyUndo(room);
        return { label } satisfies Requests['dm:undo']['result'];
      }

      case 'campaign:backups': {
        requireRole(me, 'dm');
        const backups = await this.env.BACKUPS.get(this.env.BACKUPS.idFromName(requireCampaign(room).key)).list();
        return { backups } satisfies Requests['campaign:backups']['result'];
      }

      case 'campaign:restore-backup': {
        requireRole(me, 'dm');
        requireMainDm(me!);
        const current = requireCampaign(room);
        const json = await this.env.BACKUPS.get(this.env.BACKUPS.idFromName(current.key)).get(String(msg.backupId));
        if (!json) throw new GameError('Backup not found.');
        // A backup comes back as a copy, so nothing is overwritten.
        const data = parseExport(JSON.parse(json));
        const date = new Date(Number(JSON.parse(json).exportedAt) || Date.now()).toISOString().slice(0, 10);
        const campaign = await this.createCampaign(`${data.name} (backup ${date})`, data.world);
        const stub = this.campaignStub(campaign.key);
        for (const snap of data.snapshots.slice().reverse()) await stub.snapshot(snap.info.name, snap.world as World, snap.info.auto, snap.info.at);
        await this.dmIndex(clientId).add(campaign.key);
        await this.loadCampaign(room, campaign.key);
        return { campaign } satisfies Requests['campaign:restore-backup']['result'];
      }

      case 'campaign:import': {
        requireRole(me, 'dm');
        requireMainDm(me!);
        const data = parseExport(msg.data);
        const campaign = await this.createCampaign(data.name, data.world);
        const stub = this.campaignStub(campaign.key);
        for (const snap of data.snapshots.slice().reverse()) {
          await stub.snapshot(snap.info.name, snap.world as World, snap.info.auto, snap.info.at);
        }
        await this.dmIndex(clientId).add(campaign.key);
        await this.loadCampaign(room, campaign.key);
        return { campaign } satisfies Requests['campaign:import']['result'];
      }

      // ---------- places ----------

      case 'place:generate': {
        requireRole(me, 'dm');
        if (Object.keys(room.places).length >= MAX_PLACES) throw new GameError(`A campaign can have up to ${MAX_PLACES} places. Delete some first.`);
        const context = sanitizeContext(msg.context);
        const seed = Math.floor(num(msg.seed, 0, 2 ** 31));
        const name = cleanTitle(msg.name);
        const id = newPlaceId(room);
        let place: StoredPlace;
        if (msg.entranceId) {
          const here = room.places[room.placeId];
          const entrance = here.entrances.find((e) => e.id === msg.entranceId);
          if (!entrance) throw new GameError('Entrance not found.');
          if (entrance.kind === 'exit') throw new GameError('That is the way back out.');
          if (entrance.embedded) throw new GameError('That building is already on this map: walk in.');
          if (entrance.targetId && room.places[entrance.targetId]) throw new GameError('That place has been made already.');
          const made = generateFor(entrance, here, seed, context);
          place = { ...made, ...(name ? { name } : {}), id, parentId: here.id, parentEntranceId: entrance.id };
          for (const e of place.entrances) if (e.kind === 'exit') e.targetId = here.id;
          // The people who live or work there are found inside.
          if (entrance.kind === 'building') {
            place.npcs = here.npcs.filter((n) => n.entranceId === entrance.id).map(({ entranceId: _, ...n }) => n);
            here.npcs = here.npcs.filter((n) => n.entranceId !== entrance.id);
          }
          entrance.targetId = id;
          this.touchPlace(room, here.id);
        } else {
          const kind: GenerateKind = (['land', 'village', 'town', 'building', 'cave', 'dungeon', 'blank'] as const).find((k) => k === msg.kind) ?? 'blank';
          const building = BUILDING_KINDS.find((b) => b === msg.building) ?? 'house';
          place = { ...generatePlace(kind, seed, context, name || undefined, building), id, parentId: null, parentEntranceId: null };
        }
        ensureDoorIds(place.features);
        addSurprises(place, seed);
        room.places[id] = roundNumbers(place);
        this.touchPlace(room, id);
        if (msg.go) this.goTo(room, id);
        await this.commit(room);
        return { placeId: id } satisfies Requests['place:generate']['result'];
      }

      case 'place:go': {
        requireRole(me, 'dm');
        if (!room.places[msg.placeId]) throw new GameError('Place not found.');
        this.goTo(room, msg.placeId);
        return this.commit(room);
      }

      case 'place:enter': {
        if (!me || me.role === 'table') throw new GameError('Not allowed.');
        const here = room.places[room.placeId];
        const entrance = here.entrances.find((e) => e.id === msg.entranceId && (me.role === 'dm' || !e.hidden));
        if (!entrance) throw new GameError('Entrance not found.');
        if (me.role === 'player') {
          const who = Object.values(room.characters).find((c) => c.ownerId === me.id)?.name || me.name;
          const text = entrance.kind === 'exit' ? `${who} wants to leave (${entrance.name}).` : `${who} wants to go into ${entrance.name}.`;
          this.notifyRole(room, 'dm', text);
          return null;
        }
        if (entrance.embedded) {
          // A building on this map: the party walks in through the front door.
          const inside = insideDoor(here, entrance);
          const party = Object.values(room.tokens).filter((t) => t.kind === 'player');
          party.forEach((t, i) => {
            const ring = i === 0 ? 0 : 0.9;
            const a = (i * 2 * Math.PI) / Math.max(1, party.length - 1);
            t.x = Math.round((inside.x + Math.cos(a) * ring) * 100) / 100;
            t.y = Math.round((inside.y + Math.sin(a) * ring) * 100) / 100;
          });
          return this.commit(room);
        }
        const target = entrance.kind === 'exit' ? (entrance.targetId ?? here.parentId) : entrance.targetId;
        if (!target || !room.places[target]) throw new GameError(entrance.kind === 'exit' ? 'This place has nothing outside it yet.' : 'Nothing has been made behind this yet.');
        this.goTo(room, target);
        return this.commit(room);
      }

      case 'place:update': {
        requireRole(me, 'dm');
        const place = room.places[msg.placeId];
        if (!place) throw new GameError('Place not found.');
        if (msg.name !== undefined) {
          const name = cleanTitle(msg.name);
          if (name) {
            for (const f of place.features) if (f.t === 'label' && f.text === place.name) f.text = name;
            // the entrance that leads here takes the new name too
            const parent = place.parentId ? room.places[place.parentId] : undefined;
            const door = parent?.entrances.find((e) => e.id === place.parentEntranceId);
            if (parent && door) {
              for (const f of parent.features) if (f.t === 'building' && f.label === door.name) f.label = name;
              door.name = name;
              this.touchPlace(room, parent.id);
            }
            place.name = name;
          }
        }
        if (msg.description !== undefined) place.context.description = String(msg.description).slice(0, 500);
        if (msg.npcs !== undefined) place.npcs = sanitizeNpcs(msg.npcs);
        if (msg.encounters !== undefined) {
          place.encounters = (Array.isArray(msg.encounters) ? msg.encounters : []).slice(0, 30).flatMap((e) =>
            typeof e?.monster === 'string' && /^[a-z0-9-]{1,60}$/.test(e.monster)
              ? [{ monster: e.monster, count: Math.round(num(e.count, 1, 20)), x: num(e.x, 0, place.size.w), y: num(e.y, 0, place.size.h) }]
              : [],
          );
        }
        if (msg.entrance) {
          const e = place.entrances.find((x) => x.id === msg.entrance!.entranceId);
          if (!e) throw new GameError('Entrance not found.');
          if (msg.entrance.name !== undefined) e.name = cleanTitle(msg.entrance.name) || e.name;
          if (msg.entrance.hidden !== undefined) e.hidden = !!msg.entrance.hidden || undefined;
        }
        this.touchPlace(room, place.id);
        return this.commit(room);
      }

      case 'place:map': {
        requireRole(me, 'dm');
        const place = room.places[msg.placeId];
        if (!place) throw new GameError('Place not found.');
        const bound = { w: place.size.w, h: place.size.h };
        place.features = sanitizeFeatures(msg.features, bound);
        ensureDoorIds(place.features);
        place.walls = (Array.isArray(msg.walls) ? msg.walls : []).slice(0, 40000).flatMap((w) =>
          Array.isArray(w) && w.length === 4 && w.every((n) => Number.isFinite(n)) ? [w.map((n, i) => Math.round(clampTo(n, i % 2 ? bound.h : bound.w) * 100) / 100)] : [],
        );
        // Entrances keep where they lead to; new ones lead nowhere yet.
        const before = new Map(place.entrances.map((e) => [e.id, e]));
        const seen = new Set<string>();
        place.entrances = (Array.isArray(msg.entrances) ? msg.entrances : []).slice(0, 2000).flatMap((e) => {
          if (!e || typeof e.id !== 'string' || seen.has(e.id) || !['building', 'cave', 'deeper', 'up', 'exit'].includes(e.kind)) return [];
          seen.add(e.id);
          const old = before.get(e.id);
          return [
            {
              id: e.id.slice(0, 40),
              name: cleanTitle(e.name) || 'Door',
              kind: e.kind,
              ...(e.kind === 'building' ? { building: BUILDING_KINDS.find((b) => b === e.building) ?? 'house' } : {}),
              x: clampTo(num(e.x, -1e6, 1e6), bound.w),
              y: clampTo(num(e.y, -1e6, 1e6), bound.h),
              targetId: old?.targetId ?? (e.kind === 'exit' ? place.parentId : null),
              ...(e.hidden ? { hidden: true } : {}),
              ...(e.embedded && e.kind === 'building' ? { embedded: true } : {}),
              ...(typeof e.bid === 'string' ? { bid: e.bid.slice(0, 20) } : {}),
            },
          ];
        });
        this.touchPlace(room, place.id);
        return this.commit(room);
      }

      case 'place:delete': {
        requireRole(me, 'dm');
        if (!room.places[msg.placeId]) throw new GameError('Place not found.');
        // The place and everything inside it (its buildings, cellars, deeper caves...).
        const doomed = new Set([msg.placeId]);
        for (let grew = true; grew; ) {
          grew = false;
          for (const p of Object.values(room.places)) {
            if (p.parentId && doomed.has(p.parentId) && !doomed.has(p.id)) {
              doomed.add(p.id);
              grew = true;
            }
          }
        }
        if (doomed.has(room.placeId)) throw new GameError('The party is there right now. Take them somewhere else first.');
        for (const id of doomed) {
          delete room.places[id];
          this.removedPlaces.add(id);
          this.changedPlaces.delete(id);
        }
        for (const p of Object.values(room.places)) {
          let changed = false;
          for (const e of p.entrances) {
            if (e.targetId && doomed.has(e.targetId)) {
              e.targetId = null;
              changed = true;
            }
          }
          if (changed) this.touchPlace(room, p.id);
        }
        return this.commit(room);
      }

      default:
        throw new GameError('Unknown request.');
    }
  }

  private async join(room: StoredRoom, clientId: string, req: Requests['join']['args']): Promise<StoredMember> {
    if (req.role !== 'player' && req.role !== 'dm') throw new GameError('Invalid role.');
    const name = typeof req.name === 'string' ? req.name.trim().slice(0, MAX_NAME_LENGTH) : '';
    if (!name) throw new GameError('Please enter a name.');

    const existing = room.members[clientId];
    if (existing && existing.role !== req.role) {
      throw new GameError(`This device is already in the game as ${existing.role === 'table' ? 'the Main Screen' : existing.role}.`);
    }
    const others = Object.values(room.members).filter((m) => m.id !== clientId);

    if (req.role === 'dm') {
      const otherDm = others.find((m) => m.role === 'dm' && !m.coDm);
      if (!otherDm) return (room.members[clientId] = { id: clientId, role: 'dm', name, seat: null, color: '' });
      // A co-DM: they need this campaign's key (or already have the campaign on their device).
      const key = room.campaign?.key;
      if (!key) throw new GameError(`${otherDm.name} is already the Dungeon Master. They need to open a campaign before a co-DM can join.`);
      const given = typeof req.coDmKey === 'string' ? req.coDmKey.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
      const allowed = existing?.role === 'dm' || given === key || (await this.dmIndex(clientId).list()).includes(key);
      if (!allowed) {
        throw new GameError(
          given ? 'That is not the key of the campaign in this game.' : `${otherDm.name} is already the Dungeon Master. To help as co-DM, enter the campaign key (${otherDm.name} finds it in the Campaign tab).`,
        );
      }
      await this.dmIndex(clientId).add(key); // shared: the campaign is now on the co-DM's device too
      return (room.members[clientId] = { id: clientId, role: 'dm', name, seat: null, color: '', coDm: true });
    }

    const players = others.filter((m) => m.role === 'player');
    if (!existing && players.length >= SEATS.length) throw new GameError('This game is full.');
    const seat = req.seat ?? existing?.seat ?? firstFreeSeat(room, clientId);
    if (seat) assertSeatFree(room, seat, clientId);
    const used = new Set(players.map((p) => p.color));
    const color = existing?.color ?? PLAYER_COLORS.find((c) => !used.has(c)) ?? PLAYER_COLORS[0];
    const member: StoredMember = { id: clientId, role: 'player', name, seat, color };
    room.members[clientId] = member;
    // Their character's token (if any) keeps the character's name; it comes back if it was parked.
    if (room.phase === 'playing') ensurePlayerToken(room, member);
    return member;
  }

  // ---------- real dice ----------

  /** Rolls waiting for someone to type in what their real dice show. */
  private asks = new Map<string, { memberId: string; resolve: (values: unknown[] | null) => void }>();

  /**
   * The dice for a roll: rolled by the server, or, when this person rolls real dice,
   * asked from their device (they type in the numbers, or let the screen roll).
   * After two minutes without an answer the server rolls.
   */
  private async askDice(room: StoredRoom, memberId: string, label: string, groups: { sides: number; count: number }[]): Promise<number[][]> {
    const digital = () => groups.map((g) => Array.from({ length: g.count }, () => randomInt(g.sides)));
    const member = room.members[memberId];
    if (!groups.length || !member?.physicalDice || !this.isConnected(memberId)) return digital();
    const askId = crypto.randomUUID();
    const answer = await new Promise<unknown[] | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 120_000);
      this.asks.set(askId, {
        memberId,
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
      });
      for (const s of this.ctx.getWebSockets(memberId)) send(s, { type: 'dice:ask', askId, label, groups });
    });
    this.asks.delete(askId);
    for (const s of this.ctx.getWebSockets(memberId)) send(s, { type: 'dice:done', askId });
    // Each value must be a real result of that die; anything missing is rolled by the server.
    return groups.map((g, gi) => {
      const given = Array.isArray(answer?.[gi]) ? (answer![gi] as unknown[]) : [];
      return Array.from({ length: g.count }, (_, i) => {
        const v = Number(given[i]);
        return Number.isInteger(v) && v >= 1 && v <= g.sides ? v : randomInt(g.sides);
      });
    });
  }

  /** Asks a player whether to react (e.g. cast Shield); null if they say no, aren't there or don't answer in time. */
  private async askChoice(room: StoredRoom, memberId: string, label: string, choices: { id: string; label: string }[]): Promise<string | null> {
    if (!this.isConnected(memberId)) return null;
    const askId = crypto.randomUUID();
    const answer = await new Promise<unknown[] | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 20_000);
      this.asks.set(askId, {
        memberId,
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
      });
      for (const s of this.ctx.getWebSockets(memberId)) send(s, { type: 'dice:ask', askId, label, groups: [], choices });
    });
    this.asks.delete(askId);
    for (const s of this.ctx.getWebSockets(memberId)) send(s, { type: 'dice:done', askId });
    const picked = typeof answer?.[0] === 'string' ? answer[0] : null;
    return picked && choices.some((c) => c.id === picked) ? picked : null;
  }

  /** Shield (a reaction): when a hit would miss against AC + 5, its caster may cast it. */
  private async offerShield(room: StoredRoom, target: Token, attackTotal: number, ac: number): Promise<boolean> {
    const c = target.characterId ? room.characters[target.characterId] : undefined;
    if (!c || !target.ownerId || target.shielded || attackTotal >= ac + 5) return false;
    if (!c.spells.includes('shield')) return false;
    if (room.combat?.used[target.id]?.reaction) return false;
    const slots = c.summary.slots ?? [];
    const level = slots.findIndex((n, i) => n > (c.spellSlotsUsed[i] ?? 0));
    if (level < 0) return false;
    const choice = await this.askChoice(room, target.ownerId, `${target.name} is hit (${attackTotal} against AC ${ac}). Cast Shield? +5 AC until your next turn, so this attack misses. Uses your reaction and a level ${level + 1} spell slot.`, [{ id: 'shield', label: 'Cast Shield' }]);
    if (choice !== 'shield') return false;
    c.spellSlotsUsed[level] = (c.spellSlotsUsed[level] ?? 0) + 1;
    // It lasts until the start of its next turn (outside a fight: just this attack).
    if (room.combat) target.shielded = true;
    if (room.combat) room.combat.used[target.id] = { ...(room.combat.used[target.id] ?? {}), reaction: true };
    return true;
  }

  // ---------- the DM's undo log ----------

  /** The DM's recent changes, newest last (kept while the game is running). */
  private undoLog: UndoEntry[] = [];

  private snapshotForUndo(room: StoredRoom, msg: ClientMessage): UndoSnapshot {
    const place = msg.type === 'place:map' ? room.places[msg.placeId] : undefined;
    return {
      tokens: structuredClone(room.tokens),
      characters: structuredClone(room.characters),
      combat: structuredClone(room.combat),
      areas: structuredClone(room.areas),
      placeId: room.placeId,
      place: place && { id: place.id, features: structuredClone(place.features), walls: structuredClone(place.walls), entrances: structuredClone(place.entrances) },
      label: undoLabel(room, msg),
    };
  }

  private recordUndo(room: StoredRoom, before: UndoSnapshot, _msg: ClientMessage) {
    if (room.placeId !== before.placeId) {
      // The party moved to another place: older changes can't be undone safely any more.
      this.undoLog = [];
      this.sendUndo(room);
      return;
    }
    const changed = <T,>(a: Record<string, T>, b: Record<string, T>) => {
      const out: Record<string, T | null> = {};
      for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (JSON.stringify(a[id]) !== JSON.stringify(b[id])) out[id] = a[id] ?? null;
      }
      return out;
    };
    const entry: UndoEntry = {
      label: before.label,
      at: Date.now(),
      tokens: changed(before.tokens, room.tokens),
      characters: changed(before.characters, room.characters),
      ...(JSON.stringify(before.combat) !== JSON.stringify(room.combat) ? { combat: before.combat } : {}),
      ...(JSON.stringify(before.areas) !== JSON.stringify(room.areas) ? { areas: before.areas } : {}),
      ...(before.place ? { place: before.place } : {}),
    };
    const nothing = !Object.keys(entry.tokens).length && !Object.keys(entry.characters).length && !('combat' in entry) && !('areas' in entry) && !entry.place;
    if (nothing) return;
    this.undoLog = [...this.undoLog.slice(-19), entry];
    this.sendUndo(room);
  }

  private async applyUndo(room: StoredRoom) {
    const entry = this.undoLog.pop();
    if (!entry) throw new GameError('Nothing to undo.');
    for (const [id, prior] of Object.entries(entry.tokens)) {
      if (prior) room.tokens[id] = prior;
      else delete room.tokens[id];
    }
    for (const [id, prior] of Object.entries(entry.characters)) {
      if (prior) room.characters[id] = prior;
      else delete room.characters[id];
    }
    if ('combat' in entry) room.combat = entry.combat ?? null;
    if (entry.areas) room.areas = entry.areas;
    if (entry.place && room.places[entry.place.id]) {
      Object.assign(room.places[entry.place.id], { features: entry.place.features, walls: entry.place.walls, entrances: entry.place.entrances });
      this.touchPlace(room, entry.place.id);
    }
    if (room.highlight && !room.tokens[room.highlight.tokenId]) room.highlight = null;
    await this.commit(room);
    this.sendUndo(room);
    return entry.label;
  }

  /** Tells the DM's devices what they can undo. */
  private sendUndo(room: StoredRoom) {
    const items = this.undoLog.map((e) => ({ label: e.label, at: e.at })).reverse();
    for (const s of this.ctx.getWebSockets()) {
      const { clientId } = s.deserializeAttachment() as Attachment;
      if (room.members[clientId]?.role === 'dm') send(s, { type: 'undo', items });
    }
  }

  // ---------- places ----------

  /** Places saved since the last save (each place is stored under its own key). */
  private changedPlaces = new Set<string>();
  /** The party's sight, worked out again only when something it depends on changes. */
  private lastSight = '';
  private sight: Sight | null = null;

  private partySight(room: StoredRoom): Sight | null {
    if (!room.settings.fog) return null;
    const place = room.places[room.placeId];
    if (!place) return null;
    const party = Object.values(room.tokens).filter((t) => t.kind === 'player' && !t.hidden);
    const viewers: Viewer[] = party.map((t) => ({ x: t.x, y: t.y, darkvision: darkvisionOf(room, t), light: t.light ?? 0 }));
    const carried = Object.values(room.tokens).filter((t) => t.kind !== 'player' && t.light && !t.hidden);
    const key = JSON.stringify([room.placeId, room.placeRev, viewers, carried.map((t) => [t.x, t.y, t.light]), place.doors ?? {}, room.settings.time, room.settings.weather]);
    if (key === this.lastSight && this.sight) return this.sight;
    this.lastSight = key;
    this.sight = sightOf(place, viewers, room.settings.time, room.settings.weather, place.doors, carried);
    // What the party sees now stays explored.
    place.explored ??= {};
    if (markExplored(place.explored, this.sight, viewers, this.sight.range ?? 60)) {
      room.exploredRev = (room.exploredRev ?? 0) + 1;
      this.touchPlace(room, place.id, false);
    }
    return this.sight;
  }
  private removedPlaces = new Set<string>();

  /** Marks a place for saving; `resend` (default) also sends the map to every screen again. */
  private touchPlace(room: StoredRoom, id: string, resend = true) {
    this.changedPlaces.add(id);
    if (resend && id === room.placeId) room.placeRev++;
  }

  /** The party moves to another place; monsters and NPCs stay behind in theirs. */
  /**
   * Travels on the regional map: the whole way, or up to an encounter (stopAt), which is
   * played on a stretch of road made for it; carrying on afterwards goes the rest of the way.
   */
  private travel(room: StoredRoom, trip: PendingTrip, stopAt?: number) {
    if (room.combat) throw new GameError('End the fight before moving on.');
    const pins = room.pins ?? {};
    const tops = Object.values(room.places).filter((p) => !p.parentId && !p.roadside);
    const pinOf = (id: string) => pins[id] ?? defaultPin(Math.max(0, tops.findIndex((p) => p.id === id)));
    const plan = planTrip(trip.seed, milesBetween(pinOf(trip.from), pinOf(rootOf(room, trip.to))), trip.pace, trip.ground, partyLevels(room), trip.encounters);
    const dest = room.places[trip.to];
    if (stopAt !== undefined) {
      const e = plan.encounters[stopAt];
      if (!e || stopAt <= trip.after) throw new GameError('That encounter is not on this trip.');
      if (Object.keys(room.places).length >= MAX_PLACES) throw new GameError(`A campaign can have up to ${MAX_PLACES} places. Delete some first.`);
      const id = newPlaceId(room);
      const made = generateRoadside(trip.seed + stopAt, `On the road to ${dest.name}`, { ...dest.context, level: partyLevel(room) }, e);
      const roadside: StoredPlace = { ...made, id, parentId: null, parentEntranceId: null, roadside: true };
      ensureDoorIds(roadside.features);
      room.places[id] = roundNumbers(roadside);
      this.touchPlace(room, id);
      // Roadside stretches from earlier trips aren't kept.
      for (const p of Object.values(room.places)) if (p.roadside && p.id !== id && p.id !== room.placeId) this.removePlace(room, p.id);
      room.settings.time = e.when === 'night' ? 'night' : 'day';
      this.goTo(room, id);
      room.trip = { ...trip, after: stopAt };
      addLog(room, `On the way to ${dest.name} (day ${e.day}, ${e.when === 'night' ? 'in the night' : `in the ${e.when}`}), the party met ${e.text}.`);
      return;
    }
    const hour = plan.arrive.hour;
    room.settings.time = hour >= 6 && hour < 20 ? 'day' : 'night';
    const left = room.placeId;
    this.goTo(room, trip.to);
    if (room.places[left]?.roadside) this.removePlace(room, left);
    room.trip = null;
    addLog(room, `The party travelled to ${dest.name}: ${tripText(plan)}`);
  }

  /** Forgets a stretch of road made for a fight on the way (nothing else leads there). */
  private removePlace(room: StoredRoom, id: string) {
    if (id === room.placeId || !room.places[id]) return;
    delete room.places[id];
    this.removedPlaces.add(id);
    this.changedPlaces.delete(id);
    if (room.pins?.[id]) delete room.pins[id];
  }

  private goTo(room: StoredRoom, destId: string) {
    if (destId === room.placeId) return;
    this.undoLog = [];
    if (room.combat) throw new GameError('End the fight before moving on.');
    const here = room.places[room.placeId];
    const dest = room.places[destId];
    // Arrive by the way you came: going back out puts you at the door you went in by.
    const door = here.parentId === dest.id ? dest.entrances.find((e) => e.id === here.parentEntranceId) : undefined;
    const at: Point = door ? { x: door.x, y: door.y } : dest.start;
    const party = Object.values(room.tokens).filter((t) => t.kind === 'player');
    here.parked = {
      tokens: Object.fromEntries(Object.values(room.tokens).filter((t) => t.kind !== 'player').map((t) => [t.id, t])),
      areas: room.areas,
    };
    room.tokens = { ...(dest.parked?.tokens ?? {}) };
    room.areas = dest.parked?.areas ?? [];
    delete dest.parked;
    room.placeId = dest.id;
    room.board = { ...dest.size };
    room.highlight = null;
    for (const t of party) {
      const spot = freeSpotNear(at, Object.values(room.tokens), room.board, (p) => crossesWall(dest, at, p));
      Object.assign(t, spot);
      room.tokens[t.id] = t;
    }
    room.view = clampToBoard(at, room.board);
    this.touchPlace(room, here.id);
    this.touchPlace(room, dest.id);
    room.placeRev++;
    addLog(room, `The party went to ${dest.name}.`);
    this.growLand(room, party);
  }

  /** Open land grows around where the party goes (and where the DM looks). */
  private growLand(room: StoredRoom, points: Point[]) {
    const place = room.places[room.placeId];
    if (place?.kind !== 'land' || !place.land) return;
    if (!growLand(place, points, 1)) return;
    ensureDoorIds(place.features);
    room.places[place.id] = roundNumbers(place);
    this.touchPlace(room, place.id);
  }

  /** A trap goes off on someone: a saving throw, damage and maybe a condition. */
  private springTrap(room: StoredRoom, place: StoredPlace, trap: Trap, token: Token) {
    const rules = TRAPS[trap.kind];
    trap.sprung = true;
    trap.found = true;
    const r = rollSave(room, token, rules.save);
    const saved = r.total >= rules.saveDc && !r.autoFail;
    const m = rules.damage.match(/(\d+)d(\d+)\s*(\w+)?/);
    const rolls = m ? Array.from({ length: Number(m[1]) }, () => randomInt(Number(m[2]))) : [];
    const full = rolls.reduce((a, b) => a + b, 0);
    const amount = saved ? (rules.half ? Math.floor(full / 2) : 0) : full;
    const dealt = amount > 0 ? this.damage(room, token, amount, m?.[3] ?? '', false) : { dealt: 0, note: '' };
    if (!saved && rules.condition) addCondition(token, rules.condition);
    this.recordRoll(room, {
      id: crypto.randomUUID(), byId: 'trap', byName: rules.name,
      label: `${rules.name}! ${rules.text} (DC ${rules.saveDc} ${rules.save.toUpperCase()} save)`,
      groups: rolls.length ? [{ sides: Number(m![2]), rolls, kept: rolls, total: full }] : [],
      modifier: 0, total: full, at: Date.now(),
      outcomes: [{ target: token.name, result: saved ? 'saved' : 'failed', damage: dealt.dealt, note: [`rolled ${r.total}`, !saved && rules.condition ? rules.condition : '', dealt.note].filter(Boolean).join(', ') }],
    });
    this.notify(room, `${token.name} set off a trap: ${rules.text}`);
    this.touchPlace(room, place.id, false);
  }

  /** An instant area is marked done and taken off the map a few seconds later (after its flare). */
  private clearAreaSoon(room: StoredRoom, area: Area) {
    area.done = Date.now();
    setTimeout(() => {
      if (this.room !== room || !room.areas.some((a) => a.id === area.id)) return;
      room.areas = room.areas.filter((a) => a.id !== area.id);
      this.commit(room).catch(() => {});
    }, AREA_FLARE_MS);
  }

  /** End of a creature's turn: timed conditions count down; "save ends" effects get a new save. */
  private endOfTurn(room: StoredRoom, t: Token) {
    // Its lasting areas (Grease) run down; instant ones still showing go.
    room.areas = room.areas
      .map((a) => (a.tokenId === t.id && a.rounds !== undefined ? { ...a, rounds: a.rounds - 1 } : a))
      .filter((a) => !(a.rounds !== undefined && a.rounds <= 0) && !a.done);
    // Potion effects run out.
    if (t.buffs?.some((b) => b.rounds !== undefined)) {
      t.buffs = t.buffs.map((b) => (b.rounds !== undefined ? { ...b, rounds: b.rounds - 1 } : b)).filter((b) => b.rounds === undefined || b.rounds > 0);
      if (!t.buffs.length) delete t.buffs;
    }
    tidyTimed(t);
    if (!t.timed) return;
    const keep: TimedEffect[] = [];
    for (const e of t.timed) {
      let ends = false;
      if (e.save) {
        const r = rollSave(room, t, e.save.ability);
        ends = r.total >= e.save.dc && !r.autoFail;
        this.recordRoll(room, {
          id: crypto.randomUUID(), byId: t.ownerId ?? 'dm', byName: t.name,
          label: `${t.name}: ${e.save.ability.toUpperCase()} save against ${e.label} (end of turn, DC ${e.save.dc})`,
          groups: [], modifier: 0, total: r.total, at: Date.now(),
          outcomes: [{ target: t.name, result: ends ? 'saved' : 'failed', damage: 0, note: ends ? `no longer ${e.condition}` : `still ${e.condition}` }],
        });
      }
      if (!ends && e.rounds !== undefined) {
        e.rounds -= 1;
        ends = e.rounds <= 0;
      }
      if (ends) t.conditions = (t.conditions ?? []).filter((c) => c !== e.condition);
      else keep.push(e);
    }
    t.timed = keep.length ? keep : undefined;
    if (!t.timed) delete t.timed;
  }

  /** Passive Perception: walking by, a character may notice a trap or a secret door close by. */
  private notice(room: StoredRoom, token: Token) {
    const c = token.characterId ? room.characters[token.characterId] : undefined;
    const passive = c?.summary.passivePerception ?? 10 + checkBonus(room, token, 'perception', 'wis');
    this.discover(room, token, passive, 2);
  }

  /** Finds hidden traps and secret doors within `reach` units whose DC the check meets. */
  private discover(room: StoredRoom, token: Token, total: number, reach: number): string[] {
    const place = room.places[room.placeId];
    const found: string[] = [];
    for (const trap of place.traps ?? []) {
      if (trap.found || dist(token, trap) > reach + trap.r || total < TRAPS[trap.kind].findDc) continue;
      trap.found = true;
      found.push(`a ${TRAPS[trap.kind].name.toLowerCase()}`);
      this.touchPlace(room, place.id, false);
    }
    for (const door of place.features) {
      if (door.t !== 'door' || !isHiddenDoor(place.doors, door) || dist(token, door) > reach + door.w / 2 || total < SECRET_DOOR_DC) continue;
      place.doors = { ...(place.doors ?? {}), [door.id!]: { ...(place.doors?.[door.id!] ?? {}), secret: true, found: true } };
      found.push('a secret door');
      this.touchPlace(room, place.id); // the players' map changes: the wall has a door in it
    }
    if (found.length) this.notify(room, `${token.name} notices ${found.join(' and ')}.`);
    return found;
  }

  private notifyRole(room: StoredRoom, role: Member['role'], text: string) {
    for (const s of this.ctx.getWebSockets()) {
      const { clientId } = s.deserializeAttachment() as Attachment;
      if (room.members[clientId]?.role === role) send(s, { type: 'notice', text });
    }
  }

  // ---------- helpers ----------

  private async load(): Promise<StoredRoom | null> {
    if (this.room === undefined) {
      const stored = await this.ctx.storage.get<StoredRoom>('room');
      if (stored) {
        const places = await this.ctx.storage.list<StoredPlace>({ prefix: 'place:' });
        stored.places = Object.fromEntries([...places.values()].map((p) => [p.id, p]));
        const before = new Set(Object.keys(stored.places));
        this.room = withDefaults(stored);
        // Places made by the migration of an older game still need saving.
        for (const id of Object.keys(this.room.places)) if (!before.has(id)) this.changedPlaces.add(id);
      } else this.room = null;
    }
    return this.room;
  }

  private async save() {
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

  /** A whole new world was loaded (campaign opened, save point restored...): every place is saved again. */
  private replacedWorld(room: StoredRoom, oldIds: string[]) {
    this.undoLog = [];
    this.sendUndo(room);
    for (const id of oldIds) if (!room.places[id]) this.removedPlaces.add(id);
    for (const id of Object.keys(room.places)) this.changedPlaces.add(id);
  }

  /** Saves the game (and its campaign) and sends the new state to everyone. */
  private async commit(room: StoredRoom, except?: WebSocket): Promise<null> {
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

  /** Damage plus what follows from it: concentration saves, and death save failures at 0 HP. */
  private damage(room: StoredRoom, t: Token, amount: number, type: string, crit: boolean) {
    const c = t.characterId ? room.characters[t.characterId] : undefined;
    const wasDown = (c?.hp.current ?? t.stats?.hp.current ?? 1) <= 0;
    const dealt = applyDamage(room, t, amount, type);
    const notes = [dealt.note];
    if (wasDown && dealt.dealt > 0) t.conditions = (t.conditions ?? []).filter((x) => x !== 'stable');
    if (wasDown && c && dealt.dealt > 0) {
      c.deathSaves.failures = Math.min(3, c.deathSaves.failures + (crit ? 2 : 1));
      notes.push(`death save failure${crit ? 's' : ''}`);
      if (c.deathSaves.failures >= 3) addCondition(t, 'dead');
    }
    if (t.concentration && dealt.dealt > 0) {
      const hp = hpOf(room, t);
      const dc = Math.min(30, Math.max(10, Math.floor(dealt.dealt / 2)));
      const r = rollSave(room, t, 'con');
      if ((hp && hp.current <= 0) || r.autoFail || r.total < dc) {
        notes.push(`lost concentration on ${t.concentration.spell}`);
        endConcentration(room, t);
      } else notes.push(`kept concentration (${r.total} vs DC ${dc})`);
    }
    return { dealt: dealt.dealt, note: notes.filter(Boolean).join(', ') };
  }

  private concentrate(room: StoredRoom, t: Token, spell: string, areaId?: string, conditions?: { tokenId: string; condition: string }[]) {
    if (t.concentration) endConcentration(room, t);
    t.concentration = { spell, ...(areaId ? { areaId } : {}), ...(conditions?.length ? { conditions } : {}) };
  }

  /** Someone left an enemy's reach without Disengaging: tell whoever controls the enemy. */
  private opportunityAlerts(room: StoredRoom, mover: Token, to: Point) {
    const reachUnits = 1 + 0.9; // 5 ft reach, edge to edge
    for (const other of Object.values(room.tokens)) {
      if (other.id === mover.id || other.left || hasCondition(other, 'unconscious', 'dead', 'incapacitated', 'paralyzed', 'stunned')) continue;
      const enemies = (mover.kind === 'player') !== (other.kind === 'player') && other.kind !== 'npc' && mover.kind !== 'npc';
      if (!enemies || room.combat?.used[other.id]?.reaction) continue;
      if (dist(other, mover) <= reachUnits && dist(other, to) > reachUnits) {
        const text = `${mover.name} left ${other.name}'s reach: ${other.name} can make an opportunity attack (uses its reaction).`;
        const controllers = other.ownerId ? [other.ownerId] : Object.values(room.members).filter((m) => m.role === 'dm').map((m) => m.id);
        for (const s of this.ctx.getWebSockets()) {
          const { clientId } = s.deserializeAttachment() as Attachment;
          if (controllers.includes(clientId)) send(s, { type: 'notice', text });
        }
      }
    }
  }

  /** Keeps a roll in the game's roll history and shows it on every screen. */
  private recordRoll(room: StoredRoom, roll: DiceRoll, initiativeEntry?: { init: number | null }): DiceRoll {
    if (initiativeEntry) initiativeEntry.init = roll.total;
    room.rolls = [roll, ...room.rolls].slice(0, 20);
    for (const s of this.ctx.getWebSockets()) {
      const { clientId } = s.deserializeAttachment() as Attachment;
      if (room.members[clientId]) send(s, { type: 'dice', roll });
    }
    return roll;
  }

  private notify(room: StoredRoom, text: string) {
    for (const s of this.ctx.getWebSockets()) {
      const { clientId } = s.deserializeAttachment() as Attachment;
      if (room.members[clientId]) send(s, { type: 'notice', text });
    }
  }

  private notifyMember(room: StoredRoom, memberId: string, text: string) {
    for (const s of this.ctx.getWebSockets(memberId)) if (room.members[memberId]) send(s, { type: 'notice', text });
  }

  /** A handout's picture, for /api/rooms/:code/images/:id. */
  async image(id: string): Promise<string | null> {
    const room = await this.load();
    if (!room?.campaign || !room.handouts?.some((h) => h.image === id)) return null;
    return this.campaignStub(room.campaign.key).getImage(id);
  }

  private campaignStub(key: string) {
    return this.env.CAMPAIGN.get(this.env.CAMPAIGN.idFromName(key));
  }

  private dmIndex(clientId: string) {
    return this.env.DM_INDEX.get(this.env.DM_INDEX.idFromName(`dm:${clientId}`));
  }

  private async createCampaign(name: string, world: World): Promise<CampaignSummary> {
    for (let attempt = 0; attempt < 10; attempt++) {
      const bytes = crypto.getRandomValues(new Uint8Array(KEY_LENGTH));
      const key = Array.from(bytes, (b) => KEY_LETTERS[b % KEY_LETTERS.length]).join('');
      const stub = this.campaignStub(key);
      if (await stub.create(key, name, world)) {
        await this.registerForBackups(key);
        return (await stub.summary())!;
      }
    }
    throw new GameError('Could not create a campaign. Please try again.');
  }

  /** Opens a campaign in this game: its world replaces what's on the board. */
  /** Campaigns are backed up every night (see worker/index.ts). */
  private async registerForBackups(key: string) {
    try {
      await this.env.OPS.get(this.env.OPS.idFromName('ops')).register(key);
    } catch (err) {
      console.error('could not register campaign for backups', err);
    }
  }

  private async loadCampaign(room: StoredRoom, key: string) {
    const opened = await this.campaignStub(key).open(room.code);
    if (!opened) throw new GameError('No campaign found with that key.');
    await this.registerForBackups(key);
    room.campaign = { key, name: opened.summary.name };
    const oldIds = Object.keys(room.places);
    applyWorld(room, opened.world);
    this.replacedWorld(room, oldIds);
    if (room.phase === 'playing') {
      seatParty(room);
    }
    await this.commit(room);
  }

  private async scheduleCleanup() {
    await this.ctx.storage.setAlarm(Date.now() + INACTIVE_GAME_TTL_MS);
  }

  private isConnected(clientId: string, except?: WebSocket) {
    return this.ctx
      .getWebSockets(clientId)
      .some((s) => s !== except && s.readyState === WebSocket.OPEN);
  }

  private toMember(m: StoredMember, except?: WebSocket): Member {
    return { ...m, connected: this.isConnected(m.id, except) };
  }

  private state(room: StoredRoom, except?: WebSocket): RoomState {
    return {
      code: room.code,
      members: Object.values(room.members).map((m) => this.toMember(m, except)),
      phase: room.phase,
      campaign: room.campaign && { name: room.campaign.name },
      table: room.table,
      view: room.view,
      board: room.board,
      tokens: Object.values(room.tokens),
      highlight: room.highlight,
      characters: Object.values(room.characters),
      rolls: room.rolls,
      areas: room.areas,
      homebrew: room.homebrew,
      combat: room.combat,
      placeId: room.placeId,
      placeRev: room.placeRev,
      places: [],
      settings: room.settings,
      doors: room.places[room.placeId]?.doors ?? {},
      traps: room.places[room.placeId]?.traps ?? [],
      darkvision: Object.fromEntries(Object.values(room.tokens).flatMap((t) => (t.kind === 'player' && darkvisionOf(room, t) ? [[t.id, darkvisionOf(room, t)]] : []))),
      searched: Object.entries(room.places[room.placeId]?.loot ?? {}).filter(([, l]) => l.searchedBy).map(([k]) => k),
      loot: room.places[room.placeId]?.loot ?? {},
      party: room.party ?? { gold: 0, items: [] },
      xpPending: room.xpPending ?? null,
      deals: Object.fromEntries(Object.entries(room.places[room.placeId]?.shops ?? {}).map(([k, v]) => [k, v.deals ?? {}])),
      sold: Object.fromEntries(Object.entries(room.places[room.placeId]?.shops ?? {}).map(([k, v]) => [k, v.sold ?? {}])),
      moods: shopMoods(room),
      quests: room.quests ?? [],
      talks: Object.values(room.talks ?? {}).filter((t) => t.placeId === room.placeId),
      recap: room.recap ?? null,
      log: (room.log ?? []).slice(-40),
      handouts: room.handouts ?? [],
      showing: (room.showing && room.handouts?.find((h) => h.id === room.showing)) || null,
      messages: (room.messages ?? []).slice(-MAX_MESSAGES_SHOWN),
    };
  }

  /**
   * Sends the latest game state to every connected device (except a closing one).
   * The map of the current place is only sent to devices that don't have this version yet,
   * and players and the Main Screen get it without the DM's secrets.
   */
  private broadcast(room: StoredRoom, except?: WebSocket) {
    const sight = this.partySight(room);
    const forDm = { ...this.state(room, except), places: Object.values(room.places).map(summarize), travel: { pins: room.pins ?? {}, trip: room.trip ?? null } };
    // Players and the Main Screen don't get what's hidden from them (or what the party can't see).
    const base = forPlayers(forDm, room, sight);
    const { parked: _, explored, ...current } = room.places[room.placeId];
    const exploredRev = room.exploredRev ?? 0;
    const cache = new Map<string, string>();
    const message = (dm: boolean, withPlace: boolean, withExplored: boolean, player?: string) => {
      const key = `${dm}-${withPlace}-${withExplored}-${player ?? ''}`;
      if (!cache.has(key)) {
        const state: RoomState = {
          ...(dm ? forDm : base),
          ...(player ? personal(room, player) : {}),
          ...(withPlace ? { place: dm ? current : publicPlace(current) } : {}),
          ...(withExplored ? { explored: explored ?? {} } : {}),
        };
        cache.set(key, JSON.stringify({ type: 'room:state', state } satisfies ServerMessage));
      }
      return cache.get(key)!;
    };
    for (const s of this.ctx.getWebSockets()) {
      if (s === except) continue;
      const att = s.deserializeAttachment() as Attachment;
      const member = room.members[att.clientId];
      if (!member) continue; // only devices that joined see the game
      const withPlace = att.placeRev !== room.placeRev;
      const withExplored = withPlace || att.exploredRev !== exploredRev;
      try {
        s.send(message(member.role === 'dm', withPlace, withExplored, member.role === 'player' ? member.id : undefined));
        if (withPlace || withExplored) s.serializeAttachment({ ...att, placeRev: room.placeRev, exploredRev } satisfies Attachment);
      } catch {
        // socket already closed
      }
    }
  }
}

function send(ws: WebSocket, msg: ServerMessage) {
  try {
    ws.send(JSON.stringify(msg));
  } catch {
    // socket already closed
  }
}

function takenSeats(room: StoredRoom, exceptId: string) {
  return new Set(
    Object.values(room.members)
      .filter((m) => m.role === 'player' && m.id !== exceptId && m.seat)
      .map((m) => m.seat!),
  );
}

function firstFreeSeat(room: StoredRoom, clientId: string): SeatId | null {
  const taken = takenSeats(room, clientId);
  return SEATS.find((s) => !taken.has(s.id))?.id ?? null;
}

function assertSeatFree(room: StoredRoom, seat: SeatId, clientId: string) {
  if (!SEATS.some((s) => s.id === seat)) throw new GameError('Unknown seat.');
  if (takenSeats(room, clientId).has(seat)) throw new GameError('That seat is taken.');
}

// ---------- what players may see ----------

/** The game as players and the Main Screen get it: hidden tokens (and what gives them away) left out. */
/** What only one player sees: the handouts given to their character, and their messages with the DM. */
function personal(room: StoredRoom, memberId: string): Pick<RoomState, 'handouts' | 'messages'> {
  const mine = new Set(Object.values(room.characters).filter((c) => c.ownerId === memberId).map((c) => c.id));
  if (!mine.size) return { handouts: [], messages: [] };
  return {
    handouts: (room.handouts ?? [])
      .filter((h) => Object.keys(h.given).some((id) => mine.has(id)))
      .map((h) => ({ ...h, given: Object.fromEntries(Object.entries(h.given).filter(([id]) => mine.has(id))) })),
    messages: (room.messages ?? []).filter((m) => mine.has(m.characterId)).slice(-MAX_MESSAGES_SHOWN),
  };
}

const MAX_MESSAGES_SHOWN = 100;
const MAX_MESSAGES = 400;
const MAX_HANDOUTS = 100;
/** A picture as a data: URL, made small by the device: at most this long (WebSocket messages stop at 1 MiB). */
const MAX_IMAGE_LENGTH = 700_000;

function forPlayers(full: RoomState, room: StoredRoom, sight: Sight | null): RoomState {
  // What the DM put in containers stays secret until they're searched; so do quests not
  // given yet, how people feel about the characters, and the DM's log.
  const { loot: _, log: __, travel: ___, ...rest } = full;
  const state: RoomState = {
    ...rest,
    handouts: [],
    messages: [],
    quests: full.quests.filter((q) => q.status !== 'secret'),
    talks: full.talks.map((t) => ({ ...t, attitude: {} })),
  };
  // Hidden by the DM, or out of the party's sight.
  const hidden = new Set(Object.values(room.tokens).filter((t) => t.hidden || (sight && t.kind !== 'player' && !sight.sees(t))).map((t) => t.id));
  // Players learn a door is locked by trying it.
  const doors = Object.fromEntries(Object.entries(state.doors).map(([id, d]) => [id, { open: d.open, ...(d.broken ? { broken: true } : {}) }]));
  const traps = (state.traps ?? []).filter((t) => t.found || t.sprung);
  if (!hidden.size) return { ...state, places: [], doors, traps };
  let combat = state.combat;
  if (combat) {
    const current = combat.order[combat.turn]?.tokenId;
    const order = combat.order.filter((o) => !hidden.has(o.tokenId));
    combat = { ...combat, order, turn: order.findIndex((o) => o.tokenId === current) };
  }
  return {
    ...state,
    places: [],
    tokens: state.tokens.filter((t) => !hidden.has(t.id)),
    areas: state.areas.filter((a) => !a.tokenId || !hidden.has(a.tokenId)),
    highlight: state.highlight && hidden.has(state.highlight.tokenId) ? null : state.highlight,
    combat,
    doors,
    traps,
  };
}

const SECRET_DOOR_DC = 15;

/** Dungeons get a few traps (just in front of doors, where people walk) and sometimes a secret door. */
function addSurprises(place: StoredPlace, seed: number) {
  if (place.kind !== 'dungeon' && place.kind !== 'cave') return;
  let state = (seed ^ 0x5bd1e995) >>> 0;
  const rand = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const doors = place.features.filter((f): f is Door => f.t === 'door');
  const kinds: TrapKind[] = place.kind === 'cave' ? ['pit', 'net', 'roof'] : ['pit', 'spiked-pit', 'darts', 'needle', 'net', 'fire', 'roof'];
  const traps: Trap[] = [];
  const spots = place.kind === 'cave' ? (place.encounters ?? []).map((e) => ({ x: e.x + 2, y: e.y })) : doors.map((d) => {
    const side = rand() < 0.5 ? 1 : -1;
    return { x: d.x - Math.sin(d.a) * 1.2 * side, y: d.y + Math.cos(d.a) * 1.2 * side };
  });
  const count = Math.min(spots.length, place.kind === 'cave' ? 1 : 1 + Math.floor(rand() * 3));
  for (let i = 0; i < count; i++) {
    const at = spots.splice(Math.floor(rand() * spots.length), 1)[0];
    const kind = kinds[Math.floor(rand() * kinds.length)];
    traps.push({ id: `t${i}${Math.floor(rand() * 1e6)}`, kind, x: at.x, y: at.y, r: TRAPS[kind].r });
  }
  if (traps.length) place.traps = traps;
  // A secret door: not the first one (usually the way in).
  if (place.kind === 'dungeon' && doors.length > 2 && rand() < 0.5) {
    const d = doors[1 + Math.floor(rand() * (doors.length - 1))];
    d.secret = true;
  }
}

// ---------- undo ----------

/** DM requests that can be undone. */
const UNDOABLE = new Set<string>([
  'token:move', 'token:add', 'token:remove', 'token:hp', 'token:conditions', 'token:exhaustion', 'token:assign',
  'combat:start', 'combat:begin', 'combat:next', 'combat:end', 'combat:use', 'combat:rage', 'combat:concentrate',
  'combat:attack', 'combat:save', 'combat:heal', 'combat:initiative', 'area:add', 'area:remove', 'place:map', 'character:save', 'xp:award',
]);

interface UndoSnapshot {
  tokens: Record<string, Token>;
  characters: Record<string, Character>;
  combat: Combat | null;
  areas: Area[];
  placeId: string;
  place?: { id: string; features: StoredPlace['features']; walls: StoredPlace['walls']; entrances: StoredPlace['entrances'] };
  label: string;
}

interface UndoEntry {
  label: string;
  at: number;
  tokens: Record<string, Token | null>; // what each changed token was before (null: it didn't exist)
  characters: Record<string, Character | null>;
  combat?: Combat | null;
  areas?: Area[];
  place?: UndoSnapshot['place'];
}

/** A short description of a DM action, e.g. "Moved Goblin 2". */
function undoLabel(room: StoredRoom, msg: ClientMessage): string {
  const m = msg as unknown as Record<string, unknown>;
  const name = (id: unknown) => (typeof id === 'string' ? (room.tokens[id]?.name ?? 'a token') : 'a token');
  switch (msg.type) {
    case 'token:move': return `Moved ${name(m.tokenId)}`;
    case 'token:add': return `Added ${cleanName(m.name) || 'a token'}`;
    case 'token:remove': return `Removed ${name(m.tokenId)}`;
    case 'token:hp': return Number(m.change) < 0 ? `Damage to ${name(m.tokenId)}` : `Hit points of ${name(m.tokenId)}`;
    case 'token:conditions': return `Conditions of ${name(m.tokenId)}`;
    case 'token:exhaustion': return `Exhaustion of ${name(m.tokenId)}`;
    case 'token:assign': return `Player of ${name(m.tokenId)}`;
    case 'combat:attack': return `${name(m.attackerId)} attacked ${name(m.targetId)}`;
    case 'combat:save': return `${cleanTitle(m.label) || 'Saving throw'}`;
    case 'combat:heal': return `Healed ${name(m.targetId)}`;
    case 'combat:start': return 'Started a fight';
    case 'combat:begin': return 'Began round 1';
    case 'combat:next': return 'Next turn';
    case 'combat:end': return 'Ended the fight';
    case 'xp:award': return 'Gave experience';
    case 'combat:initiative': return `Initiative of ${name(m.tokenId)}`;
    case 'area:add': return `Placed ${cleanTitle((m.area as { label?: unknown })?.label) || 'an area'}`;
    case 'area:remove': return 'Removed an area';
    case 'place:map': return 'Edited the map';
    case 'character:save': return 'Changed a character';
    default: return 'Change';
  }
}

// ---------- places ----------

const BUILDING_KINDS = ['house', 'inn', 'smithy', 'temple', 'shop', 'farm', 'hall', 'ruin', 'keep', 'mill', 'stable', 'tower'] as const;

function newPlaceId(room: StoredRoom) {
  for (let n = Object.keys(room.places).length + 1; ; n++) if (!room.places[`p${n}`]) return `p${n}`;
}

function sanitizeContext(raw: unknown): PlaceContext {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Partial<PlaceContext>;
  return {
    description: typeof c.description === 'string' ? c.description.slice(0, 500) : '',
    mood: typeof c.mood === 'string' ? c.mood.slice(0, 40) : 'peaceful',
    size: c.size === 'small' || c.size === 'large' ? c.size : 'medium',
    level: Math.round(num(c.level ?? 1, 1, 20)),
  };
}

function sanitizeNpcs(raw: unknown): Npc[] {
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
  return (Array.isArray(raw) ? raw : []).slice(0, 80).map((n, i) => ({
    id: str(n?.id, 40) || `n${Date.now().toString(36)}${i}`,
    name: str(n?.name, 60) || 'Someone',
    role: str(n?.role, 60),
    personality: str(n?.personality, 200),
    look: str(n?.look, 200),
    secret: str(n?.secret, 300),
    ...(typeof n?.entranceId === 'string' ? { entranceId: n.entranceId.slice(0, 40) } : {}),
  }));
}

const clampTo = (n: number, max: number) => Math.min(max + 5, Math.max(-5, n));

/** A hand-edited map from the DM: only well-formed features, with sensible numbers. */
function sanitizeFeatures(raw: unknown, bound: { w: number; h: number }): StoredPlace['features'] {
  const list = Array.isArray(raw) ? raw.slice(0, 40000) : [];
  const n = (v: unknown, max: number) => {
    const x = Number(v);
    if (!Number.isFinite(x)) throw new GameError('The map has a broken number in it.');
    return Math.round(clampTo(x, max) * 100) / 100;
  };
  const size = (v: unknown) => Math.round(num(v, 0.05, 200) * 100) / 100;
  const angle = (v: unknown) => Math.round(num(v ?? 0, -100, 100) * 1000) / 1000;
  const pt = (p: { x: unknown; y: unknown }) => ({ x: n(p?.x, bound.w), y: n(p?.y, bound.h) });
  const pts = (v: unknown, min: number) => {
    if (!Array.isArray(v) || v.length < min || v.length > 4000) throw new GameError('The map has a broken shape in it.');
    return v.map(pt);
  };
  const color = (v: unknown) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : '#888888');
  const text = (v: unknown, max = 60) => (typeof v === 'string' ? v.slice(0, max) : '');
  const one = <T,>(v: unknown, options: readonly T[], fallback: T) => options.find((o) => o === v) ?? fallback;
  const out: StoredPlace['features'] = [];
  for (const f of list as Record<string, unknown>[]) {
    if (!f || typeof f !== 'object') continue;
    const before = out.length;
    switch (f.t) {
      case 'road':
      case 'water':
      case 'fence':
        out.push({ t: f.t, pts: pts(f.pts, 2), ...(f.t === 'fence' ? (f.stone ? { stone: true } : {}) : { w: size(f.w) }) } as StoredPlace['features'][number]);
        break;
      case 'square':
      case 'rock':
        out.push({ t: f.t, poly: pts(f.poly, 3) });
        break;
      case 'field':
        out.push({ t: 'field', poly: pts(f.poly, 3), a: angle(f.a), crop: one(f.crop, ['soil', 'green', 'gold'] as const, 'soil') });
        break;
      case 'puddle':
        out.push({ t: 'puddle', poly: pts(f.poly, 3), kind: one(f.kind, ['water', 'mud', 'blood'] as const, 'water') });
        break;
      case 'floor':
        out.push({ t: 'floor', poly: pts(f.poly, 3), ...(f.room ? { room: text(f.room) } : {}), material: one(f.material, ['wood', 'stone', 'flag', 'earth', 'tile', 'cave'] as const, 'wood') });
        break;
      case 'building': {
        const parts = Array.isArray(f.parts)
          ? (f.parts as Record<string, unknown>[]).slice(0, 12).map((p) => ({ x: n(p?.x, bound.w), y: n(p?.y, bound.h), w: size(p?.w), h: size(p?.h), a: angle(p?.a), ...(p?.round ? { round: true } : {}) }))
          : undefined;
        const bwalls = Array.isArray(f.walls)
          ? (f.walls as unknown[]).slice(0, 600).flatMap((w) => (Array.isArray(w) && w.length === 4 && w.every((v) => Number.isFinite(v)) ? [w.map((v, i) => Math.round(clampTo(Number(v), i % 2 ? bound.h : bound.w) * 100) / 100)] : []))
          : undefined;
        out.push({
          t: 'building',
          poly: pts(f.poly, 3),
          type: one(f.type, BUILDING_KINDS, 'house'),
          roof: one(f.roof, ['wood', 'slate', 'thatch'] as const, 'wood'),
          ...(f.ruined ? { ruined: true } : {}),
          ...(f.label ? { label: text(f.label) } : {}),
          ...(typeof f.id === 'string' ? { id: f.id.slice(0, 20) } : {}),
          ...(parts?.length ? { parts } : {}),
          ...(bwalls ? { walls: bwalls } : {}),
        });
        break;
      }
      case 'bridge':
        out.push({ t: 'bridge', a: pt(f.a as Point), b: pt(f.b as Point), w: size(f.w) });
        break;
      case 'tree':
      case 'column':
      case 'debris':
      case 'tower':
        out.push({ t: f.t, x: n(f.x, bound.w), y: n(f.y, bound.h), r: size(f.r), ...(f.t === 'column' && f.round ? { round: true } : {}) } as StoredPlace['features'][number]);
        break;
      case 'well':
        out.push({ t: 'well', x: n(f.x, bound.w), y: n(f.y, bound.h) });
        break;
      case 'stall':
      case 'rug':
        out.push({ t: f.t, x: n(f.x, bound.w), y: n(f.y, bound.h), w: size(f.w), h: size(f.h), a: angle(f.a), color: color(f.color) });
        break;
      case 'furniture':
        out.push({ t: 'furniture', kind: text(f.kind, 30) || 'table', x: n(f.x, bound.w), y: n(f.y, bound.h), w: size(f.w), h: size(f.h), a: angle(f.a) });
        break;
      case 'stairs':
        out.push({ t: 'stairs', x: n(f.x, bound.w), y: n(f.y, bound.h), w: size(f.w), h: size(f.h), a: angle(f.a) });
        break;
      case 'door':
        out.push({ t: 'door', x: n(f.x, bound.w), y: n(f.y, bound.h), a: angle(f.a), w: size(f.w), ...(typeof f.id === 'string' ? { id: f.id.slice(0, 20) } : {}), ...(f.open ? { open: true } : {}), ...(f.locked ? { locked: true } : {}), ...(f.secret ? { secret: true } : {}) });
        break;
      case 'window':
        out.push({ t: 'window', x: n(f.x, bound.w), y: n(f.y, bound.h), a: angle(f.a), w: size(f.w) });
        break;
      case 'cells':
        if (typeof f.d === 'string' && f.d.length < 400000 && /^[MLZHVQAmlzhvqa0-9.,\- ]*$/.test(f.d)) out.push({ t: 'cells', d: f.d, material: one(f.material, ['wood', 'stone', 'flag', 'earth', 'tile', 'cave'] as const, 'cave') });
        break;
      case 'label':
        out.push({ t: 'label', x: n(f.x, bound.w), y: n(f.y, bound.h), text: text(f.text) });
        break;
    }
    // Things that belong to a building keep saying so.
    if (out.length > before && typeof f.bid === 'string') out[out.length - 1].bid = f.bid.slice(0, 20);
  }
  return out;
}

/** Generated maps have long decimals; two places are plenty (and keep saves small). */
function roundNumbers<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (_k, v) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 100) / 100 : v)));
}

// ---------- tokens ----------

function requireRole(me: StoredMember | undefined, ...roles: StoredMember['role'][]) {
  if (!me || !roles.includes(me.role)) {
    throw new GameError(roles.includes('dm') ? 'Only the Dungeon Master can do that.' : 'Not allowed.');
  }
}

function num(value: unknown, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new GameError('Invalid number.');
  return Math.min(max, Math.max(min, n));
}

function int(value: unknown): number {
  const n = Number(value);
  if (!Number.isInteger(n)) throw new GameError('Invalid position.');
  return n;
}

const AMBIENCES = ['village', 'forest', 'tavern', 'cave', 'night', 'rain', 'storm', 'sea', 'none', 'auto'] as const;
const MUSICS = ['calm', 'mystery', 'tense', 'battle', 'sad', 'off', 'auto'] as const;

function cleanSound(s: SoundSettings): SoundSettings {
  return {
    ...(AMBIENCES.find((a) => a === s.ambience) ? { ambience: s.ambience } : {}),
    ...(MUSICS.find((m) => m === s.music) ? { music: s.music } : {}),
    ...(typeof s.volume === 'number' && Number.isFinite(s.volume) ? { volume: Math.max(0, Math.min(1, s.volume)) } : {}),
    ...(typeof s.dice === 'boolean' ? { dice: s.dice } : {}),
  };
}

/** Changing which campaign is played (or going back in it) is for the main DM, not a co-DM. */
function requireMainDm(me: StoredMember) {
  if (me.coDm) throw new GameError('Only the main Dungeon Master can do that.');
}

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function cleanName(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, MAX_NAME_LENGTH) : '';
}

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : name.trim().slice(0, 2);
  return letters.toUpperCase() || '?';
}

/** The nearest spot to `start` where a token fits. */
function freeSpot(room: StoredRoom, start: Point, exceptId?: string) {
  // Not on the other side of a wall from where it was wanted.
  const place = room.places[room.placeId];
  return freeSpotNear(start, Object.values(room.tokens).filter((t) => t.id !== exceptId), room.board, (p) => crossesWall(place, start, p));
}

function addToken(
  room: StoredRoom,
  t: Pick<Token, 'name' | 'kind' | 'color' | 'ownerId' | 'x' | 'y'>,
): Token {
  const id = `t${room.nextTokenId++}`;
  const token: Token = { id, label: initials(t.name), speedFt: 30, ...t };
  room.tokens[id] = token;
  return token;
}

/**
 * Puts a player's character on the map. No character yet: no token (so nobody without a
 * character rolls initiative, travels or gets attacked). Their character's token is reused
 * if it is already there, even parked or held by another device of theirs.
 */
function ensurePlayerToken(room: StoredRoom, member: StoredMember) {
  const character = Object.values(room.characters).find((c) => c.ownerId === member.id);
  if (!character) {
    // An empty token from an older version of the game goes.
    for (const t of Object.values(room.tokens)) if (t.ownerId === member.id && t.kind === 'player' && !t.characterId) delete room.tokens[t.id];
    return;
  }
  const mine = tokenForCharacter(Object.values(room.tokens), character.id, member.id);
  if (mine) {
    takeToken(room, mine, member);
    if (!mine.characterId) Object.assign(mine, { characterId: character.id, name: character.name, label: initials(character.name), speedFt: character.summary.speedFt });
    return;
  }
  const token = addToken(room, {
    name: character.name,
    kind: 'player',
    color: member.color,
    ownerId: member.id,
    // Join the party where it is (or where the table is looking).
    ...freeSpot(room, partyCentre(room) ?? room.view),
  });
  Object.assign(token, { characterId: character.id, speedFt: character.summary.speedFt });
}

/** A player takes over a token: any other player token of theirs goes, and a parked one comes back. */
function takeToken(room: StoredRoom, token: Token, member: StoredMember) {
  for (const t of Object.values(room.tokens)) {
    if (t.ownerId !== member.id || t.kind !== 'player' || t.id === token.id) continue;
    // Another character's token waits out of sight for the DM; an empty one goes.
    if (t.characterId && room.characters[t.characterId]) Object.assign(t, { ownerId: null, left: true, hidden: true });
    else delete room.tokens[t.id];
    if (room.combat) removeFromCombat(room.combat, t.id);
  }
  Object.assign(token, { ownerId: member.id, color: member.color });
  if (token.left) {
    delete token.left;
    delete token.hidden;
  }
}

/** Someone left or was removed: their character's token is parked out of sight, an empty one goes. */
function parkTokensOf(room: StoredRoom, memberId: string, keepEmpty = false) {
  const { park, remove } = tokensOfLeaver(Object.values(room.tokens), memberId, (id) => !!room.characters[id]);
  for (const id of keepEmpty ? [] : remove) delete room.tokens[id];
  for (const id of keepEmpty ? [...park, ...remove] : park) Object.assign(room.tokens[id], { left: true, hidden: true });
  for (const id of [...park, ...remove]) if (room.combat) removeFromCombat(room.combat, id);
}

/**
 * A new session (or a campaign opened): tokens of players who aren't in this game are parked.
 * Even empty ones are kept (out of sight): they come from a save, and the DM may still want them.
 */
function parkAbsentPlayers(room: StoredRoom) {
  const owners = new Set(Object.values(room.tokens).flatMap((t) => (t.kind === 'player' && t.ownerId && !t.left && room.members[t.ownerId]?.role !== 'player' ? [t.ownerId] : [])));
  for (const id of owners) parkTokensOf(room, id, true);
}

/** Puts every player in the game on the map (those with a character), and parks the absent ones. */
function seatParty(room: StoredRoom) {
  parkAbsentPlayers(room);
  for (const m of Object.values(room.members)) if (m.role === 'player') ensurePlayerToken(room, m);
}

/** Where the party is: the middle of the players' tokens (the living ones). */
function partyCentre(room: StoredRoom): Point | null {
  const party = Object.values(room.tokens).filter((t) => inParty(t) && t.ownerId && room.members[t.ownerId] && !hasCondition(t, 'dead'));
  if (!party.length) return null;
  return { x: party.reduce((a, t) => a + t.x, 0) / party.length, y: party.reduce((a, t) => a + t.y, 0) / party.length };
}

/** Keeps the token of a character in step with it: name, initials, speed. */
function syncCharacterToken(room: StoredRoom, c: Character) {
  // A player who just made their character (during the game) joins the party now.
  const owner = c.ownerId ? room.members[c.ownerId] : undefined;
  if (owner?.role === 'player' && room.phase === 'playing') ensurePlayerToken(room, owner);
  const token = Object.values(room.tokens).find((t) => t.characterId === c.id) ?? (c.ownerId ? tokenForCharacter(Object.values(room.tokens), c.id, c.ownerId) : undefined);
  if (!token) return;
  Object.assign(token, { characterId: c.id, name: c.name, label: initials(c.name), speedFt: c.summary.speedFt });
}

const DICE = new Set([2, 4, 6, 8, 10, 12, 20, 100]);

function rollDice(req: { label?: unknown; groups?: unknown; modifier?: unknown }, me: StoredMember, rolledDice?: number[][]): DiceRoll {
  const groups = Array.isArray(req.groups) ? req.groups.slice(0, 10) : [];
  if (!groups.length) throw new GameError('Nothing to roll.');
  const modifier = Math.round(num(req.modifier ?? 0, -50, 50));
  const rolled = groups.map((g, gi) => {
      const count = Math.round(num(g?.count, 1, 20));
      const sides = Number(g?.sides);
      if (!DICE.has(sides)) throw new GameError('Unknown die.');
      const drop = Math.round(num(g?.dropLowest ?? 0, 0, count - 1));
      const rolls = Array.from({ length: count }, (_, i) => rolledDice?.[gi]?.[i] ?? randomInt(sides));
      const sorted = rolls.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
      const dropped = new Set(sorted.slice(0, drop).map((x) => x.i));
      const kept = rolls.filter((_, i) => !dropped.has(i));
      return { sides, rolls, kept, total: kept.reduce((a, b) => a + b, 0) };
  });
  return {
    id: crypto.randomUUID(),
    byId: me.id,
    byName: me.name,
    label: cleanTitle(req.label) || 'Roll',
    at: Date.now(),
    groups: rolled,
    modifier,
    total: rolled.reduce((a, g) => a + g.total, 0) + modifier,
  };
}

/** A fair random number from 1 to `sides`. */
function randomInt(sides: number) {
  const limit = Math.floor(0x100000000 / sides) * sides;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf);
  while (buf[0] >= limit);
  return (buf[0] % sides) + 1;
}

/** Checks a character sent by a device, keeping only known fields with sensible values. */
function sanitizeCharacter(raw: unknown): Character {
  const c = raw as Character;
  if (!c || typeof c !== 'object') throw new GameError('Invalid character.');
  if (JSON.stringify(c).length > 100_000) throw new GameError('This character is too large to save.');
  const str = (v: unknown, max = 60) => (typeof v === 'string' ? v.slice(0, max) : '');
  const strs = (v: unknown, max = 100) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, max).map((x) => x.slice(0, 80)) : []);
  const n = (v: unknown, min: number, max: number, dflt = min) => (Number.isFinite(Number(v)) ? Math.min(max, Math.max(min, Math.round(Number(v)))) : dflt);
  const name = str(c.name).trim();
  if (!name) throw new GameError('Your character needs a name.');
  const abilities = {} as Character['abilities'];
  for (const a of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) abilities[a] = n(c.abilities?.[a], 1, 30, 10);
  const maxHp = n(c.hp?.max, 1, 999, 1);
  return {
    id: str(c.id, 40),
    ownerId: null,
    name,
    level: n(c.level, 1, 20, 1),
    classIndex: str(c.classIndex),
    subclassIndex: c.subclassIndex ? str(c.subclassIndex) : null,
    ...(Array.isArray(c.multiclass) && c.multiclass.length
      ? {
          multiclass: c.multiclass.slice(0, 11).map((m) => ({ classIndex: str(m?.classIndex), subclassIndex: m?.subclassIndex ? str(m.subclassIndex) : null, level: n(m?.level, 1, 19, 1) })).filter((m) => m.classIndex),
        }
      : {}),
    speciesIndex: str(c.speciesIndex),
    subspeciesIndex: c.subspeciesIndex ? str(c.subspeciesIndex) : null,
    backgroundIndex: str(c.backgroundIndex),
    alignment: str(c.alignment),
    abilities,
    abilityMethod: (['roll', 'array', 'pointbuy', 'manual'] as const).includes(c.abilityMethod) ? c.abilityMethod : 'manual',
    skills: strs(c.skills, 30),
    languages: strs(c.languages, 30),
    feats: strs(c.feats, 30),
    items: (Array.isArray(c.items) ? c.items : []).slice(0, 200).map((i) => cleanItem(i)),
    gold: Number.isFinite(Number(c.gold)) ? Math.min(10_000_000, Math.max(0, roundGp(Number(c.gold)))) : 0,
    cantrips: strs(c.cantrips, 40),
    spells: strs(c.spells, 100),
    hp: { max: maxHp, current: n(c.hp?.current, -999, 999, maxHp), temp: n(c.hp?.temp, 0, 999, 0) },
    xp: n(c.xp, 0, 10_000_000, 0),
    inspiration: !!c.inspiration,
    hitDiceSpent: n(c.hitDiceSpent, 0, 20, 0),
    deathSaves: { successes: n(c.deathSaves?.successes, 0, 3, 0), failures: n(c.deathSaves?.failures, 0, 3, 0) },
    autoUsed: Object.fromEntries(
      Object.entries(c.autoUsed && typeof c.autoUsed === 'object' ? c.autoUsed : {})
        .slice(0, 40)
        .map(([k, v]) => [str(k, 40), n(v, 0, 500, 0)]),
    ),
    choices: sanitizeChoices(c.choices),
    customFeatures: (Array.isArray(c.customFeatures) ? c.customFeatures : []).slice(0, 40).map((f) => ({
      name: str(f?.name, 80) || 'Feature',
      description: str(f?.description, 4000),
    })),
    trackers: (Array.isArray(c.trackers) ? c.trackers : []).slice(0, 30).map((t) => ({
      name: str(t?.name, 60) || 'Feature',
      max: n(t?.max, 1, 99, 1),
      used: n(t?.used, 0, 99, 0),
    })),
    spellSlotsUsed: Array.from({ length: 9 }, (_, i) => n(c.spellSlotsUsed?.[i], 0, 9, 0)),
    overrides: {
      ...(c.overrides?.ac !== undefined ? { ac: n(c.overrides.ac, 0, 40) } : {}),
      ...(c.overrides?.speed !== undefined ? { speed: n(c.overrides.speed, 0, 300) } : {}),
    },
    details: {
      appearance: str(c.details?.appearance, 2000),
      personality: str(c.details?.personality, 2000),
      ideals: str(c.details?.ideals, 2000),
      bonds: str(c.details?.bonds, 2000),
      flaws: str(c.details?.flaws, 2000),
      backstory: str(c.details?.backstory, 10000),
    },
    summary: {
      saves: Object.fromEntries(ABILITY_KEYS.map((a) => [a, n(c.summary?.saves?.[a], -10, 30, 0)])) as Record<(typeof ABILITY_KEYS)[number], number>,
      resistances: (Array.isArray(c.summary?.resistances) ? c.summary.resistances : []).filter((r) => typeof r === 'string').slice(0, 15).map((r) => r.slice(0, 20)),
      ac: n(c.summary?.ac, 0, 40, 10),
      speedFt: n(c.summary?.speedFt, 0, 300, 30),
      initiative: n(c.summary?.initiative, -10, 30, 0),
      passivePerception: n(c.summary?.passivePerception, 0, 40, 10),
      classLine: str(c.summary?.classLine, 120),
      darkvision: n(c.summary?.darkvision, 0, 300, 0),
      ...(c.summary?.skills ? { skills: cleanSkills(c.summary.skills) } : {}),
      ...(c.summary?.prof ? { prof: n(c.summary.prof, 2, 6, 2) } : {}),
      ...(c.summary?.load ? { load: { carried: n(c.summary.load.carried, 0, 100_000, 0), str: n(c.summary.load.str, 1, 30, 10), size: str(c.summary.load.size, 12) || 'Medium' } } : {}),
      ...(Array.isArray(c.summary?.slots) ? { slots: Array.from({ length: 9 }, (_, i) => n(c.summary?.slots?.[i], 0, 9, 0)) } : {}),
      ...(c.summary?.mods ? { mods: Object.fromEntries(ABILITY_KEYS.map((a) => [a, n(c.summary?.mods?.[a], -10, 15, 0)])) as Record<(typeof ABILITY_KEYS)[number], number> } : {}),
    },
    createdWith: c.createdWith === 'manual' ? 'manual' : 'builder',
    updatedAt: 0,
  };
}

function requireCampaign(room: StoredRoom) {
  if (!room.campaign) throw new GameError('No campaign is loaded.');
  return room.campaign;
}

function cleanTitle(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, 60) : '';
}

function cleanKey(value: unknown): string {
  const key = typeof value === 'string' ? value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
  if (key.length !== KEY_LENGTH) throw new GameError('A campaign key has 10 letters and numbers.');
  return key;
}

/** Checks an uploaded backup file before importing it. */
function parseExport(data: unknown): CampaignExport {
  const d = data as CampaignExport;
  const validWorld = (w: World) =>
    w && typeof w === 'object' && migrateWorld(w) && w.board && Number.isFinite(w.board.w) && Number.isFinite(w.board.h) &&
    w.board.w > 0 && w.board.w <= 2000 && w.board.h > 0 && w.board.h <= 2000 &&
    w.tokens && typeof w.tokens === 'object' && w.view && Number.isFinite(w.view.x) && Number.isFinite(w.view.y) &&
    Number.isInteger(w.nextTokenId);
  if (!d || d.format !== 'dnd-campaign' || (d.version !== 1 && d.version !== 2) || !validWorld(d.world)) {
    throw new GameError('This file is not a campaign backup from this app.');
  }
  // Version 2 files keep each place once; put the places back into each save point.
  const versions = d.placeVersions && typeof d.placeVersions === 'object' ? d.placeVersions : {};
  const full = (w: World | SnapshotWorld): World => {
    if (!('placeRefs' in w) || !w.placeRefs) return w as World;
    const { placeRefs, ...rest } = w;
    const places = Object.fromEntries(Object.entries(placeRefs).flatMap(([id, hash]) => (versions[hash] ? [[id, versions[hash]]] : [])));
    return { ...rest, places } as World;
  };
  for (const p of [d.world, ...(Array.isArray(d.snapshots) ? d.snapshots.map((x) => x?.world) : [])]) {
    if (p && typeof p === 'object' && 'places' in p && p.places) for (const place of Object.values(p.places)) checkPlace(place);
  }
  return {
    ...d,
    version: 1,
    placeVersions: undefined,
    name: cleanTitle(d.name) || 'Imported campaign',
    snapshots: Array.isArray(d.snapshots) ? d.snapshots.filter((s) => s?.info && s.world).map((s) => ({ ...s, world: full(s.world) })).filter((s) => validWorld(s.world as World)).slice(0, 200) : [],
  };
}

/** A place from an uploaded file: just enough checking that it can't break the game. */
function checkPlace(p: StoredPlace) {
  const ok =
    p && typeof p.id === 'string' && typeof p.name === 'string' && p.size && Number.isFinite(p.size.w) && Number.isFinite(p.size.h) &&
    p.size.w > 0 && p.size.w <= 2000 && p.size.h > 0 && p.size.h <= 2000 &&
    Array.isArray(p.features) && Array.isArray(p.walls) && Array.isArray(p.entrances) && Array.isArray(p.npcs) && p.start && p.context;
  if (!ok) throw new GameError('This backup has a damaged map in it.');
  if (p.land) {
    const strs = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'string');
    if (!strs(p.land.chunks) || !strs(p.land.roads) || !strs(p.land.villages)) delete p.land;
  }
  if (p.traps !== undefined) {
    p.traps = (Array.isArray(p.traps) ? p.traps : [])
      .filter((t) => t && typeof t.id === 'string' && TRAP_KINDS.includes(t.kind) && Number.isFinite(t.x) && Number.isFinite(t.y))
      .slice(0, 200)
      .map((t) => ({ id: t.id.slice(0, 20), kind: t.kind, x: t.x, y: t.y, r: TRAPS[t.kind].r, ...(t.found ? { found: true } : {}), ...(t.disarmed ? { disarmed: true } : {}), ...(t.sprung ? { sprung: true } : {}) }));
  }
}

const ABILITY_KEYS = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;

/** Keeps only well-formed rule choices (see CharacterChoices). */
function sanitizeChoices(raw: unknown): Character['choices'] {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Character['choices'];
  const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 60) : undefined);
  const strs = (v: unknown, max: number) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, max).map((x) => x.slice(0, 60)) : undefined);
  const ability = (v: unknown) => (ABILITY_KEYS as readonly string[]).includes(v as string) ? (v as (typeof ABILITY_KEYS)[number]) : undefined;
  const out: Character['choices'] = {};
  if (str(c.fightingStyle)) out.fightingStyle = str(c.fightingStyle);
  if (strs(c.expertise, 12)) out.expertise = strs(c.expertise, 12);
  if (str(c.speciesSkill)) out.speciesSkill = str(c.speciesSkill);
  if (str(c.originFeat)) out.originFeat = str(c.originFeat);
  if (strs(c.skilled, 3)) out.skilled = strs(c.skilled, 3);
  if (ability(c.lineageAbility)) out.lineageAbility = ability(c.lineageAbility);
  if (str(c.size)) out.size = str(c.size);
  if (Array.isArray(c.magicInitiate)) {
    out.magicInitiate = c.magicInitiate.slice(0, 3).map((m) => ({
      list: str(m?.list) ?? 'wizard',
      ability: ability(m?.ability) ?? 'int',
      cantrips: strs(m?.cantrips, 2) ?? [],
      spell: str(m?.spell) ?? '',
    }));
  }
  if (Array.isArray(c.levelUps)) {
    out.levelUps = c.levelUps.slice(0, 20).map((l) => ({
      level: Math.min(20, Math.max(2, Math.round(Number(l?.level) || 2))),
      hp: Math.min(30, Math.max(0, Math.round(Number(l?.hp) || 0))),
      ...(l?.asi ? { asi: Object.fromEntries(Object.entries(l.asi).filter(([k]) => ability(k)).map(([k, v]) => [k, Math.min(2, Math.max(0, Math.round(Number(v) || 0)))])) } : {}),
      ...(str(l?.feat) ? { feat: str(l?.feat) } : {}),
    }));
  }
  return out;
}

/** Keeps only known fields with the right types (the rule limits are checked by checkHomebrew). */
function sanitizeHomebrew(kind: HomebrewKind, raw: unknown): Record<string, unknown> {
  const e = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (JSON.stringify(e).length > 30_000) throw new GameError('This is too large to save.');
  const str = (v: unknown, max = 60) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const n = (v: unknown, min: number, max: number, d = min) => (Number.isFinite(Number(v)) ? Math.min(max, Math.max(min, Math.round(Number(v)))) : d);
  const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
  const ability = (v: unknown) => oneOf(v, ABILITY_KEYS, 'str');
  const texts = (v: unknown, max: number) =>
    (Array.isArray(v) ? v : []).slice(0, max).map((t) => ({ name: str(t?.name, 80) || 'Trait', description: str(t?.description, 3000) }));
  const base = { id: str(e.id, 40), name: str(e.name), by: '', byId: '' };
  if (kind === 'species') {
    return {
      ...base,
      size: oneOf(e.size, ['Small', 'Medium'] as const, 'Medium'),
      speed: n(e.speed, 0, 100, 30),
      darkvision: n(e.darkvision, 0, 200, 0),
      resistances: (Array.isArray(e.resistances) ? e.resistances : []).filter((r: unknown) => DAMAGE_TYPES.includes(r as string)).slice(0, 5),
      traits: texts(e.traits, 10),
    };
  }
  if (kind === 'classes') {
    return {
      ...base,
      hitDie: n(e.hitDie, 4, 20, 8),
      primary: ability(e.primary),
      saves: (Array.isArray(e.saves) ? e.saves : []).slice(0, 2).map(ability),
      skillCount: n(e.skillCount, 0, 10, 2),
      skills: (Array.isArray(e.skills) ? e.skills : []).filter((s: unknown) => typeof s === 'string').slice(0, 18).map((s: string) => s.slice(0, 40)),
      armor: (Array.isArray(e.armor) ? e.armor : []).filter((a: unknown) => ['Light', 'Medium', 'Heavy', 'Shields'].includes(a as string)),
      weapons: (Array.isArray(e.weapons) ? e.weapons : []).filter((w: unknown) => ['Simple', 'Martial'].includes(w as string)),
      caster: oneOf(e.caster, ['none', 'full', 'half', 'pact'] as const, 'none'),
      spellAbility: ability(e.spellAbility ?? 'int'),
      spellList: str(e.spellList, 40) || 'wizard',
      features: (Array.isArray(e.features) ? e.features : []).slice(0, 60).map((f: { level?: unknown; name?: unknown; description?: unknown }) => ({
        level: n(f?.level, 1, 20, 1),
        name: str(f?.name, 80) || 'Feature',
        description: str(f?.description, 3000),
      })),
      subclasses: (Array.isArray(e.subclasses) ? e.subclasses : []).filter((s: unknown) => typeof s === 'string').slice(0, 6).map((s: string) => s.slice(0, 60)),
    };
  }
  if (kind === 'spells') {
    const shapes = ['sphere', 'cone', 'cube', 'cylinder', 'emanation', 'line'] as const;
    return {
      ...base,
      level: n(e.level, 0, 9, 0),
      school: oneOf(e.school, SCHOOLS, 'Evocation'),
      classes: (Array.isArray(e.classes) ? e.classes : []).filter((c: unknown) => typeof c === 'string').slice(0, 20).map((c: string) => c.slice(0, 40)),
      castingTime: str(e.castingTime, 40) || 'Action',
      rangeFt: n(e.rangeFt, 0, 10_000, 60),
      duration: str(e.duration, 40) || 'Instantaneous',
      concentration: !!e.concentration,
      ritual: !!e.ritual,
      damage: str(e.damage, 30),
      save: e.save ? ability(e.save) : '',
      attack: oneOf(e.attack, ['', 'melee', 'ranged'] as const, ''),
      area: e.area ? { shape: oneOf(e.area.shape, shapes, 'sphere'), size: n(e.area.size, 0, 1000, 20) } : null,
      description: str(e.description, 4000),
    };
  }
  const kinds = ['weapon', 'armor', 'shield', 'gear'] as const;
  const itemKind = oneOf(e.kind, kinds, 'gear');
  return {
    ...base,
    kind: itemKind,
    description: str(e.description, 2000),
    ...(itemKind === 'weapon'
      ? {
          weapon: {
            category: oneOf(e.weapon?.category, ['simple', 'martial'] as const, 'simple'),
            damage: str(e.weapon?.damage, 10),
            type: oneOf(e.weapon?.type, DAMAGE_TYPES, 'Slashing'),
            properties: (Array.isArray(e.weapon?.properties) ? e.weapon.properties : []).filter((p: unknown) => WEAPON_PROPERTIES.includes(p as string)),
            ranged: !!e.weapon?.ranged,
            ...(e.weapon?.normal ? { normal: n(e.weapon.normal, 5, 600, 80) } : {}),
            ...(e.weapon?.long ? { long: n(e.weapon.long, 5, 1000, 320) } : {}),
          },
        }
      : {}),
    ...(itemKind === 'armor' ? { armor: { category: oneOf(e.armor?.category, ['light', 'medium', 'heavy'] as const, 'light'), base: n(e.armor?.base, 0, 30, 11) } } : {}),
  };
}

// ---------- combat helpers ----------

/** Darkvision by species, for characters saved before it was worked out with them. */
const SPECIES_DARKVISION: Record<string, number> = { dragonborn: 60, dwarf: 120, elf: 60, gnome: 60, orc: 120, tiefling: 60 };

/** The cover `target` has against something coming from `from`. */
function coverOf(room: StoredRoom, from: Point, target: Token, except: string[]): Cover {
  const place = room.places[room.placeId];
  const others = Object.values(room.tokens)
    .filter((t) => t.id !== target.id && !except.includes(t.id))
    .map((t) => ({ id: t.id, x: t.x, y: t.y, name: t.name }));
  return coverBetween(place, place?.doors, from, target, others);
}

function darkvisionOf(room: StoredRoom, t: Token) {
  const c = t.characterId ? room.characters[t.characterId] : undefined;
  if (!c) return 0;
  return c.summary.darkvision ?? SPECIES_DARKVISION[c.speciesIndex] ?? 0;
}

function speedOf(room: StoredRoom, t: Token) {
  const c = t.characterId ? room.characters[t.characterId] : undefined;
  const load = loadOf(room, t);
  const base = (c?.summary.speedFt ?? t.speedFt ?? 30) + (t.buffs ?? []).reduce((a, b) => a + (b.speed ?? 0), 0) - load.minus;
  const speed = Math.max(0, Math.floor((t.buffs ?? []).reduce((a, b) => a * (b.speedTimes ?? 1), base)));
  return load.speed === null ? speed : Math.min(speed, load.speed);
}

/** What a character's load does under the table's encumbrance rule. */
function loadOf(room: StoredRoom, t: Token) {
  const c = t.characterId ? room.characters[t.characterId] : undefined;
  const l = c?.summary.load;
  return l ? encumbrance(room.settings?.house?.encumbrance, l.carried, l.str, l.size) : encumbrance('off', 0, 10);
}

/** The table's house rules, with the official rules for anything not set. */
function house(room: StoredRoom) {
  return { ...HOUSE_DEFAULTS, ...(room.settings?.house ?? {}) };
}

function cleanHouse(h: Record<string, unknown>) {
  return {
    encumbrance: (['off', 'capacity', 'variant'] as const).find((x) => x === h.encumbrance) ?? 'off',
    flanking: !!h.flanking,
    crits: h.crits === 'max' ? ('max' as const) : ('double' as const),
  };
}

/** A caster's spell save DC (characters: from their sheet; monsters: 8 + proficiency + their best mental ability). */
function spellDcOf(room: StoredRoom, t: Token): number {
  const c = t.characterId ? room.characters[t.characterId] : undefined;
  const mods = c?.summary.mods ?? t.stats?.mods;
  const best = Math.max(mods?.int ?? 0, mods?.wis ?? 0, mods?.cha ?? 0);
  return 8 + profOf(room, t) + best;
}

/** Rolls the dice its spells add (Bless +1d4, Bane −1d4) to an attack roll or a save. */
function buffRoll(t: Token, what: 'attack' | 'save'): { total: number; notes: string[] } {
  let total = 0;
  const notes: string[] = [];
  for (const b of t.buffs ?? []) {
    const dice = b[what];
    if (!dice) continue;
    const v = rollBuffDice(dice, randomInt);
    total += v;
    notes.push(`${b.spell} ${v >= 0 ? '+' : ''}${v}`);
  }
  return { total, notes };
}

function acOf(room: StoredRoom, t: Token) {
  const c = t.characterId ? room.characters[t.characterId] : undefined;
  return (c?.summary.ac ?? t.stats?.ac ?? 10) + (t.shielded ? 5 : 0) + (t.buffs ?? []).reduce((a, b) => a + (b.ac ?? 0), 0);
}

function saveOf(room: StoredRoom, t: Token, ability: (typeof ABILITY_KEYS)[number]) {
  const c = t.characterId ? room.characters[t.characterId] : undefined;
  return c?.summary.saves?.[ability] ?? t.stats?.saves?.[ability] ?? 0;
}

/** How long an instant spell's area stays on the map after it is resolved (it flares, then goes). */
const AREA_FLARE_MS = 4000;

/** The rules' spells: casting times and levels, for the action a spell takes. */
const SPELLS = (srd as unknown as { spells: { index: string; level: number; castingTime: string }[] }).spells;

/**
 * What an attack or a spell uses on this turn (Action, Bonus Action, Reaction, the one spell
 * slot a turn), checked before anything is rolled. Players are held to it; the DM may always
 * act (and can fix things with the toggles). Spell slots are spent here too. Returns a
 * function that marks it all used, called once the request has gone through.
 */
function planUse(room: StoredRoom, me: StoredMember | undefined, token: Token, what: { bonusAction?: boolean } | { cast: SpellCast }): () => void {
  const player = me?.role === 'player';
  const c = token.characterId ? room.characters[token.characterId] : undefined;
  if (player && ((c && c.hp.current <= 0) || hasCondition(token, 'unconscious', 'dead'))) throw new GameError(`${token.name} is at 0 hit points and can't act.`);
  const combat = room.combat;
  const inFight = !!combat && combat.round > 0 && combat.order.some((e) => e.tokenId === token.id);
  const myTurn = inFight && combat!.order[combat!.turn]?.tokenId === token.id;
  let slotLevel = 0;
  let next: TurnUse | string = combat?.used[token.id] ?? {};
  if ('cast' in what) {
    const cast = what.cast;
    const hb = room.homebrew.spells.find((s) => `hb-${s.id}` === cast.spell);
    const spell = SPELLS.find((s) => s.index === cast.spell) ?? (hb ? { level: hb.level, castingTime: hb.castingTime } : undefined);
    const via = cast.via === 'scroll' || cast.via === 'ritual' ? cast.via : undefined;
    if (via === 'ritual' && combat && player) throw new GameError('A ritual takes 10 minutes longer: not during a fight.');
    slotLevel = via || !spell?.level ? 0 : Math.max(spell.level, Math.round(num(cast.slotLevel, 1, 9)));
    // A slot of that level must be free (the DM's characters may cast anyway).
    const slots = c?.summary.slots;
    if (c && slotLevel && slots && (slots[slotLevel - 1] ?? 0) <= (c.spellSlotsUsed[slotLevel - 1] ?? 0)) {
      if (player) throw new GameError(`No level ${slotLevel} spell slot left.`);
      slotLevel = 0;
    }
    if (inFight) next = useSpell(next, { myTurn, cost: castingCost(spell?.castingTime), slot: slotLevel > 0 });
  } else if (inFight) {
    // Extra Attack counts for characters; monsters' Multiattack is run by the DM (or the summoner), so it isn't limited.
    const perAction = c ? attacksPerAction(classLevels(c)) : 99;
    next = useAttack(next, { myTurn, perAction, bonusAction: what.bonusAction });
  }
  if (typeof next === 'string' && player) throw new GameError(next);
  return () => {
    if (inFight && typeof next !== 'string') combat!.used[token.id] = next;
    if (c && slotLevel) {
      c.spellSlotsUsed = Array.from({ length: 9 }, (_, i) => c.spellSlotsUsed[i] ?? 0);
      c.spellSlotsUsed[slotLevel - 1] += 1;
    }
  };
}

/** A spell being cast, as sent by a screen (or null). */
function castOf(x: unknown): SpellCast | null {
  const c = x as SpellCast | undefined;
  if (!c || typeof c !== 'object' || typeof c.spell !== 'string') return null;
  return { spell: c.spell.slice(0, 80), slotLevel: Math.round(num(c.slotLevel, 0, 9)), ...(c.via === 'scroll' || c.via === 'ritual' ? { via: c.via } : {}) };
}

function hpOf(room: StoredRoom, t: Token) {
  const c = t.characterId ? room.characters[t.characterId] : undefined;
  return c?.hp ?? t.stats?.hp ?? null;
}

/** A dying creature stops making death saves (it stays at 0 HP, unconscious). */
function stabilize(room: StoredRoom, t: Token) {
  addCondition(t, 'stable');
  const c = t.characterId ? room.characters[t.characterId] : undefined;
  if (c) c.deathSaves = { successes: 3, failures: 0 };
}

function addCondition(t: Token, c: string) {
  t.conditions = [...new Set([...(t.conditions ?? []), c])];
}

/** Applies damage (resistance halves, immunity stops, vulnerability doubles; temp HP first). */
function applyDamage(room: StoredRoom, t: Token, amount: number, type: string): { dealt: number; note: string } {
  const c = t.characterId ? room.characters[t.characterId] : undefined;
  const lower = type.toLowerCase();
  const has = (list: string[] | undefined) => !!lower && (list ?? []).some((x) => x.toLowerCase().includes(lower));
  let dealt = amount;
  let note = '';
  if (has(t.stats?.immunities)) {
    dealt = 0;
    note = 'immune';
  } else if (has(c?.summary.resistances) || has(t.stats?.resistances) || has((t.buffs ?? []).map((b) => b.resist ?? '').filter(Boolean)) || (t.raging && ['bludgeoning', 'piercing', 'slashing'].includes(lower))) {
    dealt = Math.floor(amount / 2);
    note = 'resisted';
  } else if (has(t.stats?.vulnerabilities)) {
    dealt = amount * 2;
    note = 'vulnerable';
  }
  const hp = hpOf(room, t);
  if (!hp || dealt <= 0) return { dealt, note };
  const fromTemp = Math.min(hp.temp, dealt);
  hp.temp -= fromTemp;
  const left = hp.current - (dealt - fromTemp);
  hp.current = Math.max(0, left);
  if (hp.current === 0) {
    addCondition(t, 'unconscious');
    t.raging = false;
    // Massive damage: what's left over after 0 HP is at least their HP maximum.
    if (c && -left >= hp.max) {
      addCondition(t, 'dead');
      c.deathSaves = { successes: 0, failures: 3 };
      note = [note, 'killed outright (massive damage)'].filter(Boolean).join(', ');
    } else note = [note, 'down!'].filter(Boolean).join(', ');
    if (!c && t.kind === 'monster' && !t.summon && room.combat) {
      const beaten = (room.combat.defeated ??= []);
      if (!beaten.some((b) => b.id === t.id)) beaten.push({ id: t.id, name: t.name, xp: monsterXp(t) });
    }
  }
  return { dealt, note };
}

function heal(room: StoredRoom, t: Token, amount: number) {
  const hp = hpOf(room, t);
  if (!hp) return;
  const wasDown = hp.current <= 0;
  hp.current = Math.min(hp.max, Math.max(0, hp.current) + amount);
  if (wasDown && hp.current > 0) {
    t.conditions = (t.conditions ?? []).filter((c) => c !== 'unconscious');
    const c = t.characterId ? room.characters[t.characterId] : undefined;
    if (c) c.deathSaves = { successes: 0, failures: 0 };
  }
}

function rollInitiative(room: StoredRoom, t: Token, me: StoredMember, rolled?: number[], surprised = false): DiceRoll {
  const c = t.characterId ? room.characters[t.characterId] : undefined;
  const bonus = c?.summary.initiative ?? t.stats?.initiative ?? 0;
  const rolls = Array.from({ length: surprised ? 2 : 1 }, (_, i) => rolled?.[i] ?? randomInt(20));
  const d20 = Math.min(...rolls);
  return {
    id: crypto.randomUUID(), byId: t.ownerId ?? me.id, byName: t.name, label: `${t.name}: Initiative${surprised ? ' (surprised)' : ''}`,
    groups: [{ sides: 20, rolls, kept: [d20], total: d20 }], modifier: bonus, total: d20 + bonus, at: Date.now(),
  };
}

/** Proficiency bonus: a character's (by level), a monster's (by challenge rating). */
function profOf(room: StoredRoom, t: Token): number {
  const c = t.characterId ? room.characters[t.characterId] : undefined;
  return c?.summary.prof ?? (c ? Math.ceil(c.level / 4) + 1 : (t.stats?.prof ?? 2));
}

/** Drops timings of conditions the creature no longer has. */
function tidyTimed(t: Token) {
  if (!t.timed) return;
  t.timed = t.timed.filter((e) => t.conditions?.includes(e.condition));
  if (!t.timed.length) delete t.timed;
}

function releaseGrapple(t: Token) {
  delete t.grappledBy;
  t.conditions = (t.conditions ?? []).filter((c) => c !== 'grappled');
}

/** Highest initiative first; ties go to the higher bonus (players before monsters). */
function sortOrder(room: StoredRoom, combat: Combat) {
  const current = combat.order[combat.turn]?.tokenId;
  combat.order = combat.order.filter((e) => room.tokens[e.tokenId]);
  combat.order.sort((a, b) => (b.init ?? -99) - (a.init ?? -99) || Number(room.tokens[b.tokenId].kind === 'player') - Number(room.tokens[a.tokenId].kind === 'player'));
  if (combat.round > 0 && current) combat.turn = Math.max(0, combat.order.findIndex((e) => e.tokenId === current));
}

function removeFromCombat(combat: Combat, tokenId: string) {
  const i = combat.order.findIndex((e) => e.tokenId === tokenId);
  if (i < 0) return;
  combat.order.splice(i, 1);
  if (i < combat.turn) combat.turn -= 1;
  if (combat.turn >= combat.order.length) combat.turn = 0;
}

function diceList(raw: unknown): { count: number; sides: number }[] {
  return (Array.isArray(raw) ? raw : [])
    .slice(0, 6)
    .map((g) => ({ count: Math.round(num(g?.count, 0, 40)), sides: Number(g?.sides) }))
    .filter((g) => g.count > 0 && DICE.has(g.sides));
}

function sanitizeStats(raw: TokenStats): TokenStats {
  const n = (v: unknown, min: number, max: number, d: number) => (Number.isFinite(Number(v)) ? Math.min(max, Math.max(min, Math.round(Number(v)))) : d);
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 15).map((x) => x.slice(0, 40)) : []);
  const max = n(raw?.hp?.max, 1, 9999, 1);
  return {
    hp: { max, current: n(raw?.hp?.current, 0, 9999, max), temp: n(raw?.hp?.temp, 0, 999, 0) },
    ac: n(raw?.ac, 0, 40, 10),
    saves: Object.fromEntries(ABILITY_KEYS.map((a) => [a, n(raw?.saves?.[a], -10, 30, 0)])) as TokenStats['saves'],
    initiative: n(raw?.initiative, -10, 30, 0),
    resistances: list(raw?.resistances),
    immunities: list(raw?.immunities),
    vulnerabilities: list(raw?.vulnerabilities),
    ...(typeof raw?.monster === 'string' ? { monster: raw.monster.slice(0, 60) } : {}),
    ...(raw?.mods ? { mods: Object.fromEntries(ABILITY_KEYS.map((a) => [a, n(raw.mods?.[a], -10, 15, 0)])) as TokenStats['saves'] } : {}),
    ...(raw?.skills ? { skills: cleanSkills(raw.skills) } : {}),
    ...(raw?.prof ? { prof: n(raw.prof, 2, 9, 2) } : {}),
    ...(Number.isFinite(Number(raw?.cr)) ? { cr: Math.min(30, Math.max(0, Number(raw.cr))) } : {}),
    ...(raw?.xp ? { xp: n(raw.xp, 0, 1_000_000, 0) } : {}),
    ...(typeof raw?.creature === 'string' ? { creature: raw.creature.slice(0, 40) } : {}),
  };
}

/** A monster's experience points. */
function monsterXp(t: Token) {
  return t.stats?.xp ?? (t.stats?.cr !== undefined ? xpForCr(t.stats.cr) : 0);
}

/** A character's token and character, checked to be the asker's own (the DM may use any). */
function ownCharacter(room: StoredRoom, me: StoredMember | undefined, tokenId: string) {
  if (!me || me.role === 'table') throw new GameError('Not allowed.');
  const token = room.tokens[tokenId];
  if (!token) throw new GameError('Token not found.');
  if (me.role === 'player' && token.ownerId !== me.id) throw new GameError('You can only do this with your own character.');
  const c = token.characterId ? room.characters[token.characterId] : undefined;
  if (!c) throw new GameError('Only characters can do that.');
  return { token, c };
}

/** Remembers something that happened, for the recap. */
function addLog(room: StoredRoom, text: string, session = false) {
  room.log = [...(room.log ?? []), { at: Date.now(), text: text.slice(0, 300), ...(session ? { session: true } : {}) }].slice(-500);
}

/** "Last time on…": what happened in the previous session. */
function makeRecap(room: StoredRoom): Recap {
  const log = room.log ?? [];
  const marks = log.map((l, i) => (l.session ? i : -1)).filter((i) => i >= 0);
  // The session now playing started at the last mark; the one before it is "last time".
  const end = marks.length ? marks[marks.length - 1] : log.length;
  const start = marks.length > 1 ? marks[marks.length - 2] + 1 : 0;
  let lines = log.slice(start, end).filter((l) => !l.session).map((l) => l.text);
  if (!lines.length) lines = log.slice(marks.length ? marks[marks.length - 1] + 1 : 0).filter((l) => !l.session).map((l) => l.text);
  const title = `Last time${room.campaign ? ` in ${room.campaign.name}` : ''}…`;
  return { title, lines: lines.length ? lines.slice(-14) : ['The story is only beginning.'] };
}

/** A quest from a device, cleaned up. */
function cleanQuest(q: Quest, room: StoredRoom): Quest {
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
  const giverId = typeof q.giverId === 'string' && Object.values(room.places).some((p) => p.npcs.some((n) => n.id === q.giverId)) ? q.giverId : undefined;
  return {
    id: str(q.id, 12),
    title: str(q.title, 100).trim() || 'A quest',
    giver: str(q.giver, 60),
    ...(giverId ? { giverId } : {}),
    text: str(q.text, 2000),
    reward: str(q.reward, 200),
    ...(Number(q.gold) > 0 ? { gold: Math.min(1_000_000, roundGp(Number(q.gold))) } : {}),
    ...(Number(q.xp) > 0 ? { xp: Math.min(1_000_000, Math.floor(Number(q.xp))) } : {}),
    status: (['secret', 'offered', 'active', 'done', 'failed'] as QuestStatus[]).find((s) => s === q.status) ?? 'secret',
    steps: (Array.isArray(q.steps) ? q.steps : []).slice(0, 20).map((s) => ({ text: str(s?.text, 200), done: !!s?.done })).filter((s) => s.text),
    ...(typeof q.placeId === 'string' && room.places[q.placeId] ? { placeId: q.placeId } : {}),
    ...(q.paid ? { paid: true } : {}),
    createdAt: Number(q.createdAt) || Date.now(),
  };
}

/** The NPC card a token stands for (or a plain one made from the token). */
function npcFor(place: StoredPlace, t: Token): Npc {
  return place.npcs.find((n) => n.id === t.npcId) ?? { id: `t:${t.id}`, name: t.name, role: t.kind === 'monster' ? 'creature' : 'local', personality: '', look: '', secret: 'has nothing to hide' };
}

/** How someone feels about strangers at first. */
function startingAttitude(personality: string): Attitude {
  return /suspicious|short-tempered/.test(personality) ? 'hostile' : /cheerful|kind|bored/.test(personality) ? 'friendly' : 'indifferent';
}

/** The conversation with a person (started if new). */
function conversation(room: StoredRoom, t: Token, npc: Npc): Conversation {
  const talks = (room.talks ??= {});
  const key = npc.id;
  const conv = (talks[key] ??= { key, name: npc.name, placeId: room.placeId, tokenId: t.id, lines: [], attitude: {}, updatedAt: Date.now() });
  conv.placeId = room.placeId;
  conv.tokenId = t.id;
  return conv;
}

/** What a person knows (see shared/talk.ts). */
function talkFacts(room: StoredRoom, t: Token, npc: Npc): TalkFacts {
  return factsFor(room.places[room.placeId], room.settings.time, room.quests ?? [], npc, t);
}

/** Prices by how each shopkeeper here feels about each character: shop key → character → change. */
function shopMoods(room: StoredRoom): Record<string, Record<string, number>> {
  const place = room.places[room.placeId];
  const out: Record<string, Record<string, number>> = {};
  for (const n of place?.npcs ?? []) {
    const home = place.entrances.find((e) => e.id === n.entranceId);
    const conv = room.talks?.[n.id];
    if (!home?.bid || !conv) continue;
    for (const [cid, a] of Object.entries(conv.attitude)) {
      const mod = a === 'friendly' ? -0.1 : a === 'hostile' ? 0.2 : 0;
      if (mod) (out[home.bid] ??= {})[cid] = mod;
    }
  }
  return out;
}

/** Day and night: shopkeepers go home (or to the inn) at night and come back in the morning. */
function dailyLife(room: StoredRoom) {
  const place = room.places[room.placeId];
  const night = room.settings.time === 'night';
  const inn = place.entrances.find((e) => e.building === 'inn' && e.embedded);
  const taken = () => Object.values(room.tokens).map((t) => ({ x: t.x, y: t.y }));
  for (const t of Object.values(room.tokens)) {
    if (!t.npcId) continue;
    const npc = place.npcs.find((n) => n.id === t.npcId);
    const home = npc && place.entrances.find((e) => e.id === npc.entranceId);
    if (!home || !(home.building === 'shop' || home.building === 'smithy')) continue;
    if (night && !t.away) {
      t.away = true;
      if (inn) Object.assign(t, freeSpotNear(insideDoor(place, inn), taken(), room.board));
      else t.hidden = true;
    } else if (!night && t.away) {
      delete t.away;
      if (!inn) delete t.hidden;
      Object.assign(t, freeSpotNear(insideDoor(place, home), taken(), room.board));
    }
  }
}

/** An item from a device, cleaned up. */
function cleanItem(i: Partial<CharacterItem> | undefined): CharacterItem {
  const str = (v: unknown, max = 60) => (typeof v === 'string' ? v.slice(0, max) : '');
  const n = (v: unknown, min: number, max: number, dflt = min) => (Number.isFinite(Number(v)) ? Math.min(max, Math.max(min, Math.round(Number(v)))) : dflt);
  return {
    index: i?.index ? str(i.index) : null,
    name: str(i?.name, 80) || 'Item',
    qty: n(i?.qty, 0, 9999, 1),
    ...(i?.equipped ? { equipped: true } : {}),
    ...(i?.attuned ? { attuned: true } : {}),
    ...(i?.plus ? { plus: n(i.plus, 0, 3, 0) } : {}),
    ...(i?.spell ? { spell: str(i.spell) } : {}),
    ...(i?.chargesUsed ? { chargesUsed: n(i.chargesUsed, 0, 50, 0) } : {}),
    ...(i?.value ? { value: n(i.value, 0, 1_000_000, 0) } : {}),
  };
}

/** After items or coins change on the server: what the character carries now. */
function reweigh(c: Character) {
  if (!c.summary?.load) return;
  const weight = c.items.reduce((a, i) => a + (i.index ? (ITEMS.find((r) => r.index === i.index)?.weight ?? 0) : 0) * i.qty, 0) + c.gold / 50;
  c.summary.load = { ...c.summary.load, carried: Math.round(weight * 10) / 10 };
}

/** The level treasure is made for: the party's average level (or the place's). */
/** The top-level place a place is in (the one with a pin on the regional map). */
function rootOf(room: StoredRoom, id: string) {
  let p = room.places[id];
  for (let n = 0; p?.parentId && room.places[p.parentId] && n < 50; n++) p = room.places[p.parentId];
  return p?.id ?? id;
}

/** The levels of the characters on the map. */
function partyLevels(room: StoredRoom) {
  return Object.values(room.tokens).flatMap((t) => (inParty(t) && t.characterId && room.characters[t.characterId] ? [room.characters[t.characterId].level] : []));
}

function partyLevel(room: StoredRoom) {
  const levels = Object.values(room.tokens).flatMap((t) => (inParty(t) && t.characterId && room.characters[t.characterId] ? [room.characters[t.characterId].level] : []));
  return levels.length ? Math.round(levels.reduce((a, b) => a + b, 0) / levels.length) : (room.places[room.placeId]?.context.level ?? 1);
}

/** Moves `qty` of item `at` from one list to another (stacking); returns what moved. */
function moveItem(from: CharacterItem[], at: number | undefined, qty: number | undefined, to: CharacterItem[]): CharacterItem | null {
  if (at === undefined) return null;
  const item = from[Math.floor(Number(at))];
  if (!item) throw new GameError('Item not found.');
  const n = Math.min(item.qty, Math.max(1, Math.floor(Number(qty) || 1)));
  const moved: CharacterItem = { ...item, qty: n };
  delete moved.equipped;
  delete moved.attuned;
  item.qty -= n;
  if (item.qty <= 0) from.splice(from.indexOf(item), 1);
  addItems(to, [moved]);
  return moved;
}

function cleanSkills(raw: unknown): Record<string, number> {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return Object.fromEntries(Object.keys(SKILLS).filter((k) => Number.isFinite(Number(src[k]))).map((k) => [k, Math.max(-10, Math.min(30, Math.round(Number(src[k]))))]));
}

/** A creature's bonus for a check: a skill (by index) or a bare ability. */
function checkBonus(room: StoredRoom, t: Token, skill: string | null, ability: (typeof ABILITY_KEYS)[number]): number {
  const c = t.characterId ? room.characters[t.characterId] : undefined;
  const skills = c?.summary.skills ?? t.stats?.skills;
  const mods = c?.summary.mods ?? (c ? (Object.fromEntries(ABILITY_KEYS.map((a) => [a, Math.floor((c.abilities[a] - 10) / 2)])) as Record<string, number>) : t.stats?.mods);
  const base = mods?.[ability] ?? t.stats?.saves?.[ability] ?? 0;
  return (skill ? (skills?.[skill] ?? base) : base) - exhaustionPenalty(t);
}

// ---------- conditions in combat ----------

function hasCondition(t: Token, ...names: string[]) {
  return (t.conditions ?? []).some((c) => names.includes(c));
}

function exhaustionPenalty(t: Token) {
  return 2 * (t.exhaustion ?? (hasCondition(t, 'exhaustion') ? 1 : 0));
}

/** Advantage or disadvantage on an attack, from the choice made and both creatures' conditions. */
function attackAdvantage(room: StoredRoom, attacker: Token, target: Token, melee: boolean, chosen: 'adv' | 'dis' | null, more: string[] = []) {
  const adv: string[] = [...more];
  const dis: string[] = [];
  if (chosen === 'adv') adv.push('chosen');
  if (chosen === 'dis') dis.push('chosen');
  if (hasCondition(attacker, 'blinded')) dis.push('blinded');
  if (hasCondition(attacker, 'poisoned')) dis.push('poisoned');
  if (hasCondition(attacker, 'prone')) dis.push('prone');
  if (hasCondition(attacker, 'restrained')) dis.push('restrained');
  if (hasCondition(attacker, 'frightened')) dis.push('frightened');
  if (hasCondition(attacker, 'invisible')) adv.push('unseen attacker');
  if (hasCondition(target, 'blinded')) adv.push('target blinded');
  if (hasCondition(target, 'paralyzed', 'stunned', 'unconscious', 'petrified', 'restrained')) adv.push(`target ${(target.conditions ?? []).find((c) => ['paralyzed', 'stunned', 'unconscious', 'petrified', 'restrained'].includes(c))}`);
  if (hasCondition(target, 'prone')) (melee ? adv : dis).push(melee ? 'target prone' : 'target prone (ranged)');
  if (hasCondition(target, 'invisible')) dis.push('target invisible');
  if (room.combat?.used[target.id]?.dodge) dis.push('target dodging');
  if (loadOf(room, attacker).heavy && room.settings?.house?.encumbrance === 'variant') dis.push('heavily encumbered');
  if (melee && house(room).flanking) {
    const ally = flankingAlly(room, attacker, target);
    if (ally) adv.push(`flanking with ${ally.name}`);
  }
  const mode: 'adv' | 'dis' | null = adv.length && !dis.length ? 'adv' : dis.length && !adv.length ? 'dis' : null;
  return { mode, reasons: [...adv, ...dis] };
}

/** Flanking (optional rule): an ally within 5 ft of the target, on the far side from the attacker. */
function flankingAlly(room: StoredRoom, attacker: Token, target: Token): Token | undefined {
  const reach = 1 + 0.9;
  if (dist(attacker, target) > reach) return undefined;
  const side = (t: Token) => (t.kind === 'player' ? 'party' : t.kind === 'npc' ? 'npc' : 'foe');
  const ax = attacker.x - target.x;
  const ay = attacker.y - target.y;
  return Object.values(room.tokens).find((o) => {
    if (o.id === attacker.id || o.id === target.id || side(o) !== side(attacker) || o.hidden) return false;
    if (hasCondition(o, 'incapacitated', 'unconscious', 'paralyzed', 'stunned', 'petrified', 'dead')) return false;
    if (dist(o, target) > reach) return false;
    const bx = o.x - target.x;
    const by = o.y - target.y;
    // Opposite sides: the angle between them, seen from the target, is at least 135°.
    return (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by) || 1) <= -0.7;
  });
}

/** Paralyzed etc. fail STR/DEX saves; Restrained has disadvantage on DEX; Dodging gives advantage on DEX. */
function saveMode(room: StoredRoom, t: Token, ability: (typeof ABILITY_KEYS)[number]) {
  const autoFail = (ability === 'str' || ability === 'dex') && hasCondition(t, 'paralyzed', 'stunned', 'unconscious', 'petrified');
  const mode: 'adv' | 'dis' | null = ability === 'dex' && hasCondition(t, 'restrained') ? 'dis' : room.combat?.used[t.id]?.dodge && ability === 'dex' ? 'adv' : null;
  return { autoFail, mode };
}

/** A saving throw with its conditions (the d20s can come from real dice). */
function rollSave(room: StoredRoom, t: Token, ability: (typeof ABILITY_KEYS)[number], rolled?: number[]) {
  const { autoFail, mode } = saveMode(room, t, ability);
  const d1 = rolled?.[0] ?? randomInt(20);
  const d2 = mode ? (rolled?.[1] ?? randomInt(20)) : d1;
  const d20 = mode === 'adv' ? Math.max(d1, d2) : mode === 'dis' ? Math.min(d1, d2) : d1;
  return { total: d20 + saveOf(room, t, ability) - exhaustionPenalty(t) + buffRoll(t, 'save').total, autoFail, mode };
}

/** Ends a creature's concentration: its spell area disappears and the conditions it caused end. */
function endConcentration(room: StoredRoom, t: Token) {
  const conc = t.concentration;
  if (!conc) return;
  // Creatures summoned with that spell (Giant Insect) vanish.
  for (const s of Object.values(room.tokens)) if (s.summon?.by === t.id && s.summon.spell === conc.spell) {
    delete room.tokens[s.id];
    if (room.combat) removeFromCombat(room.combat, s.id);
  }
  if (conc.areaId) room.areas = room.areas.filter((a) => a.id !== conc.areaId);
  // Its spell stops working on everyone.
  for (const other of Object.values(room.tokens)) {
    if (!other.buffs) continue;
    other.buffs = other.buffs.filter((b) => !(b.by === t.id && b.spell === conc.spell));
    if (!other.buffs.length) delete other.buffs;
  }
  for (const { tokenId, condition } of conc.conditions ?? []) {
    const other = room.tokens[tokenId];
    if (other) other.conditions = (other.conditions ?? []).filter((c) => c !== condition);
  }
  delete t.concentration;
}
