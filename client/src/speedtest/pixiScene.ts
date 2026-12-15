// The town map's pieces in PixiJS, shared by the speed test's two PixiJS rounds (the plain one
// in pixiMap.ts and the tiled one in pixiTiles.ts), so both draw exactly the same shapes. It uses
// the map's own drawing code (drawPlace) and the map's colours from the stylesheet. Only the
// drawn map: never the art packs' pictures. Downloaded only by the speed test page.

import { Container, Graphics, GraphicsPath, ImageSource, Matrix, Sprite, Text, Texture } from 'pixi.js';
import { drawPlace, type Layer } from '../map/art.ts';
import { inBuilding, type Feature, type Place } from '../../../shared/places.ts';
import type { Token } from '../../../shared/protocol.ts';
import type { MapOp } from './tilePaint.ts';

export interface Camera {
  x: number;
  y: number;
  scale: number;
}

// Same zoom limits as the SVG map (MapBoard).
export const MIN_SCALE = 8;
export const MAX_SCALE = 220;
// Shapes are built S times bigger and scaled down, so curves get enough segments.
const S = 32;

export type Colours = ReturnType<typeof cssColours>;

/** Adds the map that never moves (ground, buildings, furniture, roofs, names) to `into`, bottom first (keep staticMapOps the same). */
export async function addStaticMap(into: Container, place: Place, css: Colours) {
  const drawing = drawPlace(place);
  const { w, h } = place.size;
  into.addChild(new Graphics().rect(0, 0, w, h).fill(css.colour('var(--board)')));

  const layer = async (parent: Container, l: Layer) => {
    // The drawn map: no texture-only layers or soft ground pieces (those need the art).
    if (l.when === 'tex' || l.slot) return;
    if (l.image) {
      const sp = new Sprite(await imageTexture(l.image.href));
      sp.position.set(l.image.x, l.image.y);
      sp.width = l.image.w;
      sp.height = l.image.h;
      parent.addChild(sp);
      return;
    }
    if (!l.d) return;
    const st = css.style(l.className);
    if (st.hidden) return;
    // (a fill of its own may be a pattern, url(#…): left out, like the class's patterns)
    const fill = l.fill ? css.plain(l.fill) : st.fill;
    const width = (l.width ?? st.strokeWidth) * S;
    const g = new Graphics();
    g.path(new GraphicsPath(l.d).transform(new Matrix().scale(S, S)));
    g.scale.set(1 / S);
    if (!l.width && fill) g.fill({ color: fill, alpha: st.fillOpacity });
    if (st.stroke && width > 0) g.stroke({ color: st.stroke, width, cap: 'round', join: 'round', alpha: st.strokeOpacity });
    g.alpha = st.opacity;
    parent.addChild(g);
  };
  for (const l of drawing.layers) await layer(into, l);
  if (drawing.shading) {
    const sp = new Sprite(await imageTexture(drawing.shading));
    sp.width = w;
    sp.height = h;
    sp.blendMode = 'multiply';
    sp.alpha = 0.9;
    into.addChild(sp);
  }

  // Furniture, rugs and room names under a roof are left out (nobody sees them); the rest are
  // simple shapes. Market stalls and names as on the SVG map.
  const roofed = place.features.filter((f): f is Extract<Feature, { t: 'building' }> => f.t === 'building' && !!f.id);
  const covered = (p: { x: number; y: number }) => roofed.some((b) => inBuilding(b, p));
  const items = new Container();
  const ink = css.colour('#2b1d13');
  for (const it of drawing.items) {
    if (it.k === 'furniture' || it.k === 'rug') {
      const f = it.f;
      if (covered(f)) continue;
      const g = new Graphics().rect(-f.w / 2, -f.h / 2, f.w, f.h).fill(it.k === 'rug' ? css.colour(it.f.color) : css.colour('#7a5a3a')).stroke({ color: ink, width: 0.05 });
      g.position.set(f.x, f.y);
      g.rotation = f.a;
      g.cullable = true;
      items.addChild(g);
    } else if (it.k === 'stall') {
      const { x, y, w: sw, h: sh, a, color } = it.f;
      const g = new Graphics().rect(-sw / 2, -sh / 2, sw, sh).fill(css.colour(color)).stroke({ color: ink, width: 0.06 });
      for (const kx of [-0.25, 0.25]) g.moveTo(sw * kx, -sh / 2).lineTo(sw * kx, sh / 2);
      g.stroke({ color: 0xf2ead8, width: 0.12 });
      g.position.set(x, y);
      g.rotation = a;
      g.cullable = true;
      items.addChild(g);
    } else if (it.k === 'label' && (it.big || !covered(it.f))) {
      items.addChild(label(it.f.text, it.f.x, it.f.y, it.big ? 2.2 : 0.42));
    }
  }
  into.addChild(items);
  const roofs = new Container();
  for (const r of drawing.roofs ?? []) {
    const c = new Container();
    for (const l of r.layers) await layer(c, l);
    roofs.addChild(c);
  }
  into.addChild(roofs);
  for (const it of drawing.top ?? []) {
    if (it.k === 'buildingLabel') into.addChild(label(it.text, it.x, it.y, 0.42));
    if (it.k === 'label') into.addChild(label(it.big ? it.f.text : it.f.text.toUpperCase(), it.f.x, it.f.y + (it.big ? 0.6 : 0.3), it.big ? 2.2 : 0.42));
  }
}

/**
 * The same map as addStaticMap, as a plain list of things to draw (for the tiled map, which
 * paints them with the 2D canvas): the same pieces, order, colours and widths.
 */
export function staticMapOps(place: Place, css: Colours): MapOp[] {
  const drawing = drawPlace(place);
  const { w, h } = place.size;
  const ops: MapOp[] = [];
  const board = css.colour('var(--board)');
  ops.push({ k: 'path', d: `M0,0L${w},0L${w},${h}L0,${h}Z`, fill: board, fillAlpha: 1, stroke: null, strokeAlpha: 1, width: 0 });
  const layer = (l: Layer) => {
    if (l.when === 'tex' || l.slot) return;
    if (l.image) {
      ops.push({ k: 'image', href: l.image.href, x: l.image.x, y: l.image.y, w: l.image.w, h: l.image.h, alpha: 1, multiply: false });
      return;
    }
    if (!l.d) return;
    const st = css.style(l.className);
    if (st.hidden) return;
    const fill = l.fill ? css.plain(l.fill) : st.fill;
    const width = l.width ?? st.strokeWidth;
    ops.push({
      k: 'path',
      d: l.d,
      fill: !l.width && fill ? fill : null,
      fillAlpha: st.fillOpacity * st.opacity,
      stroke: st.stroke && width > 0 ? st.stroke : null,
      strokeAlpha: st.strokeOpacity * st.opacity,
      width,
    });
  };
  for (const l of drawing.layers) layer(l);
  if (drawing.shading) ops.push({ k: 'image', href: drawing.shading, x: 0, y: 0, w, h, alpha: 0.9, multiply: true });
  const roofed = place.features.filter((f): f is Extract<Feature, { t: 'building' }> => f.t === 'building' && !!f.id);
  const covered = (p: { x: number; y: number }) => roofed.some((b) => inBuilding(b, p));
  const ink = css.colour('#2b1d13');
  for (const it of drawing.items) {
    if (it.k === 'furniture' || it.k === 'rug') {
      const f = it.f;
      if (covered(f)) continue;
      ops.push({ k: 'rect', x: f.x, y: f.y, w: f.w, h: f.h, a: f.a, fill: it.k === 'rug' ? css.colour(it.f.color) : css.colour('#7a5a3a'), ink, inkWidth: 0.05 });
    } else if (it.k === 'stall') {
      const { x, y, w: sw, h: sh, a, color } = it.f;
      ops.push({ k: 'rect', x, y, w: sw, h: sh, a, fill: css.colour(color), ink, inkWidth: 0.06, stripes: '#f2ead8' });
    } else if (it.k === 'label' && (it.big || !covered(it.f))) {
      ops.push({ k: 'label', text: it.f.text, x: it.f.x, y: it.f.y, size: it.big ? 2.2 : 0.42 });
    }
  }
  for (const r of drawing.roofs ?? []) for (const l of r.layers) layer(l);
  for (const it of drawing.top ?? []) {
    if (it.k === 'buildingLabel') ops.push({ k: 'label', text: it.text, x: it.x, y: it.y, size: 0.42 });
    if (it.k === 'label') ops.push({ k: 'label', text: it.big ? it.f.text : it.f.text.toUpperCase(), x: it.f.x, y: it.f.y + (it.big ? 0.6 : 0.3), size: it.big ? 2.2 : 0.42 });
  }
  return ops;
}

/** The squares: 1 pixel lines over the ground (hidden when zoomed far out, as on the SVG map). */
export function makeGrid(place: Place) {
  const { w, h } = place.size;
  const grid = new Graphics();
  for (let x = 0; x <= Math.floor(w); x++) grid.moveTo(x, 0).lineTo(x, Math.floor(h));
  for (let y = 0; y <= Math.floor(h); y++) grid.moveTo(0, y).lineTo(Math.floor(w), y);
  grid.stroke({ color: 0x2b1d0e, alpha: 0.17, width: 1, pixelLine: true });
  return grid;
}

/** Adds the tokens to `into`. */
export function addTokens(into: Container, tokens: Token[], css: Colours) {
  // Tokens: a dark disc with a ring in the owner's colour and the short name, drawn 100 times
  // bigger and scaled down.
  const ringFill = 0x3b3632;
  for (const t of tokens) {
    const c = new Container();
    c.position.set(t.x, t.y);
    c.scale.set(1 / 100);
    c.addChild(new Graphics().circle(0, 0, 47).fill(ringFill).stroke({ color: css.colour(t.color), width: 6 }));
    const text = new Text({ text: t.label, style: { fontFamily: 'Inter, system-ui, sans-serif', fontSize: 30, fontWeight: '600', fill: '#ffffff' } });
    text.anchor.set(0.5);
    c.addChild(text);
    into.addChild(c);
  }
}

function label(text: string, x: number, y: number, size: number) {
  // Drawn at a fixed font size and scaled into map units.
  const t = new Text({ text, style: { fontFamily: 'Georgia, serif', fontSize: 64, fill: '#f6ecd2', stroke: { color: '#1b130b', width: 8 } } });
  t.anchor.set(0.5);
  t.scale.set(size / 64);
  t.position.set(x, y);
  t.cullable = true;
  return t;
}

/** Moves `cam` with the same gestures (and numbers) as the SVG map; calls `changed` after each change. */
export function followGestures(canvas: HTMLCanvasElement, cam: Camera, changed: () => void) {
  const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
  const pointers = new Map<number, { x: number; y: number }>();
  let pinch: { dist: number; scale: number } | null = null;
  const spread = () => {
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  canvas.addEventListener('pointerdown', (e) => {
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // the speed test's made-up pointers can't be captured
    }
    if (pointers.size === 2) pinch = { dist: spread(), scale: cam.scale };
  });
  canvas.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const now = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, now);
    if (pointers.size === 2 && pinch) cam.scale = clamp((pinch.scale * spread()) / pinch.dist, MIN_SCALE, MAX_SCALE);
    else if (pointers.size === 1) {
      cam.x -= (now.x - prev.x) / cam.scale;
      cam.y -= (now.y - prev.y) / cam.scale;
    }
    changed();
  });
  const up = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      cam.scale = clamp(cam.scale * Math.exp(-e.deltaY * 0.0015), MIN_SCALE, MAX_SCALE);
      changed();
    },
    { passive: false },
  );
}

/** A picture made by the map's drawing code (a data URL) as a texture. */
export async function imageTexture(url: string) {
  const blob = await (await fetch(url)).blob();
  const bmp = await createImageBitmap(blob);
  return new Texture({ source: new ImageSource({ resource: bmp, scaleMode: 'linear' }) });
}

interface LayerStyle {
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
  fillOpacity: number;
  strokeOpacity: number;
  opacity: number;
  hidden: boolean;
}

/**
 * The map's colours, read from the app's stylesheet: each class is put on a hidden SVG path
 * inside a group with the same classes as the SVG map's, and its computed style is read back.
 */
export function cssColours(host: HTMLElement) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.style.position = 'absolute';
  const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  group.setAttribute('class', 'place place-village biome-woodland');
  svg.appendChild(group);
  host.appendChild(svg);
  // Any CSS colour (also color-mix and variables) to one the graphics library reads: the
  // canvas turns what it is given into #rrggbb or rgba().
  const ctx = document.createElement('canvas').getContext('2d');
  const probe = document.createElement('div');
  host.appendChild(probe);
  const plain = (c: string): string | null => {
    if (!c || c === 'none' || c.startsWith('url') || c === 'transparent' || /rgba\(.*,\s*0\)$/.test(c)) return null;
    if (!ctx) return c;
    ctx.fillStyle = '#000';
    ctx.fillStyle = c;
    return String(ctx.fillStyle);
  };
  const styles = new Map<string, LayerStyle>();
  return {
    /** A colour for PixiJS, or null for none or a pattern. */
    plain,
    /** A CSS colour or `var(--name)` as a colour for PixiJS. */
    colour(c: string): string {
      probe.style.color = c;
      return plain(getComputedStyle(probe).color) ?? '#000000';
    },
    style(cls: string): LayerStyle {
      let s = styles.get(cls);
      if (!s) {
        const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        p.setAttribute('class', cls);
        group.appendChild(p);
        const c = getComputedStyle(p);
        s = {
          fill: plain(c.fill),
          stroke: plain(c.stroke),
          strokeWidth: parseFloat(c.strokeWidth) || 0,
          fillOpacity: Number(c.fillOpacity),
          strokeOpacity: Number(c.strokeOpacity),
          opacity: Number(c.opacity),
          hidden: c.display === 'none' || c.visibility === 'hidden',
        };
        styles.set(cls, s);
      }
      return s;
    },
  };
}
