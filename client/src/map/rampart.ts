// The wall round a village, a town or a city, built up piece by piece as a mason or a carpenter
// would. Stone: a dark foot in gravel and weeds, the outer face of coursed blocks with buttresses,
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
import { alongside, gatePoint, parapetOf, rampartRim, strip, type Rampart, type Rim } from '../../../shared/rampart.ts';
import { distToSegment, pointInPoly, rect } from '../../../shared/shapes.ts';
import type { CoatRef } from '../board/coat.ts';
import { climateOf } from './climate.ts';
import type { Layer, Spot } from './art.ts';
import { circleD, len, lineD, norm, polyD, smoothBlob, sub } from './svg.ts';

/** How wide the kerb is, on the side of the houses. */
const KERB = 0.3;
/** How tall the battlements stand over the walk (for the shadows of the hour). */
export const BATTLEMENT_HEIGHT = 0.8;

/** Places where it has seen fighting, or nobody has looked after it: more broken blocks. */
const WORN = /war|siege|ruin|abandon|haunt|curs|desolat|burn|attack|undead|plague/i;

/** A frame laid on the map: a point `along` a direction and `across` it (more than 0: inwards). */
type At = (along: number, across: number) => Point;
const frame = (o: Point, a: number): At => {
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return (t, q) => ({ x: o.x + c * t - s * q, y: o.y + s * t + c * q });
};
/** An outline moved inwards by `d`, corner for corner (the inside on its right hand). */
const alongLoop = (pts: Point[], d: number): Point[] =>
  pts.map((p, i) => {
    const u = norm(sub(p, pts[(i + pts.length - 1) % pts.length]));
    const v = norm(sub(pts[(i + 1) % pts.length], p));
    const k = Math.max(0.3, 1 + u.x * v.x + u.y * v.y);
    return { x: p.x - ((u.y + v.y) / k) * d, y: p.y + ((u.x + v.x) / k) * d };
  });
const box = (at: At, t0: number, t1: number, q0: number, q1: number) => [at(t0, q0), at(t1, q0), at(t1, q1), at(t0, q1)];

/** The shape drawn for a picture without the art: round things, blocks and boards; the small stuff not at all. */
const plainShape = (key: string, p: Point, w: number, h: number, a: number) =>
  /brazier|barrel|spike|post|cauldron/.test(key) ? circleD(p.x, p.y, w * 0.47) : h && !/ivy|moss|spear|quiver|flag|ballista|rubble|winch|stairs/.test(key) ? polyD(rect(p.x, p.y, w * 0.94, h * 0.94, a)) : '';

/** Path data by layer name; what turns with the wall also by its direction. */
class Pass {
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
export function rampartLayers(walls: Rampart[], place: Pick<Place, 'kind' | 'seed' | 'context'>): { layers: Layer[]; spots: Spot[] } {
  if (!walls.length) return { layers: [], spots: [] };
  // (worked out once a map: the map, its shadows and its light all ask)
  // (unchanged features keep their object from one map to the next: the country and the words may still differ)
  const as = `${place.seed}|${climateOf(place)}|${place.context?.mood}|${place.context?.description}`;
  const known = built.get(walls[0]);
  if (known?.as === as) return known;
  const layers: Layer[] = [];
  const spots: Spot[] = [];
  walls.forEach((f, i) => {
    const b = new Builder(f, place, i);
    if (f.kind === 'stone') b.stone();
    else b.logs();
    layers.push(...b.layers.filter((l) => l.d || l.art));
    spots.push(...b.spots);
  });
  const out = { as, layers, spots };
  built.set(walls[0], out);
  return out;
}
const built = new WeakMap<Rampart, { as: string; layers: Layer[]; spots: Spot[] }>();

/** Where fires burn on the walls (braziers and cauldrons): only to draw their light at night. */
export function wallFires(place: Pick<Place, 'kind' | 'features' | 'seed' | 'context'>): Point[] {
  const walls = place.features.filter((f): f is Rampart => f.t === 'rampart');
  return rampartLayers(walls, place).spots.filter((s) => s.keys[0] === 'wall-brazier').map(({ x, y }) => ({ x, y }));
}

class Builder {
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
  readonly foot = new Pass('foot');
  readonly top = new Pass('top');
  readonly up = new Pass('stairs');
  readonly snow: boolean;
  readonly desert: boolean;
  /** How many steps its stairs have. */
  private treads = 0;

  constructor(f: Rampart, place: Pick<Place, 'kind' | 'seed' | 'context'>, i: number) {
    this.f = f;
    this.rng = makeRng((place.seed ^ hashKey(`rampart${i}`)) >>> 0);
    this.worn = WORN.test(`${place.context?.mood ?? ''} ${place.context?.description ?? ''}`) ? 0.5 : 0.16;
    this.age = this.worn > 0.3 ? 2 : [0, 1, 1, 1, 2][Math.floor(this.rng() * 5)];
    this.half = f.thick / 2;
    this.snow = climateOf(place) === 'snow';
    this.desert = climateOf(place) === 'desert';
    this.flag = Math.floor(this.rng() * 4);
  }

  // ---- little helpers ----

  private some(k: number) {
    return this.rng() < k;
  }
  private span(a: number, b: number) {
    return a + this.rng() * (b - a);
  }
  /** A picture (and the plain shape drawn for it without the art). */
  private set(pass: Pass, name: string, keys: string[], p: Point, w: number, h: number, a: number, more: Partial<Spot> = {}) {
    if ((this.snow || this.desert) && (keys[0] === 'wall-moss' || keys[0] === 'wall-ivy')) return;
    this.spots.push({ group: pass.group(name), keys, x: p.x, y: p.y, w, h, a, ...more });
    if (this.snow && /^(high|low|trunks|posts|buttress)$/.test(name)) this.cap(pass, p, w, h, a);
    pass.put(name, plainShape(keys[0], p, w, h, a));
    if (keys[0] === 'wall-brazier') pass.put('embers', circleD(p.x, p.y, w * 0.26));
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
  private stain(name: 'damp' | 'scorch' | 'trodden', c: Point, r: number, pass = this.top) {
    const ring = Array.from({ length: 7 }, () => this.span(0.6, 1.2));
    for (const [i, m] of (name === 'damp' ? [1, 0.7, 0.4] : [1, 0.86, 0.72, 0.58, 0.44]).entries()) pass.put(`${name}${i}`, smoothBlob(ring.map((e, j) => ({ x: c.x + Math.cos((j / 7) * Math.PI * 2) * r * e * m, y: c.y + Math.sin((j / 7) * Math.PI * 2) * r * e * m }))));
  }
  private stains = (pass: Pass, name: 'damp' | 'scorch' | 'trodden'): Layer[] => [0, 1, 2, 3, 4].map((i) => ({ d: pass.d.get(`${name}${i}`) ?? '', className: `v-rp-${name}` }));

  /** Old stone as this wall is built of: in the desert sandstone. */
  private old(coat: 'slabs' | 'hewn' | 'gravel', n: number): CoatRef {
    return `${coat}~${n + (this.desert ? 100 : 0)}`;
  }
  /** The coat of a block of the wall: old as the wall is, each worn in one of eight ways. */
  private hewn(): CoatRef {
    return this.old('hewn', this.age * 8 + Math.floor(this.rng() * 8));
  }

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

    // ---- where everybody walks: worn smooth down the middle, wandering a little ----
    const mid = (deep + 0.55 + f.thick - KERB) / 2 - half;
    for (const [a, b] of runs) {
      const L = dist(a, b);
      const at = frame(a, Math.atan2(b.y - a.y, b.x - a.x));
      const n = Math.max(1, Math.round(L / 2.4));
      top.put('path', polyD(Array.from({ length: n + 1 }, (_, i) => at((L * i) / n, mid + (i % n ? this.span(-0.22, 0.22) : 0))), false));
    }

    // ---- weather: damp and moss along the battlements ----
    const openings = f.ups.filter((u) => u.kind === 'stairs').map((u) => u.path[u.path.length - 2]);
    for (const { a, b, out } of rim.flat()) {
      const L = len(sub(b, a));
      const at = frame(a, Math.atan2(b.y - a.y, b.x - a.x));
      // (the shady side: walls whose battlements keep the sun off)
      const shady = out && (b.x - a.x) / (L || 1) < 0.35;
      for (let t = this.span(0, 3); t < L; t += this.span(2.2, 6)) this.stain('damp', at(t, out ? deep + this.span(-0.05, 0.25) : this.span(0.3, 0.5)), this.span(0.4, 0.95));
      if (out) for (let t = this.span(0.2, 5); t < L; t += this.span(3, 9) * (shady ? 0.6 : 1.3)) this.set(top, 'growth', ['wall-moss'], at(t, deep + this.span(0, 0.1)), this.span(0.2, 0.42), 0, this.span(0, 6), { fit: true });
      if (this.worn > 0.3) for (let t = this.span(1, 8); t < L; t += this.span(5, 12)) this.stain('scorch', at(t, this.span(0.6, f.thick - 0.6)), this.span(0.5, 1.1));
      this.footOf(a, b);
      // (gravel along it, but not where the road goes through)
      const ways = f.gates.filter((g) => g.over === 'road').flatMap((g) => {
        const d = sub(g, a);
        const u = norm(sub(b, a));
        return Math.abs(d.x * u.y - d.y * u.x) < g.d / 2 + (g.jut ?? 0) + 0.3 ? [[d.x * u.x + d.y * u.y - g.w / 2 - 0.3, d.x * u.x + d.y * u.y + g.w / 2 + 0.3]] : [];
      });
      let from = 0;
      for (const [t0, t1] of [...ways.sort((x, y) => x[0] - y[0]), [L, L]]) {
        if (Math.min(t0, L) > from + 0.05) foot.put(out ? 'gravel-out' : 'gravel-in', lineD(at(from, 0), at(Math.min(t0, L), 0)));
        from = Math.max(from, t1);
      }
      // (ivy climbing up the outer face, over the edge here and there)
      if (out && L > 5) for (let t = this.span(2, 18 - this.age * 5); t < L - 1.5; t += this.span(9, 22 - this.age * 4)) if (!this.inWay(at(t, 0), 2)) for (let k = 0; k < 3; k++) this.set(top, 'ivy', ['wall-ivy'], at(t + (k - 1) * this.span(0.3, 0.55), this.span(-0.4, -0.05)), this.span(0.45, 0.7), 0, Math.atan2(b.y - a.y, b.x - a.x) + this.span(-0.7, 0.7) + (k % 2 ? Math.PI : 0), { fit: true });
    }

    // ---- the battlements round the outside, a low kerb on the side of the houses ----
    for (const loop of rim) {
      const off = (d: number) => alongLoop(loop.map((r) => r.a), d);
      const [r0, r1] = [off(0), off(deep)];
      const fades = [0.14, 0.28, 0.44, 0.62, 0.84].map((d) => off(deep + d));
      const [k1, k2] = [off(KERB), off(KERB + 0.2)];
      // (the foot of the wall juts out under it, no two stones alike)
      const footing: Point[] = [];
      loop.forEach(({ a, b, out }, i) => {
        const j = (i + 1) % loop.length;
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        const at = frame(a, ang);
        const L = len(sub(b, a));
        for (let t = 0; t < L - 0.3; ) {
          const w = Math.min(L - t, this.span(0.5, 1.3));
          const q = -this.span(0.03, 0.11 + this.age * 0.05);
          footing.push(at(t, q), at(t + w - 0.04, q + this.span(-0.02, 0.02)));
          t += w;
        }
        if (out) {
          top.lay('sill', ang, polyD([r0[i], r0[j], r1[j], r1[i]]));
          top.put('sill-dark', polyD([r0[i], r0[j], r1[j], r1[i]]));
          top.put('sill-line', lineD(r1[i], r1[j]));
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
      foot.put('footing', polyD(footing));
      this.battlements(loop, deep);
    }
    this.gear(rim.flat(), openings, deep);
    for (const p of openings) this.stain('trodden', p, 1.1);
    for (const t of f.towers) this.bay(t, deep);
    for (const u of f.ups) this.stairs(u);

    const old = this.old('slabs', this.age + 1);
    const rimD = top.d.get('rim') ?? '';
    this.layers.push(
      { d: foot.d.get('earth') ?? '', className: 'v-rp-earth', width: 1.6, when: 'plain' },
      ...[2.2, 1.1].map((width): Layer => ({ d: rimD, className: 'v-rp-ground', width })),
      // (loose gravel round its foot, thick close by, thinning out)
      ...(['in', 'out'] as const).flatMap((side) => [5, 3.4, 1.8].map((w, n): Layer => ({ d: foot.d.get(`gravel-${side}`) ?? '', className: 'v-rp-gravel', width: side === 'in' ? w * 0.6 : w, tex: 'floor:cave', coat: this.old('gravel', n), when: 'tex' }))),
      foot.flat('ruts'),
      foot.flat('mouth0'),
      foot.flat('mouth1'),
      foot.flat('mouth2'),
      ...this.stains(foot, 'scorch'),
      foot.art('bits'),
      foot.art('weeds'),
      { d: foot.d.get('footing') ?? '', className: 'v-rp-footing', tex: 'floor:tile', coat: this.old('slabs', 0) },
      foot.flat('door-dark'),
      foot.art('doors'),
      foot.art('jambs'),
      foot.art('things'),
      foot.plain('embers'),
      ...this.stairLayers(),
      top.flat('base'),
      top.flat('hole-dark'),
      ...top.tiled('floor', 'floor:tile', old),
      ...top.tiled('deck', 'floor:tile', old),
      ...[1.5, 0.95, 0.5].map((width): Layer => ({ d: top.d.get('path') ?? '', className: 'v-rp-path', width })),
      ...this.stains(top, 'trodden'),
      ...this.stains(top, 'damp'),
      ...this.stains(top, 'scorch'),
      top.flat('scratch'),
      top.art('growth'),
      top.flat('rust'),
      top.flat('bars'),
      top.flat('bars-lit'),
      top.flat('frame'),
      top.flat('frame-lit'),
      ...[0, 1, 2, 3, 4].map((n): Layer => ({ d: top.d.get(`shade${n}`) ?? '', className: 'v-rp-shade' })),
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
      top.art('litter'),
      top.art('gear'),
      top.art('laid'),
      top.plain('embers'),
      ...top.tiled('wedge', 'floor:tile', this.old('slabs', 0)),
      top.art('high'),
      ...top.snow('cap'),
      { d: '', className: '', slot: 'wallsun', art: top.group('high') },
      top.art('ivy'),
      top.art('top'),
    );
  }

  /**
   * The battlements: one even row round the outside. A square block on every corner, then blocks
   * and gaps of the same size all along a side, each gap closed by a lower, darker stone.
   */
  private battlements(loop: Rim[], deep: number) {
    const { top } = this;
    const n = loop.length;
    const block = 0.62;
    const gap = 0.2;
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
      return { u, v, c, square, turn, lean, in: inner(deep), reach: square ? along + 0.27 : Math.max(lean + 0.1, 0.27), both: before.out && r.out, one: before.out !== r.out };
    });
    corner.forEach((k, i) => {
      if (!k.both && !k.one) return;
      const r = loop[i].out ? loop[i] : loop[(i + n - 1) % n];
      const ang = Math.atan2(r.b.y - r.a.y, r.b.x - r.a.x);
      if (k.square || k.one) return this.stoneBlock(top, k.c, k.square ? 0.56 : 0.5, k.square ? 0.56 : deep * 1.2, ang, true);
      // (a stone cut to the corner: square on to both its neighbours)
      const w = k.reach - 0.01;
      const [near, far] = k.turn > 0 ? [w, w - k.lean] : [w - k.lean, w];
      const p = loop[i].a;
      const on = (o: Point, d: Point, l: number) => ({ x: o.x + d.x * l, y: o.y + d.y * l });
      top.lay('wedge', Math.atan2(k.v.y, k.v.x), polyD([p, on(p, k.v, near), on(k.in, k.v, far), k.in, on(k.in, k.u, -far), on(p, k.u, -near)]));
    });
    loop.forEach((r, i) => {
      if (!r.out) return;
      const L = len(sub(r.b, r.a));
      const at = frame(r.a, Math.atan2(r.b.y - r.a.y, r.b.x - r.a.x));
      const ang = Math.atan2(r.b.y - r.a.y, r.b.x - r.a.x);
      const [t0, t1] = [Math.max(0, corner[i].reach), L - Math.max(0, corner[(i + 1) % n].reach)];
      const room = t1 - t0;
      if (room < 0.12) return;
      const m = Math.max(0, Math.round((room - gap) / (block + gap)));
      const k = m ? room / (m * block + (m + 1) * gap) : 1;
      const [bw, gw] = [block * k, m ? gap * k : room];
      for (let g = 0; g <= m; g++) {
        const c = t0 + g * (bw + gw) + gw / 2;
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
          } else this.stoneBlock(top, at(mid, deep / 2 + this.span(-0.03, 0.02) * (0.5 + this.age)), bw * this.span(0.95, 1.03), deep * this.span(0.98, 1.12), ang);
        }
      }
    });
  }

  private stoneBlock(pass: Pass, c: Point, w: number, h: number, a: number, corner = false) {
    const bad = this.some(this.worn > 0.3 ? 0.45 : 0.03);
    const key = corner || w < h * 1.25 ? 'wall-block' : 'wall-merlon';
    this.set(pass, 'high', bad ? [`${key}-worn`, key] : [key], c, w, h, a + this.span(-0.02, 0.02) * (1 + this.age * 0.5) + (this.some(0.5) ? Math.PI : 0), { coat: this.hewn() });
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
    if (g.over !== 'road') return lay(deck, g.a);

    // ---- the gratings, slanting in with the bridge's front ----
    const n = g.w >= 3.5 ? 3 : 2;
    const each = g.w / n;
    const [q0, q1] = [-d + (jut ? 0.75 : 1.15), d - KERB - 0.6];
    let holes = '';
    for (let i = 0; i < n; i++) {
      const c = -w + each * (i + 0.5);
      const [t0, t1] = [c - each * 0.34, c + each * 0.34];
      const cut = each * 0.42;
      const [cl, cr] = [i === 0 && n > 2 ? cut : 0, i === n - 1 && n > 2 ? cut : 0];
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
      this.set(foot, 'things', ['wall-brazier'], at(e * (w + 1.45), -d - 1.05), 0.95, 0.95, this.span(0, 1), { fit: true });
      this.stain('scorch', at(e * (w + 1.45), -d - 1.05), 0.8, foot);
      this.set(foot, 'things', ['furniture:firewood'], at(e * (w + 2.12), -d - 0.62), 1, 0.5, g.a + Math.PI / 2);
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
    if (jut) {
      // (a table along the front, the watch's things on it)
      kit('furniture:bench', 0, front + parapetOf(this.f) + 0.27, Math.max(1.4, g.w - 1.9), 0.42);
      this.set(top, 'laid', ['wall-quiver'], at(-0.6, front + parapetOf(this.f) + 0.26), 0.3, 0.55, g.a + 1.4, { fit: true });
      this.set(top, 'laid', ['wall-spear'], at(0.35, front + parapetOf(this.f) + 0.3), 0.12, 1.2, g.a + 1.5);
    }
  }

  /** A tower's bay: racks along its sides, in the bigger ones a ballista aimed out over the land. */
  private bay(t: Rampart['towers'][number], deep: number) {
    const at = frame(t, t.a);
    const [w, front] = [t.w / 2 - deep, -t.d / 2 + deep];
    const kit = (name: string, key: string, x: number, y: number, a: number, b: number, turn = 0, more: Partial<Spot> = {}) => this.set(this.top, name, [key], at(x, y), a, b, t.a + turn, more);
    const e = this.some(0.5) ? 1 : -1;
    this.scratches(at, e * (w - 0.8), front + 1.1);
    if (t.w > 4.4) {
      kit('gear', 'wall-ballista', 0, front + 1.05, 2, 2);
      kit('gear', 'furniture:crate', e * (w - 0.42), front + 0.42, 0.66, 0.66, this.span(-0.1, 0.1), { v: 1 });
      kit('gear', 'furniture:barrel', e * (w - 0.4), front + 1.12, 0.62, 0.62);
      kit('gear', 'wall-quiver', -e * (w - 0.3), front + 0.4, 0.34, 0.66, 0.2, { fit: true });
      kit('gear', 'wall-quiver', -e * (w - 0.32), front + 0.95, 0.34, 0.66, -0.15, { fit: true });
      this.set(this.top, 'top', ['wall-flag'], at(-e * (t.w / 2 - 0.3), -t.d / 2 - 0.25), 1.9, 0, t.a + Math.PI / 2 + e * 0.6, { fit: true, v: this.flag });
      return;
    }
    // (a bench with shields and arrows along one side, a rack of arms along the other)
    kit('gear', 'furniture:bench', -e * (w - 0.24), front + 1.1, 1.7, 0.42, Math.PI / 2);
    kit('laid', 'wall-shield', -e * (w - 0.24), front + 0.62, 0.5, 0.5, this.span(0, 6), { fit: true });
    if (this.some(0.6)) kit('laid', 'top-mug', -e * (w - 0.3), front + 1.72, 0.2, 0, this.span(0, 6), { fit: true });
    kit('laid', 'wall-quiver', -e * (w - 0.24), front + 1.35, 0.3, 0.6, 0.12, { fit: true });
    kit('gear', 'wall-rack', e * (w - 0.27), front + 1.05, 1.55, 0.5, (e * Math.PI) / 2);
    if (this.some(0.5)) kit('gear', 'furniture:barrel', 0.1, front + 0.36, 0.6, 0.6, this.span(0, 6));
    else if (this.some(0.5)) kit('litter', 'furniture:bedroll', 0, front + 0.5, 1.5, 0.62, this.span(-0.06, 0.06));
    else kit('gear', 'wall-spear', this.span(-0.3, 0.3), front + 0.1, 0.12, 1.4, Math.PI / 2 + 0.05);
  }

  /** Scratches where arms are taken down and set back, splinters of wood among them. */
  private scratches(at: At, t: number, q: number) {
    for (let i = 0; i < 6; i++) {
      const [x, y, a, l] = [t + this.span(-0.7, 0.7), q + this.span(-0.25, 0.25), this.span(1.1, 2), this.span(0.08, 0.2)];
      this.top.put('scratch', lineD(at(x, y), at(x + Math.cos(a) * l, y + Math.sin(a) * l)));
    }
    this.set(this.top, 'litter', ['twig'], at(t + this.span(-0.6, 0.6), q + 0.1), 0.16, 0, this.span(0, 6), { fit: true });
  }

  /** What stands along the walk, in groups that belong together, always leaving a clear way past. */
  private gear(sides: Rim[], openings: Point[], deep: number) {
    const { f, top } = this;
    const away = [...f.gates.filter((g) => g.top).map((g) => ({ x: g.x, y: g.y, r: g.len / 2 + 0.6 })), ...openings.map((p) => ({ ...p, r: 1.8 }))];
    let turn = Math.floor(this.rng() * 5);
    let corners = Math.floor(this.rng() * 4);
    for (const { a, b, out } of sides) {
      const L = len(sub(b, a));
      if (L < 3.6) continue;
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const at = frame(a, ang);
      if (f.towers.some((t) => pointInPoly(at(L / 2, 1), rect(t.x, t.y, t.w, t.d, t.a)))) continue;
      const put = (name: string, key: string, t: number, q: number, w: number, h: number, more = 0, fit = false) => this.set(top, name, [key], at(t, q), w, h, ang + more, fit ? { fit } : {});
      const n = Math.max(out ? 1 : 0, Math.floor(L / (out ? 7 : 12)));
      for (let i = 0; i < n; i++) {
        const t = out && n === 1 ? L / 2 : ((i + (out ? 0.5 : 0.62)) * L) / n + this.span(-0.8, 0.8);
        if (t < 1.4 || t > L - 1.4 || away.some((o) => dist(o, at(t, 1)) < o.r + 1)) continue;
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
      const wear = () => this.span(-0.012, 0.022) * (1 + this.age * 0.5);
      const nose = [at(t, -d), at(t + wear(), -d * 0.35), at(t + wear() * 1.5, 0), at(t + wear(), d * 0.35), at(t, d)];
      p.put('risers', polyD(nose, false));
      p.put('noses', polyD(nose.map((q) => ({ x: q.x + Math.cos(u.a) * 0.07, y: q.y + Math.sin(u.a) * 0.07 })), false));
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
    for (let t = this.span(0, 1); t < L; t += this.span(0.4, 1.6)) {
      const p = at(t, -this.span(0.05, 0.6));
      if (this.inWay(p)) continue;
      const r = this.rng();
      if (r < 0.07 * stones * (1 + this.worn)) this.set(this.foot, 'bits', ['wall-rubble', 'rubble-small'], p, this.span(0.4, 0.8), 0, this.span(0, 6), { fit: true });
      else if (r < 0.3) this.set(this.foot, 'bits', ['stone'], p, this.span(0.2, 0.42), 0, this.span(0, 6), { fit: true });
      else if (r < 0.45) this.set(this.foot, 'bits', ['pebbles'], p, this.span(0.4, 0.8), 0, this.span(0, 6), { fit: true });
      else if (r < 0.8) this.set(this.foot, 'weeds', [r < 0.68 ? 'tuft' : 'grass'], p, this.span(0.4, 0.8), 0, this.span(0, 6), { fit: true });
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
    const deck = new Pass('decks');
    const top = new Pass('lookouts');
    const deep = parapetOf(f);
    for (const line of f.lines) {
      const out = alongside(line, -half);
      const inn = alongside(line, half);
      for (let i = 1; i < line.length; i++) {
        const ang = Math.atan2(line[i].y - line[i - 1].y, line[i].x - line[i - 1].x);
        const L = len(sub(out[i], out[i - 1]));
        const at = frame(out[i - 1], ang);
        this.footOf(out[i - 1], out[i], 0.3);
        this.footOf(inn[i], inn[i - 1], 0.3);
        if (f.walk) this.planks(wall, [out[i - 1], out[i], inn[i], inn[i - 1]], at, ang, L, f.thick, deep);
        this.trunks(wall, at, ang, L, deep);
        for (let t = this.span(2, 5); t < L - 1; t += this.span(4, 9)) this.stakes(at, ang, t);
        if (f.walk && L > 3) for (let t = this.span(1.5, 4); t < L - 1.2; t += this.span(6, 10)) this.kit(wall, at, ang, t, deep + 0.12, f.thick - 0.2);
      }
    }
    for (const g of f.gates) this.logGate(deck, g);
    for (const t of f.towers) this.lookout(top, t);
    for (const u of f.ups) this.ladder(u.kind === 'ladder' ? top : wall, u);
    const g = this.foot;
    const set = (p: Pass): Layer[] => [
      p.flat('under'),
      p.art('beams'),
      p.flat('edge'),
      ...p.tiled('planks', 'floor:planks'),
      p.flat('gaps'),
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
      g.art('bits'),
      g.art('weeds'),
      g.art('stakes'),
      g.art('doors'),
      g.art('things'),
      g.plain('embers'),
      ...set(wall),
      ...set(deck),
      ...set(top),
    );
  }

  /** A row of sharpened trunks along an edge, each its own size, lashed to a long log behind them. */
  private trunks(pass: Pass, at: At, ang: number, L: number, deep: number) {
    const n = Math.max(1, Math.round(L / 0.41));
    const step = L / n;
    pass.put('trunk-shade', polyD(box(at, 0, L, -0.08, deep + 0.02)));
    const m = Math.max(1, Math.round(L / 2.1));
    for (let i = 0; i < m; i++) this.set(pass, 'rails', ['wall-log'], at((L * (i + 0.5)) / m, deep + 0.06 + this.span(-0.02, 0.02)), L / m + 0.12, 0.25, ang + this.span(-0.015, 0.015));
    for (let i = 0; i < n; i++) {
      const t = step * (i + 0.5) + this.span(-0.03, 0.03);
      const r = this.span(0.45, 0.61);
      this.set(pass, 'trunks', [this.some(0.09 + this.worn * 0.2) ? 'wall-post' : 'wall-spike'], at(t, deep / 2 - 0.02 + this.span(-0.06, 0.06)), r, r, this.span(0, 6));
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
    } else {
      // (no walk over it: a block of upright logs either side, a beam across)
      for (const e of [-1, 1]) {
        const a = e < 0 ? -l : w;
        const o = frame(at(a, -d), g.a);
        pass.put('under', polyD(box(at, a, a + l - w, -d, d)));
        for (let q = 0.25; q < g.d; q += 0.42) for (let t = 0.22; t < l - w; t += 0.42) this.set(pass, 'trunks', ['wall-spike'], o(t, q), 0.5, 0.5, this.span(0, 6));
      }
      if (road) this.set(pass, 'rails', ['wall-log'], at(0, 0), g.w + 0.9, 0.34, g.a);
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
    if (this.some(0.6)) this.set(pass, 'top', ['wall-flag'], at(s * (w - 0.1), -d - 0.4), 1.5, 0, t.a + Math.PI / 2 + s * 0.5, { fit: true, v: this.flag });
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
