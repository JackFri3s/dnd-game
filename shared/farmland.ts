// Farmland divided over the years, as on old estate maps: strips running back from a road at its
// angle (fanning where it bends), wedges where two roads or a road and the stream meet, fields
// following the stream's curve and stopping at the woods or the village; neighbours share their
// edges, with hedges and walls along the old boundaries as one joined network, a track back to
// the far fields, now and then an orchard, a fenced pasture or a patch left to meadow.
//
// How: each square of open land belongs to the nearest road (or the stream), on one side of it, at
// a distance along it and out from it. Along each side the land is cut into blocks (furlongs),
// each into strips or a few broad fields, one to three deep; the cuts lean, the backs run askew.
// The squares' owners give the fields; the lines between owners are the shared boundaries.
// Everything comes from the caller's random numbers.

import type { Point } from './geometry.ts';
import type { Feature, FenceLook } from './places.ts';
import type { Rng } from './random.ts';
import { area, simplifyLine } from './settle.ts';
import { hull, r2 } from './shapes.ts';

/** A line the land is laid out from: a road (its width) or the stream (with its banks). */
export type Guide = { pts: Point[]; w: number };

/** A field: its outline (in from the boundary a little, for the verge), whose it is, and its lie. */
type Plot = {
  id: number;
  poly: Point[];
  /** Which guide and side it lies on, its block (furlong) along that side and its tier out from it. */
  run: number;
  block: number;
  tier: number;
  /** Its long way (radians) and size in squares. */
  a: number;
  cells: number;
  kind: 'field' | 'pasture' | 'orchard' | 'meadow';
};

/** A stretch of boundary between two fields (or a field and open land: -1), shared by both. */
export type Boundary = { pts: Point[]; a: number; b: number };

type Cut = { s: number; lean: number; block: number };
type Block = { mid: number; tiers: { t: number; slope: number }[]; meadow: boolean };
type Run = { cuts: Cut[]; blocks: Block[]; style: FenceLook | null };

const VERGE = 1.2;

/**
 * Lays out the farmland of a `w` × `h` map. `open(x, y)` says whether the square at (x, y) (its
 * top-left corner) may be farmed, `passable(x, y)` whether a track may cross the point (x, y) on
 * its way from the road. Returns the fields, the boundaries between them and the tracks.
 */
export function patchwork(rng: Rng, w: number, h: number, guides: Guide[], open: (x: number, y: number) => boolean, passable: (x: number, y: number) => boolean = () => true) {
  const W = Math.ceil(w);
  const H = Math.ceil(h);
  const lens = guides.map((g) => {
    const cum = [0];
    for (let i = 1; i < g.pts.length; i++) cum.push(cum[i - 1] + Math.hypot(g.pts[i].x - g.pts[i - 1].x, g.pts[i].y - g.pts[i - 1].y));
    return cum;
  });

  // ---- each side of each guide: blocks along it, cut into strips or broad fields, in tiers ----
  const runs: Run[] = [];
  for (const [gi, g] of guides.entries()) {
    const L = lens[gi][g.pts.length - 1];
    for (let side = 0; side < 2; side++) {
      const cuts: Cut[] = [{ s: -1e9, lean: 0, block: 0 }];
      const blocks: Block[] = [];
      for (let s = rng.range(-6, 0); s < L + 10; ) {
        const len = rng.range(16, 34);
        const strips = rng.chance(0.55);
        const b = blocks.length;
        const tiers: Block['tiers'] = [];
        let t = 0;
        const deep = strips ? rng.int(2, 3) : rng.int(2, 4);
        for (let k = 0; k < deep; k++) {
          t += strips && k === 0 ? rng.range(13, 22) : rng.range(8, 15);
          tiers.push({ t, slope: rng.range(-0.18, 0.18) });
        }
        blocks.push({ mid: s + len / 2, tiers, meadow: rng.chance(0.12) });
        // (the block's first cut leans as the land fell; the strips' cuts lean about alike, each
        // drifting a little from the last)
        let lean = rng.range(-0.35, 0.35);
        cuts.push({ s, lean, block: b });
        for (let x = s; ; ) {
          x += strips ? rng.range(4.5, 8) : rng.range(9, 17);
          if (x > s + len - 3) break;
          lean = Math.max(-0.45, Math.min(0.45, lean + rng.range(-0.15, 0.15)));
          cuts.push({ s: x, lean, block: b });
        }
        s += len;
      }
      runs.push({ cuts, blocks, style: rng.chance(0.15) ? null : rng.chance(0.62) ? 'hedge' : 'drystone' });
    }
  }

  // ---- whose each square is: the nearest guide, the side, the strip, the tier ----
  const label = new Int32Array(W * H).fill(-1);
  const boxes = guides.map((g) => {
    const xs = g.pts.map((p) => p.x);
    const ys = g.pts.map((p) => p.y);
    return [Math.min(...xs) - 50, Math.min(...ys) - 50, Math.max(...xs) + 50, Math.max(...ys) + 50];
  });
  const locate = (px: number, py: number) => {
    let best = { t: Infinity, s: 0, side: 0, g: -1 };
    for (const [gi, g] of guides.entries()) {
      const bx = boxes[gi];
      if (px < bx[0] || py < bx[1] || px > bx[2] || py > bx[3]) continue;
      const pts = g.pts;
      let near = { d: Infinity, s: 0, side: 0, end: false };
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const vx = pts[i + 1].x - a.x;
        const vy = pts[i + 1].y - a.y;
        const l2 = vx * vx + vy * vy || 1;
        const u = ((px - a.x) * vx + (py - a.y) * vy) / l2;
        const k = Math.max(0, Math.min(1, u));
        const [dx, dy] = [px - a.x - vx * k, py - a.y - vy * k];
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < near.d) near = { d, s: lens[gi][i] + k * Math.sqrt(l2), side: vx * (py - a.y) - vy * (px - a.x) > 0 ? 1 : 0, end: (i === 0 && u < 0) || (i === pts.length - 2 && u > 1) };
      }
      const t = near.d - g.w / 2;
      // (past either end of a guide is not its land)
      if (!near.end && t < best.t) best = { t, s: near.s, side: near.side, g: gi };
    }
    return best;
  };
  const where: ({ t: number; s: number; ri: number } | null)[] = new Array(W * H).fill(null);
  // (the fields begin where the open land does: behind the houses along the road, not at it)
  const BIN = 2;
  const first = runs.map(() => new Map<number, number>());
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      if (!open(x, y)) continue;
      const best = locate(x + 0.5, y + 0.5);
      if (best.g < 0 || best.t < VERGE) continue;
      const ri = best.g * 2 + best.side;
      where[y * W + x] = { t: best.t, s: best.s, ri };
      const bin = Math.floor(best.s / BIN);
      first[ri].set(bin, Math.min(first[ri].get(bin) ?? Infinity, best.t));
    }
  const startAt = (ri: number, s: number) => {
    const bin = Math.floor(s / BIN);
    let m = Infinity;
    for (let k = -2; k <= 2; k++) m = Math.min(m, first[ri].get(bin + k) ?? Infinity);
    return m === Infinity ? VERGE : m;
  };
  for (let i = 0; i < where.length; i++) {
    const at = where[i];
    if (!at) continue;
    const run = runs[at.ri];
    let k = 0;
    for (let j = 1; j < run.cuts.length; j++) if (run.cuts[j].s + run.cuts[j].lean * at.t <= at.s) k = j;
    const block = run.blocks[run.cuts[k].block];
    if (!block || block.meadow) continue;
    const out = at.t - startAt(at.ri, at.s);
    const tier = block.tiers.findIndex((q) => out < q.t + q.slope * (at.s - block.mid));
    if (tier < 0) continue;
    label[i] = (at.ri * 4096 + k) * 4 + tier;
  }

  // ---- divided over time: some neighbours made one field (wider, longer, odd-sided) ----
  const join = new Map<number, number>();
  const root = (v: number): number => {
    let r = v;
    while (join.has(r)) r = join.get(r)!;
    return r;
  };
  const seen = new Set<number>();
  for (const v of label) if (v >= 0) seen.add(v);
  for (const v of [...seen].sort((p, q) => p - q)) {
    const r = rng();
    const next = r < 0.12 ? v + 4 : r < 0.2 ? v + 1 : -1; // the next strip along, or the next tier out
    if (next >= 0 && seen.has(next) && (next & 3) >= (v & 3) && root(next) !== root(v)) join.set(root(next), root(v));
  }
  for (let i = 0; i < label.length; i++) if (label[i] >= 0) label[i] = root(label[i]);

  // ---- no thin tails: what is under three squares across goes back to grass ----
  {
    const same = (i: number, j: number) => label[j] === label[i];
    const core = new Uint8Array(W * H);
    for (let y = 1; y < H - 1; y++)
      for (let x = 1; x < W - 1; x++) {
        const i = y * W + x;
        if (label[i] >= 0 && same(i, i - 1) && same(i, i + 1) && same(i, i - W) && same(i, i + W)) core[i] = 1;
      }
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (label[i] < 0 || core[i]) continue;
        let kept = false;
        for (let dy = -1; dy <= 1 && !kept; dy++)
          for (let dx = -1; dx <= 1 && !kept; dx++) {
            const j = (y + dy) * W + x + dx;
            if (x + dx >= 0 && y + dy >= 0 && x + dx < W && y + dy < H && core[j] && label[j] === label[i]) kept = true;
          }
        if (!kept) label[i] = -2;
      }
    for (let i = 0; i < label.length; i++) if (label[i] === -2) label[i] = -1;
  }

  // ---- separate pieces are separate fields; scraps and slivers go back to grass ----
  const comp = new Int32Array(W * H).fill(-1);
  const owner: number[] = [];
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let i = 0; i < label.length; i++) {
    if (label[i] < 0 || comp[i] >= 0) continue;
    const id = owner.length;
    owner.push(label[i]);
    let n = 0;
    comp[i] = id;
    stack.push(i);
    while (stack.length) {
      const j = stack.pop()!;
      n++;
      const x = j % W;
      const y = (j - x) / W;
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const q = ny * W + nx;
        if (comp[q] < 0 && label[q] === label[i]) {
          comp[q] = id;
          stack.push(q);
        }
      }
    }
    sizes.push(n);
  }
  // (a field needs some breadth: squares with their four neighbours in it, a fair share of it)
  const inner = new Array(owner.length).fill(0);
  for (let i = 0; i < comp.length; i++) {
    const c = comp[i];
    if (c < 0) continue;
    const x = i % W;
    if (x > 0 && x < W - 1 && comp[i - 1] === c && comp[i + 1] === c && comp[i - W] === c && comp[i + W] === c) inner[c]++;
  }
  const keep = owner.map((_, c) => sizes[c] >= 26 && inner[c] >= sizes[c] * 0.35);
  for (let i = 0; i < comp.length; i++) if (comp[i] >= 0 && !keep[comp[i]]) comp[i] = -1;
  // (small holes of grass inside a field are part of it)
  fillHoles(comp, W, H);

  const lines = boundaries(comp, W, H);
  // A track back to the far fields now and then, along the line between two blocks from the road
  // (on to the road's edge).
  const runOf = (c: number) => (c >= 0 ? owner[c] >> 14 : -1);
  const blockOf = (c: number) => (c >= 0 ? runs[owner[c] >> 14].cuts[(owner[c] >> 2) & 4095].block : -1);
  const tracks: Point[][] = [];
  const gap = lines.map(() => 0.35);
  const tracked = new Set<number>();
  // (the line between two blocks, from the front of the fields to the back: its pieces joined)
  const groups = new Map<string, number[]>();
  for (const [i, l] of lines.entries()) {
    const ri = runOf(l.a);
    if (ri < 0 || ri !== runOf(l.b) || blockOf(l.a) === blockOf(l.b)) continue;
    const k = `${ri}:${Math.min(blockOf(l.a), blockOf(l.b))}:${Math.max(blockOf(l.a), blockOf(l.b))}`;
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  const key = (p: Point) => `${p.x},${p.y}`;
  for (const [k, ids] of groups) {
    const ri = Number(k.split(':')[0]);
    if (tracked.has(ri)) continue;
    let pts = [...lines[ids[0]].pts];
    const used = [ids[0]];
    for (let grew = true; grew; ) {
      grew = false;
      for (const j of ids) {
        if (used.includes(j)) continue;
        const q = lines[j].pts;
        const [s0, s1, q0, q1] = [key(pts[0]), key(pts[pts.length - 1]), key(q[0]), key(q[q.length - 1])];
        if (s1 === q0) pts = [...pts, ...q.slice(1)];
        else if (s1 === q1) pts = [...pts, ...[...q].reverse().slice(1)];
        else if (s0 === q1) pts = [...q.slice(0, -1), ...pts];
        else if (s0 === q0) pts = [...[...q].reverse().slice(0, -1), ...pts];
        else continue;
        used.push(j);
        grew = true;
      }
    }
    // (from its end nearer the road; long enough to lead somewhere)
    const ends = [pts[0], pts[pts.length - 1]].map((p) => locate(p.x, p.y));
    if (ends[1].t < ends[0].t) pts.reverse();
    const t0 = Math.min(ends[0].t, ends[1].t);
    if (t0 > 40 || length(pts) < 10 || (tracks.length && !rng.chance(0.6))) continue;
    // (on to the road's edge, over open ground)
    const g = guides[Math.floor(ri / 2)];
    const p0 = pts[0];
    let foot = p0;
    let fd = Infinity;
    for (let j = 0; j < g.pts.length - 1; j++) {
      const [a, b] = [g.pts[j], g.pts[j + 1]];
      const vx = b.x - a.x;
      const vy = b.y - a.y;
      const u = Math.max(0, Math.min(1, ((p0.x - a.x) * vx + (p0.y - a.y) * vy) / (vx * vx + vy * vy || 1)));
      const q = { x: a.x + vx * u, y: a.y + vy * u };
      const d = Math.hypot(q.x - p0.x, q.y - p0.y);
      if (d < fd) [fd, foot] = [d, q];
    }
    const edge = fd - g.w / 2 + 0.2;
    const to = { x: r2(p0.x + ((foot.x - p0.x) / (fd || 1)) * edge), y: r2(p0.y + ((foot.y - p0.y) / (fd || 1)) * edge) };
    let ok = true;
    for (let d = 0; d < edge - 1 && ok; d += 0.5) ok = passable(p0.x + ((foot.x - p0.x) / (fd || 1)) * d, p0.y + ((foot.y - p0.y) / (fd || 1)) * d);
    if (!ok) continue;
    tracked.add(ri);
    for (const j of used) gap[j] = 1.1;
    tracks.push([to, ...pts]);
  }
  const plots = stitch(lines, gap, owner.length);
  // (each field's lie and kind)
  const sum = owner.map(() => [0, 0, 0, 0, 0, 0]);
  for (let i = 0; i < comp.length; i++) {
    const c = comp[i];
    if (c < 0) continue;
    const x = (i % W) + 0.5;
    const y = Math.floor(i / W) + 0.5;
    const m = sum[c];
    m[0]++;
    m[1] += x;
    m[2] += y;
    m[3] += x * x;
    m[4] += y * y;
    m[5] += x * y;
  }
  const out: Plot[] = [];
  for (const [c, poly] of plots) {
    const [n, sx, sy, sxx, syy, sxy] = sum[c];
    if (n < 20) continue;
    const mx = sx / n;
    const my = sy / n;
    const a = 0.5 * Math.atan2(2 * (sxy / n - mx * my), sxx / n - mx * mx - (syy / n - my * my));
    const v = owner[c];
    const tier = v & 3;
    const ri = v >> 14;
    const k = (v >> 2) & 4095;
    const r = rng();
    const kind = r < 0.1 ? 'pasture' : r < 0.15 && n >= 36 && n < 260 ? 'orchard' : r < 0.2 && tier > 0 ? 'meadow' : 'field';
    out.push({ id: c, poly, run: ri, block: runs[ri].cuts[k].block, tier, a, cells: n, kind });
  }
  return { plots: out, lines: lines.map((l) => ({ ...l, pts: l.pts.map((p) => ({ x: r2(p.x), y: r2(p.y) })) })), runs, tracks, tracked: gap.map((g) => g > 0.5) };
}

/** Fills small pockets of grass wholly inside one field. */
function fillHoles(comp: Int32Array, W: number, H: number) {
  const seen = new Uint8Array(comp.length);
  for (let i = 0; i < comp.length; i++) {
    if (comp[i] >= 0 || seen[i]) continue;
    const cells: number[] = [];
    const around = new Set<number>();
    let edge = false;
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const j = stack.pop()!;
      cells.push(j);
      const x = j % W;
      const y = (j - x) / W;
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) {
          edge = true;
          continue;
        }
        const q = ny * W + nx;
        if (comp[q] >= 0) around.add(comp[q]);
        else if (!seen[q]) {
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    if (!edge && cells.length < 40 && around.size === 1) {
      const c = [...around][0];
      for (const j of cells) comp[j] = c;
    }
  }
}

/**
 * The lines between owners as shared boundaries, each simplified once, so both sides keep the
 * same line.
 */
function boundaries(comp: Int32Array, W: number, H: number): Boundary[] {
  const own = (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= H ? -1 : comp[y * W + x]);
  // The boundary edges at each grid corner (x, y in 0..W, 0..H): to the right (h) and down (v).
  const VW = W + 1;
  const hEdge = (x: number, y: number) => x >= 0 && x < W && y >= 0 && y <= H && own(x, y - 1) !== own(x, y);
  const vEdge = (x: number, y: number) => y >= 0 && y < H && x >= 0 && x <= W && own(x - 1, y) !== own(x, y);
  const exits = (x: number, y: number) => {
    const out: [number, number][] = [];
    if (hEdge(x, y)) out.push([x + 1, y]);
    if (hEdge(x - 1, y)) out.push([x - 1, y]);
    if (vEdge(x, y)) out.push([x, y + 1]);
    if (vEdge(x, y - 1)) out.push([x, y - 1]);
    return out;
  };
  const sides = (x0: number, y0: number, x1: number, y1: number): [number, number] => (y0 === y1 ? [own(Math.min(x0, x1), y0 - 1), own(Math.min(x0, x1), y0)] : [own(x0 - 1, Math.min(y0, y1)), own(x0, Math.min(y0, y1))]);
  const edgeKey = (x0: number, y0: number, x1: number, y1: number) => (y0 === y1 ? (y0 * VW + Math.min(x0, x1)) * 2 : (Math.min(y0, y1) * VW + x0) * 2 + 1);
  const used = new Set<number>();
  const node = (x: number, y: number) => {
    const e = exits(x, y);
    if (e.length !== 2) return true;
    // (two edges in a line or round a corner: a node only where the owners change)
    const a = sides(x, y, e[0][0], e[0][1]);
    const b = sides(x, y, e[1][0], e[1][1]);
    return !((a[0] === b[0] && a[1] === b[1]) || (a[0] === b[1] && a[1] === b[0]));
  };
  const raw: { pts: Point[]; a: number; b: number }[] = [];
  const walk = (x: number, y: number, nx: number, ny: number) => {
    const pts: Point[] = [{ x, y }];
    const [a, b] = sides(x, y, nx, ny);
    let [px, py, cx, cy] = [x, y, nx, ny];
    used.add(edgeKey(px, py, cx, cy));
    for (let guard = 0; guard < 100000; guard++) {
      pts.push({ x: cx, y: cy });
      if ((cx === x && cy === y) || node(cx, cy)) break;
      const nxt = exits(cx, cy).find(([qx, qy]) => !(qx === px && qy === py) && !used.has(edgeKey(cx, cy, qx, qy)));
      if (!nxt) break;
      [px, py] = [cx, cy];
      [cx, cy] = nxt;
      used.add(edgeKey(px, py, cx, cy));
    }
    raw.push({ pts, a, b });
  };
  for (let y = 0; y <= H; y++)
    for (let x = 0; x <= W; x++) {
      if (!node(x, y)) continue;
      for (const [nx, ny] of exits(x, y)) if (!used.has(edgeKey(x, y, nx, ny))) walk(x, y, nx, ny);
    }
  // (loops with no node on them: a field alone in the grass)
  for (let y = 0; y <= H; y++)
    for (let x = 0; x <= W; x++) for (const [nx, ny] of exits(x, y)) if (!used.has(edgeKey(x, y, nx, ny))) walk(x, y, nx, ny);

  // Each boundary simplified once (a closed one in two halves).
  const lines: Boundary[] = raw.map((r) => {
    const p = r.pts;
    const closed = p.length > 3 && p[0].x === p[p.length - 1].x && p[0].y === p[p.length - 1].y;
    const half = Math.floor(p.length / 2);
    const pts = closed ? [...simplifyLine(p.slice(0, half + 1), 1).slice(0, -1), ...simplifyLine(p.slice(half), 1)] : simplifyLine(p, 1);
    return { pts, a: r.a, b: r.b };
  });
  return lines;
}

/**
 * Each field's outline: its boundaries end to end, brought in from each by its `gap` (the verge,
 * or half a track and its verge).
 */
function stitch(lines: Boundary[], gap: number[], count: number) {
  const byOwner = Array.from({ length: count }, () => [] as number[]);
  for (const [i, l] of lines.entries()) {
    if (l.a >= 0) byOwner[l.a].push(i);
    if (l.b >= 0 && l.b !== l.a) byOwner[l.b].push(i);
  }
  const key = (p: Point) => `${p.x},${p.y}`;
  const plots = new Map<number, Point[]>();
  for (let c = 0; c < count; c++) {
    const mine = byOwner[c];
    if (!mine.length) continue;
    const left = new Set(mine);
    const loops: (Point & { d: number })[][] = [];
    while (left.size) {
      const first = left.values().next().value!;
      left.delete(first);
      const loop = [...lines[first].pts];
      const gaps = loop.map(() => gap[first]);
      for (let guard = 0; guard < 500 && key(loop[loop.length - 1]) !== key(loop[0]); guard++) {
        const end = key(loop[loop.length - 1]);
        let found = -1;
        let rev = false;
        for (const j of left) {
          const l = lines[j].pts;
          if (key(l[0]) === end) found = j;
          else if (key(l[l.length - 1]) === end) [found, rev] = [j, true];
          if (found >= 0) break;
        }
        if (found < 0) break;
        left.delete(found);
        const l = rev ? [...lines[found].pts].reverse() : lines[found].pts;
        // (the gap of the edge from each point on)
        gaps.splice(gaps.length - 1, 1, ...l.map(() => gap[found]));
        loop.push(...l.slice(1));
      }
      if (key(loop[loop.length - 1]) === key(loop[0])) loops.push(loop.slice(0, -1).map((p, i) => ({ ...p, d: gaps[i] })));
    }
    if (!loops.length) continue;
    const [outer, ...holes] = loops.sort((p, q) => area(q) - area(p));
    // (a field round something it may not cover is no field)
    if (outer.length < 3 || holes.some((l) => area(l) > 3) || area(outer) < area(hull(outer)) * 0.8) continue;
    plots.set(c, inset(outer, outer.map((p) => p.d)).map((p) => ({ x: r2(p.x), y: r2(p.y) })));
  }
  return plots;
}

/**
 * An outline brought in all round: each side (from point i to the next) by `d[i]` (or `d`), the
 * corners where the moved sides meet (never too far).
 */
function inset(poly: Point[], d: number | number[]): Point[] {
  const n = poly.length;
  const dd = (i: number) => (typeof d === 'number' ? d : d[(i + n) % n]);
  let s = 0;
  for (let i = 0; i < n; i++) s += poly[i].x * poly[(i + 1) % n].y - poly[(i + 1) % n].x * poly[i].y;
  const sign = s > 0 ? 1 : -1;
  return poly.map((p, i) => {
    const a = poly[(i + n - 1) % n];
    const b = poly[(i + 1) % n];
    const l1 = Math.hypot(p.x - a.x, p.y - a.y) || 1;
    const l2 = Math.hypot(b.x - p.x, b.y - p.y) || 1;
    // (inward normals of the two sides, and how far each moves)
    const n1 = { x: (-(p.y - a.y) / l1) * sign, y: ((p.x - a.x) / l1) * sign };
    const n2 = { x: (-(b.y - p.y) / l2) * sign, y: ((b.x - p.x) / l2) * sign };
    const [d1, d2] = [dd(i - 1), dd(i)];
    const det = n1.x * n2.y - n1.y * n2.x;
    let v = Math.abs(det) < 0.2 ? { x: ((n1.x + n2.x) / 2) * Math.max(d1, d2), y: ((n1.y + n2.y) / 2) * Math.max(d1, d2) } : { x: (d1 * n2.y - d2 * n1.y) / det, y: (n1.x * d2 - n2.x * d1) / det };
    const len = Math.hypot(v.x, v.y);
    const most = Math.max(d1, d2) * 2.5;
    if (len > most) v = { x: (v.x / len) * most, y: (v.y / len) * most };
    return { x: p.x + v.x, y: p.y + v.y };
  });
}

/**
 * The farmland as features: fields, pastures in a fence, orchards (their trees in `trees`), and the
 * hedges and walls along the old boundaries, joined into runs. `nearGuide` says how far a point is
 * from the nearest guide's edge (boundaries along a road are hedged more often).
 */
export function dressFarmland(rng: Rng, land: ReturnType<typeof patchwork>, nearGuide: (p: Point) => number) {
  const { plots, lines, runs } = land;
  const features: Feature[] = [];
  const trees: Point[] = [];
  const byId = new Map(plots.map((p) => [p.id, p]));
  for (const p of plots) {
    if (p.kind === 'field') {
      const r = rng();
      features.push({ t: 'field', poly: p.poly, a: r2(p.a + (p.cells > 120 && rng.chance(0.3) ? Math.PI / 2 : 0)), crop: r < 0.36 ? 'soil' : r < 0.7 ? 'green' : 'gold' });
    } else if (p.kind === 'orchard') {
      // (trees in rows along its long way, a little out of line)
      const ux = Math.cos(p.a);
      const uy = Math.sin(p.a);
      const xs = p.poly.map((q) => q.x * ux + q.y * uy);
      const ys = p.poly.map((q) => -q.x * uy + q.y * ux);
      const inner = inset(p.poly, 1.4);
      for (let u = Math.min(...xs) + 1.5; u < Math.max(...xs); u += 3.2)
        for (let v = Math.min(...ys) + 1.5; v < Math.max(...ys); v += 3.2) {
          const q = { x: u * ux - v * uy + rng.range(-0.3, 0.3), y: u * uy + v * ux + rng.range(-0.3, 0.3) };
          if (inside(q, inner)) trees.push(q);
        }
    }
  }
  // Which boundaries are hedged or walled, and how.
  const looks: (FenceLook | null)[] = lines.map((l, i) => {
    if (land.tracked[i]) return null;
    const A = byId.get(l.a);
    const B = byId.get(l.b);
    if (!A && !B) return null;
    const P = A ?? B!;
    const style = runs[P.run].style;
    const mid = l.pts[Math.floor(l.pts.length / 2)];
    if (A?.kind === 'pasture' || B?.kind === 'pasture') return style && rng.chance(0.5) ? style : 'rail';
    if (A && B) {
      if (A.run !== B.run || A.block !== B.block) return rng.chance(0.85) ? (style ?? 'hedge') : null;
      if (A.tier !== B.tier) return style && rng.chance(0.55) ? style : null;
      return rng.chance(0.08) ? 'hedge' : null;
    }
    // (along a road: often hedged; out at the back: mostly open, fading into the meadow)
    if (nearGuide(mid) < 2.5) return style && rng.chance(0.5) ? style : null;
    return style && rng.chance(0.25) ? style : null;
  });
  // A gateway into each pasture: a gap in its fence on the side nearest a road.
  const gaps = new Set<number>();
  for (const p of plots) {
    if (p.kind !== 'pasture') continue;
    let best = -1;
    let bd = Infinity;
    for (const [i, l] of lines.entries()) {
      if ((l.a !== p.id && l.b !== p.id) || !looks[i]) continue;
      const d = nearGuide(l.pts[Math.floor(l.pts.length / 2)]);
      if (d < bd && length(l.pts) > 4) [bd, best] = [d, i];
    }
    if (best >= 0) gaps.add(best);
  }
  // Joined into runs: boundaries of one look meeting end to end make one fence.
  const segs: { pts: Point[]; look: FenceLook }[] = [];
  for (const [i, l] of lines.entries()) {
    const look = looks[i];
    if (!look) continue;
    if (gaps.has(i)) {
      const [p0, p1] = splitGap(l.pts, 1.8);
      for (const p of [p0, p1]) if (p.length > 1 && length(p) > 0.8) segs.push({ pts: p, look });
    } else segs.push({ pts: l.pts, look });
  }
  return { features: [...features, ...joinRuns(segs).map((s) => ({ t: 'fence' as const, pts: s.pts, look: s.look }))], trees };
}

const length = (pts: Point[]) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) : 0), 0);

function inside(p: Point, poly: Point[]) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** A line with a gap of `gap` squares at its middle: the two pieces either side. */
function splitGap(pts: Point[], gap: number): [Point[], Point[]] {
  const L = length(pts);
  const cutAt = (d: number) => {
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const s = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      if (acc + s >= d) {
        const k = (d - acc) / (s || 1);
        return { i, p: { x: r2(pts[i - 1].x + (pts[i].x - pts[i - 1].x) * k), y: r2(pts[i - 1].y + (pts[i].y - pts[i - 1].y) * k) } };
      }
      acc += s;
    }
    return { i: pts.length - 1, p: pts[pts.length - 1] };
  };
  const a = cutAt((L - gap) / 2);
  const b = cutAt((L + gap) / 2);
  return [[...pts.slice(0, a.i), a.p], [b.p, ...pts.slice(b.i)]];
}

/** Lines of one look meeting end to end (and only two meeting there) joined into one. */
function joinRuns(segs: { pts: Point[]; look: FenceLook }[]) {
  const key = (p: Point) => `${p.x},${p.y}`;
  const ends = new Map<string, number[]>();
  for (const [i, s] of segs.entries())
    for (const p of [s.pts[0], s.pts[s.pts.length - 1]]) {
      const k = key(p) + s.look;
      if (!ends.has(k)) ends.set(k, []);
      ends.get(k)!.push(i);
    }
  const done = new Set<number>();
  const out: { pts: Point[]; look: FenceLook }[] = [];
  const other = (k: string, i: number) => {
    const at = ends.get(k)!;
    return at.length === 2 ? at.find((j) => j !== i && !done.has(j)) : undefined;
  };
  for (const [i, s] of segs.entries()) {
    if (done.has(i)) continue;
    done.add(i);
    let pts = [...s.pts];
    for (const forward of [true, false]) {
      for (let guard = 0; guard < 200; guard++) {
        const end = forward ? pts[pts.length - 1] : pts[0];
        const j = other(key(end) + s.look, i);
        if (j === undefined || done.has(j)) break;
        done.add(j);
        const q = segs[j].pts;
        const fits = key(q[0]) === key(end);
        const add = fits ? q : [...q].reverse();
        pts = forward ? [...pts, ...add.slice(1)] : [...[...add].reverse().slice(0, -1), ...pts];
      }
    }
    out.push({ pts, look: s.look });
  }
  return out;
}

/**
 * How far (in squares, roughly) each square of a `w` × `h` grid is from the nearest square whose
 * value in `grid` is one of `values`.
 */
export function keepOff(grid: { get(x: number, y: number): number }, w: number, h: number, values: number[]) {
  const W = Math.ceil(w);
  const H = Math.ceil(h);
  const d = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) d[y * W + x] = values.includes(grid.get(x + 0.5, y + 0.5)) ? 0 : 1e6;
  const g = Math.SQRT2;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let v = d[i];
      if (x > 0) v = Math.min(v, d[i - 1] + 1);
      if (y > 0) v = Math.min(v, d[i - W] + 1, x > 0 ? d[i - W - 1] + g : 1e6, x < W - 1 ? d[i - W + 1] + g : 1e6);
      d[i] = v;
    }
  for (let y = H - 1; y >= 0; y--)
    for (let x = W - 1; x >= 0; x--) {
      const i = y * W + x;
      let v = d[i];
      if (x < W - 1) v = Math.min(v, d[i + 1] + 1);
      if (y < H - 1) v = Math.min(v, d[i + W] + 1, x < W - 1 ? d[i + W + 1] + g : 1e6, x > 0 ? d[i + W - 1] + g : 1e6);
      d[i] = v;
    }
  return (x: number, y: number) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : d[y * W + x]);
}
