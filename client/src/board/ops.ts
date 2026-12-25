// The map that never moves, as a plain list of things to paint (a "display list"): made on the
// page from the map's drawing (walk.ts reads it from the drawn SVG, with the stylesheet's
// colours), painted into tiles by the 2D canvas (paint.ts, in a worker). Everything here can be
// sent to a worker: numbers, strings and arrays only.

import type { CoatRef } from './coat.ts';

/** A 2D transform [a, b, c, d, e, f], as in DOMMatrix: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type M = [number, number, number, number, number, number];

export const ID: M = [1, 0, 0, 1, 0, 0];

/** a × b: first b, then a. */
export function mul(a: M, b: M): M {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

const isId = (m: M) => m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0;

/** How much a transform grows lengths (the larger of its two scales). */
export const scaleOf = (m: M) => Math.max(Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3]));

/** A box after a transform (the box around its four turned corners). */
export function boxThrough(m: M, x0: number, y0: number, x1: number, y1: number): Box {
  if (isId(m)) return { x0, y0, x1, y1 };
  const xs = [x0, x1, x1, x0];
  const ys = [y0, y0, y1, y1];
  let bx0 = Infinity;
  let by0 = Infinity;
  let bx1 = -Infinity;
  let by1 = -Infinity;
  for (let i = 0; i < 4; i++) {
    const x = m[0] * xs[i] + m[2] * ys[i] + m[4];
    const y = m[1] * xs[i] + m[3] * ys[i] + m[5];
    if (x < bx0) bx0 = x;
    if (x > bx1) bx1 = x;
    if (y < by0) by0 = y;
    if (y > by1) by1 = y;
  }
  return { x0: bx0, y0: by0, x1: bx1, y1: by1 };
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * A colour (any CSS colour), a repeating pattern (by number, see Pattern), or a gradient (its
 * numbers in the frame of the shape it fills).
 */
export type Paint = string | { pat: number } | { grad: Gradient };

export interface Gradient {
  /** Centre and radius (radial) or start and end (linear). */
  radial: [number, number, number] | null;
  linear: [number, number, number, number] | null;
  stops: [number, string][];
}

export interface Stroke {
  paint: Paint;
  alpha: number;
  width: number;
  cap: CanvasLineCap;
  join: CanvasLineJoin;
  miter: number;
  dash: number[] | null;
  dashOffset: number;
}

/** A shape that cuts what is drawn (SVG path data in its frame `m`). */
export interface Clip {
  d: string;
  m: M;
}

/**
 * One thing to paint. `clip`: cut to a shape (things in a group that is only cut, as a whole
 * map cut to its edges, carry it each, so the painter can still find them by where they are).
 */
export type Op = (
  /** A shape (SVG path data, in its own frame `m`). */
  | { k: 'path'; d: string; m: M; fill: Paint | null; fillAlpha: number; rule: CanvasFillRule; stroke: Stroke | null; strokeFirst: boolean }
  /** A line of text, at (x, y) in its frame; `size` in map units. */
  | {
      k: 'text';
      text: string;
      x: number;
      y: number;
      m: M;
      family: string;
      weight: string;
      style: string;
      size: number;
      align: CanvasTextAlign;
      spacing: number;
      fill: Paint | null;
      fillAlpha: number;
      stroke: Stroke | null;
      strokeFirst: boolean;
    }
  /** A picture (by number, see Scene.images), or a part of one (sx…sh in its pixels), filling the box x, y, w, h. `coat`: made over first (coat.ts). */
  | { k: 'image'; coat?: CoatRef; img: number; src: [number, number, number, number] | null; x: number; y: number; w: number; h: number; m: M; alpha: number; blend: GlobalCompositeOperation }
  /**
   * The squares (w × h of them): lines `px` tile pixels wide, only on tiles with at least
   * `minPx` pixels a square (hidden when zoomed far out).
   */
  | { k: 'grid'; w: number; h: number; colour: string; alpha: number; px: number; minPx: number; /** fainter when zoomed out, down to this share of alpha */ fade?: number }
  /**
   * The colour grade of the hour over everything painted before it, in the map's w × h
   * (CSS filters saturate, then contrast, then brightness; then a gain per channel).
   */
  | { k: 'grade'; w: number; h: number; saturate: number; contrast: number; brightness: number; gain: [number, number, number] }
  /** Things painted together: see-through as a whole, cut to a shape, or masked by a picture. */
  | {
      k: 'group';
      alpha: number;
      blend: GlobalCompositeOperation;
      clip: Clip | null;
      mask: { img: number; x: number; y: number; w: number; h: number; m: M } | null;
      ops: Op[];
    }
) & { clip?: Clip | null };

/** A repeating pattern: one tile of w × h (in the pattern's frame), turned by `m`, drawn by `ops`. */
export interface Pattern {
  w: number;
  h: number;
  m: M;
  ops: Op[];
  /** When the tile is just one picture filling it (the art's textures): painted straight from the picture. */
  image: number | null;
}

/** A picture: its address (data:, blob: or a file) and, for masks, whether its brightness is the mask. */
export interface ImageRes {
  src: string;
  luminance: boolean;
  /** The size the drawing gives it (parts of it, `src` in an image op, are in these units). */
  w: number;
  h: number;
  /** Made over for snow or desert when loaded (coat.ts). */
  coat?: CoatRef;
}

/** A picture ready to paint (decoded; masks already turned into see-through pictures). */
export type Bitmaps = (ImageBitmap | null)[];
