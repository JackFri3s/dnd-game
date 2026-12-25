// The wall round a village, a town or a city, built up piece by piece as a mason or a carpenter
// would. Stone: a dark foot in gravel and weeds, the outer face of coursed blocks with buttresses,
// a walk of worn slabs, battlements of single blocks, square towers, gatehouses with their doors,
// portcullis and murder holes, stairs. Logs: a row of sharpened trunks, each its own, lashed to a
// rail, with a planked walk on beams behind them (or lookout platforms on posts). What it is made
// of is in shared/places.ts ('rampart'); shared/rampart.ts works its shapes out, for the rules and
// for here. Everything small comes from the map's seed, so every screen draws the same. Without the
// art the same pieces are drawn as plain shapes.

import { hashKey } from '../../../shared/art.ts';
import type { Point } from '../../../shared/geometry.ts';
import type { Place } from '../../../shared/places.ts';
import { makeRng } from '../../../shared/random.ts';
import { alongside, gatePoint, parapetOf, strip, type Rampart } from '../../../shared/rampart.ts';
import { pointInPoly, rect } from '../../../shared/shapes.ts';
import { climateOf } from './climate.ts';
import type { Layer, Spot } from './art.ts';
import { circleD, len, lineD, norm, polyD, smoothBlob, sub } from './svg.ts';

/** How far the outer face shows below the battlements, and the inner one below the open edge. */
const FACE = 0.5;
const BACK = 0.2;
/** How wide the open edge's kerb is. */
const KERB = 0.24;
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
  tiled(name: string, tex: string): Layer[] {
    return [...(this.turned.get(name) ?? [])].map(([deg, d]): Layer => ({ d, className: `v-rp-${name}`, tex, rot: (deg * Math.PI) / 180 }));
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

/** A tower or a gatehouse as a shape things can lie under, and a circle round it (to tell quickly). */
interface Cover {
  poly: Point[];
  x: number;
  y: number;
  r: number;
}
const cover = (x: number, y: number, w: number, d: number, a: number): Cover => ({ poly: rect(x, y, w, d, a), x, y, r: Math.hypot(w, d) / 2 });
const under = (p: Point, c: Cover) => (p.x - c.x) ** 2 + (p.y - c.y) ** 2 < c.r ** 2 && pointInPoly(p, c.poly);

class Builder {
  readonly layers: Layer[] = [];
  readonly spots: Spot[] = [];
  readonly f: Rampart;
  readonly rng: () => number;
  /** 0 to 1: how much of it is broken. */
  readonly worn: number;
  readonly half: number;
  readonly flag: number;
  readonly foot = new Pass('foot');
  readonly snow: boolean;
  /** The towers, and the gatehouses with them: what is built over the plain stretches. */
  readonly towers: Cover[];
  readonly over: Cover[];

  constructor(f: Rampart, place: Pick<Place, 'kind' | 'seed' | 'context'>, i: number) {
    this.f = f;
    this.rng = makeRng((place.seed ^ hashKey(`rampart${i}`)) >>> 0);
    this.worn = WORN.test(`${place.context?.mood ?? ''} ${place.context?.description ?? ''}`) ? 0.5 : 0.16;
    this.half = f.thick / 2;
    this.snow = climateOf(place) === 'snow';
    this.flag = Math.floor(this.rng() * 4);
    this.towers = f.towers.map((t) => cover(t.x, t.y, t.w, t.d, t.a));
    this.over = [...this.towers, ...f.gates.filter((g) => g.top).map((g) => cover(g.x, g.y, g.len, g.d, g.a))];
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
    if (this.snow && keys[0] === 'wall-moss') return;
    // (nothing under a gatehouse or a tower that stands over it)
    const above = pass.tag === 'wall' ? this.over : pass.tag === 'gate' ? this.towers : [];
    if (above.some((q) => under(p, q) || (name === 'gear' && rect(p.x, p.y, w + FACE, (h || w) + FACE, a).some((c) => under(c, q))))) return;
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

  // ---- stone ----

  /** The outer face, seen a little from above: courses of blocks, darker to the foot. */
  private face(pass: Pass, a: Point, b: Point, deep = FACE, corner = 0) {
    const L = len(sub(b, a));
    if (L < 0.2) return;
    const at = frame(a, Math.atan2(b.y - a.y, b.x - a.x));
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    // (`corner`: how far it runs on at the foot, to meet the next face round a corner)
    const band = (q0: number, q1: number) => polyD([at(-0.02 - corner * (q0 / deep), -q0), at(L + 0.02 + corner * (q0 / deep), -q0), at(L + 0.02 + corner * (q1 / deep), -q1), at(-0.02 - corner * (q1 / deep), -q1)]);
    pass.lay('face', ang, band(deep, 0) + polyD(box(at, 0, L, 0, 0.1)));
    pass.put('face-low', band(deep, deep * 0.5));
    pass.put('face-foot', band(deep, deep * 0.74));
    // (two courses, their joints out of step)
    let joints = lineD(at(-corner / 2, -deep / 2), at(L + corner / 2, -deep / 2)) + (corner ? lineD(at(0, 0), at(-corner, -deep)) : '');
    for (const [q0, q1, off] of [[-deep, -deep / 2, 0.3], [-deep / 2, 0, 0]] as const)
      for (let t = off + this.span(0.3, 0.6); t < L - 0.1; t += this.span(0.45, 0.8)) joints += lineD(at(t, q0), at(t, q1));
    pass.put('joints', joints);
  }

  /** Battlements along an edge, from a to b with the inside on the right hand: long blocks, short lower ones between. */
  private battlement(pass: Pass, a: Point, b: Point, open: (p: Point) => boolean = () => false) {
    const L = len(sub(b, a));
    if (L < 0.3) return;
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const at = frame(a, ang);
    const deep = parapetOf(this.f);
    const n = Math.max(1, Math.round((L - 0.9) / 1.62));
    const step = (L - 0.9) / n;
    const free = (t0: number, t1: number) => !open(at((t0 + t1) / 2, deep / 2));
    // The low wall they stand on, and the dark along its foot on the walk.
    for (let t = 0; t < L - 0.01; t += 0.5) {
      const e = Math.min(L, t + 0.5);
      if (!free(t, e)) continue;
      pass.put('sill', polyD(box(at, t, e + 0.02, 0, deep - 0.06)));
      pass.put('shade', polyD(box(at, t, e, deep - 0.08, deep + 0.55)));
      pass.put('shade2', polyD(box(at, t, e, deep - 0.08, deep + 0.22)));
    }
    if (!open(at(L / 2, deep / 2))) this.drift(pass, at, L, deep - 0.05, 1, 0.85);
    const block = (t: number, w: number) => {
      const gone = this.some(this.worn > 0.3 ? 0.2 : 0.035);
      const q = deep / 2 - 0.05;
      if (!free(t - w / 2, t + w / 2)) return;
      const c = at(t + this.span(-0.03, 0.03), q);
      if (gone) {
        this.set(pass, 'low', ['wall-block-worn', 'wall-block'], c, w * 0.55, deep * 0.8, ang + this.span(-0.3, 0.3));
        if (this.some(0.7)) this.set(this.foot, 'bits', ['wall-rubble', 'rubble-small'], at(t + this.span(-0.4, 0.4), -this.span(0.6, 1.2)), this.span(0.6, 0.9), 0, this.span(0, 6), { fit: true });
        return;
      }
      const bad = this.some(this.worn);
      const [bw, bh] = [w * this.span(0.95, 1.05), deep * this.span(1.12, 1.24)];
      const a2 = ang + this.span(-0.025, 0.025);
      this.set(pass, 'high', bad ? ['wall-merlon-worn', 'wall-merlon'] : ['wall-merlon'], c, bw, bh, a2 + (this.some(0.5) ? Math.PI : 0));
      if (this.some(0.3)) pass.put(this.some(0.5) ? 'dim' : 'pale', polyD(rect(c.x, c.y, bw * 0.96, bh * 0.94, a2)));
      if (this.some(0.16)) this.set(pass, 'moss', ['wall-moss'], at(t + this.span(-0.3, 0.3), q + this.span(-0.15, 0.15)), this.span(0.25, 0.45), 0, this.span(0, 6), { fit: true });
    };
    // (a square block at each end, then long ones a gap apart)
    for (const t of [0.34, L - 0.34]) if (free(t - 0.3, t + 0.3)) this.set(pass, 'high', ['wall-block'], at(t, deep / 2 - 0.02), 0.74, deep * 1.2, ang + (this.some(0.5) ? Math.PI : 0));
    for (let i = 0; i < n; i++) {
      const t = 0.45 + step * (i + 0.5);
      const w = Math.min(step * 0.66, 1.1);
      block(t, w);
      // (the lower blocks between them)
      for (const e of i < n - 1 ? [t + step / 2] : []) if (free(e - 0.2, e + 0.2)) this.set(pass, 'low', this.some(this.worn) ? ['wall-block-worn', 'wall-block'] : ['wall-block'], at(e, deep / 2 + 0.02), Math.max(0.3, step - w - 0.06), deep * 0.78, ang);
      for (const e of i < n - 1 ? [t + step / 2] : []) if (free(e - 0.2, e + 0.2)) pass.put('low-shade', polyD(box(at, e - (step - w) / 2, e + (step - w) / 2, 0, deep)));
    }
  }

  /** The open inner edge: a kerb of long flat stones, no higher than the walk. */
  private kerb(pass: Pass, a: Point, b: Point) {
    const L = len(sub(b, a));
    if (L < 0.2) return;
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const at = frame(a, ang);
    this.drift(pass, at, L, 0, -1, 0.55);
    pass.lay('kerb', ang, polyD(box(at, 0, L, -KERB, 0)));
    pass.put('kerb-line', lineD(at(0, -KERB), at(L, -KERB)));
    let d = '';
    for (let t = this.span(0.4, 1); t < L - 0.2; t += this.span(0.7, 1.25)) d += lineD(at(t, -KERB), at(t, 0));
    pass.put('kerb-line', d);
    pass.lay('face', ang, polyD(box(at, 0, L, 0, BACK)));
    pass.put('face-low', polyD(box(at, 0, L, 0, BACK)));
    d = '';
    for (let t = this.span(0.3, 0.8); t < L; t += this.span(0.5, 0.9)) d += lineD(at(t, 0), at(t, BACK));
    pass.put('joints', d);
  }

  /** What the years do to a floor of slabs: some darker or paler, patched, cracked, mossy. */
  private wearFloor(pass: Pass, at: At, ang: number, L: number, q0: number, q1: number, free: (t: number) => boolean = () => true) {
    const area = L * (q1 - q0);
    const deep = q1 - q0;
    for (let k = Math.round(area * 0.22); k > 0; k--) {
      const c = at(Math.floor(this.span(0, L)) + 0.5, q0 + this.span(0.2, 0.8) * deep);
      pass.put(this.some(0.6) ? 'slab-dim' : 'slab-pale', polyD(rect(c.x, c.y, 0.5, 0.5, ang)));
    }
    // (burnt patches where it has been fought over)
    if (this.worn > 0.3)
      for (let k = Math.round(area / 22 + this.span(-0.5, 0.5)); k > 0; k--) {
        const c = at(this.span(0.5, L - 0.5), q0 + this.span(0.1, 0.9) * deep);
        const r = this.span(0.5, 1.1);
        const ring = Array.from({ length: 11 }, () => this.span(0.65, 1.15));
        for (const m of [1, 0.72, 0.45]) pass.put(`scorch${m}`, smoothBlob(ring.map((e, i) => ({ x: c.x + Math.cos((i / 11) * Math.PI * 2) * r * e * m, y: c.y + Math.sin((i / 11) * Math.PI * 2) * r * e * m }))));
      }
    const cracks = Math.round(area * (0.03 + this.worn * 0.12));
    for (let k = 0; k < cracks; k++) {
      const t = this.span(0.2, L - 0.2);
      if (!free(t)) continue;
      let p = at(t, q0 + this.span(0.1, 0.9) * deep);
      let a = this.span(0, Math.PI * 2);
      const pts = [p];
      for (let i = 0; i < 5; i++) {
        a += this.span(-0.8, 0.8);
        p = { x: p.x + Math.cos(a) * this.span(0.12, 0.3), y: p.y + Math.sin(a) * this.span(0.12, 0.3) };
        pts.push(p);
      }
      pass.put('crack', polyD(pts, false));
    }
    for (let k = Math.round(area * 0.05); k > 0; k--) {
      const edge = this.some(0.6) ? q0 + this.span(0, 0.2) : q1 - this.span(0.1, 0.4);
      const t = this.span(0, L);
      if (free(t)) this.set(pass, 'growth', ['wall-moss'], at(t, edge), this.span(0.3, 0.55), 0, this.span(0, 6), { fit: true });
    }
  }

  /** The layers of a piece of wall, a gatehouse or a tower, from the foot up. */
  private stoneLayers(p: Pass): Layer[] {
    return [
      p.flat('edge'),
      ...p.tiled('face', 'floor:tile'),
      p.flat('face-low'),
      p.flat('face-foot'),
      p.flat('joints'),
      p.art('ivy'),
      ...p.tiled('floor', 'floor:tile'),
      ...p.tiled('patch', 'floor:tile'),
      p.flat('slab-dim'),
      p.flat('slab-pale'),
      ...[1, 0.72, 0.45].map((m): Layer => ({ ...p.flat(`scorch${m}`), className: 'v-rp-scorch' })),
      p.flat('hole'),
      p.flat('bars'),
      p.flat('frame'),
      p.flat('steps-base'),
      p.art('steps'),
      p.plain('treads'),
      p.flat('steps-shade'),
      p.flat('steps-shade2'),
      ...p.tiled('kerb', 'floor:tile'),
      p.flat('kerb-line'),
      p.art('growth'),
      p.flat('sill'),
      p.art('low'),
      p.flat('low-shade'),
      p.flat('crack'),
      p.flat('shade'),
      p.flat('shade2'),
      ...p.snow('drift'),
      p.art('gear'),
      p.plain('embers'),
      p.art('high'),
      ...p.snow('cap'),
      { d: '', className: '', slot: 'wallsun', art: p.group('high') },
      p.flat('dim'),
      p.flat('pale'),
      p.art('moss'),
      p.art('top'),
    ];
  }

  stone() {
    const { f, half } = this;
    const deep = parapetOf(f);
    const wall = new Pass('wall');
    const gate = new Pass('gate');
    const tower = new Pass('tower');
    const stairs = new Pass('stairs');

    // Where the walk runs: no battlements across it, where it comes into a tower.
    const walks = [...f.lines.flatMap((l) => strip(l, -half + deep * 0.75, half + 0.1)), ...f.gates.filter((g) => g.top).map((g) => rect(g.x, g.y, g.len + 0.4, g.d - deep * 2, g.a))];
    const onWalk = (p: Point) => walks.some((q) => pointInPoly(p, q));

    // ---- the stretches of wall ----
    for (const line of f.lines) {
      const out = alongside(line, -half);
      const inn = alongside(line, half);
      for (const q of strip(line, -half - FACE, half + BACK)) wall.put('edge', polyD(q));
      for (let i = 1; i < line.length; i++) {
        const ang = Math.atan2(line[i].y - line[i - 1].y, line[i].x - line[i - 1].x);
        const L = len(sub(out[i], out[i - 1]));
        const at = frame(out[i - 1], ang);
        this.footOf(out[i - 1], out[i], inn[i - 1], inn[i]);
        // Buttresses against the outer face, a good way apart.
        const n = Math.floor(L / 5.2);
        for (let k = 1; k <= n; k++) this.buttress(wall, at, ang, ((k - 0.5) * L) / n + this.span(-0.4, 0.4));
        this.face(wall, out[i - 1], out[i]);
        wall.lay('floor', ang, polyD([out[i - 1], out[i], inn[i], inn[i - 1]]));
        // (a stretch laid again with other stones)
        if (L > 4 && this.some(0.35)) {
          const t = this.span(1.5, L - 2.5);
          wall.lay('patch', ang + Math.PI / 4, polyD([at(t, deep), at(t + 1.5, deep), at(t + 1.5, deep + 0.5), at(t + 2, deep + 0.5), at(t + 2, deep + 1.5), at(t + 0.5, deep + 1.5), at(t + 0.5, deep + 1), at(t, deep + 1)]));
        }
        this.wearFloor(wall, at, ang, L, deep, f.thick - KERB);
        this.battlement(wall, out[i - 1], out[i]);
        this.kerb(wall, inn[i - 1], inn[i]);
        for (let t = this.span(2, 7); t < L - 1.5; t += this.span(6, 13)) this.ivy(wall, at, ang, t);
        for (let t = this.span(3, 6); t < L - 2; t += this.span(6, 10)) this.kit(wall, at, ang, t, deep, f.thick - KERB);
      }
    }
    for (const g of f.gates) this.gatehouse(gate, g);
    for (const t of f.towers) this.tower(tower, t, onWalk);
    for (const u of f.ups) this.stairs(stairs, u);

    const ground = this.foot;
    this.layers.push(
      { d: ground.d.get('earth') ?? '', className: 'v-rp-earth', width: 1.6, when: 'plain' },
      ...ground.tiled('apron3', 'floor:flag'),
      ...ground.tiled('apron2', 'floor:flag'),
      ...ground.tiled('apron', 'floor:flag'),
      ground.flat('mouth'),
      ground.flat('mouth2'),
      ground.flat('mouth3'),
      ground.art('bits'),
      ground.art('weeds'),
      ground.art('doors'),
      ground.art('things'),
      ground.plain('embers'),
      ...this.stoneLayers(stairs),
      ...this.stoneLayers(wall),
      ...this.stoneLayers(gate),
      ...this.stoneLayers(tower),
    );
  }

  /** The foot of the wall: gravel and dark earth, weeds and fallen stones along it. */
  private footOf(o0: Point, o1: Point, i0: Point, i1: Point, stones = 1) {
    this.foot.put('earth', lineD(o0, o1) + lineD(i0, i1));
    for (const [a, b, side, thin] of [[o0, o1, -1, 0.75], [i0, i1, 1, 1.5]] as const) {
      const L = len(sub(b, a));
      const at = frame(a, Math.atan2(b.y - a.y, b.x - a.x));
      const base = side < 0 ? (this.f.kind === 'stone' ? FACE : 0.1) : BACK;
      for (let t = this.span(0, thin); t < L; t += this.span(0.4, 1.7) * thin) {
        const p = at(t, side * (base + this.span(0.02, 0.45)));
        if (this.inWay(p)) continue;
        const r = this.rng();
        if (r < 0.1 * stones * (1 + this.worn)) this.set(this.foot, 'bits', ['wall-rubble', 'rubble-small'], p, this.span(0.5, 1), 0, this.span(0, 6), { fit: true });
        else if (r < 0.3) this.set(this.foot, 'bits', ['stone'], p, this.span(0.25, 0.5), 0, this.span(0, 6), { fit: true });
        else this.set(this.foot, 'weeds', [r < 0.68 ? 'tuft' : r < 0.93 ? 'grass' : 'fern'], p, this.span(0.5, 0.95), 0, this.span(0, 6), { fit: true });
      }
    }
  }

  private buttress(pass: Pass, at: At, ang: number, t: number) {
    if (this.inWay(at(t, 0), 1)) return;
    const [w, d] = [0.95, 0.85];
    pass.put('edge', polyD(box(at, t - w / 2, t + w / 2, -d - 0.12, 0)));
    pass.lay('face', ang, polyD(box(at, t - w / 2, t + w / 2, -d - 0.12, 0)));
    pass.put('face-foot', polyD(box(at, t - w / 2, t + w / 2, -d - 0.12, -d + 0.05)));
    this.set(pass, 'ivy', ['wall-block'], at(t, -d / 2 - 0.12), w - 0.06, d - 0.02, ang);
  }

  private ivy(pass: Pass, at: At, ang: number, t: number) {
    this.set(pass, 'ivy', ['wall-ivy'], at(t, -0.32), this.span(0.6, 0.85), this.span(1.5, 2.4), ang + (this.some(0.5) ? 1 : -1) * (Math.PI / 2) + this.span(-0.12, 0.12));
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

  private gatehouse(pass: Pass, g: Rampart['gates'][number]) {
    const { half } = this;
    const deep = parapetOf(this.f);
    const at: At = (t, q) => gatePoint(g, t, q);
    const [l, d, w] = [g.len / 2, g.d / 2, g.w / 2];
    const ground = this.foot;
    const road = g.over === 'road';

    // ---- on the ground: flagstones, the doors open, the dark under the arch ----
    if (road) {
      for (const s of [-1, 1]) {
        // (their far edge uneven, and worn away into the road)
        for (const [name, q] of [['apron3', 2.3], ['apron2', 1.7], ['apron', 1.05]] as const) {
          const pts = [at(-w - 0.25, 0)];
          for (let i = 0; i <= 8; i++) pts.push(at((-w - 0.25) * (1 - i / 4) + this.span(-0.12, 0.12), s * (d + q + this.span(-0.35, 0.35))));
          ground.lay(name, g.a, polyD([...pts, at(w + 0.25, 0)]));
        }
        for (let k = 0; k < 7; k++) this.set(ground, 'bits', ['pebbles'], at(this.span(-w, w), s * (d + this.span(1.2, 2.6))), this.span(0.4, 0.8), 0, this.span(0, 6), { fit: true });
        for (const [name, q] of [['mouth', 1.7], ['mouth2', 1.05], ['mouth3', 0.55]] as const) ground.put(name, polyD([at(-w + 0.05, 0), at(-w + 0.05, s * (d + q)), at(w - 0.05, s * (d + q)), at(w - 0.05, 0)]));
        // The doors, each leaf swung right back.
        if (s < 0)
          for (const e of [-1, 1]) {
            const p = at(e * (w + 0.12), s * (d + w * 0.5 + 0.1));
            this.set(ground, 'doors', ['wall-door'], p, w + 0.2, 0.34, g.a + Math.PI / 2 + e * this.span(0, 0.08));
            this.set(ground, 'things', ['wall-brazier'], at(e * (w + 1.15), s * (d + 1.15)), 0.95, 0.95, this.span(0, 1), { fit: true });
          }
      }
      if (this.some(0.7)) this.set(ground, 'things', ['furniture:firewood'], at((this.some(0.5) ? 1 : -1) * (w + 1.4), d + 0.7), 1.3, 0.6, g.a);
      const side = this.some(0.5) ? 1 : -1;
      this.set(ground, 'things', ['furniture:barrel'], at(side * (w + 0.9), d + 0.62), 0.7, 0.7, this.span(0, 6));
      this.set(ground, 'things', ['furniture:crate'], at(side * (w + 1.65), d + 0.66), 0.7, 0.7, g.a + this.span(-0.2, 0.2), { v: 1 });
    }
    if (!g.top) return;

    // ---- the building ----
    for (const s of [-1, 1]) {
      // (either side of the way through, and round it: the face with the arch)
      const [a, b] = s < 0 ? [at(-l, -d), at(-w, -d)] : [at(w, -d), at(l, -d)];
      this.footOf(a, b, s < 0 ? at(-l, d) : at(w, d), s < 0 ? at(-w, d) : at(l, d));
    }
    pass.put('edge', polyD([at(-l - 0.03, -d - FACE), at(l + 0.03, -d - FACE), at(l + 0.03, d + BACK), at(-l - 0.03, d + BACK)]));
    this.face(pass, at(-l, -d), at(l, -d));
    this.face(pass, at(l, -half), at(l, -d), 0.2);
    this.face(pass, at(-l, -d), at(-l, -half), 0.2);
    this.arch(pass, at, w, -d, -1);
    pass.lay('floor', g.a, polyD(rect(g.x, g.y, g.len, g.d, g.a)));
    this.wearFloor(pass, frame(at(-l, -d), g.a), g.a, g.len, deep, g.d - KERB, (t) => Math.abs(t - l) > w + 0.8);
    this.kerb(pass, at(-l, d), at(l, d));
    this.arch(pass, at, w, d, 1);

    // The slot the portcullis hangs in, and the holes over the passage.
    if (road) {
      const slot = -d + deep + 0.42;
      pass.put('hole', polyD(box(at, -w - 0.1, w + 0.1, slot - 0.2, slot + 0.2)));
      this.set(pass, 'gear', ['wall-portcullis'], at(0, slot), g.w + 0.1, 0.36, g.a);
      const n = g.w >= 3 ? 3 : 2;
      const each = g.w / n;
      for (let i = 0; i < n; i++) {
        const c = -w + each * (i + 0.5);
        const [t0, t1, q0, q1] = [c - each * 0.33, c + each * 0.33, slot + 0.55, d - KERB - 0.45];
        if (q1 - q0 < 0.6) continue;
        pass.put('hole', polyD(box(at, t0, t1, q0, q1)));
        for (let t = t0 + 0.16; t < t1 - 0.05; t += 0.17) pass.put('bars', lineD(at(t, q0), at(t, q1)));
        for (let q = q0 + 0.18; q < q1 - 0.05; q += 0.24) pass.put('bars', lineD(at(t0, q), at(t1, q)));
        pass.put('frame', polyD(box(at, t0, t1, q0, q1)));
      }
    }
    this.battlement(pass, at(-l, -d), at(l, -d));
    if (d - half > 0.5) {
      this.battlement(pass, at(-l, -half + 0.1), at(-l, -d));
      this.battlement(pass, at(l, -d), at(l, -half + 0.1));
    }
    // What the guards need here: the winch, the oil, racks, fires at the back.
    const mid = w + (l - w) / 2;
    const s = this.some(0.5) ? 1 : -1;
    if (road) this.set(pass, 'gear', ['wall-winch'], at(s * mid, -d + deep + 0.72), 1.35, 1.2, g.a);
    else this.set(pass, 'gear', ['wall-rack'], at(s * mid, -d + deep + 0.3), 1.6, 0.55, g.a);
    this.set(pass, 'gear', ['wall-cauldron'], at(-s * (mid - 0.35), -d + deep + 0.62), 1.05, 1.05, g.a, { fit: true });
    this.set(pass, 'gear', ['wall-brazier'], at(-s * mid, d - KERB - 0.55), 0.95, 0.95, this.span(0, 1), { fit: true });
    this.set(pass, 'gear', ['wall-rack'], at(s * mid, d - KERB - 0.3), 1.6, 0.5, g.a + Math.PI);
    // Its banners, flying from the front corners.
    for (const e of [-1, 1]) this.set(pass, 'top', ['wall-flag'], at(e * (l - 0.3), -d - 0.85), 2.5, 0, g.a + Math.PI / 2 - e * 0.35, { fit: true, v: this.flag });
  }

  /** The arch over a gate's mouth: wedge stones round a dark opening, in the face at `q`. */
  private arch(pass: Pass, at: At, w: number, q: number, out: number) {
    const reach = out < 0 ? 0.56 : 0.34;
    pass.put('edge', polyD(box(at, -w - 0.42, w + 0.42, q, q + out * (reach + 0.12))));
    const n = 2 * Math.round(w * 1.6) + 1;
    for (let i = 0; i < n; i++) {
      const t0 = -w - 0.38 + ((2 * w + 0.76) * i) / n;
      const t1 = -w - 0.38 + ((2 * w + 0.76) * (i + 1)) / n;
      const key = i === (n - 1) / 2 ? 0.12 : 0;
      const c = at((t0 + t1) / 2, q + (out * (reach + key)) / 2);
      this.set(pass, 'ivy', ['wall-block'], c, t1 - t0 - 0.02, reach + key, Math.atan2(at(1, 0).y - at(0, 0).y, at(1, 0).x - at(0, 0).x));
    }
  }

  private tower(pass: Pass, t: Rampart['towers'][number], onWalk: (p: Point) => boolean) {
    const at = frame(t, t.a);
    const deep = parapetOf(this.f);
    const [w, d] = [t.w / 2, t.d / 2];
    const c = rect(t.x, t.y, t.w, t.d, t.a);
    pass.put('edge', polyD(rect(t.x, t.y, t.w + FACE * 2, t.d + FACE * 2, t.a)));
    for (let i = 0; i < 4; i++) {
      const [a, b] = [c[i], c[(i + 1) % 4]];
      this.face(pass, a, b, FACE, FACE);
    }
    this.footOf(c[0], c[1], c[3], c[2], 1.5);
    pass.lay('floor', t.a, polyD(c));
    const inner = frame(at(-w, -d), t.a);
    this.wearFloor(pass, inner, t.a, t.w, deep, t.d - deep);
    for (let i = 0; i < 4; i++) this.battlement(pass, c[i], c[(i + 1) % 4], onWalk);
    // Its trapdoor in a back corner, the watch's things in the front ones.
    const s = this.some(0.5) ? 1 : -1;
    const [x, y] = [w - deep - 0.5, d - deep - 0.5];
    this.set(pass, 'gear', ['trapdoor'], at(s * x, y), 0.9, 0.9, t.a);
    if (Math.min(t.w, t.d) >= 4.4 && this.some(0.45)) this.set(pass, 'gear', ['wall-ballista'], at(0, -d + deep + 0.95), 1.9, 1.9, t.a);
    else if (this.some(0.75)) this.set(pass, 'gear', ['wall-rack'], at(0, -d + deep + 0.28), 1.5, 0.5, t.a);
    if (this.some(0.6)) this.set(pass, 'gear', ['wall-brazier'], at(-s * x, y), 0.85, 0.85, this.span(0, 1), { fit: true });
    this.set(pass, 'gear', ['furniture:barrel'], at(s * x, -y), 0.7, 0.7, this.span(0, 6));
    if (this.some(0.6)) this.set(pass, 'gear', [this.some(0.5) ? 'furniture:crate' : 'furniture:barrel'], at(-s * x, -y), 0.7, 0.7, t.a + this.span(-0.3, 0.3));
    if (this.some(0.35)) this.set(pass, 'top', ['wall-flag'], at(-s * (w - 0.1), -d - 0.35), 1.7, 0, t.a + Math.PI / 2 - s * 0.6, { fit: true, v: this.flag });
  }

  private stairs(pass: Pass, u: Rampart['ups'][number]) {
    const at = frame(u, u.a);
    const [w, d] = [u.w / 2, u.d / 2];
    pass.put('edge', polyD(rect(u.x, u.y, u.w + 0.16, u.d + 0.3, u.a)));
    pass.put('steps-base', polyD(rect(u.x, u.y, u.w, u.d, u.a)));
    const n = Math.max(1, Math.round(u.w / 2.6));
    for (let i = 0; i < n; i++) this.set(pass, 'steps', ['wall-stairs'], at(-w + (u.w * (i + 0.5)) / n, 0), u.w / n + 0.02, u.d, u.a);
    for (let t = -w + 0.3; t < w; t += 0.3) pass.put('treads', lineD(at(t, -d), at(t, d)));
    // (low at the foot, up in the light at the top)
    pass.put('steps-shade', polyD(box(at, -w, w * 0.3, -d, d)));
    pass.put('steps-shade2', polyD(box(at, -w, -w * 0.35, -d, d)));
    for (const s of [-1, 1]) {
      pass.lay('kerb', u.a, polyD(box(at, -w, w, s * d - (s > 0 ? 0.16 : 0), s * d + (s > 0 ? 0 : 0.16))));
      pass.put('kerb-line', lineD(at(-w, s * (d - 0.16)), at(w, s * (d - 0.16))));
    }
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
        this.footOf(out[i - 1], out[i], inn[i - 1], inn[i], 0.3);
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

/** The walks, bridges and platforms on top of a wall: the shadows of its battlements fall on them (board/shadows.ts). */
export const rampartTops = (f: Rampart): Point[][] => [
  ...(f.walk ? f.lines.flatMap((l) => strip(l, -f.thick / 2, f.thick / 2)) : []),
  ...f.gates.filter((g) => g.top).map((g) => rect(g.x, g.y, g.len, g.d, g.a)),
  ...f.towers.map((t) => rect(t.x, t.y, t.w, t.d, t.a)),
];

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
