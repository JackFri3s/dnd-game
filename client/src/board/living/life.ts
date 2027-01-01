// Everything small that lives on the map: smoke, lamps and fires, leaves, fireflies, chickens,
// birds and the falling rain. Drawn anew every frame from the time (and a little chance that is
// always the same for the same thing), on a stage of its own (fx/stage.ts). Slow, each in its own
// time, and never where the party can't look: `sees` is asked for each of them.

import type { Texture } from 'pixi.js';
import type { Point } from '../../../../shared/geometry.ts';
import { pointInPoly } from '../../../../shared/shapes.ts';
import { UNIT } from '../fx/table.ts';
import { between, clamp, luck, mix, mixColour, type Stage } from '../fx/stage.ts';
import type { Alive, Hen } from './ground.ts';
import { picture } from './pictures.ts';

/** Which way the wind blows (to the right and a little up, as the smoke always has). */
const WIND = { x: 0.94, y: -0.34 };

/** This moment on the map. */
export interface Now {
  t: number;
  /** The part of the map on screen (squares). */
  view: { x0: number; y0: number; x1: number; y1: number };
  /** Lamps lit (0 to 1), the sun's shadows, and whether it is night. */
  lamps: number;
  shadow: { dx: number; dy: number; alpha: number };
  night: boolean;
  rain: number;
  /** The party has seen this spot, or (`now`, for what walks and flies there) sees it at this moment. */
  sees: (p: Point, now?: boolean) => boolean;
  /** The light of the hour somewhere. */
  light: (x: number, y: number) => number;
  /** Fires burning in the open, and the lit windows and doors (their panes). */
  fires: (Point & { r: number })[];
  panes: Point[];
  /** Rooms one looks into: no rain in there. */
  open: Point[][];
  /** Creatures walking about. */
  folk: Point[];
  /** How many of everything (1: a big screen). */
  much: number;
  smoke: Texture | null;
}

const turnTo = (from: number, to: number, k: number) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * k;
const soft = (k: number) => k * k * (3 - 2 * k);

/** Something that is born, lives a while and is born again elsewhere. */
interface Brief extends Point {
  born: number;
  lasts: number;
  seed: number;
}

export class Life {
  private leaves: Brief[] = [];
  private flies: Brief[] = [];
  /** Flocks that were startled: when, and in which of their rounds. */
  private startled = new Map<number, { round: number; at: number }>();
  private born = 0;

  private S: Stage;
  private alive: Alive;
  hens: (Texture | null)[];

  constructor(S: Stage, alive: Alive) {
    this.S = S;
    this.alive = alive;
    this.hens = alive.hens.map(() => null);
  }

  draw(n: Now) {
    const { S, alive } = this;
    const inView = (p: Point, r: number) => p.x > n.view.x0 - r && p.x < n.view.x1 + r && p.y > n.view.y0 - r && p.y < n.view.y1 + r;
    S.begin();
    S.dim = 0xffffff;
    if (!n.night) alive.hens.forEach((h, i) => inView(h, 3) && this.hen(h, i, n));
    this.leavesFall(n, inView);
    for (const [i, c] of alive.chimneys.entries()) if (inView(c, 5) && n.sees(c)) this.smoke(c, i, c.busy, n);
    if (n.lamps > 0.3) {
      alive.lamps.forEach((l, i) => inView(l, 4) && n.sees(l) && this.lamp(l, i, n));
      n.panes.forEach((p, i) => luck(i, 71) < 0.45 && inView(p, 1) && n.sees(p) && S.glow(p.x * UNIT, p.y * UNIT, 34, 0xff9a48, 0.16 * n.lamps * this.waver(n.t, i + 40)));
      this.fireflies(n, inView);
    }
    n.fires.forEach((f, i) => inView(f, 6) && n.sees(f) && this.fire(f, i, n));
    if (!n.night) alive.birds.forEach((b, i) => (inView(b.ground, 12) ? this.flock(b, i, n) : undefined));
    if (n.rain > 0.02) this.rain(n);
    S.dim = 0xffffff;
    S.end();
  }

  /** A flame's breath, 0 to 1: slow, with a quick shiver now and then. */
  private waver(t: number, i: number) {
    if (this.S.calm) return 0.55;
    const shiver = clamp(Math.sin(t * 0.83 + i * 2.4) * 3 - 1.9);
    return clamp(0.55 + 0.16 * Math.sin(t * 3.1 + i * 1.9) + 0.12 * Math.sin(t * 7.3 + i * 4.1) + 0.22 * shiver * Math.sin(t * 17 + i));
  }

  private smoke(c: Point, seed: number, busy: number, n: Now) {
    const { S } = this;
    const count = Math.round(mix(5, 11, n.much));
    const tex = n.smoke ?? 'puff12';
    for (let i = 0; i < count; i++) {
      const life = n.t / 8.5 + i / count + luck(seed, 3);
      const p = life % 1;
      const own = luck(i * 31 + Math.floor(life), seed);
      // (it climbs out of the chimney, then the wind takes it)
      const far = 0.1 + 0.6 * p + 4 * p ** 1.6 * (0.7 + 0.6 * own);
      const side = (Math.sin(n.t * 0.41 + p * 4 + seed * 2) * 0.5 + (own - 0.5) * 1.3) * p;
      const [x, y] = [c.x + WIND.x * far - WIND.y * side, c.y + WIND.y * far + WIND.x * side];
      const w = (0.42 + 2.1 * p ** 0.8) * UNIT * (0.85 + 0.3 * own);
      const a = busy * (n.night ? 0.4 : 0.62) * Math.min(1, p * 9) * (1 - p) ** 1.7;
      const rot = own * 6.28 + p * (own - 0.5) * 2.4;
      if (n.much > 0.5 && i % 2 && !n.night) S.s('shadow', tex, (x + n.shadow.dx * 2.2) * UNIT, (y + n.shadow.dy * 2.2) * UNIT, { w: w * 1.1, a: a * 0.4 * n.shadow.alpha, rot, tint: 0x1c2030 });
      S.s('low', tex, x * UNIT, y * UNIT, { w, a, rot, tint: n.night ? 0xc9bfae : mixColour(0xb9b6b2, 0xeae9e6, p * 2) });
    }
  }

  private lamp(l: Point, i: number, n: Now) {
    const { S } = this;
    const [X, Y] = [l.x * UNIT, l.y * UNIT];
    const k = n.lamps * (0.72 + 0.5 * this.waver(n.t, i));
    S.light(X, Y, 172, 0xffb468, 0.42 * k);
    S.glow(X, Y, 44, 0xff8a34, 0.26 * k);
    S.glow(X, Y, 11, 0xffb878, 0.6 * k);
    S.glow(X, Y, 4.5, 0xffe9cf, 0.85 * k);
    // Two moths, round and round.
    if (n.much > 0.5 && n.rain < 0.3)
      for (const m of [1, 2]) {
        const w = n.t * (1.5 + 0.4 * luck(i, m)) + m * 2.3 + i;
        const r = 15 + 9 * Math.sin(w * 0.73 + m) + 5 * Math.sin(w * 2.9);
        S.s('fx', 'soft', X + Math.cos(w) * r, Y + Math.sin(w * 1.13) * r * 0.85, { w: 4.5, sx: 0.5 + 0.5 * Math.abs(Math.sin(n.t * 19 + m)), a: 0.55 * k, tint: 0xffe6bc, add: true });
      }
  }

  private fire(f: Point & { r: number }, i: number, n: Now) {
    const { S } = this;
    const [X, Y] = [f.x * UNIT, f.y * UNIT];
    const w = this.waver(n.t, i + 11);
    const lit = Math.max(0.3, n.lamps);
    S.light(X, Y, f.r * UNIT * 0.62, 0xff9d4e, lit * (0.18 + 0.38 * w));
    S.glow(X, Y, 46, 0xff7a28, 0.3 * lit * (0.6 + 0.6 * w));
    // Tongues that rise, lean with the wind and go out, one after another.
    const flames = ['fire2', 'fire7', 'fire5', 'fire8', 'small3'];
    for (let q = 0; q < 6; q++) {
      const life = n.t * (S.calm ? 0.4 : 0.9) + q / 6;
      const p = life % 1;
      const own = luck(q + 17 * Math.floor(life), i);
      S.s('fx', flames[Math.floor(own * 5)], X + (own - 0.5) * 12 + p * 7, Y - p * 9, { w: 25 * (0.7 + 0.5 * own) * (1 - 0.35 * p), a: 0.8 * Math.sin(Math.PI * p), rot: own * 6.28, own: true, add: q % 2 === 0 });
    }
    for (let q = 0; q < 5 * n.much; q++) {
      const life = n.t / (1.6 + luck(q, 8)) + luck(q, i);
      const p = life % 1;
      const own = luck(q + 13 * Math.floor(life), i + 5);
      if (own < 0.45) S.s('fx', 'soft', X + (own - 0.2) * 30 + p * 40, Y - p * 34 + Math.sin(p * 9 + q) * 5, { w: 4, a: 0.9 * (1 - p), tint: 0xffb050, add: true });
    }
  }

  /** The list with whoever's time is over born again, by `next` (null: not now). */
  private keep(list: Brief[], most: number, t: number, next: (seed: number) => Omit<Brief, 'seed'> | null) {
    for (let i = 0; i < list.length; ) if (t > list[i].born + list[i].lasts || list[i].born > t + 60) list.splice(i, 1);
      else i++;
    while (list.length < most) {
      const seed = ++this.born;
      const made = next(seed);
      if (!made) break;
      list.push({ ...made, seed });
    }
  }

  private leavesFall(n: Now, inView: (p: Point, r: number) => boolean) {
    const { S } = this;
    const near = this.alive.trees.filter((t) => inView(t, 3));
    this.keep(this.leaves, near.length ? Math.round(n.much * Math.min(16, 3 + near.length * 0.7)) : 0, n.t, (seed) => {
      const tree = near[Math.floor(luck(seed, 1) * near.length)];
      const a = luck(seed, 2) * 6.28;
      return { x: tree.x + Math.cos(a) * tree.r * 0.8, y: tree.y + Math.sin(a) * tree.r * 0.8, born: n.t + luck(seed, 3) * 9, lasts: 11 + 5 * luck(seed, 4) };
    });
    const tex = picture('leaf');
    for (const l of this.leaves) {
      const p = (n.t - l.born) / l.lasts;
      if (p < 0) continue;
      // (it falls for two thirds of its time, then lies there and is gone)
      const fall = clamp(p / 0.66);
      const own = luck(l.seed, 5);
      const far = (3.2 + 5.5 * own) * (0.7 * fall + 0.3 * soft(fall));
      const swing = Math.sin(fall * 13 + own * 6) * 0.5 * (1 - fall * 0.6);
      const high = 1.7 * (1 - fall) ** 1.3;
      const x = l.x + WIND.x * far - WIND.y * swing;
      const y = l.y + WIND.y * far + WIND.x * swing + fall * 0.6;
      if (!n.sees({ x, y })) continue;
      const rot = own * 6.28 + fall * (own - 0.5) * 16;
      const flip = fall < 1 ? 0.35 + 0.65 * Math.abs(Math.cos(fall * 15 + own * 4)) : 0.9;
      const a = Math.min(1, p * 14) * (1 - between(p, 0.86, 1));
      const w = 8.5 + 4 * luck(l.seed, 6);
      S.s('shadow', tex, (x + n.shadow.dx * high + 0.02) * UNIT, (y + n.shadow.dy * high + 0.03) * UNIT, { w, sy: flip, rot, a: 0.42 * a, tint: 0x10120c });
      S.s('low', tex, x * UNIT, y * UNIT, { w: w * (1 + 0.12 * high), sy: flip, rot, a, tint: [0x8a9a3e, 0xa88a3a, 0x9c6a30, 0x6f8438][l.seed % 4] });
    }
  }

  private fireflies(n: Now, inView: (p: Point, r: number) => boolean) {
    const { S } = this;
    const near = this.alive.dusk.filter((p) => inView(p, 0));
    this.keep(this.flies, n.rain > 0.1 ? 0 : Math.round(Math.min(near.length * 0.9, 40 * n.much)), n.t, (seed) => {
      const p = near[Math.floor(luck(seed, 1) * near.length)];
      return { x: p.x, y: p.y, born: n.t + luck(seed, 3) * 5, lasts: 9 + 8 * luck(seed, 4) };
    });
    for (const f of this.flies) {
      const age = n.t - f.born;
      if (age < 0) continue;
      const [q, r] = [luck(f.seed, 6) * 9, luck(f.seed, 7)];
      const x = f.x + 0.75 * Math.sin(age * (0.33 + 0.2 * r) + q) + 0.3 * Math.sin(age * 0.97 + q * 2);
      const y = f.y + 0.6 * Math.cos(age * (0.29 + 0.2 * r) + q * 1.7) + 0.3 * Math.sin(age * 0.71 + q);
      if (!n.sees({ x, y })) continue;
      // (it lights up quickly and dies away slowly, never all at once)
      const beat = (age / (2.4 + 2 * r) + r) % 1;
      const k = clamp(beat / 0.1) * Math.exp(-Math.max(0, beat - 0.1) * 4.2) * between(age, 0, 1.5) * (1 - between(age, f.lasts - 1.5, f.lasts));
      S.glow(x * UNIT, y * UNIT, 34, 0x9fc83c, 0.2 * k);
      S.glow(x * UNIT, y * UNIT, 9.5, 0xc4ec58, 0.75 * k);
      S.glow(x * UNIT, y * UNIT, 3.2, 0xf6ffc4, k);
    }
  }

  private hen(h: Hen, i: number, n: Now) {
    const { S } = this;
    const tex = this.hens[i];
    if (!tex) return;
    const long = 5.5 + 4.5 * luck(i, 21);
    const time = n.t + luck(i, 22) * 40;
    const slot = Math.floor(time / long);
    // (in the rain they stay where they are)
    const spot = (k: number) => (h.spots.length < 2 || luck(k, i + 300) < 0.3 ? null : Math.floor(luck(k, i + 90) * h.spots.length));
    const where = (k: number): Point => {
      for (let q = k; q > k - 5; q--) {
        const s = spot(q);
        if (s !== null) return h.spots[s];
      }
      return h.spots[0];
    };
    const [from, to] = [where(slot - 1), where(slot)];
    const d = Math.hypot(to.x - from.x, to.y - from.y);
    const u = time - slot * long;
    const facing = (a: Point, b: Point, k: number) => (Math.hypot(b.x - a.x, b.y - a.y) > 0.05 ? Math.atan2(b.y - a.y, b.x - a.x) : luck(k, i + 7) * 6.28);
    const goes = clamp((u - 0.5) / Math.max(0.01, d / 0.62));
    const walks = goes > 0 && goes < 1;
    let look = turnTo(facing(where(slot - 2), from, slot - 1), facing(from, to, slot), soft(clamp(u / 0.6)));
    // Standing: it looks about, and picks at the ground.
    let peck = 0;
    if (!walks) {
      const g = Math.floor(time / 1.4);
      const turn = (k: number) => (luck(k, i + 50) - 0.5) * 1.1;
      look += mix(turn(g - 1), turn(g), soft(clamp(((time % 1.4) / 1.4) * 4))) * clamp(u - 0.6);
      const q = time * 2.3;
      if (luck(Math.floor(q), i + 61) > 0.52) peck = Math.sin(Math.PI * (q % 1)) ** 2;
    }
    // (walking, it goes in little pushes, and rocks)
    const push = walks ? goes * d + 0.025 * Math.sin(goes * d * 21) : goes * d;
    const x = from.x + ((to.x - from.x) * push) / (d || 1) + Math.cos(look) * 0.055 * peck;
    const y = from.y + ((to.y - from.y) * push) / (d || 1) + Math.sin(look) * 0.055 * peck;
    if (!n.sees({ x, y }, true)) return;
    const rock = walks ? 0.09 * Math.sin(goes * d * 21) : 0;
    const w = h.pic.w * UNIT;
    const len = h.pic.h * UNIT;
    S.s('shadow', 'soft', (x + 0.03 + n.shadow.dx * 0.1) * UNIT, (y + 0.05 + n.shadow.dy * 0.1) * UNIT, { w: w * 1.7, sy: (len / w) * 0.85, rot: look - Math.PI / 2, a: 0.55, tint: 0x0c0e08 });
    S.s('low', tex, x * UNIT, y * UNIT, { w, sy: 1 - 0.1 * peck, rot: look - Math.PI / 2 + rock });
  }

  private flock(b: Alive['birds'][number], i: number, n: Now) {
    const { S } = this;
    const every = 52 + 34 * luck(i, 31);
    const time = n.t + luck(i, 32) * every;
    const round = Math.floor(time / every);
    const u = time - round * every;
    const stays = 20 + 14 * luck(round, i + 33);
    let leaves = 4 + stays;
    const near = n.rain > 0.15 || n.folk.some((f) => Math.hypot(f.x - b.ground.x, f.y - b.ground.y) < 3.1);
    const was = this.startled.get(i);
    if (was?.round === round) leaves = Math.min(leaves, was.at);
    else if (near && u < leaves) this.startled.set(i, { round, at: (leaves = u) });
    if (u > leaves + 6) return;
    const count = Math.round((4 + 4 * luck(round, i + 34)) * mix(0.5, 1, n.much));
    for (let q = 0; q < count; q++) {
      const [r1, r2, r3] = [luck(q, i + 41), luck(q, i + 42), luck(q, i + 43)];
      const lands = r1 * 2.2;
      const goes = leaves + r2 * (was?.round === round ? 0.45 : 1.6);
      const comes = clamp((u - lands) / 3);
      const off = clamp((u - goes) / 3.4);
      // Down on the ground: it hops about.
      const hops = Math.min(u, goes) * 1.1 + r3 * 5;
      const hop = Math.floor(hops);
      const place = (k: number) => ({ x: b.ground.x + (luck(q + 9 * Math.floor(k / 3), i + 44) - 0.5) * 2.2, y: b.ground.y + (luck(q + 9 * Math.floor(k / 3), i + 45) - 0.5) * 1.9 });
      const [p0, p1] = [place(hop - 1), place(hop)];
      const jump = clamp((hops % 1) / 0.3);
      let [x, y] = [mix(p0.x, p1.x, soft(jump)), mix(p0.y, p1.y, soft(jump))];
      let look = Math.hypot(p1.x - p0.x, p1.y - p0.y) > 0.05 && jump < 1 ? Math.atan2(p1.y - p0.y, p1.x - p0.x) : luck(hop, q + i) * 6.28;
      let high = 0.08 * Math.sin(Math.PI * jump) * (p0.x === p1.x ? 0 : 1);
      let shown = 1;
      const flies = comes < 1 || off > 0;
      let flap = 1;
      if (flies) {
        const tree = off > 0 ? b.to : b.from;
        const end = { x: tree.x + (r1 - 0.5) * tree.r, y: tree.y + (r2 - 0.5) * tree.r };
        // (off it bursts away; coming in it glides and brakes)
        const k = off > 0 ? 1 - (off * 0.55 + 0.45 * off * off) : 1 - (1 - comes) ** 1.7;
        const ground = off > 0 ? { x, y } : place(Math.floor((lands + 3) * 1.1 + r3 * 5));
        const bow = (r3 - 0.5) * 5 + (r3 > 0.5 ? 1.4 : -1.4);
        const on = (k: number) => {
          const c = Math.sin(Math.PI * k) * bow;
          const l = Math.hypot(ground.x - end.x, ground.y - end.y) || 1;
          return { x: mix(end.x, ground.x, k) - ((ground.y - end.y) / l) * c, y: mix(end.y, ground.y, k) + ((ground.x - end.x) / l) * c };
        };
        const at = on(k);
        const ahead = on(clamp(k + (off > 0 ? -0.02 : 0.02)));
        [x, y] = [at.x, at.y];
        look = Math.atan2(ahead.y - at.y, ahead.x - at.x);
        high = Math.sin(Math.PI * Math.min(1, (1 - k) * 0.9)) ** 0.7 * 2.1;
        shown = clamp(k * 7);
        if (off <= 0 && comes <= 0) continue;
        // (some beats, then the wings held out)
        const glide = off > 0 && off < 0.4 ? 0 : clamp(Math.sin(u * 2.1 + r1 * 9) * 2);
        flap = mix(Math.cos((u + r1) * 2 * Math.PI * (7.5 + r2)), 0.92, glide);
      }
      if (!n.sees({ x, y }, true)) continue;
      const size = UNIT * (0.3 + 0.045 * r3) * (1 + 0.16 * high);
      const rot = look + Math.PI / 2;
      const tint = mixColour(0xffffff, [0x8d8376, 0x9aa2ac, 0x6d6a6a][Math.floor(r1 * 3)], 0.75);
      const [sx, sy] = [(x + 0.02 + n.shadow.dx * high) * UNIT, (y + 0.03 + n.shadow.dy * high) * UNIT];
      S.dim = n.light(x, y);
      const draw = (layer: 'shadow' | 'over', X: number, Y: number, a: number, colour: number) => {
        const body = picture(flies ? 'bird' : 'perched');
        const w = (size * body.width) / body.height;
        if (flies)
          for (const s of [-1, 1]) {
            const span = (0.25 + 0.75 * Math.abs(flap)) * (flap < 0 ? 0.86 : 1);
            const [ox, oy] = [s * w * 0.12, -size * 0.12];
            S.s(layer, picture('wing'), X + ox * Math.cos(rot) - oy * Math.sin(rot), Y + ox * Math.sin(rot) + oy * Math.cos(rot), { w: size * 0.95, ax: 0, ay: 0.35, sx: s * span, rot, a, tint: colour });
          }
        S.s(layer, body, X, Y, { w, rot, a, tint: colour });
      };
      draw('shadow', sx, sy, 0.42 * shown * (1 - 0.18 * high), 0x0c0e10);
      draw('over', x * UNIT, y * UNIT, shown, tint);
    }
    S.dim = 0xffffff;
  }

  private rain(n: Now) {
    const { S } = this;
    const { x0, y0, x1, y1 } = n.view;
    const [w, h] = [x1 - x0, y1 - y0];
    const count = Math.round(n.rain * n.much * Math.min(560, 160 + w * h * 0.8));
    S.dim = n.light((x0 + x1) / 2, (y0 + y1) / 2);
    const tex = picture('drop');
    const lean = 0.2;
    const len = Math.max(0.35, h * 0.042);
    for (let i = 0; i < count; i++) {
      const life = n.t / (0.42 + 0.2 * luck(i, 1)) + luck(i, 2);
      const p = life % 1;
      const own = i + 977 * Math.floor(life);
      const [x, y] = [x0 + luck(own, 3) * w * 1.1 - w * 0.05, y0 + luck(own, 4) * h * 1.1 - h * 0.05];
      // (it falls to that spot, and is gone)
      const left = (1 - p) * h * 0.2;
      const near = 0.45 + 0.85 * luck(i, 5) ** 2;
      const tilt = lean + 0.07 * (luck(i, 6) - 0.5);
      if (n.open.some((poly) => pointInPoly({ x, y }, poly) || pointInPoly({ x: x - tilt * left, y: y - left }, poly))) continue;
      S.s('over', tex, (x - tilt * left) * UNIT, (y - left) * UNIT, { w: (len * near * UNIT * tex.width) / tex.height, ay: 1, rot: -Math.atan(tilt), a: 0.46 * near * Math.min(1, p * 5) });
    }
  }
}
