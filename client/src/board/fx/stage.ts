// The stage of the effects: every frame is drawn anew from its time alone, with a pool of sprites
// that is never thrown away (no filters, no masks). What is under the creatures and what is over
// them are two containers of the map (overlay.ts). Distances are sixtieths of a square (table.ts).

import { Container, Mesh, MeshGeometry, Sprite, type Texture } from 'pixi.js';
import type { Point } from '../../../../shared/geometry.ts';
import { pointInPoly } from '../../../../shared/shapes.ts';
import { near, visibility, type Seg } from '../../../../shared/vision.ts';
import { UNIT } from './table.ts';
import type { Pictures } from './sheet.ts';

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
/** How far `t` is from a to b (0 to 1). */
export const between = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
export const out3 = (k: number) => 1 - (1 - k) ** 3;
export const in3 = (k: number) => k ** 3;
export const inOut = (k: number) => (k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2);
export const out5 = (k: number) => 1 - (1 - k) ** 5;
/** Shoots a little past its end, and comes back. */
export const back = (k: number) => 1 + 2.9 * (k - 1) ** 3 + 1.9 * (k - 1) ** 2;
/** A number from 0 to 1, always the same for the same two. */
export const luck = (i: number, seed = 0) => {
  let x = Math.imul((i * 374761393 + seed * 668265263 + 1274126177) | 0, 1);
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
};
export const mixColour = (a: number, b: number, k: number) => {
  let r = 0;
  for (const s of [16, 8, 0]) r |= Math.round(mix((a >> s) & 255, (b >> s) & 255, clamp(k))) << s;
  return r;
};
const times = (a: number, b: number) => (((((a >> 16) & 255) * ((b >> 16) & 255)) / 255) << 16) | (((((a >> 8) & 255) * ((b >> 8) & 255)) / 255) << 8) | (((a & 255) * (b & 255)) / 255);

/** Bottom to top. The creatures stand between `low` and `over`. */
const UNDER = ['decal', 'shadow', 'low'] as const;
const OVER = ['over', 'light', 'fx', 'top'] as const;
export type Layer = (typeof UNDER)[number] | (typeof OVER)[number];

export interface Look {
  /** Its width; `sx`, `sy` stretch it. */
  w: number;
  a?: number;
  rot?: number;
  tint?: number;
  /** As light: it brightens what is under it. */
  add?: boolean;
  /** Painted, but it shines by itself (the inside of a fire): the night doesn't darken it. */
  own?: boolean;
  /** Blood: gone when that is switched off. */
  blood?: boolean;
  /** Which part of the picture is at the point (0.5: its middle). */
  ax?: number;
  ay?: number;
  sx?: number;
  sy?: number;
}
type Shape = { centre: Point; pts: Point[] };
interface Kept {
  tex: Texture;
  x: number;
  y: number;
  o: Look;
  clip: Shape | null;
}

/** Sprites and cut-out pictures of one layer; those that are light come after the plain ones, so each layer is two drawings. */
class Pool {
  readonly c = new Container();
  private plain = new Container();
  private lit = new Container();
  private n = [0, 0];
  private cuts: Mesh<MeshGeometry>[] = [];
  private cut = 0;

  private mul: boolean;

  constructor(mul: boolean) {
    this.mul = mul;
    this.c.addChild(this.plain, this.lit);
  }

  sprite(tex: Texture, x: number, y: number, o: Look, dim: number) {
    const i = o.add ? 1 : 0;
    const box = i ? this.lit : this.plain;
    let s = box.children[this.n[i]] as Sprite | undefined;
    if (!s) {
      s = new Sprite();
      s.blendMode = this.mul ? 'multiply' : i ? 'add' : 'normal';
      box.addChild(s);
    }
    this.n[i]++;
    s.visible = true;
    s.texture = tex;
    s.anchor.set(o.ax ?? 0.5, o.ay ?? 0.5);
    s.position.set(x, y);
    const q = o.w / tex.width;
    s.scale.set(q * (o.sx ?? 1), q * (o.sy ?? 1));
    s.rotation = o.rot ?? 0;
    s.alpha = Math.min(1, o.a ?? 1);
    s.tint = o.add || o.own || this.mul || dim === 0xffffff ? (o.tint ?? 0xffffff) : times(o.tint ?? 0xffffff, dim);
  }

  /** The picture only where `shape` is (a fan round its middle). */
  shape(tex: Texture, x: number, y: number, o: Look, shape: Shape, dim: number) {
    let m = this.cuts[this.cut];
    if (!m) {
      m = new Mesh({ geometry: new MeshGeometry({ positions: new Float32Array(6), uvs: new Float32Array(6), indices: new Uint32Array(3) }), texture: tex });
      this.cuts.push(m);
      this.c.addChild(m);
    }
    this.cut++;
    const n = shape.pts.length;
    const pos = new Float32Array((n + 1) * 2);
    const uv = new Float32Array((n + 1) * 2);
    const at = new Uint32Array(n * 3);
    const w = o.w * (o.sx ?? 1);
    const h = ((o.w * tex.height) / tex.width) * (o.sy ?? 1);
    const [cos, sin] = [Math.cos(-(o.rot ?? 0)), Math.sin(-(o.rot ?? 0))];
    for (let i = 0; i <= n; i++) {
      const p = i ? shape.pts[i - 1] : shape.centre;
      const [dx, dy] = [p.x - x, p.y - y];
      pos.set([p.x, p.y], i * 2);
      uv.set([clamp((dx * cos - dy * sin) / w + 0.5), clamp((dx * sin + dy * cos) / h + 0.5)], i * 2);
      if (i) at.set([0, i, i === n ? 1 : i + 1], (i - 1) * 3);
    }
    m.geometry.positions = pos;
    m.geometry.uvs = uv;
    m.geometry.indices = at;
    m.texture = tex;
    m.visible = true;
    m.blendMode = this.mul ? 'multiply' : o.add ? 'add' : 'normal';
    m.alpha = Math.min(1, o.a ?? 1);
    m.tint = o.add || o.own || this.mul ? (o.tint ?? 0xffffff) : times(o.tint ?? 0xffffff, dim);
  }

  done() {
    for (const [i, box] of [this.plain, this.lit].entries()) for (let k = this.n[i]; k < box.children.length && box.children[k].visible; k++) box.children[k].visible = false;
    for (let k = this.cut; k < this.cuts.length && this.cuts[k].visible; k++) this.cuts[k].visible = false;
    this.n = [0, 0];
    this.cut = 0;
  }

  destroy() {
    for (const m of this.cuts) m.geometry.destroy();
    this.c.destroy({ children: true });
  }
}

export interface Light {
  x: number;
  y: number;
  r: number;
  colour: number;
  k: number;
}

/** How much one frame of the effects may hold. */
export const MOST = { full: 520, light: 240 };

export class Stage {
  readonly under = new Container();
  readonly over = new Container();
  private pools = Object.fromEntries([...UNDER, ...OVER].map((l) => [l, new Pool(l === 'light')])) as Record<Layer, Pool>;
  /** Marks that stay when an effect is over: scorched ground, blood, a web. */
  private marksLow = new Pool(false);
  private marksHigh = new Pool(false);
  private marks: { kept: Kept[]; high: boolean; area?: string; gone?: number }[] = [];
  private keeping: { kept: Kept[]; high: Kept[] } | null = null;

  /** Fewer pieces on phones and when the frames come slowly (1: all of them). */
  q = 1;
  most = MOST.full;
  /** The light of the hour where the effect is: what isn't light itself takes it on. */
  dim = 0xffffff;
  /** No flashes, no flicker. */
  calm = false;
  private blood = true;
  lights: Light[] = [];
  /** What the walls leave of the area being drawn (null: nothing in the way). */
  clip: Shape | null = null;
  /** For checks: the pieces of the last frame, and the most there were. */
  pieces = 0;
  peak = 0;
  /** How much picture the last frame laid over each other (in the effects' units, squared), and the most. */
  cover = 0;
  widest = 0;
  private walls: Seg[] = [];
  private seen = new Map<string, Shape | null>();
  private roofsOf: Point[][] | null = null;
  private roofs: (Shape & { r: number })[] = [];

  readonly pics: Pictures;

  constructor(pics: Pictures) {
    this.pics = pics;
    for (const c of [this.under, this.over]) c.scale.set(1 / UNIT);
    this.under.addChild(this.marksLow.c, ...UNDER.map((l) => this.pools[l].c));
    this.over.addChild(this.marksHigh.c, ...OVER.map((l) => this.pools[l].c));
  }

  /** The walls that stop light and fire (as they stop sight). */
  setWalls(walls: Seg[]) {
    if (walls === this.walls) return;
    this.walls = walls;
    this.seen.clear();
  }

  /** Blood or none (what lies there already goes too). Whether that took some away. */
  setBlood(on: boolean): boolean {
    if (on === this.blood) return false;
    this.blood = on;
    if (on) return false;
    this.marks = this.marks.map((m) => ({ ...m, kept: m.kept.filter((k) => !k.o.blood) })).filter((m) => m.kept.length);
    this.layMarks();
    return true;
  }

  /** What can be reached from a point within `r` (null: all of it, no wall is near). */
  reach(x: number, y: number, r: number): Shape | null {
    // (to a third of a square: a light that flies needs no new outline every frame)
    const o = { x: Math.round((x / UNIT) * 3) / 3 + 0.013, y: Math.round((y / UNIT) * 3) / 3 + 0.017 };
    const key = `${o.x},${o.y},${Math.round(r / 10)}`;
    const have = this.seen.get(key);
    if (have !== undefined) return have;
    const R = r / UNIT;
    const close = near(this.walls, o, R);
    const made = close.length ? { centre: { x: o.x * UNIT, y: o.y * UNIT }, pts: visibility(o, close, R).map((p) => ({ x: p.x * UNIT, y: p.y * UNIT })) } : null;
    if (this.seen.size > 60) this.seen.clear();
    this.seen.set(key, made);
    return made;
  }

  setRoofs(roofs: Point[][]) {
    if (roofs === this.roofsOf) return;
    this.roofsOf = roofs;
    this.roofs = roofs.map((poly) => {
      const pts = poly.map((p) => ({ x: p.x * UNIT, y: p.y * UNIT }));
      const centre = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
      return { centre, pts, r: Math.max(...pts.map((p) => Math.hypot(p.x - centre.x, p.y - centre.y))) };
    });
  }

  /** A picture. */
  s(layer: Layer, name: string | Texture, x: number, y: number, o: Look) {
    if ((o.a ?? 1) <= 0.004 || o.w <= 0.1 || (o.blood && !this.blood)) return;
    if (this.clip && !pointInPoly({ x, y }, this.clip.pts)) return;
    const tex = typeof name === 'string' ? this.pics.get(name) : name;
    if (this.keeping) {
      // (only what lies on the ground stays, and nothing that glows)
      if (layer === 'decal' && !o.add) this.keeping.kept.push({ tex, x, y, o, clip: null });
      return;
    }
    if (this.pieces >= this.most) return;
    this.pieces++;
    this.cover += o.w * (o.sx ?? 1) * o.w * (tex.height / tex.width) * (o.sy ?? 1);
    this.pools[layer].sprite(tex, x, y, o, this.dim);
  }

  /** A big picture, cut off at the walls. */
  wide(layer: Layer, name: string, x: number, y: number, o: Look) {
    if ((o.a ?? 1) <= 0.004 || o.w <= 0.1) return;
    if (!this.clip) return this.s(layer, name, x, y, o);
    const tex = this.pics.get(name);
    if (this.keeping) {
      if (layer === 'decal' && !o.add) this.keeping.kept.push({ tex, x, y, o, clip: this.clip });
      return;
    }
    if (this.pieces >= this.most) return;
    this.pieces++;
    this.cover += o.w * o.w;
    this.pools[layer].shape(tex, x, y, o, this.clip, this.dim);
  }

  /** Something that stays although it isn't on the ground (the fog of a Fog Cloud). */
  stays(name: string, x: number, y: number, o: Look) {
    if (this.clip && !pointInPoly({ x, y }, this.clip.pts)) return;
    if (this.keeping) this.keeping.high.push({ tex: this.pics.get(name), x, y, o, clip: null });
    else this.s('top', name, x, y, o);
  }

  /** A weapon by its length, its hand at the point, pointing `turn`. */
  tool(layer: Layer, name: string, x: number, y: number, len: number, turn: number, o: Partial<Look> = {}) {
    const tex = this.pics.get(name);
    this.s(layer, tex, x, y, { ay: 0.95, ...o, w: (len * tex.width) / tex.height, rot: turn + Math.PI / 2 });
  }

  /** Light that falls on everything round it, as far as the walls let it. */
  light(x: number, y: number, r: number, colour: number, k: number) {
    if (this.keeping || k < 0.02) return;
    this.lights.push({ x, y, r, colour, k: this.calm ? Math.min(0.9, k * 0.6) : k });
  }
  private shine() {
    // (the strongest few: more than that nobody can tell apart)
    const lights = this.lights.sort((a, b) => b.k * b.r - a.k * a.r).slice(0, this.most < MOST.full ? 5 : 10);
    // (several in one spot add up to a bright one, not to white)
    const strong = lights.map((l, i) => l.k / lights.slice(0, i).reduce((sum, o) => sum + o.k * clamp(1.15 - Math.hypot(o.x - l.x, o.y - l.y) / o.r), 1));
    // (at night there is less to brighten, so it takes more)
    const dark = Math.min(1.9, 1 / Math.max(0.3, (((this.dim >> 16) & 255) * 0.35 + ((this.dim >> 8) & 255) * 0.5 + (this.dim & 255) * 0.15) / 255));
    for (const [i, l] of lights.entries()) {
      const shape = this.reach(l.x, l.y, l.r);
      // "Multiply" with a colour without opacity gives ground × (1 + light): the painting gets brighter.
      for (let k = Math.min(2.6, strong[i]) * dark; k > 0.02; k -= 1) {
        const o = { w: 2 * l.r, a: Math.min(1, k), tint: l.colour };
        if (shape) this.pools.light.shape(this.pics.light, l.x, l.y, o, shape, 0xffffff);
        else this.pools.light.sprite(this.pics.light, l.x, l.y, o, 0xffffff);
        this.pieces++;
      }
      // (what stands high takes the light too, a little less of it)
      if (i < 3 && l.r > 100)
        for (const roof of this.roofs) {
          if (Math.hypot(roof.centre.x - l.x, roof.centre.y - l.y) > l.r + roof.r || pointInPoly(l, roof.pts)) continue;
          this.pools.light.shape(this.pics.light, l.x, l.y, { w: 2 * l.r, a: Math.min(1, 0.6 * strong[i] * dark), tint: l.colour }, roof, 0xffffff);
          this.pieces++;
        }
      // (brown ground has no blue to brighten: a blue light also lies on it as a haze)
      const [red, blue] = [l.colour >> 16, l.colour & 255];
      if (blue > red) {
        this.clip = shape;
        this.wide('fx', 'soft', l.x, l.y, { w: 1.7 * l.r, a: 0.09 * Math.min(2, strong[i]) * (blue / 255), tint: l.colour, add: true });
        this.clip = null;
      }
    }
  }

  glow(x: number, y: number, r: number, colour: number, a: number, layer: Layer = 'fx') {
    this.s(layer, 'soft', x, y, { w: 2 * r, tint: colour, a, add: true });
  }
  /** A burst of light that is gone at once. None for those who asked for calm. */
  flash(x: number, y: number, r: number, colour: number, a: number) {
    if (this.calm) return;
    if (this.clip) this.wide('fx', 'soft', x, y, { w: 2 * r, tint: colour, a, add: true });
    else this.glow(x, y, r, colour, a);
  }
  /** Which of its pictures something that changes shows now, `rate` times a second. Calm: always the same one. */
  step(t: number, rate: number) {
    return this.calm ? 0 : Math.floor(t * rate);
  }
  /** A flicker round one half. */
  flicker(t: number, seed: number) {
    if (this.calm) return 0.5;
    return 0.5 + 0.22 * Math.sin(t * 9.1 + seed * 3) + 0.18 * Math.sin(t * 15.7 + seed * 7) + 0.1 * Math.sin(t * 27.3 + seed);
  }

  begin() {
    this.pieces = 0;
    this.cover = 0;
    this.lights = [];
    this.clip = null;
  }
  end() {
    this.shine();
    for (const p of Object.values(this.pools)) p.done();
    this.peak = Math.max(this.peak, this.pieces);
    this.widest = Math.max(this.widest, this.cover);
  }

  /** What an effect leaves behind: `draw` draws its last moment, of which only the marks are kept. */
  keep(draw: () => void, area?: string) {
    this.keeping = { kept: [], high: [] };
    this.lights = [];
    this.clip = null;
    draw();
    const { kept, high } = this.keeping;
    this.keeping = null;
    this.clip = null;
    if (kept.length) this.marks.push({ kept, high: false, ...(area ? { area } : {}) });
    if (high.length && area) this.marks.push({ kept: high, high: true, area });
    // (at most so many: the oldest go)
    const most = this.most < MOST.full ? 160 : 420;
    // (and at most so much picture over each other: ten Fireballs in one place would slow every frame)
    const wide = (this.most < MOST.full ? 250 : 600) * UNIT * UNIT;
    const size = (m: { kept: Kept[] }) => m.kept.reduce((sum, k) => sum + k.o.w * k.o.w, 0);
    let n = this.marks.reduce((sum, m) => sum + m.kept.length, 0);
    let w = this.marks.reduce((sum, m) => sum + size(m), 0);
    while ((n > most || w > wide) && this.marks.length > 1) {
      const old = this.marks.shift()!;
      n -= old.kept.length;
      w -= size(old);
    }
    this.layMarks();
  }
  /** Marks of areas that are over go; with `all`, those of no area too. Whether something changed. */
  clean(areas: (id: string) => boolean, all = false): boolean {
    const left = this.marks.filter((m) => (m.area ? areas(m.area) : !all));
    if (left.length === this.marks.length) return false;
    this.marks = left;
    this.layMarks();
    return true;
  }
  layMarks() {
    for (const m of this.marks) {
      const pool = m.high ? this.marksHigh : this.marksLow;
      for (const k of m.kept) {
        if (k.clip) pool.shape(k.tex, k.x, k.y, k.o, k.clip, this.dim);
        else pool.sprite(k.tex, k.x, k.y, k.o, this.dim);
      }
    }
    this.marksLow.done();
    this.marksHigh.done();
  }

  destroy() {
    for (const p of [...Object.values(this.pools), this.marksLow, this.marksHigh]) p.destroy();
    this.under.destroy({ children: true });
    this.over.destroy({ children: true });
  }
}
