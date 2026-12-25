import { CODE_LETTERS } from '../../shared/protocol.ts';

// Carrying a player over to the installed app or a new phone. An installed app on an iPhone or
// iPad doesn't share what the browser remembers, so it would join as someone new. Instead the
// device they play on asks for a code, and whoever types it in there becomes the same player:
// it works once, for a few minutes, and only a player's own connection can ask for one.

export interface Carry {
  codes: { code: string; memberId: string; until: number }[];
  /** Wrong tries since the last new code: too many, and every code is void. */
  wrong: number;
}

/** Letters after the game's own code (24 to the 6th: 190 million). */
const LENGTH = 6;
const CARRY_MS = 10 * 60 * 1000;
const MAX_WRONG = 10;

export function carryCode(): string {
  // (bytes past the last whole set of letters are left out, so every letter is as likely)
  const fair = 256 - (256 % CODE_LETTERS.length);
  let out = '';
  while (out.length < LENGTH) for (const b of crypto.getRandomValues(new Uint8Array(LENGTH))) if (b < fair && out.length < LENGTH) out += CODE_LETTERS[b % CODE_LETTERS.length];
  return out;
}

/** A new code for this player (an older one of theirs no longer works). */
export function giveCarry(old: Carry | undefined, memberId: string, code: string, now: number): Carry {
  return { codes: [...(old?.codes ?? []).filter((c) => c.until > now && c.memberId !== memberId), { code, memberId, until: now + CARRY_MS }], wrong: 0 };
}

/** Someone types a code: whose it is (null: wrong, used or too old), and what is left. */
export function takeCarry(old: Carry | undefined, code: string, now: number): { memberId: string | null; left: Carry } {
  const codes = (old?.codes ?? []).filter((c) => c.until > now);
  const hit = codes.find((c) => c.code === code);
  if (hit) return { memberId: hit.memberId, left: { codes: codes.filter((c) => c !== hit), wrong: old!.wrong } };
  const wrong = (old?.wrong ?? 0) + 1;
  return { memberId: null, left: wrong >= MAX_WRONG ? { codes: [], wrong: 0 } : { codes, wrong } };
}
