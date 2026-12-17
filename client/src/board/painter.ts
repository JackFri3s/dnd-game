// The tile painter's side of the conversation (paint.ts does the painting): it takes the map's
// display list and the tiles wanted, and answers with painted tiles. The same code runs in the
// worker (painterWorker.ts) and, where a worker can't paint, on the page (a tile at a time).

import { TilePainter } from './paint.ts';
import type { Box, ImageRes, Op, Pattern } from './ops.ts';

export interface TileJob {
  key: string;
  step: number;
  i: number;
  j: number;
}

/** What the map asks the painter. */
export type PainterAsk =
  /** The map changed: its ops in order (by id), the ops it hasn't seen, all patterns, new pictures. */
  | {
      t: 'scene';
      order: number[];
      added: { id: number; op: Op }[];
      patterns: Pattern[];
      images: { n: number; res: ImageRes; bitmap: ImageBitmap | null }[];
      tile: number;
      /** The first overview's width at most (quick, so the map shows at once)… */
      overviewMax: number;
      /** …and the sharper one painted once the wanted tiles are done (a TV showing the whole map). */
      sharpMax: number;
      /** A new map: everything is painted again, its overview first. */
      reset: boolean;
    }
  /** The tiles wanted now, most wanted first (replaces the last list). */
  | { t: 'want'; tiles: TileJob[] };

/** What the painter answers. */
export type PainterAnswer =
  /** A scene is filed: where it changed ('all' the first time), and the box it covers. */
  | { t: 'scene'; dirty: Box[] | 'all'; area: Box; ms: number }
  /** One small picture of the whole map (made after each change, once the wanted tiles are done). */
  | { t: 'overview'; bitmap: ImageBitmap; area: Box; ms: number }
  | { t: 'tile'; key: string; bitmap: ImageBitmap; ms: number }
  | { t: 'failed'; why: string };

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;

const makeCanvas = (w: number, h: number): AnyCanvas => {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};

const toBitmap = async (c: AnyCanvas) => ('transferToImageBitmap' in c ? c.transferToImageBitmap() : createImageBitmap(c));

/** A picture from its address; for masks, its brightness made into how see-through it is. */
async function loadImage(res: ImageRes): Promise<ImageBitmap | null> {
  try {
    const blob = await (await fetch(res.src)).blob();
    const bmp = await createImageBitmap(blob);
    if (!res.luminance) return bmp;
    const c = makeCanvas(bmp.width, bmp.height);
    const ctx = c.getContext('2d') as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    const data = ctx.getImageData(0, 0, c.width, c.height);
    const p = data.data;
    for (let i = 0; i < p.length; i += 4) {
      // (near black is none at all: JPEG masks leave a little noise in their empty parts)
      const l = (0.2125 * p[i] + 0.7154 * p[i + 1] + 0.0721 * p[i + 2]) / 255;
      const lum = l < 0.02 ? 0 : l;
      p[i] = p[i + 1] = p[i + 2] = 255;
      p[i + 3] = Math.round(p[i + 3] * lum);
    }
    ctx.putImageData(data, 0, 0);
    return toBitmap(c);
  } catch {
    return null;
  }
}

/** The painter: answers asks with `send`. */
export function tilePainter(send: (a: PainterAnswer) => void) {
  const painter = new TilePainter(makeCanvas);
  const bitmaps: (ImageBitmap | null)[] = [];
  const declared: { w: number; h: number }[] = [];
  let tile = 512;
  let overviewMax = 1024;
  let sharpMax = 1024;
  let queue: TileJob[] = [];
  let ready = false;
  let busy = false;
  let overviewDue = false;
  let tileCanvas: AnyCanvas | null = null;
  // Scenes are filed one after another (pictures load in between).
  let chain: Promise<void> = Promise.resolve();

  const overview = async (max: number) => {
    overviewDue = false;
    const t0 = performance.now();
    const a = painter.area;
    const w = a.x1 - a.x0;
    const h = a.y1 - a.y0;
    const px = Math.min(8, max / Math.max(w, h, 1));
    const c = makeCanvas(Math.max(1, Math.ceil(w * px)), Math.max(1, Math.ceil(h * px)));
    const ctx = c.getContext('2d') as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
    if (!ctx) throw new Error('no 2D canvas');
    painter.paint(ctx, px, a.x0, a.y0, w, h);
    send({ t: 'overview', bitmap: await toBitmap(c), area: { ...a }, ms: performance.now() - t0 });
  };

  const next = () => {
    if (busy || !ready) return;
    if (!queue.length && !overviewDue) return;
    busy = true;
    // One tile per turn, so a new list can arrive between tiles.
    setTimeout(async () => {
      try {
        const job = queue.shift();
        if (job) {
          const t0 = performance.now();
          const c = (tileCanvas ??= makeCanvas(tile, tile));
          const ctx = c.getContext('2d') as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
          const w = tile / 2 ** job.step;
          painter.paint(ctx, 2 ** job.step, job.i * w, job.j * w, w, w);
          send({ t: 'tile', key: job.key, bitmap: await toBitmap(c), ms: performance.now() - t0 });
        } else if (overviewDue) await overview(sharpMax);
      } catch (e) {
        send({ t: 'failed', why: String((e as Error)?.message ?? e) });
      }
      busy = false;
      next();
    }, 0);
  };

  const scene = async (ask: Extract<PainterAsk, { t: 'scene' }>) => {
    const t0 = performance.now();
    tile = ask.tile;
    overviewMax = ask.overviewMax;
    sharpMax = Math.max(overviewMax, ask.sharpMax);
    await Promise.all(
      ask.images.map(async ({ n, res, bitmap }) => {
        declared[n] = { w: res.w, h: res.h };
        bitmaps[n] = bitmap ?? (await loadImage(res));
      }),
    );
    painter.setBitmaps(bitmaps, declared);
    const first = !ready || ask.reset;
    const dirty = painter.update(ask.order, ask.added, ask.patterns);
    send({ t: 'scene', dirty: first ? 'all' : dirty, area: { ...painter.area }, ms: performance.now() - t0 });
    if (first) {
      ready = true;
      // The overview first, so the map shows at once (a sharper one follows when there's time).
      await overview(overviewMax);
      overviewDue = sharpMax > overviewMax;
    } else overviewDue = true;
    next();
  };

  return (ask: PainterAsk) => {
    if (ask.t === 'scene') {
      chain = chain.then(() => scene(ask)).catch((e) => send({ t: 'failed', why: String((e as Error)?.message ?? e) }));
    } else {
      queue = ask.tiles;
      next();
    }
  };
}
