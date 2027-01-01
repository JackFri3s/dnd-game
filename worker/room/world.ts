import { fromHex } from '../../shared/geometry.ts';
import { emptyHomebrew } from '../../shared/homebrew.ts';
import { ensureDoorIds } from '../../shared/places.ts';
import { DEFAULT_HEX_MM, DEFAULT_PX_PER_MM, DEFAULT_SETTINGS, type StoredPlace, type World } from '../../shared/protocol.ts';
import { TRAPS, TRAP_KINDS } from '../../shared/traps.ts';
import type { CampaignExport, SnapshotWorld } from '../campaign.ts';
import { KEY_LENGTH, cleanTitle } from './clean.ts';
import { convertOldLand } from './old-land.ts';
import { GameError, type StoredRoom } from './types.ts';

const DEFAULT_BOARD = { w: 40, h: 25 };

const KEY_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** A new campaign key: letters and digits that are hard to mix up. */
export function newCampaignKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(KEY_LENGTH));
  return Array.from(bytes, (b) => KEY_LETTERS[b % KEY_LETTERS.length]).join('');
}

export function emptyWorld(): World {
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
  for (const p of Object.values(w.places ?? {})) {
    // (names written on the map, from before they were dropped: rooms, wards, the village's own)
    if (p.features.some((f) => (f as { t: string }).t === 'label')) p.features = p.features.filter((f) => (f as { t: string }).t !== 'label');
    ensureDoorIds(p.features);
  }
  // Worlds from the time of the endless open land: separate places with edges.
  convertOldLand(w);
  // Worlds from before places existed: their board becomes the first place.
  if (!w.places || !Object.keys(w.places).length || !w.placeId || !w.places[w.placeId]) {
    const first = blankPlace(w.placeId ?? 'p1', w.board ?? DEFAULT_BOARD);
    w.places = { ...(w.places ?? {}), [first.id]: first };
    w.placeId = first.id;
  }
  return w;
}

export function worldOf(room: StoredRoom): World {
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
    ...(room.region !== undefined ? { region: room.region } : {}),
    visited: room.visited ?? [],
    known: room.known ?? {},
    clock: room.clock ?? 0,
    longRests: room.longRests ?? {},
  };
}

/** Puts a world into the game. Returns the places the update of an older world left out (to delete from storage). */
export function applyWorld(room: StoredRoom, world: World): string[] {
  const before = Object.keys(world.places ?? {});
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
  room.visited = Array.isArray(world.visited) ? world.visited.filter((v) => typeof v === 'string') : [];
  room.known = Object.fromEntries(Object.entries(world.known ?? {}).filter(([, v]) => typeof v === 'boolean'));
  room.regionShown = false;
  room.region = Number.isInteger(world.region) && world.region! >= 0 && world.region! < 2 ** 31 ? world.region : undefined;
  room.clock = Number.isFinite(world.clock) ? Number(world.clock) : 0;
  room.longRests = world.longRests ?? {};
  // Ideas and requests to rest belong to the world that was open.
  delete room.attempts;
  delete room.restAsks;
  delete room.shortRest;
  return before.filter((id) => !room.places[id]);
}

/** Fills in anything missing, e.g. for games saved by an older version of the app. */
export function withDefaults(room: Partial<StoredRoom> & Pick<StoredRoom, 'code' | 'tableId' | 'members' | 'createdAt'>): StoredRoom {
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

/** Checks an uploaded backup file before importing it. */
export function parseExport(data: unknown): CampaignExport {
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
  if (p.indoors !== undefined && !Array.isArray(p.indoors)) delete p.indoors;
  if (p.stands !== undefined && !Array.isArray(p.stands)) delete p.stands;
  if (p.traps !== undefined) {
    p.traps = (Array.isArray(p.traps) ? p.traps : [])
      .filter((t) => t && typeof t.id === 'string' && TRAP_KINDS.includes(t.kind) && Number.isFinite(t.x) && Number.isFinite(t.y))
      .slice(0, 200)
      .map((t) => ({ id: t.id.slice(0, 20), kind: t.kind, x: t.x, y: t.y, r: TRAPS[t.kind].r, ...(t.found ? { found: true } : {}), ...(t.disarmed ? { disarmed: true } : {}), ...(t.sprung ? { sprung: true } : {}) }));
  }
}

/** Remembers something that happened, for the recap. */
export function addLog(room: StoredRoom, text: string, session = false) {
  room.log = [...(room.log ?? []), { at: Date.now(), text: text.slice(0, 300), ...(session ? { session: true } : {}) }].slice(-500);
}
