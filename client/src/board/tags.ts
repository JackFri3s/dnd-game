// The short name tags beside the creatures on the map. Zoomed out they grow against the map, so
// they stay readable, and those that would lie over another tag or creature go away: the one
// whose turn it is and what was tapped keep theirs.

export interface Tagged {
  id: string;
  x: number;
  y: number;
  span: number;
  label: string;
  /** Lower goes first: 0 always keeps its tag. */
  rank: number;
}

/** Where a tag stands and how big it is, for a creature one square across (map units; see Overlay.drawToken). */
export const TAG = { x: 0.34, y: 0.3, h: 0.26, font: 0.17, half: (label: string) => label.length * 0.055 + 0.08 };
/** The letters are never smaller than this on screen, as far as MOST allows. */
const SMALLEST_PX = 9;
const MOST = 2.25;

/** How big each tag is drawn (1: its own size; 0: not at all) at `scale` screen pixels a square. */
export function tagSizes(all: Tagged[], scale: number): Map<string, number> {
  const out = new Map<string, number>();
  const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
  for (const t of [...all].sort((a, b) => a.rank - b.rank)) {
    // (in quarter steps, so a pinch doesn't draw every creature again each time)
    const size = Math.max(1, Math.min(MOST, Math.ceil((SMALLEST_PX / (TAG.font * t.span * scale)) * 4) / 4));
    const [w, h] = [TAG.half(t.label) * size * t.span, (TAG.h / 2) * size * t.span];
    const [x, y] = [t.x + TAG.x * t.span, t.y + TAG.y * t.span];
    const box = { x0: x - w, y0: y - h, x1: x + w, y1: y + h };
    const over = placed.some((p) => p.x0 < box.x1 && box.x0 < p.x1 && p.y0 < box.y1 && box.y0 < p.y1);
    // (a creature's middle: a tag may touch its edge)
    const covers = all.some((o) => o.id !== t.id && o.x + 0.28 * o.span > box.x0 && o.x - 0.28 * o.span < box.x1 && o.y + 0.28 * o.span > box.y0 && o.y - 0.28 * o.span < box.y1);
    const show = t.rank === 0 || (!over && !covers);
    if (show) placed.push(box);
    out.set(t.id, show ? size : 0);
  }
  return out;
}
