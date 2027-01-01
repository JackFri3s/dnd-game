// The map on screen with PixiJS (WebGL): the tiles of the map that never moves (tiles.ts) and
// the layers that change (overlay.ts), drawn only when something changed (no frames while
// nothing moves). Downloaded when a map is first shown.

import { Application, Container, ImageSource, Sprite, Texture, Ticker } from 'pixi.js';
import { CssProbe } from './css.ts';
import type { Point } from '../../../shared/geometry.ts';
import { Living, type LivingSpec } from './living/living.ts';
import { Overlay } from './overlay.ts';
import { cappedResolution } from './paint.ts';
import { TILE, TileLayer, type Camera } from './tiles.ts';
import { isAway, watchAway } from '../testSeat.ts';

/** Whether this browser can draw with WebGL at all. */
export function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

/** How often PixiJS may look for graphics memory to clear (ms); it decides itself when it is time. */
const SWEEP = 5000;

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
    this.tiles.onChange = () => {
      this.repaint = true;
      this.request();
    };
    this.overlay.onChange = () => this.request();
    this.ground.addChild(this.tiles.container);
    app.stage.addChild(this.ground, this.overlay.world);
    app.stage.eventMode = 'none';
    app.stage.interactiveChildren = false;
    addEventListener('pointerdown', this.press, { capture: true, passive: true });
    this.unwatch = watchAway(() => isAway() || this.request());
    this.frame = requestAnimationFrame(this.loop);
  }

  private unwatch: () => void;

  /** The map's tiles; while the place is alive they are drawn into a picture first (living/wind.ts), again only when `repaint` says so. */
  private ground = new Container();
  private repaint = true;
  private living: Living | null = null;
  /** The shadows on the map are those of the place and hour it shows (useMapPaint). */
  shaded = true;
  /** The living place couldn't be kept up here: it stays still. */
  onQuit: () => void = () => {};

  /** The place as it lives now (null: it stands still). */
  /** Who is out on an errand at about `p` (the DM may tap them). */
  walkerAt(p: Point) {
    return this.living?.walkerAt(p) ?? null;
  }
  isOut(home: Point) {
    return !!this.living?.isOut(home);
  }

  live(spec: LivingSpec | null) {
    const { living } = this;
    if (living && spec && living.spec.place === spec.place && living.spec.art === spec.art && living.spec.small === spec.small) return living.update(spec);
    if (living) {
      living.wind?.mesh.removeFromParent();
      living.destroy();
      this.living = null;
      this.app.stage.addChildAt(this.ground, 0);
    }
    const next = (this.living = spec && Living.make(spec, { ...this.overlay.alive, quit: () => this.onQuit() }, this.size, this.resolution));
    if (next?.wind) {
      this.ground.removeFromParent();
      this.app.stage.addChildAt(next.wind.mesh, 0);
      this.repaint = true;
    }
    next?.view(this.cam, this.mid);
    this.host.dataset.living = next ? 'yes' : 'no';
    this.request();
  }

  /** A tap anywhere: its answer goes before the next frame of an effect. */
  private press = () => {
    const now = performance.now();
    this.living?.makeWay(now);
    this.rested = Math.max(this.rested, now + this.overlay.effects.makeWay(now));
  };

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
    // (PixiJS's own ticker would ask for a frame every frame: stopped, and its one job here, clearing
    // graphics memory no longer used, is done by the loop now and then: see SWEEP)
    Ticker.system.autoStart = false;
    Ticker.system.stop();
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

  private vignette: { color: number; alpha: number } | null = null;
  private vignetteSprite: Sprite | null = null;

  /**
   * The darkening at the screen's edges of the hour (outdoors; null: none), over the map as on
   * the approved test scene: one small picture stretched over the screen, made again on resize.
   */
  setVignette(v: { color: number; alpha: number } | null) {
    if (JSON.stringify(v) === JSON.stringify(this.vignette)) return;
    this.vignette = v;
    this.drawVignette();
    this.request();
  }

  private drawVignette() {
    if (this.vignetteSprite) {
      this.vignetteSprite.destroy({ texture: true, textureSource: true });
      this.vignetteSprite = null;
    }
    const v = this.vignette;
    if (!v || typeof document === 'undefined') return;
    const { w, h } = this.size;
    const k = 0.25;
    const c = document.createElement('canvas');
    c.width = Math.max(4, Math.round(w * k));
    c.height = Math.max(4, Math.round(h * k));
    const g = c.getContext('2d');
    if (!g) return;
    const rgb = `${(v.color >> 16) & 255},${(v.color >> 8) & 255},${v.color & 255}`;
    const gr = g.createRadialGradient(c.width / 2, c.height / 2, c.height * 0.45, c.width / 2, c.height / 2, c.height * 1.05);
    gr.addColorStop(0, `rgba(${rgb},0)`);
    gr.addColorStop(1, `rgba(${rgb},${v.alpha})`);
    g.fillStyle = gr;
    g.fillRect(0, 0, c.width, c.height);
    const sprite = new Sprite(new Texture({ source: new ImageSource({ resource: c, scaleMode: 'linear' }) }));
    sprite.width = w;
    sprite.height = h;
    sprite.eventMode = 'none';
    this.app.stage.addChild(sprite);
    this.vignetteSprite = sprite;
  }

  resize(w: number, h: number) {
    if (w < 1 || h < 1 || (w === this.size.w && h === this.size.h)) return;
    this.size = { w, h };
    this.app.renderer.resize(w, h);
    this.living?.resize(w, h);
    this.drawVignette();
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
    this.living?.view(cam, mid);
    this.repaint = true;
    this.request();
    if (!moving) this.tiles.ask(performance.now());
  }

  request() {
    this.dirty = true;
    this.idle = 0;
    this.wake();
  }

  /**
   * The loop runs while something happens (drawing, tiles still to paint, ghosts fading, a place
   * alive) and stops after a quiet half second, so a still map costs the device nothing (the panel over it
   * scrolls without the map's frames in the way). request() starts it again; a slow beat checks
   * now and then anyway.
   */
  private idle = 0;
  private swept = 0;
  private beat: ReturnType<typeof setTimeout> | undefined;
  private wake() {
    if (this.running && !this.frame) this.frame = requestAnimationFrame(this.loop);
  }

  private effects = '';
  private rested = 0;
  /** The rest due once the frame just drawn is done (it can take the graphics chip longer than the page knows). */
  private breath = 0;

  private loop = (now: number) => {
    this.frame = 0;
    // (out of sight on the test table: nothing is drawn until it shows again)
    if (!this.running || isAway()) return;
    if (this.breath) this.rested = now + this.breath;
    this.breath = 0;
    if (now - this.swept > SWEEP) {
      this.swept = now;
      Ticker.system.update();
    }
    this.tiles.ask(now);
    const fading = this.tiles.animate(now);
    // (creatures walking or turning)
    if ((this.dirty || now >= this.rested) && this.overlay.tick(now)) this.dirty = true;
    // (for checks: see `load`)
    const { running, peak, cover, shown } = this.overlay.effects.load;
    const effects = `${running} ${peak} ${cover} ${shown}`;
    if (effects !== this.effects) this.host.dataset.effects = this.effects = effects;
    if (fading) this.dirty = this.repaint = true;
    // (the living place comes last, and its frames don't keep the loop awake: see the end)
    const calm = !this.dirty;
    if (now >= this.rested && this.living?.hold(this.overlay.acting || this.living.holding, now)) this.dirty = true;
    if (now >= this.rested && this.living?.tick(now, this.shaded && this.tiles.settled)) this.dirty = true;
    // (too slow for wind and water: the ground is drawn as it is, and only what lives on it moves;
    // and back again once the device keeps up)
    const wind = this.living?.wind;
    if (wind && this.living!.plain === !!wind.mesh.parent) {
      const { plain } = this.living!;
      (plain ? wind.mesh : this.ground).removeFromParent();
      this.app.stage.addChildAt(plain ? this.ground : wind.mesh, 0);
      this.host.dataset.living = plain ? 'plain' : 'yes';
      this.dirty = this.repaint = true;
    }
    const drew = this.dirty;
    if (this.dirty) {
      this.dirty = false;
      const t0 = performance.now();
      if (wind && !this.living!.plain && this.repaint) this.app.renderer.render({ container: this.ground, target: wind.map, clear: true, clearColor: [0, 0, 0, 0] });
      this.repaint = false;
      this.app.render();
      this.onFrame(performance.now() - t0);
      this.breath = this.overlay.effects.rest();
    }
    // (on the page for checks and screenshots: whether every tile on screen is painted)
    const painted = this.tiles.settled ? 'yes' : 'no';
    if (painted !== this.painted) {
      this.host.dataset.painted = this.painted = painted;
      // (and how long the tiles took to paint: made, ms each)
      const s = this.tiles.stats;
      if (painted === 'yes') this.host.dataset.tiles = `${s.made} ${s.made ? Math.round(s.paintMs / s.made) : 0}`;
    }
    this.idle = (drew && !calm) || fading || painted === 'no' || now < this.rested ? 0 : this.idle + 1;
    // (a living place asks for every frame and draws when it is due: a timer lands a frame late)
    if (this.idle < 30 || this.living) this.wake();
    else {
      clearTimeout(this.beat);
      this.beat = setTimeout(() => {
        this.idle = 29;
        this.wake();
      }, 1000);
    }
  };

  destroy() {
    this.running = false;
    this.unwatch();
    removeEventListener('pointerdown', this.press, { capture: true });
    cancelAnimationFrame(this.frame);
    clearTimeout(this.beat);
    this.living?.destroy();
    this.tiles.destroy();
    this.overlay.destroy();
    this.css.destroy();
    this.app.destroy({ removeView: true }, { children: true });
  }
}
