// The map on screen with PixiJS (WebGL): the tiles of the map that never moves (tiles.ts) and
// the layers that change (overlay.ts), drawn only when something changed (no frames while
// nothing moves). Downloaded when a map is first shown.

import { Application } from 'pixi.js';
import { CssProbe } from './css.ts';
import { Overlay } from './overlay.ts';
import { cappedResolution } from './paint.ts';
import { TILE, TileLayer, type Camera } from './tiles.ts';

/** Whether this browser can draw with WebGL at all. */
export function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

export class MapEngine {
  readonly tiles: TileLayer;
  readonly overlay: Overlay;
  readonly css: CssProbe;
  readonly resolution: number;
  private app: Application;
  private dirty = true;
  private running = true;
  private frame = 0;
  private size = { w: 1, h: 1 };
  private cam: Camera = { x: 0, y: 0, scale: 40 };
  private mid = { x: 0, y: 0 };
  /** Called after each frame drawn (the speed test counts them). */
  onFrame: (ms: number) => void = () => {};

  private painted = '';

  private constructor(
    app: Application,
    private host: HTMLElement,
    resolution: number,
  ) {
    this.app = app;
    this.resolution = resolution;
    this.css = new CssProbe(host);
    this.tiles = new TileLayer(resolution, (s) => {
      // At least 40 tiles; more on big screens (a TV): one and a half screens' worth.
      const across = Math.ceil((s.w * resolution * 1.42) / TILE) + 1;
      const down = Math.ceil((s.h * resolution * 1.42) / TILE) + 1;
      return Math.max(40, Math.ceil(across * down * 1.6));
    });
    this.overlay = new Overlay(this.css);
    this.tiles.onChange = () => this.request();
    this.overlay.onChange = () => this.request();
    app.stage.addChild(this.tiles.container, this.overlay.world);
    app.stage.eventMode = 'none';
    app.stage.interactiveChildren = false;
    this.frame = requestAnimationFrame(this.loop);
  }

  /** Makes the map's canvas in `host` (throws when the device can't draw with WebGL). */
  static async create(host: HTMLElement, w: number, h: number): Promise<MapEngine> {
    const params = new URLSearchParams(location.search);
    const resolution = cappedResolution(window.devicePixelRatio, (navigator as Navigator & { deviceMemory?: number }).deviceMemory, params.get('res'));
    const app = new Application();
    await app.init({
      width: Math.max(1, w),
      height: Math.max(1, h),
      resolution,
      autoDensity: true,
      antialias: false,
      backgroundAlpha: 0,
      powerPreference: 'high-performance',
      autoStart: false,
      preference: 'webgl',
    });
    const canvas = app.canvas;
    canvas.style.display = 'block';
    canvas.style.position = 'absolute';
    canvas.style.inset = '0';
    canvas.style.touchAction = 'none';
    canvas.setAttribute('aria-hidden', 'true');
    host.appendChild(canvas);
    const engine = new MapEngine(app, host, resolution);
    engine.size = { w: Math.max(1, w), h: Math.max(1, h) };
    return engine;
  }

  get canvas() {
    return this.app.canvas;
  }

  resize(w: number, h: number) {
    if (w < 1 || h < 1 || (w === this.size.w && h === this.size.h)) return;
    this.size = { w, h };
    this.app.renderer.resize(w, h);
    this.view(this.cam, this.mid, false);
  }

  /**
   * The camera: centre and pixels a square; `mid` is where its centre is on the board (the
   * middle of what floating controls leave uncovered).
   */
  view(cam: Camera, mid: { x: number; y: number }, moving: boolean) {
    this.cam = cam;
    this.mid = mid;
    // (the tiles think in a screen centred on the camera: the part shown, grown to the whole board)
    const w = 2 * Math.max(mid.x, this.size.w - mid.x);
    const h = 2 * Math.max(mid.y, this.size.h - mid.y);
    this.tiles.view(cam, { w, h }, moving);
    this.tiles.container.position.set(mid.x - w / 2, mid.y - h / 2);
    this.overlay.place(cam, mid);
    this.request();
    if (!moving) this.tiles.ask(performance.now());
  }

  request() {
    this.dirty = true;
  }

  private loop = (now: number) => {
    if (!this.running) return;
    this.tiles.ask(now);
    if (this.tiles.animate(now)) this.dirty = true;
    if (this.dirty) {
      this.dirty = false;
      const t0 = performance.now();
      this.app.render();
      this.onFrame(performance.now() - t0);
    }
    // (on the page for checks and screenshots: whether every tile on screen is painted)
    const painted = this.tiles.settled ? 'yes' : 'no';
    if (painted !== this.painted) this.host.dataset.painted = this.painted = painted;
    this.frame = requestAnimationFrame(this.loop);
  };

  destroy() {
    this.running = false;
    cancelAnimationFrame(this.frame);
    this.tiles.destroy();
    this.overlay.destroy();
    this.css.destroy();
    this.app.destroy({ removeView: true }, { children: true });
  }
}
