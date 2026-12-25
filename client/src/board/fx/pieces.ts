// What every effect is made of: living flames, embers, dust, drops, stars, and how a creature
// takes a blow, dodges and falls. All from the time since it began (seconds).

import type { Texture } from 'pixi.js';
import { back, between, clamp, in3, inOut, luck, mix, out3, type Look, type Stage } from './stage.ts';
import type { Power } from './table.ts';

/** A creature for one frame: where it is (as drawn), and what the effects do to it. */
export interface Body {
  id: string;
  x: number;
  y: number;
  /** Half as wide as it is. */
  r: number;
  /** Which way it looks (radians). */
  look: number;
  /** Flesh and blood (skeletons, golems and flames aren't). */
  bleeds: boolean;
  pic: Texture | null;
  /** How wide its picture is drawn. */
  w: number;
  /** Moved aside, turned, bigger; lit up; how far it has fallen (1: it lies there), and how burnt. */
  dx: number;
  dy: number;
  turn: number;
  size: number;
  flash: number;
  flashColour: number;
  fall: number;
  burnt: boolean;
  /** Drawn see-through (it vanishes). */
  alpha: number;
}

/** An angle the short way round. */
const short = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
export const angle = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.atan2(q.y - p.y, q.x - p.x);

/** Each power's colours: its light, its hottest, its sparks, its smoke. */
export const COLOURS: Record<Power, { light: number; hot: number; spark: number; deep: number; smoke: number }> = {
  fire: { light: 0xff8c30, hot: 0xffc070, spark: 0xffc860, deep: 0xff5a14, smoke: 0x6e645c },
  cold: { light: 0x5e9cff, hot: 0xd4f0ff, spark: 0xe8f8ff, deep: 0x4aa4f0, smoke: 0xdcecf8 },
  lightning: { light: 0x6e8cff, hot: 0xdce6ff, spark: 0xf4f8ff, deep: 0x5a7cff, smoke: 0x9aa4b8 },
  thunder: { light: 0x8c9ce0, hot: 0xe8eeff, spark: 0xf0f4ff, deep: 0x8494d0, smoke: 0xc8c0b4 },
  acid: { light: 0xa0e040, hot: 0xe4ff9c, spark: 0xd8ff70, deep: 0x6cb81c, smoke: 0xb8dc60 },
  poison: { light: 0x7cc850, hot: 0xc8f0a0, spark: 0xb4ec7c, deep: 0x4c9c34, smoke: 0x84b858 },
  necrotic: { light: 0x9060d8, hot: 0xc8a4ff, spark: 0xb48cf0, deep: 0x5c2ca8, smoke: 0x2c2036 },
  radiant: { light: 0xffc868, hot: 0xfff4cc, spark: 0xfff0b0, deep: 0xffc84a, smoke: 0xfff0c8 },
  force: { light: 0xa078ff, hot: 0xecdcff, spark: 0xe0ccff, deep: 0x8c54f0, smoke: 0xb8a4dc },
  psychic: { light: 0xf07cd0, hot: 0xffd0f0, spark: 0xffb4e4, deep: 0xc83ca4, smoke: 0xd8a0cc },
  nature: { light: 0xa8d860, hot: 0xe8f8b8, spark: 0xd0ec8c, deep: 0x6ca038, smoke: 0xa09060 },
  arcane: { light: 0x7094ff, hot: 0xdce8ff, spark: 0xd0e0ff, deep: 0x5c80f0, smoke: 0xb0b8d8 },
};

const FLAMES = ['fire9', 'fire10', 'fire11', 'fire13', 'fire14', 'fire15'];

export class Pieces {
  private S: Stage;

  constructor(S: Stage) {
    this.S = S;
  }

  /** A flame that lives: a few painted ones that take turns, each a little turned. */
  flame(x: number, y: number, w: number, t: number, seed: number, a = 1, set = FLAMES) {
    const run = t * (this.S.calm ? 1.2 : 11) + seed * 7;
    const i = Math.floor(run);
    const k = run - i;
    for (const [j, q] of [[i, 1 - k * 0.75], [i + 1, 0.25 + k * 0.75]])
      this.S.s('fx', set[Math.floor(luck(j, seed) * set.length)], x + (luck(j, seed + 3) - 0.5) * w * 0.08, y + (luck(j, seed + 4) - 0.5) * w * 0.08, { w: w * (0.88 + luck(j, seed + 2) * 0.24), rot: luck(j, seed + 1) * 6.28, a: a * q, add: true });
  }

  /** Sparks that fly out and die, each with a little halo. */
  embers(x: number, y: number, n: number, t: number, life: number, o: { r?: number; seed?: number; rise?: number; spread?: number; size?: number; tint?: number; halo?: number; dir?: number; wide?: number } = {}) {
    const [r, seed] = [o.r ?? 60, o.seed ?? 0];
    for (let i = 0; i < n * this.S.q; i++) {
      const k = (t - luck(i, 71 + seed) * (o.spread ?? 0.25)) / (life * (0.5 + 0.5 * luck(i, 5)));
      if (k <= 0 || k >= 1) continue;
      const a = o.dir === undefined ? luck(i, 1 + seed) * 6.283 : o.dir + (luck(i, 1 + seed) - 0.5) * (o.wide ?? 1.4);
      const e = out3(k) * r * (0.25 + 0.75 * luck(i, 2));
      const px = x + Math.cos(a) * e + Math.sin(t * 5 + i) * 3 * k;
      const py = y + Math.sin(a) * e - (o.rise ?? 22) * k * k;
      const size = (o.size ?? 3.4) * (0.5 + luck(i, 3)) * (1 - k * 0.6);
      this.S.s('fx', 'speck', px, py, { w: size * 3.4, a: 0.35 * (1 - k), tint: o.halo ?? 0xff5a14, add: true });
      this.S.s('fx', 'speck', px, py, { w: size, a: (1 - k) * (0.6 + 0.4 * this.S.flicker(t, i)), tint: o.tint ?? 0xffc860, add: true });
    }
  }

  /** Light that gathers at a point, from all round. */
  gather(x: number, y: number, n: number, t: number, k: number, r: number, tint: number, size = 3.4) {
    for (let i = 0; i < n * this.S.q; i++) {
      const u = (t * 2.3 + luck(i, 1)) % 1;
      const a = luck(i, 2) * 6.28 + u * 2.2;
      this.S.s('fx', 'speck', x + Math.cos(a) * r * (1 - u), y + Math.sin(a) * r * (1 - u), { w: size, a: u * k, tint, add: true });
    }
  }

  /** Light that rises off someone, turning as it goes. */
  rising(x: number, y: number, n: number, t: number, a: number, r: number, tint: number, halo: number, high = 46, seed = 0) {
    for (let i = 0; i < n * this.S.q; i++) {
      const u = (t * (0.55 + 0.4 * luck(i, 4 + seed)) + luck(i, 1 + seed)) % 1;
      const an = luck(i, 2 + seed) * 6.28 + u * 1.7;
      const d = r * (0.25 + 0.75 * luck(i, 3 + seed)) * (1 - u * 0.35);
      const [px, py] = [x + Math.cos(an) * d, y + Math.sin(an) * d * 0.85 - high * u];
      const al = Math.sin(u * 3.14) * a;
      const size = 0.5 + 0.7 * luck(i, 6 + seed);
      this.S.s('fx', 'speck', px, py, { w: 11 * size, a: 0.22 * al, tint: halo, add: true });
      this.S.s('fx', 'speck', px, py, { w: 4.6 * size, a: al, tint, add: true });
    }
  }

  dust(x: number, y: number, t: number, dir: number, n = 5, r = 26, seed = 0, a = 0.5, tint = 0xb89a70) {
    if (t <= 0 || t > 1) return;
    for (let i = 0; i < Math.ceil(n * this.S.q); i++) {
      const k = t / (0.45 + 0.4 * luck(i, seed));
      if (k >= 1) continue;
      const an = dir + (luck(i, seed + 1) - 0.5) * 2.4;
      const e = out3(k);
      const d = r * e * (0.4 + luck(i, seed + 2));
      this.S.s('over', ['puff14', 'puff16', 'puff12'][i % 3], x + Math.cos(an) * d, y + Math.sin(an) * d, { w: ((14 + 20 * e) * (0.7 + 0.6 * luck(i, seed + 3)) * r) / 26, a: a * (1 - k) * Math.min(1, k * 8), rot: luck(i, seed + 4) * 6.28 + k, tint });
    }
  }

  /** Drops thrown the way the blow went; where they land they stay. */
  blood(x: number, y: number, dir: number, t: number, amount = 1, seed = 0) {
    if (t < 0) return;
    for (let i = 0; i < 17 * amount * this.S.q; i++) {
      const an = dir + (luck(i, seed) - 0.5) * 1.15;
      const k = clamp(t / (0.2 + 0.2 * luck(i, seed + 2)));
      const d = (20 + 54 * luck(i, seed + 1) ** 1.3) * out3(k);
      const flies = k < 1;
      const w = 2.4 + 5 * luck(i, seed + 3) ** 2;
      this.S.s(flies ? 'over' : 'decal', 'speck', x + Math.cos(an) * d, y + Math.sin(an) * d - Math.sin(k * 3.14) * 9, { w: w * (flies ? 1.25 : 1.2), sx: flies ? 3 : 1.5, rot: an, a: flies ? 1 : 0.85, tint: flies ? 0x780c08 : 0x560806, blood: true });
    }
    const k = between(t, 0.07, 0.2);
    this.S.s('decal', `spl${1 + (Math.abs(seed) % 7)}`, x + Math.cos(dir) * 34, y + Math.sin(dir) * 34, { w: (33 + 10 * luck(seed, 3)) * Math.sqrt(amount) * (0.6 + 0.4 * k), rot: dir + luck(seed, 9) * 6, a: 0.82 * k, tint: 0x9a8078, blood: true });
  }

  /** A star of light where something hits, and sparks off it. */
  sparks(x: number, y: number, t: number, dir: number, seed = 0, n = 14, colour = 0xffd890) {
    if (t < 0 || t > 0.5) return;
    this.S.s('fx', ['spark1', 'spark4', 'spark12'][Math.abs(seed) % 3], x, y, { w: 56 * (1 + t * 2), rot: dir + seed, a: clamp(1 - t / 0.17), tint: colour, add: true });
    for (let i = 0; i < n * this.S.q; i++) {
      const k = t / (0.2 + 0.3 * luck(i, seed));
      if (k >= 1) continue;
      const an = dir + (luck(i, seed + 1) - 0.5) * 2.6;
      const d = (18 + 58 * luck(i, seed + 2)) * out3(k);
      this.S.s('fx', 'speck', x + Math.cos(an) * d, y + Math.sin(an) * d + 16 * k * k, { w: 5.6 * (1 - k * 0.5), sx: 3.6 * (1 - k * 0.7), rot: an, a: 1 - k, tint: colour, add: true });
    }
  }

  /** The cut itself, across whoever is struck: a line of light that opens at one end and closes behind itself. */
  gash(x: number, y: number, rot: number, t: number, len: number, colour: number) {
    const k = t / 0.3;
    if (k < 0 || k >= 1) return;
    const g = out3(clamp(t / 0.07));
    const shut = 1 - in3(k);
    const w = len * g * 1.25;
    const [cx, cy] = [x - (Math.cos(rot) * len * (1 - g)) / 2, y - (Math.sin(rot) * len * (1 - g)) / 2];
    this.S.s('over', 'soft', cx, cy, { w: w * 1.05, sy: (0.2 * shut * len) / w, rot, a: 0.75 * shut, tint: 0x2a0604 });
    this.S.s('fx', 'soft', cx, cy, { w, sy: (0.17 * shut * len) / w, rot, a: 0.8 * shut, tint: colour, add: true });
    this.S.s('fx', 'soft', cx, cy, { w, sy: (0.07 * shut * len) / w, rot, a: shut, add: true });
  }

  impact(x: number, y: number, t: number, colour = 0xfff1cf, r = 30) {
    if (t < 0 || t > 0.16) return;
    const k = t / 0.16;
    this.S.flash(x, y, r * (0.6 + k), colour, 0.5 * (1 - k));
  }

  /** A ring that runs outwards. */
  wave(x: number, y: number, t: number, life: number, r: number, tint: number, a = 0.8, name = 'ring') {
    const k = t / life;
    if (k <= 0 || k >= 1) return;
    this.S.wide('fx', name, x, y, { w: 2 * r * mix(0.15, 1, out3(k)), a: a * (1 - k), rot: t * 0.6, tint, add: true });
  }

  // ---- creatures

  /** It turns to look somewhere (`k`: how far). */
  face(p: Body, ang: number, k: number) {
    p.turn += short(ang - p.look) * k;
  }
  move(p: Body, ang: number, far: number) {
    p.dx += Math.cos(ang) * far;
    p.dy += Math.sin(ang) * far;
  }
  /** It staggers under a blow. */
  hit(p: Body, ang: number, t: number, force = 1, colour?: number) {
    if (t < 0 || t > 0.6) return;
    const k = t < 0.07 ? out3(t / 0.07) : 1 - inOut(clamp((t - 0.1) / 0.45));
    this.move(p, ang, 18 * force * k);
    p.turn += 0.3 * force * Math.sin(clamp(t / 0.42) * 9.4) * (1 - clamp(t / 0.42));
    const flash = (1 - clamp(t / 0.14)) * (this.S.calm ? 0.35 : 1);
    if (flash > p.flash) {
      p.flash = flash;
      if (colour !== undefined) p.flashColour = colour;
    }
  }
  /** It slips aside: a real dodge, back again a moment later. */
  dodge(p: Body, ang: number, t: number, seed: number) {
    const m = out3(clamp(t / 0.13)) * (1 - inOut(between(t, 0.42, 0.75)));
    if (t <= 0) return;
    const side = luck(seed, 6) > 0.5 ? 1 : -1;
    const far = Math.min(1.5, p.r / 30);
    this.move(p, ang + 1.571 * side, 25 * m * far);
    this.move(p, ang, 9 * m * far);
    p.turn += 0.42 * m * side;
    this.dust(p.x, p.y + 12, t, ang + 1.571 * side + 3.14, 5, 24, seed, 0.5);
  }
  /** It falls the way the blow went, and lies there. */
  die(p: Body, ang: number, t: number, seed: number, burnt = false) {
    if (t < 0) return;
    const k = clamp(t / 0.5);
    const e = k < 0.72 ? in3(k / 0.72) * 0.5 + (k / 0.72) * 0.5 : 1 - 0.06 * Math.sin(((k - 0.72) / 0.28) * 3.14);
    p.fall = clamp(k * 1.3);
    p.burnt = burnt;
    p.turn += (luck(seed, 4) > 0.5 ? 1 : -1) * (1.15 + 0.4 * luck(seed, 5)) * e;
    this.move(p, ang, 21 * out3(k));
    p.size *= 1 + 0.1 * Math.sin(k * 3.14) - 0.03 * k;
    this.dust(p.x + p.dx, p.y + p.dy + 8, t - 0.36, ang, 9, 34 * Math.max(1, p.r / 34), seed + 30, 0.55);
  }
  /** The pool that grows under it. */
  puddle(p: Body, ang: number, t: number, seed: number) {
    if (t < 0.4) return;
    const g = out3(clamp((t - 0.45) / 2.6));
    this.S.s('decal', `pud${[2, 10, 6][Math.abs(seed) % 3]}`, p.x + p.dx + Math.cos(ang) * 6, p.y + p.dy + 6, { w: 40 * Math.max(1, p.r / 32) * (0.25 + 0.75 * g), rot: ang + luck(seed, 8) * 3, a: 0.78 * clamp((t - 0.4) * 3), tint: 0xc89a90, blood: true });
  }

  /** A shield held up between it and the blow. */
  shield(q: Body, ang: number, t: number, hit: number) {
    const m = out3(clamp(t / 0.12)) * (1 - inOut(between(t, 0.62, 0.85)));
    if (m <= 0.01) return;
    const knock = hit > 0 ? 1 - out3(clamp(hit / 0.35)) : 0;
    this.face(q, ang + 3.14, m * 0.9);
    this.move(q, ang, 8 * knock);
    const far = q.r * 0.7;
    const [x, y] = [q.x + q.dx - Math.cos(ang) * far, q.y + q.dy - Math.sin(ang) * far];
    const look: Look = { w: 37 * (q.r / 30) * (0.7 + 0.3 * back(clamp(t / 0.16))) * (1 + 0.07 * knock), sy: 0.42, rot: ang + 1.571 + 0.16 * Math.sin(knock * 8) };
    this.S.s('shadow', 'shield', x + 4, y + 8, { ...look, a: 0.5 * m, tint: 0 });
    this.S.s('over', 'shield', x - Math.cos(ang) * 1.2, y - Math.sin(ang) * 1.2, { ...look, a: clamp(m * 1.6), tint: 0x6a5a48 });
    this.S.s('over', 'shield', x, y, { ...look, a: clamp(m * 1.6) });
    if (hit > 0 && hit < 0.1 && !this.S.calm) this.S.s('fx', 'shield', x, y, { ...look, a: 0.6 * (1 - hit / 0.1), add: true });
  }

  /** The spell Shield: a pane of light that takes the blow and rings. */
  ward(q: Body, ang: number, t: number, hit: number, tint = 0xa88cff) {
    const m = out3(clamp(t / 0.14)) * (1 - inOut(between(t, 0.8, 1.15)));
    if (m <= 0.01) return;
    const c = COLOURS.force;
    const far = q.r + 6;
    const ring = hit > 0 ? 1 - clamp(hit / 0.5) : 0;
    const [x, y] = [q.x - Math.cos(ang) * far * 0.25, q.y - Math.sin(ang) * far * 0.25];
    // (an arc of light on the side the blow comes from, a faint dome behind it)
    for (const [r, a] of [[1, 0.95], [0.9, 0.5]]) this.S.s('fx', 'sweepS', x, y, { w: 2.5 * far * r * (0.8 + 0.2 * back(clamp(t / 0.2))), rot: ang + 3.14, a: a * m, tint, add: true });
    this.S.s('fx', 'sweepS', x, y, { w: 2.5 * far, rot: ang + 3.14, sy: -1, a: 0.8 * m, tint, add: true });
    this.S.s('low', 'circB', q.x, q.y, { w: 2.6 * far * (0.7 + 0.3 * m), rot: t * 1.4, a: 0.55 * m, tint, add: true });
    this.S.glow(q.x, q.y, far * 1.3, c.light, 0.2 * m + 0.35 * ring);
    if (hit > 0) {
      this.S.s('fx', 'hoop4', x - Math.cos(ang) * far * 0.8, y - Math.sin(ang) * far * 0.8, { w: 46 * (0.4 + out3(clamp(hit / 0.4))), sx: 0.45, rot: ang, a: ring, tint: c.hot, add: true });
      this.sparks(q.x - Math.cos(ang) * far, q.y - Math.sin(ang) * far, hit, ang + 3.14, 1, 16, c.spark);
    }
    this.S.light(q.x, q.y, 130, c.light, 0.8 * m + 1.2 * ring);
  }
}
