import type { Area, Attempt, Character, ClientMessage, Combat, StoredPlace, Token } from '../../shared/protocol.ts';
import { cleanName, cleanTitle } from './clean.ts';
import type { StoredRoom } from './types.ts';

/** DM requests that can be undone. */
export const UNDOABLE = new Set<string>([
  'token:move', 'token:add', 'token:remove', 'token:hp', 'token:conditions', 'token:exhaustion', 'token:assign',
  'combat:start', 'combat:begin', 'combat:next', 'combat:end', 'combat:use', 'combat:rage', 'combat:concentrate',
  'combat:attack', 'combat:save', 'combat:heal', 'combat:initiative', 'area:add', 'area:remove', 'place:map', 'character:save', 'xp:award',
  'try:decide', 'combat:together', 'rest:long', 'character:grant-level', 'combat:deathsave', 'folk:wake',
]);

export interface UndoSnapshot {
  tokens: Record<string, Token>;
  characters: Record<string, Character>;
  combat: Combat | null;
  areas: Area[];
  attempts: Attempt[];
  placeId: string;
  /** The map (and, for townsfolk brought to life, the people on its cards) as it was. */
  place?: { id: string; features: StoredPlace['features']; walls: StoredPlace['walls']; entrances: StoredPlace['entrances']; npcs?: StoredPlace['npcs'] };
  label: string;
}

export interface UndoEntry {
  label: string;
  at: number;
  tokens: Record<string, Token | null>; // what each changed token was before (null: it didn't exist)
  characters: Record<string, Character | null>;
  combat?: Combat | null;
  areas?: Area[];
  attempts?: Attempt[];
  place?: UndoSnapshot['place'];
}

/** A short description of a DM action that reads after "Undo:", e.g. "move of Goblin 2". */
function undoLabel(room: StoredRoom, msg: ClientMessage): string {
  const m = msg as unknown as Record<string, unknown>;
  const name = (id: unknown) => (typeof id === 'string' ? (room.tokens[id]?.name ?? 'a token') : 'a token');
  switch (msg.type) {
    case 'token:move': return `move of ${name(m.tokenId)}`;
    case 'token:add': return `adding ${cleanName(m.name) || 'a token'}`;
    case 'token:remove': return `removing ${name(m.tokenId)}`;
    case 'token:hp': return Number(m.change) < 0 ? `damage to ${name(m.tokenId)}` : `hit points of ${name(m.tokenId)}`;
    case 'token:conditions': return `conditions of ${name(m.tokenId)}`;
    case 'token:exhaustion': return `Exhaustion of ${name(m.tokenId)}`;
    case 'token:assign': return `player of ${name(m.tokenId)}`;
    case 'combat:attack': return `attack on ${name(m.targetId)}`;
    case 'combat:save': return `${cleanTitle(m.label) || 'Saving throw'}`;
    case 'combat:heal': return `healing of ${name(m.targetId)}`;
    case 'combat:start': return 'start of the fight';
    case 'combat:begin': return 'start of round 1';
    case 'combat:next': return 'next turn';
    case 'combat:end': return 'end of the fight';
    case 'xp:award': return 'experience given';
    case 'combat:together': return 'attacks together';
    case 'try:decide': return 'answer to an idea';
    case 'rest:long': return 'Long Rest';
    case 'character:grant-level': return 'level up allowed';
    case 'combat:deathsave': return `death save of ${name(m.tokenId)}`;
    case 'combat:initiative': return `Initiative of ${name(m.tokenId)}`;
    case 'area:add': return `placing ${cleanTitle((m.area as { label?: unknown })?.label) || 'an area'}`;
    case 'area:remove': return 'removing an area';
    case 'place:map': return 'map changes';
    case 'folk:wake': return 'bringing someone to life';
    case 'character:save': return 'character changes';
    default: return 'last change';
  }
}

/** What a DM request may change, copied before it runs. */
export function undoSnapshot(room: StoredRoom, msg: ClientMessage): UndoSnapshot {
  const place = msg.type === 'place:map' || msg.type === 'folk:wake' ? room.places[msg.placeId] : undefined;
  return {
    tokens: structuredClone(room.tokens),
    characters: structuredClone(room.characters),
    combat: structuredClone(room.combat),
    areas: structuredClone(room.areas),
    attempts: structuredClone(room.attempts ?? []),
    placeId: room.placeId,
    place: place && {
      id: place.id,
      features: structuredClone(place.features),
      walls: structuredClone(place.walls),
      entrances: structuredClone(place.entrances),
      ...(msg.type === 'folk:wake' ? { npcs: structuredClone(place.npcs) } : {}),
    },
    label: undoLabel(room, msg),
  };
}

/** The undo entry for a request: what each changed thing was before (null when nothing changed). */
export function undoEntry(room: StoredRoom, before: UndoSnapshot): UndoEntry | null {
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
    ...(JSON.stringify(before.attempts) !== JSON.stringify(room.attempts ?? []) ? { attempts: before.attempts } : {}),
    ...(before.place ? { place: before.place } : {}),
  };
  const nothing = !Object.keys(entry.tokens).length && !Object.keys(entry.characters).length && !('combat' in entry) && !('areas' in entry) && !('attempts' in entry) && !entry.place;
  return nothing ? null : entry;
}

/** Puts back what an undo entry remembers; returns the place whose map changed back, if any. */
export function restoreUndo(room: StoredRoom, entry: UndoEntry): string | null {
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
  if (entry.attempts) room.attempts = entry.attempts;
  if (room.highlight && !room.tokens[room.highlight.tokenId]) room.highlight = null;
  if (!entry.place || !room.places[entry.place.id]) return null;
  Object.assign(room.places[entry.place.id], { features: entry.place.features, walls: entry.place.walls, entrances: entry.place.entrances });
  if (entry.place.npcs) room.places[entry.place.id].npcs = entry.place.npcs;
  return entry.place.id;
}
