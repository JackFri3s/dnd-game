import { SEATS } from '../../shared/protocol.ts';
import type { Member, Side } from '../../shared/protocol.ts';

/** How far to turn text on the Main Screen so it faces a player on that side. */
export const SIDE_ROTATION: Record<Side, number> = {
  bottom: 0,
  right: -90,
  top: 180,
  left: 90,
};

/**
 * Which side of the table a player's text faces on the Main Screen: their seat's side, or
 * the bottom edge (the usual way up) when they didn't choose a seat.
 */
export function facingSide(member: Pick<Member, 'seat' | 'autoSeat'> | undefined): Side {
  if (!member?.seat || member.autoSeat) return 'bottom';
  return SEATS.find((s) => s.id === member.seat)?.side ?? 'bottom';
}

export function seatNumber(seat: string | null) {
  return SEATS.findIndex((s) => s.id === seat) + 1;
}

/** Arrows showing where the controls panel is (and the button moves it on). */
export const SIDE_ICON = { bottom: '⇄', right: '⇄', top: '⇄', left: '⇄' } as const;
