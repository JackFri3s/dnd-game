import { useEffect, useState, type RefObject } from 'react';

export type Covered = { top: number; right: number; bottom: number; left: number };
const NONE: Covered = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * How much of each edge of the map the floating cards cover (pixels), so the map can centre
 * on the part that shows. A card that reaches from the top edge to the bottom one is a column
 * covering the left or right edge; any other covers the top or bottom edge it is nearest to. Measured when anything changes size,
 * never per frame.
 */
export function useCovered(board: RefObject<HTMLElement | null>, cards: RefObject<HTMLElement | null>[]): Covered {
  const [covered, setCovered] = useState<Covered>(NONE);
  useEffect(() => {
    const measure = () => {
      const b = board.current?.getBoundingClientRect();
      if (!b || !b.width) return;
      const next = { ...NONE };
      for (const ref of cards) {
        const el = ref.current;
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const atTop = r.top - b.top < 48;
        const atBottom = b.bottom - r.bottom < 48;
        if (!(atTop && atBottom)) {
          if (atTop || r.top + r.height / 2 < b.top + b.height / 2) next.top = Math.max(next.top, r.bottom - b.top);
          else next.bottom = Math.max(next.bottom, b.bottom - r.top);
        } else if (r.left + r.width / 2 > b.left + b.width / 2) next.right = Math.max(next.right, b.right - r.left);
        else next.left = Math.max(next.left, r.right - b.left);
      }
      for (const k of Object.keys(next) as (keyof Covered)[]) next[k] = Math.max(0, Math.round(next[k]));
      setCovered((c) => (c.top === next.top && c.right === next.right && c.bottom === next.bottom && c.left === next.left ? c : next));
    };
    const ro = new ResizeObserver(measure);
    if (board.current) ro.observe(board.current);
    for (const ref of cards) if (ref.current) ro.observe(ref.current);
    window.addEventListener('resize', measure);
    measure();
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }); // (cheap: re-attached after each render, so cards that appear later are watched too)
  return covered;
}
