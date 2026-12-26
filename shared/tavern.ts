// An inn's common room, planned before it is furnished (as in the references' taverns):
// 1. the bar along a wall near the kitchen door, the keeper's space behind it with kegs, racks
//    and a cupboard against the wall, stools in front;
// 2. the hearth on another wall, a stone apron in front (drawn by the screens), a rug and two
//    chairs facing the fire;
// 3. clear ways from the front door to every other door, the bar and the fire (kept empty);
// 4. tables in sets that make sense: long tables with benches both sides (or chairs on one),
//    small tables with chairs round them, booths along a wall between low partitions, each set
//    a square clear of the next; then the last of the floor filled as in a busy tavern, small
//    tables whose chairs stand back to back with the next set's (the walks stay open);
// 5. the stores in one place by the kitchen door, and a lived-in look (see `lived`).
// Few kinds of thing, more of the right kind: a tavern is mostly tables and the bar.

import type { Point } from './geometry.ts';
import { CLEAR, FREE, SEAT, SOLID, type Kit, type Spot } from './furnish.ts';

type Cell = [number, number];

/** A piece of a set before it's placed: its squares (X, Y, w × h), its turn, its size as made. */
interface Piece {
  kind: string;
  X: number;
  Y: number;
  w: number;
  h: number;
  a: number;
  fw: number;
  fh: number;
  seat?: boolean;
  /** (a thin thing on a square's edge, not on squares: partitions) */
  edge?: { x: number; y: number };
  /** Which picture (see the furniture's `v`). */
  v?: number;
}

/**
 * The tables of a common room are laid with food: the packs' laden tables are the first four of
 * each size (their bare ones after), and two pushed together are of one wood (0 and 1, 2 and 3).
 */
/** A hearth with its fire burning and what cooks on it (docs/ART.md, set pieces). */
const HEARTH = 12;
const laden = (k: Kit) => k.rng.int(0, 3);

/** The turn of a seat facing (fx, fy): its back the other way. */
const facing = (fx: number, fy: number) => Math.atan2(-fx, fy);

/** The squares just inside a doorway (two for a double door). */
function entryCells(k: Kit, d: Point): Cell[] {
  const { r } = k;
  const near = (a: number, b: number) => Math.abs(a - b) < 0.05;
  const out: Cell[] = [];
  if (near(d.y, r.y) || near(d.y, r.y + r.h)) {
    const Y = near(d.y, r.y) ? r.y : r.y + r.h - 1;
    for (const X of new Set([Math.floor(d.x - 0.5), Math.floor(d.x)])) if (k.inRoom(X, Y)) out.push([X, Y]);
  } else if (near(d.x, r.x) || near(d.x, r.x + r.w)) {
    const X = near(d.x, r.x) ? r.x : r.x + r.w - 1;
    for (const Y of new Set([Math.floor(d.y - 0.5), Math.floor(d.y)])) if (k.inRoom(X, Y)) out.push([X, Y]);
  }
  return out;
}

/** Edge coordinates of a wall spot: the corner on the wall where t = 0, along it (u) and into the room (n). */
function frameOf(s: Spot) {
  if (s.side === 0) return { o: { x: s.X, y: s.Y }, u: { x: 1, y: 0 }, n: { x: 0, y: 1 } };
  if (s.side === 2) return { o: { x: s.X, y: s.Y + s.h }, u: { x: 1, y: 0 }, n: { x: 0, y: -1 } };
  if (s.side === 1) return { o: { x: s.X + s.w, y: s.Y }, u: { x: 0, y: 1 }, n: { x: -1, y: 0 } };
  return { o: { x: s.X, y: s.Y }, u: { x: 0, y: 1 }, n: { x: 1, y: 0 } };
}

/**
 * The cheapest way between two squares (few turns, round seats rather than through them),
 * never through anything solid.
 */
function route(k: Kit, from: Cell, to: Cell): Cell[] | null {
  const { r } = k;
  const W = r.w;
  const N = W * r.h * 4;
  const at = (x: number, y: number, d: number) => ((y - r.y) * W + (x - r.x)) * 4 + d;
  const cost = new Float64Array(N).fill(Infinity);
  const prev = new Int32Array(N).fill(-1);
  const done = new Uint8Array(N);
  const DIRS: Cell[] = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const stepCost = (x: number, y: number) => {
    const c = k.cell(x, y);
    // (walls are kept for the alcoves: a way runs along one only where it must)
    const edge = x === r.x || y === r.y || x === r.x + r.w - 1 || y === r.y + r.h - 1;
    return c === SOLID ? Infinity : c === SEAT ? 4 : c === CLEAR ? 0.35 : edge ? 1.8 : 1;
  };
  for (let d = 0; d < 4; d++) cost[at(from[0], from[1], d)] = 0;
  for (;;) {
    let best = -1;
    for (let i = 0; i < N; i++) if (!done[i] && cost[i] < Infinity && (best < 0 || cost[i] < cost[best])) best = i;
    if (best < 0) return null;
    done[best] = 1;
    const d = best % 4;
    const c = (best - d) / 4;
    const x = (c % W) + r.x;
    const y = Math.floor(c / W) + r.y;
    if (x === to[0] && y === to[1]) {
      const out: Cell[] = [];
      for (let i = best; i >= 0; i = prev[i]) {
        const cc = (i - (i % 4)) / 4;
        out.push([(cc % W) + r.x, Math.floor(cc / W) + r.y]);
      }
      return out.reverse();
    }
    for (let nd = 0; nd < 4; nd++) {
      const nx = x + DIRS[nd][0];
      const ny = y + DIRS[nd][1];
      if (!k.inRoom(nx, ny)) continue;
      const step = stepCost(nx, ny) + (nd === d ? 0 : 0.6);
      const j = at(nx, ny, nd);
      if (cost[best] + step < cost[j]) {
        cost[j] = cost[best] + step;
        prev[j] = best;
      }
    }
  }
}

/**
 * Squares free, and nothing of another set (or the bar, the hearth) touching them: a square's way
 * all round. Seats may stand back to back with another set's seats (benches either side of a half
 * wall), when `seats` says which of these squares are seats.
 */
function roomy(k: Kit, cells: Cell[], gap: boolean, seats?: Set<number>) {
  // (all free first: the quick way out for most places tried)
  for (const [x, y] of cells) if (!k.inRoom(x, y) || k.cell(x, y) !== FREE) return false;
  if (!gap) return true;
  // (the set's own squares are all free, so only others' things count)
  for (const [x, y] of cells)
    for (const [dx, dy] of NEIGHBOURS) {
      const nx = x + dx;
      const ny = y + dy;
      if (!k.inRoom(nx, ny)) continue;
      const c = k.cell(nx, ny);
      if (c === SOLID || (c === SEAT && !loose && !(seats?.has(x * 4096 + y) && benchAt(k, nx, ny)))) return false;
    }
  // (packed close, no table's corner against another's either)
  if (loose)
    for (const [x, y] of cells)
      for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]])
        if (k.inRoom(x + dx, y + dy) && k.cell(x + dx, y + dy) === SOLID && !cells.some(([cx, cy]) => cx === x + dx && cy === y + dy)) return false;
  return true;
}

/** A bench on square (x, y). */
function benchAt(k: Kit, x: number, y: number) {
  return k.added.some((f) => {
    if (f.t !== 'furniture' || f.kind !== 'bench') return false;
    const turned = Math.abs(Math.sin(f.a)) > 0.7;
    const w = turned ? f.h : f.w;
    const h = turned ? f.w : f.h;
    return x + 0.5 > f.x - w / 2 && x + 0.5 < f.x + w / 2 && y + 0.5 > f.y - h / 2 && y + 0.5 < f.y + h / 2;
  });
}

/** The squares of a set's benches (for `roomy`). */
function seatsOf(ps: Piece[]) {
  const out = new Set<number>();
  for (const p of ps) if (p.seat && p.kind === 'bench') for (let j = 0; j < p.h; j++) for (let i = 0; i < p.w; i++) out.add((p.X + i) * 4096 + p.Y + j);
  return out;
}

const NEIGHBOURS: Cell[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/**
 * Filling the last of the floor (see commonRoom): a set may then stand with its chairs against
 * another set's chairs (back to back, as in a full tavern), though never against its table.
 */
let loose = false;

function cellsOf(ps: Piece[]): Cell[] {
  const out: Cell[] = [];
  for (const p of ps) if (!p.edge) for (let j = 0; j < p.h; j++) for (let i = 0; i < p.w; i++) out.push([p.X + i, p.Y + j]);
  return out;
}

/** Places a set (all of it or none); false if it would cut a way off. */
function placeSet(k: Kit, ps: Piece[], gap: boolean) {
  const cells = cellsOf(ps);
  if (!roomy(k, cells, gap, seatsOf(ps))) return false;
  for (const p of ps) if (!p.edge) k.g.mark(p.X, p.Y, p.w, p.h, p.seat ? SEAT : SOLID);
  if (!k.passable()) {
    for (const p of ps) if (!p.edge) k.g.mark(p.X, p.Y, p.w, p.h, FREE);
    return false;
  }
  const { r, rng } = k;
  const inside = (x: number, y: number) => x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h;
  // Nothing grid-perfect: the whole set turned a few degrees (its half walls stay true), each
  // piece then a little more on its own (see `lived`). (On its squares still: what blocks and gives
  // cover is whole squares; the drawing nudges seats about, client/src/map/clutter.ts drawnAt.)
  const turn = rng.chance(0.75) ? rng.range(-0.06, 0.06) : 0;
  for (const p of ps) {
    // (a half wall where a wall already is, along the room's side: none)
    if (p.edge) {
      const nx = -Math.sin(p.a) * 0.5;
      const ny = Math.cos(p.a) * 0.5;
      if (!inside(p.edge.x + nx, p.edge.y + ny) || !inside(p.edge.x - nx, p.edge.y - ny)) continue;
      k.add({ t: 'furniture', kind: p.kind, x: p.edge.x, y: p.edge.y, w: p.fw, h: p.fh, a: p.a });
      continue;
    }
    const c = { x: p.X + p.w / 2, y: p.Y + p.h / 2 };
    const v = p.v ?? (p.kind === 'table' ? laden(k) : undefined);
    const f = k.add({ t: 'furniture', kind: p.kind, x: c.x, y: c.y, w: p.fw, h: p.fh, a: p.a, ...(v !== undefined ? { v } : {}) }, turn || undefined);
    setTurn.set(f, turn);
  }
  return true;
}

/** The turn each set gave its pieces (`lived` adds the pieces' own to it). */
const setTurn = new WeakMap<object, number>();

/**
 * Lived in, never grid-perfect (from the room's seed): tables nudged a degree or two more, benches
 * not quite parallel, chairs turned 5 to 25 degrees and drawn out a little, now and then one turned
 * well away and pushed back as if someone just got up; stools at the bar unevenly spaced and turned.
 * Only drawing: what blocks and gives cover stays on its squares.
 */
function lived(k: Kit) {
  const { rng } = k;
  for (const f of k.added) {
    if (f.t !== 'furniture') continue;
    const base = setTurn.get(f) ?? 0;
    if (f.kind === 'table' || f.kind === 'long table') k.g.setTilt(f, base + rng.range(-0.035, 0.035));
    else if (f.kind === 'bench') k.g.setTilt(f, base + rng.range(-0.05, 0.05));
    else if (f.kind === 'chair') {
      // (turned well away, 0.44: someone just got up; drawn turned further and pushed back, see
      // drawnAt. What's kept stays within 0.45 of square, as the grid's rules want.)
      const away = rng.chance(0.1);
      const t = away ? 0.44 : rng.range(0.09, 0.34);
      k.g.setTilt(f, (away ? 0 : base) + (rng.chance(0.5) ? t : -t));
    } else if (f.kind === 'stool') k.g.setTilt(f, rng.range(-0.44, 0.44));
    else if (f.kind === 'armchair') k.g.setTilt(f, rng.range(-0.25, 0.25));
  }
}

/** Lays out pieces given along (u) and across (v) a set, at (X, Y), standing along x or turned along y. */
function laid(X: number, Y: number, turned: boolean) {
  return (kind: string, u: number, v: number, len: number, dep: number, face: [number, number] | null, seat = false): Piece => {
    const [fx, fy] = face ? (turned ? [face[1], face[0]] : face) : [0, 0];
    const a = face ? facing(fx, fy) : turned ? Math.PI / 2 : 0;
    // (seats and benches: made along their own x, facing +y turned by a)
    const along = face ? Math.abs(fx) < 0.5 : !turned;
    return turned
      ? { kind, X: X + v, Y: Y + u, w: dep, h: len, a, fw: along ? dep : len, fh: along ? len : dep, seat }
      : { kind, X: X + u, Y: Y + v, w: len, h: dep, a, fw: along ? len : dep, fh: along ? dep : len, seat };
  };
}

/** Pieces along a run of `len` squares, 2 or 3 long each (the packs' benches and bar counters). */
const pieceRuns = (len: number): number[] => (len <= 3 ? [len] : len === 4 ? [2, 2] : len === 5 ? [3, 2] : [3, 3]);
const benchRuns = pieceRuns;

/**
 * A long table with benches both sides (or chairs on one), now and then a chair at its end;
 * or, `wall` set, pushed against a wall with one bench (the table on row 0 or 1 as `wall` is 0 or 1).
 */
function longTable(k: Kit, X: number, Y: number, turned: boolean, L: number, wall: 0 | 1 | null = null): Piece[] {
  const { rng } = k;
  const put = laid(X, Y, turned);
  // A half wall on a square's edge: from (u, v), `len` along the set (or across it).
  const half = (u: number, v: number, len: number, across: boolean): Piece => {
    const runsX = turned === across;
    const c = turned ? { x: X + v + (across ? len / 2 : 0), y: Y + u + (across ? 0 : len / 2) } : { x: X + u + (across ? 0 : len / 2), y: Y + v + (across ? len / 2 : 0) };
    return { kind: 'partition', X: 0, Y: 0, w: 0, h: 0, a: runsX ? 0 : Math.PI / 2, fw: len, fh: 0.2, edge: c };
  };
  if (wall !== null) {
    const out: Piece[] = [put('long table', 0, wall, L, 1, null)];
    const t = out[0];
    const { r } = k;
    // (against the wall, or not at all)
    if (turned ? t.X !== r.x && t.X + 1 !== r.x + r.w : t.Y !== r.y && t.Y + 1 !== r.y + r.h) return [{ ...t, X: -999 }];
    let u = 0;
    for (const n of benchRuns(L)) {
      out.push(put('bench', u, 1 - wall, n, 1, wall ? [0, 1] : [0, -1], true));
      u += n;
    }
    // (an alcove: half walls out from the wall at both ends)
    out.push(half(0, 0, 2, true), half(L, 0, 2, true));
    return out;
  }
  const end = rng.chance(0.35) ? (rng.chance(0.5) ? -1 : L) : null;
  const u0 = end === -1 ? 1 : 0;
  const out: Piece[] = [put('long table', u0, 1, L, 1, null)];
  for (const [v, face] of [[0, [0, 1]], [2, [0, -1]]] as [number, [number, number]][]) {
    let u = 0;
    for (const n of benchRuns(L)) {
      out.push(put('bench', u0 + u, v, n, 1, face, true));
      u += n;
    }
  }
  if (end !== null) out.push(put('chair', end === -1 ? 0 : u0 + L, 1, 1, 1, end === -1 ? [1, 0] : [-1, 0], true));
  // Most long tables have a half wall behind one bench, splitting the room into bays.
  if (rng.chance(0.7)) out.push(rng.chance(0.5) ? half(u0, 0, L, false) : half(u0, 3, L, false));
  return out;
}

/**
 * A laden long table as the references' (the packs' laden long table, about 3 × 1.1): chairs drawn
 * up down both sides, or a bench along one, and most times a chair at an end (5 × 3 squares in all).
 */
function wideTable(k: Kit, X: number, Y: number, turned: boolean): Piece[] {
  const { rng } = k;
  const put = laid(X, Y, turned);
  const out: Piece[] = [put('long table', 1, 1, 3, 1, null)];
  const bench = rng.chance(0.35) ? rng.pick([0, 2]) : -1;
  for (const [v, face] of [[0, [0, 1]], [2, [0, -1]]] as [number, [number, number]][]) {
    if (v === bench) out.push(put('bench', 1, v, 3, 1, face, true));
    else for (const u of [1, 2, 3]) if (u === 2 || rng.chance(0.85)) out.push(put('chair', u, v, 1, 1, face, true));
  }
  for (const [u, face] of [[0, [1, 0]], [4, [-1, 0]]] as [number, [number, number]][]) if (rng.chance(0.45)) out.push(put('chair', u, 1, 1, 1, face, true));
  return out;
}

/** A small table (1 × 1, 2 × 1 or 2 × 2) with chairs round it, at least two. */
function smallTable(k: Kit, X: number, Y: number, turned: boolean, tw: number, th: number, tight = false): Piece[] {
  const { rng } = k;
  const put = laid(X, Y, turned);
  const out: Piece[] = [put('table', 1, 1, tw, th, null)];
  const spots: [number, number, [number, number]][] = [];
  for (let u = 1; u <= tw; u++) spots.push([u, 0, [0, 1]], [u, th + 1, [0, -1]]);
  for (let v = 1; v <= th; v++) spots.push([0, v, [1, 0]], [tw + 1, v, [-1, 0]]);
  // (only where a chair can stand: free, and not against another set unless the room is small)
  const ok = spots.filter(([u, v]) => {
    const x = turned ? X + v : X + u;
    const y = turned ? Y + u : Y + v;
    if (!k.inRoom(x, y) || k.cell(x, y) !== FREE) return false;
    if (tight) return true;
    for (const [dx, dy] of NEIGHBOURS) {
      const c = k.inRoom(x + dx, y + dy) ? k.cell(x + dx, y + dy) : FREE;
      if (c === SOLID || (c === SEAT && !loose)) return false;
    }
    return true;
  });
  // (a little table seats two or three, never four crowding it)
  const chosen = ok.filter(() => rng.chance(0.75)).slice(0, tw * th === 1 ? 3 : 6);
  for (const s of rng.shuffle(ok)) if (chosen.length < 2 && !chosen.includes(s)) chosen.push(s);
  for (const [u, v, face] of chosen) out.push(put('chair', u, v, 1, 1, face, true));
  // (a table nobody can sit at isn't one: no set)
  return chosen.length >= Math.min(2, tw * th + 1) ? out : [{ ...out[0], X: -999 }];
}

type Bay = 'booth' | 'chairs' | 'small' | 'long';

/**
 * A row of alcoves along a wall spot (2 deep): a booth (bench, table, bench running out from the
 * wall: 3 wide), the same table with two chairs each side, a small table against
 * the wall with chairs on three sides (3 wide), or a long table against the wall with its bench
 * (3 or 4 wide: the table is about 3 long, with a chair at its end in a 4-wide bay). A half wall
 * only where `cut` says (by the bay's edge: 0 the row's start, bays.length its end), so a set has
 * a wall at one side, not a stall round it.
 */
function alcoves(s: Spot, bays: [Bay, number][], cut: (i: number) => boolean = () => false): Piece[] {
  const { o, u, n: nv } = frameOf(s);
  const at = (t: number, i: number) => ({ x: o.x + u.x * t + nv.x * i, y: o.y + u.y * t + nv.y * i });
  const box = (t: number, len: number, i0: number, dep: number): Pick<Piece, 'X' | 'Y' | 'w' | 'h'> => {
    const a = at(t, i0);
    const b = at(t + len, i0 + dep);
    return { X: Math.min(a.x, b.x), Y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
  };
  const out: Piece[] = [];
  // (pieces made along x: along the wall turned to u, running out from it turned to n)
  const along = Math.atan2(u.y, u.x);
  const outward = Math.atan2(nv.y, nv.x);
  const cuts = [0];
  let t = 0;
  for (const [bay, w] of bays) {
    if (bay === 'booth') {
      out.push({ kind: 'bench', ...box(t, 1, 0, 2), a: facing(u.x, u.y), fw: 2, fh: 1, seat: true });
      out.push({ kind: 'table', ...box(t + 1, 1, 0, 2), a: outward, fw: 2, fh: 1 });
      out.push({ kind: 'bench', ...box(t + 2, 1, 0, 2), a: facing(-u.x, -u.y), fw: 2, fh: 1, seat: true });
    } else if (bay === 'chairs') {
      out.push({ kind: 'table', ...box(t + 1, 1, 0, 2), a: outward, fw: 2, fh: 1 });
      for (const i of [0, 1]) {
        out.push({ kind: 'chair', ...box(t, 1, i, 1), a: facing(u.x, u.y), fw: 1, fh: 1, seat: true });
        out.push({ kind: 'chair', ...box(t + 2, 1, i, 1), a: facing(-u.x, -u.y), fw: 1, fh: 1, seat: true });
      }
    } else if (bay === 'small') {
      out.push({ kind: 'table', ...box(t + 1, 1, 0, 1), a: along, fw: 1, fh: 1 });
      out.push({ kind: 'chair', ...box(t, 1, 0, 1), a: facing(u.x, u.y), fw: 1, fh: 1, seat: true });
      out.push({ kind: 'chair', ...box(t + 2, 1, 0, 1), a: facing(-u.x, -u.y), fw: 1, fh: 1, seat: true });
      out.push({ kind: 'chair', ...box(t + 1, 1, 1, 1), a: facing(-nv.x, -nv.y), fw: 1, fh: 1, seat: true });
    } else {
      // (a 3-long table against the wall, its bench, and in a 4-wide bay a chair at its end)
      out.push({ kind: 'long table', ...box(t, 3, 0, 1), a: along, fw: 3, fh: 1 });
      out.push({ kind: 'bench', ...box(t, 3, 1, 1), a: facing(-nv.x, -nv.y), fw: 3, fh: 1, seat: true });
      if (w === 4) out.push({ kind: 'chair', ...box(t + 3, 1, 0, 1), a: facing(-u.x, -u.y), fw: 1, fh: 1, seat: true });
    }
    t += w;
    cuts.push(t);
  }
  cuts.forEach((e, i) => cut(i) && out.push({ kind: 'partition', X: 0, Y: 0, w: 0, h: 0, a: outward, fw: 2, fh: 0.2, edge: at(e, 1) }));
  return out;
}

/**
 * An island out in the room: a half wall `len` long with a row of alcoves on each side of it
 * (4 deep in all), at (X, Y), along x or turned along y; each side its own bays.
 */
function island(X: number, Y: number, turned: boolean, len: number, bays: [Bay, number][], other: [Bay, number][] = bays): Piece[] {
  const a: Spot = turned ? { X, Y, w: 2, h: len, a: 0, side: 1 } : { X, Y, w: len, h: 2, a: 0, side: 2 };
  const b: Spot = turned ? { X: X + 2, Y, w: 2, h: len, a: 0, side: 3 } : { X, Y: Y + 2, w: len, h: 2, a: 0, side: 0 };
  const spine: Piece = { kind: 'partition', X: 0, Y: 0, w: 0, h: 0, a: turned ? Math.PI / 2 : 0, fw: len, fh: 0.2, edge: turned ? { x: X + 2, y: Y + len / 2 } : { x: X + len / 2, y: Y + 2 } };
  // (a half wall only down its spine: more of them, round every bay, read as a maze)
  return [...alcoves(a, bays), ...alcoves(b, other), spine];
}

/** Bays filling a run of `len` squares exactly (null if they can't). */
function baysFor(k: Kit, len: number, island = false): [Bay, number][] | null {
  const out: [Bay, number][] = [];
  let left = len;
  while (left > 0) {
    const fits: [Bay, number][] = ([['booth', 3], ['chairs', 3], ['chairs', 3], ['small', 3], ['long', 3], ['long', 4]] as [Bay, number][]).filter(([bay, w]) => (w === left || left - w >= 3) && !(island && bay === 'long'));
    if (!fits.length) return null;
    const pick = k.rng.pick(fits);
    out.push(pick);
    left -= pick[1];
  }
  return out;
}

/** The bar: kegs, racks and a cupboard on the wall, the keeper's walk, the counter, stools. */
function bar(k: Kit, kitchen: Point | null, front: Point | null): { s: Spot; gap: Cell | null } | null {
  const { rng, r } = k;
  if (Math.min(r.w, r.h) < 6) {
    const s = k.wall('bar', 3, 1, front ? { near: front, far: true } : {});
    if (s) for (let t = 0; t < 3; t++) if (rng.chance(0.7)) k.seat('stool', ...k.cellOf(s, t, 1), s.a + Math.PI);
    return s ? { s, gap: null } : null;
  }
  type Cand = { s: Spot; L: number; gapAtStart: boolean; score: number };
  const cands: Cand[] = [];
  const maxL = Math.min(r.w * r.h >= 80 ? 6 : 5, Math.max(r.w, r.h) - 3);
  for (let L = maxL; L >= 3; L--) {
    for (const s of k.wallSpots(L, 3)) {
      let free = true;
      for (let t = 0; t < L && free; t++) for (let i = 0; i < 3 && free; i++) free = k.cell(...k.cellOf(s, t, i)) === FREE;
      if (!free) continue;
      const m = { x: s.X + s.w / 2, y: s.Y + s.h / 2 };
      for (const gapAtStart of [true, false]) {
        const g = gapAtStart ? 0 : L - 1;
        const [gx, gy] = k.cellOf(s, g, 3);
        if (!k.inRoom(gx, gy) || k.cell(gx, gy) === SOLID) continue;
        // (closed at its far end by the side wall: the keeper's space reads as one)
        const [ex, ey] = k.cellOf(s, gapAtStart ? L : -1, 1);
        const closed = !k.inRoom(ex, ey);
        const [wx, wy] = k.cellOf(s, g, 1);
        let score = L * 0.7 + (closed ? 5 : 0) + rng() * 1.5;
        if (front) score += Math.min(6, Math.hypot(m.x - front.x, m.y - front.y)) * 0.35;
        if (kitchen) score -= Math.hypot(wx + 0.5 - kitchen.x, wy + 0.5 - kitchen.y) * 0.6;
        cands.push({ s, L, gapAtStart, score });
      }
    }
  }
  cands.sort((a, b) => b.score - a.score);
  // (first only places where the arm fits too; then, in a cramped room, without it)
  for (const { s, L, gapAtStart, needArm } of [true, false].flatMap((needArm) => cands.slice(0, 12).map((c) => ({ ...c, needArm })))) {
    const g = gapAtStart ? 0 : L - 1;
    const [gx, gy] = k.cellOf(s, g, 3);
    // The walk behind the bar (and the gap at its end) can be crossed but holds nothing; the
    // square past the gap is kept clear, so the keeper can always get in.
    for (let t = 0; t < L; t++) k.g.mark(...k.cellOf(s, t, 1), 1, 1, SEAT);
    k.g.mark(...k.cellOf(s, g, 2), 1, 1, SEAT);
    const was = k.cell(gx, gy);
    k.g.mark(gx, gy, 1, 1, CLEAR);
    // The counter in pieces as long as the packs' (about 2 and 3 squares), all or none.
    const t0 = gapAtStart ? 1 : 0;
    const counter: Cell[] = [];
    for (let t = t0; t < t0 + L - 1; t++) counter.push(k.cellOf(s, t, 2));
    // (and the shelves behind it; where its far end stands open, the arm that closes the
    // keeper's walk: a bar open at both ends would stand loose in the room, so then the next place)
    for (let t = 0; t < L; t++) counter.push(k.cellOf(s, t, 0));
    const endT0 = gapAtStart ? L : -1;
    if (needArm && k.inRoom(...k.cellOf(s, endT0, 1))) counter.push(k.cellOf(s, endT0, 1), k.cellOf(s, endT0, 2));
    const fits = counter.every(([x, y]) => k.inRoom(x, y) && k.cell(x, y) === FREE);
    if (fits) for (const [x, y] of counter) k.g.mark(x, y, 1, 1, SOLID);
    const ok = fits && k.passable();
    if (fits) for (const [x, y] of counter) k.g.mark(x, y, 1, 1, FREE);
    if (!ok) {
      for (let t = 0; t < L; t++) k.g.mark(...k.cellOf(s, t, 1), 1, 1, FREE);
      k.g.mark(...k.cellOf(s, g, 2), 1, 1, FREE);
      k.g.mark(gx, gy, 1, 1, was);
      continue;
    }
    // (all of one wood: the same `v` picks the same picture set on the screens)
    const wood = rng.int(0, 7);
    const ofWood = () => {
      const f = k.added[k.added.length - 1];
      if (f?.t === 'furniture' && f.kind === 'bar') f.v = wood;
    };
    for (let t = t0, i = 0, runs = pieceRuns(L - 1); i < runs.length; t += runs[i++]) if (k.inRow('bar', s, t, runs[i], 2)) ofWood();
    // Flagstones under the keeper's walk and the kegs (spills and rolled barrels), a little past its ends.
    {
      const [ax, ay] = k.cellOf(s, -1, 0);
      const [bx, by] = k.cellOf(s, L, 1);
      k.patch(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax) + 1, Math.abs(by - ay) + 1, 'flag');
    }
    // Against the wall behind, all along: kegs side by side, a wine rack, shelves of bottles, a cupboard.
    const back = rng.shuffle(['kegs', 'kegs', 'wine rack', 'shelf', 'cupboard']);
    for (let t = 0, i = 0; t < L; ) {
      const what = back[i++ % back.length];
      if (t + 2 <= L && what !== 'cupboard') {
        if (what === 'kegs') for (const j of [0, 1]) k.inRow('keg', s, t + j, 1, 0);
        else k.inRow(what, s, t, 2, 0);
        t += 2;
      } else {
        k.inRow(t + 1 < L ? 'cupboard' : rng.pick(['barrel', 'keg']), s, t, 1, 0);
        t += 1;
      }
    }
    // Stools along the front, most of them.
    for (let t = gapAtStart ? 1 : 0; t < (gapAtStart ? L : L - 1); t++) if (rng.chance(0.8)) k.seat('stool', ...k.cellOf(s, t, 3), s.a + Math.PI);
    // (open floor before the bar: room to stand with a drink)
    for (let t = 0; t < L && k.area() >= 64; t++) {
      const [x, y] = k.cellOf(s, t, 4);
      if (k.inRoom(x, y) && k.cell(x, y) === FREE) k.g.mark(x, y, 1, 1, CLEAR);
    }
    // Where the far end stands open, the counter turns back to close the keeper's walk: an L,
    // with a stool or two at its side.
    const endT = gapAtStart ? L : -1;
    const arm: Cell[] = [k.cellOf(s, endT, 1), k.cellOf(s, endT, 2)];
    if (arm.every(([x, y]) => k.inRoom(x, y) && k.cell(x, y) === FREE)) {
      for (const [x, y] of arm) k.g.mark(x, y, 1, 1, SOLID);
      if (k.passable()) {
        const [x0, y0] = k.cellOf(s, 0, 0);
        const [x1, y1] = k.cellOf(s, 1, 0);
        const sign = gapAtStart ? 1 : -1;
        const f = { x: (x1 - x0) * sign, y: (y1 - y0) * sign };
        k.add({ t: 'furniture', kind: 'bar', x: (arm[0][0] + arm[1][0]) / 2 + 0.5, y: (arm[0][1] + arm[1][1]) / 2 + 0.5, w: 2, h: 1, a: facing(f.x, f.y), v: wood }, 0);
        for (const i of [1, 2]) if (rng.chance(0.7)) k.seat('stool', ...k.cellOf(s, endT + sign, i), facing(-f.x, -f.y));
      } else for (const [x, y] of arm) k.g.mark(x, y, 1, 1, FREE);
    }
    return { s, gap: [gx, gy] };
  }
  const s = k.wall('bar', 3, 1, front ? { near: front, far: true } : {});
  return s ? { s, gap: null } : null;
}

/** The hearth on a wall away from the bar and the door: firewood by it, the apron kept clear, a rug and two chairs facing it. */
function hearth(k: Kit, barSpot: Spot | null, front: Point | null): Spot | null {
  const { rng } = k;
  const spots = k.wallSpots(2, 1).filter((s) => {
    for (let i = 1; i <= 2; i++) for (let t = 0; t < 2; t++) if (k.cell(...k.cellOf(s, t, i)) !== FREE) return false;
    return true;
  });
  const score = (s: Spot) => {
    const m = { x: s.X + s.w / 2, y: s.Y + s.h / 2 };
    let v = rng() * 2;
    if (front) v += Math.min(5, Math.hypot(m.x - front.x, m.y - front.y)) * 0.4;
    if (barSpot) v += barSpot.side === s.side ? -3 : Math.min(6, Math.hypot(m.x - barSpot.X - barSpot.w / 2, m.y - barSpot.Y - barSpot.h / 2)) * 0.5;
    return v;
  };
  // Scored once each: a comparator that draws from the rng would depend on the engine's sort.
  const ranked = spots.map((s) => ({ s, v: score(s) })).sort((a, b) => b.v - a.v);
  for (const { s } of ranked.slice(0, 8)) {
    if (!k.put('hearth', s, 2, 1, 0, HEARTH + ((s.X + s.Y) % 3))) continue;
    // The apron in front stays clear (the screens draw its stones).
    for (let t = 0; t < 2; t++) {
      const [x, y] = k.cellOf(s, t, 1);
      if (k.cell(x, y) === FREE) k.g.mark(x, y, 1, 1, CLEAR);
    }
    // Firewood beside it, against the same wall.
    // (a stack two squares long, as the packs' are)
    for (const t of rng.shuffle([-2, 2])) if (k.inRoom(...k.cellOf(s, t, 0)) && k.inRoom(...k.cellOf(s, t + 1, 0)) && k.inRow('firewood', s, t, 2, 0)) break;
    return s;
  }
  return null;
}

/** Two chairs facing the fire past its apron, turned a little to it; on a rug in a big room. */
function fireside(k: Kit, s: Spot) {
  const { rng } = k;
  {
    const rugT = rng.chance(0.5) ? -1 : 0;
    const cells: Cell[] = [];
    for (let i = 2; i <= 3; i++) for (let t = rugT; t < rugT + 3; t++) cells.push(k.cellOf(s, t, i));
    if (k.area() >= 64 && rng.chance(0.75) && cells.every(([x, y]) => k.inRoom(x, y) && k.cell(x, y) === FREE)) {
      const xs = cells.map((c) => c[0]);
      const ys = cells.map((c) => c[1]);
      k.rug(Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs) + 1, Math.max(...ys) - Math.min(...ys) + 1);
      for (const [t, turn] of [[rugT, -0.45], [rugT + 2, 0.45]] as [number, number][]) {
        const [x, y] = k.cellOf(s, t, 2);
        k.seat('armchair', x, y, s.a + Math.PI + turn);
      }
      for (const [x, y] of cells) if (k.cell(x, y) === FREE) k.g.mark(x, y, 1, 1, CLEAR);
      // In a big room the fireside is a step up: a platform from the hearth out past the chairs,
      // its step in the middle of its front (kept clear).
      if (k.area() >= 110) {
        const { n } = frameOf(s);
        // (a square of bare boards past the rug where there's room, so its edge and step show)
        const open = (i: number) => [0, 1, 2].every((t) => {
          const [x, y] = k.cellOf(s, rugT + t, i);
          return k.inRoom(x, y) && (k.cell(x, y) === FREE || k.cell(x, y) === CLEAR);
        });
        const deep = open(4) && open(5) ? 4 : 3;
        if (deep === 4) for (const t of [0, 1, 2]) k.g.mark(...k.cellOf(s, rugT + t, 4), 1, 1, CLEAR);
        const [ax, ay] = k.cellOf(s, rugT, 0);
        const [bx, by] = k.cellOf(s, rugT + 2, deep);
        const [sx, sy] = k.cellOf(s, rugT + 1, deep + 1);
        if (k.inRoom(sx, sy) && k.cell(sx, sy) !== SOLID) {
          if (k.cell(sx, sy) === FREE) k.g.mark(sx, sy, 1, 1, CLEAR);
          const step = { x: sx + 0.5 - n.x * 0.32, y: sy + 0.5 - n.y * 0.32, w: 1.3, a: s.a };
          k.patch(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax) + 1, Math.abs(by - ay) + 1, 'wood', { boards: 'wood3', raised: true, step });
        }
      }
    } else {
      for (const [t, turn] of [[0, -0.3], [1, 0.3]] as [number, number][]) {
        const [x, y] = k.cellOf(s, t, 2);
        if (k.inRoom(x, y)) k.seat('armchair', x, y, s.a + Math.PI + turn);
      }
    }
  }
}

/** Clear ways from the front door to the other doors, the bar's gap and the hearth. */
function ways(k: Kit, from: Cell | null, to: Cell[]) {
  if (!from) return;
  for (const t of to) {
    const path = route(k, from, t);
    if (path) for (const [x, y] of path) if (k.cell(x, y) === FREE) k.g.mark(x, y, 1, 1, CLEAR);
  }
}

/**
 * Every place a set could go (both ways round), best first. `core` (u, v, length, depth: squares
 * every such set covers, as laid out along x) rules places out quickly before a set is made.
 */
function bestSet(k: Kit, make: (X: number, Y: number, turned: boolean) => Piece[], score: (ps: Piece[]) => number, gap: boolean, core: [number, number, number, number]) {
  const { r } = k;
  const all: { ps: Piece[]; v: number }[] = [];
  const [cu, cv, cl, cd] = core;
  const free = (X: number, Y: number, turned: boolean) => {
    for (let i = 0; i < cl; i++)
      for (let j = 0; j < cd; j++) {
        const x = turned ? X + cv + j : X + cu + i;
        const y = turned ? Y + cu + i : Y + cv + j;
        if (!k.inRoom(x, y) || k.cell(x, y) !== FREE) return false;
        // (nothing solid of another set beside it either: roomy would turn it down anyway)
        if (gap) for (const [dx, dy] of NEIGHBOURS) if (k.inRoom(x + dx, y + dy) && k.cell(x + dx, y + dy) === SOLID) return false;
      }
    return true;
  };
  for (const turned of [false, true])
    for (let Y = r.y - 1; Y < r.y + r.h; Y++)
      for (let X = r.x - 1; X < r.x + r.w; X++) {
        if (!free(X, Y, turned)) continue;
        const ps = make(X, Y, turned);
        if (!roomy(k, cellsOf(ps), gap, seatsOf(ps))) continue;
        all.push({ ps, v: score(ps) + k.rng() * 1.2 });
      }
  all.sort((a, b) => b.v - a.v);
  for (const c of all.slice(0, 10)) if (placeSet(k, c.ps, gap)) return c.ps;
  return null;
}

export function commonRoom(k: Kit) {
  const { rng, r } = k;
  loose = false;
  const links = k.links;
  const frontDoor = k.doors[0] && links.find((l) => l.at === k.doors[0])?.to === 'outside' ? k.doors[0] : null;
  const entry = frontDoor ? entryCells(k, frontDoor) : [];
  const front = entry[0] ?? null;
  // (the way in kept clear: the doorway and the squares straight in from it; the squares
  // beside it, kept for every building, may hold a table here, as in a busy tavern)
  if (frontDoor && entry.length) {
    const near = (a: number, b: number) => Math.abs(a - b) < 0.05;
    const inward = (d: Point): Cell => (near(d.y, r.y) ? [0, 1] : near(d.y, r.y + r.h) ? [0, -1] : near(d.x, r.x) ? [1, 0] : [-1, 0]);
    // (every doorway's squares and the ones straight in from them stay clear: the other doors' too)
    const keepCells = k.doors.flatMap((d) => {
      const [ix, iy] = inward(d);
      return entryCells(k, d).flatMap(([ex, ey]): Cell[] => [[ex, ey], [ex + ix, ey + iy]]);
    });
    const kept = (x: number, y: number) => keepCells.some(([kx, ky]) => kx === x && ky === y);
    for (const [ex, ey] of entry)
      for (let dy = -1; dy <= 2; dy++)
        for (let dx = -1; dx <= 2; dx++) {
          const x = ex + dx;
          const y = ey + dy;
          if (k.inRoom(x, y) && k.cell(x, y) === CLEAR && !kept(x, y)) k.g.mark(x, y, 1, 1, FREE);
        }
  }
  const frontPt = front ? { x: front[0] + 0.5, y: front[1] + 0.5 } : null;
  const kitchenLink = links.find((l) => l.to === 'kitchen') ?? links.find((l) => l.to === 'storeroom');
  // (what's kept clear already: both sides of each doorway, the foot of the stairs)
  const keep: Cell[] = [];
  for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if (k.cell(x, y) === CLEAR && !(front && Math.abs(x - front[0]) + Math.abs(y - front[1]) <= 2)) keep.push([x, y]);
  const b = bar(k, kitchenLink?.at ?? null, frontPt);
  // (a small room seats its guests first: the chairs by the fire only where there's room left)
  const tight = r.w * r.h < 64;
  const fire = hearth(k, b?.s ?? null, frontPt);
  if (fire && !tight) fireside(k, fire);
  // Ways through the room: to each other door, the stairs, the bar's gap, the hearth's apron.
  // (the doors and the bar: the stairs and the fire are reached from these anyway)
  // (only the main one, door to bar, is laid down: the rest stay open as the sets go in, see placeSet)
  ways(k, front, b?.gap ? [b.gap] : []);
  void keep;
  const barSpot = b?.s ?? null;

  // Seating, in sets, each a square clear of the rest.
  const area = r.w * r.h;
  const used = () => {
    let n = 0;
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if (k.cell(x, y) === SOLID || k.cell(x, y) === SEAT) n++;
    return n / area;
  };
  const awayFromDoor = (ps: Piece[]) => {
    if (!frontPt) return 0;
    const c = cellsOf(ps);
    const d = Math.min(...c.map(([x, y]) => Math.hypot(x + 0.5 - frontPt.x, y + 0.5 - frontPt.y)));
    return d < 1.5 ? -5 : Math.min(d, 4) * 0.3;
  };
  const byWall = (ps: Piece[]) => cellsOf(ps).filter(([x, y]) => x === r.x || y === r.y || x === r.x + r.w - 1 || y === r.y + r.h - 1).length * 0.15;
  // (the best tables, the long ones, by the fire)
  const byFire = (ps: Piece[]) => {
    if (!fire) return 0;
    const c = cellsOf(ps);
    const d = Math.min(...c.map(([x, y]) => Math.hypot(x + 0.5 - fire.X - fire.w / 2, y + 0.5 - fire.Y - fire.h / 2)));
    return Math.max(0, 6 - d) * 0.35;
  };
  const middle = (ps: Piece[]) => {
    const c = cellsOf(ps);
    const mx = c.reduce((s, q) => s + q[0], 0) / c.length + 0.5;
    const my = c.reduce((s, q) => s + q[1], 0) / c.length + 0.5;
    return -Math.hypot(mx - (r.x + r.w / 2), my - (r.y + r.h / 2)) * 0.25;
  };
  // (all running the same way, in rows)
  let rows: boolean | null = null;
  const turnedOf = (ps: Piece[]) => ps[0].w < ps[0].h;
  const inRows = (ps: Piece[]) => (rows === null || turnedOf(ps) === rows ? 1.5 : -1.5);
  // (the alcoves along the walls, then sets out in the room: in a big room islands of alcoves first)
  const longTables = () => {
    // Long tables, the heart of the room: out in it with benches both sides, or one pushed against
    // a wall; all running the same way, in rows.
    // (the packs' long table is about 3 × 1: longer rows are made of alcoves and islands)
    const longest = Math.min(3, Math.max(r.w, r.h) - 3);
    for (let i = 0; i < 4 && used() < (area >= 110 ? 0.66 : 0.6); i++) {
      if (!rng.chance(i ? 0.8 : 0.95)) break;
      let placed = false;
      for (let L = longest; L >= 3 && !placed; L--) {
        const tries: [(X: number, Y: number, t: boolean) => Piece[], (ps: Piece[]) => number, [number, number, number, number]][] = [
          [(X, Y, t) => longTable(k, X, Y, t, L), (ps) => middle(ps) + byFire(ps) + awayFromDoor(ps) + inRows(ps), [1, 0, L - 1, 2]],
          [(X, Y, t) => wideTable(k, X, Y, t), (ps) => middle(ps) + byFire(ps) + awayFromDoor(ps) + inRows(ps), [1, 0, 3, 3]],
          [(X, Y, t) => longTable(k, X, Y, t, L, 0), (ps) => awayFromDoor(ps) + inRows(ps), [0, 0, L, 2]],
          [(X, Y, t) => longTable(k, X, Y, t, L, 1), (ps) => awayFromDoor(ps) + inRows(ps), [0, 0, L, 2]],
        ];
        // (out in the room a wide table as often as a long one; else one against a wall)
        const order = rng.chance(0.65) ? (rng.chance(0.5) ? [tries[1], tries[0]] : [tries[0], tries[1]]) : [tries[2], tries[3]];
        for (const [make, score, core] of [...order, ...tries.filter((t) => !order.includes(t))]) {
          const ps = bestSet(k, make, score, true, core);
          if (ps) {
            rows ??= turnedOf(ps);
            placed = true;
            break;
          }
        }
      }
    }
  };
  const islands = () => {
    // Islands of alcoves out in the open middle (half walls with tables both sides), walkways a
    // square wide between them.
    if (Math.min(r.w, r.h) >= 7) {
      for (let n = 0; n < 4 && used() < 0.6; n++) {
        const cands: { ps: Piece[]; v: number }[] = [];
        for (const turned of [false, true])
          for (let L = Math.min(7, (turned ? r.h : r.w) - 2); L >= 3; L--) {
            // (tables running out from the half wall: none along it, back to back through it)
            const bays = baysFor(k, L, true);
            const other = baysFor(k, L, true);
            if (!bays || !other) continue;
            for (let Y = r.y + 1; Y + (turned ? L : 4) <= r.y + r.h - 1; Y++)
              for (let X = r.x + 1; X + (turned ? 4 : L) <= r.x + r.w - 1; X++) {
                if (!k.fits(X, Y, turned ? 4 : L, turned ? L : 4)) continue;
                const ps = island(X, Y, turned, L, bays, other);
                if (!roomy(k, cellsOf(ps), true, seatsOf(ps))) continue;
                cands.push({ ps, v: L * 0.8 + middle(ps) + awayFromDoor(ps) + (rows === null || turned === rows ? 1.5 : -1.5) + rng() });
              }
          }
        cands.sort((a, c) => c.v - a.v);
        const got = cands.slice(0, 8).find((c) => placeSet(k, c.ps, true));
        if (!got) break;
        // (its spine, the last piece, runs along y when the island is turned)
        rows ??= got.ps[got.ps.length - 1].a !== 0;
      }
    }
  };
  // Alcoves along the free walls, between half walls: booths, small tables, long tables.
  if (Math.min(r.w, r.h) >= 6) {
    for (let row = 0; row < 3; row++) {
      const cands: { ps: Piece[]; v: number }[] = [];
      // (longest first: once there are enough, the shorter ones wouldn't win anyway)
      for (let L = Math.min(13, Math.max(r.w, r.h)); L >= 3 && cands.length < 8; L--)
        for (const sp of k.wallSpots(L, 2)) {
          let free = true;
          for (let t = 0; t < L && free; t++) for (let i = 0; i < 2 && free; i++) free = k.cell(...k.cellOf(sp, t, i)) === FREE;
          if (!free) continue;
          const bays = baysFor(k, L);
          if (!bays) continue;
          // (a half wall at an end of the row now and then, and between two bays seldom)
          const ps = alcoves(sp, bays, (i) => rng.chance(i === 0 || i === bays.length ? 0.4 : 0.2));
          if (!roomy(k, cellsOf(ps), true, seatsOf(ps))) continue;
          const far = frontPt ? Math.min(5, Math.hypot(sp.X + sp.w / 2 - frontPt.x, sp.Y + sp.h / 2 - frontPt.y)) * 0.3 : 0;
          cands.push({ ps, v: L + far + rng() });
        }
      cands.sort((a, c) => c.v - a.v);
      if (!cands.slice(0, 8).some((c) => placeSet(k, c.ps, true))) break;
    }
  }
  if (area >= 110) {
    islands();
    longTables();
  } else {
    longTables();
    islands();
  }
  // Small tables with chairs, where they fit (in a room of some size, chairs may stand back to
  // back with the next set's, as in a full tavern).
  loose = !tight;
  for (let i = 0; i < 10 && used() < (area >= 110 ? 0.66 : 0.6); i++) {
    const [tw, th] = rng.pick([[2, 1], [2, 1], [2, 1], [1, 1]] as [number, number][]);
    // (a square's way round each set; in a small room, a set may stand closer if nothing else fits)
    const small = (w: number, h: number) =>
      bestSet(k, (X, Y, t) => smallTable(k, X, Y, t, w, h), (ps) => byWall(ps) + awayFromDoor(ps), true, [1, 1, w, h]) ??
      (tight && used() < 0.55 ? bestSet(k, (X, Y, t) => smallTable(k, X, Y, t, w, h, true), (ps) => byWall(ps) + awayFromDoor(ps), false, [1, 1, w, h]) : null);
    if (!small(tw, th) && !small(1, 1)) break;
  }
  // Then the last of the open floor, as full as a busy tavern: small tables whose chairs may stand
  // back to back with the next set's (the walks to the doors, the bar and the stairs stay open).
  for (let i = 0; i < 6 && used() < (tight ? 0.56 : 0.64); i++) {
    loose = true;
    const [tw, th] = rng.pick([[2, 1], [2, 1], [1, 1]] as [number, number][]);
    if (!bestSet(k, (X, Y, t) => smallTable(k, X, Y, t, tw, th), (ps) => byWall(ps) + awayFromDoor(ps), true, [1, 1, tw, th])) break;
  }
  loose = false;
  if (fire && tight) fireside(k, fire);
  // The stores in one place, by the kitchen door (else the bar): a few barrels and a keg, a sack
  // tipped over now and then, out of the guests' way.
  const back = kitchenLink?.at ?? (barSpot ? { x: barSpot.X + barSpot.w / 2, y: barSpot.Y + barSpot.h / 2 } : null);
  if (back && rng.chance(0.7)) {
    const c = k.corners().sort((a, b) => Math.hypot(a.X - back.x, a.Y - back.y) - Math.hypot(b.X - back.x, b.Y - back.y))[0];
    if (c && !(front && Math.hypot(c.X - front[0], c.Y - front[1]) < 3)) {
      k.heap(c, ['barrel', 'barrel', 'sack'], rng.int(2, 3));
      // (on flagstones, as barrels are kept)
      k.patch(c.dx > 0 ? c.X : c.X - 1, c.dy > 0 ? c.Y : c.Y - 1, 2, 2, 'flag');
    }
  }
  lived(k);
}

