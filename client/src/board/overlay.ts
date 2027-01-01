// What changes during play, drawn with PixiJS over the tiles: ranges, spell areas, traps,
// entrances, the Main Screen's frame, the path of a dragged token, the tokens, speech
// bubbles, the fog and the distance tag. Each part is drawn again only when what it shows
// changes (the map's camera only moves the whole layer). Colours come from the stylesheet
// (css.ts), so themes and looks apply.

import { Fading, circled, lineWidth, mixPaints, paintReach, struckAt, type ReachSpec, type Stroke } from './reach.ts';
import { OWN_SIDE, elementColours, type Element } from './elements.ts';
import { type FieldSpec, fieldLight } from './field.ts';
import { TAG } from './tags.ts';
import { BufferImageSource, Container, Graphics, ImageSource, AlphaFilter, MeshSimple, Sprite, Text, Texture, type TextStyleOptions } from 'pixi.js';
import type { Point } from '../../../shared/geometry.ts';
import type { CssProbe, Look } from './css.ts';
import { circleLoop, dashLoops, fillLoop, flatten, solidLoop, type Loop } from './shapes.ts';
import type { FogPicture } from './fog.ts';
import { BEAM_COLOUR, BEAM_FADE, beamAt, beamShapes, lightMap, type LightSpec } from './light.ts';
import { Effects, fallenTint, type EffectsSpec, type Standing } from './fx/effects.ts';
import { UNIT } from './fx/table.ts';
import { iconPath, type IconName } from '../components/Icon.tsx';

/** Shapes are built this many times bigger and scaled down (curves get enough points). */
const S = 100;

export interface TokenPic {
  /** The atlas picture's address, the part of it (atlas pixels), and where the token's middle is in that part. */
  url: string;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  /** The picture's box in token units (one square across, centred on the token). */
  x: number;
  y: number;
  w: number;
  h: number;
  key: string;
}

export interface TokenSpec {
  id: string;
  x: number;
  y: number;
  span: number;
  color: string;
  label: string;
  kind: string;
  rotation: number;
  /** Which way it looks (radians, 0 to the right). */
  look: number;
  /** Its picture this much bigger or smaller (creatures of one kind aren't all alike). */
  size: number;
  selected: boolean;
  /** Only shows where someone means to go: pale, without a name. */
  ghost?: boolean;
  /** Tapped to act on: it stands in a golden light, this wide (squares of its own size); 0: not. */
  chosen: number;
  dragging: boolean;
  hidden: boolean;
  current: boolean;
  out: 'out' | 'dying' | 'stable' | null;
  /** Flesh and blood (not a skeleton, a golem, a flame). */
  bleeds: boolean;
  editing: boolean;
  pic: TokenPic | null;
  /** In the area being aimed: on the caster's own side, or struck by this element. */
  inArea: 'ally' | Element | null;
  condition: { text: string; dying: boolean } | null;
  /** Name tag: how big (0: hidden, it would lie over others; see tags.ts). */
  tag: number;
  /** "Bloodied" (in this screen's language) on a red tag; '' when too small to read here: a red drop. Null: not hurt. */
  bloodied: string | null;
  spells: number;
  /** Cover from the attacker (as shared/cover.ts: 2, 5 or 'total'), while aiming. */
  cover: string | null;
  unseen: boolean;
  /** Can't be chosen with what is being aimed: pale. */
  outOfReach: boolean;
  /** Up on the wall. */
  up: boolean;
  hp: { current: number; max: number } | null;
}

export interface Picked {
  x: number;
  y: number;
  w: number;
  h: number;
  a: number;
}

export interface OverlaySpec {
  /** One screen pixel in map units (line widths that stay the same on screen). */
  px: number;
  /** How far someone reaches, shoots or casts (reach.ts). */
  reach: ReachSpec[];
  /** Who can be chosen while aiming. */
  targets: { id: string; x: number; y: number; size: number; stroke: Stroke }[];
  /** Who is about to go for whom. */
  aims: { id: string; from: Point; to: Point; strong: boolean }[];
  areas: { id: string; d: string; element: Element; label: string; at: Point; rot: number }[];
  preview: { d: string; element: Element } | null;
  traps: { id: string; x: number; y: number; r: number; pit: boolean; found: boolean; disarmed: boolean; label: string | null }[];
  /** `object`: drawn as what it is (stairs, a cave's mouth) at its size, rather than as a marker. */
  entrances: { id: string; x: number; y: number; icon: IconName; kind: string; hidden: boolean; r: number; object: boolean }[];
  /** Doors the party hasn't found (the DM's map only). */
  secretDoors: { x: number; y: number; w: number; a: number }[];
  /** The things tapped (a door, a chest, a way in...): a soft glow over each one's own box (turned by `a`). */
  picked: Picked[];
  encounters: { x: number; y: number; dy: number; text: string }[];
  frame: { x: number; y: number; w: number; h: number } | null;
  /** Where someone can get to: a soft light on the ground over these squares, kept behind the walls. */
  fields: ({ key: string } & FieldSpec)[];
  /** The way someone means to go in a fight, and the squares right round where it ends. */
  path: { line: Point[]; over: boolean; at: Point; span: number } | null;
  tokens: TokenSpec[];
  /** The map the tokens stand on: on another one nobody walks to where they are. */
  scene: string;
  /** The way someone walks from where they are drawn to where they now stand. */
  wayOf: (id: string, from: Point, to: Point) => Point[];
  bubbles: { id: string; x: number; y: number; lines: string[]; below: boolean; w: number; h: number; fs: number }[];
  labels: { area: string; text: string; x: number; y: number; rot: number; size: number }[];
  distance: { lines: string[]; x: number; y: number; over: boolean } | null;
  /** The blows and spells of the fight, and how this screen shows them. */
  effects: EffectsSpec;
  /** A textured map (some colours differ). */
  tex: boolean;
  /** Pale ground (paper, snow): light on it is a warm glow, not more white. */
  pale: boolean;
}

/** Soft round spots (a token's shadow on the ground, the warm glow of the one whose turn it is), made once. */
const spots = new Map<string, Texture>();
function spot(name: string, stops: [number, string][]): Texture {
  let t = spots.get(name);
  if (t) return t;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [at, colour] of stops) grad.addColorStop(at, colour);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  t = new Texture({ source: new ImageSource({ resource: c, scaleMode: 'linear' }) });
  spots.set(name, t);
  return t;
}
/** The parts of a creature's token that take the light of the hour. */
type Lit = {
  pic: Sprite | null;
  shadow: Sprite | null;
  /** What turns with the creature. */
  turns: Sprite[];
  /** Without a picture: the round it is drawn as. */
  flat: Container[];
  /** How wide and how solid the picture is when nothing happens to it. */
  width: number;
  alpha: number;
};
const bare = (): Lit => ({ pic: null, shadow: null, turns: [], flat: [], width: 0, alpha: 1 });
/** One tint on top of another. */
const tinted = (a: number, b: number) => [16, 8, 0].reduce((sum, s) => sum | (Math.round((((a >> s) & 255) * ((b >> s) & 255)) / 255) << s), 0);
export const contactShadow = () =>
  spot('shadow', [
    [0, 'rgba(15,12,8,0.55)'],
    [0.6, 'rgba(15,12,8,0.3)'],
    [1, 'rgba(15,12,8,0)'],
  ]);
/** The light on the ground under a picked (or your own, or dragged) creature: pale and soft. */
const pickGlow = () =>
  spot('pick', [
    [0, 'rgba(255,250,232,0.9)'],
    [0.38, 'rgba(255,244,214,0.55)'],
    [0.7, 'rgba(255,236,196,0.18)'],
    [1, 'rgba(255,230,190,0)'],
  ]);
/**
 * The same light for a thing picked, stretched to its shape. Gold, so it also shows on snow and
 * pale floors (where light alone can't), and thin enough to see the thing through it.
 */
const thingGlow = () =>
  spot('thing', [
    [0, 'rgba(255,214,130,0.5)'],
    [0.3, 'rgba(255,208,118,0.4)'],
    [0.55, 'rgba(255,200,104,0.21)'],
    [0.78, 'rgba(255,192,90,0.06)'],
    [1, 'rgba(255,186,76,0)'],
  ]);
/** The light round something tapped: a wash of gold for pale ground, then the light itself, which keeps the thing's own lines. */
const goldLight = (w: number, h: number) =>
  ([['normal', 0.38], ['add', 0.55]] as const).map(([blend, alpha]) => {
    const light = new Sprite(thingGlow());
    light.anchor.set(0.5);
    light.width = w;
    light.height = h;
    light.blendMode = blend;
    light.alpha = alpha;
    return light;
  });

/** A creature on the map: where it is drawn right now, where it should be, and the walk there. */
interface Figure {
  id: string;
  /** What it looks like now (a blow still on its way hasn't changed it yet). */
  shown: TokenSpec;
  c: Container;
  under: Container;
  /** Its name tag and what stands under it: above the effects, so they can be read in the middle of a fire. */
  tags: Container;
  key: string;
  lit: Lit;
  x: number;
  y: number;
  a: number;
  to: { x: number; y: number; a: number };
  walk: Walk | null;
}
interface Walk {
  pts: Point[];
  /** How far along each point is. */
  at: number[];
  length: number;
  /** How long it has been walking, when it was last moved on (0: not yet), and how long it takes. */
  t: number;
  last: number;
  ms: number;
}

const wantsStill = typeof window === 'undefined' ? null : window.matchMedia?.('(prefers-reduced-motion: reduce)');
/** This device asks for less motion: everyone is where they go at once. */
const still = () => !!wantsStill?.matches;

/** The most a walk moves on in one frame (ms). */
const STRIDE = 50;

/** A walk along these points, its corners cut round. Brisk: a second and a half at most, however far. */
function walkAlong(way: Point[]): Walk {
  let pts = way.map(({ x, y }) => ({ x, y }));
  for (let again = 0; again < 2 && pts.length > 2 && pts.length < 200; again++) {
    const out = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) {
      const [a, p, b] = [pts[i - 1], pts[i], pts[i + 1]];
      for (const q of [a, b]) {
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        const k = Math.min(0.28, 0.45 / (d || 1));
        out.push({ x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k });
      }
    }
    pts = [...out, pts[pts.length - 1]];
  }
  const at = [0];
  for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const length = at[at.length - 1];
  return { pts, at, length, t: 0, last: 0, ms: Math.min(1500, 220 + 170 * length) };
}

function pointOn(w: Walk, d: number): Point {
  let i = 1;
  while (i < w.at.length - 1 && w.at[i] < d) i++;
  const [a, b] = [w.pts[i - 1], w.pts[i]];
  const k = Math.min(1, Math.max(0, (d - w.at[i - 1]) / (w.at[i] - w.at[i - 1] || 1)));
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
}

/** White, to be tinted: under a creature without a picture that stands in the area being aimed. */
const softGlow = () =>
  spot('soft', [
    [0, 'rgba(255,255,255,0.9)'],
    [0.5, 'rgba(255,255,255,0.7)'],
    [0.75, 'rgba(255,255,255,0.2)'],
    [1, 'rgba(255,255,255,0)'],
  ]);
/** How much larger than the picture the light around it is. */
const GLOW_PAD = 1.5;
const turnGlow = () =>
  spot('glow', [
    [0, 'rgba(255,214,140,0.85)'],
    [0.45, 'rgba(255,190,100,0.45)'],
    [1, 'rgba(255,170,80,0)'],
  ]);

/** The fade of window and door light along its throw (warm, see-through at its end), made once. */
let beamFade: Texture | null = null;
function beamTexture(): Texture {
  if (beamFade) return beamFade;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 2;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 128, 0);
  for (const [at, a] of BEAM_FADE) grad.addColorStop(at, `rgba(${BEAM_COLOUR.join(',')},${a})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 2);
  beamFade = new Texture({ source: new ImageSource({ resource: c, scaleMode: 'linear' }) });
  return beamFade;
}

/**
 * The light out of windows and doors as sharp-edged shapes: one mesh per brightness, each fan a
 * quad with the fade laid along its throw (null: none).
 */
function beamMeshes(spec: LightSpec): MeshSimple[] {
  const byK = new Map<number, number[]>();
  for (const b of beamShapes(spec)) {
    const k = Math.round(b.k * 20) / 20;
    if (k <= 0) continue;
    const list = byK.get(k) ?? [];
    list.push(...b.quad);
    byK.set(k, list);
  }
  const out: MeshSimple[] = [];
  for (const [k, q] of byK) {
    const n = q.length / 8;
    const vertices = new Float32Array(q);
    const uvs = new Float32Array(n * 8);
    const indices = new Uint32Array(n * 6);
    for (let i = 0; i < n; i++) {
      // (wall side at u 0, the far end at 1)
      uvs.set([0, 0.5, 0, 0.5, 1, 0.5, 1, 0.5], i * 8);
      indices.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    }
    const mesh = new MeshSimple({ texture: beamTexture(), vertices, uvs, indices });
    mesh.alpha = Math.min(1, k);
    out.push(mesh);
  }
  return out;
}

const g = () => {
  const x = new Graphics();
  x.scale.set(1 / S);
  return x;
};

/** A line icon (Icon.tsx) `size` map units across, centred on 0, stroked in the look's colour. */
function icon(name: IconName, size: number, look: Look): Container {
  const st = look.stroke ?? { color: 0xffffff, alpha: 1 };
  const hex = `#${st.color.toString(16).padStart(6, '0')}`;
  const gr = new Graphics().svg(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="${iconPath(name)}" fill="none" stroke="${hex}" stroke-opacity="${st.alpha * look.opacity}" stroke-width="${look.width || 2.4}" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  );
  gr.scale.set(size / 24);
  gr.position.set(-size / 2, -size / 2);
  const c = new Container();
  c.addChild(gr);
  return c;
}

/** A colour and how see-through, from a look's fill or stroke. */
const fillOf = (l: Look, alpha = 1): { color: number; alpha: number } | null => (l.fill ? { color: l.fill.color, alpha: l.fill.alpha * l.opacity * alpha } : null);
const strokeOf = (l: Look, width: number, alpha = 1, cap: 'round' | 'butt' = 'round') =>
  l.stroke ? { color: l.stroke.color, alpha: l.stroke.alpha * l.opacity * alpha, width: width * S, cap, join: 'round' as const } : null;

/** Draws loops filled and/or outlined (dashed if the look has dashes) into a Graphics. */
function shape(gr: Graphics, loops: Loop[], look: Look, opts: { width?: number; fillAlpha?: number; strokeAlpha?: number; dash?: number[] | null; noFill?: boolean } = {}) {
  const f = opts.noFill ? null : fillOf(look, opts.fillAlpha ?? 1);
  if (f && f.alpha > 0) {
    for (const l of loops) if (l.closed) fillLoop(gr, l, S);
    gr.fill(f);
  }
  const width = opts.width ?? look.width;
  const st = strokeOf(look, width, opts.strokeAlpha ?? 1);
  if (st && st.alpha > 0 && width > 0) {
    const dash = opts.dash === undefined ? look.dash : opts.dash;
    if (dash) dashLoops(gr, loops, dash, S);
    else for (const l of loops) solidLoop(gr, l, S);
    gr.stroke(st);
  }
}

/** An area of a spell: its light on the ground, inside an edge that glows (wide and faint to thin and hot). */
function areaLight(gr: Graphics, d: string, element: Element, px: number, strength: number) {
  const { edge, hot } = elementColours(element);
  const loops = flatten(d).filter((l) => l.closed);
  for (const l of loops) fillLoop(gr, l, S);
  gr.fill({ color: edge, alpha: 0.2 * strength });
  // (in map units, but never thinner than it can be seen zoomed out)
  for (const [width, least, alpha, color] of [[0.5, 14, 0.07, edge], [0.32, 9, 0.12, edge], [0.18, 6, 0.3, edge], [0.09, 3.5, 0.95, edge], [0.035, 1.5, 0.95, hot]]) {
    for (const l of loops) solidLoop(gr, l, S);
    gr.stroke({ color, alpha: alpha * strength, width: Math.max(width, least * px) * S, join: 'round' });
  }
}

/** The DM's mark on something the players can't see: a red dashed ring with an eye on it. */
function hiddenMark(x: number, y: number, r: number, css: CssProbe): Container {
  const c = new Container();
  c.position.set(x, y);
  const gr = g();
  shape(gr, [circleLoop(0, 0, r)], css.get('circle.hidden-ring'), { noFill: true });
  c.addChild(gr, hiddenEye(0, 0, r, css));
  return c;
}

/** The same mark on a secret door: the dashes close round the door, the eye at its top right corner. */
function hiddenDoorMark(d: { x: number; y: number; w: number; a: number }, css: CssProbe): Container {
  const c = new Container();
  c.position.set(d.x, d.y);
  const [cos, sin] = [Math.cos(d.a), Math.sin(d.a)];
  const [w, h] = [d.w / 2 + 0.16, 0.34];
  const points = [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => ({ x: x * cos - y * sin, y: x * sin + y * cos }));
  const gr = g();
  shape(gr, [{ pts: points.flatMap((p) => [p.x, p.y]), closed: true }], css.get('circle.hidden-ring'), { noFill: true });
  const at = points.reduce((a, b) => (b.x - b.y > a.x - a.y ? b : a));
  c.addChild(gr, eyeBadge(at.x, at.y, 0.24, css));
  return c;
}

/** A white eye in a small red circle, at the top right of a ring of radius `r` round (x, y). */
function hiddenEye(x: number, y: number, r: number, css: CssProbe): Graphics {
  return eyeBadge(x + r * Math.SQRT1_2, y - r * Math.SQRT1_2, Math.min(0.3, 0.15 + r * 0.13), css);
}

function eyeBadge(x: number, y: number, badge: number, css: CssProbe): Graphics {
  const gr = g();
  gr.position.set(x, y);
  shape(gr, [circleLoop(0, 0, badge)], css.get('circle.hidden-badge'), { width: badge * 0.14 });
  const w = badge * 1.5;
  const [a, b] = [(w / 2) * S, w * 0.52 * S];
  gr.moveTo(-a, 0).quadraticCurveTo(0, -b, a, 0).quadraticCurveTo(0, b, -a, 0).closePath();
  const white = css.get('path.hidden-eye');
  const f = fillOf(white);
  if (f) gr.fill(f);
  const st = strokeOf(white, w * 0.09);
  if (st) gr.stroke({ ...st, join: 'round' });
  gr.circle(0, 0, w * 0.17 * S).fill({ color: st?.color ?? 0, alpha: 1 });
  gr.circle(-w * 0.055 * S, -w * 0.06 * S, w * 0.045 * S).fill(f ?? 0xffffff);
  return gr;
}

/** A short line of text in map units (drawn at a 48 pixel font and scaled down). */
function label(text: string, size: number, look: Look, opts: { anchorY?: number; weight?: string; strokeWidth?: number; strokeLook?: Look | null; family?: string } = {}) {
  const fill = look.fill ?? { color: 0xffffff, alpha: 1 };
  const strokeW = opts.strokeWidth ?? 0;
  const stroke = (opts.strokeLook ?? look).stroke;
  const style: TextStyleOptions = {
    fontFamily: opts.family ?? look.family,
    fontSize: 48,
    fontWeight: (opts.weight ?? look.weight) as TextStyleOptions['fontWeight'],
    fill: { color: fill.color, alpha: fill.alpha * look.opacity },
    align: 'center',
  };
  if (strokeW > 0 && stroke) style.stroke = { color: stroke.color, alpha: stroke.alpha, width: (strokeW / size) * 48 * 2, join: 'round' };
  const t = new Text({ text, style, resolution: 2 });
  t.anchor.set(0.5, opts.anchorY ?? 0.5);
  t.scale.set(size / 48);
  return t;
}

/** A layer drawn again only when its key changes. */
class Part {
  readonly c = new Container();
  private key = '';
  update(key: string, draw: (c: Container) => void) {
    if (key === this.key) return false;
    this.key = key;
    for (const k of this.c.removeChildren()) k.destroy({ children: true });
    draw(this.c);
    return true;
  }
  clear() {
    this.update('', () => {});
  }
}

export class Overlay {
  readonly world = new Container();
  private light = new Part();
  private reach = new Fading(still);
  private areas = new Part();
  private picked = new Part();
  private traps = new Part();
  private entrances = new Part();
  private frame = new Part();
  private path = new Part();
  private fields = new Part();
  private fieldPics = new Map<string, { texture: Texture; glow: Texture; x: number; y: number; w: number; h: number } | null>();
  /** The light on the ground under creatures (picked, on turn, in an area), below all of them. */
  private lightsLayer = new Container();
  private tokensLayer = new Container();
  private tokens = new Map<string, Figure>();
  private scene = '';
  private ticked = 0;
  private turning = false;
  private bubbles = new Part();
  private labels = new Part();
  private fogLayer = new Container();
  private fogSprite: Sprite | null = null;
  private fogTexture: Texture | null = null;
  private distance = new Part();
  private warmup = new Container();
  private warmFrames = 0;
  private glows = new Map<string, Texture>();
  private pics = new Map<string, Texture | 'loading' | 'failed'>();
  /** Where the effects are drawn: under the creatures, and over them. */
  private fxUnder = new Container();
  private fxOver = new Container();
  private tagsLayer = new Container();
  /** What lives in the place (living/): on the ground, in the light of the hour, and over the creatures. */
  private lifeUnder = new Container();
  private lifeOver = new Container();
  readonly alive = {
    place: (stage: { under: Container; over: Container }) => {
      this.lifeUnder.addChild(stage.under);
      this.lifeOver.addChild(stage.over);
    },
    light: (x: number, y: number) => (this.sun ? this.lightAt(x, y) : 0xffffff),
    folk: (): Point[] => [...this.tokens.values()],
  };
  readonly effects = new Effects({
    place: (stage) => {
      this.fxUnder.addChild(stage.under);
      this.fxOver.addChild(stage.over);
    },
    standing: () => [...this.tokens.values()].filter((f) => !f.shown.ghost).map((f) => this.standing(f)),
    light: this.alive.light,
    redraw: () => this.onChange(),
    still,
  });
  /** Called when something should be drawn again (a token picture arrived, an effect has to be played). */
  onChange: () => void = () => {};
  private last: OverlaySpec | null = null;

  constructor(private css: CssProbe) {
    this.world.eventMode = 'none';
    this.world.interactiveChildren = false;
    this.world.addChild(
      this.lifeUnder,
      this.light.c,
      this.fields.c,
      this.reach.c,
      this.areas.c,
      this.fxUnder,
      this.picked.c,
      this.traps.c,
      this.entrances.c,
      this.frame.c,
      this.path.c,
      this.lightsLayer,
      this.tokensLayer,
      this.lifeOver,
      this.fxOver,
      this.tagsLayer,
      this.bubbles.c,
      this.labels.c,
      this.fogLayer,
      this.distance.c,
      this.warmup,
    );
    // The graphics chip prepares each kind of light the first time it's drawn, which can hold the
    // screen up for a moment: done with specks nobody sees while the map loads, not at the first tap.
    for (const texture of [pickGlow(), turnGlow(), thingGlow()])
      for (const blend of ['normal', 'add', 'screen'] as const) {
        const speck = new Sprite(texture);
        speck.alpha = 0.01;
        speck.blendMode = blend;
        this.warmup.addChild(speck);
      }
    setTimeout(mixPaints, 200);
    this.warmup.addChild(paintReach({ id: '', stroke: 'reach', box: { x0: 1, y0: 1, x1: 2, y1: 2 }, squares: 1, behind: new Set(), walls: [], board: { w: 3, h: 3 } }, 0));
  }

  /** Where the camera is: map units to screen pixels. */
  place(cam: { x: number; y: number; scale: number }, mid: { x: number; y: number }) {
    this.world.scale.set(cam.scale);
    this.world.position.set(mid.x - cam.x * cam.scale, mid.y - cam.y * cam.scale);
    if (this.warmup.destroyed) return;
    if (this.warmFrames++ > 2) return this.warmup.destroy({ children: true });
    this.warmup.position.set(cam.x, cam.y);
    for (const speck of this.warmup.children) speck.setSize(3 / cam.scale);
  }

  /** The stylesheet changed: everything is drawn again. */
  restyle() {
    this.reach.clear();
    for (const p of [this.areas, this.picked, this.traps, this.entrances, this.frame, this.path, this.fields, this.bubbles, this.labels, this.distance]) p.clear();
    for (const t of this.tokens.values()) t.key = '';
    if (this.last) this.update(this.last);
  }

  /** Draws what changed. */
  update(spec: OverlaySpec) {
    this.last = spec;
    const css = this.css;
    const px = spec.px;

    if (this.scene !== spec.scene) this.effects.clear();
    this.effects.update(spec.effects);

    const wide = [lineWidth('reach', px), lineWidth('shot', px)];
    this.reach.update([
      ...spec.reach.map((r) => ({ id: r.id, key: JSON.stringify([r.stroke, r.box, r.squares, [...r.behind], r.board, wide]), draw: () => paintReach(r, px) })),
      ...spec.targets.map((t) => ({ id: `target ${t.id}`, key: JSON.stringify([t, wide]), draw: () => circled(t, t.size, t.stroke, px, idRng(t.id)() * Math.PI * 2) })),
      ...spec.aims.map((a) => ({ id: `aim ${a.id}`, key: JSON.stringify([a, wide]), draw: () => struckAt(a.from, a.to, a.strong, px) })),
    ]);

    // (an area that is bursting right now is all fire, no outline)
    const quiet = spec.areas.filter((a) => !this.effects.fills(a.id));
    this.areas.update(JSON.stringify([quiet.map((a) => [a.id, a.d, a.element]), spec.preview, px]), (c) => {
      const gr = g();
      for (const a of quiet) {
        areaLight(gr, a.d, a.element, px, 0.7);
      }
      if (spec.preview) {
        areaLight(gr, spec.preview.d, spec.preview.element, px, 1);
      }
      c.addChild(gr);
    });

    this.picked.update(spec.picked.length ? JSON.stringify([spec.picked, px]) : '', (c) => {
      // (how far the light reaches past the thing: at least 16 pixels, so it shows when zoomed out)
      const reach = Math.max(0.5, 16 * px);
      for (const p of spec.picked)
        for (const light of goldLight(p.w * 1.2 + 2 * reach, p.h * 1.2 + 2 * reach)) {
          light.position.set(p.x, p.y);
          light.rotation = p.a;
          c.addChild(light);
        }
    });

    this.traps.update(JSON.stringify(spec.traps), (c) => {
      for (const t of spec.traps) {
        const state = `g.trap.${t.found ? 'found' : 'unfound'}${t.disarmed ? '.disarmed' : ''}`;
        const ring = css.get(`${state}>circle.${t.pit ? 'trap-pit' : 'trap-area'}`);
        const gr = g();
        shape(gr, [circleLoop(t.x, t.y, Math.max(t.r, 0.45))], ring);
        c.addChild(gr);
        if (!t.pit) {
          const mark = icon('warning', 0.5, css.get(`${state}>path.trap-icon`));
          mark.position.set(t.x, t.y);
          c.addChild(mark);
        }
        // (its ring is red and dashed already: only the eye)
        if (!t.found) c.addChild(hiddenEye(t.x, t.y, Math.max(t.r, 0.45), css));
        if (t.label) {
          const look = css.get(`${state}>text.trap-label`);
          const tl = label(t.label, 0.24, look, { strokeWidth: look.width });
          tl.position.set(t.x, t.y + Math.max(t.r, 0.45) + 0.24);
          c.addChild(tl);
        }
      }
    });

    this.entrances.update(JSON.stringify([spec.entrances, spec.encounters, spec.secretDoors]), (c) => {
      for (const d of spec.secretDoors) c.addChild(hiddenDoorMark(d, css));
      for (const e of spec.entrances) {
        const state = `g.entrance.${e.kind}${e.hidden ? '.hidden' : ''}`;
        const ent = css.get(state);
        // The way itself is in the map's art (map/art.ts exitSpots); without the art, it's drawn
        // here as a thing.
        if (e.object) {
          const o = exitObject(e.kind, e.x, e.y, e.id);
          o.alpha = ent.opacity;
          c.addChild(o);
        }
        if (e.hidden) c.addChild(hiddenMark(e.x, e.y, 1.15, css));
      }
      for (const m of spec.encounters) {
        const gr = g();
        shape(gr, [circleLoop(m.x, m.y, 1.4)], css.get('g.encounter-mark>circle.encounter-ring'));
        c.addChild(gr);
        const look = css.get('g.encounter-mark>text.encounter-text');
        const t = label(m.text, 0.5, look, { strokeWidth: look.width });
        t.position.set(m.x, m.y + m.dy);
        c.addChild(t);
      }
    });

    this.frame.update(JSON.stringify([spec.frame, px]), (c) => {
      const f = spec.frame;
      if (!f) return;
      const gr = g();
      const look = css.get('g.table-frame>rect.frame');
      shape(gr, [{ pts: [f.x, f.y, f.x + f.w, f.y, f.x + f.w, f.y + f.h, f.x, f.y + f.h], closed: true }], look, { width: 4 * px, noFill: true });
      c.addChild(gr);
    });

    this.fields.update(`${spec.tex}${spec.pale}${spec.fields.map((f) => f.key).join('|')}`, (c) => {
      for (const f of spec.fields) {
        const pic = this.fieldPic(f);
        if (!pic) continue;
        for (const [texture, blend, tint, alpha] of spec.pale
          ? ([[pic.texture, 'multiply', 0xffd98c, 0.7], [pic.texture, 'normal', 0xffc65a, 0.2]] as const)
          : spec.tex
          ? ([[pic.glow, 'multiply', 0xffe6b4, 1], [pic.texture, 'add', 0xffd68a, 0.22]] as const)
          : ([[pic.texture, 'normal', 0xf0c25a, 0.34]] as const)) {
          const light = new Sprite(texture);
          light.position.set(pic.x, pic.y);
          light.setSize(pic.w, pic.h);
          light.tint = tint;
          light.alpha = alpha;
          light.blendMode = blend;
          c.addChild(light);
        }
      }
    });

    this.path.update(spec.path ? JSON.stringify([spec.path, px]) : '', (c) => {
      const p = spec.path;
      if (!p) return;
      const colour = p.over ? 0xff9a86 : 0xfff6dd;
      const gr = g();
      // The way there in dots, each on a little dark so it shows on any ground.
      if (p.line.length > 1) {
        const w = walkAlong(p.line);
        const step = Math.max(0.26, 9 * px);
        const r = Math.max(0.055, 2.2 * px);
        const dots: Point[] = [];
        for (let d = 0.55; d < w.length - 0.4; d += step) dots.push(pointOn(w, d));
        for (const q of dots) gr.circle(q.x * S, (q.y + r * 0.3) * S, r * 1.5 * S);
        if (dots.length) gr.fill({ color: 0x1a1208, alpha: 0.4 });
        for (const q of dots) gr.circle(q.x * S, q.y * S, r * S);
        if (dots.length) gr.fill({ color: colour, alpha: 0.95 });
      }
      c.addChild(gr);
    });

    this.drawTokens(spec);

    this.bubbles.update(JSON.stringify(spec.bubbles), (c) => {
      const box = css.get('g.speech-bubbles>rect.bubble-box');
      const text = css.get('g.speech-bubbles>text.bubble-text');
      for (const b of spec.bubbles) {
        const top = b.below ? b.y : b.y - b.h;
        const gr = g();
        gr.roundRect((b.x - b.w / 2) * S, top * S, b.w * S, b.h * S, 0.18 * S);
        const tail = b.below ? [b.x - 0.15, b.y + 0.01, b.x, b.y - 0.2, b.x + 0.15, b.y + 0.01] : [b.x - 0.15, b.y - 0.01, b.x, b.y + 0.2, b.x + 0.15, b.y - 0.01];
        gr.poly(tail.map((v) => v * S), true);
        const f = fillOf(box);
        if (f) gr.fill(f);
        const st = strokeOf(box, box.width);
        if (st) gr.stroke(st);
        c.addChild(gr);
        b.lines.forEach((line, i) => {
          const t = label(line, b.fs, text, { anchorY: 0.5 });
          t.position.set(b.x, top + 0.15 + b.fs * 1.25 * (i + 0.5));
          c.addChild(t);
        });
      }
    });

    const names = spec.labels.filter((l) => !this.effects.fills(l.area));
    this.labels.update(JSON.stringify(names), (c) => {
      const look = css.get('text.area-label');
      for (const l of names) {
        const t = label(l.text, l.size, look, { strokeWidth: look.width, anchorY: 0.8 });
        t.position.set(l.x, l.y);
        t.rotation = (l.rot * Math.PI) / 180;
        c.addChild(t);
      }
    });

    this.distance.update(JSON.stringify([spec.distance, px]), (c) => {
      const d = spec.distance;
      if (!d) return;
      // (as big as can be read from across the table, or on a phone)
      const k = Math.max(1, (15 * px) / 0.3);
      const w = (Math.max(...d.lines.map((l, i) => l.length * (i ? 0.115 : 0.16))) + 0.34) * k;
      const h = (d.lines.length > 1 ? 0.74 : 0.46) * k;
      const gr = g();
      gr.roundRect((d.x - w / 2) * S, d.y * S, w * S, h * S, 0.14 * k * S).fill(d.over ? { color: 0x6b1610, alpha: 0.82 } : { color: 0x1d140a, alpha: 0.62 });
      c.addChild(gr);
      d.lines.forEach((line, i) => {
        const t = label(line, (i ? 0.21 : 0.3) * k, css.get('text.distance-text'));
        t.position.set(d.x, d.y + (i ? 0.54 : 0.22) * k);
        c.addChild(t);
      });
    });
  }

  /** A token's picture cut to its circle (made once per picture). */
  private picture(p: TokenPic): Texture | null {
    const have = this.pics.get(p.key);
    if (have instanceof Texture) return have;
    if (have) return null;
    this.pics.set(p.key, 'loading');
    // (only its own part of the art's sheet, unpacked beside the page: the page would unpack the
    // whole sheet for it, which held a phone up for more than a second)
    const [x, y] = [Math.floor(p.sx), Math.floor(p.sy)];
    fetch(p.url)
      .then((r) => r.blob())
      .then((b) => createImageBitmap(b, x, y, Math.ceil(p.sx + p.sw) - x, Math.ceil(p.sy + p.sh) - y))
      .then((img) => {
        const R = 0.62;
        const px = 192;
        const c = document.createElement('canvas');
        c.width = c.height = Math.round(2 * R * px);
        const ctx = c.getContext('2d')!;
        ctx.beginPath();
        ctx.arc(R * px, R * px, R * px, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(img, p.sx - x, p.sy - y, p.sw, p.sh, (p.x + R) * px, (p.y + R) * px, p.w * px, p.h * px);
        img.close();
        this.pics.set(p.key, new Texture({ source: new ImageSource({ resource: c, scaleMode: 'linear' }) }));
        for (const t of this.tokens.values()) t.key = '';
        if (this.last) this.drawTokens(this.last);
        this.onChange();
      })
      .catch(() => this.pics.set(p.key, 'failed'));
    return null;
  }

  /** The light around a picture's outline, in white to be tinted (made the first time it's needed). */
  private outlineGlow(key: string, pic: Texture): Texture {
    const have = this.glows.get(key);
    if (have) return have;
    const from = pic.source.resource as HTMLCanvasElement;
    const small = 128;
    const c = document.createElement('canvas');
    c.width = c.height = Math.round(small * GLOW_PAD);
    const ctx = c.getContext('2d')!;
    const edge = (c.width - small) / 2;
    // (a shadow without its picture, which stands off the canvas: blurs in every browser)
    ctx.shadowColor = '#fff';
    ctx.shadowOffsetX = c.width * 2;
    for (const [blur, times] of [[26, 4], [9, 5]])
      for (let i = 0; i < times; i++) {
        ctx.shadowBlur = blur;
        ctx.drawImage(from, edge - c.width * 2, edge, small, small);
      }
    const t = new Texture({ source: new ImageSource({ resource: c, scaleMode: 'linear' }) });
    this.glows.set(key, t);
    return t;
  }

  private drawTokens(spec: OverlaySpec) {
    const css = this.css;
    const keep = new Set<string>();
    const elsewhere = this.scene !== spec.scene;
    const jump = elsewhere || still();
    this.scene = spec.scene;
    // Who is being struck right now looks as before until the blow lands; who has fallen lies
    // under those who stand.
    const tokens = spec.tokens
      .map((t) => {
        const was = this.tokens.get(t.id)?.shown;
        return was && this.effects.holds(t.id) ? { ...t, out: was.out, bloodied: was.bloodied, hp: was.hp, condition: was.condition } : t;
      })
      .sort((a, b) => Number(!!b.out) - Number(!!a.out));
    tokens.forEach((t, order) => {
      keep.add(t.id);
      const key = JSON.stringify({ ...t, x: 0, y: 0, look: 0 });
      let have = this.tokens.get(t.id);
      if (!have) {
        if (!elsewhere) this.effects.came(t.id);
        have = { id: t.id, shown: t, c: new Container(), under: new Container(), tags: new Container(), key: '', lit: bare(), x: t.x, y: t.y, a: t.look, to: { x: t.x, y: t.y, a: t.look }, walk: null };
        this.tokens.set(t.id, have);
        this.lightsLayer.addChild(have.under);
        this.tokensLayer.addChild(have.c);
        this.tagsLayer.addChild(have.tags);
      }
      if (this.tokensLayer.getChildIndex(have.c) !== order) for (const [layer, k] of [[this.tokensLayer, have.c], [this.tagsLayer, have.tags]]) layer.setChildIndex(k, Math.min(order, layer.children.length - 1));
      have.shown = t;
      this.send(have, t, spec, jump || this.effects.jumps(t.id));
      for (const k of [have.c, have.under, have.tags]) k.scale.set(t.span);
      if (have.key !== key) {
        have.key = key;
        for (const k of [...have.c.removeChildren(), ...have.under.removeChildren(), ...have.tags.removeChildren()]) k.destroy({ children: true });
        have.lit = this.drawToken(have.c, have.under, have.tags, t, css);
      }
      this.pose(have);
    });
    for (const [id, have] of this.tokens)
      if (!keep.has(id)) {
        for (const k of [have.c, have.under, have.tags]) k.destroy({ children: true });
        this.tokens.delete(id);
      }
  }

  /** Where a creature should be now: it walks there (or is there at once: dragged, another map, "reduced motion"). */
  private send(f: Figure, t: TokenSpec, spec: OverlaySpec, jump: boolean) {
    const moved = Math.hypot(f.to.x - t.x, f.to.y - t.y) > 0.005;
    f.to = { x: t.x, y: t.y, a: t.look };
    const far = Math.hypot(f.x - t.x, f.y - t.y);
    if (jump || t.dragging || far > 60) {
      f.walk = null;
      f.x = t.x;
      f.y = t.y;
      if (jump) f.a = t.look;
    } else if (moved) f.walk = far < 0.02 ? null : walkAlong(far < 0.8 ? [f, t] : [f, ...spec.wayOf(t.id, { x: f.x, y: f.y }, t).slice(1, -1), t]);
  }

  /** The light over where someone can get to (the last few are kept: a turn goes back and forth between them). */
  private fieldPic(f: OverlaySpec['fields'][number]) {
    let pic = this.fieldPics.get(f.key);
    if (pic === undefined) {
      const made = fieldLight(f);
      pic = made && { ...made, glow: new Texture({ source: new BufferImageSource({ resource: made.glow, width: made.canvas.width, height: made.canvas.height, format: 'rgba8unorm', alphaMode: 'no-premultiply-alpha', scaleMode: 'linear' }) }), texture: new Texture({ source: new ImageSource({ resource: made.canvas, scaleMode: 'linear' }) }) };
      this.fieldPics.set(f.key, pic);
      for (const [key, old] of this.fieldPics) {
        if (this.fieldPics.size <= 6) break;
        this.fieldPics.delete(key);
        if (!this.last?.fields.some((x) => x.key === key)) [old?.texture, old?.glow].forEach((t) => t?.destroy(true));
      }
    }
    return pic;
  }

  /** Moves everyone who walks or turns a little further; whether anyone still does. */
  tick(now: number): boolean {
    // (someone who begins to turn takes a small step first; from then on by the clock, or a slow
    // device would draw the map ten times over for one turn)
    const dt = this.turning ? (now - this.ticked) / 1000 : 1 / 60;
    this.ticked = now;
    this.turning = false;
    let busy = this.effects.tick(now);
    if (busy) {
      // (somebody has just been hit: they look it from now on)
      if (this.effects.changed && this.last) this.update(this.last);
      for (const f of this.tokens.values()) this.pose(f);
    }
    if (this.reach.tick(now)) busy = true;
    for (const f of this.tokens.values()) {
      if (!f.walk && f.a === f.to.a) continue;
      busy = true;
      let look = f.to.a;
      if (f.walk) {
        const w = f.walk;
        // (a held-up frame moves it on only a little: it doesn't jump)
        w.t += Math.min(now - (w.last || now), STRIDE);
        w.last = now;
        const k = Math.min(1, w.t / w.ms);
        // (sets off and stops gently)
        const d = w.length * (k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) ** 2);
        const [p, q] = [pointOn(w, d), pointOn(w, Math.min(w.length, d + 0.3))];
        f.x = p.x;
        f.y = p.y;
        if (k >= 1) f.walk = null;
        else if (w.length > 0.5 && Math.hypot(q.x - p.x, q.y - p.y) > 0.02) look = Math.atan2(q.y - p.y, q.x - p.x);
      }
      // (the shortest way round)
      const turn = Math.atan2(Math.sin(look - f.a), Math.cos(look - f.a));
      // (a token without a picture shows no turn)
      f.a = Math.abs(turn) < 0.01 || !f.lit.turns.length ? look : f.a + turn * (1 - Math.exp(-dt * 11));
      this.turning = true;
      this.pose(f);
    }
    return busy;
  }

  private pose(f: Figure) {
    f.c.position.set(f.x, f.y);
    f.under.position.set(f.x, f.y);
    f.tags.position.set(f.x, f.y);
    // What a blow does to it, or how it lies there.
    const p = this.effects.pose(f.id, !!f.shown.out);
    const [dx, dy] = p ? [p.dx / UNIT / f.shown.span, p.dy / UNIT / f.shown.span] : [0, 0];
    // (the pictures look down when they aren't turned)
    for (const s of f.lit.turns) {
      s.rotation = f.a - Math.PI / 2 + (p?.turn ?? 0);
      s.position.set(dx, dy);
    }
    for (const s of f.lit.flat) s.position.set(dx, dy);
    this.lightToken(f.lit, f.x, f.y);
    const { pic, shadow, width, alpha } = f.lit;
    if (pic) {
      pic.width = pic.height = width * (p?.size ?? 1);
      pic.alpha = alpha * (p?.alpha ?? 1);
      if (p?.fall) pic.tint = tinted(pic.tint, fallenTint(p));
    }
    if (shadow && p) {
      shadow.position.set(shadow.x + dx, shadow.y + dy);
      shadow.alpha *= (1 - 0.5 * p.fall) * p.alpha;
    }
  }

  /** A creature as the effects see it. */
  private standing(f: Figure): Standing {
    const t = f.shown;
    const { pic, width } = f.lit;
    return { id: f.id, x: f.x, y: f.y, a: f.a, span: t.span, w: width * t.span, pic: pic?.texture ?? null, down: !!t.out, bleeds: t.bleeds };
  }

  /** Whether an effect or a walk is playing. */
  get acting(): boolean {
    return this.effects.load.running > 0 || [...this.tokens.values()].some((f) => f.walk);
  }

  /** Who is walking past a point right now (a tap there means them, not the ground). */
  walkerAt(p: Point): string | null {
    for (const [id, f] of this.tokens) if (f.walk && Math.hypot(f.x - p.x, f.y - p.y) < 0.5 * f.c.scale.x) return id;
    return null;
  }

  /**
   * A creature's picture in the light of the hour, as everything on the map (the tint where it
   * stands, lifted near fires and windows), its shadow on the ground falling with the sun.
   */
  private lightToken(lit: Lit, x: number, y: number) {
    const sun = this.sun;
    if (lit.pic) lit.pic.tint = sun ? this.lightAt(x, y) : 0xffffff;
    if (lit.shadow) {
      lit.shadow.position.set(sun ? 0.03 + sun.dx * 0.18 : 0.06, sun ? 0.03 + sun.dy * 0.18 : 0.08);
      lit.shadow.alpha = sun ? Math.min(1, sun.alpha / 0.55) : 1;
    }
  }

  /** The light map's colour at a point (white: no tint), times the hour's grade (brightness, gain). */
  private lightAt(x: number, y: number): number {
    const L = this.lightPixels;
    if (!L || !this.sun) return 0xffffff;
    const i = Math.max(0, Math.min(L.w - 1, Math.floor((x - L.x) * L.px)));
    const j = Math.max(0, Math.min(L.h - 1, Math.floor((y - L.y) * L.px)));
    const k = (j * L.w + i) * 4;
    const [gr, gg, gb] = this.sun.gain;
    // (window and door light is drawn apart, as shapes: added here)
    const b = this.lightSpec ? beamAt(this.lightSpec, x, y) : 0;
    const ch = (v: number, f: number, add: number) => Math.max(0, Math.min(255, Math.round((v + add * b) * f)));
    return (ch(L.data[k], gr, BEAM_COLOUR[0]) << 16) | (ch(L.data[k + 1], gg, BEAM_COLOUR[1]) << 8) | ch(L.data[k + 2], gb, BEAM_COLOUR[2]);
  }

  /** Draws one creature. `under`: its light on the ground, below every creature, so it never washes out a neighbour or a name; `tags`: its name, above all of them. */
  private drawToken(c: Container, under: Container, tags: Container, t: TokenSpec, css: CssProbe): Lit {
    const lit = bare();
    const cls = `g.token.${t.kind}${t.hidden ? '.hidden-token' : ''}${t.selected ? '.selected' : ''}${t.dragging ? '.dragging' : ''}${t.current ? '.current' : ''}${t.out === 'out' ? '.down' : ''}${t.out === 'dying' ? '.dying' : ''}${t.out === 'stable' ? '.stable' : ''}`;
    const whole = css.get(cls);
    // (on the DM's map, a creature the party can't see is faded)
    c.alpha = whole.opacity * (t.editing ? 0.45 : 1) * (t.unseen ? 0.62 : 1) * (t.outOfReach ? 0.62 : 1) * (t.ghost ? 0.5 : 1);
    tags.alpha = c.alpha;
    // No rings: a pale light on the ground under the one picked (or dragged), and a warm glow
    // under the one whose turn it is.
    if (t.chosen) under.addChild(...goldLight(t.chosen, t.chosen));
    if ((t.selected || t.dragging) && !t.inArea) {
      const light = new Sprite(pickGlow());
      light.anchor.set(0.5);
      light.width = light.height = t.current ? 2.5 : 2.2;
      light.blendMode = 'screen';
      under.addChild(light);
    }
    if (t.current) {
      const glow = new Sprite(turnGlow());
      glow.anchor.set(0.5);
      glow.width = glow.height = 2.1;
      glow.blendMode = 'screen';
      under.addChild(glow);
    }
    const tokenColour = css.colour(t.color) ?? { color: 0x888888, alpha: 1 };
    const ring = css.get(`${cls}>circle.token-ring`);
    const gr = g();
    // The outer ring of a creature without a picture (in the owner's colour).
    const ringStroke = tokenColour;
    const ringLoop = [circleLoop(0, 0, 0.47)];
    const f = fillOf(ring);
    if (f) {
      fillLoop(gr, ringLoop[0], S);
      gr.fill(f);
    }
    const strokeRing = () => {
      if (ring.dash) dashLoops(gr, ringLoop, ring.dash, S);
      else solidLoop(gr, ringLoop[0], S);
      gr.stroke({ color: ringStroke.color, alpha: ringStroke.alpha * ring.opacity, width: ring.width * S });
    };
    const pic = t.pic ? this.picture(t.pic) : null;
    // In the area being aimed: a glow along the creature's own outline, in the colour of what
    // strikes it; your own side in blue-white, with a warning mark.
    const struck = !t.inArea ? null : t.inArea === 'ally' ? OWN_SIDE : elementColours(t.inArea).glow;
    if (struck !== null) {
      // (once as colour, so it shows on pale ground too, and once as light)
      for (const blend of pic ? (['normal', 'add'] as const) : (['normal'] as const)) {
        const light = new Sprite(pic ? this.outlineGlow(t.pic!.key, pic) : softGlow());
        light.anchor.set(0.5);
        light.width = light.height = pic ? 1.24 * t.size * GLOW_PAD : 1.9;
        light.tint = struck;
        light.alpha = blend === 'add' ? 0.7 : 0.9;
        light.blendMode = blend;
        under.addChild(light);
        if (pic) lit.turns.push(light);
      }
    }
    if (pic) {
      // A picture stands on the ground: a soft shadow under it (light from the top left), no ring.
      const shadow = new Sprite(contactShadow());
      shadow.anchor.set(0.5);
      shadow.position.set(0.06, 0.08);
      shadow.width = 1.05;
      shadow.height = 0.97;
      c.addChild(shadow);
      const sp = new Sprite(pic);
      sp.anchor.set(0.5);
      sp.width = sp.height = 1.24 * t.size;
      sp.alpha = css.get(`${cls}>g.token-pic`).opacity;
      c.addChild(sp);
      if (struck !== null) {
        // (and its light on the creature itself)
        const on = new Sprite(pic);
        on.anchor.set(0.5);
        on.width = on.height = 1.24;
        on.tint = struck;
        on.alpha = 0.45;
        on.blendMode = 'add';
        c.addChild(on);
        lit.turns.push(on);
      }
      lit.pic = sp;
      lit.width = sp.width;
      lit.alpha = sp.alpha;
      lit.turns.push(sp);
      lit.shadow = shadow;
      // The short name on a small tag.
      const tag = new Container();
      tag.position.set(TAG.x, TAG.y);
      tag.rotation = (t.rotation * Math.PI) / 180;
      tag.alpha = css.get(`${cls}>g.token-tag`).opacity;
      tag.scale.set(t.tag);
      tag.visible = t.tag > 0;
      // (a slip with a strip of the owner's colour)
      const tg = g();
      const half = TAG.half(t.label);
      const ts = css.get('g.token-tag>rect.slip');
      tg.roundRect(-half * S, -0.13 * S, (half * 2) * S, 0.26 * S, 0.04 * S);
      const tf = fillOf(ts);
      if (tf) tg.fill(tf);
      const tst = strokeOf(ts, ts.width);
      if (tst) tg.stroke(tst);
      tg.rect(-half * S, -0.13 * S, 0.05 * S, 0.26 * S).fill(tokenColour);
      tag.addChild(tg);
      tag.addChild(label(t.label, TAG.font, css.get('g.token>g.token-tag>text.token-label')));
      // (struck through: they are out of it)
      if (t.out === 'out') tag.addChild(g().moveTo(-half * 0.8 * S, 0.01 * S).lineTo(half * 0.8 * S, -0.01 * S).stroke({ color: 0x5a1c12, width: 0.035 * S, alpha: 0.9 }));
      tags.addChild(tag);
    } else {
      strokeRing();
      const body = css.get(`${cls}>circle.token-body`);
      fillLoop(gr, circleLoop(0, 0, 0.36), S);
      gr.fill({ color: tokenColour.color, alpha: tokenColour.alpha * body.opacity });
      const bst = strokeOf(body, body.width);
      if (bst) gr.stroke(bst);
      if (t.kind === 'monster') {
        const mark = css.get(`${cls}>circle.token-monster-mark`);
        dashLoops(gr, [circleLoop(0, 0, 0.36)], mark.dash ?? [0.06, 0.05], S);
        const st = strokeOf(mark, mark.width);
        if (st) gr.stroke(st);
      }
      const l = label(t.label, 0.3, css.get(`${cls}>text.token-label`));
      l.rotation = (t.rotation * Math.PI) / 180;
      const round = new Container();
      round.addChild(gr, l);
      l.position.set(0, 0.01);
      c.addChild(round);
      lit.flat.push(round);
    }
    const marks = g();
    if (t.unseen) {
      // (DM: a dashed outline where it stands)
      dashLoops(marks, [circleLoop(0, 0, 0.5)], [0.12, 0.08], S);
      marks.stroke({ color: 0xe6ecff, alpha: 0.75, width: 0.04 * S });
    }
    if (t.current && !pic) {
      const look = css.get(`${cls}>circle.turn-ring`);
      dashLoops(marks, [circleLoop(0, 0, 0.58)], look.dash ?? [0.12, 0.08], S);
      const st = strokeOf(look, look.width);
      if (st) marks.stroke(st);
    }
    if (t.out === 'dying') {
      const look = css.get(`${cls}>circle.dying-ring`);
      shape(marks, [circleLoop(0, 0, 0.53)], look, { noFill: true });
    }
    c.addChild(marks);
    const rot = (t.rotation * Math.PI) / 180;
    // What else is said stands under the name tag, however big that is drawn.
    const small = Math.min(1.5, t.tag || 1);
    const below = pic && t.tag ? TAG.y + (TAG.h / 2) * t.tag + 0.13 * small : 0.44;
    if (t.condition) {
      const tag = new Container();
      tag.rotation = rot;
      const inner = new Container();
      inner.position.set(0, below);
      inner.scale.set(small);
      tag.addChild(inner);
      const cl = t.condition.dying ? 'g.condition-tag.dying' : 'g.condition-tag';
      const w = t.condition.text.length * 0.1 + 0.16;
      const box = css.get(`${cl}>rect.slip`);
      const bg = g();
      bg.roundRect((-w / 2) * S, -0.12 * S, w * S, 0.24 * S, 0.04 * S);
      const bf = fillOf(box);
      if (bf) bg.fill(bf);
      const bs = strokeOf(box, box.width);
      if (bs) bg.stroke(bs);
      inner.addChild(bg);
      const look = css.get(`${cl}>text.condition-label`);
      inner.addChild(label(t.condition.text, 0.17, look));
      tags.addChild(tag);
    }
    if (t.bloodied) {
      // Under its name tag (lower when a condition stands there).
      const tag = new Container();
      tag.rotation = rot;
      const inner = new Container();
      const w = t.bloodied.length * 0.092 + 0.14;
      inner.position.set(pic ? 0.18 + w / 2 : 0, below + (t.condition ? 0.26 * small : 0));
      const bg = g();
      bg.roundRect((-w / 2) * S, -0.12 * S, w * S, 0.24 * S, 0.03 * S);
      const look = fillOf(css.get('g.condition-tag.dying>rect.slip'));
      if (look) bg.fill(look);
      inner.addChild(bg, label(t.bloodied, 0.17, css.get('g.condition-tag.dying>text.condition-label')));
      tag.addChild(inner);
      tags.addChild(tag);
    }
    // Small round marks: a number or a fraction, or a line icon.
    const badge = (x: number, y: number, chain: string, r: number, mark: { text: string; size: number } | { icon: IconName; size: number }) => {
      const b = new Container();
      b.position.set(x, y);
      b.rotation = rot;
      const circle = css.get(`${chain}>circle`);
      const bg = g();
      shape(bg, [circleLoop(0, 0, r)], circle);
      b.addChild(bg);
      b.addChild('icon' in mark ? icon(mark.icon, mark.size, css.get(`${chain}>path.map-icon`)) : label(mark.text, mark.size, css.get(`${chain}>text`)));
      c.addChild(b);
    };
    if (t.bloodied === '') badge(-0.42, t.spells > 0 ? 0.1 : -0.25, 'g.hurt-mark', 0.24, { icon: 'drop', size: 0.32 });
    if (t.inArea === 'ally') badge(0, -0.62, 'g.ally-mark', 0.27, { text: '!', size: 0.42 });
    if (t.spells > 0) badge(-0.42, -0.42, 'g.spell-mark', 0.17, t.spells > 1 ? { text: String(t.spells), size: 0.19 } : { icon: 'sparkle', size: 0.24 });
    if (t.cover) badge(0.42, -0.42, `g.cover-mark.cover-${t.cover}`, 0.2, t.cover === 'total' ? { icon: 'close', size: 0.22 } : { text: t.cover === '5' ? '¾' : '½', size: 0.2 });
    if (t.up) badge(-0.42, 0.42, 'g.wall-mark', 0.2, { icon: 'castle', size: 0.26 });
    if (t.unseen) badge(0.42, 0.42, 'g.unseen-mark', 0.2, { icon: 'eyeOff', size: 0.26 });
    if (t.hp) {
      const bar = g();
      const bgLook = css.get('rect.hp-bar-bg');
      const fgLook = css.get('rect.hp-bar');
      bar.roundRect(-0.4 * S, -0.62 * S, 0.8 * S, 0.09 * S, 0.04 * S);
      const bf = fillOf(bgLook);
      if (bf) bar.fill(bf);
      const share = Math.max(0, Math.min(1, t.hp.current / Math.max(1, t.hp.max)));
      if (share > 0) {
        bar.roundRect(-0.4 * S, -0.62 * S, 0.8 * share * S, 0.09 * S, 0.04 * S);
        const ff = fillOf(fgLook);
        if (ff) bar.fill(ff);
      }
      c.addChild(bar);
    }
    if (t.hidden) {
      // (the creature is faded, the DM's mark on it isn't)
      for (const k of c.children) k.alpha *= c.alpha;
      c.alpha = 1;
      const mark = hiddenMark(0, 0, 0.62, css);
      mark.rotation = rot;
      c.addChild(mark);
    }
    return lit;
  }

  /** The light of the hour over the map (null: none). */
  setLight(spec: LightSpec | null) {
    this.light.update(JSON.stringify(spec), (c) => {
      this.lightTexture?.destroy(true);
      this.lightTexture = null;
      this.lightPixels = null;
      this.lightSpec = null;
      this.sun = spec?.sun ?? null;
      if (this.last) this.drawTokens(this.last);
      if (!spec) return;
      const { box } = spec;
      // The hour's tint, lifted where lights fall: one soft picture for the fires and lamps, and
      // the light out of windows and doors as crisp shapes added onto it; the two together
      // multiplied over the map (as one: a filter gathers them; not the passthrough one, whose shader text this Pixi version misreads).
      const map = lightMap(spec);
      if (map) {
        this.lightTexture = new Texture({ source: new ImageSource({ resource: map, scaleMode: 'linear' }) });
        // (read back once, for the creatures standing in it)
        const data = map.getContext('2d')?.getImageData(0, 0, map.width, map.height).data;
        if (data) this.lightPixels = { data, x: box.x, y: box.y, w: map.width, h: map.height, px: map.width / box.w };
        this.lightSpec = spec;
        if (this.last) this.drawTokens(this.last);
        const tint = new Sprite(this.lightTexture);
        tint.position.set(box.x, box.y);
        tint.width = box.w;
        tint.height = box.h;
        const beams = beamMeshes(spec);
        if (beams.length) {
          const lit = new Container();
          lit.addChild(tint);
          for (const m of beams) {
            m.blendMode = 'add';
            lit.addChild(m);
          }
          const gather = new AlphaFilter({ alpha: 1 });
          gather.blendMode = 'multiply';
          lit.filters = [gather];
          c.addChild(lit);
          // Lamplight looks brighter than daylight at night (as the test scene's): once more, screened.
          for (const m of beamMeshes(spec)) {
            m.blendMode = 'screen';
            m.alpha *= 0.25;
            c.addChild(m);
          }
        } else {
          tint.blendMode = 'multiply';
          c.addChild(tint);
        }
      }
      // (soft-light washes are folded into the light map; screen ones go on top)
      for (const wash of spec.wash) {
        if (wash.blend !== 'screen') continue;
        const g = new Graphics().rect(box.x, box.y, box.w, box.h).fill({ color: wash.color, alpha: wash.alpha });
        g.blendMode = 'screen';
        c.addChild(g);
      }
      const tex = spot('light', [
        // (a smooth fall-off: no ring where one slope meets the next)
        [0, 'rgba(255,255,255,1)'],
        [0.12, 'rgba(255,255,255,0.93)'],
        [0.25, 'rgba(255,255,255,0.74)'],
        [0.4, 'rgba(255,255,255,0.48)'],
        [0.55, 'rgba(255,255,255,0.26)'],
        [0.7, 'rgba(255,255,255,0.11)'],
        [0.85, 'rgba(255,255,255,0.03)'],
        [1, 'rgba(255,255,255,0)'],
      ]);
      for (const l of spec.glows) {
        const s = new Sprite(tex);
        s.anchor.set(0.5);
        s.position.set(l.x, l.y);
        s.width = l.rx * 2;
        s.height = l.ry * 2;
        s.rotation = l.a;
        s.tint = l.color;
        s.alpha = l.alpha;
        s.blendMode = l.warms ? 'multiply' : spec.ambient === null ? 'add' : 'screen';
        c.addChild(s);
      }
    });
  }
  private lightTexture: Texture | null = null;
  private lightSpec: LightSpec | null = null;
  private lightPixels: { data: Uint8ClampedArray; x: number; y: number; w: number; h: number; px: number } | null = null;
  private sun: LightSpec['sun'] = null;

  /** The fog picture (null: no fog). */
  setFog(p: FogPicture | null) {
    if (!p) {
      this.fogSprite?.destroy();
      this.fogSprite = null;
      this.fogTexture?.destroy(true);
      this.fogTexture = null;
      return;
    }
    if (!this.fogTexture || this.fogTexture.source.resource !== p.canvas || this.fogTexture.width !== p.canvas.width || this.fogTexture.height !== p.canvas.height) {
      this.fogSprite?.destroy();
      this.fogTexture?.destroy(true);
      this.fogTexture = new Texture({ source: new ImageSource({ resource: p.canvas, scaleMode: 'linear' }) });
      this.fogSprite = new Sprite(this.fogTexture);
      this.fogLayer.addChild(this.fogSprite);
    } else this.fogTexture.source.update();
    this.fogSprite!.position.set(p.x, p.y);
    this.fogSprite!.width = p.w;
    this.fogSprite!.height = p.h;
  }

  destroy() {
    this.effects.destroy();
    for (const t of this.pics.values()) if (t instanceof Texture) t.destroy(true);
    this.world.destroy({ children: true });
  }
}


/** A little hash of an id (so each exit's stones lie the same way on every screen). */
const idRng = (id: string) => {
  let h = 2166136261;
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
};

/**
 * An exit as a thing on the map: stairs going down into the dark (or up), a cave's black mouth
 * in a ring of rocks, with a faint warm glow round it so it's found.
 */
function exitObject(kind: string, x: number, y: number, id: string): Container {
  const c = new Container();
  c.position.set(x, y);
  const glow = new Sprite(
    spot('exit-glow', [
      [0, 'rgba(255,214,150,0.5)'],
      [0.5, 'rgba(255,200,120,0.2)'],
      [1, 'rgba(255,190,110,0)'],
    ]),
  );
  glow.anchor.set(0.5);
  glow.width = glow.height = 3.4;
  glow.blendMode = 'screen';
  c.addChild(glow);
  const gr = new Graphics();
  if (kind === 'cave') {
    // A dark mouth, uneven, with rocks round its edge.
    const r = idRng(id);
    const pts: number[] = [];
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const k = 0.85 + r() * 0.3;
      pts.push(Math.cos(a) * 1.05 * k, Math.sin(a) * 0.75 * k);
    }
    gr.poly(pts).fill({ color: 0x3b3229 }).stroke({ color: 0x1c1610, width: 0.06 });
    const inner = pts.map((v) => v * 0.72);
    gr.poly(inner).fill({ color: 0x0b0907 });
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + r() * 0.3;
      const rr = 0.16 + r() * 0.12;
      gr.circle(Math.cos(a) * 1.05, Math.sin(a) * 0.78, rr).fill({ color: 0x6f665b }).stroke({ color: 0x2a231c, width: 0.04 });
    }
  } else if (kind === 'deeper' || kind === 'up') {
    // Stairs in a stone frame: down into the dark, or up into the light.
    const down = kind === 'deeper';
    gr.rect(-0.75, -0.95, 1.5, 1.9).fill({ color: 0x5d564c }).stroke({ color: 0x1f1a14, width: 0.07 });
    const steps = 6;
    for (let i = 0; i < steps; i++) {
      const t = i / (steps - 1);
      const shade = down ? 0.75 - t * 0.68 : 0.35 + t * 0.45;
      const v = Math.round(255 * shade);
      const colour = (Math.round(v * 0.78) << 16) | (Math.round(v * 0.66) << 8) | Math.round(v * 0.5);
      gr.rect(-0.6, -0.8 + i * 0.27, 1.2, 0.27).fill({ color: colour });
      gr.moveTo(-0.6, -0.8 + i * 0.27).lineTo(0.6, -0.8 + i * 0.27).stroke({ color: 0x1a140e, width: 0.03, alpha: 0.7 });
    }
  } else return c;
  c.addChild(gr);
  return c;
}
