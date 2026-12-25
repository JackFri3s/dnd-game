// Paints the map's display list (ops.ts) into tiles with the browser's 2D canvas. Runs in a worker
// where it can (painter.ts), so the page keeps moving while tiles are made. Big shapes are cut
// into their parts and filed by where they are, so a tile only paints what touches it; when the
// map changes (a door opens, the DM edits) only the changed things are filed again, and the
// tiles they touch are named so they can be painted again.

import { coatPixels, type CoatRef } from './coat.ts';
import { boxThrough, mul, scaleOf, type Bitmaps, type Box, type M, type Op, type Paint, type Pattern, type Stroke } from './ops.ts';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;

/** Zoom steps: a tile at step k has 2^k pixels a square (16 to 512). */
const MIN_STEP = 4;
const MAX_STEP = 9;

/** How long after a small change the tiles and the overview under its patches wait to be painted again (ms). */
export const PATCH_REST = 1200;

/** The zoom step for a camera scale (pixels a square) and pixel ratio: the nearest to one tile pixel a screen pixel. */
export function stepFor(scale: number, resolution: number): number {
  return Math.min(MAX_STEP, Math.max(MIN_STEP, Math.round(Math.log2(scale * resolution))));
}

/**
 * The pixel ratio the map draws at: the screen's, but at most 2 (1.5 on phones with 2 GB or
 * less). `asked` (from `?res=` on the page's address) tries another, from 0.5 to the screen's own.
 */
export function cappedResolution(dpr: number, memoryGb: number | undefined, asked: string | null = null): number {
  const screen = dpr || 1;
  const wanted = Number(asked);
  if (asked && wanted >= 0.5) return Math.min(screen, wanted);
  return Math.min(screen, memoryGb !== undefined && memoryGb <= 2 ? 1.5 : 2);
}

const NUM = /-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;

/**
 * The parts of a path ("M…" shapes, each with the holes that follow inside it) and their boxes.
 * As canvas fills them, a shape lying inside the shape before it may be a hole in it, so such
 * shapes stay with the one before (`inside` says whether a point is inside a shape).
 */
export function splitPath(
  d: string,
  pad: number,
  inside: (shape: string, x: number, y: number) => boolean = () => true,
): { d: string; holes: boolean; x0: number; y0: number; x1: number; y1: number }[] {
  const out: { d: string; holes: boolean; x0: number; y0: number; x1: number; y1: number }[] = [];
  const re = /([MmLlHhVvQqTtSsAaCcZz])([^MmLlHhVvQqTtSsAaCcZz]*)/g;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  type Part = { start: number; end: number; mx: number; my: number; x0: number; y0: number; x1: number; y1: number };
  let cur: Omit<Part, 'end'> | null = null;
  const parts: Part[] = [];
  const add = (x: number, y: number, r = 0) => {
    if (!cur) cur = { start: 0, mx: x, my: y, x0: x, y0: y, x1: x, y1: y };
    if (x - r < cur.x0) cur.x0 = x - r;
    if (y - r < cur.y0) cur.y0 = y - r;
    if (x + r > cur.x1) cur.x1 = x + r;
    if (y + r > cur.y1) cur.y1 = y + r;
  };
  let m: RegExpExecArray | null;
  while ((m = re.exec(d))) {
    const c = m[1];
    const n = (m[2].match(NUM) ?? []).map(Number);
    const abs = c === c.toUpperCase();
    const C = c.toUpperCase();
    if (C === 'M') {
      if (cur) parts.push({ ...(cur as Omit<Part, 'end'>), end: m.index });
      const x = abs ? n[0] : cx + n[0];
      const y = abs ? n[1] : cy + n[1];
      cur = { start: m.index, mx: x, my: y, x0: x, y0: y, x1: x, y1: y };
      cx = sx = x;
      cy = sy = y;
      for (let k = 2; k + 1 < n.length; k += 2) {
        cx = abs ? n[k] : cx + n[k];
        cy = abs ? n[k + 1] : cy + n[k + 1];
        add(cx, cy);
      }
    } else if (C === 'L' || C === 'T') {
      for (let k = 0; k + 1 < n.length; k += 2) {
        cx = abs ? n[k] : cx + n[k];
        cy = abs ? n[k + 1] : cy + n[k + 1];
        add(cx, cy);
      }
    } else if (C === 'H') {
      for (const v of n) add((cx = abs ? v : cx + v), cy);
    } else if (C === 'V') {
      for (const v of n) add(cx, (cy = abs ? v : cy + v));
    } else if (C === 'Q' || C === 'C' || C === 'S') {
      const step = C === 'Q' ? 4 : C === 'S' ? 4 : 6;
      for (let k = 0; k + step - 1 < n.length; k += step) {
        for (let p = 0; p < step; p += 2) add(abs ? n[k + p] : cx + n[k + p], abs ? n[k + p + 1] : cy + n[k + p + 1]);
        cx = abs ? n[k + step - 2] : cx + n[k + step - 2];
        cy = abs ? n[k + step - 1] : cy + n[k + step - 1];
      }
    } else if (C === 'A') {
      for (let k = 0; k + 6 < n.length; k += 7) {
        const r = Math.max(Math.abs(n[k]), Math.abs(n[k + 1]));
        const px = cx;
        const py = cy;
        cx = abs ? n[k + 5] : cx + n[k + 5];
        cy = abs ? n[k + 6] : cy + n[k + 6];
        // (an arc stays within its radius of both ends)
        add(px, py, r);
        add(cx, cy, r);
      }
    } else if (C === 'Z') {
      cx = sx;
      cy = sy;
    }
  }
  if (cur) parts.push({ ...(cur as Omit<Part, 'end'>), end: d.length });
  for (let i = 0; i < parts.length; ) {
    const p = parts[i];
    let j = i + 1;
    const shape = () => d.slice(p.start, p.end);
    const within = (q: Part) =>
      q.x0 >= p.x0 && q.y0 >= p.y0 && q.x1 <= p.x1 && q.y1 <= p.y1 && inside(shape(), q.mx, q.my) && inside(shape(), (q.x0 + q.x1) / 2, (q.y0 + q.y1) / 2);
    while (j < parts.length && within(parts[j])) j++;
    out.push({ d: d.slice(p.start, parts[j - 1].end), holes: j - i > 1, x0: p.x0 - pad, y0: p.y0 - pad, x1: p.x1 + pad, y1: p.y1 + pad });
    i = j;
  }
  return out;
}

/** A piece of the map filed by place: a part of a path, or a whole op. */
interface Piece {
  id: number;
  /** The part's path data (a path cut into parts), or '' for the whole op. */
  d: string;
  holes: boolean;
  box: Box;
  path?: Path2D;
}

interface Stored {
  op: Op;
  pieces: Piece[];
  box: Box;
}

/** Made-over pictures are kept at most this big (pixels). */
const COAT_SIDE = 480;

/** Cells of the index, in squares. */
const CELL = 8;

const strokePad = (s: Stroke | null, m: M) => (s ? (s.width * scaleOf(m) * Math.max(1, s.join === 'miter' ? Math.min(s.miter, 3) : 1)) / 2 + 0.02 : 0.02);

/** The box of an op (in map units). */
function opBox(op: Op): Box {
  switch (op.k) {
    case 'path': {
      const parts = splitPath(op.d, 0, () => false);
      let b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      for (const p of parts) b = union(b, p);
      const t = boxThrough(op.m, b.x0, b.y0, b.x1, b.y1);
      const pad = strokePad(op.stroke, op.m);
      return { x0: t.x0 - pad, y0: t.y0 - pad, x1: t.x1 + pad, y1: t.y1 + pad };
    }
    case 'text': {
      const w = (op.text.length * (op.size * 0.62 + op.spacing) + (op.stroke?.width ?? 0)) * 1.1;
      const x0 = op.align === 'center' ? op.x - w / 2 : op.align === 'right' || op.align === 'end' ? op.x - w : op.x;
      return grow(boxThrough(op.m, x0, op.y - op.size * 1.1, x0 + w, op.y + op.size * 0.4), 0.05);
    }
    case 'image':
      return grow(boxThrough(op.m, op.x, op.y, op.x + op.w, op.y + op.h), 0.02);
    case 'grid':
    case 'grade':
      return { x0: -0.1, y0: -0.1, x1: op.w + 0.1, y1: op.h + 0.1 };
    case 'group': {
      let b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      for (const o of op.ops) b = union(b, opBox(o));
      if (op.clip) {
        const parts = splitPath(op.clip.d, 0, () => false);
        let c = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
        for (const p of parts) c = union(c, p);
        const t = boxThrough(op.clip.m, c.x0, c.y0, c.x1, c.y1);
        b = { x0: Math.max(b.x0, t.x0), y0: Math.max(b.y0, t.y0), x1: Math.min(b.x1, t.x1), y1: Math.min(b.y1, t.y1) };
      }
      return b;
    }
  }
}

const union = (a: Box, b: Box): Box => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
export const boxesMeet = (a: Box, b: Box) => a.x1 > b.x0 && a.x0 < b.x1 && a.y1 > b.y0 && a.y0 < b.y1;
const grow = (b: Box, r: number): Box => ({ x0: b.x0 - r, y0: b.y0 - r, x1: b.x1 + r, y1: b.y1 + r });
const meets = (b: Box, x: number, y: number, w: number, h: number) => b.x1 > x && b.y1 > y && b.x0 < x + w && b.y0 < y + h;
const empty = (b: Box) => !(b.x1 > b.x0 && b.y1 > b.y0);

/** The map's things, filed by place, and the canvas work to paint them. */
export class TilePainter {
  private stored = new Map<number, Stored>();
  private order: number[] = [];
  private rank = new Map<number, number>();
  private cells = new Map<number, Piece[]>();
  private patterns: Pattern[] = [];
  private patternCache = new Map<string, CanvasPattern | null>();
  private bitmaps: Bitmaps = [];
  private probe: Ctx;
  private scratch: AnyCanvas | null = null;
  /** Where each mask picture shows anything, in cells of a few of its pixels (see `maskBox`). */
  private occupied = new Map<number, { gw: number; gh: number; cells: Uint8Array } | null>();
  private makeCanvas: (w: number, h: number) => AnyCanvas;
  /** Everything painted, as one box. */
  area: Box = { x0: 0, y0: 0, x1: 0, y1: 0 };

  constructor(makeCanvas: (w: number, h: number) => AnyCanvas) {
    this.makeCanvas = makeCanvas;
    this.probe = makeCanvas(1, 1).getContext('2d') as Ctx;
  }

  /** The pictures (by number) and the sizes the drawing gives them. */
  setBitmaps(b: Bitmaps, declared: { w: number; h: number }[], anew = false) {
    this.bitmaps = b;
    this.declared = declared;
    this.patternCache.clear();
    if (anew) {
      this.coats.clear();
      this.occupied.clear();
    }
    for (const k of this.coats.keys()) if (!b[Number(k.split('/')[1])]) this.coats.delete(k);
    for (const n of [...this.occupied.keys()]) if (!b[n]) this.occupied.delete(n);
  }

  /**
   * The map now: its ops in drawing order (by id) and the ops not seen before. Returns the boxes
   * that changed (where tiles must be painted again). `patterns`: null when they are as they were.
   */
  update(order: number[], added: { id: number; op: Op }[], patterns: Pattern[] | null): Box[] {
    const dirty: Box[] = [];
    if (patterns) {
      this.patterns = patterns;
      this.patternCache.clear();
    }
    const keep = new Set(order);
    for (const [id, s] of this.stored)
      if (!keep.has(id)) {
        this.stored.delete(id);
        if (empty(s.box)) continue;
        dirty.push(s.box);
        for (const p of s.pieces)
          for (const key of cellsOf(p.box)) {
            const left = this.cells.get(key)?.filter((q) => q !== p);
            if (left?.length) this.cells.set(key, left);
            else this.cells.delete(key);
          }
      }
    for (const { id, op } of added) {
      const s = this.file(id, op);
      this.stored.set(id, s);
      if (empty(s.box)) continue;
      dirty.push(s.box);
      for (const p of s.pieces)
        for (const key of cellsOf(p.box)) {
          const list = this.cells.get(key);
          if (list) list.push(p);
          else this.cells.set(key, [p]);
        }
    }
    this.order = order.filter((id) => this.stored.has(id));
    this.rank = new Map(this.order.map((id, i) => [id, i]));
    let area = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const id of this.order) {
      const s = this.stored.get(id)!;
      if (!empty(s.box)) area = union(area, s.box);
    }
    this.area = empty(area) ? { x0: 0, y0: 0, x1: 1, y1: 1 } : area;
    return dirty;
  }

  /** An op cut into pieces (big paths in their own frame into their parts; others whole). */
  private file(id: number, op: Op): Stored {
    const box = opBox(op);
    if (op.k === 'path' && op.d.length > 2000 && op.m[1] === 0 && op.m[2] === 0) {
      const pad = strokePad(op.stroke, op.m);
      const ctx = this.probe;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const inside = (shape: string, x: number, y: number) => ctx.isPointInPath(new Path2D(shape), x, y);
      const pieces = splitPath(op.d, 0, op.fill ? inside : () => false).map((s) => {
        const b = boxThrough(op.m, s.x0, s.y0, s.x1, s.y1);
        return { id, d: s.d, holes: s.holes, box: grow(b, pad) };
      });
      return { op, pieces, box };
    }
    return { op, pieces: [{ id, d: '', holes: false, box }], box };
  }

  /** Paints the world rectangle (x, y, w × h squares) at `px` pixels a square. */
  paint(ctx: Ctx, px: number, x: number, y: number, w: number, h: number) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    // (pictures are made at 160 px a square and drawn at 16 to 512: the browser's best filter
    // when shrinking them, so their fine lines stay crisp instead of breaking into noise)
    ctx.imageSmoothingQuality = 'high';
    const base: M = [px, 0, 0, px, -x * px, -y * px];
    const seen = new Set<Piece>();
    const found: Piece[] = [];
    for (let cy = Math.floor(y / CELL); cy <= Math.floor((y + h) / CELL); cy++)
      for (let cx = Math.floor(x / CELL); cx <= Math.floor((x + w) / CELL); cx++) {
        for (const p of this.cells.get(cellKey(cx, cy)) ?? []) {
          if (seen.has(p)) continue;
          seen.add(p);
          if (meets(p.box, x, y, w, h)) found.push(p);
        }
      }
    const rank = this.rank;
    found.sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
    const view = { x, y, w, h };
    for (let i = 0; i < found.length; ) {
      const p = found[i];
      const op = this.stored.get(p.id)!.op;
      if (!p.d || op.k !== 'path') {
        this.draw(ctx, op, base, view);
        i++;
        continue;
      }
      // Parts of one path that follow each other are painted together (shapes with holes alone).
      let j = i;
      const path = new Path2D();
      if (p.holes) {
        path.addPath(this.pathOf(p));
        j++;
      } else {
        while (j < found.length && found[j].id === p.id && found[j].d && !found[j].holes) path.addPath(this.pathOf(found[j++]));
      }
      this.clipped(ctx, op, base, view, () => this.drawPath(ctx, op, base, path, false));
      i = j;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  private pathOf(p: Piece): Path2D {
    return (p.path ??= new Path2D(p.d));
  }

  private setT(ctx: Ctx, m: M) {
    ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
  }

  /** Paints `fn` cut to the op's clip (none needed where the view lies inside a clip that is a plain rectangle). */
  private clipped(ctx: Ctx, op: Op, base: M, view: { x: number; y: number; w: number; h: number }, fn: () => void) {
    const clip = op.k === 'group' ? null : op.clip;
    if (!clip || rectHolds(clip, view)) return fn();
    ctx.save();
    this.setT(ctx, mul(base, clip.m));
    ctx.clip(this.clipPath(clip.d));
    fn();
    ctx.restore();
  }

  private clipPaths = new Map<string, Path2D>();
  private clipPath(d: string) {
    let p = this.clipPaths.get(d);
    if (!p) {
      if (this.clipPaths.size > 200) this.clipPaths.clear();
      this.clipPaths.set(d, (p = new Path2D(d)));
    }
    return p;
  }

  private draw(ctx: Ctx, op: Op, base: M, view: { x: number; y: number; w: number; h: number }) {
    if (op.k !== 'group' && op.clip) return this.clipped(ctx, op, base, view, () => this.drawOne(ctx, op, base, view));
    this.drawOne(ctx, op, base, view);
  }

  private drawOne(ctx: Ctx, op: Op, base: M, view: { x: number; y: number; w: number; h: number }) {
    if (op.k === 'path') {
      this.drawPath(ctx, op, base, null, op.rule === 'evenodd');
    } else if (op.k === 'text') {
      this.drawText(ctx, op, base);
    } else if (op.k === 'grid') {
      const px = base[0];
      if (px < op.minPx) return;
      // Only the lines in the tile, each on whole pixels.
      const x0 = Math.max(0, Math.floor(view.x));
      const x1 = Math.min(op.w, Math.ceil(view.x + view.w));
      const y0 = Math.max(0, Math.floor(view.y));
      const y1 = Math.min(op.h, Math.ceil(view.y + view.h));
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      // (fainter while the squares are small, so a zoomed-out picture isn't crossed by a net of lines)
      const far = op.fade == null ? 1 : op.fade + (1 - op.fade) * Math.min(1, Math.max(0, (px - op.minPx) / (op.minPx * 3)));
      ctx.globalAlpha = op.alpha * far;
      ctx.fillStyle = op.colour;
      const lw = Math.max(1, Math.round(op.px));
      const top = Math.round(base[5] + y0 * px);
      const bottom = Math.round(base[5] + Math.min(op.h, y1) * px);
      const left = Math.round(base[4] + x0 * px);
      const right = Math.round(base[4] + Math.min(op.w, x1) * px);
      for (let gx = x0; gx <= x1; gx++) ctx.fillRect(Math.round(base[4] + gx * px) - (lw >> 1), top, lw, bottom - top);
      for (let gy = y0; gy <= y1; gy++) ctx.fillRect(left, Math.round(base[5] + gy * px) - (lw >> 1), right - left, lw);
      ctx.globalAlpha = 1;
    } else if (op.k === 'grade') {
      gradeCanvas(ctx, op);
    } else if (op.k === 'image') {
      const bmp = this.bitmaps[op.img];
      if (!bmp) return;
      const res = bmp;
      this.setT(ctx, mul(base, op.m));
      ctx.globalAlpha = op.alpha;
      ctx.globalCompositeOperation = op.blend;
      if (op.src) {
        const kx = res.width / Math.max(1e-6, this.declared[op.img]?.w ?? res.width);
        const ky = res.height / Math.max(1e-6, this.declared[op.img]?.h ?? res.height);
        const at = [op.src[0] * kx, op.src[1] * ky, op.src[2] * kx, op.src[3] * ky] as const;
        const made = op.coat && this.coated(op.img, bmp, at, op.coat, op.w, op.h);
        if (made) ctx.drawImage(made, op.x, op.y, op.w, op.h);
        else ctx.drawImage(bmp, ...at, op.x, op.y, op.w, op.h);
      } else ctx.drawImage(bmp, op.x, op.y, op.w, op.h);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    } else {
      this.drawGroup(ctx, op, base, view);
    }
  }

  /** Parts of the atlases made over (snow on a tree), kept: each is made once. */
  private coats = new Map<string, AnyCanvas>();
  private coated(img: number, bmp: ImageBitmap, [x, y, w, h]: readonly [number, number, number, number], coat: CoatRef, uw: number, uh: number): AnyCanvas {
    const key = `${coat}/${img}/${x}/${y}`;
    let c = this.coats.get(key);
    if (!c) {
      // (plenty for the biggest trees, and small enough to keep on a phone)
      const k = Math.min(1, COAT_SIDE / Math.max(w, h));
      c = this.makeCanvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
      const ctx = c.getContext('2d', { willReadFrequently: true } as CanvasRenderingContext2DSettings) as Ctx;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bmp, x, y, w, h, 0, 0, c.width, c.height);
      const data = ctx.getImageData(0, 0, c.width, c.height);
      coatPixels(data.data, c.width, c.height, coat, uw, uh);
      ctx.putImageData(data, 0, 0);
      this.coats.set(key, c);
    }
    return c;
  }

  /** The sizes the drawing gives its pictures (parts of them are in these units). */
  declared: { w: number; h: number }[] = [];

  private drawGroup(ctx: Ctx, op: Extract<Op, { k: 'group' }>, base: M, view: { x: number; y: number; w: number; h: number }) {
    const kids = op.ops.filter((o) => meets(opBox(o), view.x, view.y, view.w, view.h));
    if (!kids.length) return;
    const simple = op.alpha === 1 && op.blend === 'source-over' && !op.mask;
    if (simple) {
      ctx.save();
      if (op.clip) {
        this.setT(ctx, mul(base, op.clip.m));
        ctx.clip(new Path2D(op.clip.d));
      }
      for (const k of kids) this.draw(ctx, k, base, view);
      ctx.restore();
      return;
    }
    // See-through as a whole, or masked: painted on a scratch canvas first. A mask's empty parts
    // are skipped: only the box where it shows anything is painted (ground masks: roads, patches).
    let [rx, ry, W, H] = [0, 0, ctx.canvas.width, ctx.canvas.height];
    if (op.mask) {
      const box = this.maskBox(op.mask, base, W, H);
      if (box === 'empty') return;
      if (box) [rx, ry, W, H] = box;
    }
    const CW = ctx.canvas.width;
    const CH = ctx.canvas.height;
    if (!this.scratch || this.scratch.width < CW || this.scratch.height < CH) this.scratch = this.makeCanvas(CW, CH);
    const s = this.scratch.getContext('2d') as Ctx;
    s.imageSmoothingQuality = 'high';
    s.setTransform(1, 0, 0, 1, 0, 0);
    s.globalAlpha = 1;
    s.globalCompositeOperation = 'source-over';
    s.clearRect(rx, ry, W, H);
    s.save();
    if (W < CW || H < CH) {
      s.beginPath();
      s.rect(rx, ry, W, H);
      s.clip();
    }
    if (op.clip) {
      this.setT(s, mul(base, op.clip.m));
      s.clip(new Path2D(op.clip.d));
    }
    // (a scratch canvas is in use: groups inside groups paint straight on it)
    const outer = this.scratch;
    this.scratch = null;
    for (const k of kids) this.draw(s, k, base, view);
    this.scratch = outer;
    s.restore();
    if (op.mask) {
      const bmp = this.bitmaps[op.mask.img];
      if (bmp) {
        s.save();
        if (W < CW || H < CH) {
          s.beginPath();
          s.rect(rx, ry, W, H);
          s.clip();
        }
        this.setT(s, mul(base, op.mask.m));
        s.globalCompositeOperation = 'destination-in';
        s.drawImage(bmp, op.mask.x, op.mask.y, op.mask.w, op.mask.h);
        s.restore();
      }
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = op.alpha;
    ctx.globalCompositeOperation = op.blend;
    ctx.drawImage(this.scratch!, rx, ry, W, H, rx, ry, W, H);
    ctx.restore();
  }

  /**
   * The part of the tile (device pixels: x, y, w, h) where a mask shows anything, 'empty' when
   * it shows nothing there, or null to paint it all (a turned mask, or one not read yet).
   */
  private maskBox(mask: NonNullable<Extract<Op, { k: 'group' }>['mask']>, base: M, CW: number, CH: number): [number, number, number, number] | 'empty' | null {
    const bmp = this.bitmaps[mask.img];
    const m = mul(base, mask.m);
    if (!bmp || m[1] !== 0 || m[2] !== 0 || m[0] <= 0 || m[3] <= 0) return null;
    const C = 4;
    let occ = this.occupied.get(mask.img);
    if (occ === undefined) {
      occ = null;
      if (bmp.width * bmp.height <= 4_000_000) {
        const c = this.makeCanvas(bmp.width, bmp.height);
        const x = c.getContext('2d', { willReadFrequently: true } as CanvasRenderingContext2DSettings) as Ctx;
        x.drawImage(bmp, 0, 0);
        const d = x.getImageData(0, 0, bmp.width, bmp.height).data;
        const gw = Math.ceil(bmp.width / C);
        const gh = Math.ceil(bmp.height / C);
        const cells = new Uint8Array(gw * gh);
        for (let py = 0; py < bmp.height; py++)
          for (let px = 0; px < bmp.width; px++) if (d[(py * bmp.width + px) * 4 + 3] > 2) cells[Math.floor(py / C) * gw + Math.floor(px / C)] = 1;
        occ = { gw, gh, cells };
      }
      this.occupied.set(mask.img, occ);
    }
    if (!occ) return null;
    // Device pixels a mask pixel, and where its pixel 0,0 lands.
    const sx = (m[0] * mask.w) / bmp.width;
    const sy = (m[3] * mask.h) / bmp.height;
    const ox = m[0] * mask.x + m[4];
    const oy = m[3] * mask.y + m[5];
    // The tile in mask cells (a cell more all round: the picture is smoothed when stretched).
    const c0 = Math.max(0, Math.floor(-ox / sx / C) - 1);
    const r0 = Math.max(0, Math.floor(-oy / sy / C) - 1);
    const c1 = Math.min(occ.gw - 1, Math.floor((CW - ox) / sx / C) + 1);
    const r1 = Math.min(occ.gh - 1, Math.floor((CH - oy) / sy / C) + 1);
    let [a0, b0, a1, b1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++)
        if (occ.cells[r * occ.gw + c]) {
          if (c < a0) a0 = c;
          if (c > a1) a1 = c;
          if (r < b0) b0 = r;
          if (r > b1) b1 = r;
        }
    if (a1 < a0) return 'empty';
    const x0 = Math.max(0, Math.floor(ox + (a0 - 1) * C * sx));
    const y0 = Math.max(0, Math.floor(oy + (b0 - 1) * C * sy));
    const x1 = Math.min(CW, Math.ceil(ox + (a1 + 2) * C * sx));
    const y1 = Math.min(CH, Math.ceil(oy + (b1 + 2) * C * sy));
    if (x1 <= x0 || y1 <= y0) return 'empty';
    return [x0, y0, x1 - x0, y1 - y0];
  }

  /** A fill or stroke style: a colour, a pattern (made at the pixels it needs), or a gradient. */
  private style(ctx: Ctx, paint: Paint, devScale: number): string | CanvasPattern | CanvasGradient | null {
    if (typeof paint === 'string') return paint;
    if ('grad' in paint) {
      const g = paint.grad;
      const grad = g.radial ? ctx.createRadialGradient(g.radial[0], g.radial[1], 0, g.radial[0], g.radial[1], g.radial[2]) : ctx.createLinearGradient(...(g.linear ?? [0, 0, 1, 0]));
      for (const [o, c] of g.stops) grad.addColorStop(o, c);
      return grad;
    }
    const pat = this.patterns[paint.pat];
    if (!pat || pat.w <= 0 || pat.h <= 0) return null;
    if (pat.image !== null) {
      const bmp = this.bitmaps[pat.image];
      if (!bmp) return null;
      const key = `i${paint.pat}`;
      let p = this.patternCache.get(key);
      if (p === undefined) {
        p = ctx.createPattern(bmp, 'repeat');
        this.patternCache.set(key, p);
      }
      p?.setTransform(toDom(mul(pat.m, [pat.w / bmp.width, 0, 0, pat.h / bmp.height, 0, 0])));
      return p;
    }
    // A drawn pattern: one tile painted at about the pixels a unit it is seen at (a power of two).
    // (Up to 2048 pixels: a tile at exactly the pixels it's seen at is filled by a quick copy, not
    // resampled; big ground textures need that size when zoomed in.)
    const want = devScale * scaleOf(pat.m);
    const r = 2 ** Math.round(Math.log2(Math.max(1, want)));
    const cw = Math.max(1, Math.min(2048, Math.round(pat.w * r)));
    const ch = Math.max(1, Math.min(2048, Math.round(pat.h * r)));
    const key = `${paint.pat}@${cw}x${ch}`;
    let p = this.patternCache.get(key);
    if (p === undefined) {
      const c = this.makeCanvas(cw, ch);
      const cx = c.getContext('2d') as Ctx;
      const base: M = [cw / pat.w, 0, 0, ch / pat.h, 0, 0];
      for (const o of pat.ops) this.draw(cx, o, base, { x: -1e9, y: -1e9, w: 2e9, h: 2e9 });
      p = ctx.createPattern(c, 'repeat');
      this.patternCache.set(key, p);
    }
    p?.setTransform(toDom(mul(pat.m, [pat.w / cw, 0, 0, pat.h / ch, 0, 0])));
    return p;
  }

  private drawPath(ctx: Ctx, op: Extract<Op, { k: 'path' }>, base: M, path: Path2D | null, evenOdd: boolean) {
    const m = mul(base, op.m);
    this.setT(ctx, m);
    const shape = path ?? new Path2D(op.d);
    const dev = scaleOf(m);
    const doFill = () => {
      if (!op.fill || op.fillAlpha <= 0) return;
      const st = this.style(ctx, op.fill, dev);
      if (!st) return;
      ctx.globalAlpha = op.fillAlpha;
      ctx.fillStyle = st;
      ctx.fill(shape, evenOdd || op.rule === 'evenodd' ? 'evenodd' : 'nonzero');
    };
    const doStroke = () => {
      if (op.stroke) this.stroke(ctx, op.stroke, shape, dev);
    };
    if (op.strokeFirst) {
      doStroke();
      doFill();
    } else {
      doFill();
      doStroke();
    }
    ctx.globalAlpha = 1;
  }

  private stroke(ctx: Ctx, s: Stroke, shape: Path2D, dev: number) {
    const st = this.style(ctx, s.paint, dev);
    if (!st) return;
    ctx.globalAlpha = s.alpha;
    ctx.strokeStyle = st;
    ctx.lineWidth = s.width;
    ctx.lineCap = s.cap;
    ctx.lineJoin = s.join;
    ctx.miterLimit = s.miter;
    ctx.setLineDash(s.dash ?? []);
    ctx.lineDashOffset = s.dashOffset;
    ctx.stroke(shape);
    if (s.dash) ctx.setLineDash([]);
  }

  private drawText(ctx: Ctx, op: Extract<Op, { k: 'text' }>, base: M) {
    // Drawn at a 64 pixel font, scaled into map units (tiny font sizes aren't drawn well).
    const k = op.size / 64;
    const m = mul(mul(base, op.m), [k, 0, 0, k, op.x, op.y]);
    this.setT(ctx, m);
    ctx.font = `${op.style} ${op.weight} 64px ${op.family}`;
    ctx.textAlign = op.align;
    ctx.textBaseline = 'alphabetic';
    if ('letterSpacing' in ctx) (ctx as Ctx & { letterSpacing: string }).letterSpacing = `${op.spacing / k}px`;
    const dev = scaleOf(m);
    const fill = () => {
      if (!op.fill || op.fillAlpha <= 0) return;
      const st = this.style(ctx, op.fill, dev);
      if (!st) return;
      ctx.globalAlpha = op.fillAlpha;
      ctx.fillStyle = st;
      ctx.fillText(op.text, 0, 0);
    };
    const stroke = () => {
      const s = op.stroke;
      if (!s) return;
      const st = this.style(ctx, s.paint, dev);
      if (!st) return;
      ctx.globalAlpha = s.alpha;
      ctx.strokeStyle = st;
      ctx.lineWidth = s.width / k;
      ctx.lineJoin = 'round';
      ctx.setLineDash([]);
      ctx.strokeText(op.text, 0, 0);
    };
    if (op.strokeFirst) {
      stroke();
      fill();
    } else {
      fill();
      stroke();
    }
    if ('letterSpacing' in ctx) (ctx as Ctx & { letterSpacing: string }).letterSpacing = '0px';
    ctx.globalAlpha = 1;
  }
}

const cellKey = (cx: number, cy: number) => (cy + 4096) * 8192 + (cx + 4096);
/** The cells of the index a box touches. */
function cellsOf(b: Box): number[] {
  const out: number[] = [];
  for (let cy = Math.floor(b.y0 / CELL); cy <= Math.floor(b.y1 / CELL); cy++) for (let cx = Math.floor(b.x0 / CELL); cx <= Math.floor(b.x1 / CELL); cx++) out.push(cellKey(cx, cy));
  return out;
}

function toDom(m: M): DOMMatrix {
  return new DOMMatrix([m[0], m[1], m[2], m[3], m[4], m[5]]);
}

/** Whether a clip is a plain rectangle (as SVG path data M x,y H x V y H x Z, not turned) holding the whole view. */
const RECT = /^M(-?[\d.]+)[, ](-?[\d.]+)H(-?[\d.]+)V(-?[\d.]+)H(-?[\d.]+)Z$/;
function rectHolds(clip: { d: string; m: M }, v: { x: number; y: number; w: number; h: number }): boolean {
  const r = RECT.exec(clip.d);
  const m = clip.m;
  if (!r || m[1] !== 0 || m[2] !== 0 || m[0] <= 0 || m[3] <= 0) return false;
  const x0 = Math.min(+r[1], +r[3]) * m[0] + m[4];
  const x1 = Math.max(+r[1], +r[3]) * m[0] + m[4];
  const y0 = Math.min(+r[2], +r[4]) * m[3] + m[5];
  const y1 = Math.max(+r[2], +r[4]) * m[3] + m[5];
  return v.x >= x0 && v.y >= y0 && v.x + v.w <= x1 && v.y + v.h <= y1;
}

/**
 * The colour grade over a whole tile: saturate, contrast and brightness as in CSS filters, made
 * into one matrix and applied to the pixels (the same on every browser; a few ms a tile).
 */
function gradeMatrix(g: { saturate: number; contrast: number; brightness: number; gain?: [number, number, number] }): number[] {
  const s = g.saturate;
  const S = [
    [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s],
    [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s],
    [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s],
  ];
  const k = g.contrast * g.brightness;
  const off = (0.5 - 0.5 * g.contrast) * g.brightness * 255;
  const m: number[] = [];
  const gain = g.gain ?? [1, 1, 1];
  S.forEach((row, i) => m.push(row[0] * k * gain[i], row[1] * k * gain[i], row[2] * k * gain[i], off * gain[i]));
  return m;
}

function gradeCanvas(ctx: Ctx, g: Extract<Op, { k: 'grade' }>) {
  const { width: W, height: H } = ctx.canvas;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const img = ctx.getImageData(0, 0, W, H);
  const p = img.data;
  const m = gradeMatrix(g);
  for (let i = 0; i < p.length; i += 4) {
    if (!p[i + 3]) continue;
    const r = p[i];
    const gg = p[i + 1];
    const b = p[i + 2];
    p[i] = m[0] * r + m[1] * gg + m[2] * b + m[3];
    p[i + 1] = m[4] * r + m[5] * gg + m[6] * b + m[7];
    p[i + 2] = m[8] * r + m[9] * gg + m[10] * b + m[11];
  }
  ctx.putImageData(img, 0, 0);
}
