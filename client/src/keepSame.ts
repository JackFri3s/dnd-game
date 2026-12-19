/**
 * Every message from the game brings the whole state again, as brand new objects. Parts that
 * did not change are swapped back for the ones the screen already has, so that React (and the
 * map) can tell at a glance what changed: a chat message no longer looks like a moved token,
 * new doors or a new board, and the work that depends on those is skipped.
 *
 * Gives `next`, with every part that is equal to the same part of `prev` replaced by `prev`'s
 * (and `prev` itself when nothing changed at all).
 */
export function keepSame<T>(prev: unknown, next: T): T {
  if (prev === next) return next;
  if (typeof prev !== 'object' || typeof next !== 'object' || prev === null || next === null) return next;
  if (Array.isArray(next)) {
    if (!Array.isArray(prev)) return next;
    if (prev.length !== next.length) return keepEnds(prev, next) as T;
    let same = true;
    const out = next.map((v, i) => {
      const k = keepSame(prev[i], v);
      if (k !== prev[i]) same = false;
      return k;
    });
    return (same ? prev : out) as T;
  }
  if (Array.isArray(prev)) return next;
  const p = prev as Record<string, unknown>;
  const n = next as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  let same = true;
  let count = 0;
  for (const key in n) {
    count++;
    const k = keepSame(p[key], n[key]);
    if (k !== p[key] || !(key in p)) same = false;
    out[key] = k;
  }
  if (same && Object.keys(p).length !== count) same = false;
  return (same ? prev : out) as T;
}

/**
 * Lists of different lengths (something added or taken out): the same items at the start and
 * at the end are kept, so taking one thing out of a long list keeps all the others.
 */
function keepEnds(prev: unknown[], next: unknown[]): unknown[] {
  const out = next.slice();
  const min = Math.min(prev.length, next.length);
  let head = 0;
  for (; head < min; head++) {
    const k = keepSame(prev[head], next[head]);
    out[head] = k;
    if (k !== prev[head]) break;
  }
  for (let m = 1; m <= min - head; m++) {
    const k = keepSame(prev[prev.length - m], next[next.length - m]);
    if (k !== prev[prev.length - m]) break;
    out[next.length - m] = k;
  }
  return out;
}
