// A village's roads: the main road through it, side roads, lanes making blocks of houses, back
// lanes round the square, and the river's line.

import { dist, type Point } from '../geometry.ts';
import { angleDiff, boxOf, chaikin, distToPolyline, nearestOnLine, toEdge, walker, wobblyPath } from '../shapes.ts';
import type { Start } from './start.ts';

/** A road or a lane: its middle line and its width (lanes are the narrow ones between blocks). */
export type Way = { pts: Point[]; w: number; lane?: boolean };

export function layRoads(village: Start) {
  const { R, c, clampIn, ctx, f, h, insideRing, ringOf, rng, shapeRng, sqShape, town, w } = village;
  // ---- roads: a main road through the village, branches, and lanes (whole squares wide) ----
  const roads: Way[] = [];
  const mainA = rng.range(-0.4, 0.4);
  const mainPts = [...wobblyPath(rng, toEdge(c, mainA + Math.PI, w, h), c, 5, 9), ...wobblyPath(rng, c, toEdge(c, mainA, w, h), 5, 9).slice(1)];
  roads.push({ pts: chaikin(mainPts, 3), w: 3 });
  const usedAngles = [mainA, mainA + Math.PI];
  const branches = town ? rng.int(3, 5) : ctx.size === 'small' ? rng.int(1, 2) : ctx.size === 'medium' ? rng.int(2, 3) : rng.int(3, 4);
  // (a wedge-shaped square: the first side road forks off from the middle, square off the main road)
  const forkSide = shapeRng.chance(0.5) ? 1 : -1;
  for (let i = 0; i < branches; i++) {
    let a = rng.range(0, Math.PI * 2);
    for (let tries = 0; tries < 30 && !usedAngles.every((u) => angleDiff(a, u) > 0.75); tries++) a = rng.range(0, Math.PI * 2);
    if (sqShape === 'wedge' && i === 0) a = mainA + forkSide * (Math.PI / 2 + shapeRng.range(-0.25, 0.25));
    usedAngles.push(a);
    // (villages: the side roads leave the main road out past the square, so its sides are lined
    // with houses; now and then one leaves from the middle of a side, a T)
    let from = c;
    if (!town && !(i === 0 && (rng.chance(0.4) || sqShape === 'wedge'))) {
      const mw = walker(roads[0].pts);
      let dC = 0;
      for (let d = 0, best = Infinity; d < mw.length; d += 1) {
        const e = dist(mw.at(d).p, c);
        if (e < best) [best, dC] = [e, d];
      }
      const t = rng.range(15, 15 + R * 0.6);
      const sAt = mw.at(Math.max(4, Math.min(mw.length - 4, dC + (Math.cos(a - mainA) > 0 ? t : -t))));
      from = sAt.p;
    }
    const end = rng.chance(0.7) ? toEdge(from, a, w, h) : clampIn({ x: from.x + Math.cos(a) * R * rng.range(town ? 1.8 : 1.4, town ? 2.6 : 2.2), y: from.y + Math.sin(a) * R * rng.range(town ? 1.8 : 1.4, town ? 2.6 : 2.2) }, 4);
    roads.push({ pts: chaikin(wobblyPath(rng, from, end, 4, 8), 3), w: 2.5 });
  }
  // The square in the middle (its size first: lanes and the river keep off it).
  // (a long market place along the main road, sized for its stalls: half its length and depth)
  const sqL0 = town ? rng.range(12, 14) : f.market ? rng.range(8.5, 9.5) : rng.range(7.5, 8.5);
  const sqD0 = town ? rng.range(9.2, 10) : f.market ? rng.range(7.6, 8) : rng.range(7.2, 7.6);
  // (half its length along the main road, and half its depth across it)
  const [sqL, sqD] = town
    ? [sqL0, sqD0]
    : sqShape === 'long'
      ? [shapeRng.range(10.5, 12.5), shapeRng.range(6.2, 7)]
      : sqShape === 'oval'
        ? [shapeRng.range(9, 10.5), shapeRng.range(7.2, 8.2)]
        : sqShape === 'wedge'
          ? [shapeRng.range(9, 10.5), shapeRng.range(6.8, 7.6)]
          : sqShape === 'L'
            ? [shapeRng.range(9.5, 11), shapeRng.range(6.5, 7.2)]
            : sqShape === 'widening'
              ? [shapeRng.range(10, 12), shapeRng.range(6.5, 7.5)]
              : [sqL0, sqD0];
  // (how far out it reaches from the middle at most)
  const sqR = town ? sqL : sqShape === 'wedge' || sqShape === 'L' ? Math.max(sqL, sqD * 2) : sqShape === 'widening' ? sqL * 1.3 : sqL;

  // ---- a river (worked out before the lanes, so they can stop at it) ----
  let river: Point[] | null = null;
  let riverW = 0;
  if (f.river) {
    riverW = rng.range(4.5, 6.5);
    // (clear of the square, whichever way it wanders)
    const rx = c.x + (rng.chance(0.5) ? 1 : -1) * (sqR + riverW / 2 + 9 + rng.range(0, R * 0.5));
    river = chaikin(wobblyPath(rng, { x: rx + rng.range(-6, 6), y: -2 }, { x: rx + rng.range(-6, 6), y: h + 2 }, 7, 11), 3);
  }

  // ---- lanes: from a road, square off it, on until they meet another road (making blocks of
  // houses between them), or end in a yard. Towns: they stay inside the wall, and one runs round
  // just inside it (in pieces, so it can stop at a river). ----
  if (town) {
    // (just inside the wall: the wall walk, no houses between it and the wall)
    const inner = ringOf(R * 1.4 - 3.2, R * 1.25 - 3.2, 8);
    if (inner.length) {
      const n = inner.length;
      for (let k = 0; k < 6; k++) {
        const from = Math.floor((k / 6) * n + n * 0.01);
        const to = Math.floor(((k + 1) / 6) * n - n * 0.01);
        roads.push({ pts: Array.from({ length: to - from + 1 }, (_, i) => inner[(from + i) % n]), w: 2, lane: true });
      }
    }
  }
  const laneTarget = (town ? { small: 14, medium: 22, large: 32 } : { small: 4, medium: 8, large: 13 })[ctx.size];
  const starts: Point[] = [];
  // Each road in short pieces with boxes round them, so a lane only looks at the pieces nearby.
  const chunks = new Map<Way, { pts: Point[]; box: number[] }[]>();
  const chunksOf = (o: Way) => {
    let list = chunks.get(o);
    if (!list) {
      list = [];
      for (let i = 0; i < o.pts.length - 1; i += 8) {
        const pts = o.pts.slice(i, i + 9);
        list.push({ pts, box: boxOf(pts, 0) });
      }
      chunks.set(o, list);
    }
    return list;
  };
  const roadNear = (p: Point, o: Way, reach: number) => {
    let best = { d: Infinity, q: p };
    for (const ch of chunksOf(o)) {
      if (p.x < ch.box[0] - reach || p.x > ch.box[2] + reach || p.y < ch.box[1] - reach || p.y > ch.box[3] + reach) continue;
      const n = nearestOnLine(p, ch.pts);
      if (n.d < best.d) best = n;
    }
    return best;
  };
  for (let tries = 0, lanes = 0; lanes < laneTarget && tries < laneTarget * 14; tries++) {
    const r = tries % 3 === 2 && roads.some((x) => x.lane) ? rng.pick(roads.filter((x) => x.lane)) : rng.pick(roads.filter((x) => !x.lane));
    const walk = walker(r.pts);
    const s = walk.at(rng.range(0, walk.length));
    const dc = dist(s.p, c);
    if (dc < sqR + 6 || (town ? !insideRing(s.p, 9) : dc > R * 1.4)) continue;
    // (lanes leave a road at least a block apart)
    if (starts.some((q) => dist(q, s.p) < (town ? 17 : 18))) continue;
    let a = s.dir + (rng.chance(0.5) ? 1 : -1) * (Math.PI / 2 + rng.range(-0.25, 0.25));
    const pts: Point[] = [s.p];
    let p = s.p;
    let joined = false;
    let crowded = 0;
    const most = town ? R * 1.3 : R * rng.range(0.5, 0.9);
    for (let step = 0; step * 1.5 < most; step++) {
      a += rng.range(-0.07, 0.07);
      p = { x: p.x + Math.cos(a) * 1.5, y: p.y + Math.sin(a) * 1.5 };
      if (p.x < 4 || p.y < 4 || p.x > w - 4 || p.y > h - 4) break;
      if (town ? !insideRing(p, 5) : dist(p, c) > R * 1.35) break;
      if (river && distToPolyline(p, river) < riverW / 2 + 2.5) break;
      if (dist(p, c) < sqR + 2) break;
      // Meets another road: joins it there.
      const other = step > 3 ? roads.find((o) => o !== r && roadNear(p, o, 2).d < o.w / 2 + 0.8) : undefined;
      if (other) {
        pts.push(roadNear(p, other, 2).q);
        joined = true;
        break;
      }
      // (keeps a block's depth from roads running alongside)
      if (step > 3 && roads.some((o) => o !== r && roadNear(p, o, 13).d < 13)) crowded++;
      pts.push(p);
    }
    const len = (pts.length - 1) * 1.5;
    if (len < 10 || crowded > pts.length * 0.3 || (town && !joined && len < R * 0.4)) continue;
    starts.push(s.p);
    roads.push({ pts: chaikin(pts, 2), w: 2, lane: true });
    lanes++;
  }

  // Villages: where a wide wedge round the square has no street at all, a lane runs out from the
  // square through it (on until it meets another road or the village ends), so the houses can
  // close in round the square on every side instead of leaving a lawn behind it.
  if (!town) {
    const angs: number[] = [];
    for (const r of roads)
      for (const p of r.pts) {
        const d = dist(p, c);
        if (d > sqR + 3 && d < R * 1.1) angs.push(Math.atan2(p.y - c.y, p.x - c.x));
      }
    angs.sort((x, y) => x - y);
    const gaps: [number, number][] = [];
    for (let i = 0; i < angs.length; i++) {
      const a0 = angs[i];
      const a1 = i + 1 < angs.length ? angs[i + 1] : angs[0] + Math.PI * 2;
      if (a1 - a0 > 1.35) gaps.push([a0, a1]);
    }
    for (const [g0, g1] of gaps) {
      // A back lane round behind the houses on the square, from the road on one side of the
      // wedge part way round (on to the road on the other side if the wedge is narrow, else
      // ending as a spur out to the fields), never a ring drawn with compasses: it wanders in and
      // out and its middle is not the square's.
      const rr = sqR + rng.range(13, 16);
      const span = Math.min(g1 - g0, rng.range(1.5, 2.1));
      const fromEnd = rng.chance(0.5);
      const [a0, a1] = fromEnd ? [g1 - span, g1] : [g0, g0 + span];
      const swell = rng.range(2.4, 3.6);
      const ph = rng.range(0, Math.PI * 2);
      const drift = rng.range(-3, 3);
      const pts: Point[] = [];
      const steps = Math.max(3, Math.ceil(((a1 - a0) * rr) / 1.5));
      let wob = 0;
      for (let k = 0; k <= steps; k++) {
        wob = Math.max(-1.2, Math.min(1.2, wob + rng.range(-0.25, 0.25)));
        const u = k / steps;
        const a = a0 + (a1 - a0) * u;
        // (the free end bends outwards a little, as a lane off to the fields would)
        const out = (fromEnd ? 1 - u : u) > 0.75 ? ((fromEnd ? 1 - u : u) - 0.75) * 10 : 0;
        const r = rr + wob + swell * Math.sin(u * Math.PI * 1.6 + ph) + drift * (fromEnd ? 1 - u : u) + out;
        const p = { x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r };
        if (p.x < 4 || p.y < 4 || p.x > w - 4 || p.y > h - 4 || (river && distToPolyline(p, river) < riverW / 2 + 2.5)) {
          if (pts.length > 1) break;
          pts.length = 0;
          continue;
        }
        pts.push(p);
      }
      if (pts.length < 6) continue;
      // (each end joins the nearest road, if there's one close by)
      for (const end of [0, 1]) {
        const p = end ? pts[pts.length - 1] : pts[0];
        let best: { d: number; q: Point } | null = null;
        for (const o of roads) {
          const n = roadNear(p, o, 8);
          if (n.d < 8 && (!best || n.d < best.d)) best = n;
        }
        if (best) {
          if (end) pts.push(best.q);
          else pts.unshift(best.q);
        }
      }
      // (trimmed back if it runs along another road too closely)
      const trimmed = pts.filter((p, k) => k === 0 || k === pts.length - 1 || roads.every((o) => roadNear(p, o, 4).d > o.w / 2 + 3));
      if (trimmed.length >= 6) roads.push({ pts: chaikin(trimmed, 2), w: 2, lane: true });
    }
  }

  return { river, riverW, roads, forkSide, sqD, sqL, sqR, roadNear };
}

export type Roads = Start & ReturnType<typeof layRoads>;
