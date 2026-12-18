// No big empty gaps inside a village: gardens, orchards, work yards and sheds in what's left.

import { dist, type Point } from '../geometry.ts';
import type { Feature } from '../places.ts';
import { centreOf, distToSegment, r2, rect } from '../shapes.ts';
import { openGrassIn, settledMask } from '../coverage.ts';
import { layPiece, pickPiece } from '../pieces.ts';
import { LOT, local, wobbly, probesOf } from '../settle.ts';
import type { Yarded } from './yards.ts';

export function fillGaps(village: Yarded) {
  const { R, bendK, bentPlot, build, c, doorSpots, entrances, features, fits, gardenTrees, grid, h, lookRng, lots, max, props, ringDist, rng, roadBoxes, town, w, yardFits, yardOut, yardWarp } = village;
  // ---- no big empty gaps inside: gardens, orchards and work yards in what's left ----
  {
    // (inside the town wall; in a village, inside the outline round its houses)
    const settled = town ? null : settledMask(features.flatMap((x) => (x.t === 'building' ? [x.poly] : [])), w, h);
    const within = (p: Point) => (town ? ringDist(p) < R - 3 : !!settled![Math.floor(p.y) * w + Math.floor(p.x)]);
    const dirAt = (p: Point) => {
      let best = { d: Infinity, a: 0 };
      for (const r of roadBoxes) {
        if (p.x < r.box[0] - 14 || p.x > r.box[2] + 14 || p.y < r.box[1] - 14 || p.y > r.box[3] + 14) continue;
        for (let i = 0; i < r.pts.length - 1; i++) {
          const d = distToSegment(p, r.pts[i], r.pts[i + 1]);
          if (d < best.d) best = { d, a: Math.atan2(r.pts[i + 1].y - r.pts[i].y, r.pts[i + 1].x - r.pts[i].x) };
        }
      }
      return best.a;
    };
    let n = 0;
    for (let y = 3; y < h - 3; y += 2.5)
      for (let x = 3 + ((y / 2.5) % 2) * 1.25; x < w - 3; x += 2.5) {
        const p = { x: x + rng.range(-0.6, 0.6), y: y + rng.range(-0.6, 0.6) };
        if (!within(p) || !grid.free([p])) continue;
        const a = dirAt(p);
        // (the biggest plot that fits there)
        let poly: Point[] | null = null;
        let gw = 0;
        let gd = 0;
        for (const [sw, sd] of [[7, 5], [5, 7], [6, 4], [4, 6], [5, 4], [4, 3], [3, 4], [3, 3]]) {
          const q = rect(p.x, p.y, sw, sd, a).map((v) => ({ x: r2(v.x), y: r2(v.y) }));
          if (grid.free(probesOf(q)) && yardFits(q)) {
            poly = q;
            gw = sw;
            gd = sd;
            break;
          }
        }
        if (!poly) continue;
        grid.markPoly(poly, 7);
        const bid = `gp${++n}`;
        const roll = rng();
        const fr = { c: p, u: { x: Math.cos(a), y: Math.sin(a) }, n: { x: -Math.sin(a), y: Math.cos(a) }, W: gw, D: gd };
        const gate = { x: r2((poly[0].x + poly[1].x) / 2 - (poly[1].x - poly[0].x) * 0.15), y: r2((poly[0].y + poly[1].y) / 2 - (poly[1].y - poly[0].y) * 0.15) };
        const plotBent = town ? { shape: poly, fence: [poly[1], poly[2], poly[3], poly[0], gate] } : bentPlot(poly, 0.35);
        if (roll < 0.45) {
          // A vegetable plot in rows behind a low fence, with a gap to get in.
          features.push({ t: 'field', poly: plotBent.shape, a: r2(a + (gw >= gd ? 0 : Math.PI / 2)), crop: rng.chance(0.75) ? 'green' : 'soil' });
          features.push({ t: 'fence', pts: plotBent.fence, bid, ...(town ? {} : { look: lookRng.chance(0.7) ? ('drystone' as const) : lookRng.chance(0.5) ? ('hedge' as const) : ('rail' as const) }) });
        } else if (roll < 0.68 && gw >= 4) {
          // Fruit trees in a row or two, fenced in now and then.
          const rows = gd >= 4 ? 2 : 1;
          const cols = Math.max(1, Math.floor(gw / 2.4));
          for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) gardenTrees.push(local(fr, (i - (cols - 1) / 2) * 2.4 + rng.range(-0.2, 0.2), (j - (rows - 1) / 2) * 2.2 + gd / 2 + rng.range(-0.2, 0.2)));
          features.push({ t: 'fence', pts: plotBent.fence, bid });
        } else if (roll < 0.85) {
          // A work yard: a woodpile, a cart or a barrow, goods, behind a fence.
          features.push({ t: 'fence', pts: plotBent.fence, bid });
          props.put('firewood', local(fr, 0, 0.6), 2, 1, a, bid);
          if (gw >= 5 && rng.chance(0.5)) props.put('farm cart', { x: p.x + Math.cos(a) * 1.2, y: p.y + Math.sin(a) * 1.2 }, 2, 3, a + Math.PI / 2 + rng.range(-0.4, 0.4), bid);
          else props.put('wheelbarrow', { x: p.x + Math.cos(a) * 1.2, y: p.y + Math.sin(a) * 1.2 }, 1, 2, a + Math.PI / 2 + rng.range(-0.4, 0.4), bid);
          props.heap({ x: p.x - Math.cos(a) * 1.5, y: p.y - Math.sin(a) * 1.5 }, a, bid, rng.int(1, 3));
        } else {
          // A paddock: a fenced bit of grass with hay for the animals (by the fence, where it's
          // forked over).
          features.push({ t: 'fence', pts: plotBent.fence, bid });
          props.put('hay', local(fr, rng.range(-gw / 4, gw / 4), Math.min(gd / 2, 1.4)), 2, 1, a + rng.range(-0.3, 0.3), bid);
          if (gw >= 5) props.put('trough', local(fr, gw / 2 - 1.4, 0.9), 2, 1, a, bid);
        }
        lots.add(poly, LOT.yard);
      }
  }
  features.push(...props.features, ...yardOut.features);
  gardenTrees.push(...yardOut.trees);
  props.features.length = 0;
  yardOut.features.length = 0;
  // ---- villages: no lawns in the core. Whatever open grass is left near the middle gets what
  // villagers put behind their houses: sheds and workshops, garden beds, a few fruit trees, a
  // chicken run or a woodpile; inside a yard or out in the open, never across a fence ----
  if (!town) {
    const coreR = R * 1.25;
    const trees = (): Feature[] => gardenTrees.map((t) => ({ t: 'tree', x: t.x, y: t.y, r: 1.1 }));
    const og = openGrassIn([...features, ...trees()], { w, h }, c, coreR).grid;
    const houses = features.filter((x): x is Extract<Feature, { t: 'building' }> => x.t === 'building');
    // (lined up with the nearest house)
    const lineOf = (p: Point) => {
      let best = { d: Infinity, a: 0 };
      for (const b of houses) {
        const q = b.parts?.[0];
        if (!q) continue;
        const d = dist(p, q);
        if (d < best.d) best = { d, a: q.a };
      }
      return best.a;
    };
    // (all in one yard, or out of them all: never across a fence)
    const fenceOk = (poly: Point[]) => lots.holds(poly, LOT.yard) || !lots.hits(poly, 0.25, [LOT.yard]);
    const treeClear = (poly: Point[], m: number) => {
      const cc = centreOf(poly);
      const rad = Math.max(...poly.map((p) => dist(p, cc)));
      return gardenTrees.every((t) => dist(t, cc) > rad + m);
    };
    const ok = (poly: Point[]) => fits([poly], 0.4) && fenceOk(poly) && !lots.hits(poly, 0.3, [LOT.prop, LOT.field]) && treeClear(poly, 1.2);
    const used = (p: Point, r: number) => {
      for (let y = Math.max(0, Math.floor(p.y - r)); y <= Math.min(h - 1, Math.ceil(p.y + r)); y++)
        for (let x = Math.max(0, Math.floor(p.x - r)); x <= Math.min(w - 1, Math.ceil(p.x + r)); x++) if (Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y) < r) og[y * w + x] = 2;
    };
    const openAround = (x: number, y: number, r: number) => {
      let n = 0;
      let all = 0;
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          all++;
          if (og[yy * w + xx] === 1) n++;
        }
      return n / Math.max(1, all);
    };
    let g = 0;
    const x0 = rng.int(0, 2);
    for (let y = 2; y < h - 2; y += 2)
      for (let x = 2 + ((x0 + y) % 3); x < w - 2; x += 3) {
        if (og[y * w + x] !== 1 || openAround(x, y, 2) < 0.45) continue;
        const p = { x: x + 0.5 + rng.range(-0.4, 0.4), y: y + 0.5 + rng.range(-0.4, 0.4) };
        const a = lineOf(p) + (rng.chance(0.5) ? 0 : Math.PI / 2) + rng.range(-0.08, 0.08);
        const u = { x: Math.cos(a), y: Math.sin(a) };
        const n = { x: -u.y, y: u.x };
        const fr = { c: p, u, n, W: 4, D: 4 };
        const roll = rng();
        const bid = `og${++g}`;
        let done = false;
        if (roll < 0.4 && village.count < max) {
          // A shed, a workshop or a privy.
          const sw = rng.int(3, 4);
          const sd = rng.chance(0.7) ? 3 : 4;
          const poly = rect(p.x, p.y, sw + 0.4, sd + 0.4, a);
          // (with room before its door: nothing standing within a step of it)
          if (ok(poly) && !lots.hits(rect(p.x, p.y, sw + 7, sd + 7, a), 0, [LOT.prop])) done = !!build(p, u, n, sw, sd, 'stable', { barn: true });
          // (things put down later keep clear of its door)
          if (done) for (const e of entrances) if (e.kind === 'building' && !doorSpots.some((q) => q.x === e.x && q.y === e.y)) doorSpots.push({ x: e.x, y: e.y });
          if (done) used(p, 3.2);
        }
        if (!done && roll < 0.7) {
          // A garden bed in rows.
          const bw = rng.int(3, 5);
          const bd = rng.int(3, 4);
          const poly = rect(p.x, p.y, bw, bd, a).map((q) => ({ x: r2(q.x), y: r2(q.y) }));
          if (ok(poly)) {
            features.push({ t: 'field', poly: wobbly(poly, true, yardWarp, 2.2, bendK), a: r2(a + (bw >= bd ? 0 : Math.PI / 2)), crop: rng.chance(0.75) ? 'green' : 'soil' });
            lots.add(poly, LOT.field);
            done = true;
            used(p, 2.8);
          }
        }
        if (!done && roll < 0.88) {
          // A work spot: a woodpile, a chicken run, a pen, beehives...
          const piece = pickPiece(rng, 'yard');
          // (inside someone's yard; out on open ground only a fenced pen, a chicken run there
          // would belong to nobody)
          const yardHere = lots.holds(rect(p.x, p.y, 3, 3, a), LOT.yard);
          const pen = yardHere ? piece : pickPiece(rng, 'farmyard', (q) => q.items.some((it) => it.pen));
          if (pen && props.piece(layPiece(rng, pen, p, u, n, rng.chance(0.5)), bid, (poly) => (yardHere ? lots.holds(poly, LOT.yard) : fenceOk(poly)) && fits([poly], 0.2) && treeClear(poly, 0.9))) {
            done = true;
            used(p, 2.8);
          }
        }
        if (!done) {
          // A fruit tree or two.
          const k = rng.int(1, 2);
          const spots = Array.from({ length: k }, (_, i) => local(fr, (i - (k - 1) / 2) * 2.6, 0));
          if (spots.every((q) => ok(rect(q.x, q.y, 1.6, 1.6, a)))) {
            gardenTrees.push(...spots);
            used(p, 2.4);
          }
        }
      }
    features.push(...props.features);
    props.features.length = 0;
  }


}
