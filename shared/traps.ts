import type { Point } from './geometry.ts';
import type { Ability } from './rules.ts';

// Traps: hidden until someone notices them (passive Perception as they walk by, or the
// Search action), set off by walking into them, and disarmed with thieves' tools.

export type TrapKind = 'pit' | 'spiked-pit' | 'darts' | 'needle' | 'net' | 'fire' | 'roof';

export interface Trap {
  id: string;
  kind: TrapKind;
  x: number;
  y: number;
  /** How big the trigger is (map units). */
  r: number;
  /** Someone in the party noticed it. */
  found?: boolean;
  disarmed?: boolean;
  /** It went off (pits stay open; the rest need resetting by the DM). */
  sprung?: boolean;
}

export interface TrapRules {
  name: string;
  /** Wisdom (Perception) to notice it. */
  findDc: number;
  /** Dexterity (Sleight of Hand) with thieves' tools to disarm it. */
  disarmDc: number;
  save: Ability;
  saveDc: number;
  damage: string; // "2d6 bludgeoning" (empty: none)
  /** Half damage on a successful save (otherwise none). */
  half: boolean;
  /** Given on a failed save. */
  condition?: string;
  r: number;
  /** What happens, told to the table. */
  text: string;
}

export const TRAPS: Record<TrapKind, TrapRules> = {
  pit: { name: 'Hidden pit', findDc: 15, disarmDc: 15, save: 'dex', saveDc: 13, damage: '1d6 bludgeoning', half: false, condition: 'prone', r: 0.6, text: 'The floor gives way into a pit.' },
  'spiked-pit': { name: 'Spiked pit', findDc: 15, disarmDc: 15, save: 'dex', saveDc: 13, damage: '2d10 piercing', half: false, condition: 'prone', r: 0.6, text: 'The floor gives way onto spikes below.' },
  darts: { name: 'Poison darts', findDc: 15, disarmDc: 15, save: 'dex', saveDc: 13, damage: '3d4 poison', half: true, condition: 'poisoned', r: 0.5, text: 'Darts shoot out of the walls.' },
  needle: { name: 'Poison needle', findDc: 15, disarmDc: 15, save: 'con', saveDc: 13, damage: '1d10 poison', half: true, condition: 'poisoned', r: 0.4, text: 'A needle springs out.' },
  net: { name: 'Falling net', findDc: 10, disarmDc: 10, save: 'dex', saveDc: 10, damage: '', half: false, condition: 'restrained', r: 1.2, text: 'A net drops from the ceiling.' },
  fire: { name: 'Fire jet', findDc: 15, disarmDc: 15, save: 'dex', saveDc: 15, damage: '3d6 fire', half: true, r: 0.6, text: 'Flames roar out of a hidden nozzle.' },
  roof: { name: 'Collapsing roof', findDc: 15, disarmDc: 15, save: 'dex', saveDc: 13, damage: '4d6 bludgeoning', half: true, condition: 'prone', r: 1, text: 'The ceiling comes down.' },
};

export const TRAP_KINDS = Object.keys(TRAPS) as TrapKind[];

/** Whether a move from a to b passes over the trap's trigger. */
export function crossesTrap(t: Pick<Trap, 'x' | 'y' | 'r'>, a: Point, b: Point): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy || 1;
  const k = Math.max(0, Math.min(1, ((t.x - a.x) * dx + (t.y - a.y) * dy) / len2));
  // Starting on it doesn't set it off again (you're already there).
  if (Math.hypot(a.x - t.x, a.y - t.y) < t.r) return false;
  return Math.hypot(a.x + dx * k - t.x, a.y + dy * k - t.y) < t.r;
}

/** Whether the trap can still go off. */
export const armed = (t: Trap) => !t.disarmed && !t.sprung;
