// The town map drawn with PixiJS (WebGL), only for the speed test (/speedtest): is it smoother
// than today's SVG map on real phones? It uses the map's own drawing code (drawPlace) and the
// map's colours from the stylesheet, so the shapes are the same; only the way they reach the
// screen differs. Only the drawn map: never the art packs' pictures. This is the plain way:
// every shape is drawn again each frame, at the screen's full pixel ratio (the tiled way is in
// pixiTiles.ts; the shapes themselves are made in pixiScene.ts).
// This file (and PixiJS) is downloaded only by the speed test page.

import { Application, Container, Culler, Rectangle } from 'pixi.js';
import type { Place } from '../../../shared/places.ts';
import type { Token } from '../../../shared/protocol.ts';
import { addStaticMap, addTokens, cssColours, followGestures, makeGrid, type Camera } from './pixiScene.ts';

export type { Camera } from './pixiScene.ts';

export interface PixiMap {
  /** Takes the pointer events (the speed test's gestures are sent here). */
  canvas: HTMLCanvasElement;
  /** The pixel ratio it draws at. */
  resolution: number;
  /** Extra facts for the results ("40 tiles, 40 MB"). */
  info?: () => string;
  destroy(): void;
}

/** Draws the place into `host` and starts answering gestures; resolves once the first frame is drawn. */
export async function makePixiMap(host: HTMLElement, place: Place, tokens: Token[], start: Camera): Promise<PixiMap> {
  const css = cssColours(host);
  const app = new Application();
  await app.init({
    resizeTo: host,
    resolution: window.devicePixelRatio || 1,
    autoDensity: true,
    antialias: false,
    background: css.colour('var(--board-outside)'),
    autoStart: false,
    preference: 'webgl',
  });
  const canvas = app.canvas;
  canvas.style.display = 'block';
  canvas.style.touchAction = 'none';
  host.appendChild(canvas);
  // Gestures are read straight from the canvas: no hit testing through thousands of shapes.
  app.stage.eventMode = 'none';
  app.stage.interactiveChildren = false;

  const world = new Container();
  app.stage.addChild(world);
  await addStaticMap(world, place, css);
  const grid = makeGrid(place);
  world.addChild(grid);
  addTokens(world, tokens, css);

  // ---- the camera: same numbers and gestures as the SVG map ----
  const cam = { ...start };
  const mid = () => ({ x: host.clientWidth / 2, y: host.clientHeight / 2 });
  // The map is one render group (moving it is one matrix on the graphics card). What is off
  // screen is only worked out again when the view leaves the area worked out last time (with
  // a margin, like the SVG map's painted margin), or once the camera has been still a moment.
  world.isRenderGroup = true;
  const view = new Rectangle();
  let culled: { x0: number; y0: number; x1: number; y1: number } | null = null;
  const cullNow = () => {
    const sw = host.clientWidth;
    const sh = host.clientHeight;
    view.x = -sw * 0.5;
    view.y = -sh * 0.5;
    view.width = sw * 2;
    view.height = sh * 2;
    // (with the transforms brought up to date first: the camera may just have moved)
    Culler.shared.cull(app.stage, view, false);
    const m = mid();
    culled = { x0: cam.x + (view.x - m.x) / cam.scale, y0: cam.y + (view.y - m.y) / cam.scale, x1: cam.x + (view.x + view.width - m.x) / cam.scale, y1: cam.y + (view.y + view.height - m.y) / cam.scale };
  };
  let still: ReturnType<typeof setTimeout> | undefined;
  let idle = false;
  const draw = () => {
    const m = mid();
    world.scale.set(cam.scale);
    world.position.set(m.x - cam.x * cam.scale, m.y - cam.y * cam.scale);
    if (grid.visible !== cam.scale >= 10) grid.visible = cam.scale >= 10;
    const v = { x0: cam.x - m.x / cam.scale, y0: cam.y - m.y / cam.scale, x1: cam.x + m.x / cam.scale, y1: cam.y + m.y / cam.scale };
    if (!culled || v.x0 < culled.x0 || v.y0 < culled.y0 || v.x1 > culled.x1 || v.y1 > culled.y1) cullNow();
    // (the frame drawn after the camera stopped doesn't start the timer again)
    if (idle) idle = false;
    else {
      clearTimeout(still);
      still = setTimeout(() => {
        cullNow();
        idle = true;
        dirty = true;
      }, 200);
    }
    app.render();
  };
  // Draws only when something changed (the map doesn't redraw while nobody touches it).
  let dirty = true;
  let running = true;
  const loop = () => {
    if (!running) return;
    if (dirty) {
      dirty = false;
      draw();
    }
    requestAnimationFrame(loop);
  };

  followGestures(canvas, cam, () => {
    dirty = true;
  });

  dirty = false;
  draw();
  requestAnimationFrame(loop);
  return {
    canvas,
    resolution: app.renderer.resolution,
    destroy() {
      running = false;
      clearTimeout(still);
      app.destroy({ removeView: true }, { children: true, texture: true, textureSource: true });
    },
  };
}
