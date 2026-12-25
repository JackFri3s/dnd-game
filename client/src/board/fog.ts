// Fog of war as one picture over the place (drawn by PixiJS as a sprite): what the viewers can't
// see now is darkened; what nobody has seen yet is dark. Light, darkvision, walls, closed doors
// and windows all count (see shared/vision.ts). Painted with the 2D canvas whenever what is seen
// changes; the picture is stretched smoothly, so its edges are soft.

import type { Point } from '../../../shared/geometry.ts';
import type { Feature, Place } from '../../../shared/places.ts';
import { doorLine, inBuilding } from '../../../shared/places.ts';
import { partOutline } from '../../../shared/shapes.ts';
import type { RoomState } from '../../../shared/protocol.ts';
import { CELL, MAX_SIGHT, REGION, alwaysDark, exploredBit, exploredFrom, fromB64, fromUp, knownRoofs, lightsOf, lineOfSight, litAtNight, middle, near, roofedBuildings, seenRoofs, sightBlockers, visibility, type Sight, type Viewer } from '../../../shared/vision.ts';

type Building = Extract<Feature, { t: 'building' }>;
type Part = { x: number; y: number; w: number; h: number; a: number; round?: boolean };
type Ctx = CanvasRenderingContext2D;

export interface FogColours {
  unexplored: string;
  unexploredAlpha: number;
  remembered: string;
  rememberedAlpha: number;
  night: string;
  nightAlpha: number;
}

/** The fog picture and the box of the map it covers (map units). */
export interface FogPicture {
  canvas: HTMLCanvasElement;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Explored cells as a soft picture per region (see smoothCells), made once per change. */
const SMOOTH = 4;
/** Pixels per cell of the finished picture, cut sharp along the walls. */
const SHARP = 8;
/** How far a cell's softness spreads from its middle (map units). */
const SPREAD = 3.6;

/** The explored cells just around a region (the rows and columns that show in its picture), as text. */
function edges(rx: number, ry: number, isSet: (cx: number, cy: number) => boolean) {
  const x0 = rx * REGION;
  const y0 = ry * REGION;
  let out = '';
  for (let cy = y0 - 3; cy < y0 + REGION + 3; cy++)
    for (let cx = x0 - 3; cx < x0 + REGION + 3; cx++) {
      if (cx >= x0 && cx < x0 + REGION && cy >= y0 && cy < y0 + REGION) continue;
      out += isSet(cx, cy) ? '1' : '0';
    }
  return out;
}

/** The walls and doors round a region, as text to tell when they change, and those near each cell (worked out once). */
interface Walls {
  segs: number[][];
  text: string;
  near: Map<number, number[][]>;
}
const regionWalls = new WeakMap<Place, { all: number[][]; regions: Map<string, Walls> }>();
function wallsRound(place: Place, doors: RoomState['doors'], key: string, rx: number, ry: number): Walls {
  let known = regionWalls.get(place);
  if (!known) {
    // (every door as if closed: what was seen past one has cells of its own, and so opening a
    // door never makes these pictures again)
    const all = [...sightBlockers({ ...place, doors }, doors), ...place.features.flatMap((f) => (f.t === 'door' ? [doorLine(f)] : []))];
    regionWalls.set(place, (known = { all, regions: new Map() }));
  }
  let found = known.regions.get(key);
  if (!found) {
    const size = REGION * CELL;
    const segs = near(known.all, { x: (rx + 0.5) * size, y: (ry + 0.5) * size }, size / 2 + 8);
    known.regions.set(key, (found = { segs, text: segs.join('|'), near: new Map() }));
  }
  return found;
}

/** The pictures made lately, by region (see exploredPictures). */
const smoothed = new Map<string, { around: string; canvas: HTMLCanvasElement; views: Views }>();

/** What exploredPictures gave last, and for what. */
let lastPictures: { explored: Record<string, string> | undefined; place: Place; out: { x: number; y: number; canvas: HTMLCanvasElement }[] } | null = null;

export function exploredPictures(explored: Record<string, string> | undefined, place: Place, doors: RoomState['doors']): { x: number; y: number; canvas: HTMLCanvasElement }[] {
  if (lastPictures && lastPictures.explored === explored && lastPictures.place === place) return lastPictures.out;
  const decoded = new Map<string, Uint8Array>();
  for (const [key, data] of Object.entries(explored ?? {})) decoded.set(key, fromB64(data));
  const cellSet = (cx: number, cy: number) => {
    const bits = decoded.get(`${Math.floor(cx / REGION)},${Math.floor(cy / REGION)}`);
    const i = (((cy % REGION) + REGION) % REGION) * REGION + (((cx % REGION) + REGION) % REGION);
    return !!bits && exploredBit(bits, i);
  };
  const out: { x: number; y: number; canvas: HTMLCanvasElement }[] = [];
  if (smoothed.size > 600) smoothed.clear();
  for (const key of decoded.keys()) {
    const [rx, ry] = key.split(',').map(Number);
    // (a region's picture depends on it, the edges of its neighbours and the walls: made again only when one of them changed)
    const walls = wallsRound(place, doors, key, rx, ry);
    const around = `${explored![key]}|${edges(rx, ry, cellSet)}|${walls.text}`;
    const known = smoothed.get(key);
    if (known?.around === around) {
      out.push({ x: rx * REGION * CELL, y: ry * REGION * CELL, canvas: known.canvas });
      continue;
    }
    const made = regionPicture(rx * REGION, ry * REGION, cellSet, walls, known);
    smoothed.set(key, { around, ...made });
    out.push({ x: rx * REGION * CELL, y: ry * REGION * CELL, canvas: made.canvas });
  }
  lastPictures = { explored, place, out };
  return out;
}

/** What can be seen from a region's explored cells, kept so that a step only adds the new ones. */
interface Views {
  walls: string;
  ctx: Ctx;
  /** The looks drawn on it, by where they're from. */
  from: Set<string>;
  /** Cells just behind a wall of what was seen. */
  behind: Set<string>;
}

/**
 * One region's picture: its explored cells, softened, and cut to what can be seen from them, so
 * it never spreads past a wall (that would show there is something behind a secret door).
 */
function regionPicture(cx0: number, cy0: number, isSet: (cx: number, cy: number) => boolean, walls: Walls, last: { canvas: HTMLCanvasElement; views: Views } | undefined): { canvas: HTMLCanvasElement; views: Views } {
  const looks = new Map<string, { eye: Point; close: number[][]; cx: number; cy: number }>();
  for (let cy = cy0 - 2, n = 0; cy < cy0 + REGION + 2; cy++) {
    let row: number[][] | undefined;
    for (let cx = cx0 - 2; cx < cx0 + REGION + 2; cx++, n++) {
      if (!isSet(cx, cy)) continue;
      let close = walls.near.get(n);
      if (!close) {
        const m = middle(cx, cy);
        row ??= walls.segs.filter((s) => Math.max(s[1], s[3]) >= m.y - SPREAD && Math.min(s[1], s[3]) <= m.y + SPREAD);
        walls.near.set(n, (close = near(row, m, SPREAD)));
      }
      for (const eye of exploredFrom(cx, cy, close, isSet)) looks.set(`${eye.x},${eye.y}`, { eye, close, cx, cy });
    }
  }
  // (started over when the walls changed or something was forgotten)
  const views: Views = last?.views.walls === walls.text && [...last.views.from].every((k) => looks.has(k)) ? last.views : { walls: walls.text, ctx: regionCanvas(cx0, cy0), from: new Set(), behind: new Set() };
  const v = views.ctx;
  v.beginPath();
  for (const [key, { eye, close, cx, cy }] of looks) {
    if (views.from.has(key)) continue;
    views.from.add(key);
    if (!close.length) {
      v.rect(eye.x - SPREAD, eye.y - SPREAD, SPREAD * 2, SPREAD * 2);
      continue;
    }
    polyPath(v, visibility(eye, close, SPREAD));
    // Next to a wall the cell behind it counts as well: the room stays as clear up to its wall.
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        if (isSet(cx + dx, cy + dy)) continue;
        const to = middle(cx + dx, cy + dy);
        // (a little further than its middle, which may lie right on the wall)
        if (!lineOfSight(close, eye, { x: to.x + dx * 0.2, y: to.y + dy * 0.2 })) views.behind.add(`${cx + dx},${cy + dy}`);
      }
  }
  v.fill();

  const size = REGION * SMOOTH;
  const alpha = smoothCells(cx0, cy0, (cx, cy) => isSet(cx, cy) || views.behind.has(`${cx},${cy}`));
  const [sc, s] = scratch(4, size, size);
  const img = s.createImageData(size, size);
  for (let i = 0; i < size * size; i++) img.data[i * 4 + 3] = alpha[i];
  s.putImageData(img, 0, 0);
  const ctx = last?.canvas.getContext('2d') ?? regionCanvas(cx0, cy0);
  ctx.globalCompositeOperation = 'copy';
  ctx.drawImage(sc, cx0 * CELL, cy0 * CELL, REGION * CELL, REGION * CELL);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(v.canvas, cx0 * CELL, cy0 * CELL, REGION * CELL, REGION * CELL);
  return { canvas: ctx.canvas, views };
}

/** An empty canvas over one region, drawn on in map units. */
function regionCanvas(cx0: number, cy0: number): Ctx {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = REGION * SHARP;
  const ctx = canvas.getContext('2d')!;
  const px = SHARP / CELL;
  ctx.setTransform(px, 0, 0, px, -cx0 * SHARP, -cy0 * SHARP);
  return ctx;
}

/**
 * One region's explored cells as a soft picture (SMOOTH pixels per cell, 0-255): the cells are
 * blown up, with two cells of the neighbours around them, then box-blurred three times (close
 * to a gentle Gaussian blur, about half a cell wide).
 */
function smoothCells(cx0: number, cy0: number, isSet: (cx: number, cy: number) => boolean): Uint8ClampedArray {
  const PAD = 2;
  const n = (REGION + PAD * 2) * SMOOTH;
  let a = new Float32Array(n * n);
  for (let cy = -PAD; cy < REGION + PAD; cy++)
    for (let cx = -PAD; cx < REGION + PAD; cx++) {
      if (!isSet(cx0 + cx, cy0 + cy)) continue;
      for (let y = 0; y < SMOOTH; y++) {
        const row = ((cy + PAD) * SMOOTH + y) * n;
        a.fill(1, row + (cx + PAD) * SMOOTH, row + (cx + PAD + 1) * SMOOTH);
      }
    }
  const R = 2;
  let b = new Float32Array(n * n);
  for (let pass = 0; pass < 3; pass++)
    for (const step of [1, n]) {
      for (let line = 0; line < n; line++) {
        const start = step === 1 ? line * n : line;
        // (past the ends, the end's own value goes on)
        const first = a[start];
        const last = a[start + (n - 1) * step];
        let sum = first * R;
        for (let k = 0; k <= R; k++) sum += a[start + k * step];
        for (let k = 0, i = start; k < n; k++, i += step) {
          b[i] = sum / (2 * R + 1);
          sum += (k + R + 1 < n ? a[i + (R + 1) * step] : last) - (k >= R ? a[i - R * step] : first);
        }
      }
      [a, b] = [b, a];
    }
  const size = REGION * SMOOTH;
  const out = new Uint8ClampedArray(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) out[y * size + x] = Math.round(a[(y + PAD * SMOOTH) * n + x + PAD * SMOOTH] * 255);
  return out;
}

/** Where it's dark (before lights and darkvision): everywhere, or these building pieces. */
function darkShapes(place: Place, night: boolean): 'all' | Part[] {
  if (alwaysDark(place)) return 'all';
  if (!night) return [];
  // (As darkness() in shared/vision.ts: inns, temples and keeps keep their lamps lit.)
  if (place.kind === 'building') {
    const main = place.features.find((f): f is Building => f.t === 'building');
    return main && litAtNight(main) ? [] : 'all';
  }
  return place.features.flatMap((f) => (f.t === 'building' && !f.ruined && f.parts?.length && !litAtNight(f) ? f.parts : []));
}

function partPath(ctx: Ctx, p: Part, grow: number) {
  if (p.round) {
    ctx.moveTo(p.x + p.w / 2 + grow, p.y);
    ctx.arc(p.x, p.y, p.w / 2 + grow, 0, Math.PI * 2);
    return;
  }
  // (its rectangle grown a little, with its cut corners)
  const pts = partOutline({ ...p, w: p.w + grow * 2, h: p.h + grow * 2 });
  ctx.moveTo(pts[0].x, pts[0].y);
  for (const q of pts.slice(1)) ctx.lineTo(q.x, q.y);
  ctx.closePath();
}

function buildingPath(ctx: Ctx, b: Building) {
  if (!b.parts?.length) {
    polyPath(ctx, b.poly);
    return;
  }
  for (const p of b.parts) partPath(ctx, p, 0.1);
}

function polyPath(ctx: Ctx, poly: Point[]) {
  if (!poly.length) return;
  ctx.moveTo(poly[0].x, poly[0].y);
  for (const p of poly.slice(1)) ctx.lineTo(p.x, p.y);
  ctx.closePath();
}

function circlePath(ctx: Ctx, x: number, y: number, r: number) {
  ctx.moveTo(x + r, y);
  ctx.arc(x, y, r, 0, Math.PI * 2);
}

const canvases: HTMLCanvasElement[] = [];
function scratch(i: number, w: number, h: number): [HTMLCanvasElement, Ctx] {
  let c = canvases[i];
  if (!c) c = canvases[i] = document.createElement('canvas');
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  const ctx = c.getContext('2d')!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, w, h);
  return [c, ctx];
}

/** What can be seen now where it isn't light everywhere: opaque where seen, by day or moon, darkvision and lights. */
function litNow(
  W: number,
  H: number,
  frame: (ctx: Ctx) => void,
  box: { x: number; y: number; w: number; h: number },
  sight: { sight: Sight; viewers: Viewer[] },
  dark: 'all' | Part[],
  lights: { x: number; y: number; r: number; poly: Point[] }[],
  open: Building[],
): HTMLCanvasElement {
  const range = sight.sight.range;
  const [vc, v] = scratch(0, W, H);
  const [ac, a] = scratch(1, W, H);
  sight.viewers.forEach((viewer, i) => {
    const poly = sight.sight.polys[i];
    if (!poly) return;
    // Lit by the day (or moon): the range (or everywhere), less the dark buildings.
    a.setTransform(1, 0, 0, 1, 0, 0);
    a.globalCompositeOperation = 'source-over';
    a.clearRect(0, 0, W, H);
    if (dark !== 'all') {
      frame(a);
      a.fillStyle = '#000';
      a.beginPath();
      if (range === null) a.rect(box.x, box.y, box.w, box.h);
      else {
        circlePath(a, viewer.x, viewer.y, range);
        // (inside a building the weather and the moonlight don't limit sight)
        for (const b of open) if (inBuilding(b, viewer)) buildingPath(a, b);
      }
      a.fill('nonzero');
      if (dark.length) {
        a.globalCompositeOperation = 'destination-out';
        a.beginPath();
        for (const p of dark) partPath(a, p, 0);
        a.fill();
        a.globalCompositeOperation = 'source-over';
      }
    }
    v.save();
    frame(v);
    v.beginPath();
    polyPath(v, poly);
    v.clip();
    v.setTransform(1, 0, 0, 1, 0, 0);
    v.drawImage(ac, 0, 0);
    frame(v);
    v.fillStyle = '#000';
    v.beginPath();
    if (viewer.darkvision > 0) circlePath(v, viewer.x, viewer.y, viewer.darkvision / 5);
    circlePath(v, viewer.x, viewer.y, 1.5);
    v.fill();
    for (const l of lights) {
      v.save();
      v.beginPath();
      polyPath(v, l.poly);
      v.clip();
      v.beginPath();
      circlePath(v, l.x, l.y, l.r);
      v.fill();
      v.restore();
    }
    v.restore();
  });
  return vc;
}

/** What each fog picture was painted from: its text, and the map and explored pictures themselves. */
const paintedFrom = new WeakMap<FogPicture, { place: Place; explored: unknown; text: string }>();

/**
 * Paints the fog for a place on the canvas of `last` (null: a new one). `explored` from
 * exploredPictures. Returns `last` itself when it would come out the same (a door opened that
 * nobody can see), and null when there is nothing to fog.
 */
export function paintFog(
  last: FogPicture | null,
  state: RoomState,
  sight: { sight: Sight; viewers: Viewer[] },
  explored: { x: number; y: number; canvas: HTMLCanvasElement }[],
  colours: FogColours,
): FogPicture | null {
  const place = state.place;
  if (!place) return null;
  const night = state.settings.time === 'night';
  const dark = darkShapes(place, night);
  const party = state.tokens.filter((t) => t.kind === 'player');
  const all = roofedBuildings(place);
  const isOpen = (b: Building) => party.some((t) => inBuilding(b, t));
  const roofs = all.filter((b) => !isOpen(b));
  const open = all.filter(isOpen);
  const seen = seenRoofs(roofs, sight.sight, sight.viewers);
  const known = knownRoofs(roofs, state.explored);
  const range = sight.sight.range;
  // By day in clear weather all in view is seen (eyes reach no further): the lights add nothing.
  const allLit = dark !== 'all' && !dark.length && (range === null || range >= MAX_SIGHT);
  const segs = allLit ? [] : sightBlockers({ ...place, doors: state.doors }, state.doors);
  const lights = allLit
    ? []
    : lightsOf(place, state.tokens)
        .filter((l) => sight.viewers.some((v) => Math.hypot(l.x - v.x, l.y - v.y) < 60 + l.r))
        .map((l) => ({ ...l, poly: visibility(l, l.up ? fromUp(segs) : segs, l.r) }));
  const ids = (list: Building[]) => list.map((b) => all.indexOf(b));
  const text = JSON.stringify([sight.sight.polys, range, sight.viewers, lights, ids(open), ids(seen), ids(known), night, colours]);
  const was = last && paintedFrom.get(last);
  if (was && was.place === place && was.explored === explored && was.text === text) return last;

  const box = { x: -10, y: -10, w: place.size.w + 20, h: place.size.h + 20 };
  // Pixels a unit: enough for soft, round edges (the picture is stretched smoothly); at most 1536
  // pixels across, so painting it and handing it to the graphics card stays quick on phones.
  const px = Math.max(2, Math.min(8, 1536 / Math.max(box.w, box.h)));
  const W = Math.ceil(box.w * px);
  const H = Math.ceil(box.h * px);
  const frame = (ctx: Ctx) => ctx.setTransform(px, 0, 0, px, -box.x * px, -box.y * px);

  // Everything is drawn straight onto the picture where it can be: each full-size picture laid over
  // another costs a phone several milliseconds.
  /** Takes what these pieces cover out of a picture, or lays them on it. */
  const fill = (ctx: Ctx, op: GlobalCompositeOperation, draw: () => void) => {
    frame(ctx);
    ctx.globalCompositeOperation = op;
    ctx.beginPath();
    draw();
    ctx.fill();
  };
  // V: what can be seen now, taken out of a picture.
  const lit = allLit ? null : litNow(W, H, frame, box, sight, dark, lights, open);
  const takeSeen = (ctx: Ctx) => {
    ctx.fillStyle = '#000';
    if (lit) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'destination-out';
      ctx.drawImage(lit, 0, 0);
    } else for (const poly of sight.sight.polys) fill(ctx, 'destination-out', () => polyPath(ctx, poly));
    if (seen.length) fill(ctx, 'destination-out', () => seen.forEach((b) => buildingPath(ctx, b)));
  };
  /** The whole picture in one colour. */
  const flood = (ctx: Ctx, colour: string, alpha: number, op: GlobalCompositeOperation) => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = op;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = colour;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  };

  // Dark where unknown: all of it, less what is known (seen before, or the land outdoors as far
  // as one can see) and what is seen now.
  const canvas = last?.canvas ?? document.createElement('canvas');
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  const f = canvas.getContext('2d')!;
  flood(f, colours.unexplored, colours.unexploredAlpha, 'copy');
  f.fillStyle = '#000';
  if (range !== null) {
    fill(f, 'destination-out', () => sight.viewers.forEach((v) => circlePath(f, v.x, v.y, range)));
    if (open.length) {
      // (the insides of the houses they are in are only known where they looked: dark again)
      const houses = () => open.forEach((b) => buildingPath(f, b));
      fill(f, 'destination-out', houses);
      f.fillStyle = colours.unexplored;
      f.globalAlpha = colours.unexploredAlpha;
      fill(f, 'lighter', houses);
      f.globalAlpha = 1;
      f.fillStyle = '#000';
    }
  }
  if (known.length) fill(f, 'destination-out', () => known.forEach((b) => buildingPath(f, b)));
  frame(f);
  f.globalCompositeOperation = 'destination-out';
  for (const im of explored) f.drawImage(im.canvas, im.x, im.y, REGION * CELL, REGION * CELL);
  takeSeen(f);

  // Under it, dimmed where not seen now; and the night's blue over all.
  const [rc, r] = scratch(2, W, H);
  flood(r, colours.remembered, colours.rememberedAlpha, 'copy');
  takeSeen(r);
  f.setTransform(1, 0, 0, 1, 0, 0);
  f.globalCompositeOperation = 'destination-over';
  f.drawImage(rc, 0, 0);
  if (night && colours.nightAlpha > 0) flood(f, colours.night, colours.nightAlpha, 'source-over');
  const picture = { canvas, x: box.x, y: box.y, w: box.w, h: box.h };
  paintedFrom.set(picture, { place, explored, text });
  return picture;
}
