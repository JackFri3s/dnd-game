// Where the Main Screen looks: what the DM points at, or (automatically) whoever moved last, or
// in a fight whoever's turn it is, close enough to read, with those near them as far as they fit.

import type { RoomState, Token } from '../../shared/protocol.ts';
import type { Point } from '../../shared/geometry.ts';
import type { Camera } from './components/mapboard/types.ts';

const PAD = 4; // map units around what's framed
/** As far out as it goes by itself (pixels per 5 ft), and only so that both ends of a shot or a spell are seen. */
const MIN_AUTO_SCALE = 18;
// Not too close: a few creatures standing together still show the room around them.
const MAX_AUTO_SCALE = 60;
/** Companions are taken in only while everyone still shows this big (pixels per 5 ft). */
const READABLE_SCALE = 36;
/** How much of the half screen around the middle whoever leads can walk about in before the view follows. */
const CALM = 0.7;
/** Someone else leads only when the one it follows has stood still this long (ms): two who walk at once don't swing it to and fro. */
const SETTLE_MS = 2500;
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
    const current = state.tokens.find((t) => t.id === combat.order[combat.turn]?.tokenId && !t.hidden);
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

type Box = { minX: number; maxX: number; minY: number; maxY: number };
function box(tokens: Point[]): Box {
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

/** Whom the Main Screen follows outside a fight: whoever moved last, without swinging between two who walk at once. */
export class Lead {
  id: string | null = null;
  private at = 0;
  private next: { id: string; at: number } | null = null;

  moved(id: string, now: number) {
    if (id === this.id || !this.id || now - this.at >= SETTLE_MS) {
      if (this.next?.id === id) this.next = null;
      this.id = id;
      this.at = now;
    } else this.next = { id, at: now };
  }

  /** The other one takes over once the one it follows stands still; how long until then (null: nobody waits). */
  settle(now: number): number | null {
    if (!this.next) return null;
    const wait = this.at + SETTLE_MS - now;
    if (wait > 0) return wait;
    // (someone who had stopped before the one it follows did is left alone)
    if (this.next.at >= this.at) [this.id, this.at] = [this.next.id, this.next.at];
    this.next = null;
    return null;
  }
}

export interface CameraHints {
  /** Who leads outside a fight (the Main Screen remembers it, see Lead). */
  lead?: string | null;
  /** Both ends of what is being aimed, or was just struck: they have to be seen. */
  ends?: Point[];
  /** What the screen shows now: it stays there as long as that does. */
  held?: Camera | null;
  /** Something is happening on the map right now: the view keeps still, unless it can't be seen. */
  still?: boolean;
}

/** `first`, and of the others, closest first, whoever fits in with them at this scale. */
function whoFits<T extends Point>(first: Point[], others: T[], screen: { w: number; h: number }, scale: number): Point[] {
  const [lead] = first;
  const group = [...first];
  // (what has to be seen may already need it further out: nobody else makes that worse)
  const least = Math.min(scale, fitScale(box(first), screen));
  for (const t of [...others].sort((a, b) => Math.hypot(a.x - lead.x, a.y - lead.y) - Math.hypot(b.x - lead.x, b.y - lead.y))) {
    if (fitScale(box([...group, t]), screen) >= least) group.push(t);
  }
  return group;
}

const within = (c: Camera, screen: { w: number; h: number }, share: number, edge = 0) => (p: Point) =>
  Math.abs(p.x - c.x) <= (screen.w / c.scale / 2) * share - edge && Math.abs(p.y - c.y) <= (screen.h / c.scale / 2) * share - edge;

export function tableCamera(state: RoomState, screen: { w: number; h: number }, hints: CameraHints = {}): Camera {
  const miniatures = !!state.settings?.miniatures;
  const cam = state.table.camera ?? { mode: 'auto', scale: 40 };
  const fixed = trueScale(state);
  const directed: Camera = { x: state.view.x, y: state.view.y, scale: miniatures ? fixed : cam.scale };
  // Pointed by the DM: exactly there (they see the frame on their map).
  if (cam.mode === 'directed' || !screen.w || !screen.h) return directed;
  const { held, ends = [] } = hints;
  const combat = state.combat && state.combat.round > 0 ? state.combat : null;
  const current = combat ? state.tokens.find((t) => t.id === combat.order[combat.turn]?.tokenId && !t.hidden) : undefined;
  // The turn of someone the players can't see: moving would tell them where.
  if (combat && !current && held) return held;
  // Real miniatures stand on the screen: nothing moves under them while a blow lands.
  if (miniatures && hints.still && held) return held;
  const focus = autoFocus(state);
  if (!focus.length) return directed;
  const lead = current ?? focus.find((t) => t.id === hints.lead);

  if (miniatures) {
    const view = { w: screen.w / fixed, h: screen.h / fixed };
    const group = fitScale(box(focus), screen) < fixed ? biggestGroup(focus, view, lead?.id, !!current) : focus;
    return framed(group.length ? group : focus, Math.max(4, Math.min(300, fixed)), screen, state.board);
  }

  const zoom = cam.zoom ?? 1;
  // Never so far out that the whole map is smaller than the screen (grey all round).
  const fills = Math.min(MAX_AUTO_SCALE, Math.ceil(Math.max(screen.w / state.board.w, screen.h / state.board.h)));
  const scaleOf = (group: Point[]) => Math.max(4, fills, Math.min(300, Math.max(MIN_AUTO_SCALE, Math.min(MAX_AUTO_SCALE, fitScale(box(group), screen))) * zoom));
  // (nobody moved yet: where most of them stand)
  const first: Point[] = lead ? [lead, ...ends] : biggestGroup(focus, { w: screen.w / READABLE_SCALE, h: screen.h / READABLE_SCALE });
  let group = whoFits(first, focus.filter((t) => t !== lead), screen, READABLE_SCALE);
  const scale = scaleOf(group);
  // Zoomed in by the DM: only who fits that close.
  if (fitScale(box(group), screen) < scale) group = whoFits(first.slice(0, lead ? 1 : undefined), group, screen, scale);
  const want = framed(group, scale, screen, state.board);

  if (held) {
    if (hints.still && ends.every(within(held, screen, 1, 1))) return held;
    // Small steps, and turns that can be seen from here, don't move the table.
    if ((!lead || within(held, screen, CALM)(lead)) && [...ends, ...group].every(within(held, screen, 1, 1)) && held.scale >= want.scale * 0.6) return held;
  }
  return want;
}

/** Their middle in the middle, as far as the map goes. */
function framed(group: Point[], scale: number, screen: { w: number; h: number }, board: { w: number; h: number }): Camera {
  const b = box(group);
  // Rounded, so small steps of one token don't keep nudging the whole table.
  const r = (v: number) => Math.round(v * 2) / 2;
  return keepOnMap({ x: r((b.minX + b.maxX) / 2), y: r((b.minY + b.maxY) / 2), scale: Math.round(scale) }, screen, board);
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
