// A village's roads: the main road through it, side roads, lanes making blocks of houses, back
// lanes out from the square, and the river's line. Worn by use, not drawn: straight runs between
// small kinks, never sweeping arcs or rings round the square.

import { dist, type Point } from '../geometry.ts';
import { angleDiff, boxOf, chaikin, distToPolyline, easeCorners, kinkedPath, nearestOnLine, toEdge, walker, wobblyPath } from '../shapes.ts';
import { simplifyLine } from '../settle.ts';
import { depthIn, inset, planRing, sidesOf } from './ring.ts';
import type { Start } from './start.ts';
import { BUILT } from './walls.ts';

/** A road or a lane: its middle line and its width (lanes are the narrow ones between blocks). */
export type Way = { pts: Point[]; w: number; lane?: boolean };

// Village widths: the main road two to three squares (a cart each way), side roads about two,
// lanes and back ways a square and a half (towns keep their old ones).
const WIDE = { main: 2.6, road: 2.1, lane: 1.4 };

export function layRoads(village: Start) {
  const { R, c, clampIn, ctx, defence, f, h, lean, rng, seed, shapeRng, sqShape, town, w } = village;
  const W = town ? { main: 3, road: 2.5, lane: 2 } : WIDE;
  // ---- roads: a main road through the village, branches, and lanes (whole squares wide) ----
  const roads: Way[] = [];
  const mainA = rng.range(-0.4, 0.4);
  // (towns, for now: their streets as they were, gently curving)
  const track = (a: Point, b: Point, wobble: number, run: number, old: [number, number]) => (town ? wobblyPath(rng, a, b, ...old) : kinkedPath(rng, a, b, wobble, run));
  const ease = (pts: Point[]) => (town ? chaikin(pts, 3) : pts);
  const mainPts = [...track(toEdge(c, mainA + Math.PI, w, h), c, 3.5, 15, [5, 9]), ...track(c, toEdge(c, mainA, w, h), 3.5, 15, [5, 9]).slice(1)];
  roads.push({ pts: ease(mainPts), w: W.main });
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
      // (in a walled village: well before the gate)
      const t = Math.min(rng.range(15, 15 + R * 0.6), defence ? R * 0.95 : Infinity);
      const sAt = mw.at(Math.max(4, Math.min(mw.length - 4, dC + (Math.cos(a - mainA) > 0 ? t : -t))));
      from = sAt.p;
    }
    const end = rng.chance(0.7) ? toEdge(from, a, w, h) : clampIn({ x: from.x + Math.cos(a) * R * rng.range(town ? 1.8 : 1.4, town ? 2.6 : 2.2), y: from.y + Math.sin(a) * R * rng.range(town ? 1.8 : 1.4, town ? 2.6 : 2.2) }, 4);
    roads.push({ pts: ease(track(from, end, 3, 12, [4, 8])), w: W.road });
  }
  // The square in the middle (its size first: lanes and the river keep off it).
  // (a long market place along the main road, sized for its stalls: half its length and depth)
  const sqL0 = town ? rng.range(12, 14) : f.market ? rng.range(8.5, 9.5) : rng.range(7.5, 8.5);
  const sqD0 = town ? rng.range(9.2, 10) : f.market ? rng.range(7.6, 8) : rng.range(7.2, 7.6);
  // (half its length along the main road, and half its depth across it)
  // (villages: the square is the heart of the place, roomy enough to gather the whole village)
  const grow = town ? 1 : { small: 1.2, medium: 1.36, large: 1.4 }[ctx.size];
  const [sqL, sqD] = (town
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
              : [sqL0, sqD0]).map((v) => v * grow);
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

  // ---- the line of the wall, where the roads and the river cross it best ----
  const make = defence ? BUILT[defence] : null;
  const ring = make ? planRing({ hold: town ? 1.2 : 1.1, seed, c, rx: R * (town ? 1.4 : 1.45), ry: R * (town ? 1.25 : 1.3), lean, w, h, thick: make.thick, room: make.room, roads, river, riverW }) : [];
  const sides = sidesOf(ring);
  const insideRing = (p: Point, m: number) => depthIn(sides, p) > m;

  // ---- lanes: from a road, square off it, on until they meet another road (making blocks of
  // houses between them), or end in a yard. Towns: they stay inside the wall, and one runs round
  // just inside it (in pieces, so it can stop at a river). ----
  if (town) {
    // (the wall street: just inside the wall and its stairs, no houses between it and the wall)
    const street = inset(ring, make!.thick / 2 + 3);
    const half = { x: (street[0].x + street[1].x) / 2, y: (street[0].y + street[1].y) / 2 };
    const round = walker(easeCorners([half, ...street.slice(1), street[0], half], 5));
    // (all the way round, but for where the river is)
    const n = Math.floor(round.length / 1.5);
    const dry = Array.from({ length: n }, (_, i) => !river || distToPolyline(round.at(i * 1.5).p, river) > riverW / 2 + 2);
    const from = Math.max(0, dry.indexOf(false));
    for (let k = 0, pts: Point[] = []; k <= n; k++) {
      const i = (from + k) % n;
      if (k < n || dry[i]) pts.push(round.at(i * 1.5).p);
      // (in pieces, none of them running back into itself)
      if (k < n && dry[i] && pts.length <= n / 3 + 1) continue;
      const on = pts[pts.length - 1];
      if (!dry[i]) pts.pop();
      if (pts.length > 6) roads.push({ pts, w: 2, lane: true });
      pts = dry[i] ? [on] : [];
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
      // (straight on, with a kink now and then where it was trodden round something)
      if (town) a += rng.range(-0.07, 0.07);
      else if (step > 2 && rng.chance(0.1)) a += (rng.chance(0.5) ? 1 : -1) * rng.range(0.12, 0.35);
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
    roads.push({ pts: town ? chaikin(pts, 2) : easeCorners(simplifyLine(pts, 0.05), 1.8), w: W.lane, lane: true });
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
      // A lane out from the square through the gap, on until it meets another road or reaches the
      // fields: fairly straight, a kink now and then.
      let a = (g0 + g1) / 2 + rng.range(-0.2, 0.2);
      // (from about the square's edge, not across it)
      // (a wedge's point or an L's arm reaches further out on the fork's side)
      const arm = Math.sin(a - mainA) * forkSide > 0.3 ? (sqShape === 'wedge' ? 1.9 : sqShape === 'L' ? 1.7 : 1) : 1;
      const r0 = (0.9 * arm) / Math.hypot(Math.cos(a - mainA) / sqL, Math.sin(a - mainA) / sqD);
      let p = { x: c.x + Math.cos(a) * r0, y: c.y + Math.sin(a) * r0 };
      const pts: Point[] = [p];
      const most = R * rng.range(0.9, 1.25);
      for (let step = 0; step < 60; step++) {
        if (step > 3 && rng.chance(0.12)) a += (rng.chance(0.5) ? 1 : -1) * rng.range(0.1, 0.3);
        p = { x: p.x + Math.cos(a) * 1.5, y: p.y + Math.sin(a) * 1.5 };
        if (p.x < 4 || p.y < 4 || p.x > w - 4 || p.y > h - 4 || dist(p, c) > most || (river && distToPolyline(p, river) < riverW / 2 + 2.5)) break;
        const other = dist(p, c) > sqR + 4 ? roads.find((o) => roadNear(p, o, 2).d < o.w / 2 + 0.8) : undefined;
        if (other) {
          pts.push(roadNear(p, other, 2).q);
          break;
        }
        pts.push(p);
      }
      // (not alongside another road where it leaves the square)
      if (pts.length >= 8 && pts.slice(0, 5).every((q) => roads.every((o) => roadNear(q, o, 6).d > o.w / 2 + 4))) roads.push({ pts: easeCorners(simplifyLine(pts, 0.05), 1.8), w: W.lane, lane: true });
    }
  }

  return { ring, river, riverW, roads, forkSide, sqD, sqL, sqR, roadNear };
}

export type Roads = Start & ReturnType<typeof layRoads>;
