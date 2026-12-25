import type { Homebrew } from '../../shared/homebrew.ts';
import type { PartyStash, RoomState } from '../../shared/protocol.ts';
import type { Quest } from '../../shared/quests.ts';
import type { Character } from '../../shared/rules.ts';
import type { EncumbranceRule } from '../../shared/magic.ts';
import { read, write } from './storage.ts';

// What a player's device keeps of their game, to read without a connection (pages/Offline.tsx):
// their own character, the bag, quests and handouts. Only from what the server sent this player
// (so it has been through forPlayers), never a DM's or a Main Screen's game, and only the parts
// listed here: nothing about the map, the fight or the other players. It goes when they leave the
// game (saveSession in socket.ts) or sign out.

export interface Kept {
  v: 1;
  code: string;
  campaign: string;
  character: Character;
  /** Custom content, for the sheet and the rules help. */
  homebrew?: Homebrew;
  encumbrance?: EncumbranceRule;
  party: PartyStash;
  quests: Pick<Quest, 'id' | 'title' | 'giver' | 'text' | 'reward' | 'status' | 'steps'>[];
  handouts: { id: string; title: string; text: string; picture: boolean }[];
}

const KEY = 'dnd.kept';
const AT = 'dnd.kept.at';
/** More than this (letters) isn't kept: the browser gives a site about 5 million in all. */
const MAX = 2_000_000;
/** A game sends many changes in a row: written once they have settled. */
const SETTLE_MS = 2000;

/** The part of a player's game worth keeping (null: they have no character). */
export function whatToKeep(state: RoomState, me: string): Kept | null {
  const character = state.characters.find((c) => c.ownerId === me);
  if (!character) return null;
  return {
    v: 1,
    code: state.code,
    campaign: state.campaign?.name ?? '',
    character,
    homebrew: withoutMakers(state.homebrew),
    encumbrance: state.settings.house?.encumbrance,
    party: { gold: state.party?.gold ?? 0, items: state.party?.items ?? [] },
    quests: state.quests.map(({ id, title, giver, text, reward, status, steps }) => ({ id, title, giver, text, reward, status, steps })),
    handouts: state.handouts.map((h) => ({ id: h.id, title: h.title, text: h.text, picture: !!h.image })),
  };
}

/** Custom content without who made it: a device id is nobody else's business. */
function withoutMakers(homebrew: Homebrew): Homebrew {
  return Object.fromEntries(Object.entries(homebrew).map(([kind, list]) => [kind, Array.isArray(list) ? list.map((x) => ({ ...x, by: '', byId: '' })) : list])) as unknown as Homebrew;
}

let waiting: { state: RoomState; me: string; at: number } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
/** The game as last written: what didn't change is the very same object (keepSame.ts), so it needn't be written again. */
let written: RoomState | null = null;
const PARTS = ['characters', 'homebrew', 'settings', 'party', 'quests', 'handouts', 'campaign'] as const;

/** A player's game came in: keep what they may want to read later. */
export function keep(state: RoomState, me: string) {
  waiting = { state, me, at: Date.now() };
  timer ??= setTimeout(keepNow, SETTLE_MS);
}

/** Writes what is waiting at once (the page is going away). */
export function keepNow() {
  clearTimeout(timer);
  timer = undefined;
  if (!waiting) return;
  const { state, me, at } = waiting;
  waiting = null;
  if (!written || written.code !== state.code || PARTS.some((k) => written![k] !== state[k])) {
    written = state;
    let kept = whatToKeep(state, me);
    let text = kept && JSON.stringify(kept);
    if (kept && text!.length > MAX) {
      kept = { ...kept, homebrew: undefined };
      text = JSON.stringify(kept);
    }
    // (too much, or no room: rather nothing than something half or old)
    if (!text || text.length > MAX || !write(KEY, text)) write(KEY, null);
  }
  write(AT, read(KEY) ? String(at) : null);
}

/** What is kept, and when the server last sent it (null: nothing, or not readable). */
export function readKept(): { kept: Kept; at: number } | null {
  try {
    const kept = JSON.parse(read(KEY) ?? 'null') as Kept | null;
    const at = Number(read(AT));
    return kept?.v === 1 && kept.character && at ? { kept, at } : null;
  } catch {
    return null;
  }
}

/** Nothing of the game stays behind (left, removed, signed out). */
export function forgetKept() {
  clearTimeout(timer);
  timer = undefined;
  waiting = null;
  written = null;
  write(KEY, null);
  write(AT, null);
}
