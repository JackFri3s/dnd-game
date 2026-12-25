// Worn in by use, once everything stands: roads as wide as the carts and the walls around them let
// them be, and the square as the open ground left between the buildings that face it.

import type { Point } from '../geometry.ts';
import type { Feature } from '../places.ts';
import { makeNoise, makeRng } from '../random.ts';
import { rampartSolids } from '../rampart.ts';
import { boxOf, distToPolyline, distToSegment, nearestOnLine, overlaps, partOutline, pointInPoly, r2, rect, traceOutlines } from '../shapes.ts';
import { simplifyLine } from '../settle.ts';
import type { Yarded } from './yards.ts';

const CELL = 0.5;

/** A traced outline without the grid's stair steps: straight runs where it runs straight. */
const unstep = (loop: Point[], tol: number) => {
  // (in two halves, from its first point to the point furthest from it and back)
  let far = 0;
  for (let i = 1; i < loop.length; i++) if (Math.hypot(loop[i].x - loop[0].x, loop[i].y - loop[0].y) > Math.hypot(loop[far].x - loop[0].x, loop[far].y - loop[0].y)) far = i;
  return [...simplifyLine(loop.slice(0, far + 1), tol).slice(0, -1), ...simplifyLine([...loop.slice(far), loop[0]], tol).slice(0, -1)];
};

/** A fine grid over the map (half a square a cell) of what stands in the way. */
class Raster {
  readonly W: number;
  readonly H: number;
  readonly on: Uint8Array;
  constructor(w: number, h: number) {
    this.W = Math.ceil(w / CELL);
    this.H = Math.ceil(h / CELL);
    this.on = new Uint8Array(this.W * this.H);
  }
  poly(poly: Point[], pad = 0) {
    const xs = poly.map((p) => p.x);
    const ys = poly.map((p) => p.y);
    const loop = [...poly, poly[0]];
    for (let y = Math.max(0, Math.floor((Math.min(...ys) - pad) / CELL)); y <= Math.min(this.H - 1, (Math.max(...ys) + pad) / CELL); y++)
      for (let x = Math.max(0, Math.floor((Math.min(...xs) - pad) / CELL)); x <= Math.min(this.W - 1, (Math.max(...xs) + pad) / CELL); x++) {
        const c = { x: (x + 0.5) * CELL, y: (y + 0.5) * CELL };
        if (pointInPoly(c, poly) || (pad > 0 && distToPolyline(c, loop) < pad)) this.on[y * this.W + x] = 1;
      }
  }
  line(pts: Point[], r: number) {
    for (let i = 0; i < pts.length - 1; i++) {
      const [a, b] = [pts[i], pts[i + 1]];
      for (let y = Math.max(0, Math.floor((Math.min(a.y, b.y) - r) / CELL)); y <= Math.min(this.H - 1, (Math.max(a.y, b.y) + r) / CELL); y++)
        for (let x = Math.max(0, Math.floor((Math.min(a.x, b.x) - r) / CELL)); x <= Math.min(this.W - 1, (Math.max(a.x, b.x) + r) / CELL); x++)
          if (distToSegment({ x: (x + 0.5) * CELL, y: (y + 0.5) * CELL }, a, b) < r) this.on[y * this.W + x] = 1;
    }
  }
  /** How far each cell is from the nearest cell that is on (in squares; two-pass chamfer). */
  distance(): Float32Array {
    const { W, H } = this;
    const d = new Float32Array(W * H);
    for (let i = 0; i < d.length; i++) d[i] = this.on[i] ? 0 : 1e6;
    const s = CELL;
    const g = CELL * Math.SQRT2;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        let v = d[i];
        if (x > 0) v = Math.min(v, d[i - 1] + s);
        if (y > 0) {
          v = Math.min(v, d[i - W] + s);
          if (x > 0) v = Math.min(v, d[i - W - 1] + g);
          if (x < W - 1) v = Math.min(v, d[i - W + 1] + g);
        }
        d[i] = v;
      }
    for (let y = H - 1; y >= 0; y--)
      for (let x = W - 1; x >= 0; x--) {
        const i = y * W + x;
        let v = d[i];
        if (x < W - 1) v = Math.min(v, d[i + 1] + s);
        if (y < H - 1) {
          v = Math.min(v, d[i + W] + s);
          if (x < W - 1) v = Math.min(v, d[i + W + 1] + g);
          if (x > 0) v = Math.min(v, d[i + W - 1] + g);
        }
        d[i] = v;
      }
    return d;
  }
  at(d: Float32Array, p: Point) {
    const x = Math.floor(p.x / CELL);
    const y = Math.floor(p.y / CELL);
    return x < 0 || y < 0 || x >= this.W || y >= this.H ? 0 : d[y * this.W + x];
  }
}

/** Points along a line about `step` apart (its own points kept). */
const resample = (pts: Point[], step: number) => {
  const out: Point[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    const n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / step));
    for (let k = 1; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  return out;
};

/** The index of the piece of a line nearest a point on it. */
const nearestIndex = (pts: Point[], q: Point) => {
  let best = 0;
  let bd = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const d = distToSegment(q, pts[i], pts[i + 1]);
    if (d < bd) [bd, best] = [d, i];
  }
  return best;
};

/** A building's footprint: its pieces (or its outline). */
const footprint = (b: Extract<Feature, { t: 'building' }>): Point[][] => (b.parts?.length ? b.parts.map((p) => partOutline(p)) : [b.poly]);

export function wear(village: Yarded) {
  const { crisp, entrances, features, h, seed, square, town, w } = village;
  if (town) return;
  const rampart = features.flatMap((f) => (f.t === 'rampart' ? rampartSolids(f) : []));
  const buildings = features.filter((f): f is Extract<Feature, { t: 'building' }> => f.t === 'building');
  const fences = features.filter((f): f is Extract<Feature, { t: 'fence' }> => f.t === 'fence');

  // ---- the square: the open ground between the buildings that face it, the yards behind them,
  // and the roads that come in (out a little way along each road: its mouth) ----
  const sqFeature = features.find((f): f is Extract<Feature, { t: 'square' }> => f.t === 'square');
  if (sqFeature) {
    // (only what stands near it matters)
    const near = boxOf(square, 12);
    const by = (pts: Point[]) => overlaps(boxOf(pts, 0), near);
    const walls = new Raster(w, h);
    for (const b of buildings) for (const p of footprint(b)) if (by(p)) walls.poly(p, 0.1);
    for (const f of fences) if (by(f.pts)) walls.line(f.pts, 0.3);
    for (const p of rampart) if (by(p)) walls.poly(p, 0.3);
    for (const f of features) {
      if ((f.t === 'field' || f.t === 'rock') && by(f.poly)) walls.poly(f.poly);
      else if (f.t === 'tree' && by([f])) walls.poly(rect(f.x, f.y, f.r, f.r, 0));
      else if (f.t === 'water') walls.line(f.pts, f.w / 2);
    }
    const loop = [...square, square[0]];
    // (how far past the planned edge it may reach: further for a loose square)
    const reach = 2.5 + (1 - crisp) * 2.5;
    const xs = square.map((p) => p.x);
    const ys = square.map((p) => p.y);
    const [x0, y0] = [Math.max(0, Math.floor((Math.min(...xs) - reach - 1) / CELL)), Math.max(0, Math.floor((Math.min(...ys) - reach - 1) / CELL))];
    const [x1, y1] = [Math.min(walls.W - 1, Math.ceil((Math.max(...xs) + reach + 1) / CELL)), Math.min(walls.H - 1, Math.ceil((Math.max(...ys) + reach + 1) / CELL))];
    const open = new Raster(w, h);
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const i = y * walls.W + x;
        if (walls.on[i]) continue;
        const c = { x: (x + 0.5) * CELL, y: (y + 0.5) * CELL };
        if (pointInPoly(c, square) || distToPolyline(c, loop) < reach) open.on[i] = 1;
      }
    // (no slivers: gaps between houses narrower than a cart are not the square)
    const shut = new Raster(w, h);
    for (let i = 0; i < shut.on.length; i++) shut.on[i] = open.on[i] ? 0 : 1;
    const inner = shut.distance();
    const kept = new Raster(w, h);
    for (let i = 0; i < kept.on.length; i++) kept.on[i] = inner[i] >= 1.6 ? 1 : 0;
    const grown = kept.distance();
    const area = new Uint8Array(open.on.length);
    for (let i = 0; i < area.length; i++) area[i] = open.on[i] && grown[i] <= 1.6 ? 1 : 0;
    const outlines = traceOutlines(open.W, open.H, (x, y) => area[y * open.W + x] === 1)
      .map((l) => l.map((p) => ({ x: p.x * CELL, y: p.y * CELL })))
      .filter((l) => l.length > 3);
    const mid = square.reduce((m, p) => ({ x: m.x + p.x / square.length, y: m.y + p.y / square.length }), { x: 0, y: 0 });
    const outline = outlines.find((l) => pointInPoly(mid, l)) ?? outlines.sort((a, b) => b.length - a.length)[0];
    if (outline) {
      // (along a house front it keeps the front's line; where nothing faces it, the edge runs
      // in long straight stretches from corner to corner, as feet cut across)
      const held = walls.distance();
      const fine = unstep(outline, 0.55);
      const free = fine.map((p) => walls.at(held, p) > 1.1);
      let first = free.findIndex((v) => !v);
      if (first < 0) first = 0;
      const turned = [...fine.slice(first), ...fine.slice(0, first)];
      const turnedFree = [...free.slice(first), ...free.slice(0, first)];
      const edge: Point[] = [];
      for (let i = 0; i < turned.length; ) {
        if (!turnedFree[i]) {
          edge.push(turned[i++]);
          continue;
        }
        let j = i;
        while (j < turned.length && turnedFree[j]) j++;
        const run = [edge[edge.length - 1] ?? turned[i], ...turned.slice(i, j), turned[j % turned.length]];
        edge.push(...simplifyLine(run, 1.6).slice(1, -1));
        i = j;
      }
      sqFeature.poly = (edge.length >= 3 ? edge : fine).map((p) => ({ x: r2(p.x), y: r2(p.y) }));
      // The worn middle: well in from the edge, where most feet and wheels go.
      const edgeD = (() => {
        const r = new Raster(w, h);
        for (let i = 0; i < r.on.length; i++) r.on[i] = area[i] ? 0 : 1;
        return r.distance();
      })();
      let most = 0;
      for (let i = 0; i < edgeD.length; i++) if (area[i] && edgeD[i] > most) most = edgeD[i];
      const cut = Math.max(1.5, most * 0.45);
      const cores = traceOutlines(open.W, open.H, (x, y) => area[y * open.W + x] === 1 && edgeD[y * open.W + x] >= cut)
        .map((l) => l.map((p) => ({ x: p.x * CELL, y: p.y * CELL })))
        .filter((l) => l.length > 3);
      const core = cores.sort((a, b) => b.length - a.length)[0];
      if (core) sqFeature.core = unstep(core, 0.7).map((p) => ({ x: r2(p.x), y: r2(p.y) }));
    }
  }

  // ---- roads that make sense: a lane running on past the last door it serves stops there; one
  // that only doubles a road close by (and serves no door that road doesn't) goes ----
  const doors = entrances.filter((e) => e.kind === 'building');
  {
    const ways = () => features.filter((f): f is Extract<Feature, { t: 'road' }> => f.t === 'road' && !f.path);
    const sq = sqFeature?.poly;
    const lanes = ways().filter((r) => r.w < 2);
    for (const r of lanes) {
      const others = ways().filter((o) => o !== r);
      const served = (p: Point) => doors.some((e) => Math.hypot(e.x - p.x, e.y - p.y) < 6.5);
      const along = resample(r.pts, 1);
      const meets = (p: Point) => p.x < 3 || p.y < 3 || p.x > w - 3 || p.y > h - 3 || others.some((o) => distToPolyline(p, o.pts) < o.w / 2 + 1.2) || features.some((f) => f.t === 'water' && distToPolyline(p, f.pts) < f.w / 2 + 3.5) || (sq ? pointInPoly(p, sq) || distToPolyline(p, [...sq, sq[0]]) < 1.5 : false);
      // (alongside another road for most of its length, running the same way: a second way to the
      // same place; not counting where it leaves or joins one)
      let beside = 0;
      for (let i = 4; i < along.length - 4; i++) {
        const p = along[i];
        const dir = Math.atan2(along[i + 1].y - along[i - 1].y, along[i + 1].x - along[i - 1].x);
        for (const o of others) {
          const n = nearestOnLine(p, o.pts);
          if (n.d > o.w / 2 + 7) continue;
          const j = nearestIndex(o.pts, n.q);
          const od = Math.atan2(o.pts[j + 1].y - o.pts[j].y, o.pts[j + 1].x - o.pts[j].x);
          if (Math.abs(Math.cos(dir - od)) > 0.8) {
            beside++;
            break;
          }
        }
      }
      const own = doors.filter((e) => distToPolyline(e, r.pts) < 4.5 && others.every((o) => distToPolyline(e, o.pts) > o.w / 2 + 6));
      if (beside > along.length * 0.7 && !own.length) {
        features.splice(features.indexOf(r), 1);
        continue;
      }
      // (a free end with no door near it: back to the last door, a stride on)
      for (const end of [1, 0]) {
        const pts = end ? along : [...along].reverse();
        if (meets(pts[pts.length - 1])) continue;
        let k = pts.length - 1;
        while (k > 0 && !served(pts[k]) && !meets(pts[k])) k--;
        const keep = pts.slice(0, Math.min(pts.length, k + 3));
        if (keep.length < 4) {
          features.splice(features.indexOf(r), 1);
          break;
        }
        const line = simplifyLine(end ? keep : [...keep].reverse(), 0.06);
        r.pts = line.map((p) => ({ x: r2(p.x), y: r2(p.y) }));
        along.splice(0, along.length, ...resample(r.pts, 1));
      }
    }
  }

  // ---- roads end where they meet the square: its open ground runs up to the houses, the roads
  // run out into it a stride and stop ----
  if (sqFeature) {
    const sq = sqFeature.poly;
    const loop = [...sq, sq[0]];
    for (const r of features.filter((f): f is Extract<Feature, { t: 'road' }> => f.t === 'road' && !f.path)) {
      const along = resample(r.pts, 0.5);
      const deep = along.map((p) => pointInPoly(p, sq) && distToPolyline(p, loop) > 1.2);
      if (!deep.some(Boolean)) continue;
      const pieces: Point[][] = [];
      let cur: Point[] = [];
      for (const [i, p] of along.entries()) {
        if (deep[i]) {
          if (cur.length) pieces.push(cur);
          cur = [];
        } else cur.push(p);
      }
      if (cur.length) pieces.push(cur);
      const kept = pieces.filter((q) => q.length >= 5).map((q) => simplifyLine(q, 0.06).map((p) => ({ x: r2(p.x), y: r2(p.y) })));
      const at = features.indexOf(r);
      features.splice(at, 1, ...kept.map((pts) => ({ ...r, pts })));
    }
  }

  // ---- roads: wider where carts turn or wait (briefly, where roads meet and before the inn),
  // narrower where they squeeze between buildings; never wider than the room there is ----
  const blocks = new Raster(w, h);
  for (const b of buildings) for (const p of footprint(b)) blocks.poly(p);
  for (const f of fences) blocks.line(f.pts, 0.2);
  for (const p of rampart) blocks.poly(p);
  for (const f of features) {
    if (f.t === 'well') blocks.poly(rect(f.x, f.y, 1.5, 1.5, 0));
    else if (f.t === 'stall') blocks.poly(rect(f.x, f.y, f.w, f.h, f.a));
    else if (f.t === 'furniture' && f.bid) blocks.poly(rect(f.x, f.y, f.w * 0.8, f.h * 0.8, f.a));
  }
  const room = blocks.distance();
  const roads = features.filter((f): f is Extract<Feature, { t: 'road' }> => f.t === 'road' && !f.path);
  const inns = doors.filter((e) => e.building === 'inn');
  const sqLoop = sqFeature ? [...sqFeature.poly, sqFeature.poly[0]] : null;
  const noise = makeNoise(seed ^ 0x77e1);
  const boxes = roads.map((o) => boxOf(o.pts, 7));
  for (const r of roads) {
    // (its own points, and more between them about every two squares)
    const along = resample(r.pts, 2);
    const pts: Point[] = [];
    const ws: number[] = [];
    for (const p of along) {
      let want = r.w * (1 + 0.24 * (noise(p.x, p.y, 9) - 0.5));
      // (where another road comes in, the corner is cut and worn wide)
      for (const [j, o] of roads.entries()) {
        const bx = boxes[j];
        if (o === r || p.x < bx[0] || p.y < bx[1] || p.x > bx[2] || p.y > bx[3]) continue;
        const d = distToPolyline(p, o.pts);
        if (d < 5) want += r.w * 0.35 * Math.max(0, 1 - Math.max(0, d - o.w / 2) / 3);
      }
      // (and where it opens into the square: its mouth)
      if (sqLoop) {
        const d = distToPolyline(p, sqLoop);
        if (d < 4) want += r.w * 0.35 * (1 - d / 4);
      }
      for (const e of doors) {
        const d = Math.hypot(e.x - p.x, e.y - p.y) - r.w / 2;
        if (d < 2) want += 0.25 * (1 - Math.max(0, d) / 2);
      }
      for (const e of inns) {
        const d = Math.hypot(e.x - p.x, e.y - p.y) - r.w / 2;
        if (d < 5) want += 1.1 * (1 - Math.max(0, d) / 5);
      }
      // (between buildings close on both sides: squeezed)
      const space = blocks.at(room, p);
      if (space < r.w / 2 + 1) want *= 0.85;
      want = Math.min(want, 2 * (space - 0.2), r.w * 1.6);
      pts.push(p);
      ws.push(Math.max(want, Math.max(1.1, r.w * 0.7)));
    }
    // (eased along, so it swells and narrows over a few strides, not in steps)
    const eased = ws.map((_, k) => {
      let sum = 0;
      let wt = 0;
      for (let j = Math.max(0, k - 2); j <= Math.min(ws.length - 1, k + 2); j++) {
        const q = 3 - Math.abs(j - k);
        sum += ws[j] * q;
        wt += q;
      }
      return sum / wt;
    });
    // (points kept only where it bends or its width changes)
    const keepPts: Point[] = [pts[0]];
    const keepWs: number[] = [eased[0]];
    let a = 0;
    for (let k = 1; k < pts.length - 1; k++) {
      const b = k + 1;
      let fine = true;
      for (let j = a + 1; j <= k && fine; j++) {
        const t = (j - a) / (b - a);
        const ex = pts[a].x + (pts[b].x - pts[a].x) * t;
        const ey = pts[a].y + (pts[b].y - pts[a].y) * t;
        fine = Math.hypot(pts[j].x - ex, pts[j].y - ey) < 0.08 && Math.abs(eased[j] - (eased[a] + (eased[b] - eased[a]) * t)) < 0.12;
      }
      if (!fine) {
        keepPts.push(pts[k]);
        keepWs.push(eased[k]);
        a = k;
      }
    }
    keepPts.push(pts[pts.length - 1]);
    keepWs.push(eased[eased.length - 1]);
    r.pts = keepPts.map((p) => ({ x: r2(p.x), y: r2(p.y) }));
    r.ws = keepWs.map((v) => r2(v));
  }

  // ---- footpaths trodden across the grass: from doors set back from the road out to it, and
  // short cuts where walking round by the roads is the long way ----
  const pr = makeRng(seed ^ 0x9a7b);
  const wet = (p: Point) => features.some((f) => (f.t === 'field' && pointInPoly(p, f.poly)) || (f.t === 'water' && distToPolyline(p, f.pts) < f.w / 2 + 0.6));
  // (clear all along: nothing in the way, no field or water, not through the square)
  const clear = (a: Point, b: Point, skip: number) => {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    for (let t = skip; t <= len - 0.3; t += 0.5) {
      const p = { x: a.x + ((b.x - a.x) * t) / len, y: a.y + ((b.y - a.y) * t) / len };
      if (blocks.at(room, p) < 0.7 || wet(p) || (sqFeature && pointInPoly(p, sqFeature.poly))) return false;
    }
    return true;
  };
  const sq = sqFeature?.poly;
  const paths: Point[][] = [];
  for (const e of doors) {
    if (sq && distToPolyline(e, [...sq, sq[0]]) < 3) continue;
    let best = { d: Infinity, q: e as Point, r: roads[0] };
    for (const [j, r] of roads.entries()) {
      const bx = boxes[j];
      if (e.x < bx[0] - 8 || e.y < bx[1] - 8 || e.x > bx[2] + 8 || e.y > bx[3] + 8) continue;
      const n = nearestOnLine(e, r.pts);
      if (n.d - r.w / 2 < best.d) best = { d: n.d - r.w / 2, q: n.q, r };
    }
    if (best.d < 2.6 || best.d > 14) continue;
    // (to the road's edge, a little off straight now and then)
    const k = (best.d - 0.2) / (best.d + best.r.w / 2);
    const end = { x: e.x + (best.q.x - e.x) * k + pr.range(-0.6, 0.6), y: e.y + (best.q.y - e.y) * k + pr.range(-0.6, 0.6) };
    if (!clear(e, end, 0.8)) continue;
    const mid = { x: (e.x + end.x) / 2 + pr.range(-0.4, 0.4), y: (e.y + end.y) / 2 + pr.range(-0.4, 0.4) };
    paths.push(best.d > 6 ? [e, mid, end] : [e, end]);
  }
  // Short cuts: between two roads that meet, across the grass in the corner between them, where
  // going round by the corner is well over twice as far.
  let cuts = 0;
  for (let i = 0; i < roads.length && cuts < 3; i++)
    for (let j = i + 1; j < roads.length && cuts < 3; j++) {
      const [a, b] = [roads[i], roads[j]];
      if (!overlaps(boxes[i], boxes[j])) continue;
      // (where they meet)
      let meet: Point | null = null;
      let md = Infinity;
      for (const p of a.pts) {
        const n = nearestOnLine(p, b.pts);
        if (n.d < md) [md, meet] = [n.d, n.q];
      }
      if (!meet || md > (a.w + b.w) / 2 + 1) continue;
      for (let tries = 0; tries < 6; tries++) {
        const p = a.pts[pr.int(0, a.pts.length - 1)];
        const q = b.pts[pr.int(0, b.pts.length - 1)];
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        const round = Math.hypot(p.x - meet.x, p.y - meet.y) + Math.hypot(q.x - meet.x, q.y - meet.y);
        if (d < 8 || d > 22 || round < d * 2.2) continue;
        const ua = { x: (q.x - p.x) / d, y: (q.y - p.y) / d };
        const s0 = { x: p.x + ua.x * (a.w / 2 - 0.2), y: p.y + ua.y * (a.w / 2 - 0.2) };
        const s1 = { x: q.x - ua.x * (b.w / 2 - 0.2), y: q.y - ua.y * (b.w / 2 - 0.2) };
        if (!clear(s0, s1, 0.4)) continue;
        // (trodden a little crooked)
        const bend = { x: (s0.x + s1.x) / 2 - ua.y * pr.range(-1.2, 1.2), y: (s0.y + s1.y) / 2 + ua.x * pr.range(-1.2, 1.2) };
        if (!clear(s0, bend, 0.4) || !clear(bend, s1, 0)) continue;
        paths.push([s0, bend, s1]);
        cuts++;
        break;
      }
    }
  for (const pts of paths) features.push({ t: 'road', pts: pts.map((p) => ({ x: r2(p.x), y: r2(p.y) })), w: 1, path: true });

  // ---- every fence joined to something: a fence that stops short of a house, another fence or
  // a field's edge runs on to it (never across a road); a gateway's two posts face each other ----
  const outlines = buildings.flatMap(footprint).map((q) => ({ line: [...q, q[0]], box: boxOf(q, 3) }));
  const lines = [...fences.filter((f) => !f.stone).map((f) => ({ of: f as Feature, line: f.pts })), ...features.flatMap((f) => (f.t === 'field' ? [{ of: f, line: [...f.poly, f.poly[0]] }] : []))].map((o) => ({ ...o, box: boxOf(o.line, 3) }));
  const inBox = (p: Point, b: number[]) => p.x >= b[0] && p.y >= b[1] && p.x <= b[2] && p.y <= b[3];
  for (const f of fences) {
    if (f.stone) continue;
    for (const end of [0, 1]) {
      const e = end ? f.pts[f.pts.length - 1] : f.pts[0];
      let best: { d: number; q: Point } = { d: 3, q: e };
      let gate = false;
      for (const o of outlines) if (inBox(e, o.box)) {
        const n = nearestOnLine(e, o.line);
        if (n.d < best.d) best = n;
      }
      for (const o of lines) {
        if (o.of === f || !inBox(e, o.box)) continue;
        const n = nearestOnLine(e, o.line);
        if (n.d < best.d) best = n;
        // (the other post of a gateway)
        const ends = o.line[0] === o.line[o.line.length - 1] ? [] : [o.line[0], o.line[o.line.length - 1]];
        if (ends.some((q) => Math.hypot(q.x - e.x, q.y - e.y) < 2.2)) gate = true;
      }
      const other = end ? f.pts[0] : f.pts[f.pts.length - 1];
      if (f.pts.length > 2 && Math.hypot(other.x - e.x, other.y - e.y) < 2.2) gate = true;
      if (best.d < 0.3 || gate || best.d >= 3) continue;
      const mid = { x: (e.x + best.q.x) / 2, y: (e.y + best.q.y) / 2 };
      if (roads.some((r) => distToPolyline(mid, r.pts) < r.w / 2 + 0.3)) continue;
      const q = { x: r2(best.q.x), y: r2(best.q.y) };
      f.pts = end ? [...f.pts, q] : [q, ...f.pts];
    }
  }
}
