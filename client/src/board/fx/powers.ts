// What each power (fire, cold, lightning…) is made of, and what it does to whoever it reaches. Spells
// use it, and so do weapons that carry a power, so neither file has to import the other for it.

import type { Point } from '../../../../shared/geometry.ts';
import { back, between, clamp, in3, luck, mix, out3 } from './stage.ts';
import { COLOURS, angle } from './pieces.ts';
import { type Power } from './table.ts';
import type { Act, Hit } from './weapons.ts';

export const SMOKES = ['puff12', 'puff16', 'puff14'];
export const ICE = ['ice1', 'ice2', 'ice3', 'ice5', 'ice8'];
export const VINES = ['vine10', 'vine16', 'vine20', 'vine21'];

/** A lump of the power itself: what a bolt is, what an area is full of. `k`: how much of it is there. */
export function matter(a: Act, power: Power, x: number, y: number, w: number, t: number, seed: number, k = 1) {
  const { S, F } = a;
  const c = COLOURS[power];
  const turn = luck(seed, 1) * 6.28;
  if (k <= 0.01) return;
  switch (power) {
    case 'fire':
      return F.flame(x, y, w, t, seed, k, seed % 3 ? undefined : ['fire43', 'fire45', 'fire46', 'fire47']);
    case 'cold':
      S.s('over', SMOKES[seed % 3], x, y, { w: w * 1.9, rot: turn + t * 0.3, a: 0.3 * k, tint: c.smoke });
      S.s('over', ICE[seed % 5], x, y, { w: w * (0.3 + 0.35 * luck(seed, 2)) * back(clamp(k * 1.6)), rot: turn, a: clamp(k * 2), tint: 0xc4e8ff });
      S.s('fx', 'soft', x, y, { w: w * 1.1, a: 0.3 * k, tint: c.light, add: true });
      return S.s('fx', 'spark12', x, y, { w: w * 0.9, rot: turn, a: 0.5 * k * S.flicker(t, seed), tint: c.hot, add: true });
    case 'lightning': {
      const i = S.step(t + seed / 5, 16);
      S.s('fx', ['zap1', 'zap3', 'zap4', 'spark1', 'spark4'][Math.floor(luck(i, seed) * 5)], x, y, { w: w * (0.9 + 0.5 * luck(i, seed + 1)), rot: luck(i, seed + 2) * 6.28, a: k * (0.3 + 0.4 * luck(i, seed + 3)), tint: 0x86a4ff, add: true });
      return S.s('fx', 'soft', x, y, { w: w * 0.9, a: 0.3 * k, tint: c.light, add: true });
    }
    case 'thunder':
      S.s('over', SMOKES[seed % 3], x, y, { w: w * 1.2, rot: turn + t, a: 0.5 * k, tint: c.smoke });
      for (let i = 0; i < 4; i++) {
        const [an, far] = [luck(i, seed + 5) * 6.28, w * (0.2 + 0.7 * (1 - k)) * (0.5 + luck(i, seed + 6))];
        S.s('over', 'speck', x + Math.cos(an) * far, y + Math.sin(an) * far, { w: 3 + 4 * luck(i, seed + 7), sx: 1.4, rot: an, a: k, tint: i % 2 ? 0x2a221a : 0x6a5c4c });
      }
      return;
    case 'acid':
    case 'poison':
      S.s('over', SMOKES[seed % 3], x, y, { w: w * (1.15 + 0.3 * (1 - k)), rot: turn + t * 0.5, a: 0.75 * k, tint: c.smoke });
      S.s('fx', 'soft', x, y, { w: w * 0.8, a: 0.26 * k, tint: c.light, add: true });
      for (let i = 0; i < 3; i++) {
        const u = (t * 0.9 + luck(i, seed + 5)) % 1;
        S.s('fx', 'ring', x + (luck(i, seed + 6) - 0.5) * w * 0.8, y + (luck(i, seed + 7) - 0.5) * w * 0.7 - 12 * u, { w: 4 + 7 * u, a: 0.8 * k * Math.sin(u * 3.14), tint: c.hot, add: true });
      }
      return;
    case 'necrotic':
      S.s('over', ['smd6', 'smd9', 'smd13'][seed % 3], x, y, { w: w * 2.1, rot: turn + t * 0.8, a: 0.8 * k });
      S.s('over', ['puff12', 'puff14', 'puff16'][seed % 3], x + 6, y - 5, { w: w * 1.5, rot: turn - t * 0.7, a: 0.3 * k, tint: 0x4a2a7c });
      S.s('fx', 'soft', x, y, { w: w * 1.3, a: 0.16 * k, tint: c.deep, add: true });
      return seed % 4 ? undefined : S.s('fx', ['bolt1', 'bolt2', 'bolt3'][(S.step(t, 9) + seed) % 3], x, y, { w: w * 1.5, rot: turn + t * 0.6, a: 0.7 * k * S.flicker(t, seed), tint: c.spark, add: true });
    case 'radiant':
      S.s('fx', 'soft', x, y, { w: w * 1.3, a: 0.4 * k, tint: c.light, add: true });
      S.s('fx', 'spark12', x, y, { w: w * 1.2, rot: turn + t, a: 0.8 * k * (0.6 + 0.6 * S.flicker(t, seed)), tint: c.hot, add: true });
      return S.s('fx', 'soft', x, y, { w: w * 1.7, sy: 0.05, rot: turn, a: 0.7 * k, tint: c.hot, add: true });
    case 'psychic':
      S.s('fx', 'ring', x, y, { w: w * (0.5 + 0.7 * ((t * 1.4 + luck(seed, 3)) % 1)), a: 0.6 * k * (1 - ((t * 1.4 + luck(seed, 3)) % 1)), tint: c.light, add: true });
      S.s('fx', 'arc5', x, y, { w: w * 0.9, rot: turn + t * 2.4, a: 0.6 * k, tint: c.hot, add: true });
      return S.s('fx', 'soft', x, y, { w, a: 0.35 * k, tint: c.deep, add: true });
    case 'nature':
      S.s('over', VINES[seed % 4], x, y, { w: w * 0.9 * back(clamp(k)), rot: turn, a: clamp(k * 2) });
      return S.s('over', SMOKES[seed % 3], x, y, { w: w * 0.9, a: 0.25 * k, tint: c.smoke, rot: turn });
    default:
      S.s('fx', 'soft', x, y, { w: w * 1.2, a: 0.42 * k, tint: c.deep, add: true });
      S.s('fx', 'spark4', x, y, { w: w * 0.9, rot: turn + t * 2, a: 0.8 * k, tint: c.hot, add: true });
      return S.s('fx', 'hoop1', x, y, { w: w * 0.75, rot: turn - t * 2, a: 0.55 * k, tint: c.spark, add: true });
  }
}

/** Beads of light that run from one to the other. */
export function thread(a: Act, from: Point, to: Point, t: number, tint: number, halo: number) {
  if (t < 0 || t > 0.8) return;
  const side = angle(from, to) + 1.571;
  for (let i = 0; i < 24 * a.S.q; i++) {
    const u = clamp(t / 0.45 - i * 0.026);
    if (u <= 0 || u >= 1) continue;
    const w = Math.sin(u * 3.14) * 16 * Math.sin(t * 9 + i * 0.3);
    const [x, y] = [mix(from.x, to.x, u) + Math.cos(side) * w, mix(from.y, to.y, u) + Math.sin(side) * w];
    a.S.s('fx', 'speck', x, y, { w: 17 * (1 - i / 30), a: 0.3, tint: halo, add: true });
    a.S.s('fx', 'speck', x, y, { w: 7 * (1 - i / 30), a: 0.9, tint, add: true });
  }
}

/** What a power does to someone once it has them: they burn, freeze over, crackle… */
export function flourish(a: Act, h: Hit, power: Power, ang: number) {
  const { S, F, scene } = a;
  const { b: q, t, seed } = h;
  const c = COLOURS[power];
  const life = power === 'fire' ? 1.5 : 1.1;
  if (t < 0 || t > life + 0.4) return;
  const k = clamp(t * 8) * (1 - between(t, life - 0.6, life));
  const [x, y] = [q.x + q.dx, q.y + q.dy];
  const z = Math.max(1, q.r / 30);
  // (many at once: each gets less of it, the area around them is full of it already)
  const few = a.hits.length > 3 || !!scene.area ? 0.5 : 1;
  // (lightning keeps its blue: what is white all over has no shape)
  q.flashColour = power === 'lightning' ? c.deep : c.hot;
  S.light(x, y, mix(230, 130, clamp(t * 3)) * z, c.light, few * (power === 'thunder' ? 0.3 : power === 'radiant' || power === 'fire' ? 0.6 : 1) * (t < 0.12 ? 2.4 : 1.6 * S.flicker(t, seed)) * k);
  switch (power) {
    case 'fire':
      if (t < 0.36) {
        const look = { w: mix(30, 92, out3(t / 0.36)) * z, rot: ang + t, a: 1 - in3(t / 0.36) };
        const name = ['imp5', 'imp1', 'imp3'][Math.min(2, (t * 9) | 0)];
        S.s('fx', name, x, y, { ...look, tint: 0xf08038, own: true });
        S.s('fx', name, x, y, { ...look, w: look.w * 0.7, a: look.a * 0.6 * (1 - t / 0.36), add: true });
      }
      for (let i = 0; i < Math.ceil(3 * few); i++) F.flame(x + (i - 1) * 9 * z, y + (i % 2 ? -7 : 5) * z, 24 * k * z, t, i + 11 + seed, 0.85 * k, ['small3', 'fire15', 'small8', 'fire10', 'fire13', 'fire14']);
      for (let i = 0; i < 3 * few; i++) {
        const u = (t * 0.8 + i / 3) % 1;
        if (t > 0.6) S.s('top', ['smd6', 'smd9', 'smd13'][i], x + 14 * u, y - 34 * u, { w: 26 + 36 * u, a: 0.3 * Math.sin(u * 3.14) * k, rot: u + i });
      }
      F.embers(x, y, 24 * few, t, 0.9, { r: 64 * z, seed });
      if (!scene.area) S.s('decal', 'blastB', q.x, q.y + 2, { w: 52 * z, a: 0.42 * clamp(t * 5), rot: 1 });
      return;
    case 'cold':
      for (let i = 0; i < 7 * few; i++) {
        const an = (i / 7) * 6.28 + seed;
        S.s('over', ICE[(i + seed) % 5], x + Math.cos(an) * q.r * 0.72, y + Math.sin(an) * q.r * 0.72, { w: 25 * z * back(clamp(t * 6 - i * 0.12)), rot: an * 2, a: 1 - between(t, life - 0.35, life), tint: 0xc4e8ff });
      }
      if (t < 0.3) S.s('fx', 'spark4', x, y, { w: 100 * z * out3(t / 0.3), a: 1 - t / 0.3, tint: c.hot, add: true });
      for (let i = 0; i < 3 * few; i++) S.s('top', SMOKES[i], x + (i - 1) * 16 * z, y - 10 * t, { w: (40 + 26 * t) * z, a: 0.34 * k, tint: c.smoke, rot: i + t * 0.4 });
      F.embers(x, y, 22 * few, t, 1, { r: 60 * z, seed, tint: c.spark, halo: c.light, rise: -14 });
      return;
    case 'lightning':
      for (let i = 0; i < 3 * few; i++) matter(a, power, x + (luck(i, seed) - 0.5) * 14, y + (luck(i, seed + 1) - 0.5) * 14, 66 * z, t, i + seed, k);
      F.sparks(x, y, t, ang, seed, 26 * few, c.light);
      F.sparks(x, y, t - 0.25, ang + 2, seed + 1, 16 * few, c.spark);
      if (!S.calm) q.turn += 0.07 * Math.sin(t * 70) * k;
      return;
    case 'thunder':
      for (let i = 0; i < 3; i++) F.wave(x, y, t - i * 0.12, 0.45, 76 * z, c.light, 0.6);
      F.dust(x, y, t, ang, 10 * few, 50 * z, seed, 0.6, c.smoke);
      if (!S.calm) q.turn += 0.06 * Math.sin(t * 60) * k;
      return;
    case 'acid':
    case 'poison':
      for (let i = 0; i < 6 * few; i++) matter(a, power, x + (luck(i, seed) - 0.5) * q.r * 1.4, y + (luck(i, seed + 1) - 0.5) * q.r * 1.2, 34 * z, t, i + seed, k * clamp(t * 7 - i * 0.2));
      F.embers(x, y, 18 * few, t, 0.8, { r: 46 * z, seed, tint: c.spark, halo: c.deep, rise: -20 });
      if (power === 'acid' && !scene.area) S.s('decal', SMOKES[seed % 3], q.x, q.y + 6, { w: 74 * z, a: 0.7 * clamp(t * 5), rot: seed, tint: 0x5c7c1c });
      return;
    case 'necrotic':
      for (let i = 0; i < 5 * few; i++) {
        const an = (i / 5) * 6.28 + t * 2.6;
        matter(a, power, x + Math.cos(an) * q.r * 0.7 * (1 - 0.4 * t), y + Math.sin(an) * q.r * 0.7 * (1 - 0.4 * t), 32 * z, t, i + seed, k);
      }
      // (what is drained goes back to whoever drains it)
      if (a.by && scene.move.act === 'spell' && scene.move.form === 'grasp') thread(a, q, a.by, t - 0.12, c.spark, c.deep);
      return;
    case 'radiant':
      if (t < 0.35) S.s('fx', 'spark12', x, y, { w: 130 * z * out3(t / 0.35), a: 0.6 * (1 - t / 0.35), rot: ang, tint: c.deep, add: true });
      S.s('low', 'circF', q.x, q.y, { w: 96 * z * out3(clamp(t * 4)), rot: t * 0.8, a: 0.6 * k, tint: c.deep, add: true });
      F.rising(x, y, 20 * few, t + 1, k, 40 * z, c.spark, c.deep, 60, seed);
      return;
    case 'psychic':
      for (let i = 0; i < 3; i++) S.s('fx', 'ring', x, y - q.r * 0.2, { w: (24 + 62 * ((t * 1.5 + i / 3) % 1)) * z, sy: 0.8, a: 0.9 * k * (1 - ((t * 1.5 + i / 3) % 1)), tint: c.light, add: true });
      S.s('fx', 'arc1', x, y, { w: 58 * z, rot: t * 7, a: 0.8 * k, tint: c.hot, add: true });
      S.s('fx', 'arc7', x, y, { w: 46 * z, rot: -t * 9, a: 0.8 * k, tint: c.hot, add: true });
      if (!S.calm) q.turn += 0.12 * Math.sin(t * 34) * k;
      return;
    case 'nature':
      for (let i = 0; i < 5 * few; i++) {
        const an = (i / 5) * 6.28 + seed;
        S.s('over', VINES[(i + seed) % 4], x + Math.cos(an) * q.r * 0.6, y + Math.sin(an) * q.r * 0.6, { w: 38 * z * back(clamp(t * 5 - i * 0.15)), rot: an + 1.6, a: 1 - between(t, life - 0.3, life) });
      }
      return;
    default:
      if (t < 0.35) {
        S.s('fx', 'hoop4', x, y, { w: 104 * z * out3(t / 0.35), a: 1 - t / 0.35, rot: ang, tint: c.hot, add: true });
        S.s('fx', 'spark1', x, y, { w: 96 * z, a: 1 - t / 0.35, rot: -ang, tint: c.spark, add: true });
      }
      F.embers(x, y, 30 * few, t, 0.8, { r: 70 * z, seed, tint: c.spark, halo: c.deep, rise: 6 });
  }
}
