// Magic: how it gathers in the caster's hand, how it gets there, what it does where it lands, and
// what it leaves behind. Each power (fire, cold, lightning…) has its own matter; the forms (a
// bolt, a ray, an area…) are the same for all of them, so there is an effect for every spell.

import type { AreaGeometry, Point } from '../../../../shared/geometry.ts';
import { pointInPoly } from '../../../../shared/shapes.ts';
import { back, between, clamp, in3, inOut, luck, mix, out3, out5 } from './stage.ts';
import { COLOURS, angle } from './pieces.ts';
import { FIREBALL, UNIT, type Power, type Spell } from './table.ts';
import { lands, sideOf, type Act, type Hit } from './weapons.ts';

const SMOKES = ['puff12', 'puff16', 'puff14'];
const ICE = ['ice1', 'ice2', 'ice3', 'ice5', 'ice8'];
const VINES = ['vine10', 'vine16', 'vine20', 'vine21'];

/** A lump of the power itself: what a bolt is, what an area is full of. `k`: how much of it is there. */
function matter(a: Act, power: Power, x: number, y: number, w: number, t: number, seed: number, k = 1) {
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

/** A condition that takes hold of someone. */
function afflict(a: Act, h: Hit) {
  const { S, F } = a;
  const { b: q, t, seed, strike } = h;
  const what = strike.condition;
  if (!what || t < 0.1 || t > 1.7) return;
  const k = clamp((t - 0.1) * 6) * (1 - between(t, 1.2, 1.7));
  const [x, y, z] = [q.x + q.dx, q.y + q.dy, Math.max(1, q.r / 30)];
  if (what === 'prone') {
    q.turn += 0.5 * out3(clamp((t - 0.1) * 5)) * (1 - between(t, 1.3, 1.7));
    F.dust(x, y + 8, t - 0.2, 1.6, 8, 32 * z, seed, 0.5);
  } else if (what === 'restrained' || what === 'grappled') {
    if (a.scene.move.act === 'spell' && a.scene.move.look === 'web') S.s('over', 'web2', x, y, { w: q.r * 2.7 * back(clamp((t - 0.1) * 5)), a: 0.95 * k, rot: seed });
    else if (a.scene.move.act !== 'spell' || a.scene.move.power === 'nature') for (let i = 0; i < 4; i++) S.s('over', VINES[i], x + Math.cos(i * 1.57 + seed) * q.r * 0.55, y + Math.sin(i * 1.57 + seed) * q.r * 0.55, { w: 40 * z * back(clamp((t - 0.1) * 5 - i * 0.2)), rot: i * 1.57 + seed + 1.6, a: k });
    else S.s('fx', 'hoop4', x, y, { w: q.r * 2.5 * (1.4 - 0.4 * out3(clamp(t * 3))), rot: t, a: k, tint: COLOURS.force.spark, add: true });
  } else if (what === 'paralyzed' || what === 'stunned' || what === 'petrified') {
    const c = what === 'stunned' ? COLOURS.psychic : what === 'petrified' ? COLOURS.thunder : COLOURS.arcane;
    for (let i = 0; i < 3; i++) S.s('fx', 'ring', x, y + (i - 1) * q.r * 0.55, { w: q.r * 2.1 * (1.5 - 0.5 * out3(clamp((t - 0.1) * 4 - i * 0.3))), sy: 0.36, a: 0.95 * k, tint: c.hot, add: true });
    S.glow(x, y, q.r * 1.5, c.light, 0.35 * k);
  } else if (what === 'unconscious' || what === 'incapacitated' || what === 'charmed') {
    const c = what === 'charmed' ? COLOURS.psychic : COLOURS.arcane;
    for (let i = 0; i < 4; i++) {
      const an = t * 3.4 + i * 1.57;
      S.s('fx', 'spark12', x + Math.cos(an) * q.r * 0.8, y - q.r * 0.5 + Math.sin(an) * q.r * 0.3, { w: 22 * z, rot: an, a: k, tint: c.hot, add: true });
    }
    F.rising(x, y, 12, t + 1, k, 30 * z, c.spark, c.deep, 40, seed);
  } else {
    // (frightened, blinded, poisoned, deafened: a shade that settles on them)
    const tint = what === 'poisoned' ? COLOURS.poison.smoke : 0x2a2130;
    for (let i = 0; i < 4; i++) S.s('over', SMOKES[i % 3], x + Math.cos(i * 1.57 + t * 2) * q.r * 0.35, y - q.r * 0.25 + Math.sin(i * 1.57 + t * 2) * q.r * 0.3, { w: 42 * z, rot: i + t, a: 0.6 * k, tint });
    if (what === 'frightened' && !S.calm) q.dx += Math.sin(t * 60) * 1.6 * k;
  }
}

/** Beads of light that run from one to the other. */
function thread(a: Act, from: Point, to: Point, t: number, tint: number, halo: number) {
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

/** The power gathers in the caster's hand. Where the hand is (null: a caster this screen doesn't see). */
function gather(a: Act, power: Power, ang: number, ready: number, big = 1): Point | null {
  const { S, F, t, by: p } = a;
  if (!p) return null;
  const c = COLOURS[power];
  const at = { x: p.x + Math.cos(ang) * p.r * 0.87, y: p.y + Math.sin(ang) * p.r * 0.87 };
  F.face(p, ang, out3(clamp(t / 0.14)) * (1 - inOut(between(t, ready + 0.2, ready + 0.55))));
  const recoil = t > ready ? Math.exp(-(t - ready) * 9) : 0;
  F.move(p, ang, -7 * recoil);
  const k = out3(clamp(t / ready)) * (1 - between(t, ready, ready + 0.35));
  S.s('low', power === 'radiant' || power === 'nature' ? 'circA' : power === 'necrotic' || power === 'fire' ? 'circG' : 'circB', p.x, p.y, { w: (84 + 30 * big) * (p.r / 30) * out3(clamp(t / ready)), rot: t * 1.2, a: 0.62 * k, tint: c.light, add: true });
  if (t < ready) {
    matter(a, power === 'nature' ? 'arcane' : power, at.x, at.y, (9 + 19 * k) * big, t, 6, k);
    S.glow(at.x, at.y, 34 * k * big, c.light, 0.5);
    F.gather(at.x, at.y, 22 * big, t, k, 30 * big, c.spark, 3.6);
    S.light(at.x, at.y, (70 + 100 * k) * big, c.light, 1.5 * k * (0.85 + 0.3 * S.flicker(t, 1)));
  }
  return at;
}

function bolt(a: Act, m: Spell) {
  const { S, F, t } = a;
  const h = a.hits[0];
  if (!h) return;
  const ang = sideOf(a, h);
  const q = h.b;
  const c = COLOURS[m.power];
  const charge = 0.42;
  const from = gather(a, m.power, ang, charge);
  if (from && t >= charge && h.t < 0) {
    const u = clamp((t - charge) / Math.max(0.03, a.land - charge));
    const [x, y] = [mix(from.x, q.x, u), mix(from.y, q.y, u)];
    const gone = Math.hypot(x - from.x, y - from.y);
    if (m.power === 'fire') {
      S.s('fx', 'cone', x + Math.cos(ang) * 6, y + Math.sin(ang) * 6, { w: 24, sy: 1.3, rot: ang - 1.571, ay: 0.12, a: 0.95, add: true });
      F.flame(x, y, 32, t, 5, 1, ['solo4', 'solo12', 'imp2', 'imp5']);
    } else {
      matter(a, m.power, x, y, 34, t, 4);
      S.s('fx', 'soft', x, y, { w: 100, sy: 0.24, ax: 0.8, rot: ang, a: 0.9, tint: c.light, add: true });
      S.s('fx', 'soft', x, y, { w: 26, a: 1, tint: c.hot, add: true });
    }
    S.glow(x, y, 48, c.light, 0.45);
    for (let i = 1; i < 18; i++) {
      const u2 = i / 18;
      const d = u2 * 160;
      if (d > gone) break;
      const j = S.step(t, 30);
      S.s('fx', 'speck', x - Math.cos(ang) * d + (luck(i, j) - 0.5) * 14, y - Math.sin(ang) * d + (luck(i + 40, j) - 0.5) * 14, { w: 4.6 * (1 - u2 * 0.6), a: 1 - u2, tint: c.spark, add: true });
    }
    S.light(x, y, 200, c.light, 2);
  }
  arrives(a, h, m.power, ang);
}

/** What magic does to the one it was for: past them, off their Shield, or all of it. */
function arrives(a: Act, h: Hit, power: Power, ang: number, force = 1) {
  lands(a, h, ang, { force, amount: power === 'force' || power === 'cold' ? 0.4 : 0, colour: COLOURS[power][power === 'lightning' ? 'light' : 'hot'] });
  const s = h.strike;
  if (s.result === 'miss') {
    if (!s.guard && h.t > 0 && h.t < 0.5) {
      // (it goes on past them, and comes to nothing)
      const d = 60 * out3(h.t / 0.5);
      matter(a, power, h.b.x + Math.cos(ang) * (30 + d), h.b.y + Math.sin(ang) * (30 + d), 30, a.t, 4, 1 - h.t / 0.5);
      a.F.embers(h.b.x + Math.cos(ang) * 50, h.b.y + Math.sin(ang) * 50, 14, h.t, 0.5, { r: 40, dir: ang, tint: COLOURS[power].spark, halo: COLOURS[power].deep });
    }
    return;
  }
  if (s.result === 'saved' && !s.damage) resists(a, h);
  else {
    flourish(a, h, power, ang);
    afflict(a, h);
  }
}
/** It runs off them. */
function resists(a: Act, h: Hit) {
  const c = COLOURS.arcane;
  a.F.wave(h.b.x, h.b.y, h.t, 0.5, h.b.r * 1.8, c.hot, 0.8);
  if (h.t > 0 && h.t < 0.4) a.S.s('fx', 'hoop1', h.b.x, h.b.y, { w: h.b.r * 2.3, a: 1 - h.t / 0.4, rot: h.seed, tint: c.spark, add: true });
}

function ray(a: Act, m: Spell) {
  const { S, t } = a;
  const c = COLOURS[m.power];
  a.hits.forEach((h, n) => {
    const ang = sideOf(a, h);
    const from = n ? (a.by ? { x: a.hits[0].b.x, y: a.hits[0].b.y } : null) : gather(a, m.power, ang, 0.42);
    const k = h.t < 0 ? 0 : 1 - between(h.t, 0.22, 0.42);
    if (from && h.t > -0.04 && k > 0) {
      const miss = h.strike.result === 'miss';
      const side = miss ? (h.seed % 2 ? 1 : -1) * h.b.r * 0.9 : 0;
      const to = { x: h.b.x + Math.cos(ang + 1.571) * side + (miss ? Math.cos(ang) * 60 : 0), y: h.b.y + Math.sin(ang + 1.571) * side + (miss ? Math.sin(ang) * 60 : 0) };
      const g = angle(from, to);
      const D = Math.hypot(to.x - from.x, to.y - from.y);
      const [mx, my] = [(from.x + to.x) / 2, (from.y + to.y) / 2];
      // A hot core in a wide glow, with the power's own thread wound round it.
      for (const [wide, al, tint] of [[34, 0.4, c.deep], [15, 0.8, c.light], [5, 1, 0xffffff]]) S.s('fx', 'soft', mx, my, { w: D * 1.25, sy: wide / D / 1.25, rot: g, a: al * k, tint, add: true });
      const step = S.step(t, 20);
      const n2 = Math.max(1, Math.round(D / 200));
      for (let j = 0; j < 2; j++)
        for (let i = 0; i < n2; i++) {
          const u = (i + 0.5) / n2;
          S.s('fx', ['bolt1', 'bolt2', 'bolt3'][(step + j + i) % 3], mix(from.x, to.x, u), mix(from.y, to.y, u), { w: (D / n2) * 1.03, sy: (m.power === 'lightning' ? 1.5 : 0.8) * ((step + i + j) % 2 ? 1 : -1), rot: g, a: (j ? 0.6 : 1) * k, tint: c.hot, add: true });
        }
      for (let i = 0; i < D / 9; i++) {
        const u = (luck(i, 3) + t * 1.8) % 1;
        S.s('fx', 'speck', mix(from.x, to.x, u) + (luck(i, 4) - 0.5) * 24, mix(from.y, to.y, u) + (luck(i, 5) - 0.5) * 24, { w: 4, a: k * (1 - u * 0.4), tint: c.spark, add: true });
      }
      for (const u of [0.1, 0.5, 0.9]) S.light(mix(from.x, to.x, u), mix(from.y, to.y, u), 130 + D * 0.15, c.light, 1.2 * k);
      if (m.power === 'cold') for (let i = 0; i < D / 26; i++) S.s('over', ICE[i % 5], mix(from.x, to.x, luck(i, 8)), mix(from.y, to.y, luck(i, 8)) + (luck(i, 9) - 0.5) * 20, { w: 9 + 8 * luck(i, 10), rot: i * 2, a: k, tint: 0xc4e8ff });
    }
    arrives(a, h, m.power, ang);
  });
}

function darts(a: Act, m: Spell) {
  const { S, F, t } = a;
  const c = COLOURS[m.power];
  const first = a.hits[0];
  if (!first) return;
  const main = sideOf(a, first);
  const from = gather(a, m.power, main, 0.38);
  let i = 0;
  for (const h of a.hits) {
    const ang = sideOf(a, h);
    const n = Math.min(12, h.strike.darts ?? 3);
    for (let j = 0; j < n; j++, i++) {
      // Each on its own curve, one after another.
      const late = j * 0.09;
      const u = clamp((t - 0.38 - late) / 0.34);
      const bend = (((i % 2 ? 1 : -1) * (1 + (i % 3))) / 3) * 70;
      const spot = (v: number): Point => {
        const f = from ?? { x: h.b.x - Math.cos(ang) * 120, y: h.b.y - Math.sin(ang) * 120 };
        const o = Math.sin(v * 3.14) * bend * (1 - v * 0.3);
        const e = v * v * 0.4 + v * 0.6;
        return { x: mix(f.x, h.b.x, e) + Math.cos(ang + 1.571) * o, y: mix(f.y, h.b.y, e) + Math.sin(ang + 1.571) * o };
      };
      if (u > 0 && u < 1 && from) {
        const p = spot(u);
        const g = angle(spot(Math.max(0, u - 0.05)), p);
        for (let k = 1; k < 12; k++) {
          const v = u - k * 0.028;
          if (v < 0) break;
          const b = spot(v);
          S.s('fx', 'speck', b.x, b.y, { w: 15 * (1 - k / 13), a: 0.55 * (1 - k / 12), tint: c.light, add: true });
        }
        S.s('fx', 'soft', p.x, p.y, { w: 50, sy: 0.3, rot: g, a: 1, tint: c.light, add: true });
        S.s('fx', 'soft', p.x, p.y, { w: 26, sy: 0.4, rot: g, a: 1, tint: 0xffffff, add: true });
        S.s('fx', 'spark12', p.x, p.y, { w: 34, rot: t * 9 + i, a: 0.8, tint: c.hot, add: true });
        if (i < 5) S.light(p.x, p.y, 130, c.light, 1);
      }
      const hit = t - 0.38 - late - 0.34;
      if (!h.strike.guard && hit > 0 && hit < 0.4) {
        const [x, y] = [h.b.x + (luck(i, 21) - 0.5) * h.b.r, h.b.y + (luck(i, 22) - 0.5) * h.b.r];
        F.sparks(x, y, hit, ang, i, 14, c.spark);
        F.wave(x, y, hit, 0.3, 40, c.hot, 0.9);
        F.impact(x, y, hit, c.hot, 34);
        F.hit(h.b, ang, hit, 0.35, c.hot);
      }
    }
    if (h.strike.guard) F.ward(h.b, ang, h.t + 0.25, h.t);
    else arrives(a, h, m.power, ang, 0.6);
  }
}

/** By hand: the caster reaches out, and the power jumps over. */
function grasp(a: Act, m: Spell) {
  const { S, F, t, by: p } = a;
  const h = a.hits[0];
  if (!h) return;
  const ang = sideOf(a, h);
  const at = gather(a, m.power, ang, 0.34);
  if (p && at) {
    const D = Math.hypot(h.b.x - p.x, h.b.y - p.y);
    const near = D < p.r + h.b.r + 50;
    if (near) F.move(p, ang, Math.max(14, D - p.r - h.b.r * 0.8) * out3(between(t, 0.32, a.land)) * (1 - inOut(between(t, a.land + 0.2, a.land + 0.55))));
    const k = between(t, 0.3, a.land) * (1 - between(h.t, 0.25, 0.4));
    if (k > 0) {
      const [fx, fy] = [at.x + p.dx, at.y + p.dy];
      const far = Math.hypot(h.b.x - fx, h.b.y - fy);
      const c = COLOURS[m.power];
      for (let i = 0; i < 2; i++) S.s('fx', ['bolt1', 'bolt2', 'bolt3'][(S.step(t, 18) + i) % 3], (fx + h.b.x) / 2, (fy + h.b.y) / 2, { w: Math.max(40, far * 1.1), sy: i ? 1.6 : -1.6, rot: angle({ x: fx, y: fy }, h.b), a: (i ? 0.5 : 0.9) * k, tint: i ? c.deep : c.light, add: true });
      S.glow(fx, fy, 30, c.light, 0.8 * k);
    }
  }
  arrives(a, h, m.power, ang);
}

/** Out of the sky: a column of light, a bolt of lightning. */
function strikeDown(a: Act, m: Spell) {
  const { S, F, t } = a;
  const c = COLOURS[m.power];
  a.hits.forEach((h, n) => {
    const ang = sideOf(a, h);
    if (!n) gather(a, m.power, ang, 0.4);
    const { x, y, r } = h.b;
    const z = Math.max(1, r / 30);
    const warn = clamp((h.t + 0.35) / 0.35) * (m.power === 'radiant' ? 1 - 0.75 * between(h.t, 0, 0.12) : 1) * (1 - between(h.t, 0.5, 0.9));
    if (warn > 0) S.s('low', 'circB', x, y, { w: 116 * z * out3(warn), rot: t * 2, a: 0.6 * warn, tint: c.deep, add: true });
    if (h.t > -0.05 && h.t < 0.75) {
      const k = 1 - between(h.t, m.power === 'lightning' ? 0.12 : 0.3, 0.75);
      const wide = m.power === 'lightning' ? 0.6 : out3(clamp((h.t + 0.05) / 0.12));
      // (light that comes from above: it stands over them, leaning away to the top left)
      const holy = m.power === 'radiant';
      const first = 1 - between(h.t, 0.04, 0.22);
      for (const [w, al, tint] of holy ? [[120, 0.3, 0xc86a14], [46, 0.16 + 0.5 * first, 0xff9c2c], [13, 0.25 + 0.75 * first, 0xffe8b0]] : [[70, 0.5, c.deep], [40, 0.8, c.light], [15, 1, 0xffffff]]) S.s('fx', 'soft', x, y + 10, { w: 420, sy: (w * wide * z) / 420, ax: 0.5, rot: -1.75, a: al * k * (S.calm ? 0.6 : 1), tint, add: true });
      // (single shafts that come and go in it, and motes that fall with them)
      if (holy)
        for (let i = 0; i < 6; i++) {
          const [side, u] = [(luck(i, 21) - 0.5) * 84 * z, clamp((h.t + 0.05) / (0.3 + 0.4 * luck(i, 22)))];
          S.s('fx', 'soft', x + side, y + 6 + side * 0.18, { w: 330, sy: 0.012 + 0.014 * luck(i, 23), rot: -1.75, a: 0.45 * Math.sin(u * 3.14), tint: i % 2 ? 0xffa030 : 0xffe8b0, add: true });
          S.s('fx', 'spark12', x + side + 26 * (1 - u), y - 130 * (1 - u) + 14, { w: 22, rot: u * 4, a: Math.sin(u * 3.14), tint: 0xffe8b0, add: true });
        }
      if (m.power === 'lightning') {
        const j = S.step(t, 18);
        S.s('fx', 'fork2', x, y, { w: 150 * z, ay: 0.98, rot: (luck(j, 1) - 0.5) * 0.5, sx: j % 2 ? 1 : -1, sy: 1.5, a: k, tint: c.hot, add: true });
        S.s('fx', 'fork2', x, y, { w: 110 * z, ay: 0.98, rot: (luck(j, 2) - 0.5) * 0.7, sy: 1.8, a: k, tint: 0xffffff, add: true });
        S.s('decal', 'blastB', x, y, { w: 60 * z, a: 0.5 * clamp(h.t * 6) });
      }
      S.light(x, y, 225 * z, holy ? 0xffa838 : c.light, (holy ? 0.6 + 0.5 * first : 1.6) * k);
      F.wave(x, y, h.t, 0.45, 80 * z, c.hot, 0.7);
    }
    arrives(a, h, m.power, ang);
  });
}

/** It wells up where they stand (Blight, Hellish Rebuke, Heat Metal). */
function well(a: Act, m: Spell) {
  const { S, F, t } = a;
  const c = COLOURS[m.power];
  a.hits.forEach((h, n) => {
    const ang = sideOf(a, h);
    if (!n && a.by && a.by !== h.b) {
      const at = gather(a, m.power, ang, 0.36);
      if (at) thread(a, at, h.b, t - 0.2, c.spark, c.deep);
    }
    const k = clamp((h.t + 0.3) / 0.3) * (1 - between(h.t, 0.5, 1));
    if (k > 0) {
      S.s('low', m.power === 'necrotic' || m.power === 'fire' ? 'circG' : 'circB', h.b.x, h.b.y, { w: h.b.r * 3.6 * out3(k), rot: -t * 1.6, a: 0.7 * k, tint: c.light, add: true });
      F.gather(h.b.x, h.b.y, h.t < 0 ? 26 : 0, t, k, h.b.r * 2, c.spark);
    }
    arrives(a, h, m.power, ang);
  });
}

function mind(a: Act, m: Spell) {
  const { S, t, by: p } = a;
  const c = COLOURS[m.power];
  for (const h of a.hits) {
    const ang = sideOf(a, h);
    if (p && h === a.hits[0]) {
      gather(a, m.power, ang, 0.32);
      const D = Math.hypot(h.b.x - p.x, h.b.y - p.y);
      // Rings that travel across, growing.
      for (let i = 0; i < 6; i++) {
        const u = clamp((t - 0.16 - i * 0.07) / 0.34);
        if (u <= 0 || u >= 1) continue;
        const d = mix(p.r, D, u);
        S.s('fx', 'ring', p.x + Math.cos(ang) * d, p.y + Math.sin(ang) * d, { w: 26 + 46 * u, sx: 0.4, rot: ang, a: 0.95 * Math.sin(u * 3.14), tint: i % 2 ? c.hot : c.light, add: true });
      }
    }
    arrives(a, h, m.power, ang, 0.7);
  }
}

// ---- areas

/** Places all over an area, each with how far along the burst reaches it (0 to 1). */
function spread(g: AreaGeometry, centre: Point, n: number, seed: number): { x: number; y: number; far: number }[] {
  const out: { x: number; y: number; far: number }[] = [];
  if (g.kind === 'circle') {
    for (let i = 0; i < n; i++) {
      const [an, d] = [(i * 2.399963 + luck(i, seed) * 0.6) % 6.283, Math.sqrt((i + 0.5) / n) * 0.94];
      out.push({ x: (g.cx + Math.cos(an) * d * g.r) * UNIT, y: (g.cy + Math.sin(an) * d * g.r) * UNIT, far: d });
    }
    return out;
  }
  const xs = g.points.map((p) => p.x);
  const ys = g.points.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const most = Math.max(...g.points.map((p) => Math.hypot(p.x - centre.x, p.y - centre.y))) || 1;
  for (let i = 0; i < n * 5 && out.length < n; i++) {
    const [x, y] = [mix(x0, x1, luck(i, seed + 1)), mix(y0, y1, luck(i, seed + 2))];
    if (pointInPoly({ x, y }, g.points)) out.push({ x: x * UNIT, y: y * UNIT, far: Math.hypot(x - centre.x, y - centre.y) / most });
  }
  return out;
}

/** What a burst fills: its shape, where it starts, how far it reaches. */
interface Field {
  g: AreaGeometry;
  /** Where it comes from: the middle of a ball, the caster's hand for a cone. */
  X: number;
  Y: number;
  R: number;
  ang: number;
  kind: 'round' | 'cone' | 'line' | 'square';
}
export function fieldOf(a: Act): Field | null {
  const area = a.scene.area;
  if (!area) return null;
  const { g } = area;
  const ang = angle(area.origin, area.target);
  if (g.kind === 'circle') return { g, X: g.cx * UNIT, Y: g.cy * UNIT, R: g.r * UNIT, ang, kind: 'round' };
  const from = area.shape === 'cone' || area.shape === 'line';
  const mid = { x: g.points.reduce((s, p) => s + p.x, 0) / g.points.length, y: g.points.reduce((s, p) => s + p.y, 0) / g.points.length };
  const c = from ? area.origin : mid;
  const R = Math.max(...g.points.map((p) => Math.hypot(p.x - c.x, p.y - c.y)));
  return { g, X: c.x * UNIT, Y: c.y * UNIT, R: R * UNIT, ang, kind: area.shape === 'cone' ? 'cone' : area.shape === 'line' ? 'line' : 'square' };
}

function burst(a: Act, m: Spell) {
  const { S, F, t, scene, by: p } = a;
  const f = fieldOf(a);
  // Only what it does to these: an area that burst before, or one from someone unseen.
  if (!f || scene.late) {
    for (const h of a.hits) arrives(a, h, m.power, luck(h.seed, 5) * 6.28, 0.8);
    return;
  }
  const big = m.look === 'fireball' && m.power === 'fire';
  const c = COLOURS[m.power];
  const ang = p ? (f.kind === 'round' ? angle(p, { x: f.X, y: f.Y }) : f.ang) : 0;
  const self = p && f.kind === 'square' && Math.hypot(p.x - f.X, p.y - f.Y) < 40;
  const from = gather(a, m.power, self ? p.look : ang, big ? FIREBALL.charge : 0.4, big ? 1.35 : 1);
  if (big && p && from) thrown(a, f, from);
  const b = t - a.land;
  if (b >= 0) {
    // (nothing of it goes round a corner)
    S.clip = S.reach(f.X, f.Y, f.R * (f.kind === 'round' ? 1.02 : 1.1));
    if (m.look && !big) looks(a, m, f, b);
    else if (m.power === 'fire' && f.kind === 'round') fireball(a, f, b);
    else fill(a, m.power, f, b);
    S.clip = null;
  }
  for (const h of a.hits) {
    const qa = angle({ x: f.X, y: f.Y }, h.b);
    if (h.t < 0) continue;
    if (h.strike.result === 'saved' && !h.strike.damage) {
      resists(a, h);
      continue;
    }
    if (h.strike.damage > 0 || h.strike.fell) {
      F.hit(h.b, qa, h.t, 1.3 * Math.min(1, 30 / h.b.r + 0.15), c.hot);
      if (h.strike.fell) {
        const burnt = m.power === 'fire' || m.power === 'lightning';
        F.die(h.b, qa, h.t - 0.04, h.seed, burnt);
        if (burnt) smoulder(a, h);
        else if (h.b.bleeds) F.puddle(h.b, qa, h.t, h.seed);
      }
      if (m.power !== 'fire' || !h.strike.fell) flourish(a, h, m.power, qa);
    }
    afflict(a, h);
  }
}

/** Who burnt goes on smoking for a while. */
function smoulder(a: Act, h: Hit) {
  const { S, F } = a;
  const s = 1 - 0.5 * between(h.t, 2.2, 3.6) - 0.5 * between(h.t, 5, 7);
  if (s <= 0) return;
  const [x, y] = [h.b.x + h.b.dx, h.b.y + h.b.dy];
  F.flame(x, y, 26 * s * (h.b.r / 30), h.t, h.seed, 0.8 * s, ['small3', 'fire15', 'fire10', 'fire14']);
  const u = (h.t * 0.5) % 1;
  S.s('top', 'smd6', x + 12 * u, y - 40 * u, { w: 26 + 40 * u, a: 0.4 * Math.sin(u * 3.14) * s });
}

/** The ball of fire on its way, over everyone's heads. */
function thrown(a: Act, f: Field, from: Point) {
  const { S, F, t } = a;
  const { charge, fly } = FIREBALL;
  if (t < charge || t >= charge + fly) return;
  const spot = (u: number) => {
    const e = u * u * 0.35 + u * 0.65;
    return { x: mix(from.x, f.X, e), y: mix(from.y, f.Y, e), up: Math.sin(u * 3.14) * 46 };
  };
  const u = (t - charge) / fly;
  const o = spot(u);
  const s = 1 + 0.35 * Math.sin(u * 3.14);
  for (let i = 1; i < 9; i++) {
    const v = u - i * 0.032;
    if (v < 0) break;
    const g = spot(v);
    F.flame(g.x, g.y - g.up, 34 * s * (1 - i / 10), t, 20 + i, 0.55 * (1 - i / 9), ['fire15', 'fire10', 'imp5', 'fire14']);
  }
  F.flame(o.x, o.y - o.up, 50 * s, t, 6, 1, ['imp1', 'imp5', 'imp2']);
  S.glow(o.x, o.y - o.up, 95, 0xff8a2a, 0.45);
  S.s('shadow', 'soft', o.x, o.y + 6, { w: 50, a: 0.3, tint: 0 });
  F.embers(o.x, o.y - o.up, 16, (t * 2) % 1, 1, { r: 44, seed: (t * 2) | 0 });
  S.light(o.x, o.y, 330, 0xff8f36, 2.2 * (0.9 + 0.2 * S.flicker(t, 3)));
}

/** A ball of fire: a flash, then it grows, rolls and tears open; flames, embers and smoke; scorched ground. */
function fireball(a: Act, f: Field, b: number) {
  const { S, F, t } = a;
  const { X, Y, R } = f;
  const sc = clamp(b / 0.25);
  S.wide('decal', 'blastA', X, Y, { w: R * 2.05, a: 0.78 * sc, rot: 0.4 });
  S.wide('decal', 'blastD', X + 8, Y - 4, { w: R * 1.45, a: 0.62 * sc, rot: 2 });
  S.wide('decal', 'smd19', X, Y, { w: R * 2, a: 0.55 * sc, rot: 1 });
  if (b < 0.12) S.flash(X, Y, R * 1.4, 0xffd890, 0.85 * (1 - b / 0.12));
  const g = out5(clamp(b / 0.34));
  if (b < 1.1) {
    // (painted fire over soot, not light upon light: it stays dark orange inside, with holes and edges)
    const k = 1 - between(b, 0.45, 1.1);
    S.wide('fx', 'smd19', X, Y, { w: R * 2.1 * g, rot: 1 - 0.3 * b, a: 0.85 * k, tint: 0x5a2410, own: true });
    S.wide('fx', 'sph20', X, Y, { w: R * 2 * g, rot: 0.5 * b, a: 0.9 * k, tint: 0xf07028, own: true });
    S.wide('fx', 'area7', X, Y, { w: R * 1.75 * g, rot: -1.1 * b, a: 0.8 * k, tint: 0xff9a4c, own: true });
    S.wide('fx', 'imp7', X, Y, { w: R * 1.5 * g, rot: 2 + 0.9 * b, a: 0.75 * k, tint: 0xffb468, own: true });
    // (soot that rolls inside it)
    for (let i = 0; i < 9; i++) {
      const [an, r] = [luck(i, 81) * 6.28 + b * (i % 2 ? 0.8 : -0.8), R * (0.2 + 0.62 * luck(i, 82)) * g];
      S.s('fx', ['smd6', 'smd9', 'smd13'][i % 3], X + Math.cos(an) * r, Y + Math.sin(an) * r, { w: R * (0.4 + 0.35 * luck(i, 83)) * (0.7 + 0.5 * b), rot: an + b * 1.5, a: 0.75 * k * clamp(b * 6), tint: 0x6a3418, own: true });
    }
    S.wide('fx', 'imp6', X, Y, { w: R * 1.15 * out3(clamp(b / 0.5)), rot: 4 - 0.8 * b, a: 0.55 * clamp(1 - b * 2.4), tint: 0xffa850, add: true });
  }
  if (b < 0.6) {
    const k = out3(b / 0.6);
    S.wide('fx', 'ring15', X, Y, { w: R * 2 * mix(0.4, 1.02, k), rot: b, a: 0.8 * (1 - k), add: true });
    S.wide('over', 'puff16', X, Y, { w: R * 2 * k, a: 0.25 * (1 - k), tint: 0xd8b890 });
  }
  for (let i = 0; i < 9; i++) {
    const [an, r] = [luck(i, 61) * 6.28, R * 0.7 * Math.sqrt(luck(i, 62))];
    const k = between(b, 0.5, 0.9) * (1 - between(b, 6.5, 8.8));
    S.s('fx', ['fire2', 'fire5', 'fire7', 'fire8'][i % 4], X + Math.cos(an) * r, Y + Math.sin(an) * r, { w: 15 + 13 * luck(i, 63), rot: luck(i, 64) * 6, a: 0.8 * k * (0.7 + 0.5 * S.flicker(t, i)), add: true });
    S.s('fx', 'soft', X + Math.cos(an) * r, Y + Math.sin(an) * r, { w: 40, tint: 0xff6a18, add: true, a: 0.42 * k * S.flicker(t, i) });
  }
  // Flames lick on inside the circle, fewer and fewer.
  for (let i = 0; i < 24 * (0.4 + 0.6 * S.q); i++) {
    const [an, r] = [luck(i, 1) * 6.28, R * 0.86 * Math.sqrt(luck(i, 2))];
    const life = i % 5 === 2 ? 5 + luck(i, 6) * 3.4 : 1.1 + 3.6 * luck(i, 3) ** 2;
    const k = 1 - between(b, life * 0.55, life);
    if (b < 0.14 + (r / R) * 0.14 || k <= 0) continue;
    F.flame(X + Math.cos(an) * r, Y + Math.sin(an) * r * 0.95, (26 + 30 * luck(i, 4)) * (0.4 + 0.6 * k), t, i + 40, (0.45 + 0.5 * between(b, 0.6, 1.4)) * k, i % 3 ? undefined : ['fire43', 'fire45', 'fire46', 'fire47']);
  }
  F.embers(X, Y, 90, b, 1.7, { r: R * 1.35, rise: 60, seed: 9, size: 4.2 });
  F.embers(X, Y, 60, b - 0.5, 3.4, { r: R * 0.95, rise: 120, seed: 19, spread: 1.6, size: 3.2 });
  if (b > 3 && b < 7) F.embers(X, Y, 26, (b - 3) % 2.6, 2.6, { r: R * 0.8, rise: 70, seed: 29, spread: 1.2, size: 2.8 });
  smoke(a, X, Y, R, b - 0.3, 22, 95);
  S.light(X, Y, R * (b < 0.2 ? 3.2 : 2.3), b < 0.12 ? 0xffb060 : 0xff7a2c, (b < 0.08 ? 2.4 : mix(1.35, 0.9, out3(clamp(b / 0.9)))) * (1 - 0.72 * between(b, 2.2, 4.4)) * (1 - between(b, 7, 9)) * (0.86 + 0.28 * S.flicker(t, 4)));
}

/** Smoke that rolls up and away. */
function smoke(a: Act, X: number, Y: number, R: number, b: number, n: number, high: number, tint = [0xa89a8c, 0x6e645c]) {
  for (let i = 0; i < n * (0.4 + 0.6 * a.S.q); i++) {
    const u = (b - luck(i, 3) * 1.6) / (2.6 + 2 * luck(i, 4));
    if (u <= 0 || u >= 1) continue;
    const [an, r] = [luck(i, 1) * 6.28, R * 0.75 * Math.sqrt(luck(i, 2))];
    a.S.s('top', ['puff12', 'smd9', 'puff16', 'smd6', 'puff14'][i % 5], X + Math.cos(an) * r + 70 * u, Y + Math.sin(an) * r - high * u, { tint: tint[i % 2], w: Math.min(R, 260) * (0.35 + 0.75 * u), a: 0.8 * Math.sin(Math.min(1, u * 2.2) * 1.571) * (1 - u), rot: an + u * 0.8 });
  }
}

/** Any power in any shape: a front that runs out from where it starts, and what it leaves for a while. */
function fill(a: Act, power: Power, f: Field, b: number) {
  const { S, F, t } = a;
  const { X, Y, R, ang } = f;
  const c = COLOURS[power];
  const speed = f.kind === 'cone' || f.kind === 'line' ? 0.42 : 0.3;
  const run = b / speed;
  const over = 1 - between(b, 0.5, 1.1);
  // The whole of it, at once and big.
  if (f.kind === 'cone' && b < 0.9) {
    const g = out3(clamp(run));
    const name = power === 'fire' ? 'cone30' : 'zapcone';
    const wide = 2 * 0.5 * R * 1.08; // (as wide at its end as it is long)
    const tex = S.pics.get(name);
    const sy = (wide / R) * (tex.width / tex.height);
    for (const [k, turn] of [[1, 0], [0.86, 0.05], [0.7, -0.06]]) {
      const w = R * g * k;
      if (power === 'fire') {
        // (dark at its edges, bright only in the middle and only as it comes)
        const look = { w, ax: 0.02, sy: sy * (turn < 0 ? -1 : 1), rot: ang + turn };
        S.s('fx', name, X, Y, { ...look, a: 0.8 * over, tint: k === 1 ? 0xc8501c : k > 0.8 ? 0xf07a30 : 0xffa858, own: true });
        if (k < 0.8) S.s('fx', name, X, Y, { ...look, a: 0.5 * over * (1 - between(b, 0.1, 0.45)), tint: 0xffa050, add: true });
      } else if (power === 'lightning') S.s('fx', name, X, Y, { w, ax: 0.02, sy: sy * (turn < 0 ? -1 : 1), rot: ang + turn, a: 0.9 * over, tint: c.hot, add: true });
      else if (k === 1) S.s('fx', name, X, Y, { w, ax: 0.02, sy, rot: ang, a: 0.35 * over, tint: c.light, add: true });
    }
  } else if (f.kind === 'line' && b < 0.8) {
    const D = R * out3(clamp(run));
    const [mx, my] = [X + (Math.cos(ang) * D) / 2, Y + (Math.sin(ang) * D) / 2];
    // (as many as it has at its full length: lights that change places would flicker)
    const n = Math.max(1, Math.round(R / 220));
    // (what runs or drifts comes in gushes, no beam)
    const gush = power === 'acid' || power === 'poison' || power === 'necrotic' || power === 'cold';
    for (const [w, al, tint] of gush ? [[90, 0.35, c.deep]] : [[70, 0.45, c.deep], [34, 0.85, c.light], [11, 1, 0xffffff]]) S.s('fx', 'soft', mx, my, { w: D * 1.2, sy: w / Math.max(1, D) / 1.2, rot: ang, a: al * over, tint, add: true });
    const step = S.step(t, 20);
    if (gush)
      for (let i = 0; i < (R / 11) * S.q; i++) {
        const u = (luck(i, 51) + b * 2.2) % 1;
        if (u * R > D) continue;
        const off = (luck(i, 52) - 0.5) * 34 * (0.5 + u);
        const [px, py] = [X + Math.cos(ang) * u * R - Math.sin(ang) * off, Y + Math.sin(ang) * u * R + Math.cos(ang) * off];
        const name = power === 'necrotic' ? ['smd6', 'smd9', 'smd13'][i % 3] : SMOKES[i % 3];
        S.s('over', name, px, py, { w: 34 + 46 * u * luck(i, 53) + 10, sx: 1.5, rot: ang + (luck(i, 54) - 0.5) * 0.6, a: 0.85 * over, tint: power === 'necrotic' ? 0xffffff : c.smoke });
        S.s('fx', 'soft', px, py, { w: 30, a: 0.35 * over, tint: c.light, add: true });
      }
    else if (power !== 'fire')
      for (let j = 0; j < 3; j++)
        for (let i = 0; i < n; i++) S.s('fx', ['bolt1', 'bolt2', 'bolt3'][(step + j + i) % 3], X + Math.cos(ang) * D * ((i + 0.5) / n), Y + Math.sin(ang) * D * ((i + 0.5) / n), { w: (D / n) * 1.04, sy: (2.6 - j * 0.6) * ((step + i + j) % 2 ? 1 : -1), rot: ang, a: (1 - j * 0.25) * over, tint: j ? c.light : c.hot, add: true });
    else for (let i = 0; i < n; i++) S.s('fx', 'line30', X + Math.cos(ang) * D * ((i + 0.5) / n), Y + Math.sin(ang) * D * ((i + 0.5) / n), { w: (D / n) * 1.1, sy: 3.4, rot: ang, a: over, add: true });
    for (let i = 0; i <= n; i++) S.light(X + (Math.cos(ang) * D * i) / n, Y + (Math.sin(ang) * D * i) / n, 240, c.light, 2 * over);
  } else if (f.kind === 'round' || f.kind === 'square') {
    // (thunder is heard, not seen: rings of blue air and flying dirt, hardly any light)
    const loud = power === 'thunder';
    if (b < 0.16) S.flash(X, Y, R * 1.3, power === 'radiant' || loud ? c.deep : c.hot, (loud ? 0.2 : 0.5) * (1 - b / 0.16));
    // A ragged front of it runs out, and thunder comes in waves.
    const front = clamp(b / 0.5);
    if (front < 1)
      for (let i = 0; i < 22 * S.q; i++) {
        const an = (i / (22 * S.q)) * 6.28 + luck(i, 61) * 0.3;
        const r = R * out3(front) * (0.8 + 0.2 * luck(i, 62));
        S.s('over', SMOKES[i % 3], X + Math.cos(an) * r, Y + Math.sin(an) * r, { w: 50 + 60 * luck(i, 63), rot: an, a: 0.7 * (1 - front), tint: c.smoke });
        S.s('fx', 'soft', X + Math.cos(an) * r, Y + Math.sin(an) * r, { w: 70, a: (loud ? 0.12 : 0.4) * (1 - front), tint: c.light, add: true });
      }
    const rings = loud && !S.calm ? 4 : 1;
    for (let i = 0; i < rings; i++) F.wave(X, Y, b - i * 0.14, 0.6, R * 1.02, loud ? (i % 2 ? c.deep : c.light) : c.hot, loud ? 0.7 : 0.4, loud && i % 2 ? 'hoop4' : 'ring');
    if (power === 'lightning' && b < 0.9) {
      const step = S.step(t, 3);
      S.wide('fx', 'zaparea', X, Y, { w: R * 2 * out3(clamp(run)), rot: luck(step, 2) * 6.28, a: 0.8 * over, tint: c.hot, add: true });
      S.wide('fx', 'zap1', X, Y, { w: R * 1.9 * out3(clamp(run)), rot: luck(step, 4) * 6.28, a: over, tint: 0xffffff, add: true });
    }
    if (power === 'radiant' && b < 1.2) {
      const k = out3(clamp(b / 0.3)) * (1 - between(b, 0.5, 1.2));
      S.wide('low', 'circA', X, Y, { w: R * 2 * k, rot: b * 0.7, a: k, tint: c.light, add: true });
      for (let i = 0; i < 12; i++) S.s('fx', 'soft', X, Y, { w: R * 1.9, sy: 0.03 + 0.03 * luck(i, 4), rot: (i / 12) * 3.14 + b * 0.3, a: 0.3 * k, tint: i % 2 ? c.light : c.deep, add: true });
      S.wide('fx', 'soft', X, Y, { w: R * 2, a: 0.3 * k, tint: c.deep, add: true });
    }
    if ((power === 'force' || power === 'arcane') && b < 1.2) {
      const k = out3(clamp(b / 0.3)) * (1 - between(b, 0.6, 1.2));
      S.wide('low', 'circB', X, Y, { w: R * 2 * k, rot: b, a: k, tint: c.light, add: true });
    }
  }
  const soft = power === 'thunder' ? 0.35 : power === 'fire' || power === 'radiant' ? 0.55 : 1;
  if (f.kind !== 'line') S.light(f.kind === 'cone' ? X + Math.cos(ang) * R * 0.55 : X, f.kind === 'cone' ? Y + Math.sin(ang) * R * 0.55 : Y, R * (f.kind === 'cone' ? 1.2 : b < 0.2 ? 2.4 : 1.8), c.light, soft * (b < 0.12 ? 2.6 : mix(2, 0.8, clamp(b))) * (1 - between(b, 1.2, 2.6)) * (0.86 + 0.28 * S.flicker(t, 4)));
  // Lumps of it all over, the nearest first; each lives a little while.
  const area = f.kind === 'round' ? 3.14 * (R / UNIT) ** 2 : f.kind === 'cone' ? 0.5 * (R / UNIT) ** 2 : f.kind === 'line' ? (R / UNIT) * 1.4 : 2 * (R / UNIT) ** 2;
  const n = Math.round(Math.min(46, 8 + area * 0.9) * (0.45 + 0.55 * S.q));
  const solid = power === 'cold' || power === 'nature';
  spread(f.g, { x: X / UNIT, y: Y / UNIT }, n, 5).forEach((s, i) => {
    const age = b - s.far * speed - luck(i, 31) * 0.1;
    const life = (solid ? 1.7 : 0.7) + 1.3 * luck(i, 32) ** 2;
    if (age <= 0 || age >= life) return;
    const k = clamp(age * (solid ? 5 : 9)) * (1 - between(age, life * 0.5, life));
    const push = f.kind === 'cone' || f.kind === 'line' ? 22 * out3(clamp(age / 0.5)) : 0;
    const g = f.kind === 'cone' || f.kind === 'line' ? angle({ x: X, y: Y }, s) : 0;
    matter(a, power, s.x + Math.cos(g) * push, s.y + Math.sin(g) * push, Math.min(74, 40 + 34 * luck(i, 33)) * (power === 'necrotic' || power === 'poison' || power === 'acid' ? 1.35 : 1), t, i + 3, k);
  });
  // What flies about, and what drifts off.
  if (f.kind === 'cone' || f.kind === 'line') F.embers(X, Y, 60, b, 0.9, { r: R * 1.05, dir: ang, wide: f.kind === 'cone' ? 0.9 : 0.12, seed: 9, size: 4, rise: 10, tint: c.spark, halo: c.deep });
  else F.embers(X, Y, power === 'thunder' ? 24 : 70, b, 1.4, { r: R * 1.1, rise: power === 'cold' ? -20 : 40, seed: 9, size: power === 'thunder' ? 2.5 : 4, tint: power === 'thunder' ? c.light : c.spark, halo: c.deep });
  const [cx, cy, cr] = f.kind === 'cone' ? [X + Math.cos(ang) * R * 0.6, Y + Math.sin(ang) * R * 0.6, R * 0.5] : f.kind === 'line' ? [X + Math.cos(ang) * R * 0.5, Y + Math.sin(ang) * R * 0.5, R * 0.45] : [X, Y, R];
  if (power !== 'radiant' && power !== 'psychic' && f.kind !== 'line') smoke(a, cx, cy, cr, b - 0.2, power === 'lightning' ? 6 : 12, 50, [c.smoke, power === 'fire' ? 0x6e645c : c.smoke]);
  // The ground remembers.
  const mark = clamp(b * 4);
  if (power === 'fire' || power === 'lightning')
    for (let i = 0; i < (f.kind === 'line' ? 6 : 4); i++) {
      const u = f.kind === 'line' ? (i + 0.6) / 6 : (i + 1) / 5;
      const spot = f.kind === 'round' || f.kind === 'square' ? { x: X + (luck(i, 41) - 0.5) * R, y: Y + (luck(i, 42) - 0.5) * R } : { x: X + Math.cos(ang) * R * u, y: Y + Math.sin(ang) * R * u };
      S.s('decal', i % 2 ? 'blastB' : 'blastA', spot.x, spot.y, { w: f.kind === 'cone' ? R * 0.75 * u + 30 : f.kind === 'line' ? 90 : R * 0.9, a: (power === 'fire' ? 0.5 : 0.36) * mark, rot: i * 2 });
    }
  else if (power === 'acid') spread(f.g, { x: X / UNIT, y: Y / UNIT }, 9, 8).forEach((s, i) => S.s('decal', SMOKES[i % 3], s.x, s.y, { w: 60 + 40 * luck(i, 9), rot: i, a: 0.6 * mark, tint: 0x5c7c1c }));
  else if (power === 'thunder') S.wide('decal', 'blastD', X, Y, { w: R * 1.6, a: 0.4 * mark });
  else if (power === 'cold') spread(f.g, { x: X / UNIT, y: Y / UNIT }, 16, 8).forEach((s, i) => S.s('decal', SMOKES[i % 3], s.x, s.y, { w: 80 + 50 * luck(i, 9), rot: i, a: 0.45 * mark, tint: 0xdcf0ff }));
}

/** Areas with a look of their own. Those that stay (a web, a fog) leave it on the map while they last. */
function looks(a: Act, m: Spell, f: Field, b: number) {
  const { S, F, t } = a;
  const { X, Y, R } = f;
  const c = COLOURS[m.power];
  const at = { x: X / UNIT, y: Y / UNIT };
  const n = Math.round(Math.min(60, 8 + (R / UNIT) ** 2 * 1.6) * (0.5 + 0.5 * S.q));
  const grow = (s: { far: number }, i: number, d = 0.5) => out3(clamp((b - s.far * d - luck(i, 31) * 0.12) * 3.4));
  switch (m.look) {
    case 'web':
      S.wide('decal', 'web1', X, Y, { w: R * 1.9 * out3(clamp(b * 3)), a: 0.8 });
      spread(f.g, at, Math.min(16, n), 6).forEach((s, i) => S.s('decal', i % 2 ? 'web1' : 'web2', s.x, s.y, { w: (74 + 60 * luck(i, 2)) * grow(s, i), rot: luck(i, 3) * 6.28, a: 0.72 }));
      F.embers(X, Y, 30, b, 1.2, { r: R, tint: 0xffffff, halo: 0xc8d4e8, rise: -10 });
      return S.light(X, Y, R * 1.3, 0xdce4ff, 0.8 * (1 - between(b, 0.2, 1)));
    case 'vines':
      spread(f.g, at, Math.min(44, n), 6).forEach((s, i) => {
        const g = grow(s, i);
        S.s('decal', VINES[i % 4], s.x, s.y, { w: (40 + 30 * luck(i, 2)) * back(g), rot: luck(i, 3) * 6.28 + 0.12 * Math.sin(b * 6 + i) * (1 - between(b, 1.5, 2.6)), a: g });
        F.dust(s.x, s.y, b - s.far * 0.5, 0, 2, 22, i, 0.4);
      });
      return S.light(X, Y, R * 1.4, c.light, 0.9 * (1 - between(b, 0.4, 1.6)));
    case 'tentacles':
      S.wide('decal', 'smd19', X, Y, { w: R * 2.1 * clamp(b * 4), a: 0.9 });
      spread(f.g, at, Math.min(18, n), 6).forEach((s, i) => {
        const g = back(grow(s, i));
        S.s('decal', 'smd19', s.x, s.y, { w: 62 * g, rot: i, a: 0.9 });
        const lean = 0.5 * Math.sin(t * 2.6 + i * 1.7);
        for (const [tint, w, o] of [[0x060308, 1.3, 0], [0x22142e, 1, 0], [0x583c74, 0.3, -3]] as const)
          for (let k = 0; k < 16; k++) {
            const u = k / 15;
            const bend = -1.571 + lean * u * 2 + (luck(i, 5) - 0.5);
            S.s('over', 'speck', s.x + Math.cos(bend) * u * 74 * g + o, s.y + Math.sin(bend) * u * 74 * g, { w: 24 * (1.1 - 0.85 * u) * w * g, a: 1 - between(b, 2.6, 3.4), tint });
          }
      });
      return S.light(X, Y, R * 1.3, c.light, 0.7 * (1 - between(b, 0.5, 2)));
    case 'fog':
    case 'dark': {
      const dark = m.look === 'dark';
      const tint = dark ? 0x0c0a12 : m.power === 'cold' ? 0xe8ecf0 : c.smoke;
      spread(f.g, at, Math.min(dark ? 26 : 30, n), 6).forEach((s, i) => {
        const g = grow(s, i, 0.9);
        S.stays(dark ? ['smd6', 'smd9', 'smd19'][i % 3] : ['puff12', 'puff14', 'puff16'][i % 3], s.x + 7 * Math.sin(b * 0.9 + i), s.y + 5 * Math.cos(b * 0.8 + i), { w: (130 + 50 * luck(i, 2)) * (0.5 + 0.5 * g), rot: luck(i, 3) * 6.28 + b * 0.06, a: (dark ? 0.8 : 0.5) * g, tint });
      });
      if (m.power === 'fire') fill(a, 'fire', f, b);
      return S.light(X, Y, R * 1.2, c.light, (dark ? 0 : 0.5) * (1 - between(b, 0.3, 1.4)));
    }
    case 'grease':
      spread(f.g, at, 12, 6).forEach((s, i) => S.s('decal', `pud${[2, 6, 10][i % 3]}`, s.x, s.y, { w: 84 * grow(s, i), rot: i * 1.7, a: 0.62, tint: 0xb0a070 }));
      F.embers(X, Y, 24, b, 0.9, { r: R, tint: 0xffe8b0, halo: 0x8a7444, rise: 0 });
      return;
    case 'hail':
      for (let i = 0; i < 42 * S.q; i++) {
        const u = (b * 1.5 - luck(i, 1) * 3) / 0.4;
        const s = { x: X + (luck(i, 2) - 0.5) * R * 1.8, y: Y + (luck(i, 3) - 0.5) * R * 1.8 };
        if (Math.hypot(s.x - X, s.y - Y) > R) continue;
        if (u > 0 && u < 1) S.s('over', ICE[i % 5], s.x - 70 * (1 - u), s.y - 230 * (1 - u), { w: 26 + 16 * luck(i, 4), rot: i + u * 3, a: clamp(u * 4), tint: 0xd0ecff });
        else if (u >= 1) {
          S.s('decal', ICE[i % 5], s.x, s.y, { w: 18 + 12 * luck(i, 4), rot: i, a: 0.9, tint: 0xc4e4f8 });
          F.dust(s.x, s.y, (u - 1) * 0.27, 0, 3, 26, i, 0.6, 0xe4f2fc);
          F.sparks(s.x, s.y, (u - 1) * 0.27, -1.57, i, 5, c.spark);
        }
      }
      return fill(a, 'cold', f, b);
    case 'swarm':
      for (let i = 0; i < 150 * S.q; i++) {
        const an = luck(i, 1) * 6.28 + b * (1.5 + luck(i, 2) * 2);
        const r = R * Math.sqrt(luck(i, 3)) * clamp(b * 2.4);
        S.s('over', 'speck', X + Math.cos(an) * r + 5 * Math.sin(t * 22 + i), Y + Math.sin(an) * r + 5 * Math.cos(t * 19 + i), { w: 4 + 3 * luck(i, 4), sx: 1.5, rot: an + 1.57, a: 0.9 * (1 - between(b, 2.6, 3.4)), tint: i % 3 ? 0x1c1a10 : 0x5a4c1c });
      }
      return;
    case 'spirits':
    case 'blades': {
      const k = clamp(b * 3) * (1 - between(b, 2.4, 3.4));
      const [count, tint] = m.look === 'blades' ? [16, COLOURS.force.hot] : [9, c.hot];
      S.wide('low', 'circA', X, Y, { w: R * 2 * out3(clamp(b * 2)), rot: b * 0.6, a: 0.7 * k, tint: c.light, add: true });
      for (let i = 0; i < count; i++) {
        const an = (i / count) * 6.28 + b * (S.calm ? 0.5 : m.look === 'blades' ? 3 : 1.7);
        const r = R * (m.look === 'blades' ? 0.55 + 0.35 * luck(i, 1) : 0.45 + 0.4 * luck(i, 1)) * out3(clamp(b * 2.4));
        const [x, y] = [X + Math.cos(an) * r, Y + Math.sin(an) * r];
        if (m.look === 'blades') S.tool('fx', 'longsword', x, y, 62, an + 1.571 + b * 5, { ay: 0.5, a: k, tint, add: true });
        else {
          for (let j = 1; j < 9; j++) S.s('fx', 'soft', X + Math.cos(an - j * 0.07) * r, Y + Math.sin(an - j * 0.07) * r, { w: 44 * (1 - j / 10), a: 0.4 * k * (1 - j / 9), tint: c.light, add: true });
          S.s('fx', 'soft', x, y, { w: 40, a: 0.9 * k, tint, add: true });
          S.s('fx', 'spark12', x, y, { w: 40, rot: t * 4 + i, a: 0.7 * k, tint, add: true });
        }
      }
      return S.light(X, Y, R * 1.6, c.light, 1.5 * k);
    }
    case 'still': {
      const k = out3(clamp(b * 2.4)) * (1 - between(b, 2, 3.2));
      S.wide('low', 'circA', X, Y, { w: R * 2 * k, rot: b * 0.3, a: 0.7 * k, tint: c.light, add: true });
      S.wide('fx', 'soft', X, Y, { w: R * 2, a: 0.24 * k, tint: c.deep, add: true });
      for (let i = 0; i < 3; i++) F.wave(X, Y, (b + i * 0.4) % 1.2, 1.2, R, c.hot, 0.5 * k);
      F.rising(X, Y, 60, b + 1, k, R * 0.9, c.spark, c.deep, 40);
      return S.light(X, Y, R * 1.5, c.light, 1.1 * k);
    }
  }
}

// ---- magic on friends (and on foes) that does no harm by itself

function heals(a: Act, m: Spell) {
  const { S, F, t, by: p } = a;
  const raise = m.form === 'raise';
  a.hits.forEach((h, n) => {
    const q = h.b;
    const u = h.t + a.land;
    if (u < 0) return;
    const D = a.land + 1.9;
    const k = out3(clamp(u / 0.4));
    const off = 1 - between(u, D - 0.6, D);
    if (off <= 0) return;
    const z = (q.r / 30) * (raise ? 1.3 : 1);
    const { x, y } = q;
    if (p && p !== q && !n) {
      const ang = angle(p, q);
      F.face(p, ang, out3(clamp(t / 0.14)) * (1 - inOut(between(t, 0.7, 1))));
      p.size *= 1 + 0.05 * Math.sin(clamp(t / 0.8) * 3.14);
      S.light(p.x + Math.cos(ang) * 20, p.y + Math.sin(ang) * 20, 85, 0xc8e080, 0.7 * k * (1 - between(t, 0.6, 1.1)));
    }
    if (p && p !== q) thread(a, { x: p.x + Math.cos(angle(p, q)) * 20, y: p.y + Math.sin(angle(p, q)) * 20 }, q, u, 0xe4f0a0, 0x8cc050);
    // No circle, nothing hard: a warm pool that breathes on the ground, and soft light that winds up round them.
    const breath = 1 + 0.08 * Math.sin(u * 5);
    S.s('low', 'soft', x, y + 6, { w: 190 * k * z * breath, sy: 0.85, a: 0.42 * k * off, tint: 0x86a03c, add: true });
    S.s('low', 'soft', x, y + 4, { w: 100 * k * z, sy: 0.85, a: 0.4 * k * off, tint: 0xffd070, add: true });
    for (let j = 0; j < 3; j++) {
      const v = (u * 0.75 + j / 3) % 1;
      const seen = Math.sin(v * 3.14) * k * off;
      for (let i = 0; i < 12 * (0.5 + 0.5 * S.q); i++) {
        const an = j * 2.1 + u * 3.4 - i * 0.2;
        const r = q.r * (1.35 - 0.35 * v);
        S.s('fx', 'soft', x + Math.cos(an) * r, y + Math.sin(an) * r * 0.7 + 20 * z - 62 * z * v - i * 1.2, { w: (20 - i * 1.1) * z, a: seen * (0.7 - i * 0.05), tint: j % 2 ? 0xffd070 : 0xb4d468, add: true });
      }
    }
    S.glow(x, y, 48 * z, 0xb8d860, 0.2 * k * off * breath);
    S.light(x, y, 190 * z, 0xf0d888, 0.8 * k * off);
    if (raise) for (const [w, al] of [[60, 0.5], [22, 0.9]]) S.s('fx', 'soft', x, y, { w: 460, sy: (w / 460) * k, rot: -1.75, a: al * k * off, tint: 0xfff0c0, add: true });
    if (u > 0.35) F.rising(x, y, raise ? 50 : 34, u, off, 46 * z, 0xf8f0a8, 0x98c050, 74);
    if (h.t > 0) {
      q.flash = Math.max(q.flash, 0.55 * (1 - clamp(h.t / 0.6)));
      q.flashColour = 0xd0e880;
      q.size *= 1 + 0.07 * Math.sin(clamp(h.t / 0.4) * 3.14);
    }
  });
}

function blesses(a: Act, m: Spell) {
  const { S, F, by: p } = a;
  const curse = m.form === 'curse';
  const c = COLOURS[curse && m.power === 'arcane' ? 'psychic' : m.power];
  a.hits.forEach((h, n) => {
    const q = h.b;
    const u = h.t + a.land;
    if (u < 0) return;
    const saved = h.strike.result === 'saved';
    const k = out3(clamp(u / 0.35));
    const off = 1 - between(u, 1.7, 2.3);
    if (off <= 0) return;
    const { x, y } = q;
    const w = q.r * 3.4;
    if (p && p !== q) {
      if (!n) gather(a, m.power, angle(p, q), 0.35, 0.8);
      thread(a, p, q, u - 0.1, c.spark, c.deep);
    }
    if (saved) return resists(a, h);
    // (holy blessings are pale as the morning, so they aren't taken for a healing or a holy flame)
    const [glow, hot] = !curse && m.power === 'radiant' ? [0x9cc4ff, 0xfff6e4] : [c.light, c.hot];
    if (curse) {
      // It closes in on them from outside, and sinks in.
      S.s('low', 'circG', x, y, { w: w * (1.5 - 0.5 * k), rot: -u * 1.3, a: 0.85 * k * off, tint: c.light, add: true });
      for (let i = 0; i < 6; i++) {
        const an = (i / 6) * 6.28 - u * 2.2;
        const r = q.r * (2.1 - 1.4 * inOut(clamp(u / 1.1)));
        S.s('over', SMOKES[i % 3], x + Math.cos(an) * r, y + Math.sin(an) * r, { w: 38 * (q.r / 30), rot: an, a: 0.6 * k * off, tint: c.smoke });
        S.s('fx', 'arc5', x + Math.cos(an) * r, y + Math.sin(an) * r, { w: 34, rot: an + 1.57, a: 0.8 * k * off, tint: c.hot, add: true });
      }
    } else {
      // A halo comes down out of a pale shaft and settles over them; stars go round it, and stay a while.
      const down = out3(clamp((u - 0.1) / 0.6));
      const [hx, hy] = [x, y - q.r * mix(3, 0.55, down)];
      S.s('fx', 'soft', x, y - q.r, { w: q.r * 9, sy: 0.16, ax: 0.5, rot: -1.75, a: 0.3 * k * (1 - between(u, 0.8, 1.6)), tint: glow, add: true });
      for (const [r, al] of [[2.1, 1], [1.75, 0.5]]) S.s('fx', 'ring', hx, hy, { w: q.r * r, sy: 0.42, a: al * k * off, tint: r > 2 ? hot : glow, add: true });
      S.s('fx', 'soft', hx, hy, { w: q.r * 2.6, sy: 0.45, a: 0.3 * k * off, tint: glow, add: true });
      for (let i = 0; i < 5; i++) {
        const an = (i / 5) * 6.28 + u * 1.9;
        const near = 0.75 + 0.25 * Math.sin(an);
        S.s('fx', 'spark12', hx + Math.cos(an) * q.r * 1.3, hy + Math.sin(an) * q.r * 0.55 + 4, { w: 24 * near * back(clamp((u - 0.35 - i * 0.07) * 4)), rot: u + i, a: near * off, tint: hot, add: true });
      }
      F.embers(x, y - q.r * 0.5, 16, u - 0.65, 1.1, { r: q.r * 1.9, seed: h.seed, rise: -26, tint: hot, halo: glow });
    }
    S.glow(x, y, q.r * 1.5, glow, 0.16 * k * off);
    S.light(x, y, q.r * 5, glow, 0.95 * k * off);
    if (h.t > 0) {
      q.flash = Math.max(q.flash, 0.5 * (1 - clamp(h.t / 0.5)));
      q.flashColour = hot;
    }
    afflict(a, h);
  });
}

/** Mage Armour, Shield, Sanctuary: a shell of light closes round them. */
function wards(a: Act, m: Spell) {
  const { S, F } = a;
  const c = COLOURS[m.power];
  for (const h of a.hits) {
    const q = h.b;
    const u = h.t + a.land;
    const k = back(clamp(u / 0.4));
    const off = 1 - between(u, 1.7, 2.3);
    if (u < 0 || off <= 0) continue;
    const w = q.r * 2.9;
    S.s('low', 'circB', q.x, q.y, { w: w * 1.15 * k, rot: u, a: 0.8 * off, tint: c.light, add: true });
    // (six panes that come together)
    for (let i = 0; i < 6; i++) S.s('fx', 'sweepS', q.x, q.y, { w: w * (1.7 - 0.7 * clamp(k)), rot: i * 1.047 + u * 0.5, a: 0.42 * clamp(u * 4) * off, tint: i % 2 ? c.light : c.hot, add: true });
    F.wave(q.x, q.y, u - 0.35, 0.5, q.r * 2.2, c.hot, 0.9);
    S.glow(q.x, q.y, w * 0.6, c.light, 0.3 * off);
    S.light(q.x, q.y, 170, c.light, 1.3 * clamp(u * 4) * off);
    F.rising(q.x, q.y, 14, u, off, q.r * 1.2, c.spark, c.deep, 34);
  }
}

/** Counterspell: a word of power flies across, and what was being cast bursts like glass. */
function counters(a: Act) {
  const { S, F, t } = a;
  const h = a.hits[0];
  if (!h) return;
  const c = COLOURS.arcane;
  const ang = sideOf(a, h);
  const at = gather(a, 'arcane', ang, 0.24);
  const q = h.b;
  const worked = h.strike.result !== 'saved';
  if (at) {
    const u = clamp((t - 0.2) / Math.max(0.05, a.land - 0.2));
    if (u > 0 && u < 1) for (let i = 0; i < 5; i++) {
      const v = Math.max(0, u - i * 0.07);
      S.s('fx', 'circF', mix(at.x, q.x, v), mix(at.y, q.y, v), { w: 48 - i * 5, rot: t * 8, a: 1 - i / 5, tint: c.hot, add: true });
    }
  }
  // The spell they were casting: a circle of its own, that cracks.
  const theirs = clamp(t / 0.25) * (1 - between(h.t, worked ? 0.02 : 0.7, worked ? 0.12 : 1.1));
  S.s('fx', 'circG', q.x, q.y, { w: q.r * 3.4 * theirs, rot: t * 1.8, a: 0.9 * theirs, tint: 0xffa0a0, add: true });
  if (h.t > 0 && worked) {
    for (let i = 0; i < 18; i++) {
      const an = (i / 18) * 6.28;
      const k = clamp(h.t / 0.75);
      const r = q.r * 1.6 + 62 * out3(k);
      S.s('fx', 'arc7', q.x + Math.cos(an) * r, q.y + Math.sin(an) * r + 24 * k * k, { w: 20, rot: an + k * 5 * (i % 2 ? 1 : -1), a: 1 - k, tint: i % 2 ? 0xffb0b0 : c.hot, add: true });
    }
    F.wave(q.x, q.y, h.t, 0.5, q.r * 3, c.hot, 1);
    F.impact(q.x, q.y, h.t, c.hot, 90);
    F.sparks(q.x, q.y, h.t, ang, 1, 26, c.spark);
    F.hit(q, ang, h.t, 0.8, c.hot);
  } else if (h.t > 0) resists(a, h);
  S.light(q.x, q.y, 220, c.light, h.t > 0 ? 2 * (1 - clamp(h.t / 0.7)) : 0.7 * theirs);
}

/** Gone in a swirl of silver mist, and there again where they stand now. */
function vanishes(a: Act) {
  const { S, F, scene } = a;
  const c = COLOURS.arcane;
  for (const h of a.hits) {
    const q = h.b;
    const u = h.t + a.land;
    if (u < 0) continue;
    const was = scene.from && h.strike.by === q.id ? { x: scene.from.x * UNIT, y: scene.from.y * UNIT } : { x: q.x, y: q.y };
    const went = Math.hypot(was.x - q.x, was.y - q.y) > 30;
    const puff = (p: Point, v: number) => {
      if (v <= 0 || v >= 1.5) return;
      const k = clamp(v * 6) * (1 - between(v, 0.5, 1.5));
      for (let i = 0; i < 9; i++) {
        const an = (i / 9) * 6.28 + v * 3;
        const r = q.r * (0.3 + 1.1 * out3(clamp(v)));
        S.s('over', SMOKES[i % 3], p.x + Math.cos(an) * r, p.y + Math.sin(an) * r - 18 * v, { w: (34 + 26 * v) * (q.r / 30), rot: an, a: 0.75 * k, tint: 0xe4ecff });
      }
      S.s('low', 'circB', p.x, p.y, { w: q.r * 3.3 * out3(clamp(v * 3)), rot: v * 3, a: 0.9 * k, tint: c.light, add: true });
      F.rising(p.x, p.y, 24, v + 1, k, q.r * 1.3, c.spark, c.deep, 70);
      F.wave(p.x, p.y, v, 0.5, q.r * 2.2, c.hot, 0.8);
      S.light(p.x, p.y, 180, c.light, 1.5 * k);
    };
    puff(was, u);
    if (went) {
      puff(q, u - 0.3);
      q.alpha *= clamp((u - 0.3) / 0.3);
    } else q.alpha *= 1 - 0.75 * Math.sin(clamp(u / 1.3) * 3.14);
  }
}

/** A circle opens on the ground, and somebody comes out of it. */
function summons(a: Act, m: Spell) {
  const { S, F, t, by: p } = a;
  const c = COLOURS[m.power];
  if (p) gather(a, m.power, p.look, 0.4);
  const born = a.all.filter((b) => b !== p && a.scene.start - 200 < (a.born(b.id) ?? -Infinity));
  for (const q of born.length ? born : p ? [p] : []) {
    const k = out3(clamp(t / 0.4)) * (1 - between(t, 1.7, 2.4));
    if (k <= 0) continue;
    if (q !== p) {
      const up = back(clamp((t - 0.3) / 0.4));
      q.size *= Math.max(0.05, up);
      q.alpha *= clamp((t - 0.3) / 0.3);
      q.flash = Math.max(q.flash, 1 - between(t, 0.4, 1));
      q.flashColour = c.hot;
      for (const [w, al] of [[46, 0.45], [16, 0.8]]) S.s('fx', 'soft', q.x, q.y, { w: 360, sy: (w * (q.r / 30)) / 360, rot: -1.75, a: al * k * (1 - between(t, 0.6, 1.4)), tint: c.light, add: true });
    }
    S.s('low', 'circA', q.x, q.y, { w: q.r * 4 * k, rot: t, a: 0.95 * k, tint: c.light, add: true });
    S.s('low', 'circF', q.x, q.y, { w: q.r * 2.6 * k, rot: -t * 1.6, a: 0.8 * k, tint: c.hot, add: true });
    F.rising(q.x, q.y, 34, t + 1, k, q.r * 1.7, c.spark, c.deep, 80);
    F.wave(q.x, q.y, t - 0.35, 0.6, q.r * 3, c.hot, 0.9);
    S.light(q.x, q.y, 220, c.light, 1.6 * k);
  }
}

function lights(a: Act) {
  const { S, F } = a;
  for (const h of a.hits) {
    const u = h.t + a.land;
    const k = back(clamp(u / 0.4)) * (1 - between(u, 1.5, 2.3));
    if (u < 0 || k <= 0) continue;
    const { x, y } = h.b;
    const c = COLOURS.radiant;
    S.s('fx', 'spark12', x, y - 26, { w: 90 * k, rot: u, a: 0.9 * k, tint: c.hot, add: true });
    S.s('fx', 'soft', x, y - 26, { w: 46, a: k, tint: 0xffffff, add: true });
    S.glow(x, y - 26, 90, c.light, 0.5 * k);
    F.rising(x, y, 20, u, k, 50, c.spark, c.deep, 60);
    S.light(x, y, 420, c.light, 1.6 * k);
  }
}

/** Draws a spell at its moment. */
export function magic(a: Act, m: Spell) {
  switch (m.form) {
    case 'bolt':
      return bolt(a, m);
    case 'ray':
      return ray(a, m);
    case 'darts':
      return darts(a, m);
    case 'grasp':
      return grasp(a, m);
    case 'strike':
      return strikeDown(a, m);
    case 'well':
      return well(a, m);
    case 'mind':
      return mind(a, m);
    case 'burst':
      return burst(a, m);
    case 'heal':
    case 'raise':
      return heals(a, m);
    case 'ward':
      return wards(a, m);
    case 'counter':
      return counters(a);
    case 'vanish':
      return vanishes(a);
    case 'summon':
      return summons(a, m);
    case 'light':
      return lights(a);
    default:
      return blesses(a, m);
  }
}
