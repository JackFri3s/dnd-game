// Round the edge: the palisade or town wall, the wards' names, farmland, a cave, woods and boulders.

import { dist, type Point } from '../geometry.ts';
import { makeRng } from '../random.ts';
import type { BuildingType, Feature } from '../places.ts';
import { centreOf, distToPolyline, edges, onSquare, r2, rect, rockOn, walker } from '../shapes.ts';
import { NATURE, pickTree, villagePatches } from '../biome-land.ts';
import { LOT, convex, fieldFeatures, fieldsAlong, groundWarp, pickCrop, probesOf, type Farmland } from '../settle.ts';
import type { Yarded } from './yards.ts';

export function outskirts(village: Yarded) {
  const { R, arrive, c, clampIn, crossing, ctx, entrances, f, features, gardenTrees, grid, h, hedges, keepDir, lookRng, lots, noise, ring, ringDist, river, riverW, rng, roads, seed, sqR, town, w, walls, warp } = village;
  // ---- a palisade (towns: a stone wall with towers), gates where roads and the river go through ----
  if (ring.length) {
    const steps = ring;
    const n = steps.length;
    const ways = [...roads, ...(river ? [{ pts: river, w: riverW + 1 }] : [])];
    const gate = steps.map((a, i) => crossing(ways, a, steps[(i + 1) % n], 1));
    // Start just after a gate, so no run wraps round the start.
    const start = gate.findIndex((g, i) => g && !gate[(i + 1) % n]);
    const runs: Point[][] = [];
    if (start < 0) {
      if (!gate.some(Boolean)) runs.push([...steps, steps[0]]);
    } else {
      let run: Point[] = [];
      for (let k = 1; k <= n; k++) {
        const i = (start + k) % n; // step i runs from steps[i] to steps[i + 1]
        if (gate[i]) {
          if (run.length > 1) runs.push(run);
          run = [];
        } else {
          if (!run.length) run.push(steps[i]);
          run.push(steps[(i + 1) % n]);
        }
      }
      if (run.length > 1) runs.push(run);
    }
    const tower = (p: Point) => {
      features.push({ t: 'tower', x: p.x, y: p.y, r: 2 });
      walls.push(...edges(Array.from({ length: 8 }, (_, k) => ({ x: r2(p.x + Math.cos(((k + 0.5) / 8) * Math.PI * 2) * 2), y: r2(p.y + Math.sin(((k + 0.5) / 8) * Math.PI * 2) * 2) }))));
    };
    for (const pts of runs) {
      features.push({ t: 'fence', pts, ...(town ? { stone: true } : {}) });
      for (let i = 0; i < pts.length - 1; i++) walls.push([pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y]);
      if (!town || pts.length < 7) continue;
      // Towers beside the gates and along long stretches (about every 20 squares).
      const at: number[] = [2, pts.length - 3];
      for (let k = 14; k < pts.length - 9; k += 13) at.push(k);
      for (const k of at) tower(pts[k]);
    }
  }

  // ---- towns: the wards ----
  if (town) {
    // Each ward's name just beside the building it's named after.
    const beside = (type: BuildingType): Point | null => {
      const b = features.find((x): x is Extract<Feature, { t: 'building' }> => x.t === 'building' && x.type === type);
      if (!b) return null;
      const all = (b.parts?.length ? b.parts.map((q) => ({ x: q.x, y: q.y + q.h / 2 })) : b.poly).concat(b.poly);
      return { x: centreOf(b.poly).x, y: Math.max(...all.map((q) => q.y)) + 3 };
    };
    const keepLabel = beside('keep');
    const templeLabel = beside('temple');
    const wards: [string, Point][] = [
      ...(keepLabel ? ([['Castle Ward', keepLabel]] as [string, Point][]) : []),
      [rng.pick(['Old Town', 'Lowtown', "Tanners' Row", 'The Shambles']), { x: c.x - Math.cos(keepDir) * R * 0.75, y: c.y - Math.sin(keepDir) * R * 0.65 }],
      ['Market Square', { x: c.x, y: c.y - sqR * 0.55 }],
      ...(templeLabel ? ([['Temple Ward', templeLabel]] as [string, Point][]) : []),
    ];
    const put: Point[] = [];
    for (const [text, at] of wards) {
      const p = clampIn(at, 6);
      if (put.some((o) => Math.abs(o.x - p.x) < 16 && Math.abs(o.y - p.y) < 5)) continue;
      put.push(p);
      features.push({ t: 'label', ...p, text });
    }
  }

  // ---- farmland on the outskirts: fields of uneven size along the roads, following their
  // bends, one or two deep, with tracks between them; some left fallow as fenced pasture ----
  if (f.farming || rng.chance(0.6)) {
    const land: Farmland = { features: [], hedges: [], tracks: [], fields: [] };
    // (a big field's edges swing gently over its length as well as bending a little, so none
    // reads ruler-straight from afar; neighbours bend alike, keeping their shared edges)
    const swing = groundWarp(seed ^ 0x3f1d, 1, 11);
    const fieldWarp = (p: Point, k = 1) => warp(swing(p, k), k);
    const outside = (p: Point) => (town ? ringDist(p) > R + 5 : dist(p, c) > R * 1.15);
    const fieldOk = (poly: Point[]) => {
      if (!convex(poly)) return false;
      const probes = probesOf(poly);
      if (probes.some((p) => p.x < 2 || p.y < 2 || p.x > w - 2 || p.y > h - 2 || !outside(p))) return false;
      if (!grid.free(probes) || lots.hits(poly, 0.3) || dist(centreOf(poly), arrive) < 6) return false;
      lots.add(poly, LOT.field);
      return true;
    };
    for (const r of roads) {
      if (r.lane) continue;
      const walk = walker(r.pts);
      // Stretches of the road out in the country, each made into fields on both sides.
      let from = -1;
      for (let d = 0; d <= walk.length; d += 2) {
        const p = walk.at(Math.min(d, walk.length)).p;
        const ok = outside(p) && p.x > 4 && p.y > 4 && p.x < w - 4 && p.y < h - 4;
        if (ok && from < 0) from = d;
        if ((!ok || d + 2 > walk.length) && from >= 0) {
          if (d - from > 14) for (const side of [1, -1]) fieldsAlong(rng, walk.at, from + rng.range(0, 3), d - rng.range(0, 3), side, r.w, fieldOk, land, { tiers: rng.chance(0.55) ? 2 : 1 });
          from = -1;
        }
      }
    }
    for (const poly of land.fields) {
      const crop = pickCrop(rng);
      fieldFeatures(rng, poly, crop, land, fieldWarp);
      grid.markPoly(poly, 5);
      // (now and then a scarecrow in a sown field; its own rng, so the layout stays the same)
      if ((crop === 'green' || crop === 'gold') && lookRng.chance(0.3)) {
        const mid = poly.reduce((m, q) => ({ x: m.x + q.x / poly.length, y: m.y + q.y / poly.length }), { x: 0, y: 0 });
        features.push({ t: 'furniture', kind: 'scarecrow', x: r2(mid.x + lookRng.range(-1, 1)), y: r2(mid.y + lookRng.range(-1, 1)), w: 2, h: 1, a: r2(lookRng.range(-0.3, 0.3)), bid: 'field' });
      }
    }
    for (const t of land.tracks) {
      // (a track stays on the map and on its own bank)
      const along = Array.from({ length: 9 }, (_, k) => ({ x: t[0].x + ((t[1].x - t[0].x) * k) / 8, y: t[0].y + ((t[1].y - t[0].y) * k) / 8 }));
      if (along.some((p) => p.x < 2 || p.y < 2 || p.x > w - 2 || p.y > h - 2 || (river && distToPolyline(p, river) < riverW / 2 + 1.5))) continue;
      // (never through a building, a yard or the things in it)
      if (lots.hits(rect((t[0].x + t[1].x) / 2, (t[0].y + t[1].y) / 2, dist(t[0], t[1]), 1, Math.atan2(t[1].y - t[0].y, t[1].x - t[0].x)), 0.3, [LOT.building, LOT.yard, LOT.prop])) continue;
      features.push({ t: 'road', pts: t, w: 1, path: true });
      grid.markLine(t, 0.8, 1);
    }
    features.push(...land.features);
    for (const p of land.hedges) hedges.push(p);
  }

  // ---- a cave or an old mine in a corner, among rocks ----
  if (f.mining || rng.chance(0.5)) {
    for (let tries = 0; tries < 20; tries++) {
      const corner = onSquare({ x: rng.chance(0.5) ? rng.range(7, 16) : rng.range(w - 16, w - 7), y: rng.chance(0.5) ? rng.range(7, 14) : rng.range(h - 14, h - 7) });
      if (!grid.free([corner, { x: corner.x + 4, y: corner.y }, { x: corner.x - 4, y: corner.y }, { x: corner.x, y: corner.y + 4 }, { x: corner.x, y: corner.y - 4 }])) continue;
      const rock = rockOn(rng, corner, rng.range(8, 11), 11);
      features.push({ t: 'rock', poly: rock });
      walls.push(...edges(rock));
      grid.markPoly(rock, 6, 1);
      for (let k = 0; k < 3; k++) {
        const small = rockOn(rng, { x: corner.x + rng.range(-7, 7), y: corner.y + rng.range(-7, 7) }, rng.range(1, 3), 7);
        if (grid.free(small)) {
          features.push({ t: 'rock', poly: small });
          walls.push(...edges(small));
          grid.markPoly(small, 6);
        }
      }
      const towardsCentre = Math.atan2(c.y - corner.y, c.x - corner.x);
      const mouth = onSquare({ x: corner.x + Math.cos(towardsCentre) * 6.5, y: corner.y + Math.sin(towardsCentre) * 6.5 });
      entrances.push({ id: 'cave', name: f.mining ? 'Old mine' : 'Cave mouth', kind: 'cave', x: mouth.x, y: mouth.y, targetId: null });
      break;
    }
  }

  // ---- trees: woods towards the edges, a few on their own, and in gardens ----
  // (in a biome: its trees, and its ground round about: pools and marsh, dunes, drifts...)
  const biome = ctx.biome;
  const wild = biome ? makeRng(seed ^ 0xb10e) : null;
  if (biome && wild)
    for (const patch of villagePatches(wild, biome, w, h, (poly) => grid.free(poly) && !poly.some((q) => dist(q, c) < R))) {
      features.push(patch);
      if (patch.t === 'patch') grid.markPoly(patch.poly, 5);
    }
  const trees: Feature[] = [];
  const tryTree = (p: Point, r: number, garden = false) => {
    // (no woods inside a town's wall: only trees someone planted)
    if (town && !garden && ringDist(p) < R + 3) return;
    const probe = [p, { x: p.x + r * 0.6, y: p.y }, { x: p.x - r * 0.6, y: p.y }, { x: p.x, y: p.y + r * 0.6 }, { x: p.x, y: p.y - r * 0.6 }];
    // (a fruit tree may stand in a yard or a garden, clear of the things in it)
    if (garden && !town ? !probe.every((q) => grid.get(q.x, q.y) === 0 || grid.get(q.x, q.y) === 7) || lots.hits(probe.slice(1), 0.1, [LOT.building, LOT.prop, LOT.field]) : !grid.free(probe)) return;
    // (no crown over a field, a yard or a garden, but for the trees planted in them)
    if (!garden && Array.from({ length: 8 }, (_, k) => grid.get(p.x + Math.cos((k * Math.PI) / 4) * r * 0.95, p.y + Math.sin((k * Math.PI) / 4) * r * 0.95)).some((v) => v === 2 || v === 5 || v === 7)) return;
    // (gardens: fruit trees, or the biome's own where those grow)
    const picked = biome && wild ? pickTree(wild, biome) : 'leafy';
    const kind = garden && ['dead', 'charred', 'cactus', 'crystal', 'mushroom'].includes(picked) ? (picked === 'cactus' ? 'palm' : 'leafy') : picked;
    const size = kind === 'cactus' || kind === 'crystal' ? r * 0.45 : r;
    trees.push({ t: 'tree', x: r2(p.x), y: r2(p.y), r: r2(size), ...(kind === 'leafy' ? {} : { kind }) });
  };
  for (const g of gardenTrees) tryTree(g, rng.range(0.9, 1.4), true);
  for (const g of hedges) tryTree(g, rng.range(0.55, 0.8), true);
  const woods = biome ? NATURE[biome].woods + (f.ruined ? -0.06 : 0) : f.ruined ? 0.5 : 0.56;
  // (towns: their big maps' woods in fewer, bigger crowns, so the map stays small enough to send)
  const step = town ? 3 : 2.5;
  const big = step / 2.5;
  for (let y = step * 0.6; y < h - 1; y += step)
    for (let x = step * 0.6; x < w - 1; x += step) {
      const p = { x: x + rng.range(-step * 0.4, step * 0.4), y: y + rng.range(-step * 0.4, step * 0.4) };
      const edge = Math.min(p.x, p.y, w - p.x, h - p.y);
      const dc = dist(p, c);
      const forest = noise(p.x, p.y, 34) + (edge < 14 ? (14 - edge) / 45 : 0) - (dc < R * 1.3 ? 0.25 : 0);
      if (forest > woods) tryTree(p, rng.range(1.3, 2.1) * big);
      else if (rng.chance(dc > R * 0.7 ? 0.035 : 0.015)) tryTree(p, rng.range(0.9, 1.5));
    }
  features.push(...trees);
  // A few boulders.
  for (let i = 0; i < rng.int(2, 6); i++) {
    const p = { x: rng.range(5, w - 5), y: rng.range(5, h - 5) };
    const poly = rockOn(rng, p, rng.range(1, 3), 6);
    if (dist(p, c) > R && grid.free(poly)) {
      features.push({ t: 'rock', poly });
      walls.push(...edges(poly));
    }
  }

}
