// Encounter difficulty and experience points (2024 rules: an XP budget per character).

/** XP budget per character: [low, moderate, high], by character level 1–20. */
export const XP_BUDGET: [number, number, number][] = [
  [50, 75, 100], [100, 150, 200], [150, 225, 400], [250, 375, 500], [500, 750, 1100],
  [600, 1000, 1400], [750, 1300, 1700], [1000, 1700, 2100], [1300, 2000, 2600], [1600, 2300, 3100],
  [1900, 2900, 4100], [2200, 3700, 4700], [2600, 4200, 5400], [2900, 4900, 6200], [3300, 5400, 7800],
  [3800, 6100, 9800], [4500, 7200, 11700], [5000, 8700, 14200], [5500, 10700, 17200], [6400, 13200, 22000],
];

/** Experience needed for each level (index = level − 1). */
export const XP_FOR_LEVEL = [0, 300, 900, 2700, 6500, 14000, 23000, 34000, 48000, 64000, 85000, 100000, 120000, 140000, 165000, 195000, 225000, 265000, 305000, 355000];

/** The level a character with this much XP has reached. */
export const levelForXp = (xp: number) => {
  let level = 1;
  while (level < 20 && xp >= XP_FOR_LEVEL[level]) level++;
  return level;
};

/** XP for a challenge rating (when a monster has no XP of its own). */
const XP_BY_CR: Record<string, number> = {
  '0': 10, '0.125': 25, '0.25': 50, '0.5': 100, '1': 200, '2': 450, '3': 700, '4': 1100, '5': 1800, '6': 2300, '7': 2900, '8': 3900, '9': 5000, '10': 5900,
  '11': 7200, '12': 8400, '13': 10000, '14': 11500, '15': 13000, '16': 15000, '17': 18000, '18': 20000, '19': 22000, '20': 25000, '21': 33000, '22': 41000,
  '23': 50000, '24': 62000, '25': 75000, '26': 90000, '27': 105000, '28': 120000, '29': 135000, '30': 155000,
};
export const xpForCr = (cr: number) => XP_BY_CR[String(cr)] ?? 0;

export type Difficulty = 'trivial' | 'low' | 'moderate' | 'high' | 'deadly';

export interface Budget {
  low: number;
  moderate: number;
  high: number;
}

/** The party's XP budgets (the sum over its characters). */
export function partyBudget(levels: number[]): Budget {
  const b = { low: 0, moderate: 0, high: 0 };
  for (const l of levels) {
    const [low, moderate, high] = XP_BUDGET[Math.min(20, Math.max(1, Math.round(l))) - 1];
    b.low += low;
    b.moderate += moderate;
    b.high += high;
  }
  return b;
}

/** How hard a fight worth `xp` is for a party. */
export function difficultyOf(xp: number, budget: Budget): Difficulty {
  if (xp <= 0 || xp < budget.low * 0.5) return 'trivial';
  if (xp <= budget.low) return 'low';
  if (xp <= budget.moderate) return 'moderate';
  if (xp <= budget.high) return 'high';
  return 'deadly';
}

export const DIFFICULTY_TEXT: Record<Difficulty, string> = {
  trivial: 'Trivial: hardly a fight',
  low: 'Low: a few hits taken',
  moderate: 'Moderate: some resources spent',
  high: 'High: could drop someone',
  deadly: 'Beyond high: someone may die',
};

/** XP for each character when `total` is shared by `count` of them. */
export const shareXp = (total: number, count: number) => (count > 0 ? Math.floor(total / count) : 0);
