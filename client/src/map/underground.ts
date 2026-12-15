// How caves and dungeons are drawn round their floors: black rock all round with a soft glow
// where it meets the floor, a dark rim inside the walls, loose stones along rough rock, mine
// rails, and walls (thick dressed stone round built rooms, a thin dark edge round bare rock).
// The floors, puddles, furniture and the rest are drawn as for any inside (map/art.ts).

import type { Point } from '../../../shared/geometry.ts';
import type { Feature, Place } from '../../../shared/places.ts';
import { makeRng } from '../../../shared/random.ts';
import { wallLayers, type Layer, type Spot } from './art.ts';

const n2 = (v: number) => Math.round(v * 100) / 100;
const P = (p: Point) => `${n2(p.x)},${n2(p.y)}`;
const polyD = (pts: Point[]) => (pts.length ? `M${pts.map(P).join('L')}Z` : '');

/** The loops of an SVG path made of M…L…Z (cave and dungeon floors). */
export function loopsOf(d: string): Point[][] {
  return d
    .split('M')
    .filter(Boolean)
    .map((part) =>
      part
        .replace(/Z/g, '')
        .split('L')
        .map((xy) => {
          const [x, y] = xy.split(',').map(Number);
          return { x, y };
        })
        .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)),
    )
    .filter((l) => l.length >= 3);
}

/** A wall of a built room: along a grid line, between whole numbers. */
const isBuilt = (x1: number, y1: number, x2: number, y2: number) => [x1, y1, x2, y2].every((v) => Math.abs(v - Math.round(v)) < 0.001) && (x1 === x2 || y1 === y2);

export interface UndergroundLayers {
  /** Under the floors: the glow of the rock round them. */
  under: Layer[];
  /** Just over the floors: the dark rim, loose stones, rails. */
  floor: Layer[];
  /** Over the puddles: sewage running in its channels. */
  over: Layer[];
  /** On top: the walls. */
  walls: Layer[];
  /** Loose stones and pebbles on the floors (with the art; group 'clutter'). */
  spots: Spot[];
}

export function undergroundLayers(place: Place): UndergroundLayers {
  const rng = makeRng(place.seed ^ 0x7a11);
  const cells = place.features.filter((f): f is Extract<Feature, { t: 'cells' }> => f.t === 'cells');
  // The first floor drawn is the outline of the whole place (built rooms are drawn over it).
  const outline = cells[0]?.d ?? '';
  const { w, h } = place.size;
  const all = polyD([{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }]);
  const under: Layer[] = [
    { d: outline, className: 'u-glow u-glow-1', width: 3.4, when: 'plain' },
    { d: outline, className: 'u-glow u-glow-2', width: 2.1, when: 'plain' },
    { d: outline, className: 'u-glow u-glow-3', width: 1.0, when: 'plain' },
    // With the art: solid rock all round, in shadow, a little lighter close to the floors.
    { d: all, className: 'u-rock', tex: place.kind === 'cave' ? 'rock:cave' : 'rock:dungeon', when: 'tex' },
    { d: all, className: 'u-rock-dim', when: 'tex' },
    { d: outline, className: 'u-rock-near', width: 1.6, when: 'tex' },
  ];
  // Loose stones and grit along bare rock walls (not along dressed stone).
  let stones = '';
  let grit = '';
  for (const loop of loopsOf(outline)) {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      if (isBuilt(a.x, a.y, b.x, b.y)) continue;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 0.01) continue;
      const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
      const inward = { x: -u.y, y: u.x };
      for (let t = rng() * 0.3; t < len; t += 0.22 + rng() * 0.3) {
        const k = rng();
        const off = 0.08 + k * k * 0.7;
        const c = { x: a.x + u.x * t + inward.x * off, y: a.y + u.y * t + inward.y * off };
        const s = (0.06 + rng() * 0.13) * (1 - k * 0.5);
        const rot = rng() * Math.PI;
        const pts = [0, 1, 2, 3, 4].map((j) => ({ x: c.x + Math.cos(rot + j * 1.26) * s * (0.7 + rng() * 0.5), y: c.y + Math.sin(rot + j * 1.26) * s * (0.7 + rng() * 0.5) }));
        if (s > 0.1) stones += polyD(pts);
        else grit += polyD(pts);
      }
    }
  }
  const floor: Layer[] = [
    ...floorTexture(place, loopsOf(outline), cells, rng),
    { d: outline, className: 'u-rim u-rim-1', width: 1.3 },
    { d: outline, className: 'u-rim u-rim-2', width: 0.55 },
    { d: grit, className: 'u-grit' },
    { d: stones, className: 'u-stones' },
  ];
  // Mine rails: sleepers across, two iron rails along.
  let sleepers = '';
  let rails = '';
  for (const f of place.features) {
    if (f.t !== 'rail' || f.pts.length < 2) continue;
    for (const side of [-0.28, 0.28]) {
      const pts = f.pts.map((p, i) => {
        const a = f.pts[Math.max(0, i - 1)];
        const b = f.pts[Math.min(f.pts.length - 1, i + 1)];
        const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        return { x: p.x - ((b.y - a.y) / l) * side, y: p.y + ((b.x - a.x) / l) * side };
      });
      rails += `M${pts.map(P).join('L')}`;
    }
    for (let i = 0; i < f.pts.length - 1; i++) {
      const a = f.pts[i];
      const b = f.pts[i + 1];
      const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const u = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
      for (let t = 0.25; t < l; t += 0.5) {
        const c = { x: a.x + u.x * t, y: a.y + u.y * t };
        sleepers += polyD([
          { x: c.x - u.y * 0.45 - u.x * 0.09, y: c.y + u.x * 0.45 - u.y * 0.09 },
          { x: c.x - u.y * 0.45 + u.x * 0.09, y: c.y + u.x * 0.45 + u.y * 0.09 },
          { x: c.x + u.y * 0.45 + u.x * 0.09, y: c.y - u.x * 0.45 + u.y * 0.09 },
          { x: c.x + u.y * 0.45 - u.x * 0.09, y: c.y - u.x * 0.45 - u.y * 0.09 },
        ]);
      }
    }
  }
  if (rails) floor.push({ d: sleepers, className: 'u-sleepers' }, { d: rails, className: 'u-rails-shadow', width: 0.16 }, { d: rails, className: 'u-rails', width: 0.09 });
  // Walls: dressed stone round built rooms, a thin dark edge round bare rock. With the art, the
  // built walls are blocks of stone (the packs' wall), with a soft shadow on the floor below.
  let built = '';
  let rough = '';
  const builtSegs: number[][] = [];
  for (const [x1, y1, x2, y2] of place.walls) {
    const seg = `M${n2(x1)},${n2(y1)}L${n2(x2)},${n2(y2)}`;
    if (isBuilt(x1, y1, x2, y2)) {
      built += seg;
      builtSegs.push([x1, y1, x2, y2]);
    } else rough += seg;
  }
  const walls: Layer[] = [
    { d: rough, className: 'u-wall-rough', width: 0.14 },
    { d: built, className: 'u-wall-dark', width: 0.62, when: 'plain' },
    { d: built, className: 'u-wall-stone', width: 0.44, when: 'plain' },
    { d: built, className: 'u-wall-shade', width: 1.7, when: 'tex' },
    { d: built, className: 'u-wall-shade', width: 1.0, when: 'tex' },
    ...wallLayers(builtSegs, 'dungeon'),
  ];
  // Loose stones and pebbles: along the walls, a few out on the floors.
  const spots: Spot[] = [];
  for (const loop of loopsOf(outline)) {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 0.01) continue;
      const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
      const inward = { x: -u.y, y: u.x };
      for (let t = rng() * 0.8; t < len && spots.length < 900; t += 0.7 + rng() * 0.9) {
        const k = rng();
        if (rng() > 0.45) continue;
        const off = 0.35 + k * k * 2.6;
        const p = { x: a.x + u.x * t + inward.x * off, y: a.y + u.y * t + inward.y * off };
        const key = rng() < 0.55 ? 'rubble-small' : 'pebbles';
        spots.push({ group: 'clutter', keys: [key, 'pebbles'], x: p.x, y: p.y, w: (key === 'pebbles' ? 0.55 : 0.32) + rng() * 0.2 * (1 - k), h: 0.5, a: rng() * Math.PI * 2, fit: true });
      }
    }
  }
  return { under, floor, over: sewageFlow(place, rng), walls, spots };
}

/** Which squares have their centre inside the loops (even-odd, row by row). */
function insideSquares(loops: Point[][], W: number, H: number) {
  const mask = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const cy = y + 0.5;
    const xs: number[] = [];
    for (const l of loops)
      for (let i = 0; i < l.length; i++) {
        const a = l[i];
        const b = l[(i + 1) % l.length];
        if (a.y > cy === b.y > cy) continue;
        xs.push(a.x + ((cy - a.y) / (b.y - a.y)) * (b.x - a.x));
      }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2)
      for (let x = Math.max(0, Math.ceil(xs[k] - 0.5)); x < W && x + 0.5 <= xs[k + 1]; x++) mask[y * W + x] = 1;
  }
  return mask;
}

/** A rough round blob. */
function blobD(rng: () => number, c: Point, r: number, n = 9) {
  const a0 = rng() * Math.PI * 2;
  return polyD(Array.from({ length: n }, (_, i) => {
    const a = a0 + (i / n) * Math.PI * 2;
    const k = r * (0.72 + rng() * 0.4);
    return { x: c.x + Math.cos(a) * k, y: c.y + Math.sin(a) * k };
  }));
}

/**
 * The floor's look in the painted map: lighter and darker patches, stains, cracks, gravel by the
 * walls, paths worn smooth between the ways in and the rooms, and dressed stone laid in tiles in
 * built rooms. (With the art's textures the floor pictures have all this already.)
 */
function floorTexture(place: Place, loops: Point[][], cells: Extract<Feature, { t: 'cells' }>[], rng: () => number): Layer[] {
  const W = Math.ceil(place.size.w);
  const H = Math.ceil(place.size.h);
  const floor = insideSquares(loops, W, H);
  const builtLoops = cells.filter((c) => c.material && !['cave', 'earth', 'wood'].includes(c.material)).flatMap((c) => loopsOf(c.d));
  const built = builtLoops.length ? insideSquares(builtLoops, W, H) : new Uint8Array(W * H);
  // How far each floor square is from the rock (in squares, diagonals counting one).
  const far = new Int16Array(W * H).fill(-1);
  const q: number[] = [];
  for (let i = 0; i < W * H; i++) if (!floor[i]) (far[i] = 0), q.push(i);
  for (let h = 0; h < q.length; h++) {
    const x = q[h] % W;
    const y = Math.floor(q[h] / W);
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H || far[ny * W + nx] >= 0) continue;
        far[ny * W + nx] = far[q[h]] + 1;
        q.push(ny * W + nx);
      }
  }
  const squares: number[] = [];
  for (let i = 0; i < W * H; i++) if (floor[i] && far[i] > 0) squares.push(i);
  if (!squares.length) return [];
  const pick = () => squares[Math.floor(rng() * squares.length)];
  const centre = (i: number, j = 0) => ({ x: (i % W) + 0.5 + (rng() - 0.5) * j, y: Math.floor(i / W) + 0.5 + (rng() - 0.5) * j });
  let dark = '';
  let light = '';
  let stains = '';
  let cracks = '';
  let gravel = '';
  for (let k = 0; k < squares.length / 4; k++) {
    const i = pick();
    if (far[i] < 2) continue;
    const r = Math.min(0.8 + rng() * 1.8, far[i] - 0.75);
    if (rng() < 0.55) dark += blobD(rng, centre(i, 0.6), r, 11);
    else light += blobD(rng, centre(i, 0.6), r, 11);
  }
  for (let k = 0; k < squares.length / 30; k++) {
    const i = pick();
    stains += blobD(rng, centre(i, 0.5), Math.min(0.25 + rng() * 0.4, far[i] - 0.6), 8);
  }
  for (let k = 0; k < squares.length / 16; k++) {
    const i = pick();
    if (far[i] < 2) continue;
    let p = centre(i, 0.8);
    let a = rng() * Math.PI * 2;
    let d = `M${P(p)}`;
    for (let s = 0, n = 2 + Math.floor(rng() * 3); s < n; s++) {
      a += (rng() - 0.5) * 1.4;
      const l = 0.18 + rng() * 0.25;
      p = { x: p.x + Math.cos(a) * l, y: p.y + Math.sin(a) * l };
      d += `L${P(p)}`;
      // Now and then a little branch.
      if (rng() < 0.3) d += `l${n2(Math.cos(a + 1) * 0.15)},${n2(Math.sin(a + 1) * 0.15)}M${P(p)}`;
    }
    cracks += d;
  }
  for (const i of squares) {
    if (far[i] !== 1 || built[i]) continue;
    for (let k = 0, n = Math.floor(rng() * 4); k < n; k++) {
      const c = centre(i, 0.9);
      const s = 0.03 + rng() * 0.05;
      gravel += `M${n2(c.x - s)},${n2(c.y)}L${n2(c.x)},${n2(c.y - s)}L${n2(c.x + s)},${n2(c.y)}L${n2(c.x)},${n2(c.y + s)}Z`;
    }
  }
  // Dressed stone: tiles half a square across, every other row moved along by a quarter.
  let tiles = '';
  let tileDark = '';
  let tileLight = '';
  for (let i = 0; i < W * H; i++) {
    if (!built[i] || !floor[i]) continue;
    const x = i % W;
    const y = Math.floor(i / W);
    for (const h of [0, 0.5]) {
      const off = (y * 2 + h * 2) % 2 ? 0.25 : 0;
      tiles += `M${x},${y + h}h1M${x + off},${y + h}v0.5M${x + off + 0.5},${y + h}v0.5`;
      const t = rng();
      if (t < 0.22) {
        const piece = `M${n2(x + off + 0.04)},${n2(y + h + 0.04)}h0.42v0.42h-0.42Z`;
        if (t < 0.13) tileDark += piece;
        else tileLight += piece;
      }
    }
  }
  // Paths worn into the floor: from the way in to each way out and each room.
  const blocked = new Set<string>();
  for (const [x1, y1, x2, y2] of place.walls) {
    if (!isBuilt(x1, y1, x2, y2)) continue;
    if (y1 === y2) for (let x = Math.min(x1, x2); x < Math.max(x1, x2); x++) blocked.add(`h${Math.round(x)},${Math.round(y1)}`);
    else for (let y = Math.min(y1, y2); y < Math.max(y1, y2); y++) blocked.add(`v${Math.round(x1)},${Math.round(y)}`);
  }
  const from = new Int32Array(W * H).fill(-2);
  const s0 = Math.floor(place.start.y) * W + Math.floor(place.start.x);
  let worn = '';
  if (s0 >= 0 && s0 < W * H && floor[s0]) {
    from[s0] = -1;
    const todo = [s0];
    for (let h = 0; h < todo.length; h++) {
      const x = todo[h] % W;
      const y = Math.floor(todo[h] / W);
      const steps: [number, number, string][] = [[1, 0, `v${x + 1},${y}`], [-1, 0, `v${x},${y}`], [0, 1, `h${x},${y + 1}`], [0, -1, `h${x},${y}`]];
      for (const [dx, dy, edge] of steps) {
        const nx = x + dx;
        const ny = y + dy;
        const n = ny * W + nx;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H || !floor[n] || from[n] !== -2 || blocked.has(edge)) continue;
        from[n] = todo[h];
        todo.push(n);
      }
    }
    const goals = [...place.entrances, ...place.features.filter((f): f is Extract<Feature, { t: 'label' }> => f.t === 'label')];
    for (const g of goals) {
      let i = Math.floor(g.y) * W + Math.floor(g.x);
      if (i < 0 || i >= W * H || from[i] === -2) continue;
      let pts: Point[] = [];
      while (i >= 0) {
        pts.push(centre(i, 0.35));
        i = from[i];
      }
      if (pts.length < 3) continue;
      for (let k = 0; k < 2; k++)
        pts = [pts[0], ...pts.slice(0, -1).flatMap((a, j) => {
          const b = pts[j + 1];
          return [{ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 }, { x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 }];
        }), pts[pts.length - 1]];
      worn += `M${pts.map(P).join('L')}`;
    }
  }
  return [
    { d: dark, className: 'u-mottle u-mottle-dark' },
    { d: light, className: 'u-mottle u-mottle-light', when: 'plain' },
    { d: worn, className: 'u-worn', width: 1.6, when: 'plain' },
    { d: tileDark, className: 'u-tile-dark', when: 'plain' },
    { d: tileLight, className: 'u-tile-light', when: 'plain' },
    { d: tiles, className: 'u-tiles', width: 0.035, when: 'plain' },
    { d: stains, className: 'u-stain' },
    { d: cracks, className: 'u-crack', width: 0.04, when: 'plain' },
    { d: gravel, className: 'u-grit' },
  ];
}

/** Sewage running along its channels: streaks of scum drifting along the long way. */
function sewageFlow(place: Place, rng: () => number): Layer[] {
  let flow = '';
  for (const f of place.features) {
    if (f.t !== 'puddle' || f.kind !== 'sewage' || f.poly.length !== 4) continue;
    const xs = f.poly.map((p) => p.x);
    const ys = f.poly.map((p) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const along = x1 - x0 >= y1 - y0;
    const [a0, a1, b0, b1] = along ? [x0, x1, y0, y1] : [y0, y1, x0, x1];
    for (const k of [0.28, 0.5, 0.72]) {
      const b = b0 + (b1 - b0) * k + (rng() - 0.5) * 0.08;
      for (let a = a0 + rng() * 0.6; a < a1 - 0.3; ) {
        const l = Math.min(0.35 + rng() * 0.8, a1 - 0.15 - a);
        const w = (rng() - 0.5) * 0.08;
        flow += along ? `M${n2(a)},${n2(b)}q${n2(l / 2)},${n2(w)} ${n2(l)},0` : `M${n2(b)},${n2(a)}q${n2(w)},${n2(l / 2)} 0,${n2(l)}`;
        a += l + 0.3 + rng() * 0.8;
      }
    }
  }
  return flow ? [{ d: flow, className: 'u-flow', width: 0.05 }] : [];
}
