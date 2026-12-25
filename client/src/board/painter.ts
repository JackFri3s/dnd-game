// The tile painter's side of the conversation (paint.ts does the painting): it takes the map's
// display list and the tiles wanted, and answers with painted tiles. The same code runs in the
// worker (painterWorker.ts) and, where a worker can't paint, on the page (a tile at a time).

import { coatPixels } from './coat.ts';
import { PATCH_REST, TilePainter, boxesMeet } from './paint.ts';
import { roofSnowOf, roofSnowPixels } from './roof-snow.ts';
import type { Box, ImageRes, Op, Pattern } from './ops.ts';

export interface TileJob {
  key: string;
  step: number;
  i: number;
  j: number;
}

/** A small picture of just the part of the map that changed (a door), shown over the tiles until they are painted again. */
export interface Patch {
  bitmap: ImageBitmap;
  step: number;
  box: Box;
}
/** A change is small when it is a few places, none bigger than this (pixels). */
const PATCH_MAX = 1024;
const PATCHES_MAX = 4;

/** What the map asks the painter. */
export type PainterAsk =
  /** The map changed: its ops in order (by id), the ops it hasn't seen, all patterns, new pictures. */
  | {
      t: 'scene';
      order: number[];
      added: { id: number; op: Op }[];
      /** Null: as they were. */
      patterns: Pattern[] | null;
      images: { n: number; res: ImageRes; bitmap: ImageBitmap | null }[];
      tile: number;
      /** The first overview's width at most (quick, so the map shows at once)… */
      overviewMax: number;
      /** …and the sharper one painted once the wanted tiles are done (a TV showing the whole map). */
      sharpMax: number;
      /** A new map: everything is painted again, its overview first. */
      reset: boolean;
      /** The zoom step on screen and what it shows (small changes there are painted at once). */
      step: number;
      seen: Box;
    }
  /** The tiles wanted now, most wanted first (replaces the last list). */
  | { t: 'want'; tiles: TileJob[] };

/** What the painter answers. */
export type PainterAnswer =
  /**
   * A scene is filed: where it changed ('all' the first time), and the box it covers. `patches`:
   * pictures of every changed part on screen, when the change is small (else null).
   */
  | { t: 'scene'; dirty: Box[] | 'all'; area: Box; ms: number; patches: Patch[] | null }
  /** One small picture of the whole map (made after each change, once the wanted tiles are done). */
  | { t: 'overview'; bitmap: ImageBitmap; area: Box; ms: number }
  | { t: 'tile'; key: string; bitmap: ImageBitmap; ms: number }
  /** Pictures that couldn't be unpacked (their addresses): too big for this device's memory. */
  | { t: 'lost'; pictures: string[] }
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
    const snow = roofSnowOf(res.src);
    if (snow) {
      // (one roof a turn, so where there is no worker the page can answer a tap between them)
      await new Promise((done) => setTimeout(done, 0));
      const made = roofSnowPixels(snow);
      return await createImageBitmap(new ImageData(made.data, made.w, made.h));
    }
    const blob = await (await fetch(res.src)).blob();
    const bmp = await createImageBitmap(blob);
    if (!res.luminance && !res.coat) return bmp;
    const c = makeCanvas(bmp.width, bmp.height);
    const ctx = c.getContext('2d') as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    const data = ctx.getImageData(0, 0, c.width, c.height);
    const p = data.data;
    if (res.coat) {
      coatPixels(p, c.width, c.height, res.coat, res.w, res.h);
      ctx.putImageData(data, 0, 0);
      return toBitmap(c);
    }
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
  let bitmaps: (ImageBitmap | null)[] = [];
  let declared: { w: number; h: number }[] = [];
  /** The pictures unpacked now, by what they are of. */
  let held = new Map<string, ImageBitmap | null>();
  let tile = 512;
  let overviewMax = 1024;
  let sharpMax = 1024;
  let queue: TileJob[] = [];
  let ready = false;
  let busy = false;
  let overviewDue = false;
  let resting: ReturnType<typeof setTimeout> | undefined;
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

  /** The changed parts on screen, each painted by itself (null: too much changed for that). */
  const patchesOf = async (dirty: Box[], step: number, seen: Box): Promise<Patch[] | null> => {
    const boxes: Box[] = [];
    for (const d of dirty) {
      // (a thing as it was and as it is now lie over each other: one picture)
      let b = { ...d };
      for (let k = boxes.findIndex((o) => boxesMeet(o, b)); k >= 0; k = boxes.findIndex((o) => boxesMeet(o, b))) {
        const [o] = boxes.splice(k, 1);
        b = { x0: Math.min(o.x0, b.x0), y0: Math.min(o.y0, b.y0), x1: Math.max(o.x1, b.x1), y1: Math.max(o.y1, b.y1) };
      }
      boxes.push(b);
    }
    const px = 2 ** step;
    if (!boxes.length || boxes.length > PATCHES_MAX || boxes.some((b) => Math.max(b.x1 - b.x0, b.y1 - b.y0) * px > PATCH_MAX)) return null;
    const out: Patch[] = [];
    for (const b of boxes) {
      if (!boxesMeet(b, seen)) continue;
      // (on whole tile pixels, so it falls exactly on the tiles)
      const x = Math.floor(b.x0 * px) - 1;
      const y = Math.floor(b.y0 * px) - 1;
      const c = makeCanvas(Math.ceil(b.x1 * px) + 1 - x, Math.ceil(b.y1 * px) + 1 - y);
      const ctx = c.getContext('2d') as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
      if (!ctx) return null;
      painter.paint(ctx, px, x / px, y / px, c.width / px, c.height / px);
      const box = { x0: x / px, y0: y / px, x1: (x + c.width) / px, y1: (y + c.height) / px };
      out.push({ bitmap: await toBitmap(c), step, box });
    }
    return out;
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
    // (another map counts its pictures from the start: those it shares with the last one stay, the
    // others are let go, or a phone would keep every country it has been to)
    const [now, sizes, holds] = ask.reset ? [[] as typeof bitmaps, [] as typeof declared, new Map() as typeof held] : [bitmaps, declared, held];
    await Promise.all(
      ask.images.map(async ({ n, res, bitmap }) => {
        const key = JSON.stringify(res);
        sizes[n] = { w: res.w, h: res.h };
        now[n] = bitmap ?? held.get(key) ?? (await loadImage(res));
        holds.set(key, now[n]);
      }),
    );
    const lost = ask.images.filter(({ n }) => !now[n]).map(({ res }) => res.src);
    if (lost.length) send({ t: 'lost', pictures: lost });
    if (ask.reset) for (const [key, b] of held) if (!holds.has(key)) b?.close();
    [bitmaps, declared, held] = [now, sizes, holds];
    if (ask.images.length || ask.reset) painter.setBitmaps(bitmaps, declared, ask.reset);
    const first = !ready || ask.reset;
    const dirty = painter.update(ask.order, ask.added, ask.patterns);
    const patches = first ? null : await patchesOf(dirty, ask.step, ask.seen);
    send({ t: 'scene', dirty: first ? 'all' : dirty, area: { ...painter.area }, ms: performance.now() - t0, patches });
    clearTimeout(resting);
    if (first) {
      ready = true;
      // The overview first, so the map shows at once (a sharper one follows when there's time).
      await overview(overviewMax);
      overviewDue = sharpMax > overviewMax;
    } else if (patches) {
      // (the whole map's little picture can wait: nobody taps the next door for it)
      resting = setTimeout(() => {
        overviewDue = true;
        next();
      }, PATCH_REST);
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
