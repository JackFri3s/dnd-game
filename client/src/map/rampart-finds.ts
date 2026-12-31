// What makes one stretch of a stone wall unlike the next: what each tower is used for, and
// something to come across every ten to fifteen squares of the walk. What a town has follows from
// the sort of place it is (shared/rampart.ts, wallTemper). All of it leaves the way along the walk
// free, and is only for the eye: the rules see the same wall under it.

import type { Point } from '../../../shared/geometry.ts';
import type { Temper } from '../../../shared/rampart.ts';
import { rect } from '../../../shared/shapes.ts';
import type { Layer } from './art.ts';
import { roofGeometry } from './houses.ts';
import type { Builder, Pass } from './rampart.ts';
import { LIGHT, circleD, lineD, polyD, smoothBlob } from './svg.ts';

/** A frame laid on the map: a point `along` a direction and `across` it (more than 0: inwards). */
export type At = (along: number, across: number) => Point;
export const frame = (o: Point, a: number): At => {
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return (t, q) => ({ x: o.x + c * t - s * q, y: o.y + s * t + c * q });
};
export const box = (at: At, t0: number, t1: number, q0: number, q1: number) => [at(t0, q0), at(t1, q0), at(t1, q1), at(t0, q1)];

/** A roof over part of a wall: lifted while someone stands under it (`poly`). */
export interface WallRoof {
  id: string;
  poly: Point[];
  layers: Layer[];
  /** What is inside instead: a guard room under the walk, shown while someone on the ground is in it. */
  inside?: boolean;
}

/** The colours of a town's cloth (as the flags of the art: blue, green, red, gold) and of the device on it. */
export const CLOTH: [cloth: string, device: string][] = [
  ['#1f3450', '#b9ae8c'],
  ['#27462b', '#bfae72'],
  ['#692119', '#bd9b4c'],
  ['#8d6826', '#2b1e15'],
];

/** A town's device, about one unit across, its middle at 0, 0. */
const DEVICES: ((p: At) => string)[] = [
  // (a tower)
  (p) => polyD([p(-0.3, 0.4), p(-0.3, -0.1), p(-0.4, -0.1), p(-0.4, -0.42), p(-0.24, -0.42), p(-0.24, -0.28), p(-0.08, -0.28), p(-0.08, -0.42), p(0.08, -0.42), p(0.08, -0.28), p(0.24, -0.28), p(0.24, -0.42), p(0.4, -0.42), p(0.4, -0.1), p(0.3, -0.1), p(0.3, 0.4), p(0.1, 0.4), p(0.1, 0.12), p(-0.1, 0.12), p(-0.1, 0.4)]),
  // (a sun)
  (p) => polyD(Array.from({ length: 16 }, (_, i) => p(Math.cos((i * Math.PI) / 8) * (i % 2 ? 0.22 : 0.45), Math.sin((i * Math.PI) / 8) * (i % 2 ? 0.22 : 0.45)))),
  // (two chevrons)
  (p) => [-0.3, 0.08].map((y) => polyD([p(-0.42, y + 0.28), p(0, y), p(0.42, y + 0.28), p(0.42, y + 0.46), p(0, y + 0.18), p(-0.42, y + 0.46)])).join(''),
  // (a cross)
  (p) => polyD([p(-0.11, -0.45), p(0.11, -0.45), p(0.11, -0.11), p(0.42, -0.11), p(0.42, 0.11), p(0.11, 0.11), p(0.11, 0.45), p(-0.11, 0.45), p(-0.11, 0.11), p(-0.42, 0.11), p(-0.42, -0.11), p(-0.11, -0.11)]),
  // (a crescent)
  (p) => polyD([...[-2.2, -1.4, -0.7, 0, 0.7, 1.4, 2.2].map((a) => p(-Math.cos(a) * 0.42, Math.sin(a) * 0.42)), ...[1.7, 0.9, 0, -0.9, -1.7].map((a) => p(0.1 - Math.cos(a) * 0.3, Math.sin(a) * 0.3))]),
  // (a tree)
  (p) => polyD([p(-0.06, 0.45), p(-0.06, 0.2), p(-0.36, 0.2), p(-0.2, -0.02), p(-0.28, -0.02), p(-0.13, -0.22), p(-0.2, -0.22), p(0, -0.46), p(0.2, -0.22), p(0.13, -0.22), p(0.28, -0.02), p(0.2, -0.02), p(0.36, 0.2), p(0.06, 0.2), p(0.06, 0.45)]),
];
export const DEVICE_COUNT = DEVICES.length;

/** A long banner hung over an edge, from `q0` to `q1` (the end that hangs free). */
export function banner(b: Builder, at: At, a: number, t: number, q0: number, q1: number, w = 0.95) {
  const o = b.over;
  const s = Math.sign(q1 - q0);
  const L = Math.abs(q1 - q0);
  const wave = b.span(-0.05, 0.05);
  const p: At = (x, y) => at(t + x * w + wave * (y / L) * 2, q0 + s * y);
  const cloth = [p(-0.5, 0), p(0.5, 0), p(0.49, L * 0.5), p(0.5, L), p(0, L - 0.28), p(-0.5, L), p(-0.47, L * 0.5)];
  o.put('fall', polyD(cloth.map((q) => ({ x: q.x + 0.12, y: q.y + 0.1 }))));
  o.put('cloth', polyD(cloth));
  o.put('device', DEVICES[b.device](frame(p(0, L * 0.45), a + (s < 0 ? Math.PI : 0))));
  o.put('hem', lineD(p(-0.4, 0.06), p(-0.39, L - 0.1)) + lineD(p(0.4, 0.06), p(0.4, L - 0.1)));
  for (const [x, k] of [[-0.22, 0.14], [0.16, 0.18], [0.36, 0.1]]) o.put('fold', polyD([p(x, 0), p(x + k, 0), p(x + k * 0.6, L - 0.2)]));
  o.put('fold', polyD([p(-0.5, 0), p(0.5, 0), p(0.5, 0.16), p(-0.5, 0.16)]));
  b.set(o, 'poles', ['wall-log'], at(t, q0), w + 0.3, 0.14, a);
}

/** A roof of tiles or shingles on posts, over part of the wall. */
function roof(b: Builder, c: Point, a: number, w: number, h: number, kind: 'hip' | 'gable' | 'lean', look: Builder['tiles']) {
  const g = roofGeometry({ ...c, w, h, a, roof: kind });
  const outline = polyD(rect(c.x, c.y, w, h, a));
  const cap = look === 'thatch' ? 'thatch' : 'wood';
  const layers: Layer[] = [{ d: outline, className: 'v-rp-roof-under', width: 0.7 }];
  let eaves = '';
  for (const f of g.facets) {
    const deg = Math.round((Math.atan2(f.dir.y, f.dir.x) * 180) / Math.PI - 90);
    layers.push({ d: polyD(f.poly), className: `v-roof-tex v-roof-${look}`, tex: `roof:${look}`, rot: (deg * Math.PI) / 180 });
    // (snow lying on it, slid off along the eaves)
    if (b.snow) layers.push({ d: polyD(f.poly), className: 'v-rp-snow v-rp-snow-roof', tex: 'ground:sand', coat: 'snowfield' });
    const k = f.dir.x * LIGHT.x + f.dir.y * LIGHT.y;
    if (b.snow && k <= 0) layers.push({ d: polyD(f.poly), className: 'v-roof-sun', fill: `rgba(52,68,104,${(0.2 - k * 0.32).toFixed(2)})` });
    else layers.push({ d: polyD(f.poly), className: 'v-roof-sun', fill: k > 0 ? `rgba(255,206,140,${(k * 0.12).toFixed(2)})` : `rgba(18,12,20,${(0.06 - k * 0.42).toFixed(2)})` });
    eaves += lineD(...f.eave);
  }
  const ridges = g.ridge.map(([p, q]) => lineD(p, q)).join('');
  const gables = g.gables.map(([p, q]) => lineD(p, q)).join('');
  layers.push(
    { d: eaves, className: 'v-rp-eave', width: 0.5 },
    { d: eaves, className: 'v-rp-eave', width: 0.2 },
    ...(b.snow ? [{ d: ridges, className: 'v-rp-snow-ridge' }] : [{ d: ridges, className: `v-ridge-dark v-cap-${cap}` }, { d: ridges, className: `v-ridge-cap v-cap-${cap}` }]),
    { d: gables, className: 'v-barge-dark' },
    { d: gables, className: 'v-barge' },
    { d: outline, className: 'v-building-outline' },
  );
  b.roofs.push({ id: `${b.tag}-roof${b.roofs.length}`, poly: rect(c.x, c.y, w, h, a), layers: layers.filter((l) => l.d) });
}

/** A low tiled roof on posts, for what must stay dry. */
export const shelter = (b: Builder, c: Point, a: number, w: number, h: number) => roof(b, c, a, w, h, 'gable', b.tiles);

/** Boards laid side by side: `turn` a quarter turn when they run across the frame. */
function boards(b: Builder, p: Pass, at: At, a: number, t0: number, t1: number, q0: number, q1: number, across = true) {
  const quad = box(at, t0, t1, q0, q1);
  p.put('under', polyD(quad));
  p.lay('boards', across ? a + Math.PI / 2 : a, polyD(quad));
  p.put('aged', polyD(quad));
  const [from, to] = across ? [t0, t1] : [q0, q1];
  for (let v = from + b.span(0.25, 0.4); v < to - 0.12; v += b.span(0.28, 0.42)) p.put('gaps', across ? lineD(at(v, q0), at(v + b.span(-0.02, 0.02), q1)) : lineD(at(t0, v), at(t1, v)));
}

/** A few crows sitting about. */
function crows(b: Builder, at: At, t: number, q: number, n: number) {
  for (let i = 0; i < n; i++) {
    const p = at(t + b.span(-2.2, 2.2), q + b.span(-0.1, 0.12));
    b.set(b.over, 'birds', ['monster:raven'], p, 0.26, 0, b.span(0, 6), { fit: true, v: 1 });
    b.top.put('lime', circleD(p.x + b.span(-0.3, 0.3), p.y + b.span(-0.3, 0.3), b.span(0.03, 0.06)));
  }
}

// ---------------------------------------------------------------------------
// Towers
// ---------------------------------------------------------------------------

/** What a tower is used for. */
export type TowerUse = 'ballista' | 'roof' | 'half-roof' | 'signal' | 'bell' | 'pigeons' | 'bunk' | 'stores' | 'arms' | 'broken';

export const TOWER_USES: Record<Temper, TowerUse[]> = {
  kept: ['roof', 'ballista', 'bell', 'half-roof', 'signal', 'pigeons', 'arms', 'stores'],
  patched: ['broken', 'half-roof', 'bunk', 'signal', 'arms', 'pigeons', 'stores', 'roof'],
  garrison: ['ballista', 'arms', 'signal', 'bunk', 'half-roof', 'stores', 'bell', 'roof'],
  merchants: ['roof', 'bell', 'ballista', 'pigeons', 'half-roof', 'stores', 'arms', 'signal'],
};

/** Which corner of a broken tower came down. */
export const fallen = (t: Point) => (Math.floor(t.x + t.y) % 2 ? 1 : -1);

/** Fills a tower: `front` and `back` are where its gear may stand, `w` how far to either side. */
export function tower(b: Builder, t: { x: number; y: number; w: number; d: number; a: number }, use: TowerUse, deep: number, back: number) {
  const at = frame(t, t.a);
  const [w, front] = [t.w / 2 - deep - 0.12, -t.d / 2 + deep + 0.12];
  const e = use === 'broken' ? fallen(t) : b.some(0.5) ? 1 : -1;
  const mid = (front + back) / 2;
  const kit = (name: string, key: string, x: number, y: number, kw: number, h: number, turn = 0, fit = false, v?: number) => b.set(b.top, name, [key], at(x, y), kw, h, t.a + turn, { ...(fit ? { fit } : {}), ...(v === undefined ? {} : { v }) });
  const barrel = (x: number, y: number) => kit('gear', 'furniture:barrel', x, y, 0.72, 0.72, b.span(0, 6));
  const crate = (x: number, y: number, s = 0.8) => kit('gear', 'furniture:crate', x, y, s, s, b.span(-0.12, 0.12), false, 1);
  const quivers = (x: number, y: number) => {
    kit('laid', 'wall-quiver', x, y, 0.34, 0.66, 0.15, true);
    kit('laid', 'wall-quiver', x + 0.36, y + 0.05, 0.34, 0.66, -0.15, true);
  };
  switch (use) {
    case 'ballista': {
      // (on a round turntable of boards)
      const c = at(0, front + 1.5);
      b.top.put('under', circleD(c.x, c.y, 1.34));
      b.top.lay('boards', t.a, circleD(c.x, c.y, 1.26));
      for (let v = -1; v <= 1.01; v += 0.33) b.top.put('gaps', lineD(at(-Math.sqrt(1.56 - v * v), front + 1.5 + v), at(Math.sqrt(1.56 - v * v), front + 1.5 + v)));
      b.top.put('turn', circleD(c.x, c.y, 1.26));
      kit('gear', 'wall-ballista', 0, front + 1.3, 3, 3, e * 0.12);
      crate(e * (w - 0.45), front + 0.5);
      kit('laid', 'wall-quiver', e * (w - 0.45), front + 0.5, 0.4, 0.75, 0.3, true);
      quivers(-e * (w - 0.3) - 0.18, front + 0.45);
      barrel(-e * (w - 0.4), back - 0.4);
      break;
    }
    case 'roof':
      arms(e);
      roof(b, at(0, -0.02), t.a, t.w + 0.75, t.d + 0.6, 'hip', b.tiles);
      break;
    case 'half-roof': {
      // (over its outer half, open towards the walk: a dry place to stand watch)
      kit('gear', 'furniture:bench', 0, back - 0.1, 1.9, 0.45);
      kit('laid', 'top-mug', 0.5, back - 0.12, 0.2, 0, 1, true);
      barrel(e * (w - 0.4), back - 0.2);
      for (const s of [-1, 1]) b.set(b.over, 'poles', ['wall-post'], at(s * (w - 0.1), back - 0.75), 0.34, 0.34, t.a);
      roof(b, at(0, (-t.d / 2 - 0.35 + back - 0.65) / 2), t.a, t.w + 0.6, back - 0.65 + t.d / 2 + 0.35, 'gable', 'wood');
      break;
    }
    case 'signal': {
      // (a beacon laid ready in an iron basket, pitch and wood beside it)
      const c = at(0, mid - 0.2);
      b.stain('scorch', c, 1.7);
      b.top.put('pit', circleD(c.x, c.y, 1.12));
      for (const [k, s] of [[0.2, 1.7], [1.25, 1.6], [2.3, 1.5], [0.75, 1.15]]) b.set(b.top, 'gear', ['furniture:firewood'], c, s, 0.72, t.a + k + b.span(-0.1, 0.1));
      b.top.put('iron-ring', circleD(c.x, c.y, 1.12));
      for (let i = 0; i < 6; i++) b.set(b.top, 'laid', ['wall-block'], { x: c.x + Math.cos(i * 1.05) * 1.16, y: c.y + Math.sin(i * 1.05) * 1.16 }, 0.3, 0.3, i * 1.05);
      barrel(e * (w - 0.4), front + 0.4);
      barrel(e * (w - 0.42), front + 1.14);
      kit('gear', 'furniture:firewood', -e * (w - 0.35), front + 0.95, 1.7, 0.6, Math.PI / 2);
      kit('gear', 'furniture:bucket', e * (w - 0.4), back - 0.25, 0.5, 0.5, 0, true);
      break;
    }
    case 'bell': {
      // (hung in a timber frame, its rope down to the watch)
      const y = mid - 0.1;
      for (const s of [-1, 1]) {
        b.set(b.top, 'gear', ['wall-log'], at(s * 1.25, y), 2.3, 0.3, t.a + Math.PI / 2);
        for (const q of [-1.05, 1.05]) b.set(b.over, 'poles', ['wall-post'], at(s * 1.25, y + q), 0.4, 0.4, t.a);
      }
      const c = at(0, y);
      b.over.put('fall', circleD(c.x + 0.3, c.y - 0.2, 0.76));
      for (const [i, k] of [0.76, 0.62, 0.44, 0.16].entries()) b.over.put(`bell${i}`, circleD(c.x + (0.76 - k) * -0.05, c.y - (0.76 - k) * 0.08, k));
      b.over.put('bell-lit', polyD([-2.9, -2.5, -2.1, -1.7].map((v) => ({ x: c.x + Math.cos(v) * 0.6, y: c.y + Math.sin(v) * 0.6 })), false));
      b.set(b.over, 'poles', ['wall-log'], c, 2.9, 0.36, t.a);
      b.over.put('rope', polyD([at(0.4, y), at(0.65, y + 0.7), at(0.5, back - 0.15)], false));
      kit('gear', 'furniture:bench', -e * (w - 0.28), front + 1, 1.7, 0.45, Math.PI / 2);
      barrel(e * (w - 0.4), front + 0.4);
      break;
    }
    case 'pigeons': {
      for (const s of [-1, 1]) {
        kit('gear', 'furniture:coop', s * 1.05, front + 0.72, 1.9, 1.3, s > 0 ? Math.PI : 0);
        b.over.put('pit', [-0.55, 0, 0.55].map((x) => circleD(at(s * 1.05 + x, front + 1.3).x, at(s * 1.05 + x, front + 1.3).y, 0.11)).join(''));
      }
      for (let i = 0; i < 26; i++) {
        const p = at(b.span(-w, w), front + b.span(0.2, 2.6));
        b.top.put('lime', circleD(p.x, p.y, b.span(0.02, 0.07)));
      }
      kit('litter', 'floor-litter', 0, mid + 0.3, 1.6, 0, 1, true);
      for (let i = 0; i < 9; i++) pigeon(b, at(b.span(-w + 0.3, w - 0.3), i < 4 ? front + b.span(0.3, 1.1) : b.span(mid, back)), b.span(0, 6));
      kit('gear', 'furniture:sack', e * (w - 0.45), back - 0.3, 0.75, 0.75, 1, true);
      kit('gear', 'furniture:bucket', -e * (w - 0.4), back - 0.3, 0.5, 0.5, 0, true);
      break;
    }
    case 'bunk':
      kit('litter', 'furniture:hay', e * 0.6, front + 1.5, 2, 1.1, 0.1);
      kit('gear', 'furniture:bedroll', -e * 0.6, front + 1.9, 1.7, 0.72, Math.PI / 2 + 0.05);
      kit('gear', 'furniture:bedroll', e * 1.5, front + 1.9, 1.7, 0.72, Math.PI / 2 - 0.06);
      b.set(b.over, 'poles', ['furniture:lean-to'], at(e * 0.45, front + 0.85), w * 1.5, 1.9, t.a);
      barrel(-e * (w - 0.42), front + 0.5);
      kit('gear', 'furniture:stool', -e * (w - 0.5), front + 1.35, 0.5, 0.5);
      kit('laid', 'top-mug', -e * (w - 0.42), front + 0.5, 0.22, 0, 2, true);
      kit('gear', 'wall-rack', -e * (w - 0.25), back - 0.5, 1.4, 0.48, (-e * Math.PI) / 2);
      break;
    case 'stores':
      kit('gear', 'furniture:stores', -e * (w - 1), front + 0.5, 2, 1);
      crate(e * (w - 0.45), front + 0.45, 0.9);
      crate(e * (w - 1.35), front + 0.42, 0.85);
      crate(e * (w - 0.5), front + 1.35, 0.85);
      barrel(-e * (w - 0.4), front + 1.4);
      barrel(-e * (w - 0.42), front + 2.12);
      barrel(-e * (w - 1.1), front + 1.45);
      kit('gear', 'furniture:sack', e * (w - 1.3), front + 1.3, 0.8, 0.8, 1, true);
      quivers(e * (w - 0.6), front + 2);
      break;
    case 'arms':
      arms(e);
      break;
    case 'broken': {
      // Its outer corner came down: what is left is boarded over and propped, planks for battlements.
      const [x0, x1] = e > 0 ? [0.1, w + 0.1] : [-w - 0.1, -0.1];
      const q0 = front - 0.1;
      const q1 = mid + 0.55;
      const c = at((x0 + x1) / 2, (q0 + q1) / 2);
      const hole = Array.from({ length: 13 }, (_, i) => {
        const v = (i / 13) * Math.PI * 2;
        const k = b.span(1.12, 1.36) / Math.max(Math.abs(Math.cos(v)) / ((x1 - x0) / 2), Math.abs(Math.sin(v)) / ((q1 - q0) / 2));
        return { x: c.x + (Math.cos(t.a) * Math.cos(v) - Math.sin(t.a) * Math.sin(v)) * k, y: c.y + (Math.sin(t.a) * Math.cos(v) + Math.cos(t.a) * Math.sin(v)) * k };
      });
      b.top.put('pit', polyD(hole));
      b.top.put('crack', polyD(hole));
      for (const [y, l] of [[q0 + 0.25, 0.1], [(q0 + q1) / 2, 0.25], [q1 - 0.2, 0.05]]) b.set(b.top, 'laid', ['wall-log'], at((x0 + x1) / 2, y), x1 - x0 + 0.7 - l, 0.26, t.a + b.span(-0.03, 0.03));
      for (let x = x0 + 0.2, i = 0; x < x1 - 0.1; x += 0.43, i++) if (i !== 3) boards(b, b.over, at, t.a, x, x + 0.4, q0 + b.span(-0.1, 0.25), q1 - b.span(-0.25, 0.2), false);
      // (a fence of planks where the battlements were)
      for (let x = x0 + 0.2; x < x1 + 0.2; x += 0.36) b.set(b.over, 'poles', ['wall-log'], at(x, -t.d / 2 + 0.16 + b.span(-0.05, 0.05)), 0.34, 0.24, t.a + b.span(-0.1, 0.1));
      b.set(b.over, 'poles', ['wall-log'], at((x0 + x1) / 2, -t.d / 2 + 0.4), x1 - x0 + 0.5, 0.18, t.a + 0.03);
      // (props leaning on it from outside, on the heap that came down)
      for (let i = 0; i < 9; i++) b.set(b.foot, 'heap', ['wall-rubble', 'rubble-small'], at(b.span(x0, x1 + e * 0.6), -t.d / 2 - b.span(0.5, 2.1)), b.span(0.7, 1.4), 0, b.span(0, 6), { fit: true });
      for (const k of [0.2, 0.75]) b.set(b.over, 'poles', ['wall-log'], at(x0 + (x1 - x0) * k, -t.d / 2 - 1), 2.5, 0.3, t.a + Math.PI / 2 + b.span(-0.12, 0.12));
      kit('gear', 'wall-block', -e * (w - 0.5), front + 0.5, 0.8, 0.6, 0.2);
      kit('gear', 'wall-block', -e * (w - 0.55), front + 1.2, 0.8, 0.6, -0.1);
      kit('litter', 'wall-rubble', -e * 0.8, mid, 0.8, 0, 1, true);
      kit('gear', 'furniture:bucket', -e * (w - 0.4), back - 0.3, 0.5, 0.5, 0, true);
      break;
    }
  }

  /** (a bench with shields and arrows along one side, racks of arms along the other, a table to plan at) */
  function arms(s: number) {
    kit('gear', 'furniture:bench', -s * (w - 0.24), front + 1.3, 2, 0.46, Math.PI / 2);
    kit('laid', 'wall-shield', -s * (w - 0.24), front + 0.75, 0.58, 0.58, b.span(0, 6), true);
    kit('laid', 'wall-quiver', -s * (w - 0.24), front + 1.6, 0.34, 0.66, 0.12, true);
    b.scratches(at, s * (w - 0.8), front + 1.1);
    kit('gear', 'wall-rack', s * (w - 0.27), front + 1.2, 1.8, 0.55, (s * Math.PI) / 2);
    kit('gear', 'wall-rack', -s * 0.4, front + 0.25, 1.8, 0.55);
    barrel(s * (w - 0.42), front + 2.6);
    kit('gear', 'wall-spear', s * 0.9, front + 0.12, 0.13, 1.5, Math.PI / 2 + 0.05);
  }
}

function pigeon(b: Builder, p: Point, a: number) {
  const at = frame(p, a);
  b.over.put('fall', smoothBlob([at(-0.16, 0.05), at(0, -0.02), at(0.2, 0.04), at(0, 0.16)]));
  b.over.put(b.some(0.6) ? 'dove' : 'dove2', smoothBlob([at(-0.19, -0.03), at(-0.19, 0.03), at(-0.02, 0.09), at(0.13, 0.03), at(0.19, 0), at(0.13, -0.03), at(-0.02, -0.09)]));
}

// ---------------------------------------------------------------------------
// The guard rooms beside a city's gate
// ---------------------------------------------------------------------------

/** One guard room, seen with the walk over it taken away: `poly` as guardRooms has it (its first side towards the passage). */
export function guardRoom(b: Builder, g: { a: number }, poly: Point[], kind: 'watch' | 'bunks', wall: Layer['coat']) {
  const p = b.pass(`room${b.roofs.length}`);
  const [w, h] = [Math.hypot(poly[1].x - poly[0].x, poly[1].y - poly[0].y), Math.hypot(poly[2].x - poly[1].x, poly[2].y - poly[1].y)];
  const c = { x: (poly[0].x + poly[2].x) / 2, y: (poly[0].y + poly[2].y) / 2 };
  const at = frame(c, g.a);
  // (which way the passage is)
  const e = (poly[0].x - c.x) * Math.cos(g.a) + (poly[0].y - c.y) * Math.sin(g.a) > 0 ? 1 : -1;
  const [x, y] = [w / 2, h / 2];
  const kit = (name: string, key: string, t: number, q: number, kw: number, kh: number, turn = 0, fit = false) => b.set(p, name, [key], at(t, q), kw, kh, g.a + turn, fit ? { fit } : {});
  p.put('walls', polyD(box(at, -x - 0.35, x + 0.35, -y - 0.35, y + 0.35)));
  p.lay('floor', g.a, polyD(box(at, -x, x, -y, y)) + polyD(box(at, e > 0 ? x - 0.05 : -x - 0.65, e > 0 ? x + 0.65 : -x + 0.05, -1, 1)));
  p.put('rim', polyD(box(at, -x, x, -y, y)));
  // (its walls block by block, a gap for the door; the floor darkens towards them)
  for (const [k, l] of [[0.7, 1], [0.35, 0.6]]) p.put('dark', [polyD(box(at, -x, x, -y, -y + k)), polyD(box(at, -x, -x + k, -y, y)), polyD(box(at, -x, x, y - k * l * 0.6, y)), polyD(box(at, x - k * l * 0.6, x, -y, y))].join(''));
  const row = (from: number, to: number, spot: (m: number) => Point, turn: number) => {
    for (let t = from; t < to - 0.2; ) {
      const l = to - t < 1.1 ? to - t : b.span(0.6, 0.95);
      b.set(p, 'blocks', ['wall-block'], spot(t + l / 2), l * 0.97, 0.42, g.a + turn, { coat: b.old('hewn', Math.floor(b.rng() * 8)) });
      t += l;
    }
  };
  for (const q of [-y - 0.17, y + 0.17]) row(-x - 0.35, x + 0.35, (m) => at(m, q), 0);
  for (const s of [-1, 1]) for (const [q0, q1] of s === e ? [[-y, -1], [1, y]] : [[-y, y]]) row(q0, q1, (m) => at(s * (x + 0.17), m), Math.PI / 2);
  const far = -e * (x - 0.5);
  if (kind === 'watch') {
    kit('gear', 'furniture:table', -e * 0.2, -1.6, 2, 1, Math.PI / 2);
    for (const q of [-2.2, -1.1]) for (const s of [-1, 1]) kit('gear', 'furniture:stool', -e * 0.2 + s * 0.85, q, 0.6, 0.6);
    kit('laid', 'top-mug', -e * 0.1, -1.9, 0.22, 0, 1, true);
    kit('laid', 'top-bar', -e * 0.25, -1.2, 0.5, 0, 0.4, true);
    kit('gear', 'furniture:hearth', 0, y - 0.45, 2, 1, Math.PI);
    kit('gear', 'wall-rack', far, 0.6, 1.8, 0.6, (e * Math.PI) / 2);
    kit('gear', 'furniture:barrel', far, -y + 0.5, 0.8, 0.8);
    kit('gear', 'furniture:chest', far, y - 1.6, 1, 0.7, (e * Math.PI) / 2);
  } else {
    for (const q of [-y + 1.05, y - 1.05]) kit('gear', 'furniture:bed', far + e * 0.05, q, 1, 2, q > 0 ? Math.PI : 0);
    kit('gear', 'furniture:bed', far + e * 1.35, -y + 1.05, 1, 2);
    kit('gear', 'furniture:chest', far, 0, 1, 0.7, (e * Math.PI) / 2);
    kit('gear', 'wall-winch', e * (x - 0.75), y - 0.9, 1.3, 1.2);
    kit('gear', 'wall-shield', e * (x - 0.4), -y + 0.5, 0.65, 0.65, 0.4, true);
    kit('gear', 'wall-quiver', e * (x - 0.95), -y + 0.45, 0.36, 0.7, 0.2, true);
  }
  b.roofs.push({
    id: `${b.tag}-room${b.roofs.length}`,
    poly,
    inside: true,
    layers: [{ ...p.flat('walls'), tex: 'floor:tile', coat: wall }, ...p.tiled('floor', 'floor:tile', b.old('slabs', 2)), p.flat('dark'), p.art('blocks'), p.flat('rim'), p.art('gear'), p.art('laid')].filter((l) => l.d || l.art),
  });
}

// ---------------------------------------------------------------------------
// Along the walk
// ---------------------------------------------------------------------------

export type Find = 'hoarding' | 'covered' | 'sentry' | 'scaffold' | 'breach' | 'hides' | 'crows' | 'banner';

export const FINDS: Record<Temper, Find[]> = {
  kept: ['covered', 'banner', 'sentry', 'scaffold', 'crows'],
  patched: ['breach', 'hides', 'scaffold', 'crows', 'hoarding', 'covered', 'sentry'],
  garrison: ['hoarding', 'sentry', 'hides', 'banner', 'hoarding', 'covered'],
  merchants: ['banner', 'covered', 'sentry', 'scaffold', 'hides'],
};
/** On the walk behind a palisade. */
export const LOG_FINDS: Record<Temper, Find[]> = {
  kept: ['covered', 'banner', 'sentry', 'crows'],
  patched: ['hides', 'crows', 'covered', 'sentry'],
  garrison: ['sentry', 'hides', 'banner', 'covered'],
  merchants: ['covered', 'hides', 'banner', 'sentry'],
};
/** How long each is along the wall (squares). */
export const FIND_LONG: Record<Find, number> = { hoarding: 5.4, covered: 6, sentry: 3, scaffold: 5.6, breach: 6, hides: 5, crows: 4, banner: 3 };

/** What there is to come across along the outside of a wall: `t` its middle along a side. */
export function find(b: Builder, kind: Find, at: At, a: number, t: number, deep: number, thick: number) {
  const put = (name: string, key: string, x: number, q: number, w: number, h: number, turn = 0, fit = false, v?: number) => b.set(b.top, name, [key], at(t + x, q), w, h, a + turn, { ...(fit ? { fit } : {}), ...(v === undefined ? {} : { v }) });
  const o = b.over;
  switch (kind) {
    case 'hoarding': {
      // (a gallery of timber hanging out over the edge, with gaps in its floor to drop things through)
      const [l, out] = [2.7, -1.15];
      for (let x = -l + 0.3; x < l; x += 1.03) b.set(o, 'beams', ['wall-log'], at(t + x, out + 0.75), 2, 0.26, a + Math.PI / 2);
      o.put('fall', polyD(box(at, t - l + 0.3, t + l + 0.4, out - 0.35, out + 0.5)));
      boards(b, o, at, a, t - l, t + l, out, deep + 0.12);
      for (const x of [-1.7, 0, 1.7]) o.put('pit', polyD(box(at, t + x - 0.36, t + x + 0.36, out + 0.42, out + 0.72)));
      for (const s of [-1, 1]) b.set(o, 'poles', ['wall-log'], at(t + s * l, (out + deep) / 2), deep - out + 0.1, 0.24, a + Math.PI / 2);
      for (let x = -l; x < l - 0.1; x += 0.6) b.set(o, 'poles', ['wall-log'], at(t + x + 0.3, out + 0.08), 0.58, 0.32, a);
      put('gear', 'wall-quiver', -1.9, deep + 0.5, 0.34, 0.64, 0.1, true);
      put('gear', 'furniture:crate', 1.9, deep + 0.55, 0.75, 0.75, 0.05, false, 1);
      put('gear', 'furniture:barrel', 1.1, deep + 0.5, 0.68, 0.68);
      break;
    }
    case 'covered':
      put('gear', 'furniture:bench', 0, deep + 0.3, 2, 0.44);
      put('gear', 'wall-rack', -1.8, deep + 0.32, 1.4, 0.5);
      put('gear', 'furniture:barrel', 1.7, deep + 0.42, 0.68, 0.68);
      roof(b, at(t, (thick - 0.1) / 2), a, 6, thick + 0.65, 'gable', b.tiles);
      break;
    case 'sentry':
      put('gear', 'furniture:stool', 0, deep + 0.6, 0.5, 0.5);
      put('gear', 'wall-spear', 1.15, deep + 0.14, 0.13, 1.5, Math.PI / 2);
      put('gear', 'wall-brazier', -1.3, deep + 0.5, 0.8, 0.8, 0, true);
      b.stain('scorch', at(t - 1.3, deep + 0.5), 0.7);
      roof(b, at(t, 0.55), a, 1.75, 1.75, 'hip', 'wood');
      break;
    case 'scaffold': {
      // (masons at work: poles and boards up the outside, a hoist, fresh stone and what they use)
      const l = 2.6;
      o.put('fall', polyD(box(at, t - l + 0.2, t + l + 0.4, -1.55, -0.2)));
      for (const x of [-l + 0.15, 0, l - 0.15]) b.set(o, 'beams', ['wall-log'], at(t + x, -0.5), 1.9, 0.18, a + Math.PI / 2);
      boards(b, o, at, a, t - l, t + l - 0.5, -1.08, -0.66, false);
      boards(b, o, at, a, t - l + 0.4, t + l, -0.62, -0.2, false);
      for (const x of [-l + 0.15, 0, l - 0.15]) b.set(o, 'poles', ['wall-post'], at(t + x, -1.28), 0.32, 0.32, 0);
      b.set(o, 'poles', ['wall-log'], at(t, -1.28), l * 2 + 0.4, 0.15, a + 0.02);
      // (the hoist: a beam out over the edge, a stone on its rope)
      b.set(o, 'poles', ['wall-log'], at(t + 1.2, -0.5), 3.4, 0.24, a + Math.PI / 2 + 0.04);
      b.set(o, 'poles', ['wall-block'], at(t + 1.28, -2), 0.7, 0.52, a + 0.3, { coat: b.fresh() });
      o.put('rope', lineD(at(t + 0.95, -1.8), at(t + 1.6, -2.2)) + lineD(at(t + 1, -2.2), at(t + 1.55, -1.8)) + lineD(at(t + 1.24, -1.7), at(t + 1.28, -2)));
      put('gear', 'wall-winch', 1.2, deep + 0.75, 0.95, 0.85);
      for (const [x, q, k] of [[-1.7, 0.4, 0], [-0.95, 0.42, 0.05], [-1.35, 0.98, -0.04], [-0.45, 0.95, 0.3]]) b.set(b.top, 'gear', ['wall-block'], at(t + x, deep + q), 0.7, 0.5, a + k, { coat: b.fresh() });
      put('gear', 'furniture:bucket', 0.25, deep + 0.4, 0.46, 0.46, 0, true);
      put('laid', 'top-tools', -1.3, deep + 0.98, 0.45, 0, 1, true);
      for (let i = 0; i < 3; i++) b.stain('dust', at(t + b.span(-1.8, 0.4), deep + b.span(0.6, 1.4)), b.span(0.5, 0.9));
      break;
    }
    case 'breach':
      // (closed again with whatever stone was at hand: see `mended`; still shored up)
      for (const s of [-0.9, 1.1]) b.set(o, 'poles', ['wall-log'], at(t + s, -1), 1.9, 0.28, a + Math.PI / 2 + s * 0.14);
      b.set(o, 'poles', ['wall-log'], at(t + 0.1, -0.34), 3.2, 0.24, a + 0.02);
      for (let i = 0; i < 10; i++) b.set(b.foot, 'heap', ['wall-rubble', 'rubble-small'], at(t + b.span(-3, 3), -b.span(0.8, 1.9)), b.span(0.5, 1.1), 0, b.span(0, 6), { fit: true });
      put('gear', 'wall-block', -1.9, deep + 0.36, 0.7, 0.5, 0.2);
      put('litter', 'pebbles', -1.1, deep + 0.4, 0.7, 0, 1, true);
      break;
    case 'hides': {
      // (stretched on a line along the edge towards the houses to dry, shields and cloaks beside them)
      const q = thick - 0.42;
      o.put('rope', polyD([at(t - 2.4, q), at(t, q + 0.05), at(t + 2.4, q)], false));
      for (const s of [-2.4, 2.4]) b.set(o, 'poles', ['wall-post'], at(t + s, q), 0.28, 0.28, 0);
      [-1.65, -0.55, 0.6, 1.6].forEach((x, i) => {
        const [w, h] = [b.span(0.36, 0.46), b.span(0.26, 0.36)];
        const c: At = (u, v) => at(t + x + u * w, q + v * h);
        const hide = [c(-1, -1), c(-0.5, -0.75), c(0.5, -0.8), c(1.05, -1), c(0.8, 0), c(1, 1.05), c(0.4, 0.8), c(-0.45, 0.85), c(-1.05, 1), c(-0.8, 0)];
        o.put('fall', polyD(hide.map((p) => ({ x: p.x + 0.08, y: p.y + 0.06 }))));
        o.put(i === 1 ? 'cloth' : i % 2 ? 'hide2' : 'hide', polyD(hide));
        o.put('fold', polyD([c(-1, -1), c(1.05, -1), c(0.85, -0.2), c(-0.85, -0.2)]));
      });
      for (const x of [-1.4, -0.6, 0.3]) put('gear', 'wall-shield', x, deep + 0.32, 0.6, 0.6, b.span(0, 6), true);
      put('gear', 'furniture:bucket', 1.2, deep + 0.35, 0.46, 0.46, 0, true);
      break;
    }
    case 'crows':
      crows(b, at, t, deep / 2, 4 + Math.floor(b.rng() * 3));
      put('gear', 'furniture:barrel', 0.4, deep + 0.4, 0.68, 0.68);
      put('gear', 'furniture:sack', -0.4, deep + 0.42, 0.7, 0.7, 1, true);
      break;
    case 'banner':
      banner(b, at, a, t - 0.9, -0.05, -1.9);
      banner(b, at, a, t + 0.9, -0.05, -1.9);
      put('gear', 'furniture:bench', 0, deep + 0.28, 1.9, 0.44);
      put('laid', 'wall-shield', -0.5, deep + 0.28, 0.5, 0.5, 1, true);
      break;
  }
}
