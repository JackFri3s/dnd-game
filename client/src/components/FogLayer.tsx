import { useMemo } from 'react';
import type { RoomState, Token } from '../../../shared/protocol.ts';
import { sightOf, type Sight, type Unseen, type Viewer } from '../../../shared/vision.ts';

// Fog of war: whose eyes count on this screen, and what they can see (the fog itself is
// painted by board/fog.ts). Light, darkvision, walls, closed doors and windows all count.

export type FogMode = 'mine' | 'party' | 'dm';

/** The tokens whose eyes count for this screen. */
function viewersFor(state: RoomState, mode: FogMode, meId?: string): Token[] {
  const party = state.tokens.filter((t) => t.kind === 'player');
  if (mode !== 'mine') return party;
  const mine = party.filter((t) => t.ownerId === meId);
  return mine.length ? mine : party;
}

export function useSight(state: RoomState, mode: FogMode, meId?: string): { sight: Sight; viewers: Viewer[] } | null {
  const place = state.place;
  const on = !!place && state.settings.fog;
  const tokens = viewersFor(state, mode, meId);
  const viewers: Viewer[] = tokens.map((t) => ({ x: t.x, y: t.y, darkvision: state.darkvision?.[t.id] ?? 0, light: t.light ?? 0 }));
  const carried = state.tokens.filter((t) => t.kind !== 'player' && t.light);
  const key = JSON.stringify([viewers, carried.map((t) => [t.x, t.y, t.light]), state.doors, state.settings.time, state.settings.weather]);
  return useMemo(
    () => (on && place && viewers.length ? { sight: sightOf({ ...place, doors: state.doors }, viewers, state.settings.time, state.settings.weather, state.doors, carried), viewers } : null),
    [on, place, key], // eslint-disable-line react-hooks/exhaustive-deps
  );
}

/** For the DM: why the party can't see a creature (fog of war hides it from the players' screens). */
export function unseenText(why: Unseen) {
  if (why === 'wall') return "The party can't see it: a wall or closed door is in the way.";
  if (why === 'dark') return "The party can't see it: it's dark there. A torch, a fire or Darkvision would show it.";
  return "The party can't see it: it's too far away to make out (at night or in this weather).";
}
