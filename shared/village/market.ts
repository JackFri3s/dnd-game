// The square dressed: the well with its trough, stalls, carts and goods, a signpost.

import { dist, type Point } from '../geometry.ts';
import { distToPolyline, pointInPoly, r2, walker } from '../shapes.ts';
import { layPiece, pickPiece, type Piece, type Spot as PieceSpot } from '../pieces.ts';
import { LOT, Props, probesOf } from '../settle.ts';
import type { Fronted } from './frontage.ts';

export function dressSquare(village: Fronted) {
  const { an, au, axis, c, entrances, f, features, lots, onSq, openGround, river, riverW, rng, roadNear, roads, shapeRng, sqD, sqL, sqR, sqShape, square, town, wellAt } = village;
  // ---- the square: the well with a trough and mud round it, benches, and on market days
  // stalls, carts and heaps of goods (kept off the ways across it) ----
  const doorSpots = entrances.filter((e) => e.kind === 'building').map((e) => ({ x: e.x, y: e.y }));
  const props = new Props(rng, lots, (poly) => openGround(poly, 0.15, true), doorSpots);
  {
    const sq = 'sq';
    // (on the square the ways across it are only kept clear along the main road)
    const mainLine = roads[0].pts;
    const offWays = (poly: Point[]) => poly.every((p) => pointInPoly(p, square)) && probesOf(poly).every((p) => distToPolyline(p, mainLine) > roads[0].w / 2 + 0.6 && (!river || distToPolyline(p, river) > riverW / 2 + 1));
    const onTheSquare = (kind: string, p: Point, wd: number, ht: number, a: number) => {
      return props.put(kind, p, wd, ht, a, sq, 0.12, offWays);
    };
    lots.add(Array.from({ length: 8 }, (_, k) => ({ x: wellAt.x + Math.cos((k / 8) * Math.PI * 2) * 1.3, y: wellAt.y + Math.sin((k / 8) * Math.PI * 2) * 1.3 })), LOT.prop);
    if (!town) {
      // Villages: the square in zones, each filled with pieces: the well corner, a stall row on
      // each side of the cart lane (the main road through), parked carts, and things along the
      // edge in front of the houses.
      const turned = (a: number) => [{ x: Math.cos(a), y: Math.sin(a) }, { x: -Math.sin(a), y: Math.cos(a) }] as const;
      const layOn = (spot: PieceSpot, at: Point, a: number, open = offWays) => {
        const piece = pickPiece(rng, spot);
        if (!piece) return null;
        const [u, n] = turned(a);
        return props.piece(layPiece(rng, piece, at, u, n, rng.chance(0.5)), sq, open) ? piece : null;
      };
      // (turned a little off true, so nothing stands as if set out with a ruler)
      const askew = (u: Point, n: Point, t: number) => {
        const cs = Math.cos(t);
        const sn = Math.sin(t);
        return [{ x: u.x * cs - u.y * sn, y: u.x * sn + u.y * cs }, { x: n.x * cs - n.y * sn, y: n.x * sn + n.y * cs }] as const;
      };
      /** A piece laid at `at`, turned up to `tilt` off its frame (less, then square, if that doesn't fit). */
      const layAskew = (piece: Piece, at: Point, u: Point, n: Point, tilt: number) => {
        const t = rng.range(-tilt, tilt);
        const mirror = rng.chance(0.5);
        for (const k of [1, 0.5, 0]) {
          const [u2, n2] = askew(u, n, t * k);
          if (props.piece(layPiece(rng, piece, at, u2, n2, mirror), sq, offWays)) return true;
        }
        return false;
      };
      const q0 = rng.int(0, 3);
      for (let q = 0; q < 8 && !layOn('well', wellAt, axis + ((q0 + q) * Math.PI) / 2 + (q < 4 ? rng.range(-0.3, 0.3) : 0)); q++);
      props.puddle({ x: wellAt.x + rng.range(-1.8, 1.8), y: wellAt.y + rng.range(-1.8, 1.8) }, 0.7, sq, 'water');
      // (room kept round it for folk drawing water and talking)
      lots.add(Array.from({ length: 10 }, (_, k) => ({ x: wellAt.x + Math.cos((k / 10) * Math.PI * 2) * 2.4, y: wellAt.y + Math.sin((k / 10) * Math.PI * 2) * 2.4 })), LOT.prop);
      const rowAt = roads[0].w / 2 + 1.8;
      let rowCarts = 0;
      // (the rows no longer than a village market needs, however big the square; no more stalls
      // than a village has stallholders)
      const row = Math.min(sqL, 9.5);
      const stallsNow = () => props.features.filter((f) => f.t === 'furniture' && f.bid === sq && /stall/.test(f.kind)).length;
      for (const side of rng.chance(0.5) ? [1, -1] : [-1, 1]) {
        const end = row - 0.5;
        for (let t = -row + rng.range(0.6, 1.2); t < end - 2 && stallsNow() < 10; ) {
          // (whatever still fits before the end of the row)
          const piece = pickPiece(rng, 'stall row', (p) => t + p.size[0] <= end && !(rowCarts && /cart|wagon/.test(p.name)));
          if (!piece) break;
          const half = piece.size[0] / 2;
          const u = side > 0 ? au : { x: -au.x, y: -au.y };
          // (the fronts line up a little way off the cart lane; deeper pieces reach further back)
          // (not in a line: each a little in or out and turned up to 15 degrees; a wagon parked
          // at a slant with its shaft out)
          const cart = /cart|wagon/.test(piece.name);
          const at = onSq(t + half, side * (rowAt - 1 + piece.size[1] + rng.range(0, 0.5)));
          if (layAskew(piece, at, u, { x: -an.x * side, y: -an.y * side }, cart ? 0.5 : 0.26)) {
            t += piece.size[0] + rng.range(0.2, 1.1);
            if (cart) rowCarts++;
          } else t += 0.6;
        }
      }
      // (a second row of stalls back to back with the first, facing the houses across a walk,
      // while the market still wants stalls)
      for (const side of [1, -1]) {
        const end = row - 0.8;
        for (let t = -row + rng.range(0.8, 2); t < end - 2 && stallsNow() < 9; ) {
          const piece = pickPiece(rng, 'stall row', (p) => t + p.size[0] <= end && /stall/.test(p.name) && p.size[1] <= 2);
          if (!piece) break;
          const u = side > 0 ? { x: -au.x, y: -au.y } : au;
          const at = onSq(-side * (t + piece.size[0] / 2), side * (rowAt + 1.3 + rng.range(0, 0.5)));
          if (layAskew(piece, at, u, { x: an.x * side, y: an.y * side }, 0.26)) t += piece.size[0] + rng.range(0.3, 1.6);
          else t += 0.7;
        }
      }
      for (let k = 0, put = 0; k < 40 && put < 3; k++) {
        const a = rng.range(0, Math.PI * 2);
        const rr = rng.range(0.3, 0.8);
        if (layOn('square', onSq(Math.cos(a) * rr * sqL, Math.sin(a) * rr * sqD), axis + rng.range(-0.4, 0.4) + (rng.chance(0.5) ? Math.PI : 0))) put++;
      }
      // (round the edge, facing in: a few more stalls first, then wares, carts and folk)
      let stalls = stallsNow();
      let carts = props.features.some((f) => f.t === 'furniture' && f.bid === sq && /cart|wagon/.test(f.kind));
      for (let k = 0, put = 0; k < 130 && put < 9; k++) {
        const stage = (put < 2 || stalls < 8) && k < 60 && stallsNow() < 9 ? /stall/ : !carts && k < 85 ? /cart|wagon/ : /./;
        const i = rng.int(0, square.length - 1);
        const a0 = square[i];
        const b0 = square[(i + 1) % square.length];
        const t = rng.range(0.2, 0.8);
        const e = { x: a0.x + (b0.x - a0.x) * t, y: a0.y + (b0.y - a0.y) * t };
        const ang = Math.atan2(b0.y - a0.y, b0.x - a0.x);
        const [u, n0] = turned(ang);
        const n = n0.x * (c.x - e.x) + n0.y * (c.y - e.y) > 0 ? n0 : { x: -n0.x, y: -n0.y };
        const piece = pickPiece(rng, 'square edge', (p) => stage.test(p.name));
        if (piece && layAskew(piece, { x: e.x + n.x * rng.range(0.3, 0.8), y: e.y + n.y * rng.range(0.3, 0.8) }, u, n, /cart|wagon/.test(piece.name) ? 0.45 : 0.2)) {
          put++;
          stalls = stallsNow();
          if (/cart|wagon/.test(piece.name)) carts = true;
        }
      }
      // (whatever the square's shape: more stalls wherever there's room, each facing the way
      // through, or the middle where that's far, until the market is a market)
      const want = shapeRng.int(7, 9);
      const centroid = { x: square.reduce((a, q) => a + q.x, 0) / square.length, y: square.reduce((a, q) => a + q.y, 0) / square.length };
      for (let k = 0; k < 400 && stalls < want; k++) {
        const piece = pickPiece(rng, 'stall row', (q) => /stall/.test(q.name) && q.size[1] <= 2 && (k < 150 || q.size[0] <= 4.4));
        if (!piece) break;
        // (the front of the stall at a spot on the square, its back further from the way)
        const front = onSq(rng.range(-1, 1) * sqR, rng.range(-1, 1) * sqR);
        if (!pointInPoly(front, square)) continue;
        const near = roadNear(front, roads[0], 9);
        if (near.d < roads[0].w / 2 + 0.8) continue;
        const target = near.d < 8 ? near.q : centroid;
        if (dist(target, front) < 0.5) continue;
        const toward = Math.atan2(target.y - front.y, target.x - front.x);
        const [u, n] = turned(toward - Math.PI / 2);
        const at = { x: front.x - n.x * piece.size[1], y: front.y - n.y * piece.size[1] };
        const hw = piece.size[0] / 2 + 0.1;
        const corners = [-hw, hw].flatMap((x) => [0, piece.size[1]].map((y) => ({ x: at.x + u.x * x + n.x * y, y: at.y + u.y * x + n.y * y })));
        // (and room left round the well for folk drawing water)
        if (distToPolyline(wellAt, [...corners.slice(0, 2), corners[3], corners[2], corners[0]]) < 3 || pointInPoly(wellAt, [corners[0], corners[1], corners[3], corners[2]])) continue;
        if (!offWays(corners) || lots.hits(corners, 0)) continue;
        if (layAskew(piece, at, u, n, 0.26)) stalls += piece.items.filter((it) => it.k?.some((x) => /stall/.test(x)) && it.p === undefined).length;
      }
      // An old tree on the green now and then (an oval, an L's arm, a wedge's point), with a
      // bench in its shade; never on the way through.
      const treeChance = { long: 0.15, rounded: 0.35, oval: 0.7, wedge: 0.6, L: 0.6, widening: 0.45 }[sqShape];
      if (shapeRng.chance(treeChance)) {
        const sqLine = [...square, square[0]];
        for (let k = 0; k < 60; k++) {
          const p = onSq(shapeRng.range(-1, 1) * sqR, shapeRng.range(-1, 1) * sqR);
          if (!pointInPoly(p, square) || distToPolyline(p, sqLine) < 2.4 || distToPolyline(p, roads[0].pts) < roads[0].w / 2 + 2.6 || dist(p, wellAt) < 4.5) continue;
          const disc = Array.from({ length: 8 }, (_, i) => ({ x: p.x + Math.cos((i / 8) * Math.PI * 2) * 1.5, y: p.y + Math.sin((i / 8) * Math.PI * 2) * 1.5 }));
          if (lots.hits(disc, 0.2)) continue;
          features.push({ t: 'tree', x: r2(p.x), y: r2(p.y), r: r2(shapeRng.range(1.4, 1.9)) });
          lots.add(disc, LOT.prop);
          const a = shapeRng.range(0, Math.PI * 2);
          props.put('bench', { x: p.x + Math.cos(a) * 2.4, y: p.y + Math.sin(a) * 2.4 }, 2, 1, a + Math.PI / 2, sq, 0.12, offWays);
          break;
        }
      }
    } else {
    const t0 = rng.range(0, Math.PI * 2);
    for (let k = 0; k < 8; k++) {
      const a = t0 + (k / 8) * Math.PI * 2;
      const p = { x: wellAt.x + Math.cos(a) * 2.4, y: wellAt.y + Math.sin(a) * 2.4 };
      if (onTheSquare('trough', p, 2, 1, a + Math.PI / 2)) {
        props.puddle({ x: p.x + Math.cos(a) * 1.1, y: p.y + Math.sin(a) * 1.1 }, 0.9, sq);
        break;
      }
    }
    props.puddle({ x: wellAt.x + rng.range(-1.8, 1.8), y: wellAt.y + rng.range(-1.8, 1.8) }, 0.7, sq, 'water');
    // A bench by the well, a bucket or barrels.
    for (let k = 0, put = 0; k < 16 && put < (town ? 2 : 1); k++) {
      const a = rng.range(0, Math.PI * 2);
      const rr = k < 8 ? 2.6 : 3.8;
      if (onTheSquare('bench', { x: wellAt.x + Math.cos(a) * rr, y: wellAt.y + Math.sin(a) * rr }, 2, 1, a + Math.PI / 2)) put++;
    }
    for (let k = 0; k < 8; k++) {
      const a = rng.range(0, Math.PI * 2);
      if (props.heap({ x: wellAt.x + Math.cos(a) * 2.2, y: wellAt.y + Math.sin(a) * 2.2 }, a, sq, rng.int(1, 2), ['barrel', 'bucket'], offWays)) break;
    }
    // Market stalls in rows along the main road across the square, facing it (the road is the
    // aisle), a second row behind where there's room; goods heaped by them, the stallholders'
    // carts behind, a covered wagon and a handcart.
    const want = town ? rng.int(11, 15) : f.market ? rng.int(8, 10) : rng.int(5, 7);
    let stalls = 0;
    const placed: { p: Point; small: boolean; facing: number; side: number }[] = [];
    const rowAt = roads[0].w / 2 + 1.8;
    // (towns: a second row back to back with the first, facing the houses)
    for (const [off, back] of town ? ([[rowAt, false], [rowAt + 2.2, true]] as const) : ([[rowAt, false]] as const)) {
      const gap = 3.3;
      for (const side of rng.chance(0.5) ? [1, -1] : [-1, 1]) {
        for (let t = -sqL + rng.range(1.5, 2.5); t < sqL && stalls < want; ) {
          const p = onSq(t, side * off);
          // (small stalls now and then; facing the aisle)
          const small = rng.chance(0.35);
          const facing = axis + ((side > 0) !== back ? 0 : Math.PI) + rng.range(-0.06, 0.06);
          if (!onTheSquare(small ? 'small stall' : 'market stall', p, small ? 2 : 3, 2, facing)) {
            t += 0.8;
            continue;
          }
          stalls++;
          placed.push({ p, small, facing, side });
          t += (small ? 2 : 3) + gap - 3 + rng.range(0.3, 0.9);
        }
      }
    }
    // Goods by each stall: crates and sacks at its side, a heap behind it.
    for (const { p, small, facing, side } of placed) {
      const sx = rng.chance(0.5) ? 1 : -1;
      const sideways = { x: p.x + au.x * (small ? 1.6 : 2.1) * sx, y: p.y + au.y * (small ? 1.6 : 2.1) * sx };
      if (rng.chance(0.75)) props.heap(sideways, facing, sq, rng.int(1, 2), ['crate', 'sack', 'goods'], offWays);
      if (!town && rng.chance(0.5)) props.heap({ x: p.x + an.x * side * 1.7, y: p.y + an.y * side * 1.7 }, facing, sq, rng.int(1, 3), ['barrel', 'crate', 'sack'], offWays);
    }
    // Carts: a covered wagon, a handcart, a farm cart or two, parked among the stalls.
    const parked: [string, number, number, number][] = [['wagon', 3, 6, 1], ['handcart', 2, 3, 1], ['farm cart', 2, 3, town ? 2 : 1]];
    for (const [kind, cw, chh, n] of parked) {
      for (let k = 0, put = 0; k < 30 && put < n; k++) {
        const a = rng.range(0, Math.PI * 2);
        const rr = rng.range(0.35, 0.85);
        const p = onSq(Math.cos(a) * rr * sqL, Math.sin(a) * rr * sqD);
        if (onTheSquare(kind, p, cw, chh, axis + Math.PI / 2 + rng.range(-0.5, 0.5))) put++;
      }
    }
    // And loose goods about the square.
    for (let k = 0, put = 0; k < 40 && put < (town ? 6 : 4); k++) {
      const a = rng.range(0, Math.PI * 2);
      const rr = rng.range(0.3, 0.95);
      if (props.heap(onSq(Math.cos(a) * rr * sqL, Math.sin(a) * rr * sqD), rng.range(0, Math.PI), sq, rng.int(1, 3), ['barrel', 'crate', 'sack', 'goods'], offWays)) put++;
    }
    }
    // A signpost where the main road leaves the square.
    const out0 = walker(roads[0].pts);
    for (let d = 0; d < out0.length; d += 1) {
      const s = out0.at(d);
      if (dist(s.p, c) < sqR * 0.95) continue;
      const nx = -Math.sin(s.dir);
      const ny = Math.cos(s.dir);
      for (const side of [1, -1]) if (props.put('sign', { x: s.p.x + nx * side * (roads[0].w / 2 + 0.9), y: s.p.y + ny * side * (roads[0].w / 2 + 0.9) }, 1, 1, s.dir, sq)) d = Infinity;
    }
  }

  return { props, doorSpots };
}

export type Dressed = Fronted & ReturnType<typeof dressSquare>;
