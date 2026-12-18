// The important buildings that found no plot, and (towns) houses packed along every street.

import { dist } from '../geometry.ts';
import { makeNoise } from '../random.ts';
import type { Way } from './roads.ts';
import { footprint } from './builders.ts';
import type { BuildingType } from '../places.ts';
import { walker } from '../shapes.ts';
import { local } from '../settle.ts';
import type { Fronted } from './frontage.ts';

export function fillStreets(village: Fronted) {
  const { R, build, c, f, important, leftover, max, ringDist, rng, roads, seed, spotsFor, squareLoop, town, tryAt } = village;
  for (const type of town ? important : leftover) {
    const [bw, bd] = footprint(type, seed, town ? 'town' : village.ctx.size, village.count).map((v) => Math.round(v * (town && type === 'temple' ? 1.35 : 1) * rng.range(0.92, 1.1)));
    // (villages: a smaller one if the full size finds no room)
    for (const k of town ? [1] : [1, 0.75, 0.6]) {
      let done = false;
      for (const s of spotsFor(type).slice(0, town ? 2500 : 600)) {
        const b = tryAt(s, s.side, s.w, Math.max(5, Math.round(bw * k)), Math.max(5, Math.round(bd * k)), type, { rich: true });
        if (!b) continue;
        if (type === 'inn' && !village.inns++) village.innAt = b.frame.c;
        done = true;
        break;
      }
      if (done) break;
    }
  }
  // Then houses along every road and round the square: packed in the middle (in towns wall to
  // wall, the bigger, richer houses near the square and small ones by the walls), in villages in
  // clusters with gaps between them; village.farms further out, each with its barn (towns: inside the
  // wall first, then outside it).
  const clusters = makeNoise(seed + 77);
  const ways: Way[] = [{ pts: squareLoop, w: 0.4, lane: true }, ...roads];
  for (const pass of town ? ['in', 'out'] : []) {
    for (const r of ways) {
      const walk = walker(r.pts);
      const sq = r.pts === squareLoop;
      for (const side of sq ? [0] : [1, -1]) {
        for (let d = 1.5; d < walk.length - (sq ? 0 : 2) && village.count < max; ) {
          const s = walk.at(d);
          const dc = dist(s.p, c);
          const sd = sq ? (-Math.sin(s.dir) * (s.p.x - c.x) + Math.cos(s.dir) * (s.p.y - c.y) > 0 ? 1 : -1) : side;
          if ((pass === 'in' && ringDist(s.p) >= R - 1) || (pass === 'out' && ringDist(s.p) < R - 1)) {
            d += 2;
            continue;
          }
          // (villages: a tight core round the square; out past it, houses in clusters with gaps)
          const together = !town ? dc < R * 1.3 || clusters(s.p.x, s.p.y, 13) > 0.35 : true;
          let density = town ? (ringDist(s.p) < R ? 1 : dc < R * 1.9 ? 0.3 : 0.06) : dc < R * 1.3 ? 1 : dc < R * 2 ? 0.95 - ((dc - R * 1.3) / (R * 0.7)) * 0.75 : f.farming ? 0.14 : 0.05;
          if (!together) density *= 0.2;
          if (!rng.chance(f.dark ? density * 0.8 : density)) {
            d += 2;
            continue;
          }
          const farm = dc > R * 1.4 && f.farming && !sq && rng.chance(0.5);
          const type: BuildingType = farm ? 'farm' : f.ruined && rng.chance(0.3) ? 'ruin' : 'house';
          const rich = town ? dc < R * 0.55 : dc < R * 0.4;
          const poor = town ? ringDist(s.p) > R * 0.72 : dc > R * 1.15 && !farm;
          const bw = rng.int(...((farm ? [8, 10] : rich ? [7, 10] : poor ? [5, 6] : [5, 8]) as [number, number]));
          const bd = rng.int(...((farm ? [6, 7] : rich ? [6, 8] : poor ? [5, 5] : [5, 6]) as [number, number]));
          // (where there isn't room for that, a smaller one: no gaps in a row of houses)
          const b = tryAt(s, sd, r.w, bw, bd, type, { rich, poor }) ?? (type === 'house' && (town || together) ? tryAt(s, sd, r.w, 5, 5, type, { poor: true, turn: 0 }) : null);
          if (!b) {
            d += 1;
            continue;
          }
          // (shoulder to shoulder in the middle, an alley now and then; further apart outside)
          d += b.frame.W + (town ? (ringDist(s.p) < R ? (rng.chance(0.25) ? rng.range(0.9, 1.3) : rng.range(0.05, 0.4)) : rng.range(1, 3)) : dc < R * 1.3 ? (rng.chance(0.3) ? rng.range(0.9, 1.4) : rng.range(0.1, 0.5)) : together ? rng.range(0.8, 2) : rng.range(2, 5));
          // A farm's barn further along the road, a yard between them.
          if (farm && village.count < max) {
            const gap = rng.range(3, 5);
            const s2 = walk.at(d + gap);
            const bb = tryAt(s2, sd, r.w, rng.int(7, 9), rng.int(5, 7), 'stable', { barn: true, turn: rng.range(-0.2, 0.2) });
            if (bb) d += gap + bb.frame.W + rng.range(1, 3);
          }
          // Villages: now and then a cottage behind, at its own angle (houses in a huddle).
          if (!town && type === 'house' && dc < R * 1.2 && rng.chance(0.28) && village.count < max) {
            const sx = rng.chance(0.5) ? 1 : -1;
            const w2 = rng.int(5, 6);
            const d2 = 5;
            const t = rng.range(0.25, 0.8) * sx;
            const nn = { x: Math.cos(Math.atan2(b.frame.n.y, b.frame.n.x) + t), y: Math.sin(Math.atan2(b.frame.n.y, b.frame.n.x) + t) };
            const at = local(b.frame, sx * (b.frame.W / 2 + rng.range(0, 1.5)), b.frame.D + 2.2 + d2 / 2 + rng.range(0, 1.5));
            build(at, { x: nn.y, y: -nn.x }, nn, w2, d2, 'house', { poor: true });
          }
        }
      }
    }
  }

}
