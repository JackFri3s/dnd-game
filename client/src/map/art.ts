// Turns a place into drawing instructions in a hand-drawn, painted map style.
// Everything of one kind is merged into one SVG path (a village has thousands of
// trees and roof planks), so maps stay fast to draw and to pan on phones.
// Decoration (hatching, contour lines, roof planks...) is worked out here from
// the place's seed, so every screen draws exactly the same map.

import type { Point } from '../../../shared/geometry.ts';
import { PUDDLE_KINDS, allWalls, inBuilding, looseWalls, type Feature, type FloorMaterial, type Place } from '../../../shared/places.ts';
import { makeNoise, makeRng } from '../../../shared/random.ts';
import { centreOf, distToPolyline, pointInPoly, rect } from '../../../shared/shapes.ts';
import { LIGHT, add, boxOf, circleD, hatchConvex, len, lineD, n2, offsetLine, polyD, smoothBlob, sub } from './svg.ts';
import { partD, roofOf } from './roofs.ts';
import { undergroundLayers } from './underground.ts';
import { rampartLayers } from './rampart.ts';
import { FENCE_BULK, dryStoneLayers, fenceLook, hedgeLayers, railFenceLayers, type FenceLook } from './fences.ts';
import { partsOf } from './houses.ts';
import { buildingTurns } from './clutter.ts';
import { livedIn } from './lived.ts';
import { gapsOf, innerWallOf, wallOf, type Gaps } from './settle.ts';
import { bridgeLayers } from './bridges.ts';
import { fieldLayers as fieldDrawing, rowsOf } from './fields.ts';
import { biomeOf, type Biome } from '../../../shared/biomes.ts';
import type { CoatRef } from '../board/coat.ts';
import { desertColour } from './desert-colour.ts';
import { climateOf, dressDecor, dressLayers, dressWalls, snowCaps } from './climate.ts';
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
  /** The texture made over for its country (map/climate.ts), or as old stone (map/rampart.ts). */
  coat?: CoatRef;
  rot?: number;
  /**
   * Where the texture's pattern starts (map units; default the map's corner): a wall's strip
   * starts at its band's inner edge, so its courses (stone, then the timber sill) sit in the wall.
   */
  org?: [number, number];
  /** Only drawn without the textures ('plain', today's painted map) or only with them ('tex'). */
  when?: 'plain' | 'tex';
  /**
   * With textures only: where the soft ground pieces go, worked out apart (see map/textured.ts):
   * 'grass2' (a second grass in broad, soft patches), 'wild' (rough grass away from the houses), 'worn' (the grassy edge of the dirt),
   * 'dirt' (roads, squares and paths), 'cobbles' (the squares' stones), 'shade' (the ground's
   * colour and soft shade, multiplied), 'decor' (tufts, bushes, crops and clutter).
   */
  slot?: 'dirt' | 'shade' | 'decor' | 'grass2' | 'wild' | 'worn' | 'cobbles' | 'water' | 'sun' | 'over' | 'roofsun' | 'wallsun' | 'smoke' | 'inshade';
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
  /** Which of its pictures (taken modulo how many there are; none: picked from where it stands). */
  v?: number;
  /** Made over as this (board/coat.ts), instead of as the country has it. */
  coat?: CoatRef;
}

export interface Drawing {
  /** Painted layers, bottom to top. */
  layers: Layer[];
  /** Low-resolution terrain shading (villages), as a data URL. */
  shading?: string;
  /** Things drawn one by one (furniture, labels...): few, but each different. */
  items: Item[];
  /** Roofs, one group per building, drawn over its inside (so one can be lifted); `inside`: a room under a wall's walk, only shown while someone is in it. */
  roofs?: { id: string; layers: Layer[]; inside?: boolean }[];
  /** Things that can be pictures from the art packs, instead of their layers (see `Layer.art`). */
  spots: Spot[];
  /** Walls that are only drawn (round fields), for the shadows of the hour: wall lines, width, height. */
  casters?: { segs: number[][]; w: number; h: number }[];
  /** Cloths stretched overhead (map/desert-colour.ts), for their shadows. */
  cloths?: Point[][];
}

export type Item =
  | { k: 'furniture'; f: Extract<Feature, { t: 'furniture' }>; flip?: boolean; base?: number; room?: Point[]; use?: string; gaps?: Gaps; join?: boolean }
  | { k: 'rug'; f: Extract<Feature, { t: 'rug' }>; gaps?: Gaps; home?: boolean }
  | { k: 'stall'; f: Extract<Feature, { t: 'stall' }> }


// ---------------------------------------------------------------------------
// Villages: painted, seen from above
// ---------------------------------------------------------------------------

function villageDrawing(place: Place): Drawing {
  const rng = makeRng(place.seed ^ 0x2f6b);
  const noise = makeNoise(place.seed + 7);
  const { w, h } = place.size;
  const by = <T extends Feature['t']>(t: T) => place.features.filter((f): f is Extract<Feature, { t: T }> => f.t === t);
  const climate = climateOf(place);
  // (the land's own layers, dressed for its climate at the end; the insides of houses aren't)
  const layers: Layer[] = [];
  const items: Item[] = [];

  layers.push({ d: polyD([{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }]), className: 'v-grass', tex: 'ground:grass' });
  // With textures (map/textured.ts): a second grass in broad, soft patches, and rough wild grass away
  // from the houses (under the country's colours, sand, snow, ponds and the rest).
  for (const slot of ['grass2', 'wild'] as const) layers.push({ d: '', className: '', slot, when: 'tex' });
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

  // Fields: soil, young crops or ripe grain, with furrows (along a strip's length).
  const fieldFill: Record<string, string> = { soil: '', green: '', gold: '' };
  let furrows = '';
  for (const f of by('field')) {
    const crop = f.crop ?? 'soil';
    fieldFill[crop] += polyD(f.poly);
    for (const [a, b] of hatchConvex(f.poly, rowsOf(f), crop === 'gold' ? 0.38 : 0.5, 0.25)) furrows += lineD(a, b);
  }
  for (const crop of ['soil', 'green', 'gold']) if (fieldFill[crop]) layers.push({ d: fieldFill[crop], className: `v-field v-field-${crop}`, when: 'plain' });
  layers.push({ d: furrows, className: 'v-furrows', when: 'plain' });
  // With textures (map/fields.ts): a dark rim, soil or crops, and their rows along the field's
  // long direction or its curved side. Edges a little uneven, the same wherever two fields meet.
  const fieldLayers = fieldDrawing(climate === 'snow' ? by('field').map((f) => ({ ...f, crop: f.crop === 'gold' ? 'gold' : 'soil' })) : by('field'), roughener(place.seed));

  // Patches of ground: sea, sand, marsh, mud, scree, dunes, ponds, ice, snowdrifts, lava, sinkholes.
  layers.push(...patchLayers(place));

  // With textures (map/textured.ts, as the approved test scene): the fields, the trodden grassy edge of the dirt, the dirt, then the cobbles.
  layers.push(...fieldLayers);
  // (snow blown over the fields' edges, so none ends in a ruled line)
  if (climate === 'snow') layers.push(...fieldDrifts(by('field'), place.seed));
  for (const slot of ['worn', 'dirt', 'cobbles'] as const) layers.push({ d: '', className: '', slot, when: 'tex' });

  // Rivers: a sandy shore, the banks, the water, and light on the water.
  for (const f of by('water')) {
    const d = polyD(f.pts, false);
    // (streams out in the land: a narrow bank)
    layers.push({ d, className: 'v-shore', width: f.w + (f.w < 2.5 ? 1 : 3.5), when: 'plain' }, { d, className: 'v-bank', width: f.w + 0.6, when: 'plain' }, { d, className: 'v-water', width: f.w, when: 'plain' });
    layers.push({ d: polyD(offsetLine(f.pts, f.w * 0.22), false) + polyD(offsetLine(f.pts, -f.w * 0.28), false), className: 'v-water-light', when: 'plain' });
  }
  // (with textures: the streams as map/stream.ts builds them)
  if (by('water').length) layers.push({ d: '', className: '', slot: 'water', when: 'tex' });

  // Roads: edges first, then the surfaces, so crossings join up (with textures: the dirt above).
  const roads = by('road');
  // (footpaths: narrow and faint, with no edge)
  const footpath = (r: Extract<Feature, { t: 'road' }>) => r.path === true;
  layers.push(...roads.filter((r) => !footpath(r)).map((r): Layer => ({ d: polyD(r.pts, false), className: 'v-road-edge', width: r.w + 0.5, when: 'plain' })));
  layers.push(...roads.map((r): Layer => ({ d: polyD(r.pts, false), className: footpath(r) ? 'v-road v-footpath' : 'v-road', width: r.w, when: 'plain' })));
  for (const s of by('square')) layers.push({ d: polyD(s.poly), className: 'v-square', when: 'plain' });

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
  // Bridges over the water and its shade (map/bridges.ts).
  const bridges = bridgeLayers(by('bridge'), place.seed);
  layers.push(...bridges.layers);
  layers.push(...porchLayers(place));
  // (a desert town's colours: rugs and cushions here, cloths overhead with the roofs)
  const colour = climate === 'desert' && place.kind === 'village' ? desertColour(place) : null;
  if (colour) layers.push({ d: '', className: '', art: 'cloth-rug', when: 'tex' }, ...colour.ground, { d: '', className: '', art: 'cloth-pot', when: 'tex' });
  layers.push({ d: '', className: '', slot: 'decor', when: 'tex' });
  // Small plants and stones (painted maps; with textures the decor above).
  layers.push(...decorLayers(place, 'ground').map((l): Layer => ({ ...l, when: 'plain' })), ...decorLayers(place, 'patches'));

  // Rocks.
  const spots: Spot[] = [...bridges.spots];
  for (const r of by('rock')) {
    layers.push({ d: polyD(r.poly), className: 'v-rock', art: 'rock' });
    spots.push({ group: 'rock', keys: ['rock'], ...boxOf(r.poly), a: 0 });
  }
  let rockLight = '';
  for (const r of by('rock')) {
    const c = centreOf(r.poly);
    rockLight += polyD(r.poly.map((p) => add(add(c, sub(p, c), 0.55), LIGHT, 0.25)));
  }
  layers.push({ d: rockLight, className: 'v-rock-light', art: 'rock' });

  // Trees of every kind (woods as one mass of crowns).
  layers.push(...trees.layers);
  spots.push(...trees.spots);

  // Insides of the buildings (under their roofs): floors, furniture, walls, windows.
  // (with the buildings themselves: what stands in them keeps off their walls)
  const insides = place.features.filter((f) => f.bid || (f.t === 'building' && f.id));
  const inner = drawInside(insides, buildings.flatMap((b) => b.walls ?? []), rng, 'wood', wallSetsOf(buildings), buildingTurns(buildings));
  const insideAt = layers.length;
  layers.push(...inner.layers);
  const insideTo = layers.length;
  items.push(...inner.items);
  spots.push(...inner.spots);

  // Roofs: one group per building, so a roof can be lifted when someone is inside.
  const roofs: NonNullable<Drawing['roofs']> = [];
  const roofSpots: Spot[] = [];
  let ruins = '';
  buildings.forEach((b, i) => {
    if (b.ruined) {
      // Ruins have no roof left.
      for (const part of partsOf(b)) ruins += partD(part);
      return;
    }
    const roof = roofOf(b, place.seed, b.id ?? `old${i}`, climate);
    roofs.push({ id: b.id ?? `old${i}`, layers: roof.layers });
    roofSpots.push(...roof.spots);
  });
  roofs.unshift(...rampartLayers(by('rampart'), place).roofs);
  if (colour?.cloths.length) roofs.unshift({ id: 'cloths', layers: colour.cloths });
  if (colour) spots.push(...colour.spots);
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
  const townSegs: number[][] = [];
  // With textures, a garden's fence (one running along a field's edge) is a low dry-stone wall,
  // as round the gardens of the packs' battlemaps; a fence's own `look` wins (map/fences.ts).
  const fieldList = by('field');
  const onEdge = (p: Point, poly: Point[]) =>
    poly.some((a, i) => {
      const b = poly[(i + 1) % poly.length];
      const vx = b.x - a.x;
      const vy = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / (vx * vx + vy * vy || 1)));
      return Math.hypot(p.x - a.x - t * vx, p.y - a.y - t * vy) < 0.08;
    });
  const lines: Record<FenceLook, Point[][]> = { rail: [], hedge: [], drystone: [] };
  for (const f of by('fence')) {
    if (f.stone) {
      stone += polyD(f.pts, false);
      for (let i = 0; i < f.pts.length - 1; i++) townSegs.push([f.pts[i].x, f.pts[i].y, f.pts[i + 1].x, f.pts[i + 1].y]);
      continue;
    }
    const garden = fieldList.find((fl) => f.pts.every((p) => onEdge(p, fl.poly)));
    const look = fenceLook(f) ?? (garden ? 'drystone' : 'rail');
    if (look !== 'hedge') fences += polyD(f.pts, false);
    lines[look].push(f.pts);
  }
  layers.push({ d: fences, className: 'v-fence', when: 'plain' });
  const rail = lines.rail;
  layers.push(...railFenceLayers(rail, place.seed));
  const dry = dryStoneLayers(lines.drystone, place.seed);
  layers.push(...dry.layers);
  const hedges = hedgeLayers(lines.hedge, place.seed);
  layers.push(...hedges.layers);
  spots.push(...hedges.spots);
  const ramparts = rampartLayers(by('rampart'), place);
  layers.push(...ramparts.layers);
  spots.push(...dressDecor(climate, place.seed, ramparts.spots));
  // The walls of older towns: a thick stone line with battlements, round towers on it.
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

  const casters = [
    { segs: looseWalls(place), ...FENCE_BULK.drystone },
  ];
  spots.push(...roofSpots);
  const over = layers.slice(insideTo);
  const dressed = climate ? [...dressLayers(climate, layers.slice(0, insideAt)), ...dressWalls(climate, layers.slice(insideAt, insideTo)), ...dressLayers(climate, over), ...snowCaps(climate, over)] : layers;
  return { layers: dressed, items, roofs, spots, shading: shadingImage(place), casters, ...(colour ? { cloths: colour.shapes } : {}) };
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
  const squares = place.features.flatMap((f) => (f.t === 'square' ? [centreOf(f.poly)] : []));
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

type Building = Extract<Feature, { t: 'building' }>;

// ---------------------------------------------------------------------------
// Interiors, caves and dungeons: ink on paper, with coloured floors
// ---------------------------------------------------------------------------

const FLOOR_PATTERN: Record<FloorMaterial, string> = {
  wood: 'url(#mat-wood)',
  stone: 'url(#mat-stone)',
  flag: 'url(#mat-flag)',
  earth: 'url(#mat-earth)',
  tile: 'url(#mat-tile)',
  brick: 'url(#mat-tile)',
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
  // (a building's own walls by what they're made of; walls the DM drew as the floors suggest)
  const buildings = place.features.filter((f): f is Building => f.t === 'building');
  const mat: WallMat = stoneInside(place.features) ? 'stone' : 'wood';
  const inner = drawInside(place.features, walls, rng, 'flag', [{ walls: place.walls, mat }, ...wallSetsOf(buildings)]);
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
    if (f.material === 'stone' || f.material === 'flag' || f.material === 'tile' || f.material === 'brick') stone += b.w * b.h;
  }
  return all > 0 && stone > all / 2;
}

/**
 * Wooden floors: staggered boards and wide boards most of the time, herringbone now and then, one
 * per room from where it is, so rooms read apart.
 */
const WOOD_FLOORS: [string, number][] = [['floor:wood', 0.45], ['floor:wood2', 0.8], ['floor:wood3', 1]];
/** Where a room's boards start (a few laid offsets, so rooms side by side don't run on). */
const FLOOR_ORG: [number, number][] = [[0, 0], [2.3, 1.1], [1.2, 3.4], [3.6, 2.2]];

/**
 * A room's floor: its boards (for wood, one of three kinds, run along the room or, now and then,
 * across it, laid from one of a few starting points), a tone of its own laid over them
 * (multiplied), from where the room is, and a dark seam round its edge where it meets the next.
 */
function floorLayers(f: Extract<Feature, { t: 'floor' }>): Layer[] {
  const mat = f.material ?? 'wood';
  const c = centreOf(f.poly);
  const h = Math.abs(Math.sin(c.x * 12.9898 + c.y * 78.233) * 43758.5453) % 1;
  // (the boards the generator chose for the room's use; older maps: one of three from the place)
  const tex = mat === 'wood' ? (f.boards ? `floor:${f.boards}` : WOOD_FLOORS.find(([, p]) => h < p)![0]) : `floor:${mat}`;
  const rot = floorAngle(f.poly) + ((h * 7) % 1 < 0.3 ? Math.PI / 2 : 0);
  const d = polyD(f.poly);
  const org = FLOOR_ORG[Math.floor(((h * 29) % 1) * 4)];
  const out: Layer[] = [
    { d, className: 'i-floor', fill: FLOOR_PATTERN[mat], tex, rot, org },
    { d, className: `i-floor-tone i-floor-tone-${Math.floor(((h * 13) % 1) * 4)}`, when: 'tex' },
    { d, className: 'i-floor-seam', when: 'tex' },
  ];
  if (!f.raised) return out;
  // A platform a step up: its shade cast on the floor below, a lit lip along its edge, and its
  // step (the same boards, a little darker, its own shade and edge) out from the middle of its front.
  const st = f.step;
  const stepD = st
    ? polyD(
        [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].map(([u, v]) => ({
          x: st.x + Math.cos(st.a) * u * st.w - Math.sin(st.a) * v * 0.36,
          y: st.y + Math.sin(st.a) * u * st.w + Math.cos(st.a) * v * 0.36,
        })),
      )
    : null;
  // (the step under the platform's edge; the edge itself a dark riser with a lit lip on top)
  return [
    { d, className: 'i-floor-drop' },
    ...(stepD
      ? [
          { d: stepD, className: 'i-floor-drop' },
          { d: stepD, className: 'i-floor', fill: FLOOR_PATTERN[mat], tex, rot, org },
          { d: stepD, className: 'i-floor-step' },
          { d: stepD, className: 'i-floor-lip' },
        ]
      : []),
    { d, className: 'i-floor-edge' },
    ...out,
    // (lit by the fire: its boards a shade lighter and warmer than the floor below)
    { d, className: 'i-floor-glow', when: 'tex' },
    { d, className: 'i-floor-lip' },
  ];
}

/** Things whose small things (map/clutter.ts) depend on their room. */
const ROOM_TELLS = new Set(['oven', 'counter', 'chair', 'table']);

/** The stones in front of a hearth: a rounded apron out from its front. */
function apron(f: Extract<Feature, { t: 'furniture' }>): Point[] {
  // (its back to the wall: it faces (-sin a, cos a))
  const fx = -Math.sin(f.a);
  const fy = Math.cos(f.a);
  const ux = Math.cos(f.a);
  const uy = Math.sin(f.a);
  const back = { x: f.x - fx * f.h * 0.5, y: f.y - fy * f.h * 0.5 };
  const half = f.w / 2 + 0.6;
  const deep = f.h + 0.9;
  const pts: Point[] = [];
  for (let i = 0; i <= 10; i++) {
    const t = (i / 10) * Math.PI;
    const along = -Math.cos(t) * half;
    const out = Math.min(deep, (Math.sin(t) * 0.55 + 0.45) * deep + 0.05);
    pts.push({ x: back.x + ux * along + fx * out, y: back.y + uy * along + fy * out });
  }
  pts.unshift({ x: back.x - ux * half, y: back.y - uy * half });
  pts.push({ x: back.x + ux * half, y: back.y + uy * half });
  return pts;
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
  turnOf = buildingTurns(features),
): { layers: Layer[]; items: Item[]; spots: Spot[] } {
  const by = <T extends Feature['t']>(t: T) => features.filter((f): f is Extract<Feature, { t: T }> => f.t === t);
  const layers: Layer[] = [];
  const items: Item[] = [];
  const spots: Spot[] = [];

  for (const f of by('floor')) layers.push(...floorLayers(f));
  for (const f of by('cells')) layers.push({ d: f.d, className: 'i-floor i-cells', fill: FLOOR_PATTERN[f.material ?? cellsMaterial], tex: `floor:${f.material ?? cellsMaterial}` });
  // Stone under the fires (an apron in front of each hearth) and a threshold stone in each doorway.
  let stones = '';
  // (and a stone chimney breast behind each hearth, part of the wall it stands at: no wider than the hearth, so it never meets a window's frame or a corner)
  const breasts: number[][] = [];
  for (const f of by('furniture')) {
    if (f.kind !== 'hearth' || !f.bid) continue;
    {
      const fx = -Math.sin(f.a);
      const fy = Math.cos(f.a);
      const ux = Math.cos(f.a);
      const uy = Math.sin(f.a);
      const bx = f.x - fx * (f.h / 2);
      const by2 = f.y - fy * (f.h / 2);
      // (the band runs on by half its own thickness)
      const half = f.w / 2 - 0.1 - WALL_T.breast / 2;
      breasts.push([bx - ux * half, by2 - uy * half, bx + ux * half, by2 + uy * half]);
    }
    // (kept to its room's floor: a hearth by a corner gets a flat side)
    const box = by('floor')
      .map((fl) => ({ x0: Math.min(...fl.poly.map((q) => q.x)), x1: Math.max(...fl.poly.map((q) => q.x)), y0: Math.min(...fl.poly.map((q) => q.y)), y1: Math.max(...fl.poly.map((q) => q.y)) }))
      .find((b) => f.x > b.x0 && f.x < b.x1 && f.y > b.y0 && f.y < b.y1);
    stones += polyD(apron(f).map((q) => (box ? { x: Math.max(box.x0, Math.min(box.x1, q.x)), y: Math.max(box.y0, Math.min(box.y1, q.y)) } : q)));
  }
  // (outside doors stand on stone, a little proud of the wall; the ones between rooms on a sill of wood)
  const doorways = by('door').filter((d) => !d.secret).map((d) => ({ d, mat: wallAt(d, wallSets) }));
  let sills = '';
  for (const { d, mat } of doorways) {
    if (mat === 'inner') sills += polyD(rect(d.x, d.y, d.w + 0.06, WALL_T.inner, d.a));
    else if (d.bid) stones += polyD(rect(d.x, d.y, d.w + 0.06, WALL_T[mat] + 0.12, d.a));
  }
  layers.push({ d: sills, className: 'i-sill', tex: 'wall:post', when: 'tex' });
  layers.push({ d: stones, className: 'i-stone-edge', when: 'tex' }, { d: stones, className: 'i-stone', tex: 'floor:flag', when: 'tex' });
  // The floors' light and shade: worn paths, stains, dark along the walls, the furniture's shadows (board/indoor.ts).
  layers.push({ d: '', className: '', slot: 'inshade', when: 'tex' });

  const gaps = gapsOf(features, turnOf);
  const homes = new Set(by('building').filter((b) => b.type === 'house' || b.type === 'farm' || b.type === 'smithy').map((b) => b.id));
  for (const r of by('rug')) items.push({ k: 'rug', f: r, gaps: gaps({ ...r, t: 'furniture', kind: 'rug' }), home: homes.has(r.bid) });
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

  // How much further a counter's run goes past one end of a piece.
  const run = (f: Extract<Feature, { t: 'furniture' }>, end: number): number => {
    const x = f.x + Math.cos(f.a) * f.w * end;
    const y = f.y + Math.sin(f.a) * f.w * end;
    const next = by('furniture').find((o) => o.kind === 'counter' && o.bid === f.bid && Math.hypot(o.x - x, o.y - y) < 0.2 && Math.abs(Math.sin(o.a - f.a)) < 0.1);
    return next ? next.w + run(next, end) : 0;
  };
  // How far one end of a piece (-1 its left, 1 its right) is from the nearest wall.
  const nearWall = (f: Extract<Feature, { t: 'furniture' }>, end: number) => {
    // (a counter's: the end of the whole run it is part of)
    const reach = f.w / 2 + (f.kind === 'counter' ? run(f, end) : 0);
    const p = { x: f.x + Math.cos(f.a) * reach * end, y: f.y + Math.sin(f.a) * reach * end };
    let best = Infinity;
    for (const set of [walls, ...wallSets.map((w) => w.walls)])
      for (const [x1, y1, x2, y2] of set) {
        // (a town has thousands: only those close by)
        if (Math.min(x1, x2) > p.x + 20 || Math.max(x1, x2) < p.x - 20 || Math.min(y1, y2) > p.y + 20 || Math.max(y1, y2) < p.y - 20) continue;
        const L2 = (x2 - x1) ** 2 + (y2 - y1) ** 2 || 1;
        const t = Math.max(0, Math.min(1, ((p.x - x1) * (x2 - x1) + (p.y - y1) * (y2 - y1)) / L2));
        best = Math.min(best, Math.hypot(p.x - x1 - t * (x2 - x1), p.y - y1 - t * (y2 - y1)));
      }
    return best;
  };
  // (the room a thing stands in: what hangs by an oven stays inside its walls, what lies on a desk or a counter is what its room is for)
  const roomOf = (f: Point) => {
    const fl = by('floor').find((q) => !q.raised && q.room && pointInPoly(f, q.poly));
    return fl ? { room: fl.poly, use: fl.room } : {};
  };
  // (partitions are low walls: drawn with the walls below)
  const parts: number[][] = [];
  const furniture = by('furniture');
  for (const f of furniture)
    if (f.kind === 'partition') {
      const u = { x: (Math.cos(f.a) * f.w) / 2, y: (Math.sin(f.a) * f.w) / 2 };
      parts.push([f.x - u.x, f.y - u.y, f.x + u.x, f.y + u.y]);
    }
  // (a table backed onto a half wall stands clear of it, never over it)
  const offParts = (f: Extract<Feature, { t: 'furniture' }>) => {
    if ((f.kind !== 'table' && f.kind !== 'long table') || !parts.length) return f;
    const c = Math.cos(f.a);
    const sn = Math.sin(f.a);
    let x = f.x;
    let y = f.y;
    for (const [ux, uy, half, gap] of [[c, sn, f.w / 2, 0.2], [-c, -sn, f.w / 2, 0.2], [-sn, c, f.h / 2, 0.14], [sn, -c, f.h / 2, 0.14]]) {
      const p = { x: f.x + ux * half, y: f.y + uy * half };
      const near = parts.some(([x1, y1, x2, y2]) => {
        const L2 = (x2 - x1) ** 2 + (y2 - y1) ** 2 || 1;
        const t = Math.max(0, Math.min(1, ((p.x - x1) * (x2 - x1) + (p.y - y1) * (y2 - y1)) / L2));
        return Math.hypot(p.x - x1 - t * (x2 - x1), p.y - y1 - t * (y2 - y1)) < 0.3;
      });
      if (near) {
        x -= ux * gap;
        y -= uy * gap;
      }
    }
    return x === f.x && y === f.y ? f : { ...f, x, y };
  };
  // (seats first: tucked in, their fronts go under the table's edge, as in the references)
  const seat = (f: Extract<Feature, { t: 'furniture' }>) => f.kind === 'chair' || f.kind === 'stool' || f.kind === 'bench';
  // (what lies about the rooms, under everything else)
  for (const f of livedIn(features, wallSets.flatMap((s) => s.walls))) items.push({ k: 'furniture', f, base: turnOf(f) });
  for (const f0 of [...furniture.filter(seat), ...furniture.filter((f) => !seat(f))]) {
    if (f0.kind === 'partition') continue;
    const f = offParts(f0);
    // (a bar's and a counter's pictures fade out at their left end, to run into a wall: that end goes to the wall, or under the piece before it)
    const flip = (f.kind === 'bar' || f.kind === 'counter') && nearWall(f, 1) < nearWall(f, -1) - 0.01;
    const gap = gaps(f0);
    items.push({ k: 'furniture', f, base: turnOf(f), gaps: gap && flip ? { ...gap, l: gap.r, r: gap.l } : gap, ...(flip ? { flip } : {}), ...(f.kind === 'counter' && run(f, flip ? 1 : -1) ? { join: true } : {}), ...(ROOM_TELLS.has(f.kind) ? roomOf(f) : {}) });
  }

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
  layers.push({ d: wallsD(walls), className: 'i-wall', when: 'plain' }, { d: wallsD(parts), className: 'i-partition', when: 'plain' });
  for (const set of wallSets) layers.push(...wallLayers(set.walls, set.mat));
  layers.push(...wallLayers(parts, 'part'), ...wallLayers(breasts, 'breast'));

  // Windows are built into the walls (doors are drawn live: they open and close): with textures a
  // timber frame through the wall's thickness, its sill and jambs, and the glass picture in it.
  let windows = '';
  let frames = '';
  for (const wi of by('window')) {
    windows += polyD(rect(wi.x, wi.y, wi.w, 0.2, wi.a));
    frames += polyD(rect(wi.x, wi.y, wi.w + 0.12, 0.42, wi.a));
    spots.push({ group: 'window', keys: ['window'], x: wi.x, y: wi.y, w: wi.w + 0.04, h: 0.3, a: wi.a, fit: true });
  }
  layers.push({ d: frames, className: 'i-window-frame', tex: 'wall:post', when: 'tex' });
  // Doors stand in frames of their own wall's timber or stone: a jamb at each side.
  const jambs = { 'wall:post': '', 'floor:flag': '' };
  for (const { d, mat } of doorways) {
    if (mat === 'cave') continue;
    const stone = mat === 'stone' || mat === 'dungeon';
    const [w, h] = [stone ? 0.2 : 0.14, WALL_T[mat] + 0.1];
    const along = { x: Math.cos(d.a), y: Math.sin(d.a) };
    for (const k of [-1, 1]) {
      const p = add(d, along, k * (d.w / 2 + w / 2 - 0.05));
      jambs[stone ? 'floor:flag' : 'wall:post'] += polyD(rect(p.x, p.y, w, h, d.a));
    }
  }
  for (const [tex, d] of Object.entries(jambs)) layers.push({ d, className: 'i-window-frame', tex, when: 'tex' });
  layers.push({ d: windows, className: 'i-window', art: 'window' });

  return { layers, items, spots };
}

/**
 * What a run of walls is built of, with textures: 'frame' the thick stone outside walls of an
 * inn with timber posts along them, 'inner' the thinner timber walls between rooms, 'part' the
 * low partitions between booths.
 */
export type WallMat = 'wood' | 'stone' | 'breast' | 'dungeon' | 'cave' | 'town' | 'low' | 'fence' | 'frame' | 'inner' | 'part';

/**
 * Buildings' walls by what they're made of: outside walls and those between rooms (map/settle.ts).
 */
function wallSetsOf(buildings: Building[]): { walls: number[][]; mat: WallMat }[] {
  const sets = new Map<WallMat, number[][]>();
  for (const b of buildings) {
    for (const w of b.walls ?? []) {
      const [x1, y1, x2, y2] = w;
      const L = Math.hypot(x2 - x1, y2 - y1);
      if (L < 0.01) continue;
      const m = { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
      const n = { x: -(y2 - y1) / L, y: (x2 - x1) / L };
      const inPlus = inBuilding(b, add(m, n, 0.35));
      const outer = !inPlus || !inBuilding(b, add(m, n, -0.35));
      const mat: WallMat = outer ? wallOf(b) : innerWallOf(b);
      const list = sets.get(mat) ?? [];
      // (outside walls run with the inside on their left (-n): the strip's inner face goes there)
      list.push(outer && inPlus ? [x2, y2, x1, y1] : w);
      sets.set(mat, list);
    }
  }
  return [...sets].map(([mat, walls]) => ({ walls, mat }));
}

/** What the wall a door stands in is built of: the wall in line with it that ends nearest. */
function wallAt(d: { x: number; y: number; a: number; w: number }, sets: { walls: number[][]; mat: WallMat }[]): WallMat {
  let best: WallMat = 'inner';
  let near = d.w / 2 + 0.4;
  for (const { walls, mat } of sets)
    for (const [x1, y1, x2, y2] of walls) {
      if (Math.abs(Math.sin(Math.atan2(y2 - y1, x2 - x1) - d.a)) > 0.1) continue;
      const r = Math.min(Math.hypot(x1 - d.x, y1 - d.y), Math.hypot(x2 - d.x, y2 - d.y));
      if (r < near) [near, best] = [r, mat];
    }
  return best;
}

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
  const roadDist = (p: Point) => Math.min(Infinity, ...roads.map((r) => distToPolyline(p, r.pts)));
  const best = new Map<Building, { door: OuterDoor; d: number }>();
  for (const o of out) {
    const d = roadDist(add(o, o.out, 1.5));
    const was = best.get(o.building);
    if (!was || d < was.d) best.set(o.building, { door: o, d });
  }
  for (const { door } of best.values()) door.front = true;
  return out;
}

/** Drifts of snow lying over the edges of fields, uneven, thinning inwards. */
function fieldDrifts(fields: Extract<Feature, { t: 'field' }>[], seed: number): Layer[] {
  const rng = makeRng(seed ^ 0xd21f);
  const d = ['', '', ''];
  for (const f of fields)
    f.poly.forEach((a, i) => {
      const b = f.poly[(i + 1) % f.poly.length];
      const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const [ux, uy] = [(b.x - a.x) / L, (b.y - a.y) / L];
      for (let t = 0; t < L; t += 0.9 + rng() * 1.8) {
        const [long, wide, turn] = [0.9 + rng() * 1.6, 0.35 + rng() * 0.9, (rng() - 0.5) * 0.7];
        const [c, s] = [ux * Math.cos(turn) - uy * Math.sin(turn), uy * Math.cos(turn) + ux * Math.sin(turn)];
        const ring = Array.from({ length: 6 }, () => 0.75 + rng() * 0.45);
        [1, 0.78, 0.55].forEach((k, n) => {
          d[n] += smoothBlob(ring.map((e, j) => {
            const [p, q] = [Math.cos((j / 6) * Math.PI * 2) * long * e * k, Math.sin((j / 6) * Math.PI * 2) * wide * e * k];
            return { x: a.x + ux * t + c * p - s * q, y: a.y + uy * t + s * p + c * q };
          }));
        });
      }
    });
  return d.map((path) => ({ d: path, className: 'v-field-drift', tex: 'ground:sand', coat: 'snowfield', when: 'tex' }));
}

/**
 * Makes outlines a little uneven: points every ~0.8 squares, each moved by a smooth noise of where
 * it is (so an edge two fields share moves the same way for both).
 */
function roughener(seed: number, amount = 0.14) {
  const nx = makeNoise(seed + 401);
  const ny = makeNoise(seed + 402);
  const move = (p: Point) => ({ x: p.x + (nx(p.x, p.y, 2.5) - 0.5) * 2 * amount, y: p.y + (ny(p.x, p.y, 2.5) - 0.5) * 2 * amount });
  return (poly: Point[]) => {
    const out: Point[] = [];
    poly.forEach((p, i) => {
      const q = poly[(i + 1) % poly.length];
      const k = Math.max(1, Math.round(Math.hypot(q.x - p.x, q.y - p.y) / 0.8));
      for (let j = 0; j < k; j++) out.push(move({ x: p.x + ((q.x - p.x) * j) / k, y: p.y + ((q.y - p.y) * j) / k }));
    });
    return out;
  };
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
    if (!o.front || (wallOf(o.building) === 'stone' && o.building.type !== 'smithy')) continue;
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
const WALL_T: Record<WallMat, number> = { wood: 0.3, stone: 0.4, breast: 0.4, dungeon: 0.5, cave: 0.3, town: 0.8, low: 0.35, fence: 0.16, frame: 0.34, inner: 0.2, part: 0.16 };
const WALL_TEX: Record<WallMat, string> = {
  wood: 'wall:wood', stone: 'wall:stone', breast: 'wall:stone', dungeon: 'wall:dungeon', cave: 'rock:cave', town: 'wall:town', low: 'wall:low', fence: 'wall:fence',
  frame: 'wall:frame', inner: 'wall:beam', part: 'wall:beam',
};
/**
 * Walls whose strip is laid whole (its courses across the wall, outline and all, as the pack's wall
 * pieces): each band starts its pattern at its inner edge.
 */
const LAID: Partial<Record<WallMat, true>> = { frame: true, inner: true, part: true };
/** Timber posts along a wall, about this far apart (besides its corners and joins). */
const POST_EVERY: Partial<Record<WallMat, number>> = { wood: 4 };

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
  const bands = new Map<string, string>();
  const posts = new Map<string, { x: number; y: number; a: number; dirs: number[] }>();
  for (const [x1, y1, x2, y2] of walls) {
    const L = Math.hypot(x2 - x1, y2 - y1);
    if (L < 0.01) continue;
    const u = { x: (x2 - x1) / L, y: (y2 - y1) / L };
    const n = { x: -u.y, y: u.x };
    const a0 = { x: x1 - (u.x * t) / 2, y: y1 - (u.y * t) / 2 };
    const a1 = { x: x2 + (u.x * t) / 2, y: y2 + (u.y * t) / 2 };
    const band = [add(a0, n, t / 2), add(a1, n, t / 2), add(a1, n, -t / 2), add(a0, n, -t / 2)];
    if (LAID[mat]) {
      // (a whole turn: the strip's top, its inner face, on the wall's left; the pattern from the
      // band's left edge, at the point of that line nearest the map's corner, so walls in line share it)
      const deg = ((Math.round((Math.atan2(u.y, u.x) * 180) / Math.PI) % 360) + 360) % 360;
      const r = (deg * Math.PI) / 180;
      const m = { x: -Math.sin(r), y: Math.cos(r) };
      const e = add({ x: x1, y: y1 }, n, -t / 2);
      const k = Math.round((e.x * m.x + e.y * m.y) * 100) / 100;
      const key = `${deg} ${k}`;
      bands.set(key, (bands.get(key) ?? '') + polyD(band));
    } else {
      const deg = ((Math.round((Math.atan2(u.y, u.x) * 180) / Math.PI) % 180) + 180) % 180;
      bands.set(`${deg}`, (bands.get(`${deg}`) ?? '') + polyD(band));
    }
    for (const p of [{ x: x1, y: y1 }, { x: x2, y: y2 }]) {
      const k = `${Math.round(p.x * 20)},${Math.round(p.y * 20)}`;
      const post = posts.get(k) ?? { ...p, a: Math.atan2(u.y, u.x), dirs: [] };
      post.dirs.push(Math.atan2(u.y, u.x));
      posts.set(k, post);
    }
    // (and along long walls, evenly)
    const every = POST_EVERY[mat];
    if (every && L > every * 1.4) {
      const n = Math.round(L / every);
      for (let i = 1; i < n; i++) {
        const p = add({ x: x1, y: y1 }, u, (L * i) / n);
        posts.set(`${Math.round(p.x * 20)},${Math.round(p.y * 20)}`, { ...p, a: Math.atan2(u.y, u.x), dirs: [Math.atan2(u.y, u.x), Math.atan2(u.y, u.x) + Math.PI / 2] });
      }
    }
  }
  const out: Layer[] = [{ d, className: `w-outline w-${mat}`, width: t + 0.1, when: 'tex' }];
  for (const [key, band] of bands) {
    const [deg, k] = key.split(' ').map(Number);
    const r = (deg * Math.PI) / 180;
    const org: [number, number] | undefined = k === undefined ? undefined : [-Math.sin(r) * k, Math.cos(r) * k];
    out.push({ d: band, className: `w-band w-${mat}`, tex: WALL_TEX[mat], rot: r, ...(org ? { org } : {}), when: 'tex' });
  }
  // Posts: timber walls, stone walls, fences and town walls (low walls and dungeons are one piece).
  if (mat === 'wood' || mat === 'stone' || mat === 'fence' || mat === 'town' || mat === 'frame' || mat === 'inner' || mat === 'part') {
    const side = mat === 'fence' ? 0.3 : mat === 'town' ? 1.1 : mat === 'frame' ? t + 0.06 : mat === 'part' ? 0.22 : mat === 'inner' ? 0.28 : t * 1.45;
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
function exitSpots(place: Place): Spot[] {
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
/**
 * The buildings whose roof is on (drawn and not lifted): their furniture is hidden under it.
 * Only buildings with a roof drawn count: a building's own map (and a ruin) has none, so what's
 * inside is always in sight, wherever the party stands.
 */
export function roofedOver(place: Place, drawing: Drawing, open: Set<string>) {
  const roofed = new Set(drawing.roofs?.map((r) => r.id));
  return place.features.filter((f): f is Extract<Feature, { t: 'building' }> => f.t === 'building' && !!f.id && roofed.has(f.id) && !open.has(f.id));
}

export function drawPlace(place: Place): Drawing {
  let drawing = cache.get(place);
  if (!drawing) {
    drawing = place.kind === 'village' || place.kind === 'wild' ? villageDrawing(place) : place.kind === 'blank' ? { layers: lowWalls(place), items: [], spots: [] } : insideDrawing(place);
    drawing = withExits(place, drawing);
    cache.set(place, drawing);
  }
  return drawing;
}
