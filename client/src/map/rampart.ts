// The wall round a village, a town or a city, built up piece by piece as a mason or a carpenter
// would. Stone: a dark foot in damp earth, fallen stones and weeds, the outer face of coursed blocks with buttresses,
// a walk of worn slabs, battlements of single blocks, square towers, gatehouses with their doors,
// portcullis and murder holes, stairs. Logs: a row of sharpened trunks, each its own, lashed to a
// rail, with a planked walk on beams behind them (or lookout platforms on posts). What it is made
// of is in shared/places.ts ('rampart'); shared/rampart.ts works its shapes out, for the rules and
// for here. Everything small comes from the map's seed, so every screen draws the same. Without the
// art the same pieces are drawn as plain shapes.

import { hashKey } from '../../../shared/art.ts';
import { dist, type Point } from '../../../shared/geometry.ts';
import type { Place } from '../../../shared/places.ts';
import { makeRng } from '../../../shared/random.ts';
import { alongside, ditchBridge, gatePoint, guardRooms, parapetOf, rampartRim, strip, wallTemper, type Rampart, type Rim, type Temper } from '../../../shared/rampart.ts';
import { distToSegment, pointInPoly, rect } from '../../../shared/shapes.ts';
import type { CoatRef } from '../board/coat.ts';
import { climateOf } from './climate.ts';
import type { Layer, Spot } from './art.ts';
import { CLOTH, DEVICE_COUNT, FINDS, FIND_LONG, LOG_FINDS, TOWER_USES, banner, box, find, fallen, frame, guardRoom, shelter, tower, type At, type Find, type WallRoof } from './rampart-finds.ts';
import { LIGHT, circleD, len, lineD, norm, polyD, smoothBlob, sub } from './svg.ts';

/** How wide the kerb is, on the side of the houses. */
const KERB = 0.3;
/** How tall the battlements stand over the walk (for the shadows of the hour). */
export const BATTLEMENT_HEIGHT = 0.8;

/** Places where it has seen fighting, or nobody has looked after it: more broken blocks. */
/** Places where it was fought over not long ago: ladders, arrows, stones thrown at it. */
const FOUGHT = /\bwar|siege|attack|burn|battle|raid|invad/i;
const WORN = /war|siege|ruin|abandon|haunt|curs|desolat|burn|attack|undead|plague/i;

/** An outline moved inwards by `d`, corner for corner (the inside on its right hand). */
const alongLoop = (pts: Point[], d: number): Point[] =>
  pts.map((p, i) => {
    const u = norm(sub(p, pts[(i + pts.length - 1) % pts.length]));
    const v = norm(sub(pts[(i + 1) % pts.length], p));
    const k = Math.max(0.3, 1 + u.x * v.x + u.y * v.y);
    return { x: p.x - ((u.y + v.y) / k) * d, y: p.y + ((u.x + v.x) / k) * d };
  });

/** The shape drawn for a picture without the art: round things, blocks and boards; the small stuff not at all. */
const plainShape = (key: string, p: Point, w: number, h: number, a: number) =>
  /brazier|barrel|spike|post|cauldron/.test(key) ? circleD(p.x, p.y, w * 0.47) : h && !/ivy|moss|spear|quiver|flag|ballista|rubble|winch|stairs/.test(key) ? polyD(rect(p.x, p.y, w * 0.94, h * 0.94, a)) : '';

/** Path data by layer name; what turns with the wall also by its direction. */
export class Pass {
  readonly d = new Map<string, string>();
  readonly turned = new Map<string, Map<number, string>>();
  readonly tag: string;
  constructor(tag: string) {
    this.tag = tag;
  }
  put(name: string, d: string) {
    this.d.set(name, (this.d.get(name) ?? '') + d);
  }
  lay(name: string, a: number, d: string) {
    const by = this.turned.get(name) ?? new Map<number, string>();
    this.turned.set(name, by);
    const deg = ((Math.round((a * 180) / Math.PI / 3) * 3) % 360 + 360) % 360;
    by.set(deg, (by.get(deg) ?? '') + d);
  }
  /** One layer of plain shapes. */
  flat(name: string): Layer {
    return { d: this.d.get(name) ?? '', className: `v-rp-${name}` };
  }
  /** One layer only on the plain map. */
  plain(name: string): Layer {
    return { ...this.flat(name), when: 'plain' };
  }
  /** One layer of plain shapes that the art's pictures replace. */
  art(name: string): Layer {
    return { ...this.flat(name), art: this.group(name) };
  }
  /** Snow lying there, thinner at its rim. */
  snow(name: string): Layer[] {
    const d = this.d.get(name) ?? '';
    return [
      { d, className: 'v-rp-snow-rim', width: name === 'cap' ? 0.1 : 0.2 },
      { d, className: 'v-rp-snow', tex: 'ground:sand', coat: 'snowfield' },
    ];
  }
  tiled(name: string, tex: string, coat?: CoatRef): Layer[] {
    return [...(this.turned.get(name) ?? [])].map(([deg, d]): Layer => ({ d, className: `v-rp-${name}`, tex, rot: (deg * Math.PI) / 180, ...(coat ? { coat } : {}) }));
  }
  group(name: string) {
    return `rampart-${this.tag}-${name}`;
  }
}

/** Everything of the walls of a place: its layers, in order, and the pictures that go with them. */
export function rampartLayers(walls: Rampart[], place: Pick<Place, 'kind' | 'seed' | 'context'>): { layers: Layer[]; spots: Spot[]; roofs: WallRoof[] } {
  if (!walls.length) return { layers: [], spots: [], roofs: [] };
  // (worked out once a map: the map, its shadows and its light all ask)
  // (unchanged features keep their object from one map to the next: the country and the words may still differ)
  const as = `${place.seed}|${climateOf(place)}|${place.context?.mood}|${place.context?.description}`;
  const known = built.get(walls[0]);
  if (known?.as === as) return known;
  const layers: Layer[] = [];
  const spots: Spot[] = [];
  const roofs: WallRoof[] = [];
  walls.forEach((f, i) => {
    const b = new Builder(f, place, i);
    if (f.kind === 'stone') b.stone();
    else b.logs();
    layers.push(...b.layers.filter((l) => l.d || l.art));
    spots.push(...b.spots);
    roofs.push(...b.roofs);
  });
  const out = { as, layers, spots, roofs };
  built.set(walls[0], out);
  return out;
}
const built = new WeakMap<Rampart, { as: string; layers: Layer[]; spots: Spot[]; roofs: WallRoof[] }>();

/** The roofs on a place's walls that someone stands under (or all of them): by id, lifted as a house's is. */
export function openWallRoofs(place: Pick<Place, 'kind' | 'features' | 'seed' | 'context'>, people: (Point & { up?: number })[] | 'all'): string[] {
  const walls = place.features.filter((f): f is Rampart => f.t === 'rampart');
  return rampartLayers(walls, place).roofs.filter((r) => people === 'all' || people.some((p) => !p.up === !!r.inside && pointInPoly(p, r.poly))).map((r) => r.id);
}

/** Where fires burn on the walls (braziers and cauldrons): only to draw their light at night. */
export function wallFires(place: Pick<Place, 'kind' | 'features' | 'seed' | 'context'>): Point[] {
  const walls = place.features.filter((f): f is Rampart => f.t === 'rampart');
  return rampartLayers(walls, place).spots.filter((s) => s.keys[0] === 'wall-brazier').map(({ x, y }) => ({ x, y }));
}

export class Builder {
  readonly layers: Layer[] = [];
  readonly spots: Spot[] = [];
  readonly f: Rampart;
  readonly rng: () => number;
  /** 0 to 1: how much of it is broken. */
  readonly worn: number;
  /** How old it looks: 0 well kept, 1 worn, 2 ancient. */
  readonly age: number;
  readonly half: number;
  readonly flag: number;
  readonly roofs: WallRoof[] = [];
  readonly foot = new Pass('foot');
  readonly top = new Pass('top');
  readonly up = new Pass('stairs');
  /** What stands over the battlements: timber, canvas, banners. */
  readonly over = new Pass('over');
  /** Pieces of its own (a guard room), each with its own pictures. */
  pass = (name: string) => new Pass(`${this.tag}-${name}`);
  readonly temper: Temper;
  /** The town's own: its device, and the covering of the roofs on its walls. */
  readonly device: number;
  tiles: 'tile-red' | 'tile-brown' | 'wood' | 'thatch';
  readonly tag: string;
  /** Stretches closed again with other stone, or freshly laid: from, to, and that stone. */
  private mended: { a: Point; b: Point; coat: () => CoatRef }[] = [];
  /** Where battlements are gone (a tower's fallen corner). */
  private gone: { c: Point; r: number }[] = [];
  readonly snow: boolean;
  readonly desert: boolean;
  readonly fought: boolean;
  /** How many lookouts it has so far (each its own). */
  private looks = 0;
  /** How many steps its stairs have. */
  private treads = 0;

  constructor(f: Rampart, place: Pick<Place, 'kind' | 'seed' | 'context'>, i: number) {
    this.f = f;
    this.rng = makeRng((place.seed ^ hashKey(`rampart${i}`)) >>> 0);
    this.worn = WORN.test(`${place.context?.mood ?? ''} ${place.context?.description ?? ''}`) ? 0.5 : 0.16;
    this.tag = `wall${i}`;
    this.temper = wallTemper(place.seed, `${place.context?.mood ?? ''} ${place.context?.description ?? ''}`);
    this.age = this.temper === 'patched' ? 2 : this.temper === 'kept' ? 0 : 1;
    this.device = Math.floor(this.rng() * DEVICE_COUNT);
    this.tiles = f.kind === 'logs' ? (this.rng() < 0.6 ? 'thatch' : 'wood') : this.temper === 'patched' ? 'wood' : this.rng() < 0.5 ? 'tile-red' : 'tile-brown';
    this.half = f.thick / 2;
    this.snow = climateOf(place) === 'snow';
    this.desert = climateOf(place) === 'desert';
    this.fought = FOUGHT.test(`${place.context?.description ?? ''} ${place.context?.mood ?? ''}`);
    // (in the desert roofs of palm leaves)
    if (this.desert) this.tiles = 'thatch';
    this.flag = Math.floor(this.rng() * 4);
  }

  // ---- little helpers ----

  some(k: number) {
    return this.rng() < k;
  }
  span(a: number, b: number) {
    return a + this.rng() * (b - a);
  }
  /** A picture (and the plain shape drawn for it without the art). */
  set(pass: Pass, name: string, keys: string[], p: Point, w: number, h: number, a: number, more: Partial<Spot> = {}) {
    // (what came down is of the same old stone)
    if (this.f.kind === 'stone' && !more.coat && /^wall-(rubble|block)$/.test(keys[0])) more = { ...more, coat: this.old('hewn', Math.min(1, this.age) * 8) };
    // (fallen masonry lies as a heap of blocks; the odd stone half sunk in the ground)
    if (keys[0] === 'wall-rubble') return this.heap(pass, name, p, w);
    if (pass === this.foot && w > 0.24 && /^(stone|rock)$/.test(keys[0])) this.sunk(p, w * 0.4);
    if ((this.snow || this.desert) && (keys[0] === 'wall-moss' || keys[0] === 'wall-ivy')) return;
    // (a thousandth of a square is fine enough, and keeps the drawing small)
    const n3 = (v: number) => Math.round(v * 1000) / 1000;
    this.spots.push({ group: pass.group(name), keys, x: n3(p.x), y: n3(p.y), w: n3(w), h: n3(h), a: n3(a), ...more });
    if (this.snow && /^(high|low|trunks|posts|buttress)$/.test(name)) this.cap(pass, p, w, h, a);
    pass.put(name, plainShape(keys[0], p, w, h, a));
    if (keys[0] === 'wall-brazier') pass.put('embers', circleD(p.x, p.y, w * 0.26));
  }
  /** Blocks come down from the wall, thrown together: bigger ones below, chips round them. */
  private heap(pass: Pass, name: string, p: Point, w: number) {
    const n = Math.max(3, Math.round(2 + w * 3.4));
    if (pass === this.foot) this.sunk(p, w * 0.42);
    const loose = this.f.kind !== 'stone';
    for (let i = 0; i < n; i++) {
      const [t, far] = [this.span(0, 6.3), Math.sqrt(i / n) * w * 0.48];
      const s = Math.max(0.12, (0.34 - (0.18 * i) / n) * Math.min(1.25, 0.6 + w * 0.5) * this.span(0.75, 1.15));
      const c = { x: p.x + Math.cos(t) * far, y: p.y + Math.sin(t) * far };
      if (loose) this.set(pass, name, ['pebbles'], c, s, 0, t, { fit: true });
      else this.set(pass, name, ['wall-block'], c, s * this.span(1, 1.5), s, this.span(0, 6), { coat: this.old('hewn', Math.floor(this.rng() * 8)) });
    }
    // (dirt and damp over them, like the ground they lie in)
    if (pass === this.foot && !loose) for (let i = 0; i < 2; i++) pass.put('grime', circleD(p.x + this.span(-0.1, 0.2) * w, p.y + this.span(-0.1, 0.2) * w, w * this.span(0.35, 0.7)));
  }
  /** The ground round a stone lying in it: its shadow away from the light, dark earth close about. */
  private sunk(p: Point, r: number) {
    this.foot.put('sunk0', circleD(p.x + 0.03, p.y + 0.03, r * 1.4));
    this.foot.put('sunk1', circleD(p.x + 0.08, p.y + 0.08, r * 1.12));
  }
  /** Snow on top of a block or a trunk: most of it, blown off on one side. */
  private cap(pass: Pass, p: Point, w: number, h: number, a: number) {
    const round = w === h;
    if (this.some(round ? 0.3 : 0.12)) return;
    const at = frame(p, a);
    const [x, y] = [this.span(-0.08, 0.08) * w, this.span(-0.08, 0.08) * h];
    const n = 12;
    const pts = Array.from({ length: n }, (_, i) => {
      const t = (i / n) * Math.PI * 2;
      // (filling a block out to its corners)
      const [c, s] = [Math.cos(t), Math.sin(t)];
      const k = round ? 0.34 * this.span(0.7, 1.1) : (0.47 / Math.max(Math.abs(c), Math.abs(s))) * this.span(0.82, 1.04);
      return at(x + c * k * w, y + s * k * h);
    });
    pass.put('cap', smoothBlob(pts));
  }
  /** Snow drifted against an edge (the walk side of it), in broken stretches. */
  private drift(pass: Pass, at: At, L: number, q: number, side: number, deep: number) {
    if (!this.snow) return;
    for (let t = this.span(-0.3, 1); t < L - 0.6; ) {
      const l = Math.min(L - t, this.span(1.6, 5));
      const n = Math.max(4, Math.round(l / 0.5));
      const pts = [at(t, q)];
      for (let i = 0; i <= n; i++) pts.push(at(t + (l * i) / n, q + side * deep * Math.sin((Math.PI * (i + 0.6)) / (n + 1.2)) * this.span(0.45, 1.05)));
      pts.push(at(t + l, q));
      pass.put('drift', smoothBlob(pts));
      t += l + this.span(0.2, 1.4);
    }
  }
  /** What an attack left along its outside: a ladder still leaning there or thrown down, soot, stones hurled at it, arrows. */
  private siege(a: Point, b: Point, at: At, L: number, far: number) {
    const { foot, top } = this;
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const over = ditchBridge(this.f);
    const free = (p: Point, room: number) => !this.inWay(p, room) && !(over && distToSegment(p, over.a, over.b) < over.w / 2 + room);
    const arrow = (pass: Pass, p: Point) => {
      const t = ang + Math.PI / 2 + this.span(-0.6, 0.6);
      const [c, k, l] = [Math.cos(t), Math.sin(t), this.span(0.5, 0.7)];
      const end = { x: p.x + c * l, y: p.y + k * l };
      pass.put('arrows', lineD(p, end));
      for (const e of [-0.06, 0.06]) pass.put('feathers', lineD({ x: end.x - k * e, y: end.y + c * e }, { x: end.x - c * 0.16, y: end.y - k * 0.16 }));
    };
    for (let t = this.span(1.5, 5); t < L - 1; t += this.span(5, 9) * far) {
      const q = at(t, -1.1);
      if (!free(q, 1.6)) continue;
      const k = this.rng();
      if (k < 0.34 && t > 2 && t < L - 2) {
        const leans = this.some(0.6);
        this.set(this.over, 'poles', ['furniture:ladder'], leans ? at(t, -0.65) : at(t, -1.7), 0.95, 3.1, ang + (leans ? this.span(-0.2, 0.2) : Math.PI / 2 + this.span(-0.4, 0.4)));
      } else if (k < 0.7) {
        this.stain('scorch', at(t, -1.3), this.span(1, 1.6), foot);
        for (let i = 0; i < 4; i++) this.set(foot, 'bits', i ? ['wall-rubble'] : ['rock', 'stone'], at(t + this.span(-1, 1), -this.span(0.8, 1.9)), this.span(0.7, i ? 1.2 : 1.5), 0, this.span(0, 6), { fit: true });
      }
      for (let i = 0; i < 6; i++) {
        const p = at(t + this.span(-2.4, 2.4), -this.span(0.8, 3));
        if (free(p, 0.4)) arrow(foot, p);
      }
      for (let i = 0; i < 2; i++) arrow(top, at(Math.min(L - 0.5, Math.max(0.5, t + this.span(-2, 2))), this.span(1.5, this.f.thick - 0.7)));
    }
  }
  /** Whether a point lies in a gate's way through, or right before it. */
  private inWay(p: Point, room = 0.4) {
    return this.f.gates.some((g) => {
      const d = sub(p, g);
      const t = d.x * Math.cos(g.a) + d.y * Math.sin(g.a);
      const q = -d.x * Math.sin(g.a) + d.y * Math.cos(g.a);
      return Math.abs(t) < g.w / 2 + room && Math.abs(q) < g.d / 2 + 5;
    });
  }

  // ---- stone: one building, its floor and its battlements round one outline ----

  /** A soft stain on the floor (damp, soot, old oil), darker in its middle. */
  stain(name: 'damp' | 'scorch' | 'trodden' | 'dust', c: Point, r: number, pass = this.top) {
    const ring = Array.from({ length: 7 }, () => this.span(0.6, 1.2));
    for (const [i, m] of (name === 'damp' ? [1, 0.6] : [1, 0.86, 0.72, 0.58, 0.44]).entries()) pass.put(`${name}${i}`, smoothBlob(ring.map((e, j) => ({ x: c.x + Math.cos((j / 7) * Math.PI * 2) * r * e * m, y: c.y + Math.sin((j / 7) * Math.PI * 2) * r * e * m }))));
  }
  private stains = (pass: Pass, name: 'damp' | 'scorch' | 'trodden' | 'dust'): Layer[] => [0, 1, 2, 3, 4].map((i) => ({ d: pass.d.get(`${name}${i}`) ?? '', className: `v-rp-${name}` }));

  /** Which stone the coats show (board/coat.ts): sandstone in the desert, frosted in the snow. */
  private get stoneOf() {
    return this.desert ? 100 : this.snow ? 200 : 0;
  }
  /** Old stone as this wall is built of. */
  private old(coat: 'slabs' | 'hewn', n: number): CoatRef {
    return `${coat}~${n + this.stoneOf}`;
  }
  /** The coat of a block of the wall: old as the wall is, each worn in one of eight ways. */
  private hewn(p?: Point): CoatRef {
    const m = p && this.mended.find((x) => distToSegment(p, x.a, x.b) < 0.9);
    return m ? m.coat() : this.old('hewn', (this.age === 2 && this.some(0.65) ? 1 : this.age) * 8 + Math.floor(this.rng() * 8));
  }
  /** Stone fresh from the mason. */
  fresh = (): CoatRef => `hewn~${Math.floor(this.rng() * 8) + this.stoneOf}`;

  stone() {
    const { f, half, top, foot } = this;
    const deep = parapetOf(f);
    const rim = rampartRim(f);
    for (const loop of rim) top.put('rim', polyD(loop.map((r) => r.a)));

    // ---- the floor, laid along each stretch; at a corner two layings meet in the tower ----
    const runs = [...f.lines.flatMap((l) => l.slice(1).map((q, i) => [l[i], q])), ...f.gates.map((g) => [gatePoint(g, -g.len / 2, 0), gatePoint(g, g.len / 2, 0)])];
    const angleBy = (p: Point) => {
      const [a, b] = runs.reduce((x, y) => (distToSegment(p, y[0], y[1]) < distToSegment(p, x[0], x[1]) - 0.001 ? y : x));
      return Math.atan2(b.y - a.y, b.x - a.x);
    };
    const lay = (poly: Point[], ang: number) => {
      top.put('base', polyD(poly));
      top.lay('floor', ang, polyD(poly));
    };
    for (const l of f.lines) strip(l, -half, half).forEach((poly, i) => lay(poly, Math.atan2(l[i + 1].y - l[i].y, l[i + 1].x - l[i].x)));
    for (const t of f.towers)
      for (const e of [-1, 1]) {
        const at = frame(t, t.a);
        lay(box(at, e < 0 ? -t.w / 2 : 0, e < 0 ? 0 : t.w / 2, -t.d / 2, t.d / 2), angleBy(at((e * t.w) / 2.5, t.d / 2)));
      }
    for (const g of f.gates) if (g.top) this.gate(g, lay);

    // (a town's wall: its towers a few steps up from the walk, their floor nearer the light)
    const inWalk = f.lines.flatMap((l) => strip(l, deep - half + 0.1, half - KERB - 0.05));
    const keeps = f.gates.filter((g) => g.rooms).map((g) => ({ ...g, w: g.len }));
    for (const t of [...f.towers, ...keeps]) {
      const q = rect(t.x, t.y, t.w, t.d, t.a);
      const level = (t as { rooms?: boolean }).rooms ? f.towers : keeps;
      top.put('raised', polyD(q));
      q.forEach((a, i) => {
        const b = q[(i + 1) % 4];
        const L = dist(a, b);
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        const at = frame(a, ang);
        const on = (t: number) => inWalk.some((s) => pointInPoly(at(t, -0.3), s) && pointInPoly(at(t, -0.62), s)) && !level.some((o) => pointInPoly(at(t, -0.3), rect(o.x, o.y, o.w, o.d, o.a)));
        for (let t0 = 0.05; t0 < L; t0 += 0.1) {
          if (!on(t0)) continue;
          let t1 = t0;
          while (t1 + 0.1 < L && on(t1 + 0.1)) t1 += 0.1;
          if (t1 - t0 > 1)
            for (const [n, far] of [0.7, 0.35].entries()) {
              top.lay('floor', ang, polyD(box(at, t0, t1, -far, -far + 0.35)));
              top.put(`step${n}`, polyD(box(at, t0, t1, -far, -far + 0.35)));
              top.put('risers', lineD(at(t0, -far), at(t1, -far)));
              top.put('noses', lineD(at(t0, -far + 0.06), at(t1, -far + 0.06)));
            }
          if (t1 - t0 > 1) {
            top.put('risers', lineD(at(t0, 0), at(t1, 0)));
            top.put('noses', lineD(at(t0, 0.06), at(t1, 0.06)));
          }
          t0 = t1 + 0.1;
        }
      });
    }

    // ---- where everybody walks: worn smooth down the middle, wandering a little ----
    const mid = (deep + 0.55 + f.thick - KERB) / 2 - half;
    for (const [a, b] of runs) {
      const L = dist(a, b);
      const at = frame(a, Math.atan2(b.y - a.y, b.x - a.x));
      const n = Math.max(1, Math.round(L / 2.4));
      top.put('path', polyD(Array.from({ length: n + 1 }, (_, i) => at((L * i) / n, mid + (i % n ? this.span(-0.22, 0.22) : 0))), false));
    }

    // ---- what there is to come across, and what its towers are for ----
    const back = (t: Rampart['towers'][number]) => t.d / 2 - (f.towers.length && t.d > 5.2 ? 2.3 : 0.6);
    const uses = this.deal(TOWER_USES[this.temper]);
    f.towers.forEach((t, i) => {
      if (uses[i] !== 'broken') return;
      const at = frame(t, t.a);
      this.gone.push({ c: at((fallen(t) * t.w) / 4, -t.d / 2), r: t.w / 4 });
    });
    const plan = this.plan(rim.flat(), deep);

    // ---- weather: damp and moss along the battlements (further apart on a long wall) ----
    const far = Math.max(1, rim.flat().reduce((sum, r) => sum + dist(r.a, r.b), 0) / 900);
    const openings = f.ups.filter((u) => u.kind === 'stairs').map((u) => u.path[u.path.length - 2]);
    for (const { a, b, out } of rim.flat()) {
      const L = len(sub(b, a));
      const at = frame(a, Math.atan2(b.y - a.y, b.x - a.x));
      // (the shady side: walls whose battlements keep the sun off)
      const shady = out && (b.x - a.x) / (L || 1) < 0.35;
      for (let t = this.span(0, 3); t < L; t += this.span(2.8, 7) * far) this.stain('damp', at(t, out ? deep + this.span(-0.05, 0.25) : this.span(0.3, 0.5)), this.span(0.4, 0.95));
      if (out) for (let t = this.span(0.2, 5); t < L; t += this.span(3, 9) * (shady ? 0.6 : 1.3)) this.set(top, 'growth', ['wall-moss'], at(t, deep + this.span(0, 0.1)), this.span(0.2, 0.42), 0, this.span(0, 6), { fit: true });
      if (this.worn > 0.3) for (let t = this.span(1, 8); t < L; t += this.span(5, 12)) this.stain('scorch', at(t, this.span(0.6, f.thick - 0.6)), this.span(0.5, 1.1));
      this.footOf(a, b, out ? 1.5 : 1);
      this.drift(top, at, L, out ? deep : 0.3, 1, out ? 0.8 : 0.45);
      if (out && this.fought) this.siege(a, b, at, L, far);
      // (ivy climbing up the outer face, over the edge here and there)
      if (out && L > 5) for (let t = this.span(2, 18 - this.age * 5); t < L - 1.5; t += this.span(9, 22 - this.age * 4)) if (!this.inWay(at(t, 0), 2)) for (let k = 0; k < 3; k++) this.set(top, 'ivy', ['wall-ivy'], at(t + (k - 1) * this.span(0.3, 0.55), this.span(-0.4, -0.05)), this.span(0.45, 0.7), 0, Math.atan2(b.y - a.y, b.x - a.x) + this.span(-0.7, 0.7) + (k % 2 ? Math.PI : 0), { fit: true });
    }

    // ---- the battlements round the outside, a low kerb on the side of the houses ----
    for (const loop of rim) {
      const off = (d: number) => alongLoop(loop.map((r) => r.a), d);
      const [r0, r1, face] = [off(0), off(deep), off(deep + 0.17)];
      const fades = [0.3, 0.48, 0.7, 0.96, 1.26].map((d) => off(deep + d));
      const [k1, k2] = [off(KERB), off(KERB + 0.2)];
      this.batter(loop);
      loop.forEach(({ a, b, out }, i) => {
        const j = (i + 1) % loop.length;
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        const at = frame(a, ang);
        const L = len(sub(b, a));
        if (out) {
          top.lay('sill', ang, polyD([r0[i], r0[j], r1[j], r1[i]]));
          top.put('sill-dark', polyD([r0[i], r0[j], r1[j], r1[i]]));
          top.put('sill-line', lineD(r1[i], r1[j]));
          // (its inner face, seen from the walk: the walk lies well below the battlements)
          top.put('face', polyD([r1[i], r1[j], face[j], face[i]]));
          top.put('face-foot', lineD(face[i], face[j]));
          fades.forEach((r, n) => top.put(`shade${n}`, polyD([r1[i], r1[j], r[j], r[i]])));
        } else {
          const gaps = openings.flatMap((p) => {
            const d = sub(p, a);
            const [t, q] = [d.x * Math.cos(ang) + d.y * Math.sin(ang), -d.x * Math.sin(ang) + d.y * Math.cos(ang)];
            return Math.abs(q) < 1.2 && t > 0 && t < L ? [[t - 0.55, t + 0.55]] : [];
          });
          this.kerb(at, ang, L, gaps, [k1[i], k1[j], k2[j], k2[i]]);
        }
      });
      this.battlements(loop, deep);
    }
    this.gear(rim.flat(), openings, deep, plan);
    for (const p of openings) this.stain('trodden', p, 1.1);
    f.towers.forEach((t, i) => tower(this, t, uses[i], deep, back(t)));
    this.colours();
    this.ditch();
    for (const u of f.ups) this.stairs(u);

    const old = this.old('slabs', this.age + 1);
    const rimD = top.d.get('rim') ?? '';
    this.layers.push(
      { d: foot.d.get('earth') ?? '', className: 'v-rp-earth', width: 1.6, when: 'plain' },
      ...[5, 3.6, 2.2].map((width): Layer => ({ d: rimD, className: 'v-rp-ground', width, when: 'plain' })),
      ...[0, 1, 2, 3, 4].map((n): Layer => ({ ...foot.flat(`ditch${n}`), when: 'plain' })),
      { ...foot.flat('bank-dark'), when: 'plain' },
      foot.art('stakes'),
      foot.flat('under'),
      ...foot.tiled('boards', 'floor:planks'),
      foot.flat('gaps'),
      foot.flat('worn-boards'),
      foot.art('rails'),
      foot.flat('ruts'),
      foot.flat('mouth0'),
      foot.flat('mouth1'),
      foot.flat('mouth2'),
      ...this.stains(foot, 'scorch'),
      foot.flat('sunk0'),
      foot.flat('sunk1'),
      foot.art('bits'),
      foot.flat('grime'),
      foot.art('weeds'),
      foot.flat('arrows'),
      foot.flat('feathers'),
      foot.flat('batter-base'),
      ...foot.tiled('batter', 'floor:tile', this.old('slabs', 0)),
      foot.flat('batter-deep'),
      foot.flat('batter-pale'),
      foot.flat('batter-edge'),
      foot.flat('batter-dark'),
      foot.flat('batter-low'),
      foot.flat('batter-lit'),
      foot.flat('butt-shade'),
      foot.art('butts'),
      foot.flat('crown-shade'),
      foot.art('corbels'),
      foot.art('heap'),
      foot.flat('door-dark'),
      foot.art('doors'),
      ...foot.tiled('quay', 'floor:tile', this.old('slabs', this.age + 1)),
      foot.art('jambs'),
      foot.flat('grille'),
      foot.flat('grille-bars'),
      foot.art('things'),
      foot.plain('embers'),
      ...this.stairLayers(),
      top.flat('base'),
      top.flat('hole-dark'),
      ...top.tiled('floor', 'floor:tile', old),
      ...top.tiled('deck', 'floor:tile', old),
      { d: top.d.get('patch') ?? '', className: 'v-rp-patch-stone', tex: 'floor:tile', coat: this.old('slabs', this.age === 2 ? 1 : 3) },
      top.flat('patch'),
      top.flat('patch-line'),
      top.flat('raised'),
      top.flat('step0'),
      top.flat('step1'),
      top.flat('noses'),
      top.flat('risers'),
      ...[1.5, 0.95, 0.5].map((width): Layer => ({ d: top.d.get('path') ?? '', className: 'v-rp-path', width })),
      ...this.stains(top, 'trodden'),
      ...this.stains(top, 'damp'),
      ...this.stains(top, 'scorch'),
      ...this.stains(top, 'dust'),
      top.flat('lime'),
      top.flat('scratch'),
      top.art('growth'),
      top.flat('rust'),
      top.flat('bars'),
      top.flat('bars-lit'),
      top.flat('frame'),
      top.flat('frame-lit'),
      ...[0, 1, 2, 3, 4].map((n): Layer => ({ d: top.d.get(`shade${n}`) ?? '', className: 'v-rp-shade' })),
      top.flat('face'),
      top.flat('face-foot'),
      ...top.tiled('sill', 'floor:tile', old),
      top.flat('sill-dark'),
      top.flat('streak'),
      top.flat('sill-line'),
      top.flat('kerb-shade'),
      top.art('kerbs'),
      top.art('low'),
      top.flat('low-shade'),
      { d: rimD, className: 'v-rp-rim' },
      ...top.snow('drift'),
      top.flat('pit'),
      top.flat('crack'),
      top.art('litter'),
      top.flat('under'),
      ...top.tiled('boards', 'floor:planks'),
      top.flat('gaps'),
      top.flat('aged'),
      top.flat('turn'),
      top.art('gear'),
      top.flat('arrows'),
      top.flat('feathers'),
      top.flat('iron-ring'),
      top.art('laid'),
      top.plain('embers'),
      ...top.tiled('wedge', 'floor:tile', this.old('slabs', 0)),
      top.flat('wedge-dim'),
      top.flat('wedge-lit'),
      top.art('high'),
      ...top.snow('cap'),
      { d: '', className: '', slot: 'wallsun', art: top.group('high') },
      top.art('ivy'),
      ...this.overLayers(),
      top.art('top'),
    );
  }

  /** Timber, canvas, cloth and birds over the battlements. */
  private overLayers(): Layer[] {
    const o = this.over;
    const [cloth, device] = CLOTH[this.flag];
    return [
      o.art('beams'),
      o.flat('fall'),
      o.flat('under'),
      ...o.tiled('boards', 'floor:planks'),
      o.flat('gaps'),
      o.flat('aged'),
      o.flat('pit'),
      { ...o.flat('cloth'), fill: cloth },
      o.flat('hide'),
      o.flat('hide2'),
      { ...o.flat('device'), fill: device },
      o.flat('fold'),
      o.flat('hem'),
      ...[0, 1, 2, 3].map((i) => o.flat(`bell${i}`)),
      o.flat('bell-lit'),
      o.art('poles'),
      o.flat('rope'),
      o.flat('dove'),
      o.flat('dove2'),
      o.art('birds'),
    ];
  }

  /** One for each tower, none twice before all have been: shuffled by the seed. */
  private deal<T>(pool: T[], n = this.f.towers.length): T[] {
    const out: T[] = [];
    while (out.length < n) {
      const deck = [...pool];
      for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        [deck[i], deck[j]] = [deck[j], deck[i]];
      }
      if (out.length && deck[0] === out[out.length - 1]) deck.push(deck.shift()!);
      out.push(...deck);
    }
    return out.slice(0, n);
  }

  /** Where along the walk there is something to come across: about every dozen squares, clear of gates, stairs and towers. */
  private plan(sides: Rim[], deep: number): { a: Point; kind: Find; t: number; p: Point }[] {
    const { f } = this;
    const out: { a: Point; kind: Find; t: number; p: Point }[] = [];
    const deck = this.deal(FINDS[this.temper], 60);
    const landings = f.ups.filter((u) => u.kind === 'stairs').map((u) => u.path[u.path.length - 1]);
    for (const { a, b, out: outer } of sides) {
      const L = dist(a, b);
      if (!outer || L < 5 || this.towerSide(a, b)) continue;
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const at = frame(a, ang);
      const n = Math.max(1, Math.round(L / 12));
      for (let i = 0; i < n; i++) {
        const t = ((i + 0.5) * L) / n + (n > 1 ? this.span(-1, 1) : 0);
        const free = (k: Find) => {
          const l = FIND_LONG[k] / 2 + 0.7;
          return t - l > 0 && t + l < L && !f.gates.some((g) => dist(g, at(t, f.thick / 2)) < g.len / 2 + l + 0.8) && !(k === 'covered' && landings.some((p) => Math.abs(sub(p, a).x * Math.cos(ang) + sub(p, a).y * Math.sin(ang) - t) < l + 0.8 && dist(p, at(t, 2)) < 8));
        };
        const pick = deck.findIndex(free);
        if (pick < 0) continue;
        const [kind] = deck.splice(pick, 1);
        out.push({ a, kind, t, p: at(t, f.thick / 2) });
        if (kind === 'scaffold') this.mended.push({ a: at(t - 1.6, 0), b: at(t + 1.2, 0), coat: this.fresh });
        if (kind === 'breach') {
          // (whatever stone there was, laid by whoever was there)
          this.mended.push({ a: at(t - 2, 0), b: at(t + 2, 0), coat: () => (this.stoneOf ? this.fresh() : `hewn~${108 + Math.floor(this.rng() * 8)}`) });
          const edge: Point[] = [];
          const m = 9;
          for (let k = 0; k <= m; k++) edge.push(at(t - 2.5 + this.span(-0.35, 0.35), deep + ((f.thick - KERB - deep) * k) / m));
          for (let k = m; k >= 0; k--) edge.push(at(t + 2.4 + this.span(-0.35, 0.35), deep + ((f.thick - KERB - deep) * k) / m));
          this.top.put('patch', polyD(edge));
          this.top.put('patch-line', polyD(edge));
        }
      }
    }
    return out;
  }

  /** Whether a side of the outline is a tower's. */
  private towerSide(a: Point, b: Point) {
    const u = norm(sub(b, a));
    const m = { x: (a.x + b.x) / 2 - u.y * 0.12, y: (a.y + b.y) / 2 + u.x * 0.12 };
    return this.f.towers.find((t) => pointInPoly(m, rect(t.x, t.y, t.w, t.d, t.a)));
  }

  /**
   * The foot of the wall: two courses of big rough blocks sloping out from under it, wider round the
   * towers, buttresses at steady distances between them, and what has come down at the bottom.
   */
  private batter(loop: Rim[]) {
    const { foot } = this;
    const n = loop.length;
    // (how much longer each course runs at a corner, for every square it lies further out)
    const lean = loop.map((r, i) => {
      const o = loop[(i + n - 1) % n];
      if (!r.out || !o.out) return 0;
      const [u, v] = [norm(sub(o.b, o.a)), norm(sub(r.b, r.a))];
      return Math.max(-1.2, Math.min(1.2, Math.tan(Math.atan2(u.x * v.y - u.y * v.x, u.x * v.x + u.y * v.y) / 2)));
    });
    loop.forEach((r, i) => {
      if (!r.out) return;
      const L = dist(r.a, r.b);
      const ang = Math.atan2(r.b.y - r.a.y, r.b.x - r.a.x);
      const at = frame(r.a, ang);
      // (none under a gate's front, that hangs over the way in)
      if (this.f.gates.some((g) => g.jut && g.top && L < g.w + 2 && dist(at(L / 2, 0), gatePoint(g, 0, -g.d / 2 - g.jut)) < g.w / 2 + 1)) return;
      const big = this.towerSide(r.a, r.b);
      const [k0, k1] = [lean[i], lean[(i + 1) % n]];
      const [mid, end] = big ? [-0.52, -1.02] : [-0.36, -0.7];
      const from = (q: number) => q * k0;
      const to = (q: number) => L - q * k1;
      const light = Math.sin(ang) * LIGHT.x - Math.cos(ang) * LIGHT.y;
      let base = 0;
      const flush = (t0: number, t1: number) => {
        if (t1 - t0 < 0.3) return;
        const whole = polyD([at(t0, 0), at(t1, 0), at(t1 >= L - 0.01 ? to(end) : t1, end), at(t0 <= 0.01 ? from(end) : t0, end)]);
        foot.put('batter-base', whole);
        foot.put(light > 0 ? 'batter-lit' : 'batter-dark', whole);
        foot.put('batter-low', polyD([at(t0 <= 0.01 ? from(mid) : t0, mid), at(t1 >= L - 0.01 ? to(mid) : t1, mid), at(t1 >= L - 0.01 ? to(end) : t1, end), at(t0 <= 0.01 ? from(end) : t0, end)]));
      };
      // (broken off where a way goes through)
      let clear = true;
      for (let t = 0; t <= L; t += 0.2) {
        const shut = this.inWay(at(t, -0.4), 0.55);
        if (shut && clear) flush(base, t);
        if (!shut && !clear) base = t;
        clear = !shut;
      }
      if (clear) flush(base, L);
      for (const [c, q0, q1] of [[1, mid, end], [0, 0, mid]] as const) {
        const [s, e] = [Math.min(from(q0), from(q1)), Math.max(to(q0), to(q1))];
        for (let t = s; t < e - 0.05; ) {
          let w = this.span(c ? 0.9 : 0.7, c ? 1.7 : 1.35) * (big ? 1.15 : 1);
          if (e - t - w < 0.5) w = e - t;
          const p = (x: number, q: number) => at(Math.max(from(q), Math.min(to(q), x)), q);
          const out = q1 - (c ? this.span(-0.06, 0.13) : 0);
          if (!this.inWay(at(t + w / 2, -0.4), 0.55 + w / 2)) {
            const [g0, g1] = [this.span(0.02, 0.05), this.span(0.03, 0.08)];
            const top = q0 - (c ? 0.03 : 0);
            const stone = polyD([p(t + g0, top), p(t + w - g0, top), p(t + w - g1, out + 0.08), p(t + w - g1 - 0.1, out), ...(this.some(0.4) ? [p(t + w * 0.5, out - this.span(-0.05, 0.07))] : []), p(t + g1 + 0.1, out), p(t + g1, out + 0.08)]);
            foot.lay('batter', ang, stone);
            const tone = this.rng();
            if (tone < 0.55) foot.put(tone < 0.3 ? 'batter-pale' : 'batter-deep', stone);
            // (light on its upper edge)
            foot.put('batter-edge', lineD(p(t + 0.08, top - 0.05), p(t + w - 0.08, top - 0.05)));
          }
          t += w;
        }
      }
      // (rubble and what the weather brought down)
      for (let t = this.span(0, 2); t < L; t += this.span(1, 3.2) * (this.age ? 1 : 1.6)) {
        const p = at(t, end - this.span(0.15, 0.6));
        if (!this.inWay(p, 0.9) && this.some(0.6)) this.set(foot, 'bits', ['wall-rubble'], p, this.span(0.35, 0.7), 0, this.span(0, 6), { fit: true });
      }
      if (big) {
        // (the crown stands out over it on stone brackets)
        foot.put('crown-shade', polyD([at(from(-0.62), -0.62), at(to(-0.62), -0.62), at(L, 0), at(0, 0)]));
        const m = Math.max(2, Math.round((L - 0.3) / 0.62));
        for (let k = 0; k <= m; k++) {
          const p = at(0.15 + ((L - 0.3) * k) / m, -0.24);
          this.set(foot, 'corbels', ['wall-block'], p, 0.27, 0.5, ang, { coat: this.hewn() });
        }
        return;
      }
      if (L < 7) return;
      const m = Math.max(2, Math.round(L / 6.5));
      for (let k = 1; k < m; k++) {
        const t = (L * k) / m;
        if (this.inWay(at(t, -0.4), 1.6)) continue;
        foot.put('butt-shade', polyD(box(at, t - 0.68, t + 0.68, -1.12, 0)));
        for (const [q, w, h] of [[-0.86, 1.2, 0.5], [-0.46, 1.08, 0.5], [-0.1, 0.96, 0.42]]) this.set(foot, 'butts', ['wall-block'], at(t, q), w, h, ang + this.span(-0.03, 0.03), { coat: this.hewn(at(t, 0)) });
      }
    });
  }

  /** The town's colours: long banners on the towers by its gates. */
  private colours() {
    const { f } = this;
    f.gates.filter((g) => g.over === 'road').forEach((g, i) => {
      if ((i && this.temper !== 'kept' && this.temper !== 'merchants')) return;
      if (g.rooms) for (const e of [-1, 1]) banner(this, frame(g, g.a), g.a, e * (g.w / 2 + 2.5), -g.d / 2 - 0.12, -g.d / 2 - 2.3, 1.1);
      for (const t of f.towers) {
        if (dist(t, g) > g.len / 2 + (g.rooms ? 6 : 7)) continue;
        const own = frame(t, t.a);
        if (!this.gone.some((x) => dist(x.c, own(0, -t.d / 2)) < x.r + 0.1)) banner(this, own, t.a, 0, -t.d / 2 - 0.12, -t.d / 2 - 2.5, 1.25);
      }
    });
  }

  /** The dry ditch out before the wall, stakes in a garrison's, and the bridge over it. */
  private ditch() {
    const { f, foot } = this;
    for (const line of f.ditch ?? []) {
      if (this.temper === 'garrison')
        line.slice(1).forEach((b, i) => {
          const at = frame(line[i], Math.atan2(b.y - line[i].y, b.x - line[i].x));
          for (let t = this.span(0.5, 2); t < dist(line[i], b); t += this.span(2, 3.4)) if (!this.inWay(at(t, 0), 1.6)) this.set(foot, 'stakes', ['wall-stakes'], at(t, 0.35), this.span(1.6, 2), 0, Math.atan2(b.y - line[i].y, b.x - line[i].x) + this.span(-0.12, 0.12), { fit: true });
        });
      // (its two banks wander, each on its own; the ends round off short of the road)
      const mids: { p: Point; n: Point }[] = [];
      line.slice(1).forEach((b, i) => {
        const a = line[i];
        const n = Math.max(1, Math.round(dist(a, b) / 1.6));
        const u = norm(sub(b, a));
        for (let k = i ? 1 : 0; k <= n; k++) mids.push({ p: { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n }, n: { x: u.y, y: -u.x } });
      });
      const keep = mids;
      if (keep.length < 4) continue;
      const wide = keep.map(() => [this.span(0.82, 1.3), this.span(0.82, 1.3)]);
      [1, 0.8, 0.6, 0.4, 0.2].forEach((k, n) => {
        const bank = (side: 0 | 1) => keep.map(({ p, n: v }, i) => {
          const d = (side ? -1 : 1) * wide[i][side] * k * Math.min(1, (Math.min(i, keep.length - 1 - i) + 0.4) / 2);
          return { x: p.x + v.x * d, y: p.y + v.y * d };
        });
        const [outer, inner] = [bank(0), bank(1)];
        foot.put(`ditch${n}`, smoothBlob([...outer, ...inner.reverse()]));
        if (n === 1) for (const [i, { n: v }] of keep.entries()) {
          // (the bank towards the light lies in the shade)
          if (i + 1 >= keep.length) break;
          const [bank, j, k] = v.x * LIGHT.x + v.y * LIGHT.y > 0 ? [outer, i, i + 1] : [inner, keep.length - 1 - i, keep.length - 2 - i];
          foot.put('bank-dark', lineD(bank[j], bank[k]));
        }
      });
      const over = ditchBridge(f);
      const dry = keep.filter(({ p }) => !over || distToSegment(p, over.a, over.b) > over.w / 2 + 0.9);
      for (const { p } of dry) if (this.some(0.8)) this.set(foot, 'bits', this.some(0.5) ? ['stone'] : ['pebbles'], { x: p.x + this.span(-0.5, 0.5), y: p.y + this.span(-0.5, 0.5) }, this.span(0.25, 0.6), 0, this.span(0, 6), { fit: true });
      for (const { p, n: v } of dry) for (const e of [-1, 1]) if (this.some(0.6)) this.set(foot, 'weeds', [this.some(0.5) ? 'tuft' : 'grass'], { x: p.x + v.x * e * this.span(0.9, 1.4), y: p.y + v.y * e * this.span(0.9, 1.4) }, this.span(0.5, 0.95), 0, this.span(0, 6), { fit: true });
    }
    const over = ditchBridge(f);
    if (!over) return;
    // (a bridge of heavy boards, a rail on either side)
    const a = Math.atan2(over.b.y - over.a.y, over.b.x - over.a.x) + Math.PI / 2;
    const at = frame(over.a, a);
    const [w, q0, q1] = [over.w / 2, -dist(over.a, over.b), 0];
    const quad = box(at, -w, w, q0, q1);
    foot.put('under', polyD(quad));
    foot.lay('boards', a, polyD(quad));
    for (let q = q0 + 0.3; q < q1 - 0.1; q += this.span(0.3, 0.42)) foot.put('gaps', lineD(at(-w, q), at(w, q + this.span(-0.03, 0.03))));
    for (const e of [-1, 1]) for (const k of [0.75, 0.4]) foot.put('worn-boards', polyD(box(at, e * 0.72 - k / 2, e * 0.72 + k / 2, q0, q1)));
    foot.put('worn-boards', polyD(quad));
    for (const e of [-1, 1]) this.set(foot, 'rails', ['wall-log'], at(e * w, (q0 + q1) / 2), q1 - q0 + 0.4, 0.3, a + Math.PI / 2);
    for (const e of [-1, 1]) for (const q of [q0, q1]) this.set(foot, 'rails', ['wall-post'], at(e * w, q), 0.44, 0.44, 0);
  }
  /**
   * The battlements: one even row round the outside. A square block on every corner, then blocks
   * and gaps of the same size all along a side, each gap closed by a lower, darker stone.
   */
  private battlements(loop: Rim[], deep: number) {
    const { top } = this;
    const n = loop.length;
    const block = 0.98;
    const gap = 0.36;
    // How far a corner's own stone reaches along the side after it (and, by symmetry, before it).
    const corner = loop.map((r, i) => {
      const before = loop[(i + n - 1) % n];
      const u = norm(sub(before.b, before.a));
      const v = norm(sub(r.b, r.a));
      const turn = Math.atan2(u.x * v.y - u.y * v.x, u.x * v.x + u.y * v.y);
      const k = 1 + u.x * v.x + u.y * v.y;
      const inner = (d: number) => ({ x: r.a.x - ((u.y + v.y) / k) * d, y: r.a.y + ((u.x + v.x) / k) * d });
      const c = inner(deep / 2);
      const square = Math.abs(Math.abs(turn) - Math.PI / 2) < 0.12;
      const lean = deep * Math.tan(Math.abs(turn) / 2);
      const along = (c.x - r.a.x) * v.x + (c.y - r.a.y) * v.y;
      return { u, v, c, square, turn, lean, in: inner(deep), reach: square ? along + 0.42 : Math.abs(turn) < 1.2 ? lean + 0.12 : Math.max(lean + 0.2, 0.42), both: before.out && r.out, one: before.out !== r.out };
    });
    corner.forEach((k, i) => {
      if (!k.both && !k.one) return;
      const r = loop[i].out ? loop[i] : loop[(i + n - 1) % n];
      const ang = Math.atan2(r.b.y - r.a.y, r.b.x - r.a.x);
      const big = !!this.towerSide(r.a, r.b);
      if (this.gone.some((x) => dist(x.c, loop[i].a) < x.r + 0.8)) return;
      if (k.turn < -1.75) return this.stoneBlock(top, { x: k.c.x + (loop[i].a.x - k.c.x) * 0.6, y: k.c.y + (loop[i].a.y - k.c.y) * 0.6 }, 0.9, 0.8, ang, true);
      if (k.square || k.one) {
        // (the biggest stones on the corners, standing out over the edge)
        const s = k.square ? (big ? 1 : 0.88) : 0.8;
        const d = k.square ? (s - 0.62) * 0.36 * (k.turn > 0 ? 1 : -1) : 0;
        const [u, v] = [k.u, k.v];
        return this.stoneBlock(top, { x: k.c.x + (u.x - v.x) * d, y: k.c.y + (u.y - v.y) * d }, s, k.square ? s : deep * 1.5, ang, true);
      }
      // (a stone cut to the corner: square on to both its neighbours)
      const [w, o] = [k.reach - 0.02, big ? 0.24 : 0.17];
      const p = loop[i].a;
      const m = 1 + k.u.x * k.v.x + k.u.y * k.v.y;
      const cut = (q: number) => ({ x: p.x - ((k.u.y + k.v.y) / m) * q, y: p.y + ((k.u.x + k.v.x) / m) * q });
      const on = (d: Point, l: number, q: number) => ({ x: p.x + d.x * l - d.y * q, y: p.y + d.y * l + d.x * q });
      const stone = [cut(-o), on(k.v, w, -o), on(k.v, w, deep), cut(deep), on(k.u, -w, deep), on(k.u, -w, -o)];
      top.lay('wedge', Math.atan2(k.v.y, k.v.x), polyD(stone));
      top.put('wedge-dim', polyD(stone));
      top.put('wedge-lit', polyD([stone[5], stone[0], stone[1]], false));
    });
    loop.forEach((r, i) => {
      if (!r.out) return;
      const L = len(sub(r.b, r.a));
      const at = frame(r.a, Math.atan2(r.b.y - r.a.y, r.b.x - r.a.x));
      const big = !!this.towerSide(r.a, r.b);
      const ang = Math.atan2(r.b.y - r.a.y, r.b.x - r.a.x);
      const [t0, t1] = [Math.max(0, corner[i].reach), L - Math.max(0, corner[(i + 1) % n].reach)];
      const room = t1 - t0;
      if (room < 0.12) return;
      // (a short side, slanting to a gate's front: one stone fills it)
      if (L < 2.2 && room < 1.5) return this.stoneBlock(top, at((t0 + t1) / 2, deep / 2 - 0.1), room * 0.97, deep * 1.45, ang);
      const m = Math.max(0, Math.round((room - gap) / (block + gap)));
      const k = m ? room / (m * block + (m + 1) * gap) : 1;
      const [bw, gw] = [block * k, m ? gap * k : room];
      for (let g = 0; g <= m; g++) {
        const c = t0 + g * (bw + gw) + gw / 2;
        if (this.gone.some((x) => dist(x.c, at(c, 0)) < x.r)) continue;
        this.set(top, 'low', ['wall-block'], at(c, deep / 2), gw + 0.05, deep * 0.86, ang, { coat: this.hewn() });
        // (rain runs off through the gaps, and leaves its streaks)
        if (this.some(0.3 + this.age * 0.2)) for (const e of [-0.05, 0.05]) top.put('streak', lineD(at(c + e, deep * 0.5), at(c + e * 1.4, deep + this.span(0.1, 0.4))));
        top.put('low-shade', polyD(box(at, c - gw / 2 - 0.02, c + gw / 2 + 0.02, 0.02, deep - 0.03)));
        if (g < m) {
          const mid = c + gw / 2 + bw / 2;
          if (this.worn > 0.3 && this.some(0.16)) {
            // (knocked down: what is left of it, the rest at the foot of the wall)
            this.set(top, 'low', ['wall-block-worn', 'wall-block'], at(mid, deep / 2), bw * 0.7, deep * 0.8, ang + this.span(-0.3, 0.3));
            const p = at(mid + this.span(-0.4, 0.4), -this.span(0.5, 1.2));
            if (!this.inWay(p)) this.set(this.foot, 'bits', ['wall-rubble', 'rubble-small'], p, this.span(0.6, 0.9), 0, this.span(0, 6), { fit: true });
          } else if (this.some([0.01, 0.035, 0.06][this.age])) {
            // (weathered down over the years)
            this.set(top, 'low', ['wall-merlon'], at(mid, deep / 2), bw * 0.96, deep * 0.92, ang + this.span(-0.03, 0.03), { coat: this.hewn() });
          } else this.stoneBlock(top, at(mid, deep / 2 - (big ? 0.17 : 0.1) + this.span(-0.03, 0.02) * (0.5 + this.age)), bw * this.span(0.95, 1.03), deep * this.span(1.36, 1.5) + (big ? 0.14 : 0), ang);
        }
      }
    });
  }

  private stoneBlock(pass: Pass, c: Point, w: number, h: number, a: number, corner = false) {
    const bad = this.some(this.worn > 0.3 ? 0.45 : 0.03);
    const key = corner || w < h * 1.25 ? 'wall-block' : 'wall-merlon';
    this.set(pass, 'high', bad ? [`${key}-worn`, key] : [key], c, w, h, a + this.span(-0.02, 0.02) * (1 + this.age * 0.5) + (this.some(0.5) ? Math.PI : 0), { coat: this.hewn(c) });
  }

  /** The kerb on the side of the houses: long low stones, open where the stairs come up. */
  private kerb(at: At, ang: number, L: number, gaps: number[][], shade: Point[]) {
    const { top } = this;
    const runs: [number, number][] = [];
    let from = 0;
    for (const [a, b] of [...gaps, [L, L]].sort((x, y) => x[0] - y[0])) {
      if (a - from > 0.1) runs.push([from, a]);
      from = Math.max(from, b);
    }
    if (!gaps.length) top.put('kerb-shade', polyD(shade));
    for (const [a, b] of runs) {
      if (gaps.length) top.put('kerb-shade', polyD(box(at, a, b, KERB, KERB + 0.2)));
      const n = Math.max(1, Math.round((b - a) / 0.86));
      for (let i = 0; i < n; i++) {
        const w = (b - a) / n;
        const c = at(a + w * (i + 0.5), KERB / 2);
        this.set(top, 'kerbs', ['wall-merlon'], c, w * 0.99, KERB * this.span(0.92, 1.06), ang + this.span(-0.012, 0.012) + (this.some(0.5) ? Math.PI : 0), { coat: this.hewn() });
      }
    }
  }

  /** The bridge over a gate: gratings one sees the road through, and what stands on the ground before it. */
  private gate(g: Rampart['gates'][number], lay: (poly: Point[], ang: number) => void) {
    const { top, foot } = this;
    const at: At = (t, q) => gatePoint(g, t, q);
    const [l, d, w] = [g.len / 2, g.d / 2, g.w / 2];
    const jut = g.jut ?? 0;
    const front = -d - jut;
    if (jut) {
      const b = w + 0.7;
      lay([at(-b, -d), at(jut - b, front), at(b - jut, front), at(b, -d)], g.a);
    }
    const deck = [at(-l, -d), at(l, -d), at(l, d), at(-l, d)];
    if (g.over !== 'road') {
      lay(deck, g.a);
      return this.waterGate(g, at);
    }

    // ---- the gratings, slanting in with the bridge's front ----
    const n = g.w >= 3.5 ? 3 : 2;
    const each = g.w / n;
    const [q0, q1] = [-d + (jut ? 0.75 : 1.15), d - KERB - 0.6];
    let holes = '';
    // (a city's: two gates one behind the other, a row of gratings over each)
    const rows: [number, number][] = g.rooms ? [[q0, q0 + 2.3], [q1 - 2.3, q1]] : [[q0, q1]];
    for (const [row, [q0, q1]] of rows.entries()) for (let i = 0; i < n; i++) {
      const c = -w + each * (i + 0.5);
      const [t0, t1] = [c - each * 0.34, c + each * 0.34];
      const cut = each * 0.42;
      const [cl, cr] = [!row && i === 0 && n > 2 ? cut : 0, !row && i === n - 1 && n > 2 ? cut : 0];
      const hole = [at(t0 + cl, q0), at(t1 - cr, q0), ...(cr ? [at(t1, q0 + cr)] : []), at(t1, q1), at(t0, q1), ...(cl ? [at(t0, q0 + cl)] : [])];
      holes += polyD(hole);
      top.put('hole-dark', polyD(hole));
      top.put('frame', polyD(hole));
      top.put('frame-lit', polyD(hole));
      top.put('rust', polyD(hole));
      // (flat iron bars both ways, close enough to stand on)
      const [m, k] = [Math.round((t1 - t0) / 0.155), Math.round((q1 - q0) / 0.2)];
      for (let j = 1; j < m; j++) {
        const t = t0 + ((t1 - t0) * j) / m;
        const from = q0 + Math.max(0, cl - (t - t0), cr - (t1 - t));
        for (const name of ['bars', 'bars-lit']) top.put(name, lineD(at(t, from), at(t, q1)));
      }
      for (let j = 1; j < k; j++) {
        const q = q0 + ((q1 - q0) * j) / k;
        for (const name of ['bars', 'bars-lit']) top.put(name, lineD(at(t0 + Math.max(0, cl - (q - q0)), q), at(t1 - Math.max(0, cr - (q - q0)), q)));
      }
    }
    top.lay('deck', g.a, polyD(deck) + holes);
    // ---- on the ground: the way through, darkest in its middle, with the ruts of all the carts ----
    for (const [i, k] of [0.55, 0.1, -0.5].entries()) foot.put(`mouth${i}`, polyD(box(at, -w, w, -d - k, d + k)));
    for (const e of [-1, 1])
      for (const reach of [10, 7.5, 5]) {
        const pts: Point[] = [];
        for (let q = -reach; q <= reach + 0.01; q += 1.25) pts.push(at(e * 0.72 + Math.sin(q * 0.55 + e) * 0.07, q));
        foot.put('ruts', polyD(pts, false));
      }
    for (let k = 0; k < 14; k++) {
      const q = this.span(d + 0.3, d + 6.5) * (this.some(0.5) ? 1 : -1);
      this.set(foot, 'bits', ['pebbles'], at((this.some(0.5) ? 1 : -1) * this.span(w * 0.62, w + 0.4), q), this.span(0.35, 0.8), 0, this.span(0, 6), { fit: true });
    }
    // (the arch on the town's side: a ring of wedge stones, its jambs stepping out, the doors folded back against them)
    const m = Math.max(5, Math.round(g.w / 0.42));
    for (let i = 0; i < m; i++) {
      const t = (i + 0.5) / m * 2 - 1;
      this.set(foot, 'jambs', ['wall-block'], at(t * w, d + 0.13 - Math.abs(t) * 0.03), (g.w / m) * 0.97, 0.36, g.a - t * 0.12, { coat: this.hewn() });
    }
    for (const e of [-1, 1]) {
      this.set(foot, 'jambs', ['wall-block'], at(e * (w + 0.26), d + 0.24), 0.56, 0.62, g.a, { coat: this.hewn() });
      this.set(foot, 'jambs', ['wall-block'], at(e * (w + 0.74), d + 0.1), 0.46, 0.36, g.a, { coat: this.hewn() });
      for (const side of [-1, 1]) {
        const a = g.a + Math.PI / 2 - e * side * -this.span(0.02, 0.09);
        const c = at(e * (w + 0.12), side * (d + w * 0.52 + (side > 0 ? 0.42 : 0.05)));
        this.set(foot, 'doors', ['wall-door'], c, w + 0.05, 0.3, a);
        foot.put('door-dark', polyD(rect(c.x, c.y, w + 0.2, 0.5, a)));
      }
      this.set(foot, 'things', ['wall-brazier'], at(e * (w + 0.62), -d - 2.95), 0.86, 0.86, this.span(0, 1), { fit: true });
      this.stain('scorch', at(e * (w + 0.62), -d - 2.95), 0.7, foot);
    }

    // ---- on the bridge: the winch of the portcullis, the oil over its fire, wood beside it ----
    const e = this.some(0.5) ? 1 : -1;
    const kit = (key: string, t: number, q: number, a: number, b: number, turn = 0, more: Partial<Spot> = {}) => this.set(top, 'gear', [key], at(t, q), a, b, g.a + turn, more);
    this.stain('trodden', at(e * (w + 0.95), -d + 1.5), 1.1);
    kit('wall-winch', e * (w + 0.95), -d + 1.05, 1.2, 1.1);
    kit('wall-cauldron', -e * (w + 0.9), -d + 0.98, 1, 1, 0, { fit: true });
    this.stain('scorch', at(-e * (w + 0.9), -d + 1.1), 0.75);
    kit('furniture:firewood', -e * (w + 0.72), d - KERB - 0.3, 0.95, 0.44);
    kit('furniture:barrel', -e * (w + 1.5), d - KERB - 0.36, 0.58, 0.58);
    kit('wall-rack', e * (w + 0.9), d - KERB - 0.3, 1.4, 0.45, Math.PI);
    if (g.rooms) {
      // (between the two a fire, and over each guard room its chimney and what the watch keeps there)
      this.stain('scorch', at(0, (q0 + q1) / 2), 0.9);
      kit('wall-brazier', 0, (q0 + q1) / 2, 1, 1, 0, { fit: true });
      kit('wall-winch', -e * (w - 0.6), d - KERB - 3.6, 1.2, 1.1);
      for (const s of [-1, 1]) {
        const m = s * (w + (l - w) / 2);
        kit('chimney', m + s * 1.2, -d + 2.1, 1, 1);
        kit('furniture:crate', m - 0.5, -d + 0.95, 0.85, 0.85, 0.1, { v: 1 });
        kit('furniture:barrel', m + 0.42, -d + 0.9, 0.74, 0.74);
        kit('furniture:stores', m, d - 1, 2, 1);
        shelter(this, at(m, d - 1.2), g.a, l - w - 0.1, 2.5);
      }
      guardRooms(g).forEach((poly, i) => guardRoom(this, g, poly, i ? 'watch' : 'bunks', this.old('slabs', 0)));
    }
    if (jut) {
      // (a table along the front, the watch's things on it)
      kit('furniture:bench', 0, front + parapetOf(this.f) + 0.27, Math.max(1.4, g.w - 1.9), 0.42);
      this.set(top, 'laid', ['wall-quiver'], at(-0.6, front + parapetOf(this.f) + 0.26), 0.3, 0.55, g.a + 1.4, { fit: true });
      this.set(top, 'laid', ['wall-spear'], at(0.35, front + parapetOf(this.f) + 0.3), 0.12, 1.2, g.a + 1.5);
    }
  }

  /** Scratches where arms are taken down and set back, splinters of wood among them. */
  scratches(at: At, t: number, q: number) {
    for (let i = 0; i < 6; i++) {
      const [x, y, a, l] = [t + this.span(-0.7, 0.7), q + this.span(-0.25, 0.25), this.span(1.1, 2), this.span(0.08, 0.2)];
      this.top.put('scratch', lineD(at(x, y), at(x + Math.cos(a) * l, y + Math.sin(a) * l)));
    }
    this.set(this.top, 'litter', ['twig'], at(t + this.span(-0.6, 0.6), q + 0.1), 0.16, 0, this.span(0, 6), { fit: true });
  }

  /** Where the river goes through: stone quays, an arch with an iron grille down into the water, a hoist and its winch on top. */
  private waterGate(g: Rampart['gates'][number], at: At) {
    const { top, foot } = this;
    const [d, w] = [g.d / 2, g.w / 2];
    const front = -d - (g.jut ?? 0);
    for (const [i, k] of [1.1, 0.6, 0.15].entries()) foot.put(`mouth${i}`, polyD(box(at, -w, w, front - k, d + k)));
    for (const e of [-1, 1])
      for (const [q0, q1] of [[front - 3.4, front], [d, d + 3.2]])
        for (let q = q0; q < q1 - 0.2; ) {
          const l = Math.min(q1 - q, this.span(0.7, 1.1));
          this.set(foot, 'jambs', ['wall-block'], at(e * (w - 0.95 + this.span(-0.04, 0.04)), q + l / 2), 0.72, l * 0.97, g.a, { coat: this.hewn() });
          foot.lay('quay', g.a, polyD(box(at, e > 0 ? w - 0.62 : -w - 0.6, e > 0 ? w + 0.6 : -w + 0.62, q, q + l)));
          q += l;
        }
    const m = Math.max(5, Math.round(g.w / 0.5));
    for (let i = 0; i < m; i++) this.set(foot, 'jambs', ['wall-block'], at(((i + 0.5) / m * 2 - 1) * w, d + 0.13), (g.w / m) * 0.97, 0.4, g.a, { coat: this.hewn() });
    for (const q of [d + 0.62, front - 0.4]) {
      foot.put('grille', lineD(at(-w + 0.25, q), at(w - 0.25, q)));
      for (let t = -w + 0.45; t < w - 0.3; t += 0.36) foot.put('grille-bars', lineD(at(t, q - 0.17), at(t, q + 0.17)));
      for (let i = 0; i < 3; i++) this.set(foot, 'bits', ['foam'], at(this.span(-w + 0.8, w - 0.8), q + (q > 0 ? 0.35 : -0.35)), this.span(0.6, 1.1), 0, this.span(0, 6), { fit: true });
    }
    // (up on the walk: the winch of the grille, and a hoist to lift goods out of the boats)
    const deep = parapetOf(this.f);
    const e = this.some(0.5) ? 1 : -1;
    const kit = (key: string, t: number, q: number, a: number, b: number, turn = 0, more: Partial<Spot> = {}) => this.set(top, 'gear', [key], at(t, q), a, b, g.a + turn, more);
    kit('wall-winch', -e * (w - 0.6), -d + 0.9, 1.2, 1.1);
    kit('wall-winch', e * (w - 1), front + deep + 1, 1.1, 1);
    kit('furniture:stores', 0, front + deep + 0.6, 2, 1);
    kit('furniture:barrel', -e * 1.5, front + deep + 0.5, 0.74, 0.74);
    this.set(this.over, 'poles', ['wall-log'], at(e * (w - 1), front - 0.3), 3.6, 0.3, g.a + Math.PI / 2 + 0.03);
    this.set(this.over, 'poles', ['furniture:barrel'], at(e * (w - 1), front - 1.9), 0.74, 0.74, this.span(0, 6));
    this.over.put('rope', lineD(at(e * (w - 1) - 0.36, front - 1.9), at(e * (w - 1) + 0.36, front - 1.9)) + lineD(at(e * (w - 1), front - 2.26), at(e * (w - 1), front - 1.5)));
  }

  /** What stands along the walk, in groups that belong together, always leaving a clear way past. */
  private gear(sides: Rim[], openings: Point[], deep: number, plan: { a: Point; kind: Find; t: number; p: Point }[]) {
    const { f, top } = this;
    const away = [...f.gates.filter((g) => g.top).map((g) => ({ x: g.x, y: g.y, r: g.len / 2 + 0.6 })), ...openings.map((p) => ({ ...p, r: 1.8 })), ...plan.filter((x) => x.kind === 'covered').map((x) => ({ x: x.p.x, y: x.p.y, r: 4 }))];
    let turn = Math.floor(this.rng() * 5);
    let corners = Math.floor(this.rng() * 4);
    for (const { a, b, out } of sides) {
      const L = len(sub(b, a));
      if (L < 3.6) continue;
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const at = frame(a, ang);
      if (this.towerSide(a, b)) continue;
      const mine = out ? plan.filter((x) => x.a === a) : [];
      for (const x of mine) find(this, x.kind, at, ang, x.t, deep, f.thick);
      const put = (name: string, key: string, t: number, q: number, w: number, h: number, more = 0, fit = false) => this.set(top, name, [key], at(t, q), w, h, ang + more, fit ? { fit } : {});
      const n = Math.max(out ? 1 : 0, Math.floor(L / (out ? 7 : 18)));
      for (let i = 0; i < n; i++) {
        const t = out && n === 1 ? L / 2 : ((i + (out ? 0.5 : 0.62)) * L) / n + this.span(-0.8, 0.8);
        if (t < 2 || t > L - 2 || mine.some((x) => Math.abs(x.t - t) < FIND_LONG[x.kind] / 2 + 2.3) || away.some((o) => dist(o, at(t, 1)) < o.r + 1)) continue;
        if (!out) {
          // (a fire at the back of the walk, its wood beside it)
          this.stain('scorch', at(t, KERB + 0.55), this.span(0.6, 0.85));
          put('litter', 'coal-bits', t - 0.35, KERB + 0.95, 0.5, 0, this.span(0, 6), true);
          put('gear', 'wall-brazier', t, KERB + 0.48, 0.86, 0.86, this.span(0, 1), true);
          put('gear', 'furniture:firewood', t + 1.12, KERB + 0.3, 1.1, 0.5, this.span(-0.04, 0.04));
          continue;
        }
        turn++;
        if (t > 2.4 && t < L - 2.4 && ++corners % 5 === 0) {
          // (a guards' corner: stools round a barrel with their mugs and dice, a bedroll, a cloak left lying, wood for the night)
          put('litter', 'floor-litter', t, deep + 0.85, 1.1, 0, this.span(0, 6), true);
          put('gear', 'furniture:barrel', t, deep + 0.4, 0.66, 0.66, this.span(0, 6));
          put('laid', 'top-mug', t - 0.12, deep + 0.34, 0.19, 0, this.span(0, 6), true);
          put('laid', 'top-mug', t + 0.13, deep + 0.48, 0.19, 0, this.span(0, 6), true);
          for (const e of [-1, 1]) put('gear', 'furniture:stool', t + e * 0.72, deep + 0.42 + this.span(-0.05, 0.12), 0.46, 0.46, this.span(0, 6));
          put('gear', 'furniture:bedroll', t - 1.85, deep + 0.36, 1.4, 0.58, this.span(-0.05, 0.05));
          put('gear', 'wall-shield', t + 1.35, deep + 0.26, 0.5, 0.5, this.span(0, 6), true);
          put('gear', 'wall-quiver', t + 1.8, deep + 0.28, 0.3, 0.58, 0.15, true);
          continue;
        }
        if (turn % 3 === 0) {
          put('litter', 'floor-litter', t + this.span(-0.6, 0.6), deep + 0.8, 0.9, 0, this.span(0, 6), true);
          put('gear', 'furniture:crate', t - 0.72, deep + 0.4, 0.7, 0.7, this.span(-0.06, 0.06));
          put('gear', 'furniture:barrel', t + 0.02, deep + 0.38, 0.64, 0.64, this.span(0, 6));
          put('gear', 'furniture:barrel', t + 0.68, deep + 0.36, 0.64, 0.64, this.span(0, 6));
        } else if (turn % 3 === 1) {
          put('gear', 'wall-rack', t - 0.75, deep + 0.28, 1.5, 0.48);
          this.scratches(at, t - 0.75, deep + 0.85);
          if (this.some(0.5)) put('laid', 'top-mug', t + 1.2, deep + 0.24, 0.2, 0, this.span(0, 6), true);
          put('gear', 'furniture:bench', t + 0.85, deep + 0.25, 1.4, 0.4);
          put('laid', 'wall-shield', t + 0.55, deep + 0.25, 0.46, 0.46, this.span(0, 6), true);
        } else {
          put('gear', 'furniture:barrel', t - 0.6, deep + 0.36, 0.62, 0.62, this.span(0, 6));
          put('gear', 'wall-quiver', t - 0.05, deep + 0.26, 0.3, 0.58, 0.1, true);
          put('gear', 'wall-quiver', t + 0.28, deep + 0.26, 0.3, 0.58, -0.12, true);
          put('gear', 'wall-spear', t + 1.1, deep + 0.12, 0.12, 1.35, Math.PI / 2 + 0.04);
        }
      }
    }
  }

  /** Stairs along the inside: a first step on the ground, treads up into the light, a landing level with the walk. */
  private stairs(u: Rampart['ups'][number]) {
    const p = this.up;
    const at = frame(u, u.a);
    const [w, d] = [u.w / 2, u.d / 2];
    const steps = Math.round(this.f.high / 5);
    const land = u.path.length - 2 > steps ? u.w / (steps + 1) : 0;
    const end = w - land;
    // (which side the wall is on)
    const wall = u.path[u.path.length - 1];
    const inner = -(wall.x - u.x) * Math.sin(u.a) + (wall.y - u.y) * Math.cos(u.a) > 0 ? 1 : -1;
    // (a small fire at the head of the stairs, so the watch sees who comes up)
    this.set(this.top, 'gear', ['wall-brazier'], at(w + 0.42, inner * (d + 0.36)), 0.6, 0.6, this.span(0, 6));
    p.put('rim', polyD(box(at, -w, w, -d, d)));
    p.put('base', polyD(box(at, -w, w, -d, d)));
    // (the first step, a little wider, on the ground)
    p.lay('floor', u.a, polyD(box(at, -w - 0.26, -w + 0.05, -d + 0.05, d)));
    p.put('rim', polyD(box(at, -w - 0.26, -w, -d + 0.05, d)));
    // (treads: each a shade lighter than the one below, a dark line at its foot, light on its worn edge)
    p.lay('floor', u.a, polyD(box(at, -w, w, -d, d)));
    const n = Math.max(3, Math.round((end + w) / 0.44));
    const each = (end + w) / n;
    this.treads = Math.max(this.treads, n);
    for (let i = 0; i < n; i++) {
      const t = -w + each * i;
      p.put(`tread${i}`, polyD(box(at, t, t + each, -d, d)));
      p.put('risers', lineD(at(t, -d), at(t, d)));
      p.put('noses', lineD(at(t + 0.07, -d), at(t + 0.07, d)));
      // (worn hollow where everybody steps)
      const [m, k] = [this.span(-0.08, 0.08), d * this.span(0.42, 0.56)];
      p.put('dips', polyD([at(t, m - k), at(t + each * 0.34, m - k * 0.45), at(t + each * 0.38, m), at(t + each * 0.34, m + k * 0.45), at(t, m + k)]));
    }
    p.put('worn', polyD([at(-w, 0), at(end * 0.3, d * 0.08), at(w, 0)], false));
    if (land) p.put('sill-line', lineD(at(end, -d), at(end, d)));
    p.put('steps-shade', polyD(inner > 0 ? box(at, -w, end, d - 0.24, d) : box(at, -w, end, -d, -d + 0.24)));
    // A low wall on the open side, and across the end of the landing.
    const q = -inner * (d - 0.11);
    const m = Math.max(2, Math.round((2 * w) / 0.62));
    for (let i = 0; i < m; i++) this.set(p, 'kerbs', ['wall-merlon'], at(-w + (2 * w * (i + 0.5)) / m, q), ((2 * w) / m) * 0.99, 0.22, u.a + (this.some(0.5) ? Math.PI : 0), { coat: this.hewn() });
    if (land) for (const e of [-0.28, 0.28]) this.set(p, 'kerbs', ['wall-merlon'], at(w - 0.11, e * u.d * 0.8), u.d * 0.44, 0.22, u.a + Math.PI / 2, { coat: this.hewn() });
  }

  private stairLayers(): Layer[] {
    const p = this.up;
    return [
      { d: p.d.get('rim') ?? '', className: 'v-rp-ground', width: 0.9 },
      p.flat('base'),
      ...p.tiled('floor', 'floor:tile', this.old('slabs', 0)),
      ...Array.from({ length: this.treads }, (_, i): Layer => ({ d: p.d.get(`tread${i}`) ?? '', className: 'v-rp-tread', fill: `rgba(12,8,4,${(0.5 * (1 - i / (this.treads - 1))).toFixed(2)})` })),
      ...[0.9, 0.45].map((width): Layer => ({ d: p.d.get('worn') ?? '', className: 'v-rp-path', width })),
      p.flat('noses'),
      p.flat('dips'),
      p.flat('risers'),
      p.flat('steps-shade'),
      p.flat('sill-line'),
      { d: p.d.get('rim') ?? '', className: 'v-rp-rim' },
      p.art('kerbs'),
    ];
  }

  /** At the foot of a side (its ground on the left hand of a to b): grit, weeds and fallen stones. */
  private footOf(a: Point, b: Point, stones = 1) {
    this.foot.put('earth', lineD(a, b));
    const L = len(sub(b, a));
    const at = frame(a, Math.atan2(b.y - a.y, b.x - a.x));
    const face = this.f.kind === 'stone' && stones > 1 ? 1.1 : 0.05;
    const put = (name: string, keys: string[], t: number, q: number, size: number) => {
      const p = at(t, -face - q);
      if (!this.inWay(p)) this.set(this.foot, name, keys, p, size, 0, this.span(0, 6), { fit: true });
    };
    // Weeds and moss in the joint where wall and earth meet.
    for (let t = this.span(0, 1.2); t < L; t += this.span(0.5, 2.2)) {
      const r = this.rng();
      if (r < 0.3) put('weeds', ['wall-moss'], t, 0.02, this.span(0.3, 0.6));
      else if (r < 0.8) put('weeds', [r < 0.65 ? 'tuft' : 'grass'], t, this.span(0.02, 0.2), this.span(0.3, 0.6));
    }
    // What came off the wall, in little groups with bare ground between them: more where it's badly kept.
    for (let t = this.span(0, 3); t < L; t += this.span(1.8, 5.5) / (1 + this.worn)) {
      const n = Math.round(this.span(2, 5));
      if (this.some(0.16 * stones * (1 + this.worn))) put('bits', ['wall-rubble'], t, this.span(0.25, 0.7), this.span(0.5, 0.95));
      for (let i = 0; i < n; i++) put('bits', i < 2 ? ['pebbles'] : ['stone'], t + this.span(-0.9, 0.9), Math.abs(this.span(-0.7, 1) * (i < 2 ? 1.4 : 0.8)) + 0.12, i < 2 ? this.span(0.45, 0.85) : this.span(0.16, 0.36));
    }
    // Grass growing in from outside, less and less towards the wall.
    if (stones > 1) for (let t = this.span(0, 0.6); t < L; t += this.span(0.7, 1.7)) {
      const q = 0.5 + 2.4 * Math.sqrt(this.rng());
      put('weeds', [this.some(0.8) ? 'tuft' : 'grass'], t, q, this.span(0.3, 0.45) + q * 0.18);
    }
  }

  /** What the guards keep up there, along the edges so the walk stays free. */
  private kit(pass: Pass, at: At, ang: number, t: number, q0: number, q1: number) {
    const r = this.rng();
    const gear = (key: string, dt: number, q: number, w: number, h: number, a = 0, fit = false) => this.set(pass, 'gear', [key], at(t + dt, q), w, h, ang + a, fit ? { fit } : {});
    if (r < 0.28) gear('wall-rack', 0, q0 + 0.28, 1.5, 0.5, 0);
    else if (r < 0.5) {
      gear('furniture:barrel', -0.4, q0 + 0.36, 0.66, 0.66, this.span(0, 6));
      if (this.some(0.6)) gear('furniture:crate', 0.32, q0 + 0.34, 0.6, 0.6, this.span(-0.2, 0.2));
      if (this.some(0.5)) gear('wall-spear', 1.1, q0 + 0.14, 0.12, 1.4, Math.PI / 2 + this.span(-0.05, 0.05));
    } else if (r < 0.68) {
      gear('wall-quiver', 0, q0 + 0.2, 0.3, 0.6, Math.PI / 2 + this.span(-0.3, 0.3), true);
      gear('wall-shield', 0.62, q0 + 0.2, 0.52, 0.52, this.span(0, 6), true);
    } else if (r < 0.86) gear('wall-brazier', 0, q1 - 0.42, 0.78, 0.78, this.span(0, 1), true);
    else gear('furniture:firewood', 0, q0 + 0.3, 1.2, 0.5);
  }

  // ---- logs ----

  logs() {
    const { f, half } = this;
    const wall = new Pass('logs');
    const deckPass = new Pass('decks');
    const top = new Pass('lookouts');
    const deep = parapetOf(f);
    const deck = this.deal(LOG_FINDS[this.temper], 60);
    const landings = f.ups.map((u) => u.path[u.path.length - 1]);
    for (const line of f.lines) {
      const out = alongside(line, -half);
      const inn = alongside(line, half);
      for (let i = 1; i < line.length; i++) {
        const ang = Math.atan2(line[i].y - line[i - 1].y, line[i].x - line[i - 1].x);
        const L = len(sub(out[i], out[i - 1]));
        const at = frame(out[i - 1], ang);
        this.footOf(out[i - 1], out[i], 0.3);
        this.footOf(inn[i], inn[i - 1], 0.3);
        this.bank(at, L);
        const mine = f.walk ? this.logPlan(at, L, landings, deck) : [];
        for (const [kind, t] of mine) find(this, kind, at, ang, t, deep, f.thick);
        if (f.walk) this.planks(wall, [out[i - 1], out[i], inn[i], inn[i - 1]], at, ang, L, f.thick, deep);
        this.trunks(wall, at, ang, L, deep);
        for (let t = this.span(2, 5); t < L - 1; t += this.span(4, 9)) this.stakes(at, ang, t);
        if (f.walk && L > 3) for (let t = this.span(1.5, 4); t < L - 1.2; t += this.span(6, 10)) if (!mine.some(([k, m]) => Math.abs(m - t) < FIND_LONG[k] / 2 + 1.6)) this.kit(wall, at, ang, t, deep + 0.12, f.thick - 0.2);
      }
    }
    for (const g of f.gates) this.logGate(deckPass, g);
    for (const t of f.towers) this.lookout(top, t);
    for (const u of f.ups) this.ladder(u.kind === 'ladder' ? top : wall, u);
    this.ditch();
    const g = this.foot;
    const set = (p: Pass): Layer[] => [
      p.flat('under'),
      p.art('beams'),
      p.flat('edge'),
      ...p.tiled('planks', 'floor:planks'),
      p.flat('gaps'),
      p.flat('aged'),
      p.flat('dim'),
      p.flat('pale'),
      p.flat('shade'),
      p.flat('shade2'),
      ...p.snow('drift'),
      p.art('rails'),
      p.art('steps'),
      p.art('ladder'),
      p.art('gear'),
      p.plain('embers'),
      p.flat('trunk-shade'),
      p.art('trunks'),
      ...p.snow('cap'),
      { d: '', className: '', slot: 'wallsun', art: p.group('trunks') },
      p.flat('rope'),
      p.flat('iron'),
      p.art('posts'),
      p.art('top'),
    ];
    this.layers.push(
      { d: g.d.get('earth') ?? '', className: 'v-rp-earth', width: 1, when: 'plain' },
      g.flat('mouth'),
      g.flat('mouth2'),
      ...[0, 1, 2].map((n): Layer => ({ ...g.flat(`bank${n}`), when: 'plain' })),
      ...[0, 1, 2, 3, 4].map((n): Layer => ({ ...g.flat(`ditch${n}`), when: 'plain' })),
      { ...g.flat('bank-dark'), when: 'plain' },
      g.flat('sunk0'),
      g.flat('sunk1'),
      g.art('bits'),
      g.art('heap'),
      g.flat('under'),
      ...g.tiled('boards', 'floor:planks'),
      g.flat('gaps'),
      g.flat('worn-boards'),
      g.art('rails'),
      g.art('weeds'),
      g.art('stakes'),
      g.art('doors'),
      g.art('things'),
      g.plain('embers'),
      ...set(wall),
      ...set(deckPass),
      ...this.stains(this.top, 'scorch'),
      ...this.stains(this.top, 'dust'),
      this.top.flat('lime'),
      this.top.art('litter'),
      this.top.art('gear'),
      this.top.art('laid'),
      ...set(top),
      ...this.overLayers(),
    );
  }

  /** What there is to come across on a log walk: about every dozen squares, clear of its gates and ladders. */
  private logPlan(at: At, L: number, landings: Point[], deck: Find[]): [Find, number][] {
    const out: [Find, number][] = [];
    if (L < 5) return out;
    const n = Math.max(1, Math.round(L / 12));
    for (let i = 0; i < n; i++) {
      const t = ((i + 0.5) * L) / n + (n > 1 ? this.span(-1, 1) : 0);
      const pick = deck.findIndex((k) => {
        const l = FIND_LONG[k] / 2 + 0.5;
        return t - l > 0 && t + l < L && !landings.some((p) => dist(p, at(t, 1)) < l + 1.2);
      });
      if (pick >= 0) out.push([deck.splice(pick, 1)[0], t]);
    }
    return out;
  }

  /** The bank of earth and field stones the logs stand in, on their outside. */
  private bank(at: At, L: number) {
    const n = Math.max(2, Math.round(L / 0.9));
    const wave = Array.from({ length: n + 1 }, () => this.span(0.75, 1.1));
    [1.05, 0.8, 0.52].forEach((k, i) => this.foot.put(`bank${i}`, smoothBlob([at(0, 0.2), ...wave.map((w, j) => at((L * j) / n, -w * k)), at(L, 0.2)])));
    for (let t = this.span(0, 0.4); t < L; t += this.span(0.45, 0.95)) {
      const p = at(t, -this.span(0.34, 0.72));
      if (!this.inWay(p, 0.5)) this.set(this.foot, 'heap', this.some(0.72) ? ['stone'] : ['wall-rubble', 'rubble-small'], p, this.span(0.42, 0.78), 0, this.span(0, 6), { fit: true });
    }
  }

  /** A row of sharpened trunks along an edge, each its own size, lashed to a long log behind them. */
  private trunks(pass: Pass, at: At, ang: number, L: number, deep: number) {
    const n = Math.max(1, Math.round(L / 0.54));
    const step = L / n;
    pass.put('trunk-shade', polyD(box(at, 0, L, -0.08, deep + 0.02)));
    const m = Math.max(1, Math.round(L / 2.1));
    for (let i = 0; i < m; i++) this.set(pass, 'rails', ['wall-log'], at((L * (i + 0.5)) / m, deep + 0.06 + this.span(-0.02, 0.02)), L / m + 0.12, 0.25, ang + this.span(-0.015, 0.015));
    for (let i = 0; i < n; i++) {
      const t = step * (i + 0.5) + this.span(-0.03, 0.03);
      const r = this.span(0.6, 0.8);
      this.set(pass, 'trunks', [this.some(0.09 + this.worn * 0.2) ? 'wall-post' : 'wall-spike'], at(t, deep / 2 - 0.09 + this.span(-0.07, 0.07)), r, r, this.span(0, 6));
      // (rope round every third one and the rail, an iron strap now and then)
      if (i % 3 === 1) for (const o of [-0.05, 0.02]) pass.put('rope', lineD(at(t + o - 0.03, deep - 0.05), at(t + o + 0.05, deep + 0.19)));
      else if (this.some(0.05)) pass.put('iron', lineD(at(t - 0.32, deep - 0.02), at(t + 0.32, deep - 0.02)));
    }
  }

  /** Boards laid across a walk, on beams whose ends stick out behind it. */
  private planks(pass: Pass, quad: Point[], at: At, ang: number, L: number, thick: number, deep: number) {
    pass.put('under', polyD(quad));
    for (let t = 0.5; t < L; t += L / Math.max(1, Math.round(L / 1.9))) {
      this.set(pass, 'beams', ['wall-log'], at(t, thick - 0.25), 1.1, 0.22, ang + Math.PI / 2);
      this.set(pass, 'posts', ['wall-post'], at(t, thick + 0.02), 0.34, 0.34, this.span(0, 6));
    }
    pass.put('edge', polyD(quad));
    pass.lay('planks', ang + Math.PI / 2, polyD(quad));
    pass.put('aged', polyD(quad));
    for (let t = this.span(0.2, 0.4); t < L; t += this.span(0.3, 0.46)) {
      pass.put('gaps', lineD(at(t, deep), at(t + this.span(-0.02, 0.02), thick - 0.04)));
      if (this.some(0.3)) pass.put(this.some(0.6) ? 'dim' : 'pale', polyD(box(at, t, t + 0.34, deep, thick - 0.05)));
    }
    pass.put('shade', polyD(box(at, 0, L, deep - 0.05, deep + 0.5)));
    pass.put('shade2', polyD(box(at, 0, L, deep - 0.05, deep + 0.26)));
    this.drift(pass, at, L, deep, 1, 0.7);
    this.drift(pass, at, L, thick - 0.1, -1, 0.4);
    // (a log along the open edge, to feel where it ends)
    const m = Math.max(1, Math.round(L / 2.1));
    for (let i = 0; i < m; i++) this.set(pass, 'rails', ['wall-log'], at((L * (i + 0.5)) / m, thick - 0.08), L / m + 0.08, 0.2, ang + this.span(-0.015, 0.015));
  }

  private stakes(at: At, ang: number, t: number) {
    const p = at(t, -0.95 - this.span(0, 0.25));
    if (this.inWay(p, 1.2)) return;
    this.set(this.foot, 'stakes', ['wall-stakes'], p, this.span(1.5, 1.8), 0, ang + this.span(-0.12, 0.12), { fit: true });
  }

  private logGate(pass: Pass, g: Rampart['gates'][number]) {
    const at: At = (t, q) => gatePoint(g, t, q);
    const [l, d, w] = [g.len / 2, g.d / 2, g.w / 2];
    const deep = parapetOf(this.f);
    const road = g.over === 'road';
    if (road)
      for (const e of [-1, 1]) {
        // The leaves of the gate, open against the road's sides.
        this.set(this.foot, 'doors', ['wall-log-gate'], at(e * (w + 0.1), -d - w * 0.5), w + 0.1, 0.42, g.a + e * (Math.PI / 2 - 0.12));
        this.set(this.foot, 'things', ['wall-brazier'], at(e * (w + 1.05), -d - 0.9), 0.85, 0.85, this.span(0, 1), { fit: true });
      }
    if (g.top) {
      for (const s of [-1, 1]) for (const [name, q] of [['mouth', 1.1], ['mouth2', 0.5]] as const) this.foot.put(name, polyD(box(at, -w, w, s > 0 ? 0 : -d - q, s > 0 ? d + q : 0)));
      const quad = rect(g.x, g.y, g.len, g.d, g.a);
      const o = frame(at(-l, -d), g.a);
      this.planks(pass, quad, o, g.a, g.len, g.d, deep);
      this.trunks(pass, o, g.a, g.len, deep);
      this.set(pass, 'gear', ['wall-brazier'], at((this.some(0.5) ? 1 : -1) * (l - 0.7), d - 0.6), 0.75, 0.75, this.span(0, 1), { fit: true });
      this.set(pass, 'gear', ['wall-rack'], at(0, -d + deep + 0.42), 1.4, 0.46, g.a);
      // (a roof over it: the strongest thing in the village)
      if (road) {
        shelter(this, at(0, 0.1), g.a, g.len + 0.7, g.d + 0.7);
        for (const e of [-1, 1]) this.set(this.over, 'poles', ['wall-shield'], at(e * (w + 0.75), -d - 0.42), 0.62, 0.62, g.a + e * 0.3, { fit: true });
        banner(this, frame(g, g.a), g.a, 0, -d - 0.25, -d - 1.7, 1);
      }
    } else {
      // (no walk over it: a block of upright logs either side, a beam across)
      for (const e of [-1, 1]) {
        const a = e < 0 ? -l : w;
        const o = frame(at(a, -d), g.a);
        pass.put('under', polyD(box(at, a, a + l - w, -d, d)));
        for (let q = 0.25; q < g.d; q += 0.42) for (let t = 0.22; t < l - w; t += 0.42) this.set(pass, 'trunks', ['wall-spike'], o(t, q), 0.5, 0.5, this.span(0, 6));
      }
      if (road) {
        for (const q of [-0.16, 0.16]) this.set(pass, 'rails', ['wall-log'], at(0, q), g.w + 1.4, 0.36, g.a + q * 0.06);
        for (const t of [-1, 0, 1]) this.set(this.over, 'poles', ['wall-shield'], at(t * g.w * 0.27, -0.28), 0.6, 0.6, g.a + t * 0.4, { fit: true });
      }
    }
    // Its big corner posts.
    for (const t of [-w - 0.18, w + 0.18]) for (const q of [-d + 0.12, d - 0.12]) this.set(pass, 'posts', ['wall-post'], at(t, q), 0.62, 0.62, this.span(0, 6));
    if (road) for (const e of [-1, 1]) this.set(pass, 'top', ['wall-flag'], at(e * (l - 0.15), -d - 0.65), 1.9, 0, g.a + Math.PI / 2 - e * 0.35, { fit: true, v: this.flag });
  }

  private lookout(pass: Pass, t: Rampart['towers'][number]) {
    const at = frame(t, t.a);
    const [w, d] = [t.w / 2, t.d / 2];
    const quad = rect(t.x, t.y, t.w, t.d, t.a);
    pass.put('under', polyD(rect(t.x, t.y, t.w + 0.2, t.d + 0.2, t.a)));
    this.planks(pass, quad, frame(at(-w, -d), t.a), t.a, t.w, t.d, 0.42);
    // Sharpened logs on three sides, the back open to the ladder.
    this.trunks(pass, frame(at(-w, -d), t.a), t.a, t.w, 0.42);
    this.trunks(pass, frame(at(-w, d), t.a - Math.PI / 2), t.a - Math.PI / 2, t.d, 0.42);
    this.trunks(pass, frame(at(w, -d), t.a + Math.PI / 2), t.a + Math.PI / 2, t.d, 0.42);
    for (const x of [-1, 1]) for (const y of [-1, 1]) this.set(pass, 'posts', ['wall-post'], at(x * (w - 0.1), y * (d - 0.1)), 0.66, 0.66, this.span(0, 6));
    const s = this.some(0.5) ? 1 : -1;
    this.set(pass, 'gear', ['wall-brazier'], at(s * (w - 0.95), -d + 1), 0.8, 0.8, this.span(0, 1), { fit: true });
    this.set(pass, 'gear', ['wall-spear'], at(-s * (w - 0.72), 0.1), 0.13, 1.5, t.a + this.span(-0.06, 0.06));
    this.set(pass, 'gear', ['wall-spear'], at(-s * (w - 0.86), 0), 0.13, 1.5, t.a + this.span(-0.06, 0.06));
    if (this.some(0.6)) this.set(pass, 'gear', ['furniture:barrel'], at(-s * (w - 0.95), -d + 1), 0.62, 0.62, this.span(0, 6));
    const n = this.looks++;
    if (n % 3 === 0) shelter(this, at(0, -0.12), t.a, t.w + 0.9, t.d + 0.5);
    else if (n % 3 === 1) banner(this, at, t.a, 0, -d + 0.05, -d - 1.5, 1);
    else this.set(this.over, 'poles', ['furniture:lean-to'], at(0, -d + 0.95), t.w - 0.2, 1.6, t.a);
    if (n % 3 !== 1) this.set(pass, 'top', ['wall-flag'], at(s * (w - 0.1), -d - 0.4), 1.5, 0, t.a + Math.PI / 2 + s * 0.5, { fit: true, v: this.flag });
  }

  /** A ladder leaning on the edge, or stairs of split logs. */
  private ladder(pass: Pass, u: Rampart['ups'][number]) {
    if (u.kind === 'ladder') return this.set(pass, 'ladder', ['wall-ladder', 'furniture:ladder'], u, 0.85, Math.max(1.3, u.w), u.a + Math.PI / 2);
    const at = frame(u, u.a);
    pass.put('under', polyD(rect(u.x, u.y, u.w + 0.1, u.d + 0.1, u.a)));
    const n = Math.max(3, Math.round(u.w / 0.34));
    for (let i = 0; i < n; i++) this.set(pass, 'steps', ['wall-log'], at(-u.w / 2 + (u.w * (i + 0.5)) / n, 0), u.d + 0.12, (u.w / n) * 0.94, u.a + Math.PI / 2 + this.span(-0.02, 0.02));
    for (const s of [-1, 1]) this.set(pass, 'rails', ['wall-log'], at(0, s * (u.d / 2)), u.w + 0.1, 0.2, u.a);
  }
}

/** Whether this picture is one of the blocks or trunks that stand up along the edge. */
export const standsUp = (s: Spot) => /^rampart-.*-(high|trunks)$/.test(s.group);

/** The light of the hour on the battlements: each block's sides towards the sun bright, the others dark. */
export function rampartSun(spots: Spot[], sun: Point): Layer[] {
  const last = lit.get(spots);
  if (last && last.x === sun.x && last.y === sun.y) return last.layers;
  const layers = sunOn(spots, sun);
  lit.set(spots, { ...sun, layers });
  return layers;
}
const lit = new WeakMap<Spot[], Point & { layers: Layer[] }>();

function sunOn(spots: Spot[], sun: Point): Layer[] {
  let lit = '';
  let dark = '';
  for (const s of spots) {
    if (s.w < 0.3) continue;
    if (s.group.endsWith('trunks')) {
      // (a round trunk: a crescent in the shade)
      const a = Math.atan2(sun.y, sun.x) + Math.PI;
      const r = s.w * 0.47;
      const arc = [-1.25, -0.8, -0.35, 0, 0.35, 0.8, 1.25].map((k) => ({ x: s.x + Math.cos(a + k) * r, y: s.y + Math.sin(a + k) * r }));
      const back = [1, 0.5, 0, -0.5, -1].map((k) => ({ x: s.x + Math.cos(a + k) * r * 0.45, y: s.y + Math.sin(a + k) * r * 0.45 }));
      dark += polyD([...arc, ...back]);
      continue;
    }
    const c = rect(s.x, s.y, s.w * 0.95, s.h * 0.93, s.a);
    const inner = rect(s.x, s.y, s.w * 0.95 - 0.16, s.h * 0.93 - 0.16, s.a);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const u = norm(sub(c[j], c[i]));
      const k = u.y * sun.x - u.x * sun.y;
      if (Math.abs(k) < 0.25) continue;
      const side = polyD([c[i], c[j], inner[j], inner[i]]);
      if (k > 0) lit += side;
      else dark += side;
    }
  }
  return [{ d: dark, className: 'v-rp-sun-dark' }, { d: lit, className: 'v-rp-sun-lit' }];
}
