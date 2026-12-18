// Fields on the textured map, of any shape (strips, wedges, five-sided, curved): their ground,
// a dark rim, rows of crops or furrows that follow the field's long direction or its curved
// edge, and the hedgerows, walls and rail fences round them, joined into one network (an edge
// two fields share is built once). Seeded from the place, so every screen draws the same.

import type { Point } from '../../../shared/geometry.ts';
import type { Feature } from '../../../shared/places.ts';
import { chaikin, pointInPoly } from '../../../shared/shapes.ts';
import { LIGHT, polyD } from './svg.ts';
import type { Layer } from './art.ts';

type Field = Extract<Feature, { t: 'field' }>;

/** The direction of a field's long side (its narrowest box), else the way the map says (`a`). */
export function rowsOf(f: { poly: Point[]; a?: number }): number {
  let best = { area: Infinity, a: 0, ratio: 1 };
  const n = f.poly.length;
  for (let i = 0; i < n; i++) {
    const p = f.poly[i];
    const q = f.poly[(i + 1) % n];
    const a = Math.atan2(q.y - p.y, q.x - p.x);
    const c = Math.cos(a);
    const s = Math.sin(a);
    let u0 = Infinity;
    let u1 = -Infinity;
    let v0 = Infinity;
    let v1 = -Infinity;
    for (const r of f.poly) {
      const u = r.x * c + r.y * s;
      const v = -r.x * s + r.y * c;
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (area < best.area) best = { area, a: u1 - u0 >= v1 - v0 ? a : a + Math.PI / 2, ratio: Math.max(u1 - u0, v1 - v0) / Math.max(0.01, Math.min(u1 - u0, v1 - v0)) };
  }
  return best.ratio > 1.6 || f.a === undefined ? best.a : f.a;
}

/** The signed turn at b on the way a → b → c (radians, -π…π). */
const turnAt = (a: Point, b: Point, c: Point) => {
  const t = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x);
  return ((t + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
};

/**
 * A field's curved side, if it has one worth ploughing along: the longest run of its outline
 * between corners (turns over ~35 degrees) that bends at least ~25 degrees in all, smoothed.
 */
function curvedSide(poly: Point[]): Point[] | null {
  const n = poly.length;
  if (n < 5) return null;
  const turns = poly.map((p, i) => turnAt(poly[(i + n - 1) % n], p, poly[(i + 1) % n]));
  const start = turns.findIndex((t) => Math.abs(t) > 0.6);
  if (start < 0) return null;
  let best: { pts: Point[]; len: number } | null = null;
  let run: Point[] = [poly[start]];
  let total = 0;
  let length = 0;
  for (let k = 1; k <= n; k++) {
    const i = (start + k) % n;
    const p = poly[i];
    length += Math.hypot(p.x - run[run.length - 1].x, p.y - run[run.length - 1].y);
    run.push(p);
    if (Math.abs(turns[i]) > 0.6) {
      if (Math.abs(total) >= 0.44 && length >= 6 && (!best || length > best.len)) best = { pts: run, len: length };
      run = [p];
      total = 0;
      length = 0;
    } else total += turns[i];
  }
  return best ? chaikin(best.pts, 2) : null;
}

/** The parts of a polyline inside a polygon (crossings found to a few hundredths). */
function clipInside(line: Point[], poly: Point[], step = 0.2): Point[][] {
  const out: Point[][] = [];
  let cur: Point[] | null = null;
  const at = (a: Point, b: Point, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i];
    const b = line[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
    let prevT = 0;
    let prevIn = pointInPoly(a, poly);
    if (prevIn && !cur) cur = [a];
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const now = pointInPoly(at(a, b, t), poly);
      if (now !== prevIn) {
        // (the crossing, by halving)
        let lo = prevT;
        let hi = t;
        for (let j = 0; j < 5; j++) {
          const m = (lo + hi) / 2;
          if (pointInPoly(at(a, b, m), poly) === prevIn) lo = m;
          else hi = m;
        }
        const x = at(a, b, (lo + hi) / 2);
        if (now) cur = [x];
        else if (cur) {
          cur.push(x);
          if (cur.length > 1) out.push(cur);
          cur = null;
        }
      }
      prevIn = now;
      prevT = t;
    }
    if (cur && prevIn) cur.push(b);
  }
  if (cur && cur.length > 1) out.push(cur);
  return out;
}

/** A polyline moved sideways by d (to its left for d > 0), each point by its neighbours' direction. */
function offset(pts: Point[], d: number): Point[] {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: p.x + ((b.y - a.y) / l) * d, y: p.y - ((b.x - a.x) / l) * d };
  });
}

/**
 * A field's rows, `spacing` apart, clipped to it: along its curved side if it has one (each row
 * that side moved in, run on straight past its ends), else straight along its long direction.
 */
function fieldRows(f: Field, spacing: number): { rows: Point[][]; curved: boolean } {
  const xs = f.poly.map((p) => p.x);
  const ys = f.poly.map((p) => p.y);
  const diag = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const side = curvedSide(f.poly);
  const rows: Point[][] = [];
  if (side) {
    // (which way is in: a little in from the middle of the side)
    const probe = offset(side, 0.3)[Math.floor(side.length / 2)];
    const dir = pointInPoly(probe, f.poly) ? 1 : -1;
    // Run on straight past both ends, so the rows reach the far corners.
    const a0 = side[0];
    const a1 = side[1];
    const b0 = side[side.length - 1];
    const b1 = side[side.length - 2];
    const ext = (p: Point, q: Point) => {
      const l = Math.hypot(p.x - q.x, p.y - q.y) || 1;
      return { x: p.x + ((p.x - q.x) / l) * diag, y: p.y + ((p.y - q.y) / l) * diag };
    };
    const base = [ext(a0, a1), ...side, ext(b0, b1)];
    for (let d = spacing / 2; d < diag; d += spacing) rows.push(...clipInside(offset(base, d * dir), f.poly));
    return { rows, curved: true };
  }
  const a = rowsOf(f);
  const u = { x: Math.cos(a), y: Math.sin(a) };
  const nrm = { x: -u.y, y: u.x };
  const cx = xs.reduce((s, v) => s + v, 0) / xs.length;
  const cy = ys.reduce((s, v) => s + v, 0) / ys.length;
  for (let d = -diag / 2 + spacing / 2; d < diag / 2; d += spacing) {
    const c = { x: cx + nrm.x * d, y: cy + nrm.y * d };
    rows.push(...clipInside([{ x: c.x - u.x * diag, y: c.y - u.y * diag }, { x: c.x + u.x * diag, y: c.y + u.y * diag }], f.poly));
  }
  return { rows, curved: false };
}

/**
 * The fields' layers with textures, with no outline (a field without a hedge or wall fades into
 * the grass, tufts along its edge, map/textured.ts): the soil or crops (soil turned along its rows; a curved field of soil gets plain earth and its
 * furrows drawn), then the rows: a dark furrow and a lit crest each, from the top left.
 */
export function fieldLayers(fields: Field[], rough: (poly: Point[]) => Point[]): Layer[] {
  const tex = new Map<string, string>();
  let furrows = '';
  let crests = '';
  for (const f of fields) {
    const crop = f.crop ?? 'soil';
    const poly = rough(f.poly);
    const { rows, curved } = fieldRows({ ...f, poly }, crop === 'soil' ? 0.5 : 0.56);
    const k = curved && crop === 'soil' ? 'ground:dirt|0' : `field:${crop}|${Math.round((rowsOf(f) * 180) / Math.PI)}`;
    tex.set(k, (tex.get(k) ?? '') + polyD(poly));
    if (crop === 'soil' && !curved) continue;
    for (const r of rows) {
      furrows += polyD(r, false);
      // (the crest beside the furrow on the side the light comes from: the top left)
      const a = r[0];
      const b = r[r.length - 1];
      const lit = (b.y - a.y) * LIGHT.x - (b.x - a.x) * LIGHT.y > 0 ? 0.2 : -0.2;
      crests += polyD(offset(r, lit), false);
    }
  }
  const out: Layer[] = [];
  for (const [k, d] of tex) {
    const [key, deg] = k.split('|');
    out.push({ d, className: 'v-field-tex', tex: key, rot: (Number(deg) * Math.PI) / 180, when: 'tex' });
  }
  if (furrows) out.push({ d: furrows, className: 'v-rows', width: 0.2, when: 'tex' }, { d: crests, className: 'v-rows-lit', width: 0.16, when: 'tex' });
  return out;
}
