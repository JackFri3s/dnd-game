// The effects of a fight as they play (board/fx/effects.ts), frame by frame, without a screen:
// how those struck and fallen lie there, less motion, blood, and that nothing flashes too fast.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Texture } from 'pixi.js';
import type { Strike } from '../../shared/protocol.ts';

// (canvases that take every stroke and show nothing)
const brush = (): unknown =>
  new Proxy(() => undefined, {
    get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : k === 'measureText' ? () => ({ width: 1 }) : brush()),
    set: () => true,
    apply: () => brush(),
  });
Object.assign(globalThis, {
  document: { createElement: () => ({ width: 0, height: 0, getContext: brush }) },
  ImageData: class {
    data: Uint8ClampedArray;
    width: number;
    height: number;
    constructor(w: number, h: number) {
      [this.width, this.height, this.data] = [w, h, new Uint8ClampedArray(w * h * 4)];
    }
  },
});
const { Effects } = await import('../../client/src/board/fx/effects.ts');
const { Stage } = await import('../../client/src/board/fx/stage.ts');
const { moveOf } = await import('../../client/src/board/fx/table.ts');
const { Timetable } = await import('../../client/src/board/fx/when.ts');
type Standing = Parameters<ConstructorParameters<typeof Effects>[0]['standing']> extends [] ? ReturnType<ConstructorParameters<typeof Effects>[0]['standing']>[number] : never;

let now = 1e6;
Date.now = () => now;
const U = 60;
const pic = { width: 64, height: 64 } as Texture;

/** Two of them, a square apart (or `far` squares), and what plays on their map. */
function map(o: { far?: number; still?: boolean; calm?: boolean; blood?: boolean; down?: boolean; lie?: boolean } = {}) {
  const who = (id: string, x: number): Standing => ({ id, x, y: 12, a: 0, span: 1, w: 1, pic, down: id === 'b' && !!o.down, bleeds: true });
  const [a, b] = [who('a', 12), who('b', 12 + (o.far ?? 1))];
  const ball = { id: 'ball', shape: 'sphere', sizeFt: 20, rangeFt: 150, origin: { x: 12, y: 12 }, target: { x: b.x, y: 12 }, g: { kind: 'circle', cx: b.x, cy: 12, r: 4 } };
  // (the same reach as a cone and as a line, from the one who casts)
  const shaped = (id: string, shape: string, points: [number, number][]) => ({ ...ball, id, shape, g: { kind: 'poly', points: points.map(([x, y]) => ({ x, y })) } });
  const areas = [ball, shaped('cone', 'cone', [[12, 12], [20, 8], [20, 16]]), shaped('line', 'line', [[12, 11.5], [24, 11.5], [24, 12.5], [12, 12.5]])];
  const plan = new Timetable();
  const fx = new Effects({ place() {}, standing: () => [a, b], light: () => 0xffffff, redraw() {}, still: () => !!o.still });
  const spec = { scenes: [] as never[], walls: [], roofs: [], areas: areas.map((x) => x.id), fight: true, calm: !!o.calm, blood: o.blood ?? true, small: false };
  let n = 0;
  return {
    fx, a, b, spec,
    /** Something happens; it plays for `ms`, `each` told of every frame. */
    play(strikes: Partial<Strike>[], ms: number, each: (t: number) => void = () => {}, step = 40) {
      const id = `r${now}${n++}`;
      const timed = plan.plan(strikes.map((s) => ({ id, by: 'a', to: 'b', how: 'melee', with: 'Longsword', weapon: 'longsword', result: 'hit', damage: 5, ...s, at: now }) as Strike & { at: number }), {
        spot: (i) => (i === 'a' ? a : b), area: (i) => areas.find((x) => x.id === i) as never,
      });
      const [{ scene }] = timed;
      fx.update({ ...spec, scenes: [scene as never] });
      const from = now;
      while (now < from + ms) {
        now += step;
        fx.tick(now);
        each(now - from);
      }
      return scene;
    },
    end() {
      fx.destroy();
    },
  };
}
const off = (p: { dx: number; dy: number } | null) => (p ? Math.hypot(p.dx, p.dy) / U : 0);

test('someone lying there who is struck again stays where they fell', () => {
  const m = map({ down: true });
  const lay = m.fx.pose('b', true)!;
  const at = { ...lay };
  let most = 0;
  for (const result of ['hit', 'crit', 'miss'] as const) m.play([{ result }], 5000, () => (most = Math.max(most, off(m.fx.pose('b', true)))));
  m.play([{ weapon: undefined, with: 'Claw' }], 5000, () => (most = Math.max(most, off(m.fx.pose('b', true)))));
  assert.ok(most < 1, `moved ${most} squares`);
  const end = m.fx.pose('b', true)!;
  assert.deepEqual([end.dx, end.dy, end.turn], [at.dx, at.dy, at.turn]);
  m.end();
});

test('who falls lies there afterwards, and stands at once when it is taken back', () => {
  const m = map();
  m.play([{ fell: true }], 700, () => (m.b.down = !m.fx.holds('b')));
  assert.ok(m.fx.pose('b', true)!.fall > 0.9);
  m.b.down = false;
  now += 40;
  m.fx.tick(now);
  assert.equal(m.fx.pose('b', false), null);
  // The next time they fall for good.
  m.play([{ fell: true }], 6000, () => (m.b.down = !m.fx.holds('b')));
  const lies = m.fx.pose('b', true)!;
  assert.ok(lies.fall === 1 && off(lies) > 0.1 && off(lies) < 1);
  m.end();
});

test('the map is told when a blow has landed, however few frames there are', () => {
  for (const step of [16, 450, 1500]) {
    const m = map();
    let told = false;
    m.play([{}], 5000, () => (told ||= m.fx.changed), step);
    assert.ok(told, `frames of ${step} ms`);
    m.end();
  }
});

test('with less motion an area still shows, and keeps its outline', () => {
  const m = map({ far: 6, still: true });
  let most = 0;
  m.play([{ how: 'cast', to: 'a', with: 'Fireball', spell: 'fireball', areaId: 'ball', result: 'info', damage: 0 }], 4000, () => {
    assert.equal(m.fx.fills('ball'), false);
    most = Math.max(most, (m.fx as unknown as { stage: { pieces: number } }).stage.pieces);
  }, 40);
  assert.ok(most > 0);
  m.end();
});

test('nobody lunges further than two squares', () => {
  for (const more of [{ with: 'a clever idea', weapon: undefined, damageType: 'bludgeoning' }, { with: 'Bite', weapon: undefined }, { with: 'Longsword' }, { with: 'Touch', weapon: undefined }]) {
    const m = map({ far: 10 });
    let most = 0;
    m.play([more], 3000, () => (most = Math.max(most, off(m.fx.pose('a', false)))));
    assert.ok(most > 0.2 && most < 2.3, `${more.with}: ${most}`);
    m.end();
  }
});

test('blood goes when it is switched off, and none comes', () => {
  const left = (m: ReturnType<typeof map>) => (m.fx as unknown as { stage: { marks: { kept: { o: { blood?: boolean } }[] }[] } }).stage.marks.flatMap((x) => x.kept).filter((k) => k.o.blood).length;
  const m = map();
  m.play([{}], 4000);
  assert.ok(left(m) > 5);
  m.fx.update({ ...m.spec, blood: false });
  assert.equal(left(m), 0);
  m.end();
});

// ---- flashes

/** Every different look a weapon, a monster's attack or a spell can have, once. */
function looks(): [string, Partial<Strike>[], number][] {
  const data = JSON.parse(readFileSync(new URL('../../client/src/rules/srd-2024.json', import.meta.url), 'utf8'));
  const out: [string, Partial<Strike>[], number][] = [];
  for (const s of data.spells as { index: string; name: string; area?: unknown; damage?: { type?: string } }[]) {
    const spell = { with: s.name, spell: s.index, weapon: undefined, damageType: s.damage?.type };
    if (s.area) out.push([`${s.index} (area)`, [{ ...spell, how: 'cast', to: 'a', areaId: 'ball', damage: 0, result: 'info' }, { ...spell, how: 'spell', areaId: 'ball', result: 'failed' }], 6]);
    else out.push([s.index, [{ ...spell, how: s.damage ? 'spell' : 'cast', ...(s.damage ? {} : { damage: 0, result: 'info' }) }], 4]);
  }
  for (const type of ['fire', 'cold', 'lightning', 'thunder', 'acid', 'poison', 'necrotic', 'radiant', 'force', 'psychic'])
    out.push([`${type} weapon`, [{ damageType: type, result: 'crit' }], 1], [`${type} area`, [{ how: 'cast', to: 'a', with: 'Breath', weapon: undefined, damageType: type, areaId: 'ball', damage: 0, result: 'info' }], 6]);
  for (const type of ['fire', 'cold', 'lightning', 'thunder', 'poison', 'radiant'])
    for (const areaId of ['cone', 'line']) out.push([`${type} ${areaId}`, [{ how: 'cast', to: 'a', with: 'Breath', weapon: undefined, damageType: type, areaId, damage: 0, result: 'info' }, { how: 'spell', with: 'Breath', weapon: undefined, damageType: type, areaId, result: 'failed' }], 5]);
  for (const [spell, damageType] of [['eldritch-blast', 'force'], ['scorching-ray', 'fire'], ['chain-lightning', 'lightning']])
    out.push([`${spell}, four in a row`, Array.from({ length: 4 }, () => ({ how: 'spell', with: spell, spell, weapon: undefined, damageType })), 4]);
  out.push(['Bite', [{ with: 'Bite', weapon: undefined }], 1], ['Slam', [{ with: 'Slam', weapon: undefined }], 1], ['musket', [{ how: 'ranged', weapon: 'musket', with: 'Musket' }], 5]);
  const met = new Set<string>();
  return out.filter(([, [s, more], far]) => {
    const key = `${far} ${JSON.stringify([moveOf({ how: 'melee', with: 'Longsword', weapon: 'longsword', result: 'hit', damage: 5, ...s } as Strike), s.result, s.areaId, !!more])}`;
    return !met.has(key) && met.add(key);
  });
}

/** How bright each square of the map is in one frame, roughly: the ground, and every picture of the effects over it. */
const N = 26;
function brightness(m: ReturnType<typeof map>, seen: Drawn[]): Float64Array {
  const own = new Float64Array(N * N);
  const light = new Float64Array(N * N);
  const stage = (m.fx as unknown as { stage: { lights: { x: number; y: number; r: number; k: number; colour: number }[] } }).stage;
  const luma = (c: number) => (0.21 * ((c >> 16) & 255) + 0.72 * ((c >> 8) & 255) + 0.07 * (c & 255)) / 255;
  for (const l of stage.lights) {
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const q = Math.max(0, 1 - Math.hypot((i + 0.5) * U - l.x, (j + 0.5) * U - l.y) / l.r);
      if (q) light[j * N + i] += Math.min(2.6, l.k) * luma(l.colour) * q * q * (3 - 2 * q);
    }
  }
  for (const { x, y, w, h, a, tint, name } of seen) {
    // (soft light and fire fill about a third of their picture, bolts and rings much less)
    const full = a * luma(tint) * (/^(bolt|zap|arc|fork|ring|hoop|circ|spark)/.test(name) ? 0.12 : 0.35);
    const [i0, i1, j0, j1] = [Math.max(0, Math.floor((x - w / 2) / U)), Math.min(N - 1, Math.floor((x + w / 2) / U)), Math.max(0, Math.floor((y - h / 2) / U)), Math.min(N - 1, Math.floor((y + h / 2) / U))];
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const part = ((Math.min(x + w / 2, (i + 1) * U) - Math.max(x - w / 2, i * U)) * (Math.min(y + h / 2, (j + 1) * U) - Math.max(y - h / 2, j * U))) / U / U;
      own[j * N + i] += full * Math.max(0, part);
    }
  }
  return own.map((v, i) => Math.min(1, 0.14 * (1 + light[i]) + v));
}
interface Drawn { x: number; y: number; w: number; h: number; a: number; tint: number; name: string }

/** The most flashes in any second, on more than `area` squares at once: there and back by a tenth of full brightness is one. */
function flashes(frames: Float64Array[], step: number, area: number): number {
  const turns: number[][] = Array.from({ length: N * N }, () => []);
  for (let c = 0; c < N * N; c++) {
    // (the last turning point, and which way it goes since)
    let [low, high, way] = [frames[0][c], frames[0][c], 0];
    for (const [t, f] of frames.entries()) {
      const v = f[c];
      [low, high] = [Math.min(low, v), Math.max(high, v)];
      const next = way >= 0 && high - v >= 0.1 && v < 0.8 ? -1 : way <= 0 && v - low >= 0.1 && low < 0.8 ? 1 : 0;
      if (!next) continue;
      turns[c].push(t);
      [low, high, way] = [v, v, next];
    }
  }
  let most = 0;
  for (let t = 0; t < frames.length; t++) {
    const counts = turns.map((all) => all.filter((x) => x >= t && x < t + 1000 / step).length / 2).sort((x, y) => y - x);
    most = Math.max(most, counts[area - 1]);
  }
  return most;
}

const STEP = 33;
function watch(strikes: Partial<Strike>[], far: number, calm: boolean) {
  const m = map({ far, calm });
  const frames: Float64Array[] = [];
  let seen: Drawn[] = [];
  const proto = Stage.prototype as unknown as Record<'s' | 'wide', (...a: unknown[]) => void>;
  const { s, wide } = proto;
  const note = (layer: string, name: unknown, x: number, y: number, o: { w: number; a?: number; sx?: number; sy?: number; tint?: number; add?: boolean; own?: boolean }) => {
    if ((o.add || o.own) && layer !== 'light') seen.push({ x, y, w: Math.abs(o.w * (o.sx ?? 1)), h: Math.abs(o.w * (o.sy ?? 1)), a: Math.min(1, o.a ?? 1), tint: o.tint ?? 0xffffff, name: String(name) });
  };
  proto.s = function (...a) { note(...(a as Parameters<typeof note>)); s.apply(this, a); };
  proto.wide = function (...a) { if ((this as unknown as { clip: unknown }).clip) note(...(a as Parameters<typeof note>)); wide.apply(this, a); };
  try {
    m.play(strikes, 3200, () => { frames.push(brightness(m, seen)); seen = []; }, STEP);
  } finally {
    Object.assign(proto, { s, wide });
    m.end();
  }
  return frames;
}

test('no effect flashes more than three times a second over a wide part of the map, and with calm effects nowhere', () => {
  const bad: string[] = [];
  for (const [name, strikes, far] of looks()) {
    // (six squares are a tenth of what a phone shows; on the Main Screen that is far less)
    const wide = flashes(watch(strikes, far, false), STEP, 6);
    if (wide > 3) bad.push(`${name}: ${wide} a second`);
    const calm = flashes(watch(strikes, far, true), STEP, 1);
    if (calm > 2) bad.push(`${name}, calm: ${calm} a second`);
    if (process.env.SHOW) console.log(name, wide, calm);
  }
  // (lightning that changes its picture asks Stage.step which one: always the same with calm effects)
  for (const f of ['spells', 'weapons', 'pieces']) assert.doesNotMatch(readFileSync(new URL(`../../client/src/board/fx/${f}.ts`, import.meta.url), 'utf8'), /Math\.floor\([tb] \*/, f);
  assert.deepEqual(bad, []);
});
