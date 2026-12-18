// The stream through a village, as a real one: wider in the pools at its bends, narrower where it
// runs straight and fast, spread wide and shallow at a ford where a lane or a track wades over; and
// what is in and along it, each for a reason: rocks at the bends and in the runs, a fallen tree
// from the wood by its bank, reeds in the slow water, bushes leaning over the banks, the bank
// trodden to mud where people and beasts go down to drink, stepping stones at the ford (or a
// footbridge of logs over it).

import type { Point } from '../geometry.ts';
import type { Feature, StreamBit } from '../places.ts';
import { makeNoise, makeRng } from '../random.ts';
import { distToPolyline, nearestOnLine, r2, rect, walker } from '../shapes.ts';
import { LOT } from '../settle.ts';
import type { Yarded } from './yards.ts';

export function stream(village: Yarded) {
  const { bridges, features, grid, h, lots, river, riverW, seed, w } = village;
  const water = features.find((f): f is Extract<Feature, { t: 'water' }> => f.t === 'water');
  if (!river || !water) return;
  const rng = makeRng(seed ^ 0x5714);
  const noise = makeNoise(seed ^ 0x2e11);
  const way = walker(river);
  const L = way.length;
  const nearBridge = (p: Point, d: number) => bridges.some((b) => distToPolyline(p, [b.a, b.b]) < d + b.w / 2);
  const roads = features.filter((f): f is Extract<Feature, { t: 'road' }> => f.t === 'road');
  const onRoad = (p: Point, m: number) => roads.some((r) => distToPolyline(p, r.pts) < r.w / 2 + m);

  // ---- along it, a square at a time: where it bends (which way), how wide it is there ----
  const step = 1;
  const n = Math.floor(L / step);
  const at = Array.from({ length: n + 1 }, (_, i) => way.at(i * step));
  const turn = at.map((_, i) => {
    const a = at[Math.max(0, i - 4)].dir;
    const b = at[Math.min(n, i + 4)].dir;
    return Math.atan2(Math.sin(b - a), Math.cos(b - a)) / 8;
  });
  // (how sharp each bend is, against this stream's sharpest: 1 at its sharpest bends)
  const sorted = turn.map(Math.abs).sort((a, b) => a - b);
  const sharp = Math.max(0.02, sorted[Math.floor(sorted.length * 0.9)] ?? 0.02);
  const bendAt = (k: number) => Math.min(1, Math.abs(turn[k]) / sharp);
  // A ford: where a way on each side comes near the water far from any bridge, a track wades over
  // (the short cut folk take rather than the long way round by the bridge).
  const bits: StreamBit[] = [];
  let ford: { s: number } | null = null;
  {
    const ways = roads.filter((r) => !(r.path && r.w < 1.2));
    // (a leg of the track: over open ground or a road, clear of houses, yards and fields)
    const legOk = (a: Point, b: Point) => {
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      for (let d = 0; d <= len; d += 0.5) {
        const p = { x: a.x + ((b.x - a.x) * d) / len, y: a.y + ((b.y - a.y) * d) / len };
        if (![0, 1, 3].includes(grid.get(p.x, p.y)) || (d > 1 && distToPolyline(p, river) < riverW / 2 + 1)) return false;
      }
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      return !lots.hits(rect(mid.x, mid.y, len, 1.2, Math.atan2(b.y - a.y, b.x - a.x)), 0.2, [LOT.building, LOT.yard, LOT.prop, LOT.field]);
    };
    let best: { k: number; legs: [Point, Point][]; cost: number } | null = null;
    for (let k = 8; k < n - 8; k += 3) {
      const { p, dir } = at[k];
      if (p.x < 8 || p.y < 8 || p.x > w - 8 || p.y > h - 8 || nearBridge(p, 16)) continue;
      const nx = -Math.sin(dir);
      const ny = Math.cos(dir);
      const legs: [Point, Point][] = [];
      let cost = 0;
      for (const sd of [1, -1]) {
        const bank = { x: p.x + nx * sd * (riverW / 2 + 1.2), y: p.y + ny * sd * (riverW / 2 + 1.2) };
        let to: { d: number; q: Point } | null = null;
        for (const o of ways) {
          const m = nearestOnLine(bank, o.pts);
          if ((m.q.x - p.x) * nx * sd + (m.q.y - p.y) * ny * sd > 0 && m.d < 30 && (!to || m.d < to.d)) to = m;
        }
        if (!to) break;
        legs.push([bank, to.q]);
        cost += to.d;
      }
      // (worth it only where the bridge is the long way round)
      const round = Math.min(...bridges.map((b) => Math.hypot(b.a.x - p.x, b.a.y - p.y)), 999) * 2;
      if (legs.length < 2 || round < cost * 1.3 || (best && cost >= best.cost)) continue;
      if (legs.every(([a, b]) => Math.hypot(b.x - a.x, b.y - a.y) < 0.5 || legOk(a, b))) best = { k, legs, cost };
    }
    if (best) {
      for (const [a, b] of best.legs) if (Math.hypot(b.x - a.x, b.y - a.y) >= 0.5) features.push({ t: 'road', pts: [b, a].map((p) => ({ x: r2(p.x), y: r2(p.y) })), w: 1.3, path: true });
      // About half the tracks cross on a narrow bridge of logs from bank to bank instead (a
      // footpath's bridge; roads get plank ones), where the stream keeps its width.
      if (makeRng(seed ^ 0xb21d)() < 0.5) {
        const [a, b] = best.legs.map(([bank]) => ({ x: r2(bank.x), y: r2(bank.y) }));
        const log = { a, b, w: 1.6 };
        bridges.push(log);
        features.push({ t: 'bridge', ...log, kind: 'log' });
      } else ford = { s: best.k * step };
    }
  }

  // ---- its width: pools at the bends, runs where it goes straight, wide and shallow at the
  // ford; as it is under a bridge ----
  const widthAt = (s: number, p: Point) => {
    const k = Math.max(0, Math.min(n, Math.round(s / step)));
    const bend = bendAt(k);
    let f = 0.84 + 0.36 * bend + 0.24 * (noise(p.x, p.y, 14) - 0.5);
    if (ford) f = Math.max(f, 1.3 - Math.abs(s - ford.s) / 12);
    if (nearBridge(p, 5)) f = 1;
    return riverW * Math.max(0.68, Math.min(1.35, f));
  };
  const cum = [0];
  for (let i = 1; i < river.length; i++) cum.push(cum[i - 1] + Math.hypot(river[i].x - river[i - 1].x, river[i].y - river[i - 1].y));
  const ws = river.map((p, i) => widthAt(cum[i], p));
  // (eased, so it widens and narrows over a few strides)
  water.ws = ws.map((_, i) => {
    let s = 0;
    let wt = 0;
    for (let j = Math.max(0, i - 3); j <= Math.min(ws.length - 1, i + 3); j++) {
      const q = 4 - Math.abs(j - i);
      s += ws[j] * q;
      wt += q;
    }
    return r2(s / wt);
  });
  const wAt = (k: number) => widthAt(k * step, at[k].p);
  const side = (k: number, o: number) => {
    const { p, dir } = at[k];
    return { x: p.x - Math.sin(dir) * o, y: p.y + Math.cos(dir) * o };
  };
  const clear = (p: Point, m: number) => !nearBridge(p, 3) && !onRoad(p, m) && !lots.hits(rect(p.x, p.y, 1, 1, 0), m, [LOT.building, LOT.yard, LOT.prop]) && p.x > 1 && p.y > 1 && p.x < w - 1 && p.y < h - 1;
  const push = (b: StreamBit) => bits.push({ ...b, x: r2(b.x), y: r2(b.y), r: r2(b.r), ...(b.a !== undefined ? { a: r2(b.a) } : {}) });

  // ---- the ford: the shallows across, stepping stones over, the banks trodden to mud ----
  if (ford) {
    const k = Math.round(ford.s / step);
    const { p, dir } = at[k];
    const half = wAt(k) / 2;
    push({ k: 'ford', x: p.x, y: p.y, r: half + 0.6, a: dir + Math.PI / 2, why: 'track' });
    const stones = Math.max(3, Math.round((half * 2) / 1.1));
    for (let j = 0; j < stones; j++) {
      const o = -half + 0.5 + ((half * 2 - 1) * j) / Math.max(1, stones - 1);
      const q = side(k, o);
      push({ k: 'stones', x: q.x + rng.range(-0.25, 0.25), y: q.y + rng.range(-0.25, 0.25), r: rng.range(0.3, 0.45), why: 'ford' });
    }
    for (const sd of [1, -1]) {
      const q = side(Math.min(n, k + 1), sd * (half + 0.3));
      push({ k: 'mud', x: q.x, y: q.y, r: rng.range(1.4, 2), a: dir, why: 'ford' });
    }
  }

  // ---- along the banks ----
  const trees = features.filter((f): f is Extract<Feature, { t: 'tree' }> => f.t === 'tree');
  const treeNear = (p: Point, d: number) => trees.find((t) => Math.abs(t.x - p.x) < d && Math.abs(t.y - p.y) < d && Math.hypot(t.x - p.x, t.y - p.y) < d);
  const awayFromFord = (k: number, d: number) => !ford || Math.abs(k * step - ford.s) > d;
  let lastRock = -99;
  let lastReed = -99;
  let lastBush = [-99, -99];
  let logs = 0;
  for (let k = 3; k < n - 3; k++) {
    const p = at[k].p;
    if (p.x < 1 || p.y < 1 || p.x > w - 1 || p.y > h - 1 || nearBridge(p, 4) || !awayFromFord(k, 4)) continue;
    const half = wAt(k) / 2;
    const bend = turn[k];
    const outer = bend > 0 ? -1 : 1; // (the outside of the bend, where the current cuts)
    // Rocks: on the outside of the sharper bends, and scattered in the fast narrow runs.
    if (k - lastRock > 5) {
      if (bendAt(k) > 0.75 && rng.chance(0.5)) {
        for (let j = rng.int(1, 3); j > 0; j--) {
          const q = side(k + rng.int(-1, 1), outer * half * rng.range(0.45, 0.8));
          push({ k: 'rock', x: q.x, y: q.y, r: rng.range(0.3, 0.65), why: 'bend' });
        }
        lastRock = k;
      } else if (half * 2 < riverW * 0.86 && rng.chance(0.3)) {
        const q = side(k, half * rng.range(-0.6, 0.6));
        push({ k: 'rock', x: q.x, y: q.y, r: rng.range(0.25, 0.5), why: 'run' });
        lastRock = k;
      }
    }
    // Reeds in the slow water: the inside of a bend where it pools wide, at the edge.
    if (k - lastReed > 7 && half * 2 > riverW * 1.05 && bendAt(k) > 0.5 && rng.chance(0.6)) {
      const q = side(k, -outer * (half - 0.2));
      if (clear(q, 0.5)) {
        push({ k: 'reeds', x: q.x, y: q.y, r: rng.range(1.3, 2.3), a: at[k].dir, why: 'slow' });
        lastReed = k;
      }
    }
    // Bushes leaning out over each bank, thicker by a wood; none where a road or a house is.
    for (const [si, sd] of [[0, 1], [1, -1]] as const) {
      if (k - lastBush[si] < (treeNear(p, 8) ? 4 : 9) || !rng.chance(0.35)) continue;
      const q = side(k, sd * (half + rng.range(0, 0.5)));
      if (!clear(q, 1.2)) continue;
      push({ k: 'bush', x: q.x, y: q.y, r: rng.range(0.9, 1.6), why: treeNear(q, 6) ? 'wood' : 'bank' });
      lastBush[si] = k;
    }
    // A fallen tree from the wood by the bank, lying out into the water.
    if (logs < (L > 120 ? 2 : 1) && k % 3 === 0) {
      for (const sd of [1, -1]) {
        const bank = side(k, sd * (half + 0.4));
        const t = treeNear(bank, 3.5);
        if (!t || !clear(bank, 1) || !rng.chance(0.5)) continue;
        const len = Math.min(half * 2 * 0.8, rng.range(3, 5));
        const a = at[k].dir + sd * (Math.PI / 2 + rng.range(-0.5, 0.5)) + Math.PI;
        push({ k: 'log', x: bank.x + Math.cos(a) * len * 0.45, y: bank.y + Math.sin(a) * len * 0.45, r: len / 2, a, why: 'tree' });
        logs++;
        break;
      }
    }
  }
  // Mud where people and beasts go down to the water: the end of a lane or a path at the bank,
  // a pasture's fence by the stream.
  const down: [Point, StreamBit['why']][] = [];
  for (const r of roads) for (const e of [r.pts[0], r.pts[r.pts.length - 1]]) down.push([e, 'lane']);
  for (const f of features) if (f.t === 'fence' && f.look === 'rail') for (const e of f.pts) down.push([e, 'pasture']);
  const muddy: Point[] = [];
  for (const [e, why] of down) {
    const q = nearestOnLine(e, river);
    if (q.d > riverW / 2 + (why === 'lane' ? 3.5 : 4.5) || nearBridge(q.q, 3) || muddy.some((m) => Math.hypot(m.x - q.q.x, m.y - q.q.y) < 8)) continue;
    const k = Math.max(0, Math.min(n, Math.round(alongOf(at, q.q) / step)));
    if (!awayFromFord(k, 4)) continue;
    const sd = Math.sign((e.x - q.q.x) * -Math.sin(at[k].dir) + (e.y - q.q.y) * Math.cos(at[k].dir)) || 1;
    const m = side(k, sd * (wAt(k) / 2 + 0.2));
    muddy.push(q.q);
    push({ k: 'mud', x: m.x, y: m.y, r: rng.range(1.3, 2), a: at[k].dir, why });
  }
  if (bits.length) water.bits = bits;
}

/** How far along a stream (sampled a square apart) the point of it nearest p is. */
function alongOf(at: { p: Point }[], p: Point) {
  let best = 0;
  let bd = Infinity;
  for (let i = 0; i < at.length; i++) {
    const d = Math.hypot(at[i].p.x - p.x, at[i].p.y - p.y);
    if (d < bd) [bd, best] = [d, i];
  }
  return best;
}
