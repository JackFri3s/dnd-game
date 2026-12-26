// The dice as solid bodies: their corners, faces, the number on each face, and every way to
// turn one onto itself (so the face with the right number can be the one that ends on top).

export type V3 = [number, number, number];
/** A rotation: x, y, z, w. */
export type Quat = [number, number, number, number];
/** The dice there are. `100` is the ten-sided one with the tens on it (00 to 90). */
export type Kind = 4 | 6 | 8 | 10 | 12 | 20 | 100;

export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const times = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const unit = (a: V3) => times(a, 1 / (Math.hypot(...a) || 1));

export const qmul = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
export function turned(q: Quat, v: V3): V3 {
  const u: V3 = [q[0], q[1], q[2]];
  const t = times(cross(u, v), 2);
  return add(add(v, t, q[3]), cross(u, t));
}
export const about = (axis: V3, angle: number): Quat => {
  const s = Math.sin(angle / 2);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
};
/** The shortest turn from one direction to another. */
export function between(a: V3, b: V3): Quat {
  const d = dot(a, b);
  if (d < -0.99999) return about(unit(Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0])), Math.PI);
  const c = cross(a, b);
  return qunit([c[0], c[1], c[2], 1 + d]);
}
export const qunit = (q: Quat): Quat => {
  const n = Math.hypot(...q) || 1;
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
};
/** Part of the way from one rotation to the next. */
export function qmix(a: Quat, b: Quat, k: number): Quat {
  const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;
  return qunit([0, 1, 2, 3].map((i) => a[i] + (b[i] * s - a[i]) * k) as Quat);
}

interface Face {
  /** Its corners, anticlockwise seen from outside. */
  at: V3[];
  normal: V3;
  middle: V3;
  /** Where the top of its number points. */
  up: V3;
  /** What it says (null: nothing, the big sides of a d4). */
  value: number | null;
}
export interface Solid {
  corners: V3[];
  faces: Face[];
  /** How tall it stands when it lies on a face (its corners are 1 from the middle), and how big a number is on a face. */
  low: number;
  glyph: number;
  /** For the face with this value on top when `top` is: the rotations of the solid onto itself that bring it there. */
  onto: (value: number, top: number) => Quat[];
}

/** The faces of the smallest solid around some points. */
function hull(points: V3[]): { at: V3[]; normal: V3 }[] {
  const faces: { at: V3[]; normal: V3 }[] = [];
  const n = points.length;
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++)
      for (let k = j + 1; k < n; k++) {
        let normal = unit(cross(add(points[j], points[i], -1), add(points[k], points[i], -1)));
        let d = dot(normal, points[i]);
        if (d < 0) [normal, d] = [times(normal, -1), -d];
        if (d < 1e-6 || faces.some((f) => dot(f.normal, normal) > 0.9999)) continue;
        if (points.some((p) => dot(normal, p) > d + 1e-4)) continue;
        const on = points.filter((p) => dot(normal, p) > d - 1e-4);
        const c = times(on.reduce((a, p) => add(a, p), [0, 0, 0] as V3), 1 / on.length);
        const x = unit(add(on[0], c, -1));
        const y = cross(normal, x);
        const angle = (p: V3) => Math.atan2(dot(add(p, c, -1), y), dot(add(p, c, -1), x));
        faces.push({ at: [...on].sort((a, b) => angle(a) - angle(b)), normal });
      }
  return faces;
}

const PHI = (1 + Math.sqrt(5)) / 2;
const signs = [-1, 1];
const threes = (f: (a: number, b: number) => V3) => signs.flatMap((a) => signs.map((b) => f(a, b)));
const around = (p: V3): V3[] => [p, [p[1], p[2], p[0]], [p[2], p[0], p[1]]];

function pointsOf(kind: Kind): V3[] {
  switch (kind) {
    case 4: {
      // (its tips are cut off, with the number on the cut: it can be read from above)
      const t: V3[] = [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]];
      return t.flatMap((a) => t.filter((b) => b !== a).map((b) => add(times(a, 0.64), b, 0.36)));
    }
    case 6:
      return signs.flatMap((x) => threes((y, z) => [x, y, z]));
    case 8:
      return signs.flatMap((s) => around([s, 0, 0]));
    case 12:
      return [...signs.flatMap((x) => threes((y, z) => [x, y, z])), ...threes((a, b) => [0, a / PHI, b * PHI]).flatMap(around)];
    case 20:
      return threes((a, b) => [0, a, b * PHI]).flatMap(around);
    default: {
      const c = (1 - Math.cos(Math.PI / 5)) / (1 + Math.cos(Math.PI / 5));
      const ring = Array.from({ length: 10 }, (_, i): V3 => [Math.cos((i * Math.PI) / 5), Math.sin((i * Math.PI) / 5), i % 2 ? c : -c]);
      return [[0, 0, 1], [0, 0, -1], ...ring];
    }
  }
}

/** How big a number is on each kind, against the die (whose corners are 1 from the middle). */
const GLYPH: Record<Kind, number> = { 4: 0.7, 6: 1, 8: 0.84, 10: 0.7, 12: 0.88, 20: 0.74, 100: 0.7 };

function build(kind: Kind): Solid {
  const raw = pointsOf(kind);
  const far = Math.max(...raw.map((p) => Math.hypot(...p)));
  const corners = raw.map((p) => times(p, 1 / far));
  const faces: Face[] = hull(corners).map(({ at, normal }) => {
    const middle = times(at.reduce((a, p) => add(a, p), [0, 0, 0] as V3), 1 / at.length);
    // The top of a number points to a corner (a cube: to an edge; a d10: to its tip).
    const tip = kind === 10 || kind === 100 ? at.find((p) => Math.abs(p[2]) > 0.9)! : kind === 6 ? times(add(at[0], at[1]), 0.5) : at[0];
    return { at, normal, middle, up: unit(add(tip, middle, -1)), value: null };
  });
  const count = kind === 100 ? 10 : kind;
  const numbered = faces.filter((f) => kind !== 4 || f.at.length === 3);
  if (kind === 4) numbered.forEach((f, i) => (f.value = i + 1));
  else {
    // Opposite faces add up to one more than the highest number; neighbours are far apart.
    const pairs = numbered.filter((f, i) => numbered.findIndex((g) => dot(f.normal, g.normal) < -0.999) > i);
    pairs.forEach((f, i) => {
      const low = 1 + ((i * 3) % (count / 2 === 3 || count / 2 === 6 ? count / 2 + 1 : count / 2));
      const v = count / 2 === 3 || count / 2 === 6 ? i + 1 : low;
      const other = numbered.find((g) => dot(f.normal, g.normal) < -0.999)!;
      const [a, b] = i % 2 ? [f, other] : [other, f];
      a.value = v;
      b.value = count + 1 - v;
    });
  }
  const frame = (f: Face, to: V3): [V3, V3, V3] => {
    const x = unit(add(to, f.middle, -1));
    return [x, cross(f.normal, x), f.normal];
  };
  const maps = (q: Quat) => corners.every((p) => corners.some((o) => Math.hypot(...add(turned(q, p), o, -1)) < 1e-3));
  const onto = (value: number, top: number) => {
    const from = faces.find((f) => f.value === value)!;
    const a = frame(from, from.at[0]);
    return faces[top].at.flatMap((corner) => {
      // First the normals together, then round them until the corners meet.
      const lift = between(from.normal, faces[top].normal);
      const x = turned(lift, a[0]);
      const b = frame(faces[top], corner);
      const q = qunit(qmul(about(faces[top].normal, Math.atan2(dot(x, cross(b[0], b[2])) * -1, dot(x, b[0])) * -1), lift));
      return maps(q) ? [q] : [];
    });
  };
  return { corners, faces, low: Math.min(...faces.map((f) => dot(f.normal, f.middle))), glyph: GLYPH[kind], onto };
}

const built = new Map<Kind, Solid>();
export function solid(kind: Kind): Solid {
  let s = built.get(kind);
  if (!s) built.set(kind, (s = build(kind)));
  return s;
}
