// The map that never moves, on screen as tiles (PixiJS sprites): square pictures of TILE × TILE
// pixels at a few sizes (one per zoom step, each twice the last), painted in a worker
// (painter.ts). While the map moves, only the handful of tiles on screen are drawn.
// - One small picture of the whole map comes first, so the map shows at once; until a tile is
//   ready, that picture or a tile of another size stands in.
// - The nearest tiles to the middle of the screen are painted first.
// - Tiles far away are freed (their textures reused): at most `maxTiles` are kept.
// - When the map changes (a door, a roof, the hour), only the tiles it touches are painted
//   again; the old ones stay on screen until every new one on screen has arrived, then the new
//   ones fade in together (no patchwork of old and new while the light changes). A small change
//   (a door) shows at once as a patch over the old tiles, which are painted again once it's quiet.

import { Container, ImageSource, Sprite, Texture } from 'pixi.js';
import type { Box, Op } from './ops.ts';
import { PATCH_REST, boxesMeet, stepFor } from './paint.ts';
import type { Patch, PainterAnswer, PainterAsk, TileJob } from './painter.ts';
import type { Walked } from './walk.ts';

/** Tile size in pixels. */
export const TILE = 512;
/** The small picture of the whole map: at most this wide at first (quick)… */
const OVERVIEW_MAX = 1024;
/** …and up to this wide once the screen's tiles are done, on big screens (a TV showing it all). */
const OVERVIEW_SHARP = 2048;
/** How long new tiles take to fade in over the old ones (ms). */
const FADE_MS = 280;
/** Tiles asked of the painter at once (it paints them in this order). */
const ASK_AHEAD = 6;

export interface Camera {
  x: number;
  y: number;
  scale: number;
}

interface Tile {
  step: number;
  i: number;
  j: number;
  texture: Texture<ImageSource>;
  sprite: Sprite;
  stale: boolean;
  /** Stale only where patches show the change already: no hurry, and nothing to fade. */
  patched: boolean;
  /** Its new picture, waiting for the rest of the screen's (see `flush`). */
  next: ImageBitmap | null;
}

/** An old tile picture fading out over its new one. */
interface Ghost {
  tile: Tile;
  sprite: Sprite;
  start: number;
}

/** Numbers about the tiles, for the speed test and the checks. */
export interface TileStats {
  made: number;
  paintMs: number;
  mostKept: number;
  inWorker: boolean;
  sceneMs: number;
  overviewMs: number;
  ops: number;
}

/** The painter in a worker, or on the page where a worker can't paint. */
function startPainter(onAnswer: (a: PainterAnswer) => void): { ask: (a: PainterAsk, transfer?: Transferable[]) => void; inWorker: () => boolean; stop: () => void } {
  let worker: Worker | null = null;
  let local: ((a: PainterAsk) => void) | null = null;
  let stopped = false;
  const sent: PainterAsk[] = [];
  const goLocal = async () => {
    worker?.terminate();
    worker = null;
    const { tilePainter } = await import('./painter.ts');
    // (once stopped, what it was still painting is dropped)
    local = tilePainter((a) => (stopped ? 'bitmap' in a && a.bitmap.close() : onAnswer(a)));
    for (const a of sent.splice(0)) local(a);
  };
  try {
    worker = new Worker(new URL('./painterWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<PainterAnswer>) => {
      if (stopped) return 'bitmap' in e.data && e.data.bitmap.close();
      // (a worker without a 2D canvas: paint on the page instead)
      if (e.data.t === 'failed' && worker && /2D|getContext|OffscreenCanvas|not a function|undefined/i.test(e.data.why)) void goLocal();
      else onAnswer(e.data);
    };
    worker.onerror = () => {
      if (!stopped) void goLocal();
    };
  } catch {
    void goLocal();
  }
  return {
    ask(a, transfer = []) {
      // (scenes are kept until the page painter is up, if the worker fails)
      if (a.t === 'scene') sent.push(a);
      if (worker) worker.postMessage(a, transfer);
      else if (local) local(a);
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

export class TileLayer {
  readonly container = new Container();
  private tiles = new Map<string, Tile>();
  private spare: Texture<ImageSource>[] = [];
  private patches: { box: Box; sprite: Sprite }[] = [];
  /** Until when tiles under patches wait (see PATCH_REST). */
  private restUntil = 0;
  private overview: Sprite | null = null;
  private overviewArea: Box = { x0: 0, y0: 0, x1: 1, y1: 1 };
  private area: Box = { x0: 0, y0: 0, x1: 1, y1: 1 };
  private painter: ReturnType<typeof startPainter>;
  private ids = new Map<string, number>();
  private nextId = 1;
  private imagesSent = 0;
  private ready = false;
  private lastAsk = '';
  private stepSince = { step: -1, at: 0 };
  private cam: Camera = { x: 0, y: 0, scale: 1 };
  private screen = { w: 1, h: 1 };
  private lastMove = 0;
  private generation = 0;
  private scenesAsked = 0;
  /** Whether the overview is of this map (not the last one). */
  private fresh = false;
  private ghosts: Ghost[] = [];
  stats: TileStats = { made: 0, paintMs: 0, mostKept: 0, inWorker: true, sceneMs: 0, overviewMs: 0, ops: 0 };
  /** Called when something new should be drawn (a tile arrived). */
  onChange: () => void = () => {};
  /** Called once the map is on screen (the first overview after a scene). */
  onReady: () => void = () => {};
  /** Called when pictures (by address) couldn't be unpacked on this device. */
  onLost: (pictures: string[]) => void = () => {};

  constructor(
    private resolution: number,
    private maxTilesFor: (screen: { w: number; h: number }) => number,
  ) {
    this.painter = startPainter((a) => this.answer(a));
    this.container.eventMode = 'none';
    this.container.interactiveChildren = false;
  }

  /** Each thing as text, kept with it: what the walker didn't read again isn't written out again. */
  private texts = new WeakMap<Op, string>();
  private patternsSent = '';

  /** The map's drawing now (as read by walk.ts): only what changed is sent. */
  setScene(w: Walked, reset = false) {
    if (reset) {
      this.ids.clear();
      this.imagesSent = 0;
      this.dropTiles();
      this.ready = false;
      this.fresh = false;
      // (the last map's overview goes too: better nothing for a moment than the wrong map)
      if (this.overview) {
        (this.overview.texture.source.resource as ImageBitmap | null)?.close?.();
        this.overview.destroy({ texture: true, textureSource: true });
        this.overview = null;
      }
    }
    const seen = new Map<string, number>();
    const order: number[] = [];
    const added: { id: number; op: Op }[] = [];
    const ids = new Map<string, number>();
    for (const op of w.ops) {
      let base = this.texts.get(op);
      if (base === undefined) this.texts.set(op, (base = JSON.stringify(op)));
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      const key = n > 1 ? `${base}#${n}` : base;
      let id = this.ids.get(key);
      if (id === undefined) {
        id = this.nextId++;
        added.push({ id, op });
      }
      ids.set(key, id);
      order.push(id);
    }
    this.ids = ids;
    this.stats.ops = order.length;
    const images = w.images.slice(this.imagesSent).map((res, k) => ({ n: this.imagesSent + k, res, bitmap: null }));
    this.imagesSent = w.images.length;
    if (!added.length && !images.length && !reset && order.length === this.lastOrder.length && order.every((id, i) => id === this.lastOrder[i])) return;
    this.lastOrder = order;
    this.generation++;
    this.scenesAsked++;
    const big = typeof screen === 'undefined' ? 0 : Math.max(screen.width, screen.height) * this.resolution;
    const sharpMax = Math.min(OVERVIEW_SHARP, Math.max(OVERVIEW_MAX, Math.ceil(big / 256) * 256));
    const patterns = JSON.stringify(w.patterns);
    const samePatterns = patterns === this.patternsSent;
    this.patternsSent = patterns;
    this.painter.ask({ t: 'scene', order, added, patterns: samePatterns ? null : w.patterns, images, tile: TILE, overviewMax: OVERVIEW_MAX, sharpMax, reset, step: stepFor(this.cam.scale, this.resolution), seen: this.seen() });
  }
  private lastOrder: number[] = [];

  /** Where the camera is now (centre in map units, pixels a unit) and the screen's size. */
  view(cam: Camera, screen: { w: number; h: number }, moving: boolean) {
    this.cam = cam;
    this.screen = screen;
    if (moving) this.lastMove = performance.now();
    this.layout();
  }

  private answer(a: PainterAnswer) {
    if (a.t === 'scene') {
      this.scenesAsked = Math.max(0, this.scenesAsked - 1);
      this.area = a.area;
      this.stats.sceneMs = a.ms;
      if (a.dirty === 'all') {
        for (const t of this.tiles.values()) [t.stale, t.patched] = [true, false];
      } else {
        for (const t of this.tiles.values()) {
          const w = TILE / 2 ** t.step;
          const b = { x0: t.i * w, y0: t.j * w, x1: (t.i + 1) * w, y1: (t.j + 1) * w };
          if (!a.dirty.some((d) => boxesMeet(d, b))) continue;
          t.patched = !!a.patches && (t.patched || !t.stale);
          t.stale = true;
        }
      }
      if (a.patches) {
        this.restUntil = performance.now() + PATCH_REST;
        setTimeout(() => this.ask(performance.now()), PATCH_REST + 20);
        for (const p of a.patches) this.addPatch(p);
        this.layout();
        if (a.patches.length) this.onChange();
      }
      this.lastAsk = '';
      this.ready = true;
      this.ask(performance.now());
    } else if (a.t === 'overview') {
      this.stats.overviewMs = a.ms;
      const old = this.overview;
      this.overview = new Sprite(new Texture({ source: new ImageSource({ resource: a.bitmap, scaleMode: 'linear' }) }));
      this.overviewArea = a.area;
      this.fresh = true;
      if (old) {
        (old.texture.source.resource as ImageBitmap | null)?.close?.();
        old.destroy({ texture: true, textureSource: true });
      }
      this.layout();
      this.changed(this.overview);
      this.onReady();
    } else if (a.t === 'tile') {
      this.stats.paintMs += a.ms;
      this.addTile(a.key, a.bitmap);
      this.ask(performance.now());
    } else if (a.t === 'lost') {
      this.onLost(a.pictures);
    } else {
      console.warn('map tiles:', a.why);
    }
  }

  private addPatch({ bitmap, box }: Patch) {
    // (over an older one of the same place: that one goes)
    const inside = (o: Box) => o.x0 >= box.x0 && o.y0 >= box.y0 && o.x1 <= box.x1 && o.y1 <= box.y1;
    for (const p of this.patches.filter((o) => inside(o.box))) this.dropPatch(p);
    this.patches.push({ box, sprite: new Sprite(new Texture({ source: new ImageSource({ resource: bitmap, scaleMode: 'linear' }) })) });
  }

  private dropPatch(p: { box: Box; sprite: Sprite }) {
    this.patches = this.patches.filter((o) => o !== p);
    (p.sprite.texture.source.resource as ImageBitmap | null)?.close?.();
    p.sprite.destroy({ texture: true, textureSource: true });
  }

  private tileWorld(step: number) {
    return TILE / 2 ** step;
  }

  private addTile(key: string, bitmap: ImageBitmap) {
    const [step, i, j] = key.split('/').map(Number);
    const old = this.tiles.get(key);
    if (old) {
      // A tile painted again (the map changed there): kept until the screen's others are done.
      old.next?.close();
      old.next = bitmap;
      old.stale = false;
      const same = old.patched;
      this.layout();
      // (under a patch it looks as it did: nothing to draw)
      if (!same) this.changed(old.sprite);
      return;
    }
    let texture = this.spare.pop();
    if (texture) {
      (texture.source.resource as ImageBitmap | null)?.close?.();
      texture.source.resource = bitmap;
      texture.source.update();
    } else texture = new Texture({ source: new ImageSource({ resource: bitmap, scaleMode: 'linear' }) });
    this.tiles.set(key, { step, i, j, texture, sprite: new Sprite(texture), stale: false, patched: false, next: null });
    this.stats.made++;
    const max = this.maxTilesFor(this.screen);
    if (this.tiles.size > max) {
      const now = stepFor(this.cam.scale, this.resolution);
      // (those on screen never go: a corner of it can lie further from the middle than the ring above it)
      const shown = new Set(this.tilesOver(now, this.seen()).map((p) => `${now}/${p.i}/${p.j}`));
      const far = (k: Tile) => {
        const w = this.tileWorld(k.step);
        return Math.abs(k.step - now) * 1e6 + (shown.has(`${k.step}/${k.i}/${k.j}`) ? 0 : 1e5) + Math.hypot((k.i + 0.5) * w - this.cam.x, (k.j + 0.5) * w - this.cam.y);
      };
      const order = [...this.tiles.entries()].sort((a, b) => far(b[1]) - far(a[1]));
      for (const [k, t] of order.slice(0, this.tiles.size - max)) this.forget(k, t);
    }
    this.stats.mostKept = Math.max(this.stats.mostKept, this.tiles.size);
    this.layout();
    const made = this.tiles.get(key);
    if (made) this.changed(made.sprite);
  }

  /** Asks for the screen to be drawn again when this is on it (not for the tiles ready around it). */
  private changed(s: Sprite) {
    if (this.container.children.includes(s)) this.onChange();
  }

  private forget(key: string, t: Tile) {
    this.tiles.delete(key);
    t.next?.close();
    t.next = null;
    for (const g of this.ghosts.filter((g) => g.tile === t)) this.unghost(g);
    t.sprite.destroy();
    this.spare.push(t.texture);
  }

  private unghost(g: Ghost) {
    this.ghosts = this.ghosts.filter((o) => o !== g);
    (g.sprite.texture.source.resource as ImageBitmap | null)?.close?.();
    g.sprite.destroy({ texture: true, textureSource: true });
  }

  /**
   * New tile pictures go on screen together once none on screen is still waiting for its new
   * one; those on screen fade in over the old (kept as ghosts for a moment).
   */
  private flush(here: { i: number; j: number }[], step: number) {
    let waiting = false;
    let any = false;
    for (const p of here) {
      const t = this.tiles.get(`${step}/${p.i}/${p.j}`);
      if (t?.stale && !t.patched) waiting = true;
      if (t?.next) any = true;
    }
    if (waiting) return;
    if (!any && ![...this.tiles.values()].some((t) => t.next)) return;
    const shown = new Set(here.map((p) => `${step}/${p.i}/${p.j}`));
    const now = performance.now();
    for (const [key, t] of this.tiles) {
      if (!t.next) continue;
      if (shown.has(key) && !t.patched) {
        // (the ghost takes the old picture's source; the tile gets a new one)
        this.ghosts.push({ tile: t, sprite: new Sprite(new Texture({ source: t.texture.source })), start: now });
        t.texture.source = new ImageSource({ resource: t.next, scaleMode: 'linear' });
      } else {
        (t.texture.source.resource as ImageBitmap | null)?.close?.();
        t.texture.source.resource = t.next;
        t.texture.source.update();
      }
      t.next = null;
      t.patched &&= t.stale;
    }
  }

  /** Fades the ghosts; true while some are left (the screen should be drawn again). */
  animate(now: number) {
    if (!this.ghosts.length) return false;
    for (const g of [...this.ghosts]) {
      const k = (now - g.start) / FADE_MS;
      if (k >= 1) this.unghost(g);
      else g.sprite.alpha = 1 - k * k * (3 - 2 * k);
    }
    this.layout();
    return true;
  }

  /** Whether the screen shows the map as it is now, every tile on it painted (screenshots wait for this). */
  get settled() {
    if (!this.ready || !this.overview || !this.fresh || this.scenesAsked > 0 || this.ghosts.length) return false;
    const step = stepFor(this.cam.scale, this.resolution);
    return this.tilesOver(step, this.seen()).every((p) => {
      const t = this.tiles.get(`${step}/${p.i}/${p.j}`);
      return t && !t.stale && !t.next;
    });
  }

  private dropTiles() {
    for (const p of [...this.patches]) this.dropPatch(p);
    for (const [k, t] of [...this.tiles]) this.forget(k, t);
    this.container.removeChildren();
    this.lastAsk = '';
  }

  /** The part of the world on screen. */
  private seen() {
    const hw = this.screen.w / 2 / this.cam.scale;
    const hh = this.screen.h / 2 / this.cam.scale;
    return { x0: this.cam.x - hw, y0: this.cam.y - hh, x1: this.cam.x + hw, y1: this.cam.y + hh };
  }

  /** Tiles of a step over a world box (only where the map has something). */
  private tilesOver(step: number, r: Box, margin = 0) {
    const t = this.tileWorld(step);
    const a = this.area;
    const out: { i: number; j: number }[] = [];
    const i0 = Math.max(Math.floor(a.x0 / t), Math.floor(r.x0 / t) - margin);
    const j0 = Math.max(Math.floor(a.y0 / t), Math.floor(r.y0 / t) - margin);
    const i1 = Math.min(Math.ceil(a.x1 / t) - 1, Math.floor(r.x1 / t) + margin);
    const j1 = Math.min(Math.ceil(a.y1 / t) - 1, Math.floor(r.y1 / t) + margin);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) out.push({ i, j });
    return out;
  }

  /** How many tiles the screen shows at the current step. */
  visibleCount() {
    return this.tilesOver(stepFor(this.cam.scale, this.resolution), this.seen()).length;
  }

  /** Tells the painter which tiles are wanted now: missing or out of date on screen, nearest the middle first, and a ring around once the map is still. */
  ask(now: number) {
    if (!this.ready) return;
    const step = stepFor(this.cam.scale, this.resolution);
    if (step !== this.stepSince.step) this.stepSince = { step, at: now };
    // (while a pinch passes through a zoom step, its tiles aren't worth making)
    if (now - this.stepSince.at < 150) {
      setTimeout(() => this.ask(performance.now()), 160);
      return;
    }
    const t = this.tileWorld(step);
    const dist = (p: { i: number; j: number }) => Math.hypot((p.i + 0.5) * t - this.cam.x, (p.j + 0.5) * t - this.cam.y);
    const still = now - this.lastMove > 200;
    const key = (p: { i: number; j: number }) => `${step}/${p.i}/${p.j}`;
    // (of the ring only as many as are kept: one more would push another out, and be asked for again and again)
    const here = this.tilesOver(step, this.seen());
    const on = new Set(here.map(key));
    const ring = still ? this.tilesOver(step, this.seen(), 1).filter((p) => !on.has(key(p))).sort((a, b) => dist(a) - dist(b)) : [];
    const want: TileJob[] = [...here, ...ring.slice(0, Math.max(0, this.maxTilesFor(this.screen) - here.length))]
      .filter((p) => {
        const have = this.tiles.get(key(p));
        return !have || (have.stale && !(have.patched && now < this.restUntil));
      })
      .sort((a, b) => Number(on.has(key(b))) - Number(on.has(key(a))) || dist(a) - dist(b))
      .slice(0, ASK_AHEAD)
      .map((p) => ({ key: key(p), step, i: p.i, j: p.j }));
    const sig = want.map((w) => w.key).join(' ');
    if (sig === this.lastAsk) return;
    this.lastAsk = sig;
    this.painter.ask({ t: 'want', tiles: want });
  }

  /** Puts the tiles on screen for the camera: this step's, and stand-ins where they aren't ready. */
  private layout() {
    const cam = this.cam;
    const res = this.resolution;
    const mx = this.screen.w / 2;
    const my = this.screen.h / 2;
    // (edges on whole pixels, so neighbours meet exactly)
    const toPx = (v: number) => Math.round(v * res) / res;
    const put = (s: Sprite, x: number, y: number, w: number, h: number) => {
      const sx0 = toPx(mx + (x - cam.x) * cam.scale);
      const sy0 = toPx(my + (y - cam.y) * cam.scale);
      s.position.set(sx0, sy0);
      s.width = toPx(mx + (x + w - cam.x) * cam.scale) - sx0;
      s.height = toPx(my + (y + h - cam.y) * cam.scale) - sy0;
    };
    const step = stepFor(cam.scale, res);
    const r = this.seen();
    const list: Sprite[] = [];
    const here = this.tilesOver(step, r);
    this.flush(here, step);
    // (a patch goes once the tiles under it are painted again)
    for (const p of [...this.patches]) {
      const under = this.tilesOver(step, p.box).map((k) => this.tiles.get(`${step}/${k.i}/${k.j}`));
      if (under.length && under.every((t) => t && !t.stale && !t.next)) this.dropPatch(p);
    }
    const missing = here.some((p) => !this.tiles.has(`${step}/${p.i}/${p.j}`));
    if (missing) {
      if (this.overview) {
        const o = this.overviewArea;
        put(this.overview, o.x0, o.y0, o.x1 - o.x0, o.y1 - o.y0);
        list.push(this.overview);
      }
      const steps = [...new Set([...this.tiles.values()].map((k) => k.step))].filter((k) => k !== step).sort((a, b) => a - b);
      for (const k of steps) {
        const t = this.tileWorld(k);
        for (const p of this.tilesOver(k, r)) {
          const tile = this.tiles.get(`${k}/${p.i}/${p.j}`);
          if (!tile) continue;
          put(tile.sprite, p.i * t, p.j * t, t, t);
          list.push(tile.sprite);
        }
      }
    }
    const t = this.tileWorld(step);
    for (const p of here) {
      const tile = this.tiles.get(`${step}/${p.i}/${p.j}`);
      if (!tile) continue;
      put(tile.sprite, p.i * t, p.j * t, t, t);
      list.push(tile.sprite);
    }
    for (const g of this.ghosts) {
      if (!list.includes(g.tile.sprite)) continue;
      g.sprite.position.copyFrom(g.tile.sprite.position);
      g.sprite.width = g.tile.sprite.width;
      g.sprite.height = g.tile.sprite.height;
      list.push(g.sprite);
    }
    // (a patch lies as its part of the tiles does, whose edges are on whole pixels: nothing shifts
    // when the tiles take over)
    const within = (v: number, at: (edge: number) => number) => {
      const k = Math.floor(v / t);
      const from = at(k * t);
      return from + (v / t - k) * (at((k + 1) * t) - from);
    };
    const atX = (x: number) => toPx(mx + (x - cam.x) * cam.scale);
    const atY = (y: number) => toPx(my + (y - cam.y) * cam.scale);
    for (const { box: b, sprite } of this.patches) {
      const x = within(b.x0, atX);
      const y = within(b.y0, atY);
      sprite.position.set(x, y);
      sprite.width = within(b.x1, atX) - x;
      sprite.height = within(b.y1, atY) - y;
      list.push(sprite);
    }
    const kids = this.container.children;
    if (list.length !== kids.length || list.some((s, n) => kids[n] !== s)) {
      this.container.removeChildren();
      if (list.length) this.container.addChild(...list);
    }
  }

  /** Megabytes the tiles take on the graphics card (at most kept). */
  megabytes() {
    const ov = this.overview ? this.overview.texture.width * this.overview.texture.height : 0;
    return Math.round(((this.stats.mostKept * TILE * TILE + ov) * 4) / 1048576);
  }

  get inWorker() {
    return this.painter.inWorker();
  }

  /** Whether the map is on screen (its overview at least). */
  get shown() {
    return this.ready && !!this.overview;
  }

  destroy() {
    this.painter.stop();
    for (const g of [...this.ghosts]) this.unghost(g);
    for (const p of [...this.patches]) this.dropPatch(p);
    for (const t of this.tiles.values()) t.next?.close();
    const textures = [...[...this.tiles.values()].map((t) => t.texture), ...this.spare, ...(this.overview ? [this.overview.texture] : [])];
    this.container.destroy({ children: true });
    for (const t of textures) {
      (t.source.resource as ImageBitmap | null)?.close?.();
      t.destroy(true);
    }
    this.tiles.clear();
  }
}
