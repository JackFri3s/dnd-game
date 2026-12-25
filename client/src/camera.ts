// Where the Main Screen looks: what the DM points at, or (automatically) the party,
// or in combat whoever's turn it is with the creatures around them.

import type { RoomState, Token } from '../../shared/protocol.ts';
import type { Camera } from './components/MapBoard.tsx';

const PAD = 4; // map units around what's framed
const MIN_AUTO_SCALE = 18;
// Not too close: a few creatures standing together still show the room around them.
const MAX_AUTO_SCALE = 60;
/** In a fight, the whole fight is shown if it fits at least this big (pixels per 5 ft). */
const READABLE_SCALE = 36;
/** Combatants this close to the creature whose turn it is (map units: 40 ft) are framed with it. */
const ENGAGED = 8;

/** True size on the table (pixels per 5 ft) from the calibration. */
const trueScale = (state: RoomState) => state.table.pxPerMm * state.table.hexMm;

const dead = (t: Token) => (t.conditions ?? []).includes('dead');

/**
 * The party: player tokens of players still in the game and alive, those at the table (connected)
 * first. Same idea as the server's "where the party is". A token left behind by someone who was
 * removed, or that nobody controls any more, would otherwise stretch the view across the map.
 * If those rules leave nobody, every player token counts, so the screen still shows something.
 */
export function partyTokens(state: RoomState): Token[] {
  const all = state.tokens.filter((t) => t.kind === 'player' && !t.hidden && !t.away);
  const player = (t: Token) => state.members.find((m) => m.id === t.ownerId && m.role === 'player');
  const members = all.filter((t) => player(t) && !dead(t));
  const here = members.filter((t) => player(t)!.connected);
  if (here.length) return here;
  if (members.length) return members;
  return all;
}

/** What the automatic camera wants to frame right now (all of it, if it fits). */
export function autoFocus(state: RoomState): Token[] {
  const combat = state.combat;
  if (combat && combat.round > 0) {
    const current = state.tokens.find((t) => t.id === combat.order[combat.turn]?.tokenId);
    if (current) {
      const fighters = state.tokens.filter((t) => t !== current && !t.hidden && !dead(t) && combat.order.some((o) => o.tokenId === t.id));
      const far = (t: Token) => Math.hypot(t.x - current.x, t.y - current.y);
      // The creatures within 40 feet of it: who it's fighting and who's helping.
      const near = fighters.filter((t) => far(t) <= ENGAGED);
      // Always show at least the nearest opponent, so a charge or a shot has both ends on screen.
      const foe = (t: Token) => (t.kind === 'monster') !== (current.kind === 'monster');
      if (!near.some(foe)) {
        const nearestFoe = fighters.filter(foe).sort((a, b) => far(a) - far(b))[0];
        if (nearestFoe) near.push(nearestFoe);
      }
      return [current, ...near];
    }
  }
  return partyTokens(state);
}

/** The whole fight (when it fits big enough, the screen shows all of it instead of jumping about). */
function wholeFight(state: RoomState): Token[] {
  const combat = state.combat;
  if (!combat || combat.round === 0) return [];
  return state.tokens.filter((t) => !t.hidden && !dead(t) && combat.order.some((o) => o.tokenId === t.id));
}

type Box = { minX: number; maxX: number; minY: number; maxY: number };
function box(tokens: Token[]): Box {
  const xs = tokens.map((t) => t.x);
  const ys = tokens.map((t) => t.y);
  return { minX: Math.min(...xs) - PAD, maxX: Math.max(...xs) + PAD, minY: Math.min(...ys) - PAD, maxY: Math.max(...ys) + PAD };
}
const fitScale = (b: Box, screen: { w: number; h: number }) => Math.min(screen.w / (b.maxX - b.minX), screen.h / (b.maxY - b.minY));

/**
 * When not everyone fits on the screen (the party split up), the biggest group that does fit:
 * for each token, who stands within one screen around it. Ties go to the group with `prefer`
 * in it (whose turn it is, or who moved last). Someone is always on screen this way, instead
 * of the empty middle between two groups. `mustHavePrefer`: only groups with that token
 * (in a fight, whoever's turn it is is always on screen).
 */
export function biggestGroup(tokens: Token[], view: { w: number; h: number }, prefer?: string | null, mustHavePrefer = false): Token[] {
  // The margin kept around the group shrinks on a small view (real miniatures at true
  // scale show only a few squares), so a group that fits on screen still counts as one.
  const pad = Math.min(PAD, Math.min(view.w, view.h) / 6);
  const halfW = Math.max(0, view.w / 2 - pad);
  const halfH = Math.max(0, view.h / 2 - pad);
  let best: Token[] = [];
  let bestHasPrefer = false;
  // The best window has some token on its left edge and some token on its top edge: try them all.
  for (const left of tokens) {
    for (const top of tokens) {
      const group = tokens.filter((t) => t.x >= left.x && t.x <= left.x + 2 * halfW && t.y >= top.y && t.y <= top.y + 2 * halfH);
      const hasPrefer = !!prefer && group.some((t) => t.id === prefer);
      if (mustHavePrefer && !hasPrefer) continue;
      if (group.length > best.length || (group.length === best.length && hasPrefer && !bestHasPrefer)) {
        best = group;
        bestHasPrefer = hasPrefer;
      }
    }
  }
  return best;
}

/** All these spots in view, their middle in the middle: as close as `most` allows, `room` being the free part of the screen. */
export function seeAll(spots: { x: number; y: number }[], room: { w: number; h: number }, { most, least, pad = 1 }: { most: number; least: number; pad?: number }): Camera {
  const [xs, ys] = [spots.map((p) => p.x), spots.map((p) => p.y)];
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min(most, room.w / (x1 - x0 + 2 * pad), room.h / (y1 - y0 + 2 * pad));
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, scale: Math.max(least, scale) };
}

/**
 * Keeps the view inside the map: no grey strip past its edge when the party stands there.
 * (Tokens never stand closer to the edge than their own radius, so none is cut in half.)
 * A map smaller than the screen is centred.
 */
export function keepOnMap(c: Camera, screen: { w: number; h: number }, board: { w: number; h: number }): Camera {
  const fit = (v: number, half: number, size: number) => (2 * half >= size ? size / 2 : Math.min(size - half, Math.max(half, v)));
  return { ...c, x: fit(c.x, screen.w / c.scale / 2, board.w), y: fit(c.y, screen.h / c.scale / 2, board.h) };
}

export interface CameraHints {
  /** The token that moved last (the Main Screen remembers it): preferred when the party is split. */
  lastMovedId?: string | null;
}

export function tableCamera(state: RoomState, screen: { w: number; h: number }, hints: CameraHints = {}): Camera {
  const miniatures = !!state.settings?.miniatures;
  const cam = state.table.camera ?? { mode: 'auto', scale: 40 };
  const fixed = trueScale(state);
  const directed: Camera = { x: state.view.x, y: state.view.y, scale: miniatures ? fixed : cam.scale };
  // Pointed by the DM: exactly there (they see the frame on their map).
  if (cam.mode === 'directed' || !screen.w || !screen.h) return directed;
  let focus = autoFocus(state);
  if (!focus.length) return directed;
  const combat = state.combat && state.combat.round > 0 ? state.combat : null;
  const currentId = combat?.order[combat.turn]?.tokenId ?? null;
  const zoom = cam.zoom ?? 1;

  // In a fight: the whole fight if it can be shown big enough (no jumping between turns).
  if (combat && !miniatures) {
    const all = wholeFight(state);
    if (all.length > focus.length && fitScale(box(all), screen) * zoom >= READABLE_SCALE) focus = all;
  }

  const want = fitScale(box(focus), screen);
  let scale = miniatures ? fixed : Math.max(MIN_AUTO_SCALE, Math.min(MAX_AUTO_SCALE, want)) * zoom;
  scale = Math.max(4, Math.min(300, scale));
  // Never so far out that the whole map is smaller than the screen (grey all round).
  if (!miniatures) scale = Math.max(scale, Math.min(MAX_AUTO_SCALE, Math.ceil(Math.max(screen.w / state.board.w, screen.h / state.board.h))));
  // Doesn't fit even zoomed out as far as it goes: frame the biggest group that does.
  if (want < scale) {
    const group = biggestGroup(focus, { w: screen.w / scale, h: screen.h / scale }, currentId ?? hints.lastMovedId, !!currentId);
    if (group.length) focus = group;
  }
  const b = box(focus);
  // Rounded, so small steps of one token don't keep nudging the whole table.
  const r = (v: number) => Math.round(v * 2) / 2;
  return keepOnMap({ x: r((b.minX + b.maxX) / 2), y: r((b.minY + b.maxY) / 2), scale: Math.round(scale) }, screen, state.board);
}

/**
 * What the Main Screen shows, as far as the DM can tell: where it was pointed, what it
 * reported, or (before it reports, or while it is away) what it would show at its size.
 */
export function shownView(state: RoomState): Camera {
  const tableHere = state.members.some((m) => m.role === 'table' && m.connected);
  // Pointed by the DM, the Main Screen shows exactly that: no need to wait for its report
  // (a dropped frame would otherwise jump back for a moment).
  if (state.table.camera?.mode === 'directed') return tableCamera(state, { w: 0, h: 0 });
  if (state.table.shown && tableHere) return state.table.shown;
  const vp = state.table.viewport;
  return tableCamera(state, vp ?? { w: 0, h: 0 });
}
