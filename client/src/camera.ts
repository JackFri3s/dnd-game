// Where the Main Screen looks: what the DM points at, or (automatically) the party,
// or in combat whoever's turn it is with the creatures around them.

import type { RoomState, Token } from '../../shared/protocol.ts';
import type { Camera } from './components/MapBoard.tsx';

const PAD = 4; // map units around what's framed
const MIN_AUTO_SCALE = 18;
const MAX_AUTO_SCALE = 90;

/** True size on the table (pixels per 5 ft) from the calibration. */
export const trueScale = (state: RoomState) => state.table.pxPerMm * state.table.hexMm;

/** What the automatic camera frames right now. */
export function autoFocus(state: RoomState): Token[] {
  const combat = state.combat;
  if (combat && combat.round > 0) {
    const current = state.tokens.find((t) => t.id === combat.order[combat.turn]?.tokenId);
    if (current) {
      // The creature whose turn it is, and the fighters within 40 feet of it.
      const near = state.tokens.filter((t) => t !== current && combat.order.some((o) => o.tokenId === t.id) && Math.hypot(t.x - current.x, t.y - current.y) <= 8);
      return [current, ...near];
    }
  }
  return state.tokens.filter((t) => t.kind === 'player');
}

export function tableCamera(state: RoomState, screen: { w: number; h: number }): Camera {
  const miniatures = !!state.settings?.miniatures;
  const cam = state.table.camera ?? { mode: 'auto', scale: 40 };
  const fixed = trueScale(state);
  const directed: Camera = { x: state.view.x, y: state.view.y, scale: miniatures ? fixed : cam.scale };
  if (cam.mode === 'directed' || !screen.w) return directed;
  const focus = autoFocus(state);
  if (!focus.length) return directed;
  const xs = focus.map((t) => t.x);
  const ys = focus.map((t) => t.y);
  const minX = Math.min(...xs) - PAD;
  const maxX = Math.max(...xs) + PAD;
  const minY = Math.min(...ys) - PAD;
  const maxY = Math.max(...ys) + PAD;
  const scale = miniatures ? fixed : Math.max(MIN_AUTO_SCALE, Math.min(MAX_AUTO_SCALE, screen.w / (maxX - minX), screen.h / (maxY - minY)));
  // Rounded, so small steps of one token don't keep nudging the whole table.
  const r = (v: number) => Math.round(v * 2) / 2;
  return { x: r((minX + maxX) / 2), y: r((minY + maxY) / 2), scale: Math.round(scale) };
}
