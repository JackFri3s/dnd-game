import { useMemo } from 'react';
import type { Place } from '../../../shared/places.ts';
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

/** What the viewers can see (`wanted` false: nothing is worked out, for screens that need it only now and then). */
export function useSight(state: RoomState, mode: FogMode, meId?: string, wanted = true): { sight: Sight; viewers: Viewer[] } | null {
  const place = state.place && mapSeen(state.place);
  const on = wanted && !!place && state.settings.fog;
  const tokens = on ? viewersFor(state, mode, meId) : [];
  const viewers: Viewer[] = tokens.map((t) => ({ x: t.x, y: t.y, up: t.up, darkvision: state.darkvision?.[t.id] ?? 0, light: t.light ?? 0 }));
  const carried = on ? state.tokens.filter((t) => t.kind !== 'player' && t.light) : [];
  const key = on ? JSON.stringify([viewers, carried.map((t) => [t.x, t.y, t.light, t.up]), state.doors, state.settings.time, state.settings.weather]) : '';
  return useMemo(() => {
    if (!on || !place || !viewers.length) return null;
    // (the map, the DM's aiming and notes all ask for the same eyes: worked out once for them all)
    let byKey = shared.get(place);
    if (!byKey) shared.set(place, (byKey = new Map()));
    let found = byKey.get(key);
    if (!found) {
      found = { sight: sightOf({ ...place, doors: state.doors }, viewers, state.settings.time, state.settings.weather, state.doors, carried), viewers };
      byKey.set(key, found);
      if (byKey.size > 6) byKey.delete(byKey.keys().next().value!);
    }
    return found;
  }, [on, place, key]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** The figures taken out of `prev` to make `next` when nothing else that is drawn changed, else null. */
export function folkGone(prev: Place, next: Place): string[] | null {
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  for (const k of keys) if (k !== 'features' && k !== 'npcs' && (prev as unknown as Record<string, unknown>)[k] !== (next as unknown as Record<string, unknown>)[k]) return null;
  const away: string[] = [];
  let j = 0;
  for (const f of prev.features) {
    if (next.features[j] === f) j++;
    else if (f.t === 'furniture' && f.kind === 'townsfolk') away.push(`${f.x},${f.y}`);
    else return null;
  }
  return j === next.features.length ? away : null;
}

/**
 * The map the party's eyes look at: the one before when only people stepped out of the scenery
 * (they never block a view), so bringing someone to life doesn't work the sight out again.
 */
export function mapSeen(place: Place): Place {
  let seen = sameView.get(place);
  if (!seen) {
    seen = (lastSeen && folkGone(lastSeen, place) && sameView.get(lastSeen)) || place;
    sameView.set(place, seen);
  }
  lastSeen = place;
  return seen;
}
const sameView = new WeakMap<Place, Place>();
let lastSeen: Place | null = null;

/** What was worked out lately, by map and by whose eyes (see useSight). */
const shared = new WeakMap<object, Map<string, { sight: Sight; viewers: Viewer[] }>>();

/** For the DM: why the party can't see a creature (fog of war hides it from the players' screens). */
export function unseenText(why: Unseen) {
  if (why === 'wall') return "The party can't see it: a wall or closed door is in the way.";
  if (why === 'dark') return "The party can't see it: it's dark there. A torch, a fire or Darkvision would show it.";
  return "The party can't see it: it's too far away to make out (at night or in this weather).";
}
