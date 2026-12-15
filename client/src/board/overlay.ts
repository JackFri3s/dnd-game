// What changes during play, drawn with PixiJS over the tiles: ranges, spell areas, traps,
// entrances, the Main Screen's frame, the path of a dragged token, the tokens, names, speech
// bubbles, the fog and the distance tag. Each part is drawn again only when what it shows
// changes (the map's camera only moves the whole layer). Colours come from the stylesheet
// (css.ts), so themes and looks apply.

import { Container, Graphics, ImageSource, Sprite, Text, Texture, type TextStyleOptions } from 'pixi.js';
import type { Point } from '../../../shared/geometry.ts';
import type { CssProbe, Look } from './css.ts';
import { circleLoop, dashLoops, fillLoop, flatten, solidLoop, type Loop } from './shapes.ts';
import type { FogPicture } from './fog.ts';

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
  selected: boolean;
  dragging: boolean;
  hidden: boolean;
  current: boolean;
  out: 'out' | 'dying' | 'stable' | null;
  editing: boolean;
  pic: TokenPic | null;
  inArea: 'ally' | 'foe' | null;
  condition: { text: string; dying: boolean } | null;
  spells: number;
  /** Cover from the attacker (as shared/cover.ts: 2, 5 or 'total'), while aiming. */
  cover: string | null;
  unseen: boolean;
  hp: { current: number; max: number } | null;
}

export interface OverlaySpec {
  /** One screen pixel in map units (line widths that stay the same on screen). */
  px: number;
  highlights: { kind: string; near: string; far: string; local: boolean }[];
  areas: { id: string; d: string; shape: string; fx: string | null; fxAt: number; label: string; at: Point; rot: number }[];
  preview: { d: string; shape: string } | null;
  traps: { id: string; x: number; y: number; r: number; pit: boolean; found: boolean; disarmed: boolean; selected: boolean; label: string | null }[];
  entrances: { id: string; x: number; y: number; icon: string; kind: string; hidden: boolean; selected: boolean; r: number }[];
  encounters: { x: number; y: number; dy: number; text: string }[];
  frame: { x: number; y: number; w: number; h: number } | null;
  path: { squares: string; line: Point[]; over: boolean } | null;
  tokens: TokenSpec[];
  names: { text: string; x: number; y: number; size: number }[];
  bubbles: { id: string; x: number; y: number; lines: string[]; below: boolean; w: number; h: number; fs: number }[];
  labels: { text: string; x: number; y: number; rot: number; size: number }[];
  distance: { text: string; x: number; y: number; over: boolean } | null;
  /** A textured map (some colours differ). */
  tex: boolean;
}

const g = () => {
  const x = new Graphics();
  x.scale.set(1 / S);
  return x;
};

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
  private highlights = new Part();
  private areas = new Part();
  private traps = new Part();
  private entrances = new Part();
  private frame = new Part();
  private path = new Part();
  private tokensLayer = new Container();
  private tokens = new Map<string, { c: Container; key: string }>();
  private names = new Part();
  private bubbles = new Part();
  private labels = new Part();
  private fogLayer = new Container();
  private fogSprite: Sprite | null = null;
  private fogTexture: Texture | null = null;
  private distance = new Part();
  private fx = new Part();
  private pics = new Map<string, Texture | 'loading' | 'failed'>();
  private fxUntil = 0;
  /** Called when something should be drawn again (a token picture arrived, a spell's flare moved on). */
  onChange: () => void = () => {};
  private last: OverlaySpec | null = null;

  constructor(private css: CssProbe) {
    this.world.eventMode = 'none';
    this.world.interactiveChildren = false;
    this.world.addChild(
      this.highlights.c,
      this.areas.c,
      this.fx.c,
      this.traps.c,
      this.entrances.c,
      this.frame.c,
      this.path.c,
      this.tokensLayer,
      this.names.c,
      this.bubbles.c,
      this.labels.c,
      this.fogLayer,
      this.distance.c,
    );
  }

  /** Where the camera is: map units to screen pixels. */
  place(cam: { x: number; y: number; scale: number }, mid: { x: number; y: number }) {
    this.world.scale.set(cam.scale);
    this.world.position.set(mid.x - cam.x * cam.scale, mid.y - cam.y * cam.scale);
  }

  /** The stylesheet changed: everything is drawn again. */
  restyle() {
    for (const p of [this.highlights, this.areas, this.traps, this.entrances, this.frame, this.path, this.names, this.bubbles, this.labels, this.distance, this.fx]) p.clear();
    for (const t of this.tokens.values()) t.key = '';
    if (this.last) this.update(this.last);
  }

  /** Draws what changed. */
  update(spec: OverlaySpec) {
    this.last = spec;
    const css = this.css;
    const px = spec.px;

    this.highlights.update(JSON.stringify([spec.highlights, px]), (c) => {
      for (const h of spec.highlights) {
        const gr = g();
        const chain = `${h.local ? 'g.local-highlight>' : ''}path.highlight.${h.kind}`;
        if (h.far) shape(gr, flatten(h.far), css.get(`${chain}.far`), { width: 1.5 * px });
        shape(gr, flatten(h.near || 'M0,0Z'), css.get(chain), { width: 2 * px, dash: h.local ? [8 * px, 6 * px] : null });
        c.addChild(gr);
      }
    });

    this.areas.update(JSON.stringify([spec.areas.map((a) => [a.id, a.d, a.shape]), spec.preview, px]), (c) => {
      const gr = g();
      for (const a of spec.areas) {
        shape(gr, flatten(a.d), css.get('path.area'), { width: 1.5 * px });
        shape(gr, flatten(a.shape), css.get('path.area-shape'), { width: 1.5 * px, noFill: true });
      }
      if (spec.preview) {
        shape(gr, flatten(spec.preview.d || 'M0,0Z'), css.get('path.area.preview'), { width: 3 * px });
        shape(gr, flatten(spec.preview.shape), css.get('path.area-shape'), { width: 1.5 * px, noFill: true });
      }
      c.addChild(gr);
    });
    this.flares(spec);

    this.traps.update(JSON.stringify(spec.traps), (c) => {
      for (const t of spec.traps) {
        const state = `g.trap.${t.found ? 'found' : 'unfound'}${t.disarmed ? '.disarmed' : ''}${t.selected ? '.selected' : ''}`;
        const ring = css.get(`${state}>circle.${t.pit ? 'trap-pit' : 'trap-area'}`);
        const gr = g();
        shape(gr, [circleLoop(t.x, t.y, Math.max(t.r, 0.45))], ring);
        c.addChild(gr);
        if (!t.pit) {
          const icon = label('⚠', 0.45, css.get(`${state}>text.trap-icon`));
          icon.position.set(t.x, t.y);
          c.addChild(icon);
        }
        if (t.label) {
          const look = css.get(`${state}>text.trap-label`);
          const tl = label(t.label, 0.24, look, { strokeWidth: look.width });
          tl.position.set(t.x, t.y + Math.max(t.r, 0.45) + 0.24);
          c.addChild(tl);
        }
      }
    });

    this.entrances.update(JSON.stringify([spec.entrances, spec.encounters]), (c) => {
      for (const e of spec.entrances) {
        const state = `g.entrance.${e.kind}${e.hidden ? '.hidden' : ''}${e.selected ? '.selected' : ''}`;
        const gr = g();
        const ent = css.get(state);
        const dot = css.get(`${state}>circle.entrance-dot`);
        shape(gr, [circleLoop(e.x, e.y, e.r)], dot, { width: e.r * 0.2, fillAlpha: ent.opacity, strokeAlpha: ent.opacity });
        c.addChild(gr);
        const icon = label(e.icon, e.r * 1.1, css.get(`${state}>text.entrance-icon`));
        icon.alpha = ent.opacity;
        icon.position.set(e.x, e.y + e.r * 0.05);
        c.addChild(icon);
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

    this.path.update(JSON.stringify([spec.path, px]), (c) => {
      const p = spec.path;
      if (!p) return;
      const gr = g();
      const cls = p.over ? 'g.move-path.over' : 'g.move-path';
      shape(gr, flatten(p.squares), css.get(`${cls}>path.move-squares`), { noFill: false, strokeAlpha: 0 });
      if (p.line.length > 1) shape(gr, [{ pts: p.line.flatMap((q) => [q.x, q.y]), closed: false }], css.get(`${cls}>polyline.move-line${p.over ? '.over' : ''}`), { width: 4 * px, noFill: true });
      c.addChild(gr);
    });

    this.drawTokens(spec);

    this.names.update(JSON.stringify(spec.names), (c) => {
      const look = css.get('g.entrance-names>text.entrance-name');
      for (const n of spec.names) {
        const t = label(n.text, n.size, look, { strokeWidth: look.width });
        t.position.set(n.x, n.y);
        c.addChild(t);
      }
    });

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

    this.labels.update(JSON.stringify(spec.labels), (c) => {
      const look = css.get('text.area-label');
      for (const l of spec.labels) {
        const t = label(l.text, l.size, look, { strokeWidth: look.width, anchorY: 0.8 });
        t.position.set(l.x, l.y);
        t.rotation = (l.rot * Math.PI) / 180;
        c.addChild(t);
      }
    });

    this.distance.update(JSON.stringify(spec.distance), (c) => {
      const d = spec.distance;
      if (!d) return;
      const w = d.text.length * 0.15 + 0.5;
      const gr = g();
      gr.roundRect((d.x - w / 2) * S, (d.y - 0.24) * S, w * S, 0.44 * S, 0.22 * S);
      const f = fillOf(css.get(`rect.distance-tag${d.over ? '.over' : ''}`));
      if (f) gr.fill(f);
      c.addChild(gr);
      const t = label(d.text, 0.26, css.get('text.distance-text'));
      t.position.set(d.x, d.y - 0.02);
      c.addChild(t);
    });
  }

  /** A spell just cast flares up in its colour, then fades (about 1.6 s). */
  private flares(spec: OverlaySpec) {
    const now = Date.now();
    const live = spec.areas.filter((a) => a.fx && now - a.fxAt < 1600);
    const step = Math.floor(now / 50);
    this.fx.update(live.length ? JSON.stringify([live.map((a) => a.id), step, spec.px]) : '', (c) => {
      for (const a of live) {
        const t = Math.min(1, (now - a.fxAt) / 1600);
        const fill = t < 0.3 ? 0.85 - t : 0.55 * (1 - (t - 0.3) / 0.7);
        const gr = g();
        shape(gr, flatten(a.d), this.css.get(`path.area-fx.fx-${a.fx}`), { width: 6 * spec.px, fillAlpha: fill / Math.max(0.01, this.css.get(`path.area-fx.fx-${a.fx}`).fill?.alpha ?? 1), strokeAlpha: 1 - t });
        c.addChild(gr);
      }
    });
    if (live.length) {
      this.fxUntil = Math.max(this.fxUntil, ...live.map((a) => a.fxAt + 1600));
      requestAnimationFrame(() => {
        if (this.last && Date.now() < this.fxUntil + 60) {
          this.flares(this.last);
          this.onChange();
        }
      });
    }
  }

  /** A token's picture cut to its circle (made once per picture). */
  private picture(p: TokenPic): Texture | null {
    const have = this.pics.get(p.key);
    if (have instanceof Texture) return have;
    if (have) return null;
    this.pics.set(p.key, 'loading');
    const img = new Image();
    img.src = p.url;
    img
      .decode()
      .then(() => {
        const R = 0.62;
        const px = 192;
        const c = document.createElement('canvas');
        c.width = c.height = Math.round(2 * R * px);
        const ctx = c.getContext('2d')!;
        ctx.beginPath();
        ctx.arc(R * px, R * px, R * px, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(img, p.sx, p.sy, p.sw, p.sh, (p.x + R) * px, (p.y + R) * px, p.w * px, p.h * px);
        this.pics.set(p.key, new Texture({ source: new ImageSource({ resource: c, scaleMode: 'linear' }) }));
        for (const t of this.tokens.values()) t.key = '';
        if (this.last) this.drawTokens(this.last);
        this.onChange();
      })
      .catch(() => this.pics.set(p.key, 'failed'));
    return null;
  }

  private drawTokens(spec: OverlaySpec) {
    const css = this.css;
    const keep = new Set<string>();
    spec.tokens.forEach((t, order) => {
      keep.add(t.id);
      const key = JSON.stringify({ ...t, x: 0, y: 0, order: 0 });
      let have = this.tokens.get(t.id);
      if (!have) {
        have = { c: new Container(), key: '' };
        this.tokens.set(t.id, have);
        this.tokensLayer.addChild(have.c);
      }
      if (this.tokensLayer.getChildIndex(have.c) !== order) this.tokensLayer.setChildIndex(have.c, Math.min(order, this.tokensLayer.children.length - 1));
      have.c.position.set(t.x, t.y);
      have.c.scale.set(t.span);
      if (have.key === key) return;
      have.key = key;
      for (const k of have.c.removeChildren()) k.destroy({ children: true });
      this.drawToken(have.c, t, css);
    });
    for (const [id, have] of this.tokens)
      if (!keep.has(id)) {
        have.c.destroy({ children: true });
        this.tokens.delete(id);
      }
  }

  private drawToken(c: Container, t: TokenSpec, css: CssProbe) {
    const cls = `g.token.${t.kind}${t.hidden ? '.hidden-token' : ''}${t.selected ? '.selected' : ''}${t.dragging ? '.dragging' : ''}${t.current ? '.current' : ''}${t.out === 'out' ? '.down' : ''}${t.out === 'dying' ? '.dying' : ''}${t.out === 'stable' ? '.stable' : ''}`;
    const whole = css.get(cls);
    c.alpha = whole.opacity * (t.editing ? 0.45 : 1);
    const tokenColour = css.colour(t.color) ?? { color: 0x888888, alpha: 1 };
    const ring = css.get(`${cls}>circle.token-ring`);
    const gr = g();
    // The outer ring (in the owner's colour, or the selection's).
    const ringStroke = t.selected && ring.stroke ? ring.stroke : tokenColour;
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
    if (pic) {
      strokeRing();
      c.addChild(gr);
      const sp = new Sprite(pic);
      sp.anchor.set(0.5);
      sp.width = sp.height = 1.24;
      sp.alpha = css.get(`${cls}>g.token-pic`).opacity;
      c.addChild(sp);
      const top = g();
      solidLoop(top, ringLoop[0], S);
      top.stroke({ color: ringStroke.color, alpha: ringStroke.alpha, width: ring.width * S });
      c.addChild(top);
      // The short name on a small tag.
      const tag = new Container();
      tag.position.set(0.34, 0.3);
      tag.rotation = (t.rotation * Math.PI) / 180;
      tag.alpha = css.get(`${cls}>g.token-tag`).opacity;
      const tg = g();
      fillLoop(tg, circleLoop(0, 0, 0.16), S);
      tg.fill(tokenColour);
      const ts = css.get('g.token-tag>circle');
      const tst = strokeOf(ts, ts.width);
      if (tst) tg.stroke(tst);
      tag.addChild(tg);
      tag.addChild(label(t.label, 0.17, css.get('g.token>g.token-tag>text.token-label')));
      c.addChild(tag);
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
      c.addChild(gr);
      const l = label(t.label, 0.3, css.get(`${cls}>text.token-label`));
      l.rotation = (t.rotation * Math.PI) / 180;
      l.position.set(0, 0.01);
      c.addChild(l);
    }
    const marks = g();
    if (t.current) {
      const look = css.get(`${cls}>circle.turn-ring`);
      dashLoops(marks, [circleLoop(0, 0, 0.58)], look.dash ?? [0.12, 0.08], S);
      const st = strokeOf(look, look.width);
      if (st) marks.stroke(st);
    }
    if (t.inArea) {
      const look = css.get(`circle.in-area-ring${t.inArea === 'ally' ? '.ally' : ''}`);
      shape(marks, [circleLoop(0, 0, 0.64)], look, { noFill: true });
    }
    if (t.out === 'out') {
      const look = css.get(`${cls}>path.down-cross`);
      marks.moveTo(-0.25 * S, -0.25 * S).lineTo(0.25 * S, 0.25 * S).moveTo(0.25 * S, -0.25 * S).lineTo(-0.25 * S, 0.25 * S);
      const st = strokeOf(look, look.width);
      if (st) marks.stroke(st);
    }
    if (t.out === 'dying') {
      const look = css.get(`${cls}>circle.dying-ring`);
      shape(marks, [circleLoop(0, 0, 0.53)], look, { noFill: true });
    }
    c.addChild(marks);
    const rot = (t.rotation * Math.PI) / 180;
    if (t.condition) {
      const tag = new Container();
      tag.rotation = rot;
      const inner = new Container();
      inner.position.set(0, 0.44);
      tag.addChild(inner);
      const cl = t.condition.dying ? 'g.condition-tag.dying' : 'g.condition-tag';
      const w = t.condition.text.length * 0.1 + 0.16;
      const box = css.get(`${cl}>rect`);
      const bg = g();
      bg.roundRect((-w / 2) * S, -0.12 * S, w * S, 0.24 * S, 0.12 * S);
      const bf = fillOf(box);
      if (bf) bg.fill(bf);
      const bs = strokeOf(box, box.width);
      if (bs) bg.stroke(bs);
      inner.addChild(bg);
      const look = css.get(`${cl}>text.condition-label`);
      inner.addChild(label(t.condition.text, 0.17, look));
      c.addChild(tag);
    }
    const badge = (x: number, y: number, chain: string, r: number, text: string, size: number) => {
      const b = new Container();
      b.position.set(x, y);
      b.rotation = rot;
      const circle = css.get(`${chain}>circle`);
      const bg = g();
      shape(bg, [circleLoop(0, 0, r)], circle);
      b.addChild(bg);
      b.addChild(label(text, size, css.get(`${chain}>text`)));
      c.addChild(b);
    };
    if (t.spells > 0) badge(-0.42, -0.42, 'g.spell-mark', 0.17, t.spells > 1 ? `✦${t.spells}` : '✦', 0.19);
    if (t.cover) badge(0.42, -0.42, `g.cover-mark.cover-${t.cover}`, 0.2, t.cover === 'total' ? '✕' : t.cover === '5' ? '¾' : '½', 0.2);
    if (t.unseen) badge(0.42, 0.42, 'g.unseen-mark', 0.2, '⊘', 0.22);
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
  }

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
    for (const t of this.pics.values()) if (t instanceof Texture) t.destroy(true);
    this.world.destroy({ children: true });
  }
}

