// Weapons, claws and teeth: how each is drawn back, flies or cuts, and what happens where it lands.

import { between, back, clamp, in3, inOut, luck, mix, out3, type Stage } from './stage.ts';
import { COLOURS, angle, type Body, type Pieces } from './pieces.ts';
import { flourish } from './spells.ts';
import { lengthOf, shotSpeed, SIZES, UNIT, type Beast, type Move } from './table.ts';
import { TRAIL } from './sheet.ts';
import type { Scene } from './when.ts';
import type { Strike } from '../../../../shared/protocol.ts';

export interface Hit {
  b: Body;
  strike: Strike;
  /** Seconds since it landed on this one (before: negative). */
  t: number;
  seed: number;
}
export interface Act {
  S: Stage;
  F: Pieces;
  scene: Scene;
  /** Who does it, when this screen shows them. */
  by: Body | null;
  hits: Hit[];
  /** Everyone in the picture (a summoning looks for who has just come). */
  all: Body[];
  /** Seconds since it began, and when it lands. */
  t: number;
  land: number;
  seed: number;
  /** When somebody came onto the map while this screen was looking (ms). */
  born: (id: string) => number | undefined;
}
type Of<A extends Move['act']> = Extract<Move, { act: A }>;

/** From which side it comes. Somebody unseen: from anywhere, which says nothing about where they are. */
export const sideOf = (a: Act, h: Hit) => (a.by && a.by !== h.b ? angle(a.by, h.b) : luck(h.seed, 77) * 6.283);
const missed = (s: Strike) => s.result === 'miss' || (s.result === 'saved' && !s.damage);

/** What comes of a blow: a dodge, a shield in the way, or a hit with all that follows. */
export function lands(a: Act, h: Hit, ang: number, o: { force?: number; blunt?: boolean; amount?: number; colour?: number; far?: number; /** Which way the cut goes across them, and how long it is. */ cut?: number; wide?: number } = {}) {
  const { F, S } = a;
  const { b: q, strike: s, t, seed } = h;
  const force = (o.force ?? 1) * Math.min(1, 30 / q.r + 0.15);
  if (missed(s)) {
    if (s.guard === 'spell') F.ward(q, ang, t + 0.2, t);
    else if (s.guard === 'shield') {
      F.shield(q, ang, t + 0.14, t);
      const [x, y] = [q.x - Math.cos(ang) * q.r * 0.85, q.y - Math.sin(ang) * q.r * 0.85];
      F.sparks(x, y, t, ang + 3.14, seed, 20);
      if (t > 0 && t < 0.25) S.light(x, y, 95, 0xffc070, 1.2 * (1 - t / 0.25));
    } else F.dodge(q, ang, t + 0.11, seed);
    return;
  }
  const crit = s.result === 'crit';
  const [x, y] = [q.x - Math.cos(ang) * (o.far ?? q.r * 0.35), q.y - Math.sin(ang) * (o.far ?? q.r * 0.35)];
  F.hit(q, ang, t, force * (crit ? 1.4 : 1), o.colour);
  F.impact(x, y, t, o.colour ?? (crit ? 0xff9a3c : 0xfff1cf), crit ? 60 : 40);
  if (o.cut !== undefined) F.gash(q.x + q.dx * 0.5, q.y + q.dy * 0.5, o.cut, t, (o.wide ?? 96) * Math.max(1, q.r / 34) * (crit ? 1.3 : 1), o.colour ?? (crit ? 0xff8a28 : 0xffc890));
  // (the ground under them answers too)
  F.dust(x, y + 8, t, ang, o.blunt ? 12 : 7, (o.blunt ? 48 : 36) * Math.max(1, q.r / 34), seed + 2, o.blunt ? 0.8 : 0.6);
  if (o.blunt && t > 0 && t < 0.7)
    for (let i = 0; i < 9; i++) {
      const [an, k] = [ang + (luck(i, seed + 40) - 0.5) * 3.6, clamp(t / (0.35 + 0.3 * luck(i, seed + 41)))];
      const d = (24 + 44 * luck(i, seed + 42)) * out3(k);
      S.s(k < 1 ? 'over' : 'decal', 'boulder', x + Math.cos(an) * d, y + Math.sin(an) * d - Math.sin(k * 3.14) * 14, { w: 5 + 6 * luck(i, seed + 43), rot: an * 3 + k * 5, a: 1 - between(t, 0.5, 0.7) });
    }
  if (q.bleeds) F.blood(q.x, q.y, ang + 0.15, t, (o.amount ?? (o.blunt ? 0.55 : 1)) * (crit ? 1.7 : 1), seed);
  else F.dust(q.x, q.y, t, ang, 7, 30, seed, 0.6, 0xd8d0c0);
  F.sparks(x, y, t, ang, seed + 1, crit ? 26 : o.blunt ? 16 : 12, crit ? 0xffb45a : undefined);
  if (t > 0 && t < 0.3) S.light(x, y, 120, 0xffc890, 0.8 * (1 - t / 0.3));
  if (crit && t > 0 && t < 0.6) S.light(x, y, 230, 0xff8c34, 1.1 * (1 - t / 0.6));
  if (s.fell) {
    F.die(q, ang, t - 0.05, seed);
    if (q.bleeds) F.puddle(q, ang, t, seed);
  }
  // (what a spell does to them comes with it: see `arrives`)
  if (a.scene.move.act !== 'spell' && a.scene.move.power) flourish(a, h, a.scene.move.power, ang);
}

/** How far it has to go to reach the other: a longer step from further off. */
const gapOf = (p: Body, q: Body) => Math.max(0, Math.hypot(p.x - q.x, p.y - q.y) - p.r - q.r);

function swing(a: Act, m: Of<'swing'>) {
  const { S, F, t } = a;
  const h = a.hits[0];
  if (!h) return;
  const q = h.b;
  const ang = sideOf(a, h);
  const crit = a.scene.crit;
  const W = m.wind * (crit ? 1.55 : 1);
  const C = m.cut;
  const p = a.by;
  const d = h.seed % 2 ? -1 : 1;
  const tint = m.power ? COLOURS[m.power].light : 0xc8b0ff;
  if (p || m.conjured) {
    // (a weapon of light strikes from where it floats, beside its target)
    const own: Body = m.conjured || !p ? { ...q, x: q.x - Math.cos(ang) * 54, y: q.y - Math.sin(ang) * 54, r: 30, dx: 0, dy: 0, turn: 0 } : p;
    const len = lengthOf(m.len, own.r);
    // The body: coils, springs forward, comes back.
    const co = out3(clamp(t / W));
    const sp = between(t, W, W + C);
    const re = inOut(between(t, W + C + 0.2, W + C + 0.6));
    const reach = m.len > 1 ? 0.3 : 0.75;
    const far = (crit ? 36 : 28) + Math.min(gapOf(own, q), 60) * reach;
    const f = (-15 * co * (1 - sp) + far * out3(sp)) * (1 - re);
    F.move(own, ang, f);
    own.size *= 1 + 0.1 * Math.sin(between(t, W, W + C + 0.25) * 3.14);
    F.face(own, ang, out3(clamp(t / 0.14)) * (1 - re));
    own.turn += (-0.5 * co * (1 - sp) + 0.55 * out3(sp)) * (1 - re) * d;
    // The blade.
    const R = len * 0.95 + own.r * 0.33;
    const seen = clamp(t / 0.09) * (1 - between(t, W + C + 0.3, W + C + 0.55));
    const at = (k: number) => ang + d * mix(-m.arc / 2 - 0.25, m.arc / 2 - 0.35, k);
    const stopped = missed(h.strike) && !!h.strike.guard;
    const ht = h.t;
    const sw = stopped ? Math.min(0.5, inOut(sp)) - (ht > 0 ? 0.2 * Math.sin(clamp(ht / 0.34) * 3.14) * Math.exp(-ht * 3) : 0) : inOut(sp);
    const now = at(-0.1 * co * (1 - sp) + sw * 1.02);
    const bx = own.x + own.dx + Math.cos(ang) * own.r * 0.27;
    const by = own.y + own.dy + Math.sin(ang) * own.r * 0.27;
    if (seen > 0) {
      const hold = own.r * 0.33;
      const blade = (g: number, al: number, add = m.conjured) => S.tool(add ? 'fx' : 'over', m.tool, bx + Math.cos(g) * hold, by + Math.sin(g) * hold, len, g, { a: al, add, ...(m.conjured ? { tint } : {}) });
      if (sp > 0 && t < W + C + 0.02) for (let i = 6; i > 0; i--) blade(at(clamp(sw - i * 0.07)), 0.16 * (1 - i / 8));
      if (!m.conjured) S.tool('shadow', m.tool, bx + Math.cos(now) * hold + 5, by + Math.sin(now) * hold + 8, len, now, { a: 0.35 * seen, tint: 0 });
      blade(now, seen);
      // (steel catches the light)
      if (!m.conjured) blade(now, seen * (0.25 + 0.35 * Math.sin(sp * 3.14)), true);
      if (m.conjured) {
        blade(now, seen * 0.8);
        S.light(bx, by, 150, tint, 1.1 * seen);
        F.embers(bx + (Math.cos(now) * len) / 2, by + (Math.sin(now) * len) / 2, 14, t % 0.6, 0.6, { r: 36, tint: 0xf0e8ff, halo: tint, rise: 10 });
      }
      if (m.power && !m.conjured) edge(a, m.power, bx, by, now, len, hold, seen);
      // The light that runs along the edge.
      const st = t - W;
      if (st > 0 && st < C + 0.2) {
        const al = clamp(sp * 2.2) * (1 - between(st, C + 0.04, C + 0.26));
        const g = now - d * (TRAIL / 2 - 0.05);
        const colour = m.conjured || m.power ? tint : crit ? 0xff9a3c : m.blunt ? 0xe8cfa4 : 0xdfeaf6;
        const look = { w: 2 * R, rot: g, sy: d };
        S.s('over', 'trail', bx, by, { ...look, w: 2.08 * R, a: al * 0.55, tint: crit ? 0x5a1c08 : 0x2c241c });
        S.s('fx', 'trail', bx, by, { ...look, a: al * 0.8, tint: colour, own: true });
        S.s('fx', 'trail', bx, by, { ...look, a: al * 0.55, tint: colour, add: true });
      }
    }
    F.dust(own.x - Math.cos(ang) * 10, own.y - Math.sin(ang) * 10 + 12, t - W, ang + 3.14, 7, 30, h.seed, 0.6);
  }
  lands(a, h, ang, { force: m.force, blunt: m.blunt, ...(m.blunt ? {} : { cut: ang + d * 1.25, wide: 76 + m.len * 32 }), ...(m.conjured ? { colour: 0xe8dcff } : {}) });
}

/** A burning, freezing, crackling weapon. */
function edge(a: Act, power: NonNullable<Move['power']>, x: number, y: number, turn: number, len: number, hold: number, al: number) {
  const { S, F, t } = a;
  const c = COLOURS[power];
  for (let i = 0; i < 4; i++) {
    const d = hold + len * (0.45 + 0.16 * i);
    const [px, py] = [x + Math.cos(turn) * d, y + Math.sin(turn) * d];
    if (power === 'fire') F.flame(px, py, 20, t, i + 3, 0.8 * al);
    else S.glow(px, py, 13, c.light, 0.45 * al);
  }
  if (power === 'lightning') S.s('fx', 'bolt3', x + Math.cos(turn) * (hold + len / 2), y + Math.sin(turn) * (hold + len / 2), { w: len, rot: turn, sy: 1.5 * (S.step(t, 14) % 2 ? 1 : -1), a: 0.9 * al, tint: c.hot, add: true });
  S.light(x + Math.cos(turn) * len, y + Math.sin(turn) * len, 120, c.light, 0.9 * al);
}

function thrust(a: Act, m: Of<'thrust'>) {
  const { S, F, t, by: p } = a;
  const h = a.hits[0];
  if (!h) return;
  const ang = sideOf(a, h);
  const crit = a.scene.crit;
  if (p) {
    const W = m.wind * (crit ? 1.5 : 1);
    const len = lengthOf(m.len, p.r);
    const co = out3(clamp(t / W));
    const sp = out3(between(t, W, W + 0.09));
    const re = inOut(between(t, W + 0.3, W + 0.6));
    const gap = gapOf(p, h.b);
    // (a long shaft does the reaching, a dagger needs the step)
    const step = Math.min(m.len > 0.75 ? 24 + gap * 0.3 : 32 + gap * 0.75, 66);
    const f = (-16 * co * (1 - sp) + step * sp) * (1 - re);
    F.move(p, ang, f);
    F.face(p, ang, out3(clamp(t / 0.12)) * (1 - re));
    p.turn += (-0.4 * co * (1 - sp) + 0.35 * sp) * (1 - re);
    p.size *= 1 + 0.1 * Math.sin(between(t, W, W + 0.3) * 3.14);
    const seen = clamp(t / 0.08) * (1 - between(t, W + 0.36, W + 0.6));
    // The point goes from beside the body to just inside the target.
    const side = ang + 1.571;
    const aim = gap + p.r + h.b.r * 0.75 - f;
    const out = mix(p.r * 0.1 - 16 * co, Math.max(-p.r * 0.5, aim - len), sp) * (1 - re) + re * p.r * 0.1;
    const [x, y] = [p.x + p.dx + Math.cos(ang) * out + Math.cos(side) * p.r * 0.3, p.y + p.dy + Math.sin(ang) * out + Math.sin(side) * p.r * 0.3];
    const tilt = ang - (0.12 * p.r) / Math.max(40, len);
    const thick = m.len > 0.5 ? 1.2 : 1.1;
    S.tool('shadow', m.tool, x + 6, y + 10, len, tilt, { a: 0.45 * seen, tint: 0, sx: thick });
    if (sp > 0 && t < W + 0.16) for (let i = 1; i < 5; i++) S.tool('over', m.tool, x - Math.cos(ang) * i * 11, y - Math.sin(ang) * i * 11, len, tilt, { a: 0.2 * (1 - i / 5), sx: thick });
    S.tool('over', m.tool, x, y, len, tilt, { a: seen, sx: thick });
    S.tool('fx', m.tool, x, y, len, tilt, { a: seen * 0.22, sx: thick, add: true });
    if (m.power) edge(a, m.power, x, y, tilt, len, 0, seen);
    // A straight streak along the shaft.
    const st = t - W;
    if (st > 0 && st < 0.34) {
      const al = 1 - between(st, 0.12, 0.34);
      const [tx, ty] = [x + Math.cos(tilt) * len, y + Math.sin(tilt) * len];
      flight(S, tx - Math.cos(tilt) * len * 0.3, ty - Math.sin(tilt) * len * 0.3, tilt, Math.max(110, len * 1.25), crit ? 0xff9a3c : 0xdfeaf6, al * 0.4, 28);
    }
    F.dust(p.x - Math.cos(ang) * 10, p.y - Math.sin(ang) * 10 + 12, t - W, ang + 3.14, 7, 30, h.seed, 0.6);
  }
  lands(a, h, ang, { force: m.force, amount: 0.9, cut: ang, wide: 84 });
}

/** The tail of light behind something that flies. */
function flight(S: Stage, x: number, y: number, ang: number, len: number, tint: number, a: number, wide = 20) {
  if (len < 4) return;
  const look = { w: len, sy: (wide * 8) / len, ax: 1, rot: ang };
  S.s('over', 'tail', x, y, { ...look, sy: look.sy * 1.5, a: a * 0.5, tint: 0x2c241c });
  S.s('fx', 'tail', x, y, { ...look, a: a * 0.6, tint, own: true });
  S.s('fx', 'tail', x, y, { ...look, a: a * 0.7, tint, add: true });
}

const SHOTS = { arrow: 'arrow', bolt: 'bolt', bullet: 'speck', stone: 'boulder', needle: 'bolt', web: 'web1' } as const;

function shoot(a: Act, m: Of<'shoot'>) {
  const { S, F, t, by: p } = a;
  const h = a.hits[0];
  if (!h) return;
  const q = h.b;
  const ang = sideOf(a, h);
  const draw = m.draw * (a.scene.crit ? 1.25 : 1);
  const fin = t - draw;
  const pic = SHOTS[m.shot];
  const len = lengthOf(SIZES[m.shot], p?.r ?? 30);
  const flat = m.shot === 'bullet' || m.shot === 'stone' || m.shot === 'web';
  const shaft = (layer: 'over' | 'decal' | 'shadow', x: number, y: number, al: number, turn = ang, tint?: number, size = len) =>
    flat ? S.s(layer, pic, x, y, { w: size, a: al, rot: t * 14, ...(tint === undefined ? {} : { tint }) }) : lit(layer, x, y, al, turn, tint, size);
  // (a dark shaft on dark ground: it catches a little light)
  const lit = (layer: 'over' | 'decal' | 'shadow', x: number, y: number, al: number, turn: number, tint: number | undefined, size: number) => {
    S.tool(layer, pic, x, y, size, turn, { ay: 0.05, sx: 1.2, a: al, ...(tint === undefined ? {} : { tint }) });
    if (layer !== 'over') return;
    S.tool('fx', pic, x, y, size, turn, { ay: 0.05, sx: 1.2, a: al, tint: 0xffe6c0, add: true });
    S.s('fx', 'soft', x, y, { w: size * 1.5, sy: 0.14, ax: 0.83, rot: turn, a: al * 0.5, tint: 0xffe2b0, add: true });
  };
  const edgeOf = q.r * 0.3;
  const D = p ? Math.hypot(q.x - p.x, q.y - p.y) : 5 * UNIT;
  const from = p ? { x: p.x, y: p.y } : { x: q.x - Math.cos(ang) * 60, y: q.y - Math.sin(ang) * 60 };
  if (p) {
    const tool = lengthOf(m.len, p.r);
    const seen = clamp(t / 0.1) * (1 - between(t, draw + 0.35, draw + 0.6));
    const pull = out3(between(t, 0.1, draw - 0.04)) * (fin < 0 ? 1 : Math.max(0, 1 - fin / 0.03));
    const kick = fin > 0 ? Math.exp(-fin * 14) : 0;
    const gun = m.shot === 'bullet';
    F.face(p, ang, out3(clamp(t / 0.14)) * (1 - inOut(between(t, draw + 0.15, draw + 0.5))));
    F.move(p, ang, -8 * pull - (gun ? 18 : 9) * kick);
    const twang = fin > 0 ? Math.sin(fin * 90) * Math.exp(-fin * 18) : 0;
    const out = p.r * 0.57;
    const [bx, by] = [p.x + p.dx + Math.cos(ang) * (out - 2 * pull), p.y + p.dy + Math.sin(ang) * (out - 2 * pull)];
    if (m.tool === 'sling') {
      // (whirled round over the head, then let go)
      const g = fin < 0 ? t * 19 : ang;
      if (fin < 0.06) for (let i = 0; i < 9; i++) S.s('over', 'speck', p.x + Math.cos(g) * i * 4.6, p.y + Math.sin(g) * i * 4.6, { w: i === 8 ? 8 : 2.6, a: seen, tint: i === 8 ? 0x8a8378 : 0x6a4a2c });
      if (fin < 0) S.s('fx', 'sweepS', p.x, p.y, { w: 84, rot: g - 1, a: 0.3 * seen, add: true });
    } else if (m.tool) {
      const [layer, w] = ['over', tool] as const;
      if (/bow$|bow2$/.test(m.tool) && !/^cross|^hand/.test(m.tool)) S.s(layer, m.tool, bx, by, { w, rot: ang + 1.571 + twang * 0.05, a: seen });
      else S.tool(layer, m.tool, p.x + p.dx + Math.cos(ang) * p.r * 0.15, p.y + p.dy + Math.sin(ang) * p.r * 0.15, w, ang, { a: seen });
      // The arrow on the string.
      if (fin < 0 && t > 0.08 && !flat) shaft('over', bx + Math.cos(ang) * len * (0.62 - 0.35 * pull), by + Math.sin(ang) * len * (0.62 - 0.35 * pull), seen);
    }
    if (gun && fin > 0) {
      const [mx, my] = [p.x + Math.cos(ang) * (p.r * 0.15 + tool), p.y + Math.sin(ang) * (p.r * 0.15 + tool)];
      if (fin < 0.12) {
        S.s('fx', 'cone', mx, my, { w: 20, sy: 1.3, ay: 0.95, rot: ang + 1.571, a: 1 - fin / 0.12, add: true });
        S.s('fx', 'spark4', mx, my, { w: 60, a: 1 - fin / 0.12, tint: 0xffd890, add: true });
      }
      if (fin < 0.2) S.light(mx, my, 240, 0xffb050, 2 * (1 - fin / 0.2));
      F.dust(mx, my, fin * 0.7, ang, 9, 46, 3, 0.6, 0xd8d4cc);
    }
  }
  if (fin < 0) return;
  const speed = shotSpeed(m.shot);
  if (h.t < 0) {
    const start = p ? p.r * 0.57 + 22 : 0;
    const run = clamp((t - draw) / Math.max(0.03, a.land - draw));
    const d = start + run * Math.max(0, D - start - edgeOf);
    const [x, y] = [from.x + Math.cos(ang) * d, from.y + Math.sin(ang) * d];
    shaft('shadow', x + 7, y + 16, 0.4, ang, 0);
    flight(S, x - Math.cos(ang) * (flat ? 2 : len * 0.7), y - Math.sin(ang) * (flat ? 2 : len * 0.7), ang, m.shot === 'bullet' ? 260 : Math.min(230, d), m.power ? COLOURS[m.power].light : 0xe6eef6, 1, m.shot === 'bullet' ? 14 : 24);
    shaft('over', x, y, 1);
    if (m.power) {
      S.glow(x, y, 26, COLOURS[m.power].light, 0.6);
      S.light(x, y, 130, COLOURS[m.power].light, 1);
    }
  } else if (missed(h.strike) && !h.strike.guard) {
    // It goes past, and sticks in the ground behind.
    const past = 58 + 40 * luck(h.seed, 12);
    const off = ang + (luck(h.seed, 13) - 0.5) * 0.24;
    const k = out3(clamp((h.t * speed) / past / 1.6));
    const d = D + past * k;
    const [x, y] = [from.x + Math.cos(off) * d, from.y + Math.sin(off) * d];
    const shake = 0.16 * Math.exp(-h.t * 9) * Math.sin(h.t * 75);
    shaft(k < 1 ? 'over' : 'decal', x, y, 1, off + shake);
    if (!flat) F.dust(x, y, h.t - 0.08, ang + 3.14, 5, 18, h.seed, 0.6);
  } else if (missed(h.strike)) {
    // Off the shield, tumbling.
    const k = clamp(h.t / 0.4);
    const g = ang + 3.14 + (luck(h.seed, 14) - 0.5) * 2;
    if (k < 1) shaft('over', q.x - Math.cos(ang) * q.r + Math.cos(g) * 40 * out3(k), q.y - Math.sin(ang) * q.r + Math.sin(g) * 40 * out3(k) - Math.sin(k * 3.14) * 16, 1 - k * k, ang + k * 9);
  } else if (!flat) {
    // It stays in them for a while.
    const w = 0.16 * Math.exp(-h.t * 9) * Math.sin(h.t * 75);
    const [x, y] = [q.x + q.dx + Math.cos(ang) * -edgeOf, q.y + q.dy + Math.sin(ang) * -edgeOf];
    const al = 1 - between(h.t, 1.8, 2.3);
    shaft('shadow', x + 8, y + 12, 0.4 * al, ang + w, 0);
    shaft('over', x + Math.cos(ang) * 4, y + Math.sin(ang) * 4, al, ang + w);
  } else if (m.shot === 'web') {
    S.s('over', 'web1', q.x + q.dx, q.y + q.dy, { w: q.r * 2.6 * back(clamp(h.t / 0.2)), a: 1 - between(h.t, 0.8, 1.1), rot: h.seed });
  }
  // (the line it flew hangs in the air a moment longer)
  if (h.t >= 0 && h.t < 0.22) flight(S, q.x - Math.cos(ang) * edgeOf, q.y - Math.sin(ang) * edgeOf, ang, Math.min(260, D), m.power ? COLOURS[m.power].light : 0xe6eef6, 0.8 * (1 - h.t / 0.22), 18);
  lands(a, h, ang, { force: 0.9, amount: m.shot === 'web' ? 0 : 0.9, blunt: m.shot === 'stone', ...(flat ? {} : { cut: ang, wide: 84 }) });
}

function throws(a: Act, m: Of<'throw'>) {
  const { S, F, t, by: p } = a;
  const h = a.hits[0];
  if (!h) return;
  const q = h.b;
  const ang = sideOf(a, h);
  const wind = 0.34;
  const len = lengthOf(m.len, p?.r ?? 30);
  const z = Math.max(1, (p?.r ?? 30) / 40);
  const thing = (layer: 'over' | 'decal' | 'shadow', x: number, y: number, turn: number, al = 1, tint?: number) => S.tool(layer, m.tool, x, y, len, turn, { ay: 0.5, a: al, ...(tint === undefined ? {} : { tint }) });
  const from = p ?? { x: q.x - Math.cos(ang) * 60, y: q.y - Math.sin(ang) * 60, r: 0 };
  const D = Math.hypot(q.x - from.x, q.y - from.y);
  if (p) {
    const co = out3(clamp(t / wind));
    const sp = between(t, wind - 0.03, wind + 0.1);
    const re = inOut(between(t, wind + 0.2, wind + 0.5));
    F.face(p, ang, out3(clamp(t / 0.14)) * (1 - re));
    F.move(p, ang, (-15 * co * (1 - sp) + 22 * out3(sp)) * (1 - re));
    p.size *= 1 + 0.08 * Math.sin(between(t, wind - 0.03, wind + 0.25) * 3.14);
    p.turn += (-0.7 * co * (1 - sp) + 0.5 * sp) * (1 - re);
    if (t < wind) {
      const g = ang + 1.571 + 0.5 - 0.9 * co;
      thing('over', p.x + p.dx + Math.cos(g) * p.r * 0.7, p.y + p.dy + Math.sin(g) * p.r * 0.7, ang + (m.spin ? -1.2 * co : 0), clamp(t / 0.08));
    }
    F.dust(p.x, p.y + 12, t - wind, ang + 3.14, 7, 30, h.seed, 0.6);
  }
  if (t >= wind && h.t < 0) {
    const u = clamp((t - wind) / Math.max(0.03, a.land - wind));
    const d = mix(from.r, D - q.r * 0.3, u);
    const high = Math.sin(u * 3.14) * Math.min(26, D * 0.08);
    const [x, y] = [from.x + Math.cos(ang) * d, from.y + Math.sin(ang) * d];
    const turn = m.spin ? ang + (t - wind) * 22 : ang;
    thing('shadow', x + 6, y + 14, turn, 0.4, 0);
    if (m.spin) for (let i = 1; i < 4; i++) thing('over', x - Math.cos(ang) * i * 9, y - Math.sin(ang) * i * 9 - high, turn - i * 0.5, 0.22);
    flight(S, x - Math.cos(ang) * len * 0.35, y - Math.sin(ang) * len * 0.35 - high, ang, Math.min(200, d), m.power ? COLOURS[m.power].light : 0xe6eef6, 0.85, m.spin ? 38 : 24);
    if (m.spin) S.s('fx', 'trail', x, y - high, { w: len * 1.15, rot: turn - 1.2, a: 0.6, tint: 0xdfeaf6, add: true });
    if (m.power === 'fire') F.flame(x, y - high, 34, t, 3);
    thing('over', x, y - high, turn);
  } else if (h.t >= 0) {
    const miss = missed(h.strike) && !h.strike.guard;
    // What stays in them stays a while; the rest falls beside them, and lies there.
    if (m.sticks && !missed(h.strike)) {
      const w = 0.14 * Math.exp(-h.t * 9) * Math.sin(h.t * 70);
      thing('over', q.x + q.dx - Math.cos(ang) * (q.r * 0.3 + len * 0.3), q.y + q.dy - Math.sin(ang) * (q.r * 0.3 + len * 0.3), ang + w, 1 - between(h.t, 1.8, 2.3));
    } else {
      const g = miss ? ang + (luck(h.seed, 3) - 0.5) * 0.4 : ang + 3.14 + (luck(h.seed, 3) - 0.5) * 2.4;
      const k = clamp(h.t / 0.35);
      const far = q.r * (miss ? 1.6 : 0.9) + 16 * luck(h.seed, 5);
      const broken = m.tool === 'boulder' && !miss;
      if (!broken) thing(k < 1 ? 'over' : 'decal', q.x + Math.cos(g) * far * out3(k), q.y + Math.sin(g) * far * out3(k) - Math.sin(k * 3.14) * 12, ang + out3(k) * (m.spin ? 5 : 1.1) + h.seed);
      else for (let i = 0; i < 7; i++) {
        const an = luck(i, h.seed) * 6.28;
        const r = (12 + 30 * luck(i, h.seed + 1)) * z * out3(k);
        S.s(k < 1 ? 'over' : 'decal', 'boulder', q.x + Math.cos(an) * r, q.y + Math.sin(an) * r - Math.sin(k * 3.14) * 14, { w: len * (0.16 + 0.2 * luck(i, h.seed + 2)), rot: an * 3 + k * 4 });
      }
      F.dust(q.x + Math.cos(g) * far, q.y + Math.sin(g) * far, h.t - 0.25, g, 4, 18, h.seed + 4, 0.5);
    }
  }
  lands(a, h, ang, { force: m.tool === 'boulder' ? 1.5 : 1, blunt: m.tool === 'boulder' || !m.sticks, ...(m.sticks ? { cut: ang + (m.spin ? 0.5 : 0) } : {}) });
}

const LUNGE = 120;
/** A beast's lunge: back on its haunches, there, and back. Its own times for each kind. */
function lunge(a: Act, h: Hit, wind: number, to: number, hold: number) {
  const { F, t, by: p } = a;
  const ang = sideOf(a, h);
  if (!p) return ang;
  // (at most two squares: whoever does something from further off doesn't slide across the map)
  const far = Math.min(LUNGE, to);
  const co = out3(clamp(t / wind));
  const sp = out3(between(t, wind, wind + 0.12));
  const re = inOut(between(t, wind + 0.12 + hold, wind + 0.55 + hold));
  F.move(p, ang, (-16 * co * (1 - sp) + (far + 8) * sp) * (1 - re));
  F.face(p, ang, out3(clamp(t / 0.16)) * (1 - re));
  p.size *= 1 - 0.05 * co * (1 - sp) + 0.13 * Math.sin(clamp((t - wind) / 0.2) * 3.14);
  F.dust(p.x, p.y + 10, t - wind, ang + 3.14, 8, 34 * Math.max(1, p.r / 32), h.seed, 0.65);
  return ang;
}

function bite(a: Act) {
  const { S, F, t, by: p } = a;
  const h = a.hits[0];
  if (!h) return;
  const q = h.b;
  const W = 0.26;
  const D = p ? Math.hypot(q.x - p.x, q.y - p.y) : 0;
  const miss = missed(h.strike);
  const ang = lunge(a, h, W, Math.max(12, D - (p?.r ?? 0) * 0.75 - q.r * 0.6), 0.28);
  const z = Math.max(1, Math.min(2.4, (p?.r ?? 30) / 30)) * 1.5;
  // It holds on, and tugs.
  if (!miss && p) {
    const tug = Math.sin((t - W - 0.13) * 38) * between(t, W + 0.1, W + 0.16) * (1 - between(t, W + 0.3, W + 0.45));
    p.turn += tug * 0.16;
    F.move(q, ang + 1.57, tug * 3);
  }
  const [x, y] = [q.x - Math.cos(ang) * q.r * 0.3, q.y - Math.sin(ang) * q.r * 0.3];
  // Two curved rows of teeth that snap shut.
  if (t > W - 0.1 && h.t < 0.34) {
    const g = 19 * (1 - in3(between(t, W - 0.06, W + 0.1)));
    const al = clamp((t - W + 0.1) * 20) * (1 - between(h.t, 0.18, 0.34));
    for (const s of [-1, 1])
      for (let i = -3; i <= 3; i++) {
        const u = i / 3;
        const o = s * (g + 4 + (1 - u * u) * 7) * z;
        const ex = ang + 1.571;
        S.s('over', 'fang', x + Math.cos(ex) * u * 15 * z + Math.cos(ang) * o, y + Math.sin(ex) * u * 15 * z + Math.sin(ang) * o, { w: 8 * z * (Math.abs(i) === 2 ? 1.45 : 1), sx: i < 0 ? -1 : 1, ay: 0.15, rot: ang + (s > 0 ? 1.571 : -1.571) - s * u * 0.35, a: al, tint: h.t > 0 ? 0xb8a888 : 0xffffff });
      }
  }
  if (!miss && q.bleeds) F.blood(q.x, q.y, ang - 0.7, h.t - 0.18, 0.6, h.seed + 2);
  if (!miss) for (const s of [-1, 1]) F.gash(q.x + Math.cos(ang) * s * 11 * z, q.y + Math.sin(ang) * s * 11 * z, ang + 1.571, h.t, 62 * z, 0xff9a70);
  lands(a, h, ang, { force: 1, colour: 0xffe0c8 });
}

function claw(a: Act) {
  const { S, F, t, by: p } = a;
  const h = a.hits[0];
  if (!h) return;
  const q = h.b;
  const ang = sideOf(a, h);
  const miss = missed(h.strike);
  const z = Math.max(1, Math.min(2.4, (p?.r ?? 30) / 30));
  const gap = p ? Math.min(60, gapOf(p, q)) : 0;
  for (const [i, t0] of [[0, 0.2], [1, 0.5]]) {
    const u = t - t0;
    const d = i ? -1 : 1;
    const k = between(u, -0.18, 0);
    const s = out3(between(u, 0, 0.1));
    const r = inOut(between(u, 0.14, 0.3));
    if (p) {
      F.move(p, ang, (-13 * k * (1 - s) + (28 + gap * 0.75) * s) * (1 - r));
      p.turn += d * (-0.4 * k * (1 - s) + 0.5 * s) * (1 - r);
      p.size *= 1 + 0.1 * Math.sin(between(u, 0, 0.3) * 3.14);
    }
    if (u > 0 && u < 0.5) {
      const e = out3(clamp(u / 0.12));
      const side = d * mix(-16, 7, e) * z;
      const [x, y] = [q.x + Math.cos(ang + 1.571) * side, q.y + Math.sin(ang + 1.571) * side];
      const big = Math.sqrt(z);
      const look = { w: 88 * big, sx: d * 1.05, rot: ang + d * 0.35, sy: 0.55 + 0.45 * out3(clamp(u / 0.1)) };
      const power = a.scene.move.power;
      // (the wounds first, dark, and the light of the claws over them)
      if (!miss) S.s('over', 'clawsw', x, y, { ...look, w: 94 * big, a: clamp(u / 0.04) * (1 - between(u, 0.3, 0.5)), tint: power ? COLOURS[power].deep : 0x8c1008, blood: !power });
      for (const w of [88, 92]) S.s('fx', 'clawsw', x, y, { ...look, w: w * big, a: clamp(u / 0.03) * (1 - between(u, 0.12, 0.32)), tint: power ? COLOURS[power].hot : 0xfff2e2, add: true });
    }
    if (i && !miss) {
      F.hit(q, ang + d * 0.5, u - 0.06, 0.6);
      if (q.bleeds) F.blood(q.x, q.y, ang + d, u - 0.06, 0.8, h.seed + 3);
      F.impact(q.x, q.y, u - 0.06, 0xffe8d0, 24);
    }
  }
  if (p) F.face(p, ang, out3(clamp(t / 0.14)) * (1 - inOut(between(t, 0.7, 1.05))));
  if (p) F.dust(p.x, p.y + 12, t - 0.2, ang + 3.14, 4, 22 * z, 8, 0.4);
  lands(a, h, ang, { force: 0.8, colour: 0xffe8d0, amount: 0.9 });
}

/** A fist, a slam, the head down: weight more than edge. */
function slam(a: Act, m: Beast) {
  const { S, F, by: p } = a;
  const h = a.hits[0];
  if (!h) return;
  const q = h.b;
  const gore = m.act === 'gore';
  const D = p ? Math.hypot(q.x - p.x, q.y - p.y) : 0;
  const ang = lunge(a, h, gore ? 0.3 : 0.26, p ? Math.max(gore ? 26 : 20, D - p.r - q.r * 0.75) : 0, gore ? 0.12 : 0.06);
  const z = Math.max(1, Math.min(2.4, (p?.r ?? 30) / 30));
  const [x, y] = [q.x - Math.cos(ang) * q.r * 0.6, q.y - Math.sin(ang) * q.r * 0.6];
  if (h.t > 0 && !missed(h.strike)) {
    // (a fist makes no ring in the air; an ogre's or a dragon's does)
    if (z > 1.3) F.wave(x, y, h.t, 0.32, 46 * z * m.force, 0xffe8c8, 0.5);
    F.dust(x, y, h.t, ang, 10, 44 * z, h.seed + 5, 0.65);
    if (h.t < 0.2) S.s('fx', 'spark4', x, y, { w: 105 * z, a: 1 - h.t / 0.2, rot: ang, tint: 0xffd8a0, add: true });
    if (gore) for (const s of [-1, 1]) if (h.t < 0.24) S.s('fx', 'soft', x + Math.cos(ang + 1.571) * s * 9 * z, y + Math.sin(ang + 1.571) * s * 9 * z, { w: 70 * z, sy: 0.1, rot: ang + s * 0.12, a: 1 - h.t / 0.24, tint: 0xfff0d8, add: true });
  }
  lands(a, h, ang, { force: m.force * 1.2, blunt: !gore, amount: gore ? 1.1 : 0.4 });
}

/** A stinger, a whip, a tail, a tentacle: it curls out, strikes and is gone. */
function lash(a: Act, m: Beast) {
  const { S, t, by: p } = a;
  const h = a.hits[0];
  if (!h) return;
  const q = h.b;
  const sting = m.act === 'sting';
  const ang = lunge(a, h, 0.22, sting ? 14 : 8, 0.05);
  const z = Math.max(1, Math.min(2.2, (p?.r ?? 30) / 30));
  const name = a.scene.on[0]?.strike.with ?? '';
  const [body, shine] = /whip|chain/i.test(name) ? [0x5a3a22, 0xb08a5c] : /vine|tendril/i.test(name) ? [0x3c5a1e, 0x8cb850] : [0x5c3a44, 0xb48088];
  if (p) {
    const D = Math.hypot(q.x - p.x, q.y - p.y);
    const out = out3(between(t, 0.16, a.land)) * (1 - inOut(between(t, a.land + 0.12, a.land + 0.4)));
    const curl = 1 - between(t, 0.1, a.land);
    if (out > 0.02) {
      const n = 26;
      for (const [tint, w, off] of [[0x120a08, 1.35, 0], [body, 1, 0], [shine, 0.4, -1.6]] as const)
        for (let i = 0; i < n; i++) {
          const u = i / (n - 1);
          const d = mix(p.r * 0.6, D - q.r * 0.25, out) * u;
          const bend = Math.sin(u * 3.4 + 0.4) * 44 * z * curl + Math.sin(u * 9 - t * 26) * 6 * curl;
          S.s('over', 'speck', p.x + p.dx + Math.cos(ang) * d + Math.cos(ang + 1.571) * bend, p.y + p.dy + Math.sin(ang) * d + Math.sin(ang + 1.571) * bend + off, { w: (sting ? 9 : 13) * z * (1.1 - 0.75 * u) * w * m.force ** 0.5, tint });
        }
      if (sting) S.s('over', 'fang', p.x + p.dx + Math.cos(ang) * mix(p.r * 0.6, D - q.r * 0.25, out), p.y + p.dy + Math.sin(ang) * mix(p.r * 0.6, D - q.r * 0.25, out), { w: 9 * z, ay: 0.1, rot: ang - 1.571 });
    }
  }
  if (h.t > 0 && h.t < 0.2 && !missed(h.strike)) S.s('fx', 'spark12', q.x, q.y, { w: 62 * z, rot: ang, a: 1 - h.t / 0.2, tint: 0xffe8c8, add: true });
  lands(a, h, ang, { force: m.force, amount: sting ? 0.7 : 0.6, blunt: !sting });
}

/** A hand laid on, and what flows out of it. */
function touch(a: Act) {
  const h = a.hits[0];
  if (!h) return;
  const { S, F, t, by: p } = a;
  const power = a.scene.move.power ?? 'necrotic';
  const D = p ? Math.hypot(h.b.x - p.x, h.b.y - p.y) : 0;
  const ang = lunge(a, h, 0.24, p ? Math.max(16, D - p.r - h.b.r * 0.8) : 0, 0.16);
  if (p && t < a.land + 0.3) {
    const k = out3(clamp(t / 0.24)) * (1 - between(t, a.land, a.land + 0.3));
    const [x, y] = [p.x + p.dx + Math.cos(ang) * p.r * 0.8, p.y + p.dy + Math.sin(ang) * p.r * 0.8];
    S.glow(x, y, 26, COLOURS[power].light, 0.8 * k);
    F.gather(x, y, 14, t, k, 34, COLOURS[power].spark);
    S.light(x, y, 120, COLOURS[power].light, 1.1 * k);
  }
  lands(a, h, ang, { force: 0.8, amount: 0.3, colour: COLOURS[power].hot });
  if (!a.scene.move.power && !missed(h.strike)) flourish(a, h, power, ang);
}

/** Draws a weapon's or a beast's attack at its moment. */
export function strike(a: Act) {
  const m = a.scene.move;
  switch (m.act) {
    case 'swing':
      return swing(a, m);
    case 'thrust':
      return thrust(a, m);
    case 'shoot':
      return shoot(a, m);
    case 'throw':
      return throws(a, m);
    case 'bite':
      return bite(a);
    case 'claw':
      return claw(a);
    case 'slam':
    case 'gore':
      return slam(a, m as Beast);
    case 'sting':
    case 'lash':
      return lash(a, m as Beast);
    case 'touch':
      return touch(a);
  }
}
