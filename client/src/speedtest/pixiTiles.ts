// The speed test's third round (/speedtest): the same town as the plain PixiJS map
// (pixiMap.ts), drawn the usual fast way for big maps. The map that never moves is painted into
// square pictures (tiles) of TILE × TILE pixels, at a few sizes (one per zoom step, each twice
// the last); while the map moves PixiJS only draws the handful of tiles on screen, with the
// squares and the tokens on top.
// - Tiles are painted with the browser's 2D canvas in a worker (tilePaint.ts), so making them
//   never holds up the page; the nearest the middle of the screen first.
// - One small picture of the whole town is painted first, so the map is on screen quickly;
//   until a tile is ready, that picture or a tile of another size stands in.
// - Tiles far away are freed (their textures reused): at most MAX_TILES are kept.
// - It draws at a pixel ratio of at most 2 (1.5 on phones with little memory), not the
//   screen's full ratio, so there are fewer pixels to fill.
// Downloaded only by the speed test page.

import { Application, Container, ImageSource, Sprite, Texture } from 'pixi.js';
import type { Place } from '../../../shared/places.ts';
import type { Token } from '../../../shared/protocol.ts';
import type { PixiMap } from './pixiMap.ts';
import { addTokens, cssColours, followGestures, makeGrid, staticMapOps, type Camera } from './pixiScene.ts';
import { cappedResolution, stepFor, tilePainter, type MapOp, type PainterAnswer, type PainterAsk } from './tilePaint.ts';

/** Tile size in pixels. */
const TILE = 512;
/** Tiles kept at most (a 512 px tile is 1 MB on the graphics card). */
const MAX_TILES = 40;
/** The small picture of the whole town: at most this many pixels a square and this wide. */
const OVERVIEW_PX = 8;
const OVERVIEW_MAX = 1024;
/** Tiles asked of the painter at once (it paints them in this order). */
const ASK_AHEAD = 6;

interface Tile {
  step: number;
  i: number;
  j: number;
  texture: Texture<ImageSource>;
  sprite: Sprite;
}

/** The world box where the map has something to draw (some of it may reach past the board's edge). */
function opsArea(place: Place, ops: MapOp[]) {
  let x0 = 0;
  let y0 = 0;
  let x1 = place.size.w;
  let y1 = place.size.h;
  for (const op of ops) {
    if (op.k === 'path') continue;
    x0 = Math.min(x0, op.x - 1);
    y0 = Math.min(y0, op.y - 1);
    x1 = Math.max(x1, op.x + 1);
    y1 = Math.max(y1, op.y + 1);
  }
  return { x: Math.floor(x0), y: Math.floor(y0), width: Math.ceil(x1) - Math.floor(x0), height: Math.ceil(y1) - Math.floor(y0) };
}

/** The painter in a worker, or on the page where a worker can't paint. */
function startPainter(onAnswer: (a: PainterAnswer) => void): { ask: (a: PainterAsk) => void; inWorker: () => boolean; stop: () => void } {
  let worker: Worker | null = null;
  let local: ((a: PainterAsk) => Promise<void>) | null = null;
  let stopped = false;
  let init: PainterAsk | null = null;
  const goLocal = () => {
    worker?.terminate();
    worker = null;
    // (once stopped, what it was still painting is dropped)
    local = tilePainter((a) => (stopped ? 'bitmap' in a && a.bitmap.close() : onAnswer(a)));
    if (init) void local(init);
  };
  try {
    worker = new Worker(new URL('./tileWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<PainterAnswer>) => {
      if (stopped) return 'bitmap' in e.data && e.data.bitmap.close();
      // (a worker without a 2D canvas: paint on the page instead)
      if (e.data.t === 'failed' && worker) goLocal();
      else onAnswer(e.data);
    };
    worker.onerror = () => {
      if (!stopped) goLocal();
    };
  } catch {
    goLocal();
  }
  return {
    ask(a) {
      if (a.t === 'init') init = a;
      if (worker) worker.postMessage(a);
      else void local?.(a);
    },
    inWorker: () => !!worker,
    stop() {
      stopped = true;
      worker?.terminate();
      worker = null;
      local = null;
    },
  };
}

/** Draws the place into `host` (tiled) and starts answering gestures; resolves once the town is on screen. */
export async function makeTiledMap(host: HTMLElement, place: Place, tokens: Token[], start: Camera): Promise<PixiMap> {
  const css = cssColours(host);
  const resolution = cappedResolution(window.devicePixelRatio, (navigator as Navigator & { deviceMemory?: number }).deviceMemory, new URLSearchParams(location.search).get('res'));
  const app = new Application();
  await app.init({
    resizeTo: host,
    resolution,
    autoDensity: true,
    antialias: false,
    powerPreference: 'high-performance',
    background: css.colour('var(--board-outside)'),
    autoStart: false,
    preference: 'webgl',
  });
  const canvas = app.canvas;
  canvas.style.display = 'block';
  canvas.style.touchAction = 'none';
  host.appendChild(canvas);
  app.stage.eventMode = 'none';
  app.stage.interactiveChildren = false;

  // Layers on screen, bottom first: tiles (and what stands in for them), then squares and tokens.
  const tilesLayer = new Container();
  const overlay = new Container();
  app.stage.addChild(tilesLayer, overlay);
  const grid = makeGrid(place);
  overlay.addChild(grid);
  addTokens(overlay, tokens, css);

  const ops = staticMapOps(place, css);
  const area = opsArea(place, ops);
  const ovPx = Math.min(OVERVIEW_PX, OVERVIEW_MAX / Math.max(area.width, area.height));

  const cam = { ...start };
  const tiles = new Map<string, Tile>();
  const spare: Texture<ImageSource>[] = [];
  let overview: Sprite | null = null;
  let made = 0;
  let mostKept = 0;
  let paintMs = 0;
  let dirty = true;
  let gotOverview: () => void = () => {};
  let failed: (e: Error) => void = () => {};
  const overviewReady = new Promise<void>((resolve, reject) => {
    gotOverview = resolve;
    failed = reject;
  });

  const tileWorld = (step: number) => TILE / 2 ** step;
  const keyOf = (step: number, i: number, j: number) => `${step}/${i}/${j}`;

  /** A tile arrived: into a texture (a freed one where there is one), then free the furthest if too many. */
  const addTile = (key: string, bitmap: ImageBitmap) => {
    const [step, i, j] = key.split('/').map(Number);
    if (tiles.has(key)) return bitmap.close();
    let texture = spare.pop();
    if (texture) {
      (texture.source.resource as ImageBitmap).close();
      texture.source.resource = bitmap;
      texture.source.update();
    } else texture = new Texture({ source: new ImageSource({ resource: bitmap, scaleMode: 'linear' }) });
    tiles.set(key, { step, i, j, texture, sprite: new Sprite(texture) });
    made++;
    if (tiles.size > MAX_TILES) {
      const now = stepFor(cam.scale, resolution);
      const far = (k: Tile) => {
        const w = tileWorld(k.step);
        return Math.abs(k.step - now) * 1e6 + Math.hypot((k.i + 0.5) * w - cam.x, (k.j + 0.5) * w - cam.y);
      };
      const order = [...tiles.entries()].sort((a, b) => far(b[1]) - far(a[1]));
      for (const [k, old] of order.slice(0, tiles.size - MAX_TILES)) {
        tiles.delete(k);
        old.sprite.destroy();
        spare.push(old.texture);
      }
    }
    mostKept = Math.max(mostKept, tiles.size);
    dirty = true;
  };

  let indexed = false;
  const painter = startPainter((a) => {
    if (a.t === 'overview') {
      overview = new Sprite(new Texture({ source: new ImageSource({ resource: a.bitmap, scaleMode: 'linear' }) }));
      dirty = true;
      gotOverview();
    } else if (a.t === 'indexed') {
      indexed = true;
      dirty = true;
    } else if (a.t === 'tile') {
      paintMs += a.ms;
      addTile(a.key, a.bitmap);
    } else failed(new Error(a.why));
  });
  painter.ask({ t: 'init', ops, tile: TILE, overview: { px: ovPx, x: area.x, y: area.y, w: area.width, h: area.height } });

  /** The part of the world on screen. */
  const seen = () => {
    const hw = host.clientWidth / 2 / cam.scale;
    const hh = host.clientHeight / 2 / cam.scale;
    return { x0: cam.x - hw, y0: cam.y - hh, x1: cam.x + hw, y1: cam.y + hh };
  };
  /** Tiles of step `step` over the world box (only where the map has something). */
  const tilesOver = (step: number, r: { x0: number; y0: number; x1: number; y1: number }, margin = 0) => {
    const t = tileWorld(step);
    const out: { i: number; j: number }[] = [];
    const i0 = Math.max(Math.floor(area.x / t), Math.floor(r.x0 / t) - margin);
    const j0 = Math.max(Math.floor(area.y / t), Math.floor(r.y0 / t) - margin);
    const i1 = Math.min(Math.ceil((area.x + area.width) / t) - 1, Math.floor(r.x1 / t) + margin);
    const j1 = Math.min(Math.ceil((area.y + area.height) / t) - 1, Math.floor(r.y1 / t) + margin);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) out.push({ i, j });
    return out;
  };

  /** Tells the painter which tiles are wanted now: those on screen, nearest the middle first, and a ring around once the map is still. */
  let lastAsk = '';
  let stepSince = { step: -1, at: 0 };
  const askTiles = (now: number) => {
    if (!indexed) return;
    const step = stepFor(cam.scale, resolution);
    if (step !== stepSince.step) stepSince = { step, at: now };
    // (while a pinch passes through a zoom step, its tiles aren't worth making)
    if (now - stepSince.at < 150) return;
    const t = tileWorld(step);
    const dist = (p: { i: number; j: number }) => Math.hypot((p.i + 0.5) * t - cam.x, (p.j + 0.5) * t - cam.y);
    const want = tilesOver(step, seen(), now - lastMove > 200 ? 1 : 0)
      .filter((p) => !tiles.has(keyOf(step, p.i, p.j)))
      .sort((a, b) => dist(a) - dist(b))
      .slice(0, ASK_AHEAD)
      .map((p) => ({ key: keyOf(step, p.i, p.j), step, i: p.i, j: p.j }));
    const sig = want.map((w) => w.key).join(' ');
    if (sig === lastAsk) return;
    lastAsk = sig;
    painter.ask({ t: 'want', tiles: want });
  };

  // ---- each frame: the tiles on screen, edges on whole pixels so neighbours meet exactly ----
  const toPx = (v: number) => Math.round(v * resolution) / resolution;
  const put = (s: Sprite, x: number, y: number, w: number, h: number) => {
    const mx = host.clientWidth / 2;
    const my = host.clientHeight / 2;
    const sx0 = toPx(mx + (x - cam.x) * cam.scale);
    const sy0 = toPx(my + (y - cam.y) * cam.scale);
    s.position.set(sx0, sy0);
    s.width = toPx(mx + (x + w - cam.x) * cam.scale) - sx0;
    s.height = toPx(my + (y + h - cam.y) * cam.scale) - sy0;
  };
  const layout = () => {
    const step = stepFor(cam.scale, resolution);
    const r = seen();
    const list: Sprite[] = [];
    const here = tilesOver(step, r);
    const missing = here.some((p) => !tiles.has(keyOf(step, p.i, p.j)));
    // Where this step's tiles aren't all ready: the whole-town picture, then tiles of other steps (coarser first).
    if (missing) {
      if (overview) {
        put(overview, area.x, area.y, area.width, area.height);
        list.push(overview);
      }
      const steps = [...new Set([...tiles.values()].map((k) => k.step))].filter((k) => k !== step).sort((a, b) => a - b);
      for (const k of steps) {
        const t = tileWorld(k);
        for (const p of tilesOver(k, r)) {
          const tile = tiles.get(keyOf(k, p.i, p.j));
          if (!tile) continue;
          put(tile.sprite, p.i * t, p.j * t, t, t);
          list.push(tile.sprite);
        }
      }
    }
    const t = tileWorld(step);
    for (const p of here) {
      const tile = tiles.get(keyOf(step, p.i, p.j));
      if (!tile) continue;
      put(tile.sprite, p.i * t, p.j * t, t, t);
      list.push(tile.sprite);
    }
    // (only changed when the list changes: the order is the drawing order)
    const kids = tilesLayer.children;
    if (list.length !== kids.length || list.some((s, n) => kids[n] !== s)) {
      tilesLayer.removeChildren();
      if (list.length) tilesLayer.addChild(...list);
    }
    overlay.scale.set(cam.scale);
    overlay.position.set(host.clientWidth / 2 - cam.x * cam.scale, host.clientHeight / 2 - cam.y * cam.scale);
    if (grid.visible !== cam.scale >= 10) grid.visible = cam.scale >= 10;
  };

  let running = true;
  let lastMove = 0;
  followGestures(canvas, cam, () => {
    dirty = true;
    lastMove = performance.now();
  });
  const loop = (now: number) => {
    if (!running) return;
    askTiles(now);
    if (dirty) {
      dirty = false;
      layout();
      app.render();
    }
    requestAnimationFrame(loop);
  };

  try {
    await overviewReady;
  } catch (e) {
    painter.stop();
    app.destroy({ removeView: true }, { children: true });
    throw e;
  }
  layout();
  app.render();
  requestAnimationFrame(loop);
  const mb = (count: number) => Math.round(((count * TILE * TILE + (overview?.texture.width ?? 0) * (overview?.texture.height ?? 0)) * 4) / 1048576);
  return {
    canvas,
    resolution,
    info: () => `${made} made${made ? ` (${Math.round(paintMs / made)} ms each)` : ''}, up to ${mostKept} kept, ${mb(mostKept)} MB${painter.inWorker() ? '' : ', no worker'}`,
    destroy() {
      running = false;
      painter.stop();
      const textures = [...[...tiles.values()].map((t) => t.texture), ...spare, ...(overview ? [overview.texture] : [])];
      app.destroy({ removeView: true }, { children: true });
      for (const t of textures) {
        (t.source.resource as ImageBitmap | null)?.close?.();
        t.destroy(true);
      }
    },
  };
}
