// The finishing touches: villagers about, worn ground where roads part, no window into the next
// house, folk where people stand; then the place itself.

import { dist } from '../geometry.ts';
import { makeRng } from '../random.ts';
import { makeNpc } from '../folk.ts';
import type { GeneratedPlace } from '../generate.ts';
import type { Feature, Stand } from '../places.ts';
import { inBuilding } from '../places.ts';
import { findStands, placeFolk, varyLooks } from '../stands.ts';
import { boxOf, distToPolyline, nearestOnLine, onSquare, pointInPoly, r2, rect, walker } from '../shapes.ts';
import { LOT, polysOverlap, simplifyLine } from '../settle.ts';
import type { Yarded } from './yards.ts';

export function finish(village: Yarded): GeneratedPlace {
  const { arrive, clampIn, ctx, entrances, f, features, h, lots, npcs, river, riverW, rng, seed, town, villageName, w, walls } = village;
  // ---- villagers without a building of their own ----
  const extra = f.dark ? rng.int(1, 2) : rng.int(2, 4);
  const roles = ['guard', 'farmhand', 'hunter', 'child who knows everything', 'old storyteller', 'traveller passing through', ...(river ? ['fisher', 'ferry keeper'] : []), ...(f.mining ? ['miner'] : [])];
  for (let i = 0; i < extra; i++) npcs.push(makeNpc(rng, rng.pick(roles), f, undefined, npcs));

  // ---- worn ground where roads meet: the narrow wedge of grass between two roads parting at a
  // slant is trodden bare (from where they part until there's a good stride of grass between
  // them); its own rng, so the layout stays the same ----
  {
    const jr = makeRng(seed ^ 0x3c3c);
    // (the roads as worn: lanes that went are gone, and none run across the square)
    const ways = features.filter((x): x is Extract<Feature, { t: 'road' }> => x.t === 'road' && !x.path && x.w >= 2);
    const sq = features.find((x): x is Extract<Feature, { t: 'square' }> => x.t === 'square')?.poly;
    const boxes = ways.map((r) => boxOf(r.pts, 0));
    for (let i = 0; i < ways.length; i++)
      for (let j = i + 1; j < ways.length; j++) {
        const [r, o] = [ways[i], ways[j]];
        const [ba, bb] = [boxes[i], boxes[j]];
        if (ba[0] > bb[2] + 4 || bb[0] > ba[2] + 4 || ba[1] > bb[3] + 4 || bb[1] > ba[3] + 4) continue;
        const way = walker(r.pts);
        const steps = Math.floor(way.length / 0.5);
        const at = Array.from({ length: steps + 1 }, (_, k) => {
          const p = way.at(k * 0.5).p;
          const n = nearestOnLine(p, o.pts);
          return { p, q: n.q, gap: n.d - (r.w + o.w) / 2 };
        });
        const G = jr.range(3.6, 4.6);
        for (let k = 1; k < at.length; k++)
          for (const dir of [1, -1]) {
            // (from the last point where the two still touch, out along r while they part)
            const k0 = dir > 0 ? k - 1 : k;
            const k1 = dir > 0 ? k : k - 1;
            if (!(at[k0].gap <= 0.2 && at[k1].gap > 0.2)) continue;
            const run: typeof at = [];
            let m = k1;
            for (; m >= 0 && m < at.length && at[m].gap < G && run.length < 30; m += dir) run.push(at[m]);
            if (m < 0 || m >= at.length || run.length >= 30 || run.length < 2) continue;
            const side = (t: (typeof at)[number], fromR: boolean) => {
              const d = dist(t.p, t.q) || 1;
              const ux = (t.q.x - t.p.x) / d;
              const uy = (t.q.y - t.p.y) / d;
              return fromR ? { x: t.p.x + ux * (r.w / 2 - 0.25), y: t.p.y + uy * (r.w / 2 - 0.25) } : { x: t.q.x - ux * (o.w / 2 - 0.25), y: t.q.y - uy * (o.w / 2 - 0.25) };
            };
            // (worn as wide as the ground between them, out to where the gap is that wide: a
            // short stretch of road down the middle of the wedge, its round end filling the point)
            const wide = jr.range(1.8, 2.6);
            const upTo = run.findIndex((t) => t.gap >= wide * 0.9);
            if (upTo < 1) continue;
            const mids = run.slice(0, upTo + 1).map((t) => {
              const e1 = side(t, true);
              const e2 = side(t, false);
              return { x: (e1.x + e2.x) / 2, y: (e1.y + e2.y) / 2 };
            });
            // (only where there is grass between them: not where a third road already covers it)
            if (mids.filter((q) => ways.every((x) => distToPolyline(q, x.pts) > x.w / 2)).length < mids.length * 0.5 || (sq && mids.some((q) => pointInPoly(q, sq)))) continue;
            const strip = rect((mids[0].x + mids[mids.length - 1].x) / 2, (mids[0].y + mids[mids.length - 1].y) / 2, dist(mids[0], mids[mids.length - 1]) + wide, wide, Math.atan2(mids[mids.length - 1].y - mids[0].y, mids[mids.length - 1].x - mids[0].x));
            if (lots.hits(strip, 0, [LOT.building, LOT.prop]) || (river && mids.some((p) => distToPolyline(p, river) < riverW / 2 + wide / 2 + 0.5))) continue;
            const line = simplifyLine(mids, 0.1).map((p) => ({ x: r2(p.x), y: r2(p.y) }));
            if (line.length >= 2) features.push({ t: 'road', pts: line, w: r2(wide) });
          }
      }
  }

  // ---- no window looking straight into the house next door: a wall right up against another
  // building keeps no window (one would see from room to room across the gap) ----
  {
    const houses = features.filter((x): x is Extract<Feature, { t: 'building' }> => x.t === 'building');
    const byId = new Map(houses.map((b) => [b.id, b]));
    const blind = new Set<Feature>();
    for (const x of features) {
      if (x.t !== 'window' || !x.bid) continue;
      const own = byId.get(x.bid);
      if (!own) continue;
      const nx = -Math.sin(x.a);
      const ny = Math.cos(x.a);
      for (const sd of [1, -1]) {
        const out = (k: number) => ({ x: x.x + nx * sd * k, y: x.y + ny * sd * k });
        if (inBuilding(own, out(0.6))) continue;
        if (houses.some((b) => b !== own && Math.abs(b.poly[0].x - x.x) < 30 && Math.abs(b.poly[0].y - x.y) < 30 && [0.6, 1.2, 1.8, 2.4].some((k) => inBuilding(b, out(k))))) blind.add(x);
      }
    }
    if (blind.size) for (let i = features.length - 1; i >= 0; i--) if (blind.has(features[i])) features.splice(i, 1);
  }

  // ---- villages: where people would stand, townsfolk on some of those spots, and things of a
  // kind side by side made to look different (their own rng: the layout stays the same) ----
  let stands: Stand[] | undefined;
  if (!town) {
    const pr = makeRng(seed ^ 0x57a4d);
    stands = findStands(pr, features, entrances, { w, h });
    features.push(...placeFolk(pr, stands));
    varyLooks(pr, features);
  }
  if (features.some((x) => x.t === 'rampart')) clearCrowded(features);
  return {
    ...(stands ? { stands } : {}),
    name: villageName,
    kind: 'village',
    seed,
    size: { w, h },
    ground: 'grass',
    features,
    walls,
    entrances,
    npcs,
    start: onSquare(clampIn(arrive, 2.5)),
    context: ctx,
  };
}

/** Behind walls it is tight: what ended up in a neighbour's house or in something bigger goes again. */
function clearCrowded(features: Feature[]) {
  type Thing = Extract<Feature, { t: 'furniture' }>;
  const houses = features.filter((x): x is Extract<Feature, { t: 'building' }> => x.t === 'building').map((b) => {
    const parts = b.parts?.length ? b.parts.map((q) => rect(q.x, q.y, q.w, q.h, q.a)) : [b.poly];
    // (its wings too: what stands in one is indoors)
    return { b, box: boxOf(parts.flat(), 1), parts };
  });
  const things = features.filter((x): x is Thing => x.t === 'furniture' && !houses.some(({ b, box }) => x.x > box[0] && x.x < box[2] && x.y > box[1] && x.y < box[3] && inBuilding(b, x)));
  const area = (x: Thing) => x.w * x.h;
  const box = (x: Thing) => rect(x.x, x.y, x.w * 0.85, x.h * 0.85, x.a);
  const gone = new Set<Feature>();
  let stalls = 0;
  for (const x of things) {
    if (x.bid === 'sq' && /stall/.test(x.kind) && ++stalls > 14) gone.add(x);
    const r = Math.max(x.w, x.h);
    if (houses.some((o) => x.x > o.box[0] - r && x.x < o.box[2] + r && x.y > o.box[1] - r && x.y < o.box[3] + r && o.parts.some((q) => polysOverlap(q, box(x), -0.05)))) gone.add(x);
  }
  const big = things.filter((x) => area(x) > 1 && !gone.has(x));
  for (const x of things) if (big.some((o) => o !== x && area(o) > area(x) && dist(o, x) < Math.max(o.w, o.h) && polysOverlap(box(o), box(x), -0.05))) gone.add(x);
  if (gone.size) for (let i = features.length - 1; i >= 0; i--) if (gone.has(features[i])) features.splice(i, 1);
}
