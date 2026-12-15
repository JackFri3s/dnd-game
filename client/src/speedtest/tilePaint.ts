// Paints the town's map that never moves into tiles with the browser's 2D canvas, for the speed
// test's tiled PixiJS round (pixiTiles.ts). Runs in a worker (tileWorker.ts) where it can, so
// the page keeps moving while tiles are made. The shapes are listed once (`MapOp`, made by
// staticMapOps in pixiScene.ts, in the same order and colours as the plain PixiJS map); here
// they are cut into small pieces and filed by where they are, so a tile only draws the pieces
// that touch it.

/** One thing to draw, in map units (1 = one square). Colours are CSS colours. */
export type MapOp =
  | { k: 'path'; d: string; fill: string | null; fillAlpha: number; stroke: string | null; strokeAlpha: number; width: number }
  | { k: 'rect'; x: number; y: number; w: number; h: number; a: number; fill: string; ink: string; inkWidth: number; stripes?: string }
  | { k: 'label'; text: string; x: number; y: number; size: number }
  | { k: 'image'; href: string; x: number; y: number; w: number; h: number; alpha: number; multiply: boolean };

/** Zoom steps: a tile at step k has 2^k pixels a square (16 to 512). */
const MIN_STEP = 4;
const MAX_STEP = 9;

/**
 * The pixel ratio the tiled map draws at: the screen's, but at most 2 (1.5 on phones with 2 GB
 * or less). `?res=1.5` on the page's address tries another (from 0.5 to the screen's own).
 */
export function cappedResolution(dpr: number, memoryGb: number | undefined, asked: string | null = null): number {
  const screen = dpr || 1;
  const wanted = Number(asked);
  if (asked && wanted >= 0.5) return Math.min(screen, wanted);
  return Math.min(screen, memoryGb !== undefined && memoryGb <= 2 ? 1.5 : 2);
}

/** The zoom step for a camera scale (pixels a square) and pixel ratio: the nearest to one tile pixel a screen pixel. */
export function stepFor(scale: number, resolution: number): number {
  return Math.min(MAX_STEP, Math.max(MIN_STEP, Math.round(Math.log2(scale * resolution))));
}

/** A part of a path (a shape, with the holes inside it) or one of the other ops, with its box. */
interface Piece {
  op: number;
  d: string;
  holes: boolean;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Cells of the index, in squares. */
const CELL = 8;

/**
 * The box of each shape in a path: "M…Z" parts, each with any holes that follow inside it. As
 * PixiJS reads a path, a shape that lies inside the shape before it is a hole in it; `inside`
 * says whether a point is inside a shape (only asked for shapes within the box of the one before).
 */
export function splitPath(
  d: string,
  pad: number,
  inside: (shape: string, x: number, y: number) => boolean = () => true,
): { d: string; holes: boolean; x0: number; y0: number; x1: number; y1: number }[] {
  const out: { d: string; holes: boolean; x0: number; y0: number; x1: number; y1: number }[] = [];
  const re = /([MmLlHhVvQqAaCcZz])([^MmLlHhVvQqAaCcZz]*)/g;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let cur: { start: number; mx: number; my: number; x0: number; y0: number; x1: number; y1: number } | null = null;
  const parts: { start: number; end: number; mx: number; my: number; x0: number; y0: number; x1: number; y1: number }[] = [];
  const add = (x: number, y: number, r = 0) => {
    if (!cur) return;
    if (x - r < cur.x0) cur.x0 = x - r;
    if (y - r < cur.y0) cur.y0 = y - r;
    if (x + r > cur.x1) cur.x1 = x + r;
    if (y + r > cur.y1) cur.y1 = y + r;
  };
  let m: RegExpExecArray | null;
  while ((m = re.exec(d))) {
    const c = m[1];
    const n = m[2].trim() ? m[2].trim().split(/[\s,]+/).map(Number) : [];
    if (c === 'M' || c === 'm') {
      if (cur) parts.push({ ...cur, end: m.index });
      const x = c === 'M' ? n[0] : cx + n[0];
      const y = c === 'M' ? n[1] : cy + n[1];
      cur = { start: m.index, mx: x, my: y, x0: x, y0: y, x1: x, y1: y };
      cx = sx = x;
      cy = sy = y;
      // (more pairs after a move are lines)
      for (let k = 2; k + 1 < n.length; k += 2) {
        cx = c === 'M' ? n[k] : cx + n[k];
        cy = c === 'M' ? n[k + 1] : cy + n[k + 1];
        add(cx, cy);
      }
    } else if (c === 'L' || c === 'l') {
      for (let k = 0; k + 1 < n.length; k += 2) {
        cx = c === 'L' ? n[k] : cx + n[k];
        cy = c === 'L' ? n[k + 1] : cy + n[k + 1];
        add(cx, cy);
      }
    } else if (c === 'H' || c === 'h') {
      for (const v of n) add((cx = c === 'H' ? v : cx + v), cy);
    } else if (c === 'V' || c === 'v') {
      for (const v of n) add(cx, (cy = c === 'V' ? v : cy + v));
    } else if (c === 'Q' || c === 'q' || c === 'C' || c === 'c') {
      const step = c === 'Q' || c === 'q' ? 4 : 6;
      const abs = c === 'Q' || c === 'C';
      for (let k = 0; k + step - 1 < n.length; k += step) {
        for (let p = 0; p < step; p += 2) add(abs ? n[k + p] : cx + n[k + p], abs ? n[k + p + 1] : cy + n[k + p + 1]);
        cx = abs ? n[k + step - 2] : cx + n[k + step - 2];
        cy = abs ? n[k + step - 1] : cy + n[k + step - 1];
      }
    } else if (c === 'A' || c === 'a') {
      for (let k = 0; k + 6 < n.length; k += 7) {
        const r = Math.max(Math.abs(n[k]), Math.abs(n[k + 1]));
        const px = cx;
        const py = cy;
        cx = c === 'A' ? n[k + 5] : cx + n[k + 5];
        cy = c === 'A' ? n[k + 6] : cy + n[k + 6];
        // (an arc stays within its radius of both ends)
        add(px, py, r);
        add(cx, cy, r);
      }
    } else {
      cx = sx;
      cy = sy;
    }
  }
  if (cur) parts.push({ ...cur, end: d.length });
  // A shape followed by shapes inside its box: those are its holes (as PixiJS reads them).
  for (let i = 0; i < parts.length; ) {
    const p = parts[i];
    let j = i + 1;
    const shape = () => d.slice(p.start, p.end);
    const within = (q: (typeof parts)[number]) =>
      q.x0 >= p.x0 && q.y0 >= p.y0 && q.x1 <= p.x1 && q.y1 <= p.y1 && inside(shape(), q.mx, q.my) && inside(shape(), (q.x0 + q.x1) / 2, (q.y0 + q.y1) / 2);
    while (j < parts.length && within(parts[j])) j++;
    out.push({ d: d.slice(p.start, parts[j - 1].end), holes: j - i > 1, x0: p.x0 - pad, y0: p.y0 - pad, x1: p.x1 + pad, y1: p.y1 + pad });
    i = j;
  }
  return out;
}

export class TilePainter {
  private pieces: Piece[] = [];
  private cells = new Map<number, number[]>();
  private cols = 1;
  private images = new Map<number, ImageBitmap>();
  private stamp: Uint32Array = new Uint32Array(0);
  private pass = 0;
  private ops: MapOp[];

  constructor(ops: MapOp[]) {
    this.ops = ops;
  }

  /** Loads the pictures (the map's own, made by its drawing code). */
  async load() {
    await Promise.all(
      this.ops.map(async (op, n) => {
        if (op.k !== 'image') return;
        const blob = await (await fetch(op.href)).blob();
        this.images.set(n, await createImageBitmap(blob));
      }),
    );
  }

  /** Paints everything, without the index: for the one small picture of the whole town. */
  paintAll(ctx: Ctx, px: number, x: number, y: number, w: number, h: number) {
    this.begin(ctx, px, x, y, w, h);
    this.ops.forEach((op, n) => {
      if (op.k === 'path') this.drawPath(ctx, op, [op.d], false);
      else this.drawOther(ctx, op, n);
    });
  }

  /** Cuts the paths into pieces and files them by place (needed before `paint`); `ctx` finds the holes. */
  index(ctx: Ctx) {
    let maxX = 0;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const inside = (shape: string, x: number, y: number) => ctx.isPointInPath(new Path2D(shape), x, y);
    this.ops.forEach((op, n) => {
      if (op.k === 'path') {
        const pad = op.stroke ? op.width / 2 + 0.01 : 0.01;
        // (holes only matter for fills)
        for (const s of splitPath(op.d, pad, op.fill ? inside : () => false)) this.pieces.push({ op: n, ...s });
      } else {
        const r = op.k === 'label' ? op.size * Math.max(1, op.text.length * 0.4) : op.k === 'rect' ? Math.hypot(op.w, op.h) / 2 + 0.1 : 0;
        const b = op.k === 'image' ? { x0: op.x, y0: op.y, x1: op.x + op.w, y1: op.y + op.h } : { x0: op.x - r, y0: op.y - r, x1: op.x + r, y1: op.y + r };
        this.pieces.push({ op: n, d: '', holes: false, ...b });
      }
    });
    for (const p of this.pieces) maxX = Math.max(maxX, p.x1);
    this.cols = Math.max(1, Math.ceil(maxX / CELL) + 2);
    this.pieces.forEach((p, n) => {
      for (let cy = Math.floor(p.y0 / CELL); cy <= Math.floor(p.y1 / CELL); cy++)
        for (let cx = Math.max(-1, Math.floor(p.x0 / CELL)); cx <= Math.min(this.cols - 2, Math.floor(p.x1 / CELL)); cx++) {
          const key = cy * this.cols + cx + 1;
          let list = this.cells.get(key);
          if (!list) this.cells.set(key, (list = []));
          list.push(n);
        }
    });
    this.stamp = new Uint32Array(this.pieces.length);
  }

  /** Paints the world rectangle (x, y, w × h squares) at `px` pixels a square, from the index. */
  paint(ctx: Ctx, px: number, x: number, y: number, w: number, h: number) {
    this.begin(ctx, px, x, y, w, h);
    this.pass++;
    const found: number[] = [];
    for (let cy = Math.floor(y / CELL); cy <= Math.floor((y + h) / CELL); cy++)
      for (let cx = Math.max(-1, Math.floor(x / CELL)); cx <= Math.min(this.cols - 2, Math.floor((x + w) / CELL)); cx++) {
        for (const n of this.cells.get(cy * this.cols + cx + 1) ?? []) {
          if (this.stamp[n] === this.pass) continue;
          this.stamp[n] = this.pass;
          const p = this.pieces[n];
          if (p.x1 > x && p.y1 > y && p.x0 < x + w && p.y0 < y + h) found.push(n);
        }
      }
    found.sort((a, b) => a - b);
    // Pieces of one path that follow each other are drawn together (shapes with holes alone).
    for (let i = 0; i < found.length; ) {
      const p = this.pieces[found[i]];
      const op = this.ops[p.op];
      if (op.k !== 'path') {
        this.drawOther(ctx, op, p.op);
        i++;
        continue;
      }
      if (p.holes) {
        this.drawPath(ctx, op, [p.d], true);
        i++;
        continue;
      }
      const parts: string[] = [];
      let j = i;
      while (j < found.length && this.pieces[found[j]].op === p.op && !this.pieces[found[j]].holes) parts.push(this.pieces[found[j++]].d);
      this.drawPath(ctx, op, parts, false);
      i = j;
    }
  }

  private begin(ctx: Ctx, px: number, x: number, y: number, w: number, h: number) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, Math.ceil(w * px), Math.ceil(h * px));
    ctx.setTransform(px, 0, 0, px, -x * px, -y * px);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }

  private drawPath(ctx: Ctx, op: Extract<MapOp, { k: 'path' }>, parts: string[], evenOdd: boolean) {
    const path = new Path2D(parts.length === 1 ? parts[0] : parts.join(''));
    if (op.fill) {
      ctx.globalAlpha = op.fillAlpha;
      ctx.fillStyle = op.fill;
      ctx.fill(path, evenOdd ? 'evenodd' : 'nonzero');
    }
    if (op.stroke && op.width > 0) {
      ctx.globalAlpha = op.strokeAlpha;
      ctx.strokeStyle = op.stroke;
      ctx.lineWidth = op.width;
      ctx.stroke(path);
    }
    ctx.globalAlpha = 1;
  }

  private drawOther(ctx: Ctx, op: MapOp, n: number) {
    if (op.k === 'rect') {
      ctx.save();
      ctx.translate(op.x, op.y);
      ctx.rotate(op.a);
      ctx.fillStyle = op.fill;
      ctx.fillRect(-op.w / 2, -op.h / 2, op.w, op.h);
      ctx.strokeStyle = op.ink;
      ctx.lineWidth = op.inkWidth;
      ctx.lineJoin = 'miter';
      ctx.lineCap = 'butt';
      ctx.strokeRect(-op.w / 2, -op.h / 2, op.w, op.h);
      if (op.stripes) {
        ctx.beginPath();
        for (const kx of [-0.25, 0.25]) {
          ctx.moveTo(op.w * kx, -op.h / 2);
          ctx.lineTo(op.w * kx, op.h / 2);
        }
        ctx.strokeStyle = op.stripes;
        ctx.lineWidth = 0.12;
        ctx.stroke();
      }
      ctx.restore();
    } else if (op.k === 'label') {
      // As the plain map: a 64 pixel font, scaled into map units.
      ctx.save();
      ctx.translate(op.x, op.y);
      ctx.scale(op.size / 64, op.size / 64);
      ctx.font = '64px Georgia, serif';
      ctx.textAlign = 'center';
      // (PixiJS centres a text on the font's full height, and joins its outline with mitres)
      ctx.textBaseline = 'alphabetic';
      const m = ctx.measureText(op.text);
      const y = (m.fontBoundingBoxAscent - m.fontBoundingBoxDescent) / 2;
      ctx.lineWidth = 8;
      ctx.lineJoin = 'miter';
      ctx.miterLimit = 10;
      ctx.strokeStyle = '#1b130b';
      ctx.strokeText(op.text, 0, y);
      ctx.fillStyle = '#f6ecd2';
      ctx.fillText(op.text, 0, y);
      ctx.restore();
    } else if (op.k === 'image') {
      const bmp = this.images.get(n);
      if (!bmp) return;
      ctx.save();
      ctx.globalAlpha = op.alpha;
      if (op.multiply) ctx.globalCompositeOperation = 'multiply';
      ctx.drawImage(bmp, op.x, op.y, op.w, op.h);
      ctx.restore();
    }
  }
}

/** What the map asks the tile painter. */
export type PainterAsk =
  | { t: 'init'; ops: MapOp[]; tile: number; overview: { px: number; x: number; y: number; w: number; h: number } }
  /** The tiles wanted now, most wanted first (replaces the last list). */
  | { t: 'want'; tiles: { key: string; step: number; i: number; j: number }[] };

/** What the tile painter answers. */
export type PainterAnswer =
  | { t: 'overview'; bitmap: ImageBitmap }
  | { t: 'indexed'; ms: number }
  | { t: 'tile'; key: string; bitmap: ImageBitmap; ms: number }
  | { t: 'failed'; why: string };

/**
 * The tile painter: answers `PainterAsk`s with `send`. The same code runs in the worker and, where
 * a worker can't draw, on the page itself (one tile at a time between frames).
 */
export function tilePainter(send: (a: PainterAnswer) => void) {
  let painter: TilePainter | null = null;
  let tile = 512;
  let queue: { key: string; step: number; i: number; j: number }[] = [];
  let ready = false;
  let busy = false;
  const canvas = (w: number, h: number) => {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  };
  const tileCanvas = { c: null as OffscreenCanvas | HTMLCanvasElement | null };
  const bitmap = async (c: OffscreenCanvas | HTMLCanvasElement) => ('transferToImageBitmap' in c ? c.transferToImageBitmap() : createImageBitmap(c));
  const next = () => {
    if (busy || !ready || !queue.length) return;
    busy = true;
    // One tile per turn, so a new list can arrive between tiles.
    setTimeout(async () => {
      const job = queue.shift();
      if (job && painter) {
        const t0 = performance.now();
        const c = (tileCanvas.c ??= canvas(tile, tile));
        const ctx = c.getContext('2d') as Ctx;
        const w = tile / 2 ** job.step;
        painter.paint(ctx, 2 ** job.step, job.i * w, job.j * w, w, w);
        send({ t: 'tile', key: job.key, bitmap: await bitmap(c), ms: performance.now() - t0 });
      }
      busy = false;
      next();
    }, 0);
  };
  return async (ask: PainterAsk) => {
    try {
      if (ask.t === 'init') {
        tile = ask.tile;
        painter = new TilePainter(ask.ops);
        await painter.load();
        const o = ask.overview;
        const c = canvas(Math.ceil(o.w * o.px), Math.ceil(o.h * o.px));
        const ctx = c.getContext('2d') as Ctx | null;
        if (!ctx) throw new Error('no 2D canvas');
        painter.paintAll(ctx, o.px, o.x, o.y, o.w, o.h);
        send({ t: 'overview', bitmap: await bitmap(c) });
        const t0 = performance.now();
        painter.index(ctx);
        send({ t: 'indexed', ms: performance.now() - t0 });
        ready = true;
        next();
      } else {
        queue = ask.tiles;
        next();
      }
    } catch (e) {
      send({ t: 'failed', why: String((e as Error)?.message ?? e) });
    }
  };
}
