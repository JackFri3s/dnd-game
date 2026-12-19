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
    let same = prev.length === next.length;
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
