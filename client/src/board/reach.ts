// How far someone reaches, painted on the ground: a line drawn round it with a brush, a thin wash
// of its colour inside. One family, told apart by how the line is made as much as by its colour:
//   'reach'  hand and blade: one full stroke
//   'shot'   bow and thrown weapon: a thinner stroke with short ticks that point outwards
//   'far'    their long range: loose dabs, no stroke
//   'magic'  a spell: two threads wound round each other ('charm': one stroke of their colour, round someone)
// (Where someone can walk is light without an edge, see field.ts: the two never look alike.)
// The line runs where the squares end that count, its corners cut round so that the middle of every
// square that counts lies inside.

import { Container, ImageSource, MeshSimple, Texture } from 'pixi.js';
import type { Box } from '../../../shared/grid.ts';
import type { Point } from '../../../shared/geometry.ts';

export type Stroke = 'reach' | 'shot' | 'far' | 'magic' | 'charm';

/** One range round a creature: its squares, and how many more it goes. */
export interface ReachSpec {
  /** The same one as before (moved, or seen from nearer) changes without fading. */
  id: string;
  stroke: Stroke;
  box: Box;
  squares: number;
  /** Squares behind a wall, and the walls that cut them off ("x,y"; only looked at close by). */
  behind: Set<string>;
  walls: number[][];
  /** The map: nothing is painted past its edge. */
  board: { w: number; h: number };
}

const CRIMSON = { deep: [168, 22, 34], warm: [222, 58, 52], pale: [255, 190, 160], wash: [186, 36, 40] };
const VIOLET = { deep: [92, 52, 206], warm: [136, 92, 250], pale: [232, 218, 255], wash: [112, 66, 236] };
const paints: Record<Stroke, typeof CRIMSON> = { reach: CRIMSON, shot: CRIMSON, far: CRIMSON, magic: VIOLET, charm: VIOLET };
/** The dark under a line: it shows on snow and sand as well as on cobbles. */
const INK = [28, 8, 12];

const smooth = (v: number, lo: number, hi: number) => {
  const k = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
  return k * k * (3 - 2 * k);
};
/** Numbers to paint with, always the same (a table: asked hundreds of thousands of times). */
const GRAIN = 64;
const grain = Float32Array.from({ length: GRAIN * GRAIN }, (_, k) => {
  const v = Math.sin(k * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
});
/** Even noise, 0 to 1; along x it comes round again after `turn` (at most GRAIN). */
function noise(x: number, y: number, turn = GRAIN): number {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [fx, fy] = [x - i, y - j];
  const [u, v] = [fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)];
  const [a, b] = [i % turn, (i + 1) % turn];
  const [p, q] = [(j % GRAIN) * GRAIN, ((j + 1) % GRAIN) * GRAIN];
  return (grain[p + a] * (1 - u) + grain[p + b] * u) * (1 - v) + (grain[q + a] * (1 - u) + grain[q + b] * u) * v;
}

/** A piece of each line, LONG times as long as it is wide; it comes round again. Top: outside. */
const LONG = 10;
const TALL = 36;
/** Ticks and dabs in one piece. */
const TICKS = 4;
/** One piece of a line as pixels: matt paint, dragged by the hairs of a brush, over a little dark. */
function linePixels(stroke: Stroke): { data: Uint8ClampedArray<ArrayBuffer>; w: number; h: number } {
  const [w, h] = [TALL * LONG, TALL];
  const data = new Uint8ClampedArray(w * h * 4);
  const { deep, warm, pale } = paints[stroke];
  for (let i = 0; i < w; i++) {
    const u = i / w;
    // (now and then the paint gets thin, and neither edge is even)
    const thin = noise(u * 5, 9, 5) * 0.55 + noise(u * 16, 5, 16) * 0.45;
    const ragged = (noise(u * 40, 3, 40) - 0.5) * 0.1 + (noise(u * 9, 17, 9) - 0.5) * 0.12;
    const other = (noise(u * 34, 23, 34) - 0.5) * 0.1 + (noise(u * 8, 31, 8) - 0.5) * 0.12;
    for (let j = 0; j < h; j++) {
      const v = (j + 0.5) / h;
      // (single hairs run far along the line)
      const hairs = noise(u * 7, v * 22, 7) * 0.6 + noise(u * 22, v * 40, 22) * 0.4;
      const band = (a: number, b: number, soft: number) => smooth(v, a + ragged - soft, a + ragged + soft) * (1 - smooth(v, b + other - soft, b + other + soft));
      let paint = 0;
      let light = 0;
      let ink = 0;
      if (stroke === 'magic') {
        for (const side of [1, -1]) {
          const wave = side * Math.sin(u * Math.PI * 2 * 3);
          const d = Math.abs(v - 0.5 - 0.23 * wave);
          // (the one on top hides the other where they cross)
          const over = 0.75 + 0.25 * side * Math.cos(u * Math.PI * 2 * 3);
          paint = Math.max(paint, (1 - smooth(d, 0.07, 0.13)) * (0.7 + 0.3 * over));
          light = Math.max(light, (1 - smooth(d, 0.02, 0.08)) * over * (0.5 + 0.5 * smooth(hairs, 0.3, 0.6)));
          ink = Math.max(ink, 1 - smooth(d, 0.08, 0.22));
        }
      } else {
        const tick = (u * TICKS) % 1;
        const [top, bottom] = stroke === 'reach' || stroke === 'charm' ? [0.22, 0.78] : stroke === 'shot' ? [0.56, 0.86] : [0.3, 0.72];
        // (a dab begins full and is lifted off)
        const dab = stroke === 'far' ? smooth(tick, 0.16, 0.22) * (1 - smooth(tick + (hairs - 0.5) * 0.3, 0.5, 0.8)) : 1;
        paint = band(top, bottom, 0.05) * dab;
        ink = band(top - 0.06, bottom + 0.1, 0.12) * dab;
        if (stroke === 'shot') {
          const t = Math.abs(tick - 0.5 + (v - 0.5) * 0.1) * (LONG / TICKS);
          const mark = (r: number) => (1 - smooth(t, r - 0.05, r + 0.05)) * smooth(v, 0.06, 0.2) * (1 - smooth(v, 0.6, 0.7));
          paint = Math.max(paint, mark(0.06 + 0.1 * v));
          ink = Math.max(ink, mark(0.2));
        }
        const dry = smooth(hairs, 0.2 + 0.22 * thin, 0.34 + 0.22 * thin);
        light = smooth(hairs, 0.5, 0.72) * smooth(v, 0.3, 0.6);
        paint *= 0.35 + 0.65 * dry;
      }
      const under = ink * 0.45;
      const a = paint + under * (1 - paint);
      const o = (j * w + i) * 4;
      for (let k = 0; k < 3; k++) {
        const body = deep[k] + (warm[k] - deep[k]) * smooth(hairs, 0.25, 0.6);
        data[o + k] = a ? ((body + (pale[k] - body) * light) * paint + INK[k] * under * (1 - paint)) / a : 0;
      }
      data[o + 3] = 255 * a;
    }
  }
  return { data, w, h };
}

const made = new Map<string, Texture>();
function lineTexture(stroke: Stroke): Texture {
  const have = made.get(stroke);
  if (have) return have;
  const { data, w, h } = linePixels(stroke);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')!.putImageData(new ImageData(data, w, h), 0, 0);
  const texture = new Texture({ source: new ImageSource({ resource: canvas, scaleMode: 'linear', addressMode: 'repeat' }) });
  made.set(stroke, texture);
  return texture;
}

/** The wash inside the line: strongest right behind it, next to nothing round the creature. */
function washTexture(stroke: Stroke): Texture {
  const key = `wash ${stroke}`;
  const have = made.get(key);
  if (have) return have;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 2;
  const ctx = canvas.getContext('2d')!;
  const fade = ctx.createLinearGradient(0, 0, 128, 0);
  const [most, least] = stroke === 'far' ? [0.12, 0] : [0.3, 0.03];
  for (let i = 0; i <= 8; i++) fade.addColorStop(i / 8, `rgba(${paints[stroke].wash.join(',')},${least + (most - least) * (1 - i / 8) ** 2})`);
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, 128, 2);
  const texture = new Texture({ source: new ImageSource({ resource: canvas, scaleMode: 'linear' }) });
  made.set(key, texture);
  return texture;
}

/** Mixes the paints while the map loads, one after the other, so the first tap doesn't wait for them. */
export function mixPaints(strokes: Stroke[] = ['shot', 'far', 'magic', 'charm']) {
  if (!strokes.length) return;
  lineTexture(strokes[0]);
  if (strokes[0] !== 'charm') washTexture(strokes[0]);
  setTimeout(() => mixPaints(strokes.slice(1)), 50);
}

/** A point of a line, and how full the brush is there (0: not drawn). */
type Drawn = Point & { full: number };

/** A line painted along these points, `wide` map units wide. */
function brushed(points: Drawn[], wide: number, stroke: Stroke, closed: boolean): MeshSimple | null {
  const n = points.length;
  if (n < 2) return null;
  const count = closed ? n + 1 : n;
  const at = (i: number) => points[closed ? (i + n) % n : Math.min(n - 1, Math.max(0, i))];
  const lengths = [0];
  for (let i = 1; i < count; i++) lengths.push(lengths[i - 1] + Math.hypot(at(i).x - at(i - 1).x, at(i).y - at(i - 1).y));
  const all = lengths[count - 1];
  // (a closed line ends where the pattern does)
  const pieces = closed ? Math.max(1, Math.round(all / (wide * LONG))) : all / (wide * LONG);
  const [vertices, uvs, indices] = [new Float32Array(count * 4), new Float32Array(count * 4), new Uint32Array((count - 1) * 6)];
  for (let i = 0; i < count; i++) {
    const [p, a, b] = [at(i), at(i - 1), at(i + 1)];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    // (out: to the left of the way the points go round)
    const [nx, ny] = [(b.y - a.y) / len, -(b.x - a.x) / len];
    const half = (wide / 2) * p.full;
    vertices.set([p.x + nx * half, p.y + ny * half, p.x - nx * half, p.y - ny * half], i * 4);
    uvs.set([(lengths[i] / all) * pieces, 0, (lengths[i] / all) * pieces, 1], i * 4);
    if (i) indices.set([i * 2 - 2, i * 2 - 1, i * 2, i * 2 - 1, i * 2 + 1, i * 2], i * 6 - 6);
  }
  return new MeshSimple({ texture: lineTexture(stroke), vertices, uvs, indices });
}

/** How round the corners are: the middle of the corner's own square stays well inside. */
const ROUND = 1.3;
/** A long edge is drawn in several swings of the brush, about this many squares each. */
const SWING = 6;

/** The edge of the squares that count, round and a little uneven, stopping at the walls. */
export function reachEdge({ box, squares, behind, walls, board }: Pick<ReachSpec, 'box' | 'squares' | 'behind' | 'walls' | 'board'>): Drawn[] {
  const [x0, y0, x1, y1] = [box.x0 - squares, box.y0 - squares, box.x1 + squares, box.y1 + squares];
  const r = Math.min(ROUND, (x1 - x0) / 2);
  const step = squares > 6 ? 0.3 : 0.12;
  const out: Drawn[] = [];
  // Clockwise from the top left: each side, then its corner.
  const corners = [[x1 - r, y0 + r, -90], [x1 - r, y1 - r, 0], [x0 + r, y1 - r, 90], [x0 + r, y0 + r, 180]];
  corners.forEach(([cx, cy, a], i) => {
    const [px, py] = corners[(i + 3) % 4];
    const [dx, dy] = [Math.cos((a * Math.PI) / 180) * r, Math.sin((a * Math.PI) / 180) * r];
    const side = Math.hypot(cx - px, cy - py);
    const n = Math.max(1, Math.round(side / step));
    for (let k = 0; k < n; k++) out.push({ x: px + dx + ((cx - px) * k) / n, y: py + dy + ((cy - py) * k) / n, full: 1 });
    const m = Math.ceil((r * Math.PI) / 2 / step);
    for (let k = 0; k < m; k++) {
      const b = ((a + (90 * k) / m) * Math.PI) / 180;
      out.push({ x: cx + Math.cos(b) * r, y: cy + Math.sin(b) * r, full: 1 });
    }
  });
  const [mx, my] = [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2];
  // (drawn by hand: it sways, never as far as the next square's middle; a long edge is made of
  // swings that bow outwards and thin out where one ends and the next begins)
  const long = squares > 3;
  const swings = Math.round((2 * (x1 - x0 + y1 - y0)) / SWING);
  for (const [i, p] of out.entries()) {
    const swing = Math.sin(Math.PI * (((i / out.length) * swings + 0.35 * noise((i / out.length) * GRAIN, 21)) % 1));
    const k = (long ? 0.4 * swing - 0.04 + (noise(p.x / 2.6 + 11, p.y / 2.6 + 7) - 0.5) * 0.12 : (noise(p.x / 2.6 + 11, p.y / 2.6 + 7) - 0.5) * 0.14) / Math.max(Math.abs(p.x - mx), Math.abs(p.y - my));
    p.x += (p.x - mx) * k;
    p.y += (p.y - my) * k;
    p.full *= (0.86 + 0.28 * noise(p.x * 0.9, p.y * 0.9 + 40)) * (long ? 0.3 + 0.85 * Math.min(1, swing * 2.2) : 1);
    if (behind.size) stopAtWall(p, mx, my, behind, walls);
    if (p.x < 0 || p.y < 0 || p.x > board.w || p.y > board.h) {
      p.x = Math.min(board.w, Math.max(0, p.x));
      p.y = Math.min(board.h, Math.max(0, p.y));
      p.full = 0;
    }
  }
  return out;
}

/** Pulls a point of the edge in to the wall between it and the creature, if what lies behind doesn't count. */
function stopAtWall(p: Drawn, mx: number, my: number, behind: Set<string>, walls: number[][]) {
  const [dx, dy] = [p.x - mx, p.y - my];
  const len = Math.hypot(dx, dy);
  let stop = Infinity;
  for (let d = 0.3; d < len - 0.05; d += 0.1)
    if (behind.has(`${Math.floor(mx + (dx * d) / len)},${Math.floor(my + (dy * d) / len)}`)) {
      stop = d;
      break;
    }
  if (stop === Infinity) return;
  let wall = Infinity;
  for (const [ax, ay, bx, by] of walls) {
    const [ex, ey] = [bx - ax, by - ay];
    const cross = dx * ey - dy * ex;
    if (Math.abs(cross) < 1e-9) continue;
    const t = ((ax - mx) * ey - (ay - my) * ex) / cross;
    const s = ((ax - mx) * dy - (ay - my) * dx) / cross;
    if (t > 0 && t < 1 && s >= 0 && s <= 1) wall = Math.min(wall, t * len);
  }
  if (wall < Infinity) stop = wall;
  p.x = mx + (dx * stop) / len;
  p.y = my + (dy * stop) / len;
  p.full = 0;
}

/** How wide a line is: in map units, but never too thin to see zoomed out. */
export const lineWidth = (stroke: Stroke, px: number) => Math.round(Math.max(...(stroke === 'reach' || stroke === 'charm' ? [0.24, 9 * px] : [0.3, 12 * px])) * 50) / 50;

/** One range, painted: the wash, then the line. */
export function paintReach(spec: ReachSpec, px: number): Container {
  const c = new Container();
  const edge = reachEdge(spec);
  const [mx, my] = [(spec.box.x0 + spec.box.x1) / 2, (spec.box.y0 + spec.box.y1) / 2];
  const n = edge.length;
  // (three rings of points: the edge, where the wash has nearly gone, the creature)
  const deep = Math.min(2.2, 0.5 + spec.squares * 0.45);
  const [vertices, uvs, indices] = [new Float32Array(n * 4 + 2), new Float32Array(n * 4 + 2), new Uint32Array(n * 9)];
  edge.forEach((p, i) => {
    const k = Math.min(0.95, deep / (Math.hypot(p.x - mx, p.y - my) || 1));
    vertices.set([p.x, p.y, p.x + (mx - p.x) * k, p.y + (my - p.y) * k], i * 4);
    uvs.set([0, 0.5, 0.98, 0.5], i * 4);
    const [a, b, m] = [i * 2, ((i + 1) % n) * 2, n * 2];
    indices.set([a, a + 1, b, a + 1, b + 1, b, a + 1, m, b + 1], i * 9);
  });
  vertices.set([mx, my], n * 4);
  uvs.set([1, 0.5], n * 4);
  c.addChild(new MeshSimple({ texture: washTexture(spec.stroke), vertices, uvs, indices }));
  // (the line in pieces, each thinning out where it meets a wall or the map's end)
  const wide = lineWidth(spec.stroke, px);
  const taper = Math.max(1, Math.round(0.35 / 0.12));
  const gap = edge.findIndex((p) => !p.full);
  const lines: Drawn[][] = [];
  if (gap < 0) lines.push(edge);
  else
    for (let i = 0, line: Drawn[] = []; i <= n; i++) {
      const p = edge[(gap + i) % n];
      if (p.full && i < n) line.push(p);
      else if (line.length) {
        line.forEach((q, k) => (q.full *= Math.min(1, (Math.min(k, line.length - 1 - k) + 0.3) / taper)));
        lines.push(line);
        line = [];
      }
    }
  for (const line of lines) {
    const mesh = brushed(line, wide, spec.stroke, gap < 0);
    if (mesh) c.addChild(mesh);
  }
  return c;
}

/** Someone who can be chosen: circled with the same brush, begun and ended at its own place. */
export function circled(at: Point, size: number, stroke: Stroke, px: number, turn: number): Container {
  const c = new Container();
  const wide = Math.max(lineWidth(stroke, px) * 0.72, 0.16);
  const r = size / 2 + wide * 0.25;
  const points: Drawn[] = [];
  const n = 44;
  for (let i = 0; i <= n; i++) {
    const k = i / n;
    // (a little more than once round, the end inside its beginning)
    const a = turn + k * Math.PI * 2.06;
    const d = r * (1.03 - 0.07 * k + 0.02 * Math.sin(a * 2 + turn));
    points.push({ x: at.x + Math.cos(a) * d, y: at.y + Math.sin(a) * d, full: Math.min(1, 0.25 + k * 7, (1 - k) * 5 + 0.08) });
  }
  const line = brushed(points, wide, stroke, false);
  if (line) c.addChild(line);
  return c;
}

/** Who goes for whom: a stroke from one to the other, thin where it begins. */
export function struckAt(from: Point, to: Point, strong: boolean, px: number): Container {
  const c = new Container();
  const len = Math.hypot(to.x - from.x, to.y - from.y);
  const [a, b] = [0.5, Math.max(0.6, len - 0.62)];
  const wide = lineWidth('reach', px) * (strong ? 1.5 : 1.1);
  const n = Math.max(6, Math.ceil(len / 0.3));
  const bend = Math.min(0.35, len * 0.06);
  const points: Drawn[] = [];
  for (let i = 0; i <= n; i++) {
    const k = i / n;
    const d = (a + (b - a) * k) / (len || 1);
    const off = (Math.sin(Math.PI * k) * bend) / (len || 1);
    points.push({ x: from.x + (to.x - from.x) * d + (to.y - from.y) * off, y: from.y + (to.y - from.y) * d - (to.x - from.x) * off, full: Math.min(0.25 + 0.95 * k, (1 - k) * n * 0.5 + 0.1) });
  }
  const line = brushed(points, wide, 'reach', false);
  if (line) c.addChild(line);
  return c;
}

/** Things that come and go gently, each known by its id (`still`: at once). */
export class Fading {
  readonly c = new Container();
  private items = new Map<string, { key: string; c: Container; goal: 0 | 1 }>();
  private last = 0;

  private still: () => boolean;

  constructor(still: () => boolean) {
    this.still = still;
  }

  update(want: { id: string; key: string; draw: () => Container }[]) {
    const keep = new Set(want.map((w) => w.id));
    for (const w of want) {
      let item = this.items.get(w.id);
      if (!item) {
        item = { key: '', c: new Container(), goal: 1 };
        // (some of it at once: a tap is answered by the very next picture)
        item.c.alpha = this.still() ? 1 : 0.3;
        this.items.set(w.id, item);
        this.c.addChild(item.c);
      }
      item.goal = 1;
      if (item.key === w.key) continue;
      item.key = w.key;
      for (const old of item.c.removeChildren()) old.destroy({ children: true });
      item.c.addChild(w.draw());
    }
    for (const [id, item] of this.items) if (!keep.has(id)) item.goal = 0;
    if (this.still()) this.tick(Infinity);
  }

  /** A step further; whether anything changed. */
  tick(now: number): boolean {
    const step = now === Infinity ? 1 : Math.min(0.5, this.last ? (now - this.last) / 200 : 0.08);
    let busy = false;
    for (const [id, item] of this.items) {
      const left = item.goal - item.c.alpha;
      if (Math.abs(left) > 0.001) {
        item.c.alpha += Math.sign(left) * Math.min(Math.abs(left), step);
        busy = true;
      }
      if (!item.goal && item.c.alpha <= 0) {
        item.c.destroy({ children: true });
        this.items.delete(id);
      }
    }
    this.last = busy ? now : 0;
    return busy;
  }

  clear() {
    for (const item of this.items.values()) item.c.destroy({ children: true });
    this.items.clear();
  }
}
