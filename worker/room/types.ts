import type { Point } from '../../shared/geometry.ts';
import type { Homebrew } from '../../shared/homebrew.ts';
import type { Area, Attempt, CampaignSettings, Character, ClientMessage, Combat, DiceRoll, Handout, Highlight, LogEntry, Member, Message, PartyStash, PendingTrip, PendingXp, Phase, Playing, Recap, RestAsk, RequestName, StoredPlace, TableSettings, Token } from '../../shared/protocol.ts';
import type { Quest } from '../../shared/quests.ts';
import type { Conversation } from '../../shared/talk.ts';
import type { Device } from '../devices.ts';
import type { Game } from './game.ts';

/** `deviceId`: the device of a DM or Main Screen (worker/devices.ts), for the server only: see toMember. */
export type StoredMember = Omit<Member, 'connected'> & { deviceId?: string };

export interface StoredRoom {
  code: string;
  tableId: string; // the Main Screen that created the game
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
  /** The Short Rest under way: until when (real time, ms) others share its hour, and who has rested (not saved). */
  shortRest?: { until: number; by: string[] };
  /** Someone has picked up ammunition since the last fight: the others share that minute (not saved). */
  pickedUp?: boolean;
  /** Players waiting for the DM to say yes to a Long Rest (not saved). */
  restAsks?: RestAsk[];
  attempts?: Attempt[];
  quests?: Quest[];
  talks?: Record<string, Conversation>;
  log?: LogEntry[];
  /** Players the DM removed and keeps out until they let them back in (their id and name). */
  keptOut?: { id: string; name: string }[];
  /** The recap while the DM shows it (not saved). */
  recap?: Recap | null;
  handouts?: Handout[];
  messages?: Message[];
  /** Where each place sits on the regional map (miles), and a trip broken off for a fight. */
  pins?: Record<string, Point>;
  trip?: PendingTrip | null;
  /** The seed of the regional map (see regionSeed). */
  region?: number;
  /** Top-level places the party has been to; the DM's say on which the party knows. */
  visited?: string[];
  known?: Record<string, boolean>;
  /** The regional map is on the Main Screen (not saved). */
  regionShown?: boolean;
  /** The recordings the Main Screen (this member) plays now (not saved with the campaign). */
  playing?: { by: string; files: Playing } | null;
  /** Game time that has passed (minutes), and when each character's last Long Rest ended. */
  clock?: number;
  longRests?: Record<string, number>;
  /** The handout on the Main Screen (not saved). */
  showing?: string | null;
}

/** What the server remembers of a connection: who it is (worker/devices.ts) and what it has. */
export interface Attachment extends Device {
  placeRev?: number; // the version of the current place this device has
  exploredRev?: number; // and of what the party has explored there
}

/** Mistakes caused by the user (shown to them as a friendly message). */
export class GameError extends Error {}

/** What every request handler gets: the game, its state and who is asking. */
export interface Ctx {
  game: Game;
  room: StoredRoom;
  me: StoredMember | undefined;
  /** Who asks, also before they have joined (then `me` is not there yet). */
  memberId: string;
  /** Their device, for its list of campaigns. */
  deviceId: string;
  /** The page is from before device keys. */
  oldPage?: boolean;
  ws: WebSocket;
}

export type Msg<K extends RequestName> = Extract<ClientMessage, { type: K }>;
type Handler<K extends RequestName> = (ctx: Ctx, msg: Msg<K>) => Promise<unknown>;
/** Handlers for some of the requests (each file has those of one area). */
export type Handlers = { [K in RequestName]?: Handler<K> };
/** A handler for every request. */
export type AllHandlers = { [K in RequestName]: Handler<K> };
