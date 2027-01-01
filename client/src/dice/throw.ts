// One throw of the dice, worked out before it is seen: bodies that fall, bounce, push each other
// and roll until they lie on a face. The number is the server's: once it is known which face ends
// on top, the die is turned within itself so that this is the face that says it. Where they
// come to rest is moved a little to keep off the creatures; that is spread over the way there.

import { about, add, cross, dot, qmix, qmul, qunit, between, solid, turned, unit, type Kind, type Quat, type V3 } from './solids.ts';
import type { DieThrown } from './when.ts';
import type { Side } from '../../../shared/protocol.ts';

interface Spot {
  x: number;
  y: number;
}
/** What dice shouldn't lie on: a creature or another die (`r`), or a box on the screen. */
export type Busy = (Spot & { r: number }) | { x0: number; y0: number; x1: number; y1: number };

/** Where the numbers of a blow stand: above a creature (`r`: as in `Busy`). */
export const numbersOf = ({ x, y, r }: Spot & { r: number }): Busy => ({ x0: x - 2 * r, x1: x + 2 * r, y0: y - 4 * r, y1: y });

export interface Throw {
  dice: Flight[];
  /** When everything lies still (ms). */
  ms: number;
  /** When something hits the table or the edge: how hard (0 to 1), and how far across the screen (0 to 1). */
  hits: { at: number; hard: number; across: number; small: boolean }[];
  /** The middle of what it says, near the dice, for someone on that side. */
  label: Spot;
}
interface Flight extends DieThrown {
  /** How far its corners are from its middle (pixels). */
  size: number;
  /** Its way, a step every STEP ms of the throw's own time: place (middle of the screen 0,0, y up, z towards us) and turn. */
  way: Float32Array;
  rest: Spot;
}
/** Numbers per step in `way`. */
const EACH = 7;
/** How far from the edge of the screen a die turns back (its size): seen from above the middle, it leans outwards there. */
const WALL = 1.35;
const HZ = 240;
const KEEP = 4;

export interface ThrowAsk {
  dice: DieThrown[];
  side: Side;
  /** Which way up it is read. */
  reads: Side;
  /** Where along that side (0 to 1). */
  along: number;
  screen: { w: number; h: number };
  busy: Busy[];
  /** The room what it says needs. */
  label: { w: number; h: number };
  ms: number;
  seed: string;
  /** Closer to the thrower, no long way across the table. */
  short: boolean;
}

/** The same numbers for the same roll. */
function chance(seed: string) {
  let a = 2166136261;
  for (let i = 0; i < seed.length; i++) a = Math.imul(a ^ seed.charCodeAt(i), 16777619);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** Into the table, and "up" for who reads from there (y up). */
const INWARD: Record<Side, V3> = { bottom: [0, 1, 0], top: [0, -1, 0], left: [1, 0, 0], right: [-1, 0, 0] };

/** How big a die is on this screen (pixels from its middle to a corner). */
const dieSize = (screen: { w: number; h: number }, count: number) =>
  Math.max(26, Math.min(screen.w, screen.h * 1.4) * 0.05) * (count <= 4 ? 1 : count <= 8 ? 0.86 : count <= 14 ? 0.72 : 0.6);
/** Some kinds are a little smaller or bigger than others in a set. */
const SIZE: Record<Kind, number> = { 4: 0.94, 6: 0.98, 8: 0.92, 10: 0.94, 12: 0.98, 20: 1.04, 100: 0.94 };

interface Body {
  kind: Kind;
  r: number;
  p: V3;
  v: V3;
  q: Quat;
  w: V3;
  still: number;
  hitAt: number;
}

/** Lets them roll. Gives each one's way, the hits, and when they lie still (s). */
function roll(bodies: Body[], half: { w: number; h: number }) {
  const ways = bodies.map(() => [] as number[]);
  const hits: { t: number; hard: number; x: number; small: boolean }[] = [];
  const dt = 1 / HZ;
  const last = HZ * 3.2;
  const keep = () => bodies.forEach((b, i) => ways[i].push(...b.p, ...b.q));
  const hit = (b: Body, t: number, speed: number) => {
    const hard = Math.min(1, speed / (b.r * 26));
    if (hard < 0.05 || t - b.hitAt < 0.035) return;
    b.hitAt = t;
    hits.push({ t, hard, x: b.p[0], small: b.kind === 4 || b.kind === 6 });
  };
  let step = 0;
  for (; step < last; step++) {
    if (step % KEEP === 0) keep();
    const t = step * dt;
    let moving = false;
    for (const b of bodies) {
      if (b.still > 0.1) continue;
      moving = true;
      b.v[2] -= 96 * b.r * dt;
      b.p = add(b.p, b.v, dt);
      const spin = Math.hypot(...b.w);
      if (spin > 1e-4) b.q = qunit(qmul(about([b.w[0] / spin, b.w[1] / spin, b.w[2] / spin], spin * dt), b.q));
      const inertia = 0.36 * b.r * b.r;
      let touches = false;
      if (b.p[2] < b.r * 1.01) {
        let deep = 0;
        for (const corner of solid(b.kind).corners) {
          const a = turned(b.q, corner);
          const z = b.p[2] + a[2] * b.r;
          if (z > 0) continue;
          touches = true;
          deep = Math.min(deep, z);
          const arm: V3 = [a[0] * b.r, a[1] * b.r, a[2] * b.r];
          const u = add(b.v, cross(b.w, arm));
          if (u[2] >= 0) continue;
          const turn = arm[0] * arm[0] + arm[1] * arm[1];
          const bounce = u[2] < -b.r * 3.2 ? 0.24 : 0;
          const push = (-(1 + bounce) * u[2]) / (1 + turn / inertia);
          hit(b, t, push);
          b.v[2] += push;
          b.w = add(b.w, [arm[1], -arm[0], 0], push / inertia);
          // Rubbing: what makes it roll instead of slide.
          const slide = Math.hypot(u[0], u[1]);
          if (slide > 1e-3) {
            const d: V3 = [-u[0] / slide, -u[1] / slide, 0];
            const across = cross(arm, d);
            const rub = Math.min(0.42 * push, slide / (1 + dot(across, across) / inertia));
            b.v = add(b.v, d, rub);
            b.w = add(b.w, across, rub / inertia);
          }
        }
        b.p[2] -= deep;
      }
      const drag = Math.exp(-dt * (touches ? 2.6 : 0.25));
      b.w = [b.w[0] * drag, b.w[1] * drag, b.w[2] * drag];
      if (touches) b.v = [b.v[0] * Math.exp(-dt * 1.1), b.v[1] * Math.exp(-dt * 1.1), b.v[2]];
      // The edges of the screen are the edges of a tray.
      for (const [i, edge] of [half.w, half.h].entries()) {
        const over = Math.abs(b.p[i]) - (edge - b.r * WALL);
        const out = Math.sign(b.p[i]);
        if (over <= 0 || b.v[i] * out <= 0) continue;
        hit(b, t, Math.abs(b.v[i]) * 0.8);
        b.p[i] = out * (edge - b.r * WALL);
        b.v[i] *= -0.4;
        b.w = add(b.w, i ? [0, 0, b.v[0] / b.r] : [0, 0, -b.v[1] / b.r], 0.3 * out);
      }
      const calm = Math.hypot(...b.v) < b.r * 0.5 && Math.hypot(...b.w) < 0.8 && b.p[2] < b.r;
      b.still = calm ? b.still + dt : 0;
    }
    for (let i = 0; i < bodies.length; i++)
      for (let j = i + 1; j < bodies.length; j++) {
        const [a, b] = [bodies[i], bodies[j]];
        const d = add(b.p, a.p, -1);
        const far = Math.hypot(...d);
        const least = (a.r + b.r) * 0.9;
        if (far >= least || far < 1e-3) continue;
        const n: V3 = [d[0] / far, d[1] / far, d[2] / far];
        const meet = dot(add(b.v, a.v, -1), n);
        a.p = add(a.p, n, -(least - far) / 2);
        b.p = add(b.p, n, (least - far) / 2);
        if (meet >= 0) continue;
        hit(a, t, -meet * 0.6);
        a.v = add(a.v, n, meet * 0.8);
        b.v = add(b.v, n, -meet * 0.8);
        a.still = b.still = 0;
      }
    if (!moving) break;
  }
  keep();
  return { ways, hits, s: step * dt };
}

/** How much of a circle (or a box) lies on something busy, or off the screen. */
function overlap(b: Busy, x: number, y: number, r: number) {
  if ('r' in b) return Math.max(0, r + b.r - Math.hypot(x - b.x, y - b.y));
  const dx = Math.max(b.x0 - x, 0, x - b.x1);
  const dy = Math.max(b.y0 - y, 0, y - b.y1);
  return Math.max(0, r - Math.hypot(dx, dy));
}
function boxOverlap(b: Busy, x: number, y: number, w: number, h: number) {
  const [x0, x1, y0, y1] = [x - w / 2, x + w / 2, y - h / 2, y + h / 2];
  if ('r' in b) {
    const dx = Math.max(x0 - b.x, 0, b.x - x1);
    const dy = Math.max(y0 - b.y, 0, b.y - y1);
    return Math.max(0, b.r - Math.hypot(dx, dy));
  }
  return Math.max(0, Math.min(Math.min(x1, b.x1) - Math.max(x0, b.x0), Math.min(y1, b.y1) - Math.max(y0, b.y0)));
}

/** Finds room for the dice and their label near where they'd come to rest. Screen pixels, y down. */
function settle(at: Spot[], sizes: number[], ask: ThrowAsk) {
  const { w, h } = ask.screen;
  const upright = ask.reads === 'bottom' || ask.reads === 'top';
  const label = upright ? ask.label : { w: ask.label.h, h: ask.label.w };
  const down = INWARD[ask.reads]; // (away from it lies the label: towards the reader)
  // Many dice draw together a little, so they are seen as one throw.
  const mid = { x: at.reduce((a, p) => a + p.x, 0) / at.length, y: at.reduce((a, p) => a + p.y, 0) / at.length };
  const size = Math.max(...sizes);
  const reach = Math.max(...at.map((p) => Math.hypot(p.x - mid.x, p.y - mid.y)));
  const wide = size * (0.5 + 1.15 * Math.sqrt(at.length));
  const k = at.length > 1 && reach > wide ? wide / reach : 1;
  const own = at.map((p) => ({ x: (p.x - mid.x) * k, y: (p.y - mid.y) * k }));
  for (let turn = 0; turn < 24; turn++)
    for (let i = 0; i < own.length; i++)
      for (let j = i + 1; j < own.length; j++) {
        const [dx, dy] = [own[j].x - own[i].x || 0.1, own[j].y - own[i].y];
        const far = Math.hypot(dx, dy) || 0.1;
        const short = (sizes[i] + sizes[j]) * 1.02 - far;
        if (short <= 0) continue;
        for (const [o, s] of [[own[i], -1], [own[j], 1]] as const) {
          o.x += (dx / far) * short * 0.5 * s;
          o.y += (dy / far) * short * 0.5 * s;
        }
      }
  // The label just under them, for the one who reads it.
  const low = Math.max(...own.map((p, i) => -(p.x * down[0] - p.y * down[1]) + sizes[i]));
  const deep = low + 10 + (upright ? label.h : label.w) / 2;
  const tag = { x: -down[0] * deep, y: down[1] * deep };
  const cost = (x: number, y: number) => {
    let c = Math.hypot(x - mid.x, y - mid.y) * 0.05;
    own.forEach((p, i) => {
      const r = sizes[i] * 1.05;
      const [px, py] = [x + p.x, y + p.y];
      const m = r * WALL;
      c += 4 * (Math.max(0, m - px) + Math.max(0, m - py) + Math.max(0, px + m - w) + Math.max(0, py + m - h));
      for (const b of ask.busy) c += overlap(b, px, py, r);
    });
    const [tx, ty] = [x + tag.x, y + tag.y];
    c += 4 * (Math.max(0, label.w / 2 + 6 - tx) + Math.max(0, label.h / 2 + 6 - ty) + Math.max(0, tx + label.w / 2 + 6 - w) + Math.max(0, ty + label.h / 2 + 6 - h));
    for (const b of ask.busy) c += boxOverlap(b, tx, ty, label.w, label.h);
    return c;
  };
  let best = { x: mid.x, y: mid.y, c: cost(mid.x, mid.y) };
  const grid = Math.max(24, size * 0.7);
  if (best.c > 0)
    for (let x = grid / 2; x < w; x += grid)
      for (let y = grid / 2; y < h; y += grid) {
        const c = cost(x, y);
        if (c < best.c) best = { x, y, c };
      }
  return { rest: own.map((p) => ({ x: best.x + p.x, y: best.y + p.y })), label: { x: best.x + tag.x, y: best.y + tag.y }, cost: best.c + (at.length > 1 ? (1 - k) * 60 : 0) };
}

export function throwDice(ask: ThrowAsk): Throw {
  const next = chance(ask.seed);
  const some = (a: number, b: number) => a + (b - a) * next();
  const { w, h } = ask.screen;
  const inward = INWARD[ask.side];
  const across: V3 = [inward[1], -inward[0], 0];
  const [deep, wide] = inward[0] ? [w, h] : [h, w];
  const base = dieSize(ask.screen, ask.dice.length);
  let best: { run: ReturnType<typeof roll>; bodies: Body[]; placed: ReturnType<typeof settle>; cost: number } | null = null;
  // A few throws, and the one that ends best: only a little has to be put right.
  for (let turn = 0; turn < (ask.dice.length > 10 ? 1 : ask.dice.length > 6 ? 2 : ask.dice.length > 2 ? 3 : 5); turn++) {
    const lean = some(-0.5, 0.5) - (ask.along - 0.5) * 0.7;
    const go = unit(add(inward, across, lean));
    const speed = Math.min(deep, 1500) * (ask.short ? some(1.1, 1.5) : some(1.5, 2.3)) + base * 3;
    const from = add([inward[0] * -(w / 2), inward[1] * -(h / 2), 0], across, (ask.along - 0.5) * wide * (inward[1] < 0 || inward[0] > 0 ? -1 : 1));
    const bodies = ask.dice.map((d, i): Body => {
      const r = base * SIZE[d.kind];
      const row = Math.ceil(Math.sqrt(ask.dice.length));
      const p = add(add(from, across, ((i % row) - (row - 1) / 2) * r * 2 + some(-0.2, 0.2) * r), inward, -r * (1.4 + 2 * Math.floor(i / row)));
      const v = speed * some(0.86, 1.14);
      const way = unit(add(go, across, some(-0.16, 0.16)));
      const roller = cross([0, 0, 1], way);
      return {
        kind: d.kind, r, p: [p[0], p[1], r * some(1.6, 2.6)], v: [way[0] * v, way[1] * v, r * some(-4, 2)],
        q: qunit([some(-1, 1), some(-1, 1), some(-1, 1), some(-1, 1)]),
        w: add(add([0, 0, 0], roller, (v / r) * some(0.6, 0.9)), [some(-3, 3), some(-3, 3), some(-5, 5)]), still: 0, hitAt: -1,
      };
    });
    const run = roll(bodies, { w: w / 2, h: h / 2 });
    const placed = settle(bodies.map((b) => ({ x: b.p[0] + w / 2, y: h / 2 - b.p[1] })), bodies.map((b) => b.r), ask);
    // (one that needs long, or stood on an edge, isn't pretty when it is hurried)
    const cost = placed.cost + run.s * 30 + (bodies.some((b) => b.still <= 0.1) ? 400 : 0);
    if (!best || cost < best.cost) best = { run, bodies, placed, cost };
  }
  const { run, bodies, placed } = best!;
  const dice = ask.dice.map((d, i) => finish(d, bodies[i], run.ways[i], { x: placed.rest[i].x - w / 2, y: h / 2 - placed.rest[i].y }, ask.reads, some(-0.24, 0.24)));
  const pace = ask.ms / 1000 / run.s;
  return {
    dice: dice.map((d, i) => ({ ...d, rest: placed.rest[i] })),
    ms: ask.ms,
    hits: run.hits.map((o) => ({ at: o.t * pace * 1000, hard: o.hard, across: Math.min(1, Math.max(0, o.x / w + 0.5)), small: o.small })),
    label: placed.label,
  };
}

/** Turns the die within itself so its number ends on top, readable for that side, and brings its way to where it should lie. */
function finish(d: DieThrown, b: Body, way: number[], to: Spot, reads: Side, askew: number): Omit<Flight, 'rest'> {
  const s = solid(d.kind);
  const steps = way.length / EACH;
  const end = way.slice(-EACH);
  const q: Quat = [end[3], end[4], end[5], end[6]];
  let top = -1;
  let high = -2;
  s.faces.forEach((f, i) => {
    const z = f.value === null ? -2 : turned(q, f.normal)[2];
    if (z > high) [top, high] = [i, z];
  });
  // Exactly flat, in the last moment.
  const flat = qunit(qmul(between(turned(q, s.faces[top].normal), [0, 0, 1]), q));
  const face = s.faces.find((f) => f.value === d.value)!;
  const [ux, uy] = INWARD[reads];
  const off = (within: Quat) => {
    const up = turned(flat, turned(within, face.up));
    const a = Math.atan2(uy, ux) - Math.atan2(up[1], up[0]) + askew;
    return Math.atan2(Math.sin(a), Math.cos(a));
  };
  const within = s.onto(d.value, top).reduce((a, o) => (Math.abs(off(o)) < Math.abs(off(a)) ? o : a));
  const turn = off(within);
  // How far along its way it is at each step: what is put right goes by that, so nothing slides.
  const gone = [0];
  for (let i = 1; i < steps; i++) gone.push(gone[i - 1] + Math.hypot(way[i * EACH] - way[(i - 1) * EACH], way[i * EACH + 1] - way[(i - 1) * EACH + 1]));
  const all = gone[steps - 1] || 1;
  const [dx, dy] = [to.x - end[0], to.y - end[1]];
  const out = new Float32Array(way.length);
  for (let i = 0; i < steps; i++) {
    const o = i * EACH;
    const k = gone[i] / all;
    const late = Math.max(0, 1 - (steps - 1 - i) / 8);
    const even = qmix([way[o + 3], way[o + 4], way[o + 5], way[o + 6]], flat, late * late);
    out.set([way[o] + dx * k, way[o + 1] + dy * k, way[o + 2] + (s.low * b.r - way[o + 2]) * late, ...qmul(about([0, 0, 1], turn * k), qmul(even, within))], o);
  }
  return { ...d, size: b.r, way: out };
}

/** Where a die is at a moment of its throw (0 to 1). */
export function placeAt(d: Flight, k: number): { p: V3; q: Quat } {
  const steps = d.way.length / EACH;
  const at = Math.min(1, Math.max(0, k)) * (steps - 1);
  const i = Math.min(steps - 2, Math.floor(at));
  const f = at - i;
  const o = i * EACH;
  const w = d.way;
  return {
    p: [w[o] + (w[o + 7] - w[o]) * f, w[o + 1] + (w[o + 8] - w[o + 1]) * f, w[o + 2] + (w[o + 9] - w[o + 2]) * f],
    q: qmix([w[o + 3], w[o + 4], w[o + 5], w[o + 6]], [w[o + 10], w[o + 11], w[o + 12], w[o + 13]], f),
  };
}
