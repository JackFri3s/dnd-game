// What of a place can move, worked out once from the place itself: which parts of the map are
// leaves in the wind and which are running water (one small picture that says how much, read by
// wind.ts), and where things live: chimneys, lamps, fires, chickens, the birds' ground.

import type { Point } from '../../../../shared/geometry.ts';
import type { Feature, Place } from '../../../../shared/places.ts';
import { alwaysDark } from '../../../../shared/vision.ts';
import { makeRng } from '../../../../shared/random.ts';
import { distToPolyline, pointInPoly, rect, segmentIntersection } from '../../../../shared/shapes.ts';
import { hashKey, placeSalt } from '../../../../shared/art.ts';
import { spriteFor, thingBox, type LoadedArt } from '../../art.ts';
import { flamesIn, lampPosts } from '../light.ts';
import { drawPlace } from '../../map/art.ts';
import { drawnAt, pictureOf, sizeOf } from '../../map/clutter.ts';
import { rampartLayers } from '../../map/rampart.ts';
import { climateOf } from '../../map/climate.ts';
import { houseLook, partShape, partsOf } from '../../map/houses.ts';
import { groundOf } from '../../map/textured.ts';

type Building = Extract<Feature, { t: 'building' }>;
type Furniture = Extract<Feature, { t: 'furniture' }>;
type Tree = Point & { r: number };

/** A picture out of the art, cut and turned as the map draws it. */
export interface Cut {
  url: string;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  /** Its size on the map (squares). */
  w: number;
  h: number;
}
export interface Hen extends Point {
  a: number;
  pic: Cut;
  /** Where it can walk to: nothing stands between any two of them. */
  spots: Point[];
  /** Under a roof: only seen when one looks in. */
  inside?: boolean;
}
/** Someone standing about, busy where they stand. */
export interface Villager extends Point {
  a: number;
  pic: Cut;
  /** What names them when they are brought to life (FogLayer `folkGone`). */
  key: string;
  inside?: boolean;
  /** The anvil a smith works at. */
  anvil?: Point;
}
/** A fire or a candle indoors. */
export interface Flame extends Point {
  kind: 'hearth' | 'forge' | 'candle';
  inside?: boolean;
}

export interface Alive {
  /** The moving parts: r how much leaves move, g water, b and a which way it flows (128: not at all). */
  parts: { data: Uint8Array; w: number; h: number };
  size: { w: number; h: number };
  chimneys: (Point & { house: Building; busy: number })[];
  lamps: Point[];
  trees: Tree[];
  hens: Hen[];
  cats: Hen[];
  folk: Villager[];
  flames: Flame[];
  /** Snow or sand blows along the ground there. */
  drift: 'snow' | 'desert' | null;
  /** Open ground where birds come down, and the crowns they come from. */
  birds: { ground: Point; from: Tree; to: Tree }[];
  /** Where fireflies fly: by the water and at the edge of the trees. */
  dusk: Point[];
  stream: boolean;
}

/** Pictures of leaves a pixel (six to the square is plenty: wind is soft). */
const RES = 6;
/** What bends in the wind, by the key of its picture (the rest of the trees stand still). */
const BEND: Record<string, number> = { tree: 1, 'tree-small': 1, 'tree-pine': 0.6, 'tree-palm': 1.1, 'tree-fey': 1, 'tree-dead': 0 };

/** Chance of its own for a spot of the map, the same on every screen. */
const rngFor = (seed: number, x: number, y: number) => makeRng(hashKey(placeSalt(x, y), seed));

const made = new WeakMap<Place, Alive>();

/** A figure's picture as the map draws it, or null (no art for it: it stays in the map). */
export function cutFigure(place: Place, art: LoadedArt, f: Furniture): Cut | null {
  const at = drawnAt(f);
  const { key, v } = pictureOf(f);
  const n = spriteFor(art, [key], place.seed, placeSalt(at.x, at.y), v, at);
  if (n === null) return null;
  const [sp, k] = [art.index.sprites[n], art.k];
  const box = thingBox(key, sp, f.w, f.h);
  return { url: art.urls[sp.a], sx: sp.x * k, sy: sp.y * k, sw: sp.w * k, sh: sp.h * k, w: box.w * sizeOf(f), h: box.h * sizeOf(f) };
}

/** What lives in this place, or null: villages, open land and the insides of buildings (never underground). */
export function aliveOf(place: Place, art: LoadedArt): Alive | null {
  if (alwaysDark(place)) return null;
  let alive = made.get(place);
  if (!alive) made.set(place, (alive = make(place, art)));
  return alive;
}

function make(place: Place, art: LoadedArt): Alive {
  const { w: W, h: H } = place.size;
  const climate = climateOf(place);
  const indoors = place.kind === 'building';
  const buildings = place.features.filter((f): f is Building => f.t === 'building');
  const furniture = place.features.filter((f): f is Furniture => f.t === 'furniture');
  const roofed = (p: Point) => !indoors && buildings.some((b) => partsOf(b).some((q) => pointInPoly(p, partShape(q))));
  const cut = (f: Furniture) => cutFigure(place, art, f);
  // Flames indoors, and whoever stands about.
  const flames: Flame[] = [
    ...furniture.flatMap((f): Flame[] => (f.kind === 'hearth' || f.kind === 'forge' ? [{ x: f.x, y: f.y, kind: f.kind, inside: roofed(f) }] : [])),
    ...flamesIn(place.features).map((f): Flame => ({ x: f.x, y: f.y, kind: 'candle', inside: roofed(f) })),
  ];
  const anvils = furniture.filter((f) => f.kind === 'anvil');
  const folk = furniture.flatMap((f): Villager[] => {
    const pic = f.kind === 'townsfolk' ? cut(f) : null;
    if (!pic) return [];
    const anvil = anvils.find((o) => Math.hypot(o.x - f.x, o.y - f.y) < 2.2);
    return [{ x: f.x, y: f.y, a: f.a, pic, key: `${f.x},${f.y}`, inside: roofed(f), ...(anvil ? { anvil: { x: anvil.x, y: anvil.y } } : {}) }];
  });
  const spots = indoors ? [] : drawPlace(place).spots;
  const trees = spots.flatMap((s) => {
    const bend = BEND[s.keys.find((k) => k in BEND) ?? ''];
    return s.group === 'tree' && bend ? [{ x: s.x, y: s.y, r: s.w / 2, bend, spot: s }] : [];
  });
  const ground = groundOf(place);
  const stream = ground?.stream ?? null;
  const [w, h] = [Math.ceil(W * RES), Math.ceil(H * RES)];
  const sheet = () => {
    const c = document.createElement('canvas');
    [c.width, c.height] = [w, h];
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.setTransform(RES, 0, 0, RES, 0, 0);
    return g;
  };
  const path = (g: CanvasRenderingContext2D, poly: Point[]) => {
    g.beginPath();
    for (const p of poly) g.lineTo(p.x, p.y);
    g.closePath();
  };

  // The leaves: the crown's own shape as its picture has it, most at its top (its middle).
  const leaves = sheet();
  leaves.fillRect(0, 0, W, H);
  leaves.globalCompositeOperation = 'lighten';
  const crown = document.createElement('canvas').getContext('2d')!;
  for (const t of trees) {
    const n = spriteFor(art, t.spot.keys, place.seed, placeSalt(t.x, t.y), t.spot.v);
    if (n === null) continue;
    const [sp, k] = [art.index.sprites[n], art.k];
    const [wide, high] = [t.spot.w, t.spot.fit && sp.w ? (t.spot.w * sp.h) / sp.w : t.spot.h];
    const most = 255 * t.bend * Math.min(1, 0.45 + t.r * 0.22);
    const side = Math.ceil(Math.hypot(wide, high) * RES);
    crown.canvas.width = crown.canvas.height = side;
    crown.translate(side / 2, side / 2);
    crown.rotate(t.spot.a);
    crown.drawImage(art.images[sp.a], sp.x * k, sp.y * k, sp.w * k, sp.h * k, (-wide / 2) * RES, (-high / 2) * RES, wide * RES, high * RES);
    crown.setTransform(1, 0, 0, 1, 0, 0);
    crown.globalCompositeOperation = 'source-in';
    const fade = crown.createRadialGradient(side / 2, side / 2, 0, side / 2, side / 2, t.r * RES);
    for (const [at, q] of [[0, 1], [0.55, 0.85], [1, 0.6]]) fade.addColorStop(at, `rgb(${Math.round(most * q)},0,0)`);
    crown.fillStyle = fade;
    crown.fillRect(0, 0, side, side);
    leaves.drawImage(crown.canvas, t.x - side / RES / 2, t.y - side / RES / 2, side / RES, side / RES);
  }
  // (what stands above the leaves stays where it is: a roof doesn't sway)
  leaves.globalCompositeOperation = 'source-over';
  leaves.fillStyle = leaves.strokeStyle = '#000';
  leaves.lineJoin = 'round';
  leaves.lineWidth = 0.5;
  for (const b of buildings)
    for (const p of partsOf(b)) {
      path(leaves, p.round ? rect(p.x, p.y, p.w, p.w, 0) : partShape(p));
      leaves.fill();
      leaves.stroke();
    }
  // (nor do fences, walls, or a washing line and the ground under it)
  const line = (pts: Point[], wide: number) => {
    leaves.lineWidth = wide;
    leaves.beginPath();
    for (const p of pts) leaves.lineTo(p.x, p.y);
    leaves.stroke();
  };
  for (const s of place.walls) line([{ x: s[0], y: s[1] }, { x: s[2], y: s[3] }], 0.7);
  for (const f of place.features) {
    if (f.t === 'fence') line(f.pts, 0.7);
    if (f.t === 'rampart') for (const run of f.lines) line(run, f.thick + 0.2);
    if (f.t === 'furniture' && f.kind === 'clothes line') {
      leaves.beginPath();
      leaves.ellipse(f.x, f.y, f.w / 2 + 0.2, f.h / 2 + 0.2, f.a, 0, 7);
      leaves.fill();
    }
  }

  // Flags move as the leaves do, and ripple (a mark of their own: see wind.ts).
  const cloth = sheet();
  cloth.fillStyle = '#fff';
  const ramparts = place.features.filter((f): f is Extract<Feature, { t: 'rampart' }> => f.t === 'rampart');
  const hung = rampartLayers(ramparts, place).spots.filter((s) => s.keys[0] === 'wall-flag');
  for (const c of hung) {
    cloth.beginPath();
    cloth.ellipse(c.x, c.y, c.w / 2, c.w / 2, c.a, 0, 7);
    cloth.fill();
  }

  // The way the water runs: a broad stroke along it, its colour the direction.
  const flow = stream ? sheet() : null;
  if (flow) {
    flow.fillStyle = 'rgb(128,128,0)';
    flow.fillRect(0, 0, W, H);
    flow.lineCap = 'round';
    for (const f of place.features)
      if (f.t === 'water')
        for (let i = 1; i < f.pts.length; i++) {
          const [a, b] = [f.pts[i - 1], f.pts[i]];
          const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
          flow.strokeStyle = `rgb(${Math.round(128 + (120 * (b.x - a.x)) / d)},${Math.round(128 + (120 * (b.y - a.y)) / d)},0)`;
          flow.lineWidth = f.w * 1.8 + 2;
          flow.beginPath();
          flow.moveTo(a.x, a.y);
          flow.lineTo(b.x, b.y);
          flow.stroke();
        }
  }
  // (what lies in the water or over it: bridges, stones, reeds)
  const over = stream ? sheet() : null;
  if (over && stream) {
    over.lineCap = 'butt';
    over.strokeStyle = over.fillStyle = '#f00';
    for (const f of place.features)
      if (f.t === 'bridge') {
        over.lineWidth = f.w + 0.7;
        over.beginPath();
        over.moveTo(f.a.x, f.a.y);
        over.lineTo(f.b.x, f.b.y);
        over.stroke();
      }
    for (const s of stream.decor) {
      if (s.group.includes('foam') || s.keys[0] === 'foam') continue;
      over.beginPath();
      over.ellipse(s.x, s.y, s.w * 0.42, s.h * 0.42, s.a, 0, 7);
      over.fill();
    }
  }
  const leaf = leaves.getImageData(0, 0, w, h).data;
  const rag = hung.length ? cloth.getImageData(0, 0, w, h).data : null;
  const way = flow?.getImageData(0, 0, w, h).data;
  const dry = over?.getImageData(0, 0, w, h).data;
  const data = new Uint8Array(w * h * 4);
  for (let i = 0, k = 0; i < w * h; i++, k += 4) {
    data[k] = leaf[k];
    data[k + 2] = data[k + 3] = 128;
    if (stream && way) {
      data[k + 2] = way[k];
      data[k + 3] = way[k + 1];
    }
    if (rag && rag[k] > 127) [data[k], data[k + 2]] = [255, 255];
    if (!stream) continue;
    const water = stream.at(((i % w) + 0.5) / RES, (Math.floor(i / w) + 0.5) / RES).water;
    if (water > 0) data[k + 1] = 255 * water * (1 - (dry?.[k] ?? 0) / 255);
  }

  const chimneys = buildings.flatMap((b) => {
    const look = houseLook(b, place.seed, climate);
    return look.smoke && !b.ruined ? look.chimneys.map((c) => ({ x: c.x, y: c.y, house: b, busy: b.type === 'smithy' || b.type === 'inn' ? 1.3 : 0.8 + 0.4 * rngFor(place.seed, c.x, c.y)() })) : [];
  });
  const things = place.features.flatMap((f) => (f.t === 'furniture' || f.t === 'stall' ? [{ x: f.x, y: f.y, r: 'w' in f ? Math.max(f.w, f.h) / 2 : 1 }] : []));
  const walls = [...place.walls.map((s) => [{ x: s[0], y: s[1] }, { x: s[2], y: s[3] }] as const), ...place.features.flatMap((f) => (f.t === 'fence' ? f.pts.slice(1).map((p, i) => [f.pts[i], p] as const) : []))];
  const open = (p: Point, room: number) =>
    p.x > 1 && p.y > 1 && p.x < W - 1 && p.y < H - 1 &&
    !buildings.some((b) => partsOf(b).some((q) => pointInPoly(p, rect(q.x, q.y, q.w + 2 * room, q.h + 2 * room, q.a)))) &&
    !things.some((t) => Math.hypot(t.x - p.x, t.y - p.y) < t.r + room) &&
    !trees.some((t) => Math.hypot(t.x - p.x, t.y - p.y) < t.r * 0.5) &&
    !(stream && stream.at(p.x, p.y).water > 0);
  const clear = (a: Point, b: Point) => !walls.some(([c, d]) => segmentIntersection(a, b, c, d));

  const beasts = (kind: 'chicken' | 'cat') =>
    furniture.flatMap((f): Hen[] => {
      const pic = f.kind === kind ? cut(f) : null;
      if (!pic) return [];
      const inside = indoors || roofed(f);
      const rng = rngFor(place.seed, f.x, f.y);
      const spots: Point[] = [{ x: f.x, y: f.y }];
      // (one that is indoors stays put)
      for (let i = 0; i < 40 && spots.length < 6 && !inside; i++) {
        const [a, d] = [rng() * 6.28, 0.5 + rng() * 1.7];
        const p = { x: f.x + Math.cos(a) * d, y: f.y + Math.sin(a) * d };
        // (its own box is among the things: only the others are in its way)
        if (open(p, 0.12) && spots.every((q) => clear(p, q))) spots.push(p);
      }
      return [{ x: f.x, y: f.y, a: f.a, spots, pic, inside: !indoors && inside }];
    });
  const hens = beasts('chicken');
  const cats = beasts('cat');
  const drift = climate === 'snow' || climate === 'desert' ? climate : null;
  // (indoors nothing of the outdoors moves: no wind, smoke, birds or fireflies)
  if (indoors) return { parts: { data: new Uint8Array(4), w: 1, h: 1 }, size: { w: W, h: H }, chimneys: [], lamps: [], trees: [], hens, cats, folk, flames, drift, birds: [], dusk: [], stream: false };

  const rng = rngFor(place.seed, 3, 5);
  const leafy = trees.filter((t) => t.r > 1.2 && t.bend > 0.5);
  const birds: Alive['birds'] = [];
  const square = place.features.find((f) => f.t === 'square');
  for (let i = 0; i < 400 && birds.length < 8 && leafy.length > 2; i++) {
    const p = { x: rng() * W, y: rng() * H };
    if (i < 60 && square?.t === 'square') {
      const c = square.poly[Math.floor(rng() * square.poly.length)];
      const o = square.poly[Math.floor(rng() * square.poly.length)];
      [p.x, p.y] = [(c.x + o.x) / 2, (c.y + o.y) / 2];
    }
    if (!open(p, 1.1) || birds.some((b) => Math.hypot(b.ground.x - p.x, b.ground.y - p.y) < 14)) continue;
    const near = leafy.filter((t) => Math.hypot(t.x - p.x, t.y - p.y) > 6 && Math.hypot(t.x - p.x, t.y - p.y) < 24);
    if (near.length > 1) birds.push({ ground: p, from: near[Math.floor(rng() * near.length)], to: near[Math.floor(rng() * near.length)] });
  }

  const lamps = lampPosts(place);
  // (no fireflies in snow or sand, and none in a lamp's light)
  const dusk: Point[] = [];
  const waters = place.features.flatMap((f) => (f.t === 'water' ? [f] : []));
  if (!climate || climate === 'green')
    for (let i = 0; i < 9000 && dusk.length < 520; i++) {
      const p = { x: rng() * W, y: rng() * H };
      const byWater = waters.some((f) => distToPolyline(p, f.pts) < f.w / 2 + 2.2);
      const byTree = trees.some((t) => Math.abs(Math.hypot(t.x - p.x, t.y - p.y) - t.r) < 1.1);
      if ((byWater || (byTree && rng() < 0.5 && open(p, 0.2))) && !lamps.some((l) => Math.hypot(l.x - p.x, l.y - p.y) < 5)) dusk.push(p);
    }
  return { parts: { data, w, h }, size: { w: W, h: H }, chimneys, lamps, trees: leafy, hens, cats, folk, flames, drift, birds, dusk, stream: !!stream };
}
