// Turns a place into drawing instructions in a hand-drawn, painted map style.
// Everything of one kind is merged into one SVG path (a village has thousands of
// trees and roof planks), so maps stay fast to draw and to pan on phones.
// Decoration (hatching, contour lines, roof planks...) is worked out here from
// the place's seed, so every screen draws exactly the same map.

import type { Point } from '../../../shared/geometry.ts';
import { PUDDLE_KINDS, allWalls, inBuilding, looseWalls, type Feature, type FloorMaterial, type Place } from '../../../shared/places.ts';
import { makeNoise, makeRng } from '../../../shared/random.ts';
import { rect } from '../../../shared/shapes.ts';
import { undergroundLayers } from './underground.ts';
import { ROOF_TEX, houseLook, partCorners, partsOf, type Part } from './houses.ts';
import { biomeOf, type Biome } from '../../../shared/biomes.ts';
import { cliffLayers, decorLayers, groundImage, patchLayers, treeLayers } from './biome-art.ts';

export interface Layer {
  d: string;
  className: string;
  fill?: string;
  /** Stroke width in map units (roads, rivers). */
  width?: number;
  /**
   * Drawn shapes that a picture from the art packs replaces, when the art has one: this group's
   * spots (see `Spot`) are drawn instead, where this layer would have been.
   */
  art?: string;
  /**
   * With the art's textures (shared/art.ts TEXTURES): filled with this repeating picture instead
   * of its CSS colour (stroked with it, for layers with a `width`), turned by `rot` radians.
   */
  tex?: string;
  rot?: number;
  /** Only drawn without the textures ('plain', today's painted map) or only with them ('tex'). */
  when?: 'plain' | 'tex';
  /**
   * With textures only: where the soft ground pieces go, worked out apart (see map/textured.ts):
   * 'dirt' (roads and paths blended into the grass), 'shade' (soft shadows and darker grass),
   * 'decor' (tufts, bushes, crops and clutter), 'meadow' and 'grass2' (deeper and lighter grass
   * in ragged patches), 'worn' (the grassy edge of the dirt), 'dirt2' (warmer dirt in patches).
   */
  slot?: 'dirt' | 'shade' | 'decor' | 'meadow' | 'grass2' | 'worn' | 'dirt2' | 'sun' | 'over' | 'roofsun' | 'smoke';
  /** A picture instead of a path (the ground's colours), stretched over this box. */
  image?: { href: string; x: number; y: number; w: number; h: number };
}

/** Where one thing goes that the art packs can show as a picture (a tree, a well…). */
export interface Spot {
  /** The layer group it belongs to (see `Layer.art`). */
  group: string;
  /** Art thing keys, best first (shared/art.ts). */
  keys: string[];
  /** Its box, centred on x, y, in map units, turned by `a` (radians). */
  x: number;
  y: number;
  w: number;
  h: number;
  a: number;
  /** Keep the picture's own shape: `w` is its width, the height follows (doors, windows, plants). */
  fit?: boolean;
}

export interface Drawing {
  /** Painted layers, bottom to top. */
  layers: Layer[];
  /** Low-resolution terrain shading (villages), as a data URL. */
  shading?: string;
  /** Things drawn one by one (furniture, labels...): few, but each different. */
  items: Item[];
  /** Roofs, one group per building, drawn over its inside (so one can be lifted). */
  roofs?: { id: string; layers: Layer[] }[];
  /** Drawn on top of everything (names). */
  top?: Item[];
  /** Things that can be pictures from the art packs, instead of their layers (see `Layer.art`). */
  spots: Spot[];
  /** Walls that are only drawn (round fields), for the shadows of the hour: wall lines, width, height. */
  casters?: { segs: number[][]; w: number; h: number }[];
}

export type Item =
  | { k: 'furniture'; f: Extract<Feature, { t: 'furniture' }> }
  | { k: 'rug'; f: Extract<Feature, { t: 'rug' }> }
  | { k: 'stall'; f: Extract<Feature, { t: 'stall' }> }
  | { k: 'label'; f: Extract<Feature, { t: 'label' }>; big: boolean }
  | { k: 'buildingLabel'; x: number; y: number; text: string; id: string };

// ---------------------------------------------------------------------------
// Path helpers
// ---------------------------------------------------------------------------

const n2 = (v: number) => Math.round(v * 100) / 100;
const P = (p: Point) => `${n2(p.x)},${n2(p.y)}`;
const polyD = (pts: Point[], close = true) => (pts.length ? `M${pts.map(P).join('L')}${close ? 'Z' : ''}` : '');
const lineD = (a: Point, b: Point) => `M${P(a)}L${P(b)}`;
const circleD = (x: number, y: number, r: number) => `M${n2(x - r)},${n2(y)}a${n2(r)},${n2(r)} 0 1 0 ${n2(2 * r)},0a${n2(r)},${n2(r)} 0 1 0 ${n2(-2 * r)},0Z`;
const add = (a: Point, b: Point, k = 1) => ({ x: a.x + b.x * k, y: a.y + b.y * k });
const sub = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y });
const len = (v: Point) => Math.hypot(v.x, v.y);
const norm = (v: Point) => {
  const l = len(v) || 1;
  return { x: v.x / l, y: v.y / l };
};
/** The box around a shape (centre and size). */
function boxOf(pts: Point[]) {
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
}
const centroid = (pts: Point[]) => pts.reduce((a, p) => ({ x: a.x + p.x / pts.length, y: a.y + p.y / pts.length }), { x: 0, y: 0 });

/** Parallel lines at `angle`, `spacing` apart, clipped to a convex polygon. */
function hatchConvex(poly: Point[], angle: number, spacing: number, inset = 0): [Point, Point][] {
  const u = { x: Math.cos(angle), y: Math.sin(angle) };
  const n = { x: -u.y, y: u.x };
  const proj = poly.map((p) => p.x * n.x + p.y * n.y);
  const lo = Math.min(...proj);
  const hi = Math.max(...proj);
  const out: [Point, Point][] = [];
  for (let k = lo + spacing / 2; k < hi; k += spacing) {
    let tMin = Infinity;
    let tMax = -Infinity;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const da = a.x * n.x + a.y * n.y - k;
      const db = b.x * n.x + b.y * n.y - k;
      if ((da < 0) === (db < 0)) continue;
      const t = da / (da - db);
      const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      const along = p.x * u.x + p.y * u.y;
      tMin = Math.min(tMin, along);
      tMax = Math.max(tMax, along);
    }
    if (tMax - tMin <= inset * 2) continue;
    const base = { x: n.x * k, y: n.y * k };
    out.push([add(base, u, tMin + inset), add(base, u, tMax - inset)]);
  }
  return out;
}

/** A polyline moved sideways (river highlights). */
function offsetLine(pts: Point[], d: number): Point[] {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const t = norm(sub(b, a));
    return { x: p.x - t.y * d, y: p.y + t.x * d };
  });
}

// ---------------------------------------------------------------------------
// Villages: painted, seen from above
// ---------------------------------------------------------------------------

const LIGHT = norm({ x: -1, y: -1.3 }); // light comes from the top left

function villageDrawing(place: Place): Drawing {
  const rng = makeRng(place.seed ^ 0x2f6b);
  const noise = makeNoise(place.seed + 7);
  const { w, h } = place.size;
  const by = <T extends Feature['t']>(t: T) => place.features.filter((f): f is Extract<Feature, { t: T }> => f.t === t);
  const layers: Layer[] = [];
  const items: Item[] = [];

  layers.push({ d: polyD([{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }]), className: 'v-grass', tex: 'ground:grass' });
  // The ground's colours by biome, mottled (painted maps).
  const ground = groundImage(place);
  if (ground) layers.push({ d: '', className: 'v-ground', image: ground, when: 'plain' });
  // With the pack's pictures: the grass picture, tinted towards the biome's colours.
  const tint = groundImage(place, true);
  if (tint) layers.push({ d: '', className: 'v-ground-tint', image: tint, when: 'tex' });

  // Contour lines, from the same kind of noise as the shading.
  const step = 2;
  const height = (x: number, y: number) => noise(x, y, 45);
  let contours = '';
  const gw = Math.ceil(w / step) + 1;
  const gh = Math.ceil(h / step) + 1;
  const vals: number[] = [];
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) vals.push(height(i * step, j * step));
  for (let level = 0.3; level < 0.75; level += 0.045) {
    for (let j = 0; j < gh - 1; j++)
      for (let i = 0; i < gw - 1; i++) {
        const v = [vals[j * gw + i], vals[j * gw + i + 1], vals[(j + 1) * gw + i + 1], vals[(j + 1) * gw + i]];
        const corners = [
          { x: i * step, y: j * step },
          { x: (i + 1) * step, y: j * step },
          { x: (i + 1) * step, y: (j + 1) * step },
          { x: i * step, y: (j + 1) * step },
        ];
        const cross: Point[] = [];
        for (let e = 0; e < 4; e++) {
          const a = v[e];
          const b = v[(e + 1) % 4];
          if ((a < level) !== (b < level)) {
            const t = (level - a) / (b - a);
            cross.push({ x: corners[e].x + (corners[(e + 1) % 4].x - corners[e].x) * t, y: corners[e].y + (corners[(e + 1) % 4].y - corners[e].y) * t });
          }
        }
        if (cross.length >= 2) contours += lineD(cross[0], cross[1]);
        if (cross.length === 4) contours += lineD(cross[2], cross[3]);
      }
  }
  layers.push({ d: contours, className: 'v-contour', when: 'plain' });

  // Fields: soil, young crops or ripe grain, with furrows.
  const fieldFill: Record<string, string> = { soil: '', green: '', gold: '' };
  let furrows = '';
  for (const f of by('field')) {
    const crop = f.crop ?? 'soil';
    fieldFill[crop] += polyD(f.poly);
    for (const [a, b] of hatchConvex(f.poly, f.a ?? 0, crop === 'gold' ? 0.38 : 0.5, 0.25)) furrows += lineD(a, b);
  }
  for (const crop of ['soil', 'green', 'gold']) if (fieldFill[crop]) layers.push({ d: fieldFill[crop], className: `v-field v-field-${crop}`, when: 'plain' });
  layers.push({ d: furrows, className: 'v-furrows', when: 'plain' });
  // With textures: tilled soil or standing crops, their rows along the furrows (laid over the
  // grass, below: each field a clean shape with a crisp dark rim).
  const fieldTex = new Map<string, string>();
  let fieldRims = '';
  for (const f of by('field')) {
    const k = `${f.crop ?? 'soil'}|${Math.round(((f.a ?? 0) * 180) / Math.PI)}`;
    fieldTex.set(k, (fieldTex.get(k) ?? '') + polyD(f.poly));
    fieldRims += polyD(grow(f.poly, 0.14));
  }
  const fieldLayers: Layer[] = [{ d: fieldRims, className: 'v-field-rim', fill: 'rgba(52, 38, 20, 0.7)', when: 'tex' }];
  for (const [k, d] of fieldTex) {
    const [crop, deg] = k.split('|');
    fieldLayers.push({ d, className: 'v-field-tex', tex: `field:${crop}`, rot: (Number(deg) * Math.PI) / 180, when: 'tex' });
  }

  // Patches of ground: sea, sand, marsh, mud, scree, dunes, ponds, ice, snowdrifts, lava, sinkholes.
  layers.push(...patchLayers(place));

  // With textures: deeper and lighter grass in ragged patches, the trodden grassy edge of the
  // dirt, then the dirt itself (roads, yards, paths, banks) with warmer patches in it.
  for (const slot of ['meadow', 'grass2'] as const) layers.push({ d: '', className: '', slot, when: 'tex' });
  // (a thin veil of muted green over the grass and its patches: from afar it reads as one
  // meadow, close up the patches still show)
  if (place.kind === 'village' || place.kind === 'wild') layers.push({ d: polyD([{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }]), className: 'v-grass-veil', fill: 'rgba(74, 88, 42, 0.32)', when: 'tex' });
  layers.push(...fieldLayers);
  for (const slot of ['worn', 'dirt', 'dirt2'] as const) layers.push({ d: '', className: '', slot, when: 'tex' });
  // Squares: cobbles, a little inside the trodden dirt round them.
  // (worn: a ragged edge where the stones have gone and the earth shows, a few loose patches of
  // stones beyond it, and the whole warmed and darkened to the packed earth's colour)
  let cobbles = '';
  for (const s of by('square')) {
    const inner = grow(s.poly, -0.3);
    const cx = inner.reduce((a, p) => a + p.x / inner.length, 0);
    const cy = inner.reduce((a, p) => a + p.y / inner.length, 0);
    const ragged: Point[] = [];
    inner.forEach((a, i) => {
      const b = inner[(i + 1) % inner.length];
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      for (let t = 0; t < L; t += 0.45) {
        const p = { x: a.x + ((b.x - a.x) * t) / L, y: a.y + ((b.y - a.y) * t) / L };
        const bite = Math.max(0, noise(p.x * 1.7 + 311, p.y * 1.7, 1) - 0.45) * 2.4 + (noise(p.x * 5 + 97, p.y * 5, 1) - 0.5) * 0.45;
        const d = Math.hypot(cx - p.x, cy - p.y) || 1;
        const k = Math.max(0, Math.min(bite, 1.3)) / d;
        ragged.push({ x: p.x + (cx - p.x) * k, y: p.y + (cy - p.y) * k });
      }
    });
    cobbles += polyD(ragged);
    // (loose stones out in the earth round it)
    const stray = makeRng(place.seed ^ 0x5c0b);
    for (let k = 0; k < 7; k++) {
      const a = inner[stray.int(0, inner.length - 1)];
      const out = { x: a.x + (a.x - cx) * stray.range(0.02, 0.08), y: a.y + (a.y - cy) * stray.range(0.02, 0.08) };
      const r = stray.range(0.35, 0.8);
      cobbles += polyD(Array.from({ length: 7 }, (_, j) => ({ x: out.x + Math.cos((j / 7) * Math.PI * 2) * r * stray.range(0.6, 1.2), y: out.y + Math.sin((j / 7) * Math.PI * 2) * r * stray.range(0.6, 1.2) })));
    }
  }
  // (as the approved test scene: earth packed into the broken edge, the stones darkened to the
  // earth's colour, and a dark worn lip where the cobbles meet the earth)
  if (cobbles)
    layers.push(
      { d: cobbles, className: 'v-cobbles-dirt', when: 'tex' },
      { d: cobbles, className: 'v-cobbles', tex: 'ground:cobble', fill: 'rgba(0, 0, 0, 0)', when: 'tex' },
      { d: cobbles, className: 'v-cobbles-tint', fill: 'rgba(112, 78, 40, 0.3)', when: 'tex' },
      { d: cobbles, className: 'v-cobbles-lip', when: 'tex' },
    );

  // Rivers: a sandy shore, the banks, the water, and light on the water.
  for (const f of by('water')) {
    const d = polyD(f.pts, false);
    // (streams out in the land: a narrow bank)
    layers.push({ d, className: 'v-shore', width: f.w + (f.w < 2.5 ? 1 : 3.5), when: 'plain' }, { d, className: 'v-bank', width: f.w + 0.6 }, { d, className: 'v-water', width: f.w, tex: 'ground:water' });
    layers.push({ d: polyD(offsetLine(f.pts, f.w * 0.22), false) + polyD(offsetLine(f.pts, -f.w * 0.28), false), className: 'v-water-light' });
  }

  // Roads: edges first, then the surfaces, so crossings join up (with textures: the dirt above).
  const roads = by('road');
  layers.push(...roads.map((r): Layer => ({ d: polyD(r.pts, false), className: 'v-road-edge', width: r.w + 0.5, when: 'plain' })));
  layers.push(...roads.map((r): Layer => ({ d: polyD(r.pts, false), className: 'v-road', width: r.w, when: 'plain' })));
  for (const s of by('square')) layers.push({ d: polyD(s.poly), className: 'v-square', when: 'plain' });

  // Bridges: a deck of planks with railings.
  for (const b of by('bridge')) {
    const dir = norm(sub(b.b, b.a));
    const side = { x: -dir.y, y: dir.x };
    const deck = [add(b.a, side, b.w / 2), add(b.b, side, b.w / 2), add(b.b, side, -b.w / 2), add(b.a, side, -b.w / 2)];
    layers.push({ d: polyD(deck), className: 'v-bridge', tex: 'floor:planks', rot: Math.atan2(dir.y, dir.x) + Math.PI / 2 });
    let planks = '';
    const L = len(sub(b.b, b.a));
    for (let t = 0.3; t < L; t += 0.45) planks += lineD(add(add(b.a, dir, t), side, b.w / 2), add(add(b.a, dir, t), side, -b.w / 2));
    layers.push({ d: planks, className: 'v-bridge-planks', when: 'plain' });
    layers.push({ d: lineD(deck[0], deck[1]) + lineD(deck[3], deck[2]), className: 'v-bridge-rail' });
  }

  // Ridges and cliffs.
  layers.push(...cliffLayers(place));

  // Shadows of buildings and trees, cast to the bottom right (on the screens: the shadows of the
  // hour, baked in board/shadows.ts, in their place once made).
  const shadowOff = { x: -LIGHT.x * 0.55, y: -LIGHT.y * 0.55 };
  const buildings = by('building');
  let shadows = '';
  for (const b of buildings) if (!b.ruined) for (const part of partsOf(b)) shadows += partD(part, shadowOff);
  const trees = treeLayers(place, shadowOff);
  shadows += trees.shadows;
  for (const r of by('rock')) shadows += polyD(r.poly.map((p) => add(p, shadowOff, 0.6)));
  layers.push({ d: shadows, className: 'v-shadow', slot: 'sun' });
  // With textures: soft shadows and darker grass at the walls (one picture), porches of planks
  // at the front doors, then the plants and the clutter in the yards.
  layers.push({ d: '', className: '', slot: 'shade', when: 'tex' });
  layers.push(...porchLayers(place));
  layers.push({ d: '', className: '', slot: 'decor', when: 'tex' });
  // Small plants and stones (painted maps; with textures the decor above).
  layers.push(...decorLayers(place, 'ground').map((l): Layer => ({ ...l, when: 'plain' })), ...decorLayers(place, 'patches'));

  // Rocks.
  const spots: Spot[] = [];
  for (const r of by('rock')) {
    layers.push({ d: polyD(r.poly), className: 'v-rock', art: 'rock' });
    spots.push({ group: 'rock', keys: ['rock'], ...boxOf(r.poly), a: 0 });
  }
  let rockLight = '';
  for (const r of by('rock')) {
    const c = centroid(r.poly);
    rockLight += polyD(r.poly.map((p) => add(add(c, sub(p, c), 0.55), LIGHT, 0.25)));
  }
  layers.push({ d: rockLight, className: 'v-rock-light', art: 'rock' });

  // Trees of every kind (woods as one mass of crowns).
  layers.push(...trees.layers);
  spots.push(...trees.spots);

  // Insides of the buildings (under their roofs): floors, furniture, walls, windows.
  const insides = place.features.filter((f) => f.bid);
  // Stone buildings get stone walls; the rest are timber.
  const stoneWalls = buildings.filter((b) => STONE_BUILDINGS.has(b.type)).flatMap((b) => b.walls ?? []);
  const woodWalls = buildings.filter((b) => !STONE_BUILDINGS.has(b.type)).flatMap((b) => b.walls ?? []);
  const inner = drawInside(insides, [...woodWalls, ...stoneWalls], rng, 'wood', [
    { walls: woodWalls, mat: 'wood' },
    { walls: stoneWalls, mat: 'stone' },
  ]);
  layers.push(...inner.layers);
  items.push(...inner.items);
  spots.push(...inner.spots);

  // Roofs: one group per building, so a roof can be lifted when someone is inside.
  const roofs: { id: string; layers: Layer[] }[] = [];
  const roofSpots: Spot[] = [];
  const top: Item[] = [];
  let ruins = '';
  buildings.forEach((b, i) => {
    if (b.ruined) {
      // Ruins have no roof left.
      for (const part of partsOf(b)) ruins += partD(part);
      return;
    }
    const roof = roofOf(b, place.seed, b.id ?? `old${i}`);
    roofs.push({ id: b.id ?? `old${i}`, layers: roof.layers });
    roofSpots.push(...roof.spots);
    if (b.label) {
      const c = centroid(b.poly);
      top.push({ k: 'buildingLabel', x: c.x, y: c.y, text: b.label, id: b.id ?? `old${i}` });
    }
  });
  layers.push({ d: ruins, className: 'v-ruin' });

  // Wells and fences (doors are drawn live: they open and close).
  let wells = '';
  let wellWater = '';
  for (const wl of by('well')) {
    wells += circleD(wl.x, wl.y, 0.75);
    wellWater += circleD(wl.x, wl.y, 0.42);
    spots.push({ group: 'well', keys: ['well'], x: wl.x, y: wl.y, w: 1.7, h: 1.7, a: 0 });
  }
  layers.push({ d: wells, className: 'v-well', art: 'well' }, { d: wellWater, className: 'v-well-water', art: 'well' });
  for (const s of by('stall')) items.push({ k: 'stall', f: s });
  let fences = '';
  let stone = '';
  const fenceSegs: number[][] = [];
  const townSegs: number[][] = [];
  // With textures, a garden's fence (one running along a field's edge) is a low dry-stone wall,
  // as round the gardens of the packs' battlemaps.
  const fieldList = by('field');
  const onEdge = (p: Point, poly: Point[]) =>
    poly.some((a, i) => {
      const b = poly[(i + 1) % poly.length];
      const vx = b.x - a.x;
      const vy = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / (vx * vx + vy * vy || 1)));
      return Math.hypot(p.x - a.x - t * vx, p.y - a.y - t * vy) < 0.08;
    });
  const walled = new Set<Extract<Feature, { t: 'field' }>>();
  const fieldStone: number[][] = [];
  for (const f of by('fence')) {
    if (f.stone) stone += polyD(f.pts, false);
    else fences += polyD(f.pts, false);
    const garden = f.stone ? undefined : fieldList.find((fl) => f.pts.every((p) => onEdge(p, fl.poly)));
    if (garden) walled.add(garden);
    for (let i = 0; i < f.pts.length - 1; i++) (f.stone ? townSegs : garden ? fieldStone : fenceSegs).push([f.pts[i].x, f.pts[i].y, f.pts[i + 1].x, f.pts[i + 1].y]);
  }
  layers.push({ d: fences, className: 'v-fence', when: 'plain' });
  // With textures: fields get a low dry-stone wall or a rail fence along their edges (some are
  // left open), with a gap for a gate. Only drawn: they don't stop anyone.
  const fieldRng = makeRng(place.seed ^ 0x3e1d);
  const fieldFence: number[][] = [];
  for (const f of fieldList) {
    const roll = fieldRng();
    const gate = Math.floor(fieldRng() * f.poly.length);
    if (roll < 0.25 || f.poly.length < 3 || walled.has(f)) continue;
    const out = roll < 0.65 ? fieldStone : fieldFence;
    f.poly.forEach((a, i) => {
      const b = f.poly[(i + 1) % f.poly.length];
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      if (i === gate && L > 3) {
        const k1 = (L / 2 - 0.8) / L;
        const k2 = (L / 2 + 0.8) / L;
        out.push([a.x, a.y, a.x + (b.x - a.x) * k1, a.y + (b.y - a.y) * k1], [a.x + (b.x - a.x) * k2, a.y + (b.y - a.y) * k2, b.x, b.y]);
      } else if (i !== gate) out.push([a.x, a.y, b.x, b.y]);
    });
  }
  layers.push(...wallLayers([...fenceSegs, ...fieldFence], 'fence'), ...wallLayers(fieldStone, 'low'));
  // Town walls: a thick stone wall with a walkway and battlements, round towers on it.
  layers.push({ d: stone, className: 'v-townwall', when: 'plain' }, { d: stone, className: 'v-townwall-top', when: 'plain' }, { d: stone, className: 'v-townwall-crenel', when: 'plain' });
  layers.push(...wallLayers(townSegs, 'town'));
  let towers = '';
  let towerTops = '';
  for (const t of by('tower')) {
    towers += circleD(t.x, t.y, t.r);
    towerTops += circleD(t.x, t.y, t.r * 0.62);
  }
  layers.push({ d: towers, className: 'v-tower', tex: 'wall:town' }, { d: towerTops, className: 'v-tower-top', tex: 'floor:flag' });
  layers.push(...lowWalls(place));
  for (const l of by('label')) if (!l.bid) top.push({ k: 'label', f: l, big: true });

  const casters = [
    { segs: fieldFence, w: 0.15, h: 0.6 },
    { segs: [...fieldStone, ...looseWalls(place)], w: 0.4, h: 0.55 },
  ];
  spots.push(...roofSpots);
  return { layers, items, roofs, top, spots, shading: shadingImage(place), casters };
}

/**
 * Walls the DM drew outdoors, as low dry-stone walls: a soft shadow, a dark outline,
 * grey stone on top and the joints between stones. They stop movement (one sees over them), so
 * they must be seen.
 */
function lowWalls(place: Place): Layer[] {
  const walls = looseWalls(place);
  if (!walls.length) return [];
  const off = { x: -LIGHT.x * 0.3, y: -LIGHT.y * 0.3 };
  const d = wallsD(walls);
  return [
    { d: wallsD(walls.map(([x1, y1, x2, y2]) => [x1 + off.x, y1 + off.y, x2 + off.x, y2 + off.y])), className: 'v-lowwall-shadow' },
    { d, className: 'v-lowwall', when: 'plain' },
    { d, className: 'v-lowwall-top', when: 'plain' },
    { d, className: 'v-lowwall-stones', when: 'plain' },
    ...wallLayers(walls, 'low'),
  ];
}

type Building = Extract<Feature, { t: 'building' }>;

/** The outline of a piece as a path (moved by `off`). */
function partD(p: Part, off: Point = { x: 0, y: 0 }) {
  return p.round ? circleD(p.x + off.x, p.y + off.y, p.w / 2) : polyD(partCorners(p).map((q) => add(q, off)));
}

/** One face of a roof: its outline, the way it faces (out and down the slope), its eave. */
interface Facet {
  poly: Point[];
  dir: Point;
  eave: [Point, Point];
}

/** A part's roof: its faces, ridge and hips, and gable ends (a gable runs its ridge end to end). */
function roofGeometry(part: Part): { facets: Facet[]; ridge: [Point, Point][]; gables: [Point, Point][] } {
  const c = { x: part.x, y: part.y };
  if (part.round) {
    const r = part.w / 2;
    const n = 14;
    const facets: Facet[] = [];
    const ridge: [Point, Point][] = [];
    for (let k = 0; k < n; k++) {
      const a1 = (k / n) * Math.PI * 2;
      const a2 = ((k + 1) / n) * Math.PI * 2;
      const mid = (a1 + a2) / 2;
      const p1 = { x: c.x + Math.cos(a1) * r, y: c.y + Math.sin(a1) * r };
      const p2 = { x: c.x + Math.cos(a2) * r, y: c.y + Math.sin(a2) * r };
      facets.push({ poly: [c, p1, p2], dir: { x: Math.cos(mid), y: Math.sin(mid) }, eave: [p1, p2] });
      if (k % 2 === 0) ridge.push([p1, c]);
    }
    return { facets, ridge, gables: [] };
  }
  const corners = partCorners(part);
  const [p0, p1, p2, p3] = len(sub(corners[1], corners[0])) >= len(sub(corners[2], corners[1])) ? corners : [corners[1], corners[2], corners[3], corners[0]];
  const L = len(sub(p1, p0));
  const W = len(sub(p2, p1));
  const u = norm(sub(p1, p0));
  const gable = part.roof === 'gable';
  const rl = gable ? L / 2 : Math.max(0, (L - W) / 2);
  const r1 = add(c, u, -rl);
  const r2 = add(c, u, rl);
  const facing = (poly: Point[]) => norm(sub({ x: (poly[0].x + poly[1].x) / 2, y: (poly[0].y + poly[1].y) / 2 }, c));
  const facets: Facet[] = [
    { poly: [p0, p1, r2, r1], dir: facing([p0, p1]), eave: [p0, p1] },
    { poly: [p2, p3, r1, r2], dir: facing([p2, p3]), eave: [p2, p3] },
  ];
  if (!gable) facets.push({ poly: [p1, p2, r2], dir: facing([p1, p2]), eave: [p1, p2] }, { poly: [p3, p0, r1], dir: facing([p3, p0]), eave: [p3, p0] });
  const ridge: [Point, Point][] = [[r1, r2]];
  if (!gable) ridge.push([p0, r1], [p3, r1], [p1, r2], [p2, r2]);
  return { facets, ridge, gables: gable ? [[p1, p2], [p3, p0]] : [] };
}

/** A band along a face's eave, `from` to `to` in from the edge. */
function eaveBand(f: Facet, from: number, to: number): Point[] {
  const [a, b] = f.eave;
  const inward = { x: -f.dir.x, y: -f.dir.y };
  const poly = [add(a, inward, from), add(b, inward, from), add(b, inward, to), add(a, inward, to)];
  const clipped: Point[] = [];
  // (kept inside the face: the band's corners are pulled in along the face's sides)
  for (const q of poly) clipped.push(insideConvex(q, f.poly) ? q : nearestIn(q, f.poly));
  return clipped;
}

function insideConvex(p: Point, poly: Point[]) {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const cr = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (Math.abs(cr) < 1e-9) continue;
    if (sign === 0) sign = Math.sign(cr);
    else if (Math.sign(cr) !== sign) return false;
  }
  return true;
}

function nearestIn(p: Point, poly: Point[]): Point {
  let best = poly[0];
  let bd = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const v = sub(poly[(i + 1) % poly.length], a);
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * v.x + (p.y - a.y) * v.y) / (v.x * v.x + v.y * v.y || 1)));
    const q = { x: a.x + v.x * t, y: a.y + v.y * t };
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < bd) {
      bd = d;
      best = q;
    }
  }
  return best;
}

/**
 * A building's roof: hipped or gabled roofs on its rectangles, cones on its round pieces. Painted
 * maps: lit from the top left. With textures (as the approved test scene): the covering of its
 * kind (thatch, red or brown tiles, shingles, slate) along each face, dark eaves, wooden ridge
 * and hip caps, barge boards on the gables, stone chimneys; the light of the hour on each face
 * comes in the 'roofsun' slot (roofSun below), the chimneys' smoke in 'smoke'.
 */
function roofOf(b: Building, seed: number, id: string): { layers: Layer[]; spots: Spot[] } {
  const roof = b.roof ?? 'wood';
  const look = houseLook(b, seed);
  const thatch = look.roof === 'thatch';
  const shades = ['', '', ''];
  const faces = new Map<number, string>();
  const face = (poly: Point[], out: Point) => {
    const deg = Math.round((Math.atan2(out.y, out.x) * 180) / Math.PI - 90);
    const k = ((deg % 360) + 360) % 360;
    faces.set(k, (faces.get(k) ?? '') + polyD(poly));
  };
  let lines = '';
  let ridges = '';
  let outline = '';
  let eave1 = '';
  let eave2 = '';
  let gables = '';
  // Wings first, the main part last (on top, hiding the seams).
  for (const part of [...partsOf(b)].reverse()) {
    outline += partD(part);
    const g = roofGeometry(part);
    const c = { x: part.x, y: part.y };
    for (const f of g.facets) {
      const lit = f.dir.x * LIGHT.x + f.dir.y * LIGHT.y;
      shades[lit > 0.35 ? 0 : lit < -0.35 ? 2 : 1] += polyD(f.poly);
      face(f.poly, f.dir);
      if (!part.round) {
        eave1 += polyD(eaveBand(f, 0, 0.16));
        eave2 += polyD(eaveBand(f, 0.16, 0.45));
        // Planks (or thatch strokes) running down the slope (painted maps).
        const eave = sub(f.eave[1], f.eave[0]);
        const el = len(eave);
        const W = Math.min(part.w, part.h);
        for (let t = 0.3; t < el - 0.15; t += roof === 'slate' ? 0.55 : 0.36) {
          const e = add(f.eave[0], eave, t / el);
          const seg = clipToConvex(e, add(e, norm(sub(c, add(f.eave[0], eave, 0.5))), W / 2), f.poly);
          if (seg) lines += lineD(seg[0], seg[1]);
        }
      } else lines += lineD(f.eave[0], c);
    }
    for (const [a, q] of g.ridge) ridges += lineD(a, q);
    if (part.round) ridges += circleD(c.x, c.y, 0.18);
    for (const [a, q] of g.gables) gables += lineD(a, q);
  }
  const [tex] = ROOF_TEX[look.roof];
  const cap = thatch ? 'thatch' : 'wood';
  const spots: Spot[] = [];
  let chimneys = '';
  for (const ch of look.chimneys) {
    chimneys += polyD(rect(ch.x, ch.y, 0.85, 0.85, partsOf(b)[0].a));
    spots.push({ group: `chimney-${id}`, keys: ['chimney'], x: ch.x, y: ch.y, w: 0.95, h: 0.95, a: partsOf(b)[0].a });
    // (the smoke drifts off with the wind, up and to the right as on the test scene)
    if (look.smoke) spots.push({ group: `smoke-${id}`, keys: ['smoke'], x: ch.x + 0.9, y: ch.y - 0.5, w: 2.4, h: 2.4, a: (-35 * Math.PI) / 180 });
  }
  const layers = ([
    ...shades.map((d, shade): Layer => ({ d, className: `v-roof v-roof-${roof} shade-${shade}`, when: 'plain' })),
    ...[...faces].map(([deg, d]): Layer => ({ d, className: `v-roof-tex v-roof-${look.roof}`, tex, rot: (deg * Math.PI) / 180, when: 'tex' })),
    { d: lines, className: 'v-roof-lines', when: 'plain' },
    // (the light of the hour on each face, and the ridge's shadow)
    { d: '', className: '', slot: 'roofsun', when: 'tex' },
    { d: eave2, className: 'v-eave v-eave-2', when: 'tex' },
    { d: eave1, className: 'v-eave v-eave-1', when: 'tex' },
    { d: ridges, className: 'v-ridge', when: 'plain' },
    { d: ridges, className: `v-ridge-dark v-cap-${cap}`, when: 'tex' },
    { d: ridges, className: `v-ridge-cap v-cap-${cap}`, when: 'tex' },
    { d: gables, className: 'v-barge-dark', when: 'tex' },
    { d: gables, className: 'v-barge', when: 'tex' },
    { d: outline, className: 'v-building-outline' },
    { d: chimneys, className: 'v-chimney', art: `chimney-${id}` },
    { d: '', className: '', slot: 'smoke', art: `smoke-${id}`, when: 'tex' },
  ] as Layer[]).filter((l) => l.d || l.slot);
  return { layers, spots };
}

/**
 * The light of the hour on a place's roofs (with textures), by roof: each face lit or shaded by
 * how it faces the sun (`sun`: towards it; `sv`: the shadows' push per unit of height), the
 * shadow of each ridge on the face away from the sun, the chimneys' shadows, and a glint along
 * the ridges on the sun's side. As the approved test scene's `roofPlane`.
 */
export function roofSun(place: Place, sun: Point, sv: Point): Map<string, Layer[]> {
  const out = new Map<string, Layer[]>();
  place.features.forEach((f, i) => {
    if (f.t !== 'building' || f.ruined) return;
    const id = f.id ?? `old${i}`;
    const look = houseLook(f, place.seed);
    const thatch = look.roof === 'thatch';
    const dark = new Map<number, string>();
    const lit = new Map<number, string>();
    let ridgeShadow = '';
    let glint = '';
    for (const part of [...partsOf(f)].reverse()) {
      const g = roofGeometry(part);
      for (const fc of g.facets) {
        const d = fc.dir.x * sun.x + fc.dir.y * sun.y;
        const k = Math.round(Math.abs(d) * 10) / 10;
        const m = d < 0 ? dark : lit;
        if (d < 0 || k > 0) m.set(k, (m.get(k) ?? '') + polyD(fc.poly));
      }
      const off = { x: sv.x * 0.08 - sun.x * 0.06, y: sv.y * 0.08 - sun.y * 0.06 };
      for (const [a, q] of g.ridge) {
        ridgeShadow += lineD(add(a, off), add(q, off));
        glint += lineD(add(a, sun, 0.05), add(q, sun, 0.05));
      }
    }
    const layers: Layer[] = [];
    for (const [k, d] of dark) layers.push({ d, className: 'v-roof-sun', fill: `rgba(22, 16, 30, ${(k * 0.36 + 0.04).toFixed(3)})` });
    // (the test scene lights these with soft light; paths are painted plainly, so more faintly)
    for (const [k, d] of lit) layers.push({ d, className: 'v-roof-lit', fill: `rgba(255, 236, 200, ${(k * 0.14).toFixed(3)})` });
    layers.push({ d: ridgeShadow, className: `v-ridge-shadow v-cap-${thatch ? 'thatch' : 'wood'}` });
    let chim = '';
    for (const c of look.chimneys) {
      chim += polyD([
        { x: c.x - 0.4, y: c.y - 0.4 },
        { x: c.x + 0.4, y: c.y - 0.4 },
        { x: c.x + 0.4 + sv.x * 1.2, y: c.y + 0.4 + sv.y * 1.2 },
        { x: c.x - 0.4 + sv.x * 1.2, y: c.y + 0.4 + sv.y * 1.2 },
      ]);
    }
    layers.push({ d: chim, className: 'v-chimney-shadow' });
    layers.push({ d: glint, className: 'v-ridge-glint' });
    out.set(id, layers.filter((l) => l.d));
  });
  return out;
}

/** The part of segment a→b inside a convex polygon. */
function clipToConvex(a: Point, b: Point, poly: Point[]): [Point, Point] | null {
  let t0 = 0;
  let t1 = 1;
  const d = sub(b, a);
  const c = centroid(poly);
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    let nx = -(q.y - p.y);
    let ny = q.x - p.x;
    // Make the normal point inwards.
    if ((c.x - p.x) * nx + (c.y - p.y) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    const num = (a.x - p.x) * nx + (a.y - p.y) * ny;
    const den = d.x * nx + d.y * ny;
    if (Math.abs(den) < 1e-9) {
      if (num < 0) return null;
      continue;
    }
    const t = -num / den;
    if (den > 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  return t1 - t0 > 0.02 ? [add(a, d, t0), add(a, d, t1)] : null;
}


/** The colour of the land's shade by biome (and how strong it is): green under grass, blue on snow... */
const SHADE_TINT: Record<Biome, number[]> = {
  woodland: [20, 50, 30, 150], grassland: [20, 50, 30, 140], coast: [20, 50, 40, 130], swamp: [15, 40, 30, 160], mountain: [30, 40, 35, 140],
  snow: [70, 95, 130, 90], desert: [140, 90, 40, 80], jungle: [10, 45, 25, 160], volcanic: [10, 5, 5, 130], feywild: [40, 30, 80, 120], underdark: [5, 5, 15, 150],
};

/** Soft light and shade over the land, drawn tiny and stretched (the browser smooths it). */
function shadingImage(place: Place): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const { w, h } = place.size;
  // (a coarser image on a very big map)
  const res = w * h > 160000 ? 4 : 2;
  const cw = Math.ceil(w / res);
  const ch = Math.ceil(h / res);
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  const noise = makeNoise(place.seed + 7);
  const img = ctx.createImageData(cw, ch);
  const squares = place.features.flatMap((f) => (f.t === 'square' ? [centroid(f.poly)] : []));
  if (!squares.length) squares.push({ x: w / 2, y: h / 2 });
  const reach = Math.min(w, h) * 0.45;
  for (let y = 0; y < ch; y++)
    for (let x = 0; x < cw; x++) {
      const px = x * res;
      const py = y * res;
      const v = noise(px, py, 45);
      const mid = squares.length === 1 ? squares[0] : squares.reduce((a, b) => (Math.hypot(px - a.x, py - a.y) < Math.hypot(px - b.x, py - b.y) ? a : b));
      const near = Math.max(0, 1 - Math.hypot(px - mid.x, py - mid.y) / reach);
      const shade = Math.max(0, (0.55 - v) * 1.6) * (1 - near);
      const i = (y * cw + x) * 4;
      if (near > 0.25 && v > 0.4) {
        // Sunlit ground around the middle of the village.
        img.data.set([255, 252, 220, Math.round(near * 70)], i);
      } else {
        const tint = SHADE_TINT[biomeOf(place.context)];
        img.data.set([tint[0], tint[1], tint[2], Math.round(Math.min(1, shade) * tint[3])], i);
      }
    }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL();
}

// ---------------------------------------------------------------------------
// Interiors, caves and dungeons: ink on paper, with coloured floors
// ---------------------------------------------------------------------------

const FLOOR_PATTERN: Record<FloorMaterial, string> = {
  wood: 'url(#mat-wood)',
  stone: 'url(#mat-stone)',
  flag: 'url(#mat-flag)',
  earth: 'url(#mat-earth)',
  tile: 'url(#mat-tile)',
  cave: 'url(#mat-cave)',
};

function insideDrawing(place: Place): Drawing {
  const rng = makeRng(place.seed ^ 0x51ed);
  if (place.kind === 'cave' || place.kind === 'dungeon') {
    // Under the ground: black rock with a soft glow round the floors (see map/underground.ts).
    const u = undergroundLayers(place);
    const inner = drawInside(place.features, [], rng, place.kind === 'cave' ? 'cave' : 'flag', []);
    const k = inner.layers.filter((l) => l.className.startsWith('i-floor')).length;
    const clutter: Layer = { d: '', className: 'clutter', art: 'clutter', when: 'tex' };
    return { layers: [...u.under, ...inner.layers.slice(0, k), ...u.floor, clutter, ...inner.layers.slice(k), ...u.over, ...u.walls], items: inner.items, spots: [...inner.spots, ...u.spots] };
  }
  const walls = allWalls(place);
  const layers: Layer[] = [];
  // A soft grey band around the walls, then cross-hatching in the rock.
  layers.push({ d: wallsD(walls), className: 'i-halo', when: 'plain' });
  layers.push({ d: hatching(place.size, walls, rng), className: 'i-hatch', when: 'plain' });
  // With textures: solid rock all round (the floors are drawn over it).
  const { w, h } = place.size;
  layers.push({ d: polyD([{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }]), className: 'i-rock-ground', tex: place.kind === 'building' ? 'ground:grass' : 'rock:dungeon', when: 'tex' });
  const mat: WallMat = stoneInside(place.features) ? 'stone' : 'wood';
  const inner = drawInside(place.features, walls, rng, 'flag', [{ walls, mat }]);
  return { layers: [...layers, ...inner.layers], items: inner.items, spots: inner.spots };
}

const wallsD = (walls: number[][]) => walls.map(([x1, y1, x2, y2]) => `M${n2(x1)},${n2(y1)}L${n2(x2)},${n2(y2)}`).join('');

/** A building inside is stone-walled when most of its floor is stone (temples, halls, keeps). */
function stoneInside(features: Feature[]) {
  let stone = 0;
  let all = 0;
  for (const f of features) {
    if (f.t !== 'floor') continue;
    const b = boxOf(f.poly);
    all += b.w * b.h;
    if (f.material === 'stone' || f.material === 'flag' || f.material === 'tile') stone += b.w * b.h;
  }
  return all > 0 && stone > all / 2;
}

/** The direction a room's floorboards run: along its longest side. */
function floorAngle(poly: Point[]) {
  let best = 0;
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const d = sub(poly[(i + 1) % poly.length], poly[i]);
    if (len(d) > best + 0.01) {
      best = len(d);
      a = Math.atan2(d.y, d.x);
    }
  }
  return a;
}

/** Floors, rugs, puddles, rubble, stairs, rocks, furniture, pillars, walls and windows. */
function drawInside(
  features: Feature[],
  walls: number[][],
  rng: () => number,
  cellsMaterial: FloorMaterial,
  wallSets: { walls: number[][]; mat: WallMat }[],
): { layers: Layer[]; items: Item[]; spots: Spot[] } {
  const by = <T extends Feature['t']>(t: T) => features.filter((f): f is Extract<Feature, { t: T }> => f.t === t);
  const layers: Layer[] = [];
  const items: Item[] = [];
  const spots: Spot[] = [];

  for (const f of by('floor')) layers.push({ d: polyD(f.poly), className: 'i-floor', fill: FLOOR_PATTERN[f.material ?? 'wood'], tex: `floor:${f.material ?? 'wood'}`, rot: floorAngle(f.poly) });
  for (const f of by('cells')) layers.push({ d: f.d, className: 'i-floor i-cells', fill: FLOOR_PATTERN[f.material ?? cellsMaterial], tex: `floor:${f.material ?? cellsMaterial}` });

  for (const r of by('rug')) items.push({ k: 'rug', f: r });
  const puddles: Record<string, string> = {};
  for (const p of by('puddle')) puddles[p.kind ?? 'water'] = (puddles[p.kind ?? 'water'] ?? '') + (p.kind === 'sewage' ? polyD(p.poly) : smoothBlob(p.poly));
  for (const k of PUDDLE_KINDS) {
    if (!puddles[k]) continue;
    // Lava glows and pits fall away into the dark: an edge round them first.
    if (k === 'lava' || k === 'pit' || k === 'deep' || k === 'ice' || k === 'sewage') layers.push({ d: puddles[k], className: `i-puddle-edge i-puddle-edge-${k}`, width: k === 'lava' ? 0.7 : k === 'sewage' ? 0.46 : 0.35 });
    // Sewage runs between stone kerbs: a dark line where the water meets them.
    if (k === 'sewage') layers.push({ d: puddles[k], className: 'i-puddle-kerb', width: 0.16 });
    layers.push({ d: puddles[k], className: `i-puddle i-puddle-${k}` });
    if (k === 'lava' || k === 'pit') layers.push({ d: puddles[k], className: `i-puddle-inner i-puddle-inner-${k}`, width: 0.3 });
  }
  let debris = '';
  for (const d of by('debris')) {
    for (let i = 0; i < 4; i++) {
      const c = { x: d.x + (rng() - 0.5) * d.r * 1.6, y: d.y + (rng() - 0.5) * d.r * 1.6 };
      const s = d.r * (0.25 + rng() * 0.3);
      const a = rng() * Math.PI;
      debris += polyD([0, 1, 2, 3, 4].map((k) => ({ x: c.x + Math.cos(a + k * 1.26) * s * (0.7 + rng() * 0.5), y: c.y + Math.sin(a + k * 1.26) * s * (0.7 + rng() * 0.5) })));
    }
    spots.push({ group: 'debris', keys: ['debris'], x: d.x, y: d.y, w: d.r * 2.2, h: d.r * 2.2, a: 0 });
  }
  layers.push({ d: debris, className: 'i-debris', art: 'debris' });

  // Stairs: steps across, darker as they go down (towards angle a).
  for (const s of by('stairs')) {
    const depth = s.h;
    const width = s.w;
    // A picture of steps going down towards a (the pictures go down towards their bottom).
    const group = `stairs${spots.length}`;
    spots.push({ group, keys: cellsMaterial === 'wood' ? ['stairs-wood', 'stairs-stone'] : ['stairs-stone', 'stairs-wood'], x: s.x, y: s.y, w: width, h: depth, a: s.a - Math.PI / 2 });
    layers.push({ d: polyD(rect(s.x, s.y, depth, width, s.a)), className: 'i-stairs', art: group });
    const dir = { x: Math.cos(s.a), y: Math.sin(s.a) };
    const across = { x: -dir.y, y: dir.x };
    let steps = '';
    let dark = '';
    const start = add({ x: s.x, y: s.y }, dir, -depth / 2);
    const n = 6;
    for (let i = 1; i < n; i++) {
      const p = add(start, dir, (depth * i) / n);
      steps += lineD(add(p, across, width / 2), add(p, across, -width / 2));
    }
    for (let i = Math.floor(n / 2); i < n; i++) {
      const p = add(start, dir, (depth * i) / n);
      const q = add(start, dir, (depth * (i + 1)) / n);
      dark += polyD([add(p, across, width / 2), add(p, across, -width / 2), add(q, across, -width / 2), add(q, across, width / 2)]);
    }
    layers.push({ d: dark, className: 'i-stairs-dark', art: group }, { d: steps, className: 'i-stairs-steps', art: group });
  }

  // Rocks in caves (and their outline).
  let rocks = '';
  for (const r of by('rock')) if (!r.bid) rocks += polyD(r.poly);
  if (cellsMaterial === 'cave' || by('cells').length) layers.push({ d: rocks, className: 'i-rock', tex: 'rock:cave' });

  for (const f of by('furniture')) items.push({ k: 'furniture', f });

  // Columns, with a shadow.
  let columnShadow = '';
  let columns = '';
  for (const c of by('column')) {
    // Round ones are statues (or a well's stone ring): a statue picture, else a pillar's.
    const side = c.round ? c.r * 2.6 : c.r * 2.3;
    spots.push({ group: 'column', keys: c.round ? ['statue', 'column'] : ['column'], x: c.x, y: c.y, w: side, h: side, a: 0 });
    if (c.round) {
      columnShadow += circleD(c.x + 0.15, c.y + 0.2, c.r);
      columns += circleD(c.x, c.y, c.r);
    } else {
      columnShadow += polyD(rect(c.x + 0.15, c.y + 0.2, c.r * 2, c.r * 2, 0));
      columns += polyD(rect(c.x, c.y, c.r * 2, c.r * 2, 0));
    }
  }
  layers.push({ d: columnShadow, className: 'i-column-shadow', art: 'column' }, { d: columns, className: 'i-column', art: 'column' });

  // The walls themselves, in thick ink (with textures: planks or stone laid along them).
  layers.push({ d: wallsD(walls), className: 'i-wall', when: 'plain' });
  for (const set of wallSets) layers.push(...wallLayers(set.walls, set.mat));

  // Windows sit in the walls (doors are drawn live: they open and close).
  let windows = '';
  for (const wi of by('window')) {
    windows += polyD(rect(wi.x, wi.y, wi.w, 0.2, wi.a));
    spots.push({ group: 'window', keys: ['window'], x: wi.x, y: wi.y, w: wi.w, h: 0.3, a: wi.a, fit: true });
  }
  layers.push({ d: windows, className: 'i-window', art: 'window' });

  for (const l of by('label')) if (l.bid || !features.some((f) => f.t === 'building')) items.push({ k: 'label', f: l, big: false });
  return { layers, items, spots };
}

/** What a run of walls is built of, with textures. */
export type WallMat = 'wood' | 'stone' | 'dungeon' | 'cave' | 'town' | 'low' | 'fence';

const STONE_BUILDINGS = new Set(['temple', 'keep', 'tower', 'hall']);

/** A door in a building's outside wall, with the way out of it (a unit vector). */
export interface OuterDoor {
  x: number;
  y: number;
  a: number;
  w: number;
  out: Point;
  building: Building;
  /** The building's door nearest a road (where its path and porch go). */
  front: boolean;
}

/** The doors in buildings' outside walls: inside the building on one side only. */
export function outerDoors(place: Place): OuterDoor[] {
  const buildings = place.features.filter((f): f is Building => f.t === 'building' && !f.ruined);
  const roads = place.features.filter((f): f is Extract<Feature, { t: 'road' }> => f.t === 'road');
  // (each building's box first: a town has hundreds of doors and buildings)
  const boxes = new Map(buildings.map((b) => {
    // (the outline and every part: wings and bays reach past the main outline)
    const pts = [...b.poly, ...(b.parts ?? []).flatMap((q) => {
      const r = Math.hypot(q.w, q.h) / 2;
      return [{ x: q.x - r, y: q.y - r }, { x: q.x + r, y: q.y + r }];
    })];
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    return [b, [Math.min(...xs) - 1.5, Math.min(...ys) - 1.5, Math.max(...xs) + 1.5, Math.max(...ys) + 1.5]];
  }));
  const near = (b: Building, p: Point) => {
    const [x0, y0, x1, y1] = boxes.get(b)!;
    return p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
  };
  const out: OuterDoor[] = [];
  for (const d of place.features) {
    if (d.t !== 'door') continue;
    const n = { x: -Math.sin(d.a), y: Math.cos(d.a) };
    const p1 = add(d, n, 0.6);
    const p2 = add(d, n, -0.6);
    for (const b of buildings) {
      if (!near(b, d)) continue;
      const i1 = inBuilding(b, p1);
      const i2 = inBuilding(b, p2);
      if (i1 === i2) continue;
      const outside = i1 ? p2 : p1;
      if (buildings.some((o) => o !== b && near(o, outside) && inBuilding(o, outside))) break;
      out.push({ x: d.x, y: d.y, a: d.a, w: d.w, out: i1 ? { x: -n.x, y: -n.y } : n, building: b, front: false });
      break;
    }
  }
  // Each building's front door: the one with a road nearest to it.
  const roadDist = (p: Point) => Math.min(Infinity, ...roads.map((r) => distToLine(p, r.pts)));
  const best = new Map<Building, { door: OuterDoor; d: number }>();
  for (const o of out) {
    const d = roadDist(add(o, o.out, 1.5));
    const was = best.get(o.building);
    if (!was || d < was.d) best.set(o.building, { door: o, d });
  }
  for (const { door } of best.values()) door.front = true;
  return out;
}

function distToLine(p: Point, pts: Point[]) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const v = sub(pts[i + 1], a);
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * v.x + (p.y - a.y) * v.y) / (v.x * v.x + v.y * v.y || 1)));
    best = Math.min(best, Math.hypot(p.x - a.x - t * v.x, p.y - a.y - t * v.y));
  }
  return best;
}

/** A convex-ish outline moved out (or in, m < 0) by m from its middle, corner by corner. */
function grow(poly: Point[], m: number): Point[] {
  const c = poly.reduce((a, p) => ({ x: a.x + p.x / poly.length, y: a.y + p.y / poly.length }), { x: 0, y: 0 });
  return poly.map((p) => {
    const d = Math.hypot(p.x - c.x, p.y - c.y) || 1;
    return { x: p.x + ((p.x - c.x) / d) * m * 1.3, y: p.y + ((p.y - c.y) / d) * m * 1.3 };
  });
}

/** With textures: a step or a porch of planks outside every front door (drawing only; nothing blocks). */
function porchLayers(place: Place): Layer[] {
  const rng = makeRng(place.seed ^ 0x90c4);
  const decks = new Map<number, string>();
  let edge = '';
  let treads = '';
  let steps = '';
  for (const o of outerDoors(place)) {
    const roll = rng();
    if (!o.front || STONE_BUILDINGS.has(o.building.type)) continue;
    // A step or a small stoop: about a square deep, a little wider than the door.
    const depth = 0.7 + (roll > 0.75 ? 0.3 : 0);
    const wide = Math.min(o.w + 0.6, 2.6);
    const c = add(o, o.out, 0.15 + depth / 2);
    const deck = rect(c.x, c.y, wide, depth, o.a);
    const deg = ((Math.round((o.a * 180) / Math.PI) % 180) + 180) % 180;
    decks.set(deg, (decks.get(deg) ?? '') + polyD(deck));
    edge += polyD(deck);
    // Steps down off it: tread edges across the outer part, each with a shadow below it.
    const along = { x: Math.cos(o.a), y: Math.sin(o.a) };
    const n = depth > 0.8 ? 2 : 1;
    for (let k = 1; k <= n; k++) {
      const at = add(o, o.out, 0.15 + depth - (k * depth) / (n + 1.5));
      treads += lineD(add(at, along, -wide / 2 + 0.06), add(at, along, wide / 2 - 0.06));
      const lo = add(at, o.out, 0.07);
      steps += lineD(add(lo, along, -wide / 2 + 0.06), add(lo, along, wide / 2 - 0.06));
    }
  }
  const out: Layer[] = [{ d: edge, className: 'v-porch-edge', when: 'tex' }];
  for (const [deg, d] of decks) out.push({ d, className: 'v-porch', tex: 'floor:wood', rot: (deg * Math.PI) / 180 + Math.PI / 2, when: 'tex' });
  out.push({ d: steps, className: 'v-porch-step-shadow', when: 'tex' }, { d: treads, className: 'v-porch-tread', when: 'tex' });
  return out;
}

/** How thick each kind of wall is drawn (map units; the walls that block are lines). */
const WALL_T: Record<WallMat, number> = { wood: 0.3, stone: 0.4, dungeon: 0.5, cave: 0.3, town: 0.8, low: 0.35, fence: 0.16 };
const WALL_TEX: Record<WallMat, string> = { wood: 'wall:wood', stone: 'wall:stone', dungeon: 'wall:dungeon', cave: 'rock:cave', town: 'wall:town', low: 'wall:low', fence: 'wall:fence' };

/**
 * Walls with textures: a dark outline under everything (so joins are seamless), then each wall
 * as a band of the wall's texture laid along it (one pattern per direction), then square posts at
 * the corners, joins and door frames. Caves get a rough rock edge instead. A few paths in all,
 * whatever the number of walls or their angles.
 */
export function wallLayers(walls: number[][], mat: WallMat): Layer[] {
  if (!walls.length) return [];
  const t = WALL_T[mat];
  const d = wallsD(walls);
  if (mat === 'cave') {
    // A soft dark band where floor meets rock, then a sharp rim.
    return [
      { d, className: 'w-cave-shadow', width: 1.4, when: 'tex' },
      { d, className: 'w-cave-shadow', width: 0.7, when: 'tex' },
      { d, className: 'w-outline w-cave', width: 0.16, when: 'tex' },
    ];
  }
  const bands = new Map<number, string>();
  const posts = new Map<string, { x: number; y: number; a: number; dirs: number[] }>();
  for (const [x1, y1, x2, y2] of walls) {
    const L = Math.hypot(x2 - x1, y2 - y1);
    if (L < 0.01) continue;
    const u = { x: (x2 - x1) / L, y: (y2 - y1) / L };
    const n = { x: -u.y, y: u.x };
    const a0 = { x: x1 - (u.x * t) / 2, y: y1 - (u.y * t) / 2 };
    const a1 = { x: x2 + (u.x * t) / 2, y: y2 + (u.y * t) / 2 };
    const band = [add(a0, n, t / 2), add(a1, n, t / 2), add(a1, n, -t / 2), add(a0, n, -t / 2)];
    const deg = ((Math.round((Math.atan2(u.y, u.x) * 180) / Math.PI) % 180) + 180) % 180;
    bands.set(deg, (bands.get(deg) ?? '') + polyD(band));
    for (const p of [{ x: x1, y: y1 }, { x: x2, y: y2 }]) {
      const k = `${Math.round(p.x * 20)},${Math.round(p.y * 20)}`;
      const post = posts.get(k) ?? { ...p, a: Math.atan2(u.y, u.x), dirs: [] };
      post.dirs.push(Math.atan2(u.y, u.x));
      posts.set(k, post);
    }
  }
  const out: Layer[] = [{ d, className: `w-outline w-${mat}`, width: t + 0.1, when: 'tex' }];
  for (const [deg, band] of bands) out.push({ d: band, className: `w-band w-${mat}`, tex: WALL_TEX[mat], rot: (deg * Math.PI) / 180, when: 'tex' });
  // Posts: timber walls, stone walls, fences and town walls (low walls and dungeons are one piece).
  if (mat === 'wood' || mat === 'stone' || mat === 'fence' || mat === 'town') {
    const side = mat === 'fence' ? 0.3 : mat === 'town' ? 1.1 : t * 1.45;
    let postD = '';
    for (const p of posts.values()) {
      // Not where two pieces of a curved wall (bays, round ends) meet almost in line.
      if (p.dirs.length === 2) {
        const turn = Math.abs(((p.dirs[0] - p.dirs[1] + Math.PI / 2) % Math.PI + Math.PI) % Math.PI - Math.PI / 2);
        if (turn < 0.45) continue;
      }
      postD += polyD(rect(p.x, p.y, side, side, p.a));
    }
    out.push({ d: postD, className: `w-post w-post-${mat}`, tex: mat === 'stone' || mat === 'town' ? 'floor:flag' : 'wall:post', when: 'tex' });
  }
  return out;
}

/** A closed blob with rounded edges (puddles). */
function smoothBlob(pts: Point[]) {
  const mids = pts.map((p, i) => ({ x: (p.x + pts[(i + 1) % pts.length].x) / 2, y: (p.y + pts[(i + 1) % pts.length].y) / 2 }));
  return `M${P(mids[mids.length - 1])}${pts.map((p, i) => `Q${P(p)} ${P(mids[i])}`).join('')}Z`;
}

/** Short ink strokes in little bundles, everywhere near a wall (floors are drawn over them). */
function hatching(size: { w: number; h: number }, walls: number[][], rng: () => number) {
  if (!walls.length) return '';
  const B = 2;
  const grid = new Map<string, number[][]>();
  for (const wl of walls) {
    const [x1, y1, x2, y2] = wl;
    for (let gy = Math.floor(Math.min(y1, y2) / B) - 1; gy <= Math.floor(Math.max(y1, y2) / B) + 1; gy++)
      for (let gx = Math.floor(Math.min(x1, x2) / B) - 1; gx <= Math.floor(Math.max(x1, x2) / B) + 1; gx++) {
        const k = `${gx},${gy}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k)!.push(wl);
      }
  }
  const nearest = (p: Point) => {
    let best = Infinity;
    for (const [x1, y1, x2, y2] of grid.get(`${Math.floor(p.x / B)},${Math.floor(p.y / B)}`) ?? []) {
      const vx = x2 - x1;
      const vy = y2 - y1;
      const t = Math.max(0, Math.min(1, ((p.x - x1) * vx + (p.y - y1) * vy) / (vx * vx + vy * vy || 1)));
      best = Math.min(best, Math.hypot(p.x - (x1 + t * vx), p.y - (y1 + t * vy)));
    }
    return best;
  };
  const { w, h } = size;
  let d = '';
  const S = 0.62;
  for (let y = S / 2; y < h; y += S)
    for (let x = S / 2; x < w; x += S) {
      const p = { x: x + (rng() - 0.5) * S * 0.8, y: y + (rng() - 0.5) * S * 0.8 };
      const dist = nearest(p);
      if (dist > 1.05 + rng() * 0.45 || dist < 0.12) continue;
      const a = rng() * Math.PI;
      const u = { x: Math.cos(a), y: Math.sin(a) };
      const v = { x: -u.y, y: u.x };
      const l = 0.26 + rng() * 0.12;
      for (let k = -1; k <= 1; k++) {
        const c = add(p, v, k * 0.11);
        d += lineD(add(c, u, -l), add(c, u, l));
      }
    }
  return d;
}

// ---------------------------------------------------------------------------

const cache = new WeakMap<Place, Drawing>();

/**
 * Ways in and out drawn as things on the map (with the art): a hole in the rock for a cave,
 * stairs or a trapdoor for the way up or down, unless stairs are already drawn there. Doors of
 * buildings and the map's edges need nothing. (Players' places have no hidden ways: forPlayers.)
 */
export function exitSpots(place: Place): Spot[] {
  const stairs = place.features.filter((f): f is Extract<Feature, { t: 'stairs' }> => f.t === 'stairs');
  const out: Spot[] = [];
  for (const e of place.entrances) {
    if (e.embedded) continue;
    const turn = (((e.x * 7.3 + e.y * 3.1) % 6.283) + 6.283) % 6.283;
    if (e.kind === 'cave') out.push({ group: 'exits', keys: ['cave-mouth'], x: e.x, y: e.y, w: 2.3, h: 2.3, a: turn });
    else if (e.kind === 'deeper' || e.kind === 'up') {
      if (stairs.some((s) => Math.hypot(s.x - e.x, s.y - e.y) < 2.6)) continue;
      if (e.kind === 'deeper') out.push({ group: 'exits', keys: ['trapdoor', 'stairs-stone'], x: e.x, y: e.y, w: 1.3, h: 1.3, a: Math.round(turn / (Math.PI / 2)) * (Math.PI / 2) });
      else out.push({ group: 'exits', keys: ['stairs-stone', 'stairs-wood'], x: e.x, y: e.y, w: 1.1, h: 2.2, a: 0 });
    }
  }
  return out;
}

/** The exits' pictures, put in just over the ground (or the floors). */
function withExits(place: Place, d: Drawing): Drawing {
  const spots = exitSpots(place);
  if (!spots.length) return d;
  const layers = d.layers.slice();
  let at = layers.findIndex((l) => l.slot === 'decor');
  if (at < 0) for (let i = layers.length - 1; i >= 0; i--) if (/^(i-floor|u-rim)/.test(layers[i].className)) { at = i; break; }
  layers.splice(at + 1, 0, { d: '', className: 'exits', art: 'exits', when: 'tex' });
  return { ...d, layers, spots: [...d.spots, ...spots] };
}

/** How a place looks (worked out once per version of the place). */
export function drawPlace(place: Place): Drawing {
  let drawing = cache.get(place);
  if (!drawing) {
    drawing = place.kind === 'village' || place.kind === 'wild' ? villageDrawing(place) : place.kind === 'blank' ? { layers: lowWalls(place), items: [], spots: [] } : insideDrawing(place);
    drawing = withExits(place, drawing);
    cache.set(place, drawing);
  }
  return drawing;
}
