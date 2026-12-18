// Round the edge: the palisade or town wall, the wards' names, farmland, a cave, woods and boulders.

import { dist, type Point } from '../geometry.ts';
import { makeRng } from '../random.ts';
import type { BuildingType, Feature } from '../places.ts';
import { centreOf, distToPolyline, edges, onSquare, r2, rockOn } from '../shapes.ts';
import { NATURE, pickTree, villagePatches } from '../biome-land.ts';
import { LOT } from '../settle.ts';
import { dressFarmland, keepOff, patchwork } from '../farmland.ts';
import type { Yarded } from './yards.ts';

export function outskirts(village: Yarded) {
  const { R, arrive, c, clampIn, crossing, ctx, entrances, f, features, gardenTrees, grid, h, hedges, keepDir, lookRng, lots, noise, ring, ringDist, river, riverW, rng, roads, seed, sqR, town, w, walls } = village;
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

  // ---- farmland on the outskirts: the open land round the village divided into fields from the
  // roads and the stream out, up to the woods (see farmland.ts) ----
  const biome = ctx.biome;
  const woods = biome ? NATURE[biome].woods + (f.ruined ? -0.06 : 0) : f.ruined ? 0.5 : 0.56;
  const forestAt = (p: Point) => {
    const edge = Math.min(p.x, p.y, w - p.x, h - p.y);
    return noise(p.x, p.y, 34) + (edge < 14 ? (14 - edge) / 45 : 0) - (dist(p, c) < R * 1.3 ? 0.25 : 0);
  };
  if (f.farming || rng.chance(0.6)) {
    const fr = makeRng(seed ^ 0xfa2d);
    const outside = (p: Point) => (town ? ringDist(p) > R + 5 : dist(p, c) > R * 0.95);
    // (clear of houses, yards and the square by a few squares, of the stream by its banks)
    const near = keepOff(grid, w, h, [2, 3, 4, 7]);
    // (nor over anything standing about outdoors)
    const things = new Set<number>();
    for (const x of features)
      if (x.t === 'furniture') for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) things.add(Math.floor(x.y + dy) * 10000 + Math.floor(x.x + dx));
    const open = (x: number, y: number) => {
      const p = { x: x + 0.5, y: y + 0.5 };
      return x >= 2 && y >= 2 && x < w - 3 && y < h - 3 && grid.get(p.x, p.y) === 0 && near(x, y) > 3 && !things.has(y * 10000 + x) && outside(p) && forestAt(p) < woods + 0.15 && dist(p, arrive) > 6;
    };
    const guides = [...roads.filter((r) => !r.lane).map((r) => ({ pts: r.pts, w: r.w })), ...(river ? [{ pts: river, w: riverW + 3 }] : [])];
    const passable = (x: number, y: number) => [0, 1].includes(grid.get(x, y)) && near(Math.floor(x), Math.floor(y)) > 1.5 && !things.has(Math.floor(y) * 10000 + Math.floor(x));
    const land = patchwork(fr, w, h, guides, open, passable);
    const nearGuide = (p: Point) => Math.min(...guides.map((g) => distToPolyline(p, g.pts) - g.w / 2));
    const dressed = dressFarmland(fr, land, nearGuide);
    for (const x of dressed.features) {
      if (x.t === 'field') {
        grid.markPoly(x.poly, 5);
        lots.add(x.poly, LOT.field);
        // (now and then a scarecrow in a sown field; its own rng, so the layout stays the same)
        if ((x.crop === 'green' || x.crop === 'gold') && lookRng.chance(0.3)) {
          const mid = centreOf(x.poly);
          features.push({ t: 'furniture', kind: 'scarecrow', x: r2(mid.x + lookRng.range(-1, 1)), y: r2(mid.y + lookRng.range(-1, 1)), w: 2, h: 1, a: r2(lookRng.range(-0.3, 0.3)), bid: 'field' });
        }
      }
      features.push(x);
    }
    for (const p of land.plots) if (p.kind === 'pasture') grid.markPoly(p.poly, 5);
    for (const p of land.plots) if (p.kind === 'orchard') grid.markPoly(p.poly, 7);
    for (const t of dressed.trees) features.push({ t: 'tree', x: r2(t.x), y: r2(t.y), r: r2(fr.range(0.9, 1.25)) });
    for (const t of land.tracks) {
      features.push({ t: 'road', pts: t, w: 1.3, path: true });
      grid.markLine(t, 0.8, 1);
    }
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
  // (towns: their big maps' woods in fewer, bigger crowns, so the map stays small enough to send)
  const step = town ? 3 : 2.5;
  const big = step / 2.5;
  for (let y = step * 0.6; y < h - 1; y += step)
    for (let x = step * 0.6; x < w - 1; x += step) {
      const p = { x: x + rng.range(-step * 0.4, step * 0.4), y: y + rng.range(-step * 0.4, step * 0.4) };
      const dc = dist(p, c);
      if (forestAt(p) > woods) tryTree(p, rng.range(1.3, 2.1) * big);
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
