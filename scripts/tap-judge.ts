// Whether one build answers taps slower than another, from several runs of each
// (scripts/tap-speed.mjs --compare). Single runs swing far too much to be judged by themselves.

/** Slower: this many times the other build's median, and at least this many ms over it. Both. */
const TIMES = 1.35;
const MS = 75;
/** An answer that never came. */
const NEVER = 10000;

export interface Run {
  rows: { who: string; name: string; answer: number | null; frozen_dm: number; frozen_phone: number; frozen_main: number }[];
  /** Each device's longest stretch of being busy, anywhere in the run. */
  longest: Record<string, number>;
}

const median = (list: number[]) => {
  const s = [...list].sort((a, b) => a - b);
  return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2;
};

/** The median over the runs of every answer, every device's longest freeze, and (only shown) every tap's freeze. */
export function medians(runs: Run[]): Map<string, number> {
  const all = new Map<string, number[]>();
  const add = (key: string, v: number) => all.set(key, [...(all.get(key) ?? []), v]);
  for (const run of runs) {
    for (const [device, ms] of Object.entries(run.longest)) add(`longest freeze ${device}`, ms);
    for (const r of run.rows) {
      add(`answer ${r.who} ${r.name}`, r.answer ?? NEVER);
      add(`freeze ${r.who} ${r.name}`, Math.max(r.frozen_dm, r.frozen_phone, r.frozen_main));
    }
  }
  return new Map([...all].map(([key, list]) => [key, median(list)]));
}

/** What is slower in `head` than in `base`, or not measured in it at all. */
export function slower(base: Run[], head: Run[]): string[] {
  const now = medians(head);
  return [...medians(base)].flatMap(([key, was]) => {
    if (key.startsWith('freeze ')) return [];
    const is = now.get(key);
    return is === undefined || (is > was * TIMES && is > was + MS) ? [key] : [];
  });
}
