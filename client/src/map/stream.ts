// Streams and rivers on the textured map, built like real ones: the water wider and narrower
// along its course, an uneven edge, light shallows near the banks and a darker middle, a dark
// wet rim, muddy and stony banks in places, reeds and rushes thick in the slow, wide stretches
// and on the inside of bends, bushes leaning out over the water, rocks in the stream with foam
// and ripples round them, now and then a fallen log, and stepping stones where a road fords it.
// Seeded from the place, so every screen draws the same. Drawing only: the water's own width
// (`w`) stays what the rules use.

import type { Point } from '../../../shared/geometry.ts';
import type { Feature, Place, StreamBit } from '../../../shared/places.ts';
import { makeNoise, makeRng } from '../../../shared/random.ts';
import { distToPolyline, distToSegment, segmentIntersection } from '../../../shared/shapes.ts';
import type { Spot } from './art.ts';
import { blur, fieldNoise, maskPic, onGrid, shapeCanvas, sstep, strokeRoad, type Pic } from './raster.ts';

type Water = Extract<Feature, { t: 'water' }>;

export interface Stream {
  /** Where the water is (a mask: an uneven edge), its light shallows, and the mud of its banks. */
  water: Pic;
  shallow: Pic;
  bank: Pic;
  /** Light ripple lines on the water, and foam round rocks and logs (SVG paths). */
  ripples: string;
  foam: string;
  /** How much water, deep water, wet rim and bank mud at a point (0…1), for the ground's shade. */
  at: (x: number, y: number) => { water: number; deep: number; wet: number; bank: number };
  /** Reeds, rushes, bushes, stones, rocks, logs. */
  decor: Spot[];
}

/** A stream's width at each point: the map's (`ws`) where it gives them, else varied smoothly along its course. */
function waterWidths(r: Water, seed: number): number[] {
  const ws = (r as { ws?: unknown }).ws;
  if (Array.isArray(ws) && ws.length === r.pts.length && ws.every((v) => typeof v === 'number' && v > 0 && v < 40)) return ws as number[];
  const n = makeNoise(seed + 0x57e);
  return r.pts.map((p) => r.w * (0.72 + 0.56 * n(p.x, p.y, 14)));
}

/** The map's things in and along a stream (`bits`), the usable ones; none on older maps. */
function bitsOf(r: Water): StreamBit[] {
  const bits = (r as { bits?: unknown }).bits;
  return Array.isArray(bits) ? (bits as StreamBit[]).filter((b) => b && typeof b.k === 'string' && Number.isFinite(b.x) && Number.isFinite(b.y) && Number.isFinite(b.r) && b.r > 0 && b.r < 20) : [];
}

/** Along a line: the point, unit direction and width at a distance, and the bend there (signed, per unit). */
function course(pts: Point[], ws: number[]) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const length = cum[cum.length - 1];
  const dirAt = (i: number) => {
    const a = pts[Math.max(0, i)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    return Math.atan2(b.y - a.y, b.x - a.x);
  };
  const at = (d: number) => {
    let i = 1;
    while (i < pts.length - 1 && cum[i] < d) i++;
    const a = pts[i - 1];
    const b = pts[i];
    const t = Math.max(0, Math.min(1, (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1)));
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    // (the bend: how the direction turns over the pieces either side, per unit)
    const d0 = dirAt(i - 2);
    const d1 = dirAt(i);
    const turn = ((d1 - d0 + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    const span = Math.max(1, cum[Math.min(pts.length - 1, i + 1)] - cum[Math.max(0, i - 2)]);
    return { p: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, u: { x: (b.x - a.x) / L, y: (b.y - a.y) / L }, w: ws[i - 1] + (ws[i] - ws[i - 1]) * t, bend: turn / span };
  };
  return { length, at };
}

/** The streams of a place (null when it has none). */
export function streamOf(place: Place): Stream | null {
  const waters = place.features.filter((f): f is Water => f.t === 'water' && f.pts.length > 1);
  if (!waters.length || typeof document === 'undefined') return null;
  const { w: W, h: H } = place.size;
  const widths = waters.map((r) => waterWidths(r, place.seed));
  // The box the streams cover (with their banks), and the pictures' resolution.
  let bx0 = Infinity;
  let by0 = Infinity;
  let bx1 = -Infinity;
  let by1 = -Infinity;
  waters.forEach((r, k) => {
    const m = Math.max(...widths[k]) / 2 + 3;
    for (const p of r.pts) {
      bx0 = Math.min(bx0, p.x - m);
      by0 = Math.min(by0, p.y - m);
      bx1 = Math.max(bx1, p.x + m);
      by1 = Math.max(by1, p.y + m);
    }
  });
  const x0 = Math.max(0, Math.floor(bx0));
  const y0 = Math.max(0, Math.floor(by0));
  const bw = Math.min(W, Math.ceil(bx1)) - x0;
  const bh = Math.min(H, Math.ceil(by1)) - y0;
  if (bw <= 1 || bh <= 1) return null;
  const res = Math.max(3, Math.min(10, Math.sqrt(1_000_000 / (bw * bh))));
  const cw = Math.ceil(bw * res);
  const ch = Math.ceil(bh * res);
  const shape = (draw: (ctx: CanvasRenderingContext2D) => void, r: number) => {
    const s = shapeCanvas(cw, ch, res);
    s.ctx.translate(-x0, -y0);
    draw(s.ctx);
    const v = s.read();
    blur(v, cw, ch, Math.max(1, Math.round(res * r)));
    return v;
  };
  const meanW = waters.reduce((s, r) => s + r.w, 0) / waters.length;
  const wv = shape((ctx) => waters.forEach((r, k) => strokeRoad(ctx, r.pts, widths[k], 1)), 0.7);
  const dv = shape((ctx) => waters.forEach((r, k) => strokeRoad(ctx, r.pts, widths[k], 0.3)), Math.min(1.2, meanW * 0.22));
  // (the map's own bits, where it gives them: bare mud where beasts drink or a lane comes down,
  // and fords: mud on both banks, the water shallow across)
  const bits = waters.flatMap((r) => bitsOf(r));
  const ellipse = (ctx: CanvasRenderingContext2D, b: StreamBit, along: number, across: number, off = 0) => {
    const a = b.a ?? 0;
    ctx.beginPath();
    ctx.ellipse(b.x + Math.cos(a) * off, b.y + Math.sin(a) * off, along, across, a, 0, Math.PI * 2);
    ctx.fill();
  };
  const bv = shape((ctx) => {
    waters.forEach((r, k) => strokeRoad(ctx, r.pts, widths[k], 1, 2.4));
    for (const b of bits) {
      if (b.k === 'mud') ellipse(ctx, b, b.r + 0.6, 1.4);
      if (b.k === 'ford') for (const o of [-1, 1]) ellipse(ctx, b, 1.6, 1.3 + b.r * 0.3, o * (b.r + 0.6));
    }
  }, 0.6);
  const fv = bits.some((b) => b.k === 'ford') ? shape((ctx) => bits.forEach((b) => b.k === 'ford' && ellipse(ctx, b, b.r + 0.4, 1.3 + b.r * 0.25)), 0.5) : null;
  const N = fieldNoise(place.seed + 0x5a);
  const NB = fieldNoise(place.seed + 0x5b);
  const edgeAt = onGrid((x, y) => (N.fbm(x * 0.6, y * 0.6, 3) - 0.5) * 0.5 + (N.fbm(x * 0.18 + 20, y * 0.18, 2) - 0.5) * 0.45, x0, y0, bw, bh, 0.25);
  const bankAt = onGrid((x, y) => (NB.fbm(x * 0.32, y * 0.32, 3) - 0.5) * 1.1 + (NB.value(x * 2.2 + 40, y * 2.2) - 0.5) * 0.2, x0, y0, bw, bh, 0.25);
  const n = cw * ch;
  const water = new Float32Array(n);
  const shallow = new Float32Array(n);
  const bank = new Float32Array(n);
  const deep = new Float32Array(n);
  const wet = new Float32Array(n);
  for (let j = 0; j < ch; j++)
    for (let i = 0; i < cw; i++) {
      const k = j * cw + i;
      if (bv[k] < 0.01) continue;
      const ux = x0 + i / res;
      const uy = y0 + j / res;
      const e = wv[k] + edgeAt(ux, uy) + (N.value(ux * 3.3, uy * 3.3) - 0.5) * 0.08;
      const wa = sstep(0.47, 0.53, e);
      water[k] = wa;
      // A darker wet rim just outside the water's edge.
      wet[k] = Math.max(Math.exp(-(((e - 0.46) / 0.025) ** 2)), 0.45 * Math.exp(-(((e - 0.4) / 0.07) ** 2))) * (1 - wa * 0.6);
      // Mud and stones along the banks, wide in places and gone in others (grass to the water).
      bank[k] = sstep(0.44, 0.54, bv[k] + bankAt(ux, uy)) * (1 - wa) * sstep(0.08, 0.3, e);
      const dd = sstep(0.2, 0.85, dv[k] / 0.92);
      deep[k] = wa * dd;
      shallow[k] = wa * Math.max((1 - sstep(0.05, 0.6, dv[k] / 0.92)) * (0.75 + 0.5 * (N.value(ux * 0.9 + 7, uy * 0.9) - 0.5)), fv ? fv[k] * 0.85 : 0);
      if (fv) deep[k] *= 1 - fv[k];
    }
  const mk = (v: Float32Array, kk = 1) => maskPic(x0, y0, bw, bh, cw, ch, (i) => v[i] * kk);
  const sampleAt = (v: Float32Array, x: number, y: number) => {
    const i = Math.floor((x - x0) * res);
    const j = Math.floor((y - y0) * res);
    return i < 0 || j < 0 || i >= cw || j >= ch ? 0 : v[j * cw + i];
  };
  const { decor, ripples, foam } = streamDecor(place, waters, widths, (x, y) => sampleAt(water, x, y), (x, y) => sampleAt(bank, x, y));
  return {
    water: mk(water),
    shallow: mk(shallow, 0.8),
    bank: mk(bank),
    ripples,
    foam,
    at: (x, y) => ({ water: sampleAt(water, x, y), deep: sampleAt(deep, x, y), wet: sampleAt(wet, x, y), bank: sampleAt(bank, x, y) }),
    decor,
  };
}

/** Plants, stones, rocks, logs, ripples and foam along and in the streams. */
function streamDecor(place: Place, waters: Water[], widths: number[][], waterAt: (x: number, y: number) => number, bankAt: (x: number, y: number) => number) {
  const rng = makeRng(place.seed ^ 0x57a3);
  const noise = makeNoise(place.seed + 0x57b);
  const { w: W, h: H } = place.size;
  const bridges = place.features.filter((f): f is Extract<Feature, { t: 'bridge' }> => f.t === 'bridge');
  const roads = place.features.filter((f): f is Extract<Feature, { t: 'road' }> => f.t === 'road');
  const out: Spot[] = [];
  let ripples = '';
  let foam = '';
  const add = (keys: string[], p: Point, size: number, a: number, h = size, fit = true) => out.push({ group: 'decor', keys, x: p.x, y: p.y, w: size, h, a, fit });
  const inMap = (p: Point) => p.x > 0.4 && p.y > 0.4 && p.x < W - 0.4 && p.y < H - 0.4;
  const onBridge = (p: Point, m: number) => bridges.some((b) => distToSegment(p, b.a, b.b) < b.w / 2 + m);
  const onRoad = (p: Point, m: number) => roads.some((r) => distToPolyline(p, r.pts) < r.w / 2 + m);
  const n2 = (v: number) => Math.round(v * 100) / 100;
  const arc = (a: Point, c: Point, b: Point) => `M${n2(a.x)},${n2(a.y)}Q${n2(c.x)},${n2(c.y)} ${n2(b.x)},${n2(b.y)}`;
  waters.forEach((r, k) => {
    const { length, at } = course(r.pts, widths[k]);
    const meanW = widths[k].reduce((s, v) => s + v, 0) / widths[k].length;
    // Where the map places reeds, bushes, rocks, logs and fords itself, those come from it alone.
    const bits = bitsOf(r);
    const mapped = bits.length > 0;
    // ---- along each bank: reed beds, grass, bushes leaning out, mud with stones ----
    for (let d = 0.2; d < length; d += 0.42) {
      const c = at(d);
      const nrm = { x: -c.u.y, y: c.u.x };
      // (slow water: wide stretches and the inside of bends)
      const wide = sstep(0.95, 1.25, c.w / meanW);
      for (const side of [-1, 1]) {
        const inner = sstep(0.01, 0.06, c.bend * side);
        const bed = sstep(0.52, 0.72, noise(c.p.x + side * 31, c.p.y, 9) + wide * 0.22 + inner * 0.25);
        const edge = (o: number) => ({ x: c.p.x + nrm.x * side * (c.w / 2 + o), y: c.p.y + nrm.y * side * (c.w / 2 + o) });
        const e0 = edge(0);
        if (!inMap(e0) || onBridge(e0, 1.2) || onRoad(e0, 0.8)) continue;
        const roll = rng();
        if (!mapped && bed > 0.05 && roll < 0.35 + bed * 0.6) {
          // A reed bed: long grass in clumps from a little in the water up the bank, cattails among them.
          const clumps = 1 + Math.floor(rng() * (1 + bed * 2));
          for (let j = 0; j < clumps; j++) {
            const p = edge(-0.45 + rng() * 1.0);
            add(rng() < 0.7 ? ['grass', 'tuft'] : ['tuft'], p, 0.55 + rng() * 0.4, (rng() - 0.5) * 1.2);
          }
          if (rng() < 0.3 + bed * 0.4) add(['reeds', 'grass'], edge(-0.3 + rng() * 0.6), 0.5 + rng() * 0.25, rng() * Math.PI * 2);
          if (rng() < 0.35) add(['tuft'], edge(0.5 + rng() * 0.6), 0.8 + rng() * 0.4, (rng() - 0.5) * 0.8);
          continue;
        }
        // A bush or a fern leaning out over the water now and then.
        if (!mapped && roll < 0.43) {
          if (rng() < 0.7) add(['bush', 'tuft'], edge(0.05 + rng() * 0.3), 1.6 + rng() * 0.9, rng() * Math.PI * 2);
          else add(['fern', 'tuft'], edge(0.1 + rng() * 0.3), 1.4 + rng() * 0.5, rng() * Math.PI * 2);
          continue;
        }
        // Mud with stones, or grass hanging over the edge.
        const p = edge(0.15 + rng() * 0.6);
        if (bankAt(p.x, p.y) > 0.5) {
          if (rng() < 0.3) add(rng() < 0.55 ? ['pebbles'] : ['stone', 'pebbles'], p, 0.45 + rng() * 0.35, rng() * Math.PI * 2);
        } else if (rng() < 0.55) add(['tuft', 'grass'], edge(0.1 + rng() * 0.4), 0.7 + rng() * 0.5, (rng() - 0.5) * 0.8);
      }
    }
    // ---- in the water: rocks with foam and a wake, ripples in the narrow, quick stretches ----
    for (let d = 2 + rng() * 6; d < length - 1; d += 0.5) {
      const c = at(d);
      const nrm = { x: -c.u.y, y: c.u.x };
      const quick = 1 - sstep(0.9, 1.15, c.w / meanW);
      if (onBridge(c.p, 1) || onRoad(c.p, 0.5)) continue;
      if (!mapped && rng() < 0.012 + 0.02 * quick) {
        const off = (rng() - 0.5) * c.w * 0.75;
        const p = { x: c.p.x + nrm.x * off, y: c.p.y + nrm.y * off };
        if (waterAt(p.x, p.y) < 0.9) continue;
        const s = 0.55 + rng() * 0.6;
        add(['stone', 'rock'], p, s, rng() * Math.PI * 2);
        // Foam round its upstream side, a wake of two lines downstream.
        const up = { x: p.x - c.u.x * s * 0.45, y: p.y - c.u.y * s * 0.45 };
        foam += arc({ x: up.x + nrm.x * s * 0.5, y: up.y + nrm.y * s * 0.5 }, { x: up.x - c.u.x * s * 0.25, y: up.y - c.u.y * s * 0.25 }, { x: up.x - nrm.x * s * 0.5, y: up.y - nrm.y * s * 0.5 });
        for (const sd of [-1, 1]) {
          const a = { x: p.x + nrm.x * sd * s * 0.4, y: p.y + nrm.y * sd * s * 0.4 };
          const L = 1.2 + rng() * 1.2;
          const b = { x: a.x + c.u.x * L + nrm.x * sd * L * 0.25, y: a.y + c.u.y * L + nrm.y * sd * L * 0.25 };
          ripples += arc(a, { x: (a.x + b.x) / 2 + c.u.x * 0.1, y: (a.y + b.y) / 2 + c.u.y * 0.1 }, b);
        }
        if (rng() < 0.6) add(['foam'], { x: p.x + c.u.x * s * 0.6, y: p.y + c.u.y * s * 0.6 }, 0.9 + rng() * 0.5, Math.atan2(c.u.y, c.u.x));
      } else if (rng() < 0.05 + 0.12 * quick) {
        // A ripple: a short light line with the current.
        const off = (rng() - 0.5) * c.w * 0.7;
        const a = { x: c.p.x + nrm.x * off, y: c.p.y + nrm.y * off };
        if (waterAt(a.x, a.y) < 0.9) continue;
        const L = 0.6 + rng() * 0.9;
        const b = { x: a.x + c.u.x * L, y: a.y + c.u.y * L };
        const bow = (rng() - 0.5) * 0.25;
        ripples += arc(a, { x: (a.x + b.x) / 2 + nrm.x * bow, y: (a.y + b.y) / 2 + nrm.y * bow }, b);
      }
    }
    // ---- now and then a fallen log, from the bank out into the water ----
    if (!mapped && length > 20 && rng() < 0.7) {
      for (let tries = 0; tries < 8; tries++) {
        const c = at(length * (0.15 + rng() * 0.7));
        const side = rng() < 0.5 ? -1 : 1;
        const nrm = { x: -c.u.y * side, y: c.u.x * side };
        const L = Math.min(4.6, 3 + c.w * 0.25);
        // (its root end on the bank, lying out across the current at a slant)
        const slant = (0.5 + rng() * 0.5) * (rng() < 0.5 ? -1 : 1);
        const dir = { x: -nrm.x * Math.cos(slant) + c.u.x * Math.sin(slant), y: -nrm.y * Math.cos(slant) + c.u.y * Math.sin(slant) };
        const root = { x: c.p.x + nrm.x * (c.w / 2 + 0.9), y: c.p.y + nrm.y * (c.w / 2 + 0.9) };
        const mid = { x: root.x + dir.x * L * 0.5, y: root.y + dir.y * L * 0.5 };
        if (!inMap(root) || onBridge(mid, 2) || onRoad(mid, 2) || onRoad(root, 1)) continue;
        add(['log'], mid, L, Math.atan2(dir.y, dir.x), L * 0.36, false);
        const tip = { x: root.x + dir.x * L * 0.92, y: root.y + dir.y * L * 0.92 };
        foam += arc({ x: tip.x - c.u.x * 0.5 + dir.y * 0.3, y: tip.y - c.u.y * 0.5 - dir.x * 0.3 }, { x: tip.x - c.u.x * 0.8, y: tip.y - c.u.y * 0.8 }, { x: tip.x - c.u.x * 0.5 - dir.y * 0.3, y: tip.y - c.u.y * 0.5 + dir.x * 0.3 });
        break;
      }
    }
    // ---- stepping stones where a road fords the stream (no bridge there) ----
    for (const road of mapped ? [] : roads) {
      if (road.path) continue;
      for (let i = 0; i < road.pts.length - 1; i++)
        for (let j = 0; j < r.pts.length - 1; j++) {
          const a = road.pts[i];
          const b = road.pts[i + 1];
          const p = segmentIntersection(a, b, r.pts[j], r.pts[j + 1]);
          if (!p || onBridge(p, 1)) continue;
          // Across the water along the road: two lines of flat stones.
          const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
          const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
          const wide = widths[k][j] / 2;
          for (let s = -wide - 0.2; s < wide + 0.3; s += 0.75 + rng() * 0.2)
            for (const lane of [-0.45, 0.45]) {
              const q = { x: p.x + u.x * s - u.y * lane * road.w * 0.5, y: p.y + u.y * s + u.x * lane * road.w * 0.5 };
              add(['stone', 'pebbles'], q, 0.5 + rng() * 0.2, rng() * Math.PI * 2);
            }
        }
    }
    // ---- the map's own bits ----
    const flowAt = (p: Point) => {
      let best = { d: Infinity, u: { x: 1, y: 0 }, q: p };
      for (let i = 0; i < r.pts.length - 1; i++) {
        const a = r.pts[i];
        const b = r.pts[i + 1];
        const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (L * L)));
        const q = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        const d = Math.hypot(p.x - q.x, p.y - q.y);
        if (d < best.d) best = { d, u: { x: (b.x - a.x) / L, y: (b.y - a.y) / L }, q };
      }
      return best;
    };
    for (const b of bits) {
      const p = { x: b.x, y: b.y };
      const a = b.a ?? 0;
      const u = { x: Math.cos(a), y: Math.sin(a) };
      if (b.k === 'rock') {
        const s = Math.max(0.5, b.r * 2 + 0.15);
        add(['stone', 'rock'], p, s, rng() * Math.PI * 2);
        const f = flowAt(p).u;
        const n = { x: -f.y, y: f.x };
        const up = { x: p.x - f.x * s * 0.45, y: p.y - f.y * s * 0.45 };
        foam += arc({ x: up.x + n.x * s * 0.5, y: up.y + n.y * s * 0.5 }, { x: up.x - f.x * s * 0.25, y: up.y - f.y * s * 0.25 }, { x: up.x - n.x * s * 0.5, y: up.y - n.y * s * 0.5 });
        for (const sd of [-1, 1]) {
          const q = { x: p.x + n.x * sd * s * 0.4, y: p.y + n.y * sd * s * 0.4 };
          const L = 1.1 + rng() * 1.1;
          const e = { x: q.x + f.x * L + n.x * sd * L * 0.25, y: q.y + f.y * L + n.y * sd * L * 0.25 };
          ripples += arc(q, { x: (q.x + e.x) / 2 + f.x * 0.1, y: (q.y + e.y) / 2 + f.y * 0.1 }, e);
        }
        if (rng() < 0.6) add(['foam'], { x: p.x + f.x * s * 0.6, y: p.y + f.y * s * 0.6 }, 0.9 + rng() * 0.5, Math.atan2(f.y, f.x));
      } else if (b.k === 'log') {
        add(['log'], p, b.r * 2, a, b.r * 0.72, false);
        // (foam at the end out in the current)
        const ends = [-1, 1].map((sd) => ({ x: p.x + u.x * b.r * 0.9 * sd, y: p.y + u.y * b.r * 0.9 * sd }));
        const tip = flowAt(ends[0]).d < flowAt(ends[1]).d ? ends[0] : ends[1];
        const f = flowAt(tip).u;
        foam += arc({ x: tip.x - f.x * 0.5 - f.y * 0.35, y: tip.y - f.y * 0.5 + f.x * 0.35 }, { x: tip.x - f.x * 0.8, y: tip.y - f.y * 0.8 }, { x: tip.x - f.x * 0.5 + f.y * 0.35, y: tip.y - f.y * 0.5 - f.x * 0.35 });
      } else if (b.k === 'reeds') {
        // A reed bed along the edge: long grass in clumps, cattails among them, tufts behind.
        for (let t = -b.r; t <= b.r; t += 0.32) {
          const side = (rng() - 0.5) * 1.3;
          const q = { x: p.x + u.x * t - u.y * side, y: p.y + u.y * t + u.x * side };
          add(rng() < 0.72 ? ['grass', 'tuft'] : ['tuft'], q, 0.55 + rng() * 0.45, (rng() - 0.5) * 1.2);
          if (rng() < 0.45) add(['reeds', 'grass'], { x: q.x + (rng() - 0.5) * 0.4, y: q.y + (rng() - 0.5) * 0.4 }, 0.5 + rng() * 0.25, rng() * Math.PI * 2);
        }
      } else if (b.k === 'bush') add(['bush', 'tuft'], p, b.r * 2, rng() * Math.PI * 2);
      else if (b.k === 'stones') add(['stone', 'pebbles'], p, Math.max(0.45, b.r * 2 + 0.1), rng() * Math.PI * 2);
      else if (b.k === 'mud' || b.k === 'ford') {
        // Pebbles and the odd stone on the bare mud.
        const n = Math.round(2 + b.r * 1.5);
        for (let j = 0; j < n; j++) {
          const t = (rng() - 0.5) * 2 * (b.r + 0.4);
          const side = (rng() - 0.5) * 1.6;
          const q = { x: p.x + u.x * t - u.y * side, y: p.y + u.y * t + u.x * side };
          if (waterAt(q.x, q.y) < 0.5) add(rng() < 0.7 ? ['pebbles'] : ['stone', 'pebbles'], q, 0.4 + rng() * 0.3, rng() * Math.PI * 2);
        }
      }
    }
  });
  return { decor: out, ripples, foam };
}

