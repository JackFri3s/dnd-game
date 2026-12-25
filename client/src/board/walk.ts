// Reads the map's drawing (the SVG made by PlaceLayer and the board, rendered hidden on the page)
// into a display list for the tile painter (ops.ts). The drawing code and the stylesheet stay
// the one place the map's look is decided: every colour, width and dash comes from the browser's
// own computed style, so themes and looks apply as they do anywhere else.
//
// Styles are read once per kind of element (same tag, classes, inline style and ancestors), so a
// big town with thousands of shapes asks the browser only a few hundred times. What was read of
// each element is kept until the page changes something in it, so opening a door reads only the doors.

import type { CoatRef } from './coat.ts';
import { ID, mul, type Clip, type Gradient, type ImageRes, type M, type Op, type Paint, type Pattern, type Stroke } from './ops.ts';

interface Style {
  shown: boolean;
  visible: boolean;
  fill: string | null;
  fillUrl: string | null;
  fillOpacity: number;
  stroke: string | null;
  strokeUrl: string | null;
  strokeOpacity: number;
  strokeWidth: number;
  opacity: number;
  cap: CanvasLineCap;
  join: CanvasLineJoin;
  miter: number;
  dash: number[] | null;
  dashOffset: number;
  rule: CanvasFillRule;
  blend: GlobalCompositeOperation;
  strokeFirst: boolean;
  family: string;
  weight: string;
  fontStyle: string;
  size: number;
  anchor: CanvasTextAlign;
  spacing: number;
}

export interface Walked {
  ops: Op[];
  patterns: Pattern[];
  images: ImageRes[];
}

const SKIP = new Set(['defs', 'clipPath', 'mask', 'pattern', 'symbol', 'title', 'desc', 'style', 'linearGradient', 'radialGradient', 'filter', 'metadata', 'script', 'foreignObject']);
/** Things others point at (by id): when one changes, everything is read again. */
const SHARED = 'defs, clipPath, mask, pattern, symbol, linearGradient, radialGradient, filter';
const ATTRS = ['class', 'style', 'fill', 'stroke', 'stroke-width', 'opacity', 'fill-opacity', 'stroke-opacity', 'font-size', 'stroke-dasharray', 'display'];

const num = (v: string | null, d = 0) => {
  if (v === null || v === '') return d;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : d;
};
const urlId = (v: string | null) => {
  const m = v && /url\(\s*["']?#([^"')]+)["']?\s*\)/.exec(v);
  return m ? m[1] : null;
};
const colour = (v: string) => (!v || v === 'none' || v === 'transparent' || v.startsWith('url') ? null : v);

const BLENDS: Record<string, GlobalCompositeOperation> = { multiply: 'multiply', screen: 'screen', overlay: 'overlay', darken: 'darken', lighten: 'lighten', 'soft-light': 'soft-light', 'hard-light': 'hard-light', 'color-burn': 'color-burn', 'color-dodge': 'color-dodge', plus: 'lighter', 'plus-lighter': 'lighter' };

/** Parses an SVG transform attribute (translate, rotate, scale, matrix, skewX/Y). */
function parseTransform(t: string | null): M {
  if (!t) return ID;
  let m: M = ID;
  const re = /(matrix|translate|rotate|scale|skewX|skewY)\s*\(([^)]*)\)/g;
  let r: RegExpExecArray | null;
  while ((r = re.exec(t))) {
    const n = (r[2].match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number);
    let k: M = ID;
    switch (r[1]) {
      case 'matrix':
        if (n.length === 6) k = n as M;
        break;
      case 'translate':
        k = [1, 0, 0, 1, n[0] ?? 0, n[1] ?? 0];
        break;
      case 'scale':
        k = [n[0] ?? 1, 0, 0, n[1] ?? n[0] ?? 1, 0, 0];
        break;
      case 'rotate': {
        const a = ((n[0] ?? 0) * Math.PI) / 180;
        const c = Math.cos(a);
        const s = Math.sin(a);
        k = [c, s, -s, c, 0, 0];
        if (n.length >= 3) k = mul(mul([1, 0, 0, 1, n[1], n[2]], k), [1, 0, 0, 1, -n[1], -n[2]]);
        break;
      }
      case 'skewX':
        k = [1, 0, Math.tan(((n[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
        break;
      case 'skewY':
        k = [1, Math.tan(((n[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
        break;
    }
    m = mul(m, k);
  }
  return m;
}

/** A basic shape as path data (rect, circle, ellipse, line, polyline, polygon, path). */
function shapePath(el: Element): string | null {
  const a = (n: string) => num(el.getAttribute(n));
  switch (el.tagName) {
    case 'path':
      return el.getAttribute('d');
    case 'rect': {
      const x = a('x');
      const y = a('y');
      const w = a('width');
      const h = a('height');
      if (w <= 0 || h <= 0) return null;
      let rx = el.hasAttribute('rx') ? a('rx') : el.hasAttribute('ry') ? a('ry') : 0;
      let ry = el.hasAttribute('ry') ? a('ry') : rx;
      rx = Math.min(rx, w / 2);
      ry = Math.min(ry, h / 2);
      if (rx <= 0 || ry <= 0) return `M${x},${y}H${x + w}V${y + h}H${x}Z`;
      return `M${x + rx},${y}H${x + w - rx}A${rx},${ry} 0 0 1 ${x + w},${y + ry}V${y + h - ry}A${rx},${ry} 0 0 1 ${x + w - rx},${y + h}H${x + rx}A${rx},${ry} 0 0 1 ${x},${y + h - ry}V${y + ry}A${rx},${ry} 0 0 1 ${x + rx},${y}Z`;
    }
    case 'circle':
    case 'ellipse': {
      const cx = a('cx');
      const cy = a('cy');
      const rx = el.tagName === 'circle' ? a('r') : a('rx');
      const ry = el.tagName === 'circle' ? rx : a('ry');
      if (rx <= 0 || ry <= 0) return null;
      return `M${cx - rx},${cy}A${rx},${ry} 0 1 0 ${cx + rx},${cy}A${rx},${ry} 0 1 0 ${cx - rx},${cy}Z`;
    }
    case 'line':
      return `M${a('x1')},${a('y1')}L${a('x2')},${a('y2')}`;
    case 'polyline':
    case 'polygon': {
      const n = (el.getAttribute('points') ?? '').match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi);
      if (!n || n.length < 4) return null;
      let d = `M${n[0]},${n[1]}`;
      for (let i = 2; i + 1 < n.length; i += 2) d += `L${n[i]},${n[i + 1]}`;
      return el.tagName === 'polygon' ? d + 'Z' : d;
    }
  }
  return null;
}

/**
 * Reads drawings into display lists. One walker per screen: it keeps what it learnt about the
 * stylesheet (call `forget` when the theme or look changes).
 */
export class SvgWalker {
  private styles = new Map<string, Style>();
  private sigs = new WeakMap<Element, string>();
  private images: ImageRes[] = [];
  private imageIds = new Map<string, number>();
  private patterns: Pattern[] = [];
  private patternIds = new Map<string, number>();
  private patternNow = new Map<Element, number>();
  private stale = false;
  private doc: Document | null = null;
  /** What each element gave last time, until something in it changes (see `note`). */
  private kept = new WeakMap<Element, Op[]>();
  /** Elements whose own look changed: everything inside is read again. */
  private restyled = new Set<Element>();
  private watch: MutationObserver | null = null;
  private root: Element | null = null;
  private rootSig = '';
  /** Reading what a pattern or `use` points at (read afresh for each use, so not kept). */
  private pointed = false;

  /** The stylesheet changed (theme, look): read every style again. */
  forget() {
    this.styles.clear();
    this.sigs = new WeakMap();
    this.kept = new WeakMap();
    this.stale = true;
  }

  /** Another map: its pictures are counted from the start (the painter lets the last map's go). */
  anew() {
    this.images = [];
    this.imageIds.clear();
    this.kept = new WeakMap();
    this.stale = true;
  }

  stop() {
    this.watch?.disconnect();
    this.watch = null;
    this.root = null;
  }

  /** Watches the drawing (and what lies beside it: the art's pictures it points at). */
  private follow(root: Element) {
    if (this.root === root) return;
    this.stop();
    this.root = root;
    this.kept = new WeakMap();
    this.watch = new MutationObserver((r) => this.note(r));
    this.watch.observe(root.parentElement ?? root, { subtree: true, childList: true, attributes: true, characterData: true });
  }

  /** Forgets what was read of the elements these changes touch. */
  private note(changes: MutationRecord[]) {
    const root = this.root;
    const shared = (n: Node) => n instanceof Element && (n.matches(SHARED) || !!n.querySelector(SHARED));
    for (const c of changes) {
      const el = c.target instanceof Element ? c.target : c.target.parentElement;
      if (!el || !root?.contains(el) || el.closest(SHARED) || [...c.addedNodes, ...c.removedNodes].some(shared)) {
        this.kept = new WeakMap();
        this.restyled.clear();
        continue;
      }
      if (c.type === 'attributes') this.restyled.add(el);
      for (let e: Element | null = el; e && e !== root; e = e.parentElement) this.kept.delete(e);
    }
  }

  /**
   * Reads `root`'s children (not `root` itself) into a display list. Pictures and patterns keep
   * their numbers from one reading to the next (new ones are added at the end), so things that
   * didn't change read the same.
   */
  walk(root: Element): Walked {
    if (this.stale) {
      this.patterns = [];
      this.patternIds.clear();
      this.stale = false;
    }
    // (an element's look is read again each time: React may have changed its attributes)
    this.sigs = new WeakMap();
    this.patternNow.clear();
    this.doc = root.ownerDocument;
    this.follow(root);
    this.note(this.watch!.takeRecords());
    // (classes on the page around the drawing count too)
    const around = this.sig(root);
    if (around !== this.rootSig) this.kept = new WeakMap();
    this.rootSig = around;
    const ops: Op[] = [];
    for (const c of root.children) this.element(c, ID, ops);
    this.restyled.clear();
    return { ops, patterns: this.patterns, images: this.images };
  }

  /** What makes an element look as it does: its own attributes and its ancestors'. */
  private sig(el: Element): string {
    let s = this.sigs.get(el);
    if (s !== undefined) return s;
    const parent = el.parentElement;
    s = `${parent ? this.sig(parent) : ''}>${el.tagName}`;
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (v !== null) s += `|${a}=${v}`;
    }
    // (long chains get a short name: deep drawings would otherwise make long keys)
    if (s.length > 200) s = `#${hash(s)}`;
    this.sigs.set(el, s);
    return s;
  }

  private style(el: Element): Style {
    const key = this.sig(el);
    let st = this.styles.get(key);
    if (st) return st;
    const c = getComputedStyle(el);
    const fill = c.fill;
    const stroke = c.stroke;
    const dash = c.strokeDasharray;
    const dashes = dash && dash !== 'none' ? dash.split(/[\s,]+/).map((v) => parseFloat(v)).filter((v) => Number.isFinite(v)) : null;
    st = {
      shown: c.display !== 'none',
      visible: c.visibility !== 'hidden' && c.visibility !== 'collapse',
      fill: colour(fill),
      fillUrl: urlId(fill),
      fillOpacity: num(c.fillOpacity, 1),
      stroke: colour(stroke),
      strokeUrl: urlId(stroke),
      strokeOpacity: num(c.strokeOpacity, 1),
      strokeWidth: num(c.strokeWidth, 1),
      opacity: num(c.opacity, 1),
      cap: (c.strokeLinecap as CanvasLineCap) || 'butt',
      join: (c.strokeLinejoin as CanvasLineJoin) || 'miter',
      miter: num(c.strokeMiterlimit, 4),
      dash: dashes && dashes.length && dashes.some((v) => v > 0) ? (dashes.length % 2 ? [...dashes, ...dashes] : dashes) : null,
      dashOffset: num(c.strokeDashoffset),
      rule: c.fillRule === 'evenodd' ? 'evenodd' : 'nonzero',
      blend: BLENDS[c.mixBlendMode] ?? 'source-over',
      strokeFirst: (c.paintOrder || '').trim().startsWith('stroke'),
      family: c.fontFamily || 'sans-serif',
      weight: c.fontWeight || '400',
      fontStyle: c.fontStyle || 'normal',
      size: num(c.fontSize, 16),
      anchor: c.textAnchor === 'middle' ? 'center' : c.textAnchor === 'end' ? 'right' : 'left',
      spacing: c.letterSpacing === 'normal' ? 0 : num(c.letterSpacing),
    };
    this.styles.set(key, st);
    return st;
  }

  private byId(id: string): Element | null {
    return this.doc?.getElementById(id) ?? null;
  }

  private image(src: string, luminance: boolean, w: number, h: number, coat?: CoatRef): number {
    const key = `${luminance ? 'L' : ''}${coat ?? ''}${src}`;
    let n = this.imageIds.get(key);
    if (n === undefined) {
      n = this.images.length;
      this.images.push({ src, luminance, w, h, ...(coat ? { coat } : {}) });
      this.imageIds.set(key, n);
    }
    return n;
  }

  /** A fill or stroke: a colour, or a pattern or gradient it points at. */
  private paint(plain: string | null, url: string | null, box: { x: number; y: number; w: number; h: number } | null): Paint | null {
    if (url) {
      const ref = this.byId(url);
      if (ref?.tagName === 'pattern') return { pat: this.pattern(ref) };
      if (ref && (ref.tagName === 'radialGradient' || ref.tagName === 'linearGradient')) return box ? { grad: gradientOf(ref, box) } : null;
      return null;
    }
    return plain;
  }

  private pattern(el: Element): number {
    const known = this.patternNow.get(el);
    if (known !== undefined) return known;
    const w = num(el.getAttribute('width'));
    const h = num(el.getAttribute('height'));
    const m = parseTransform(el.getAttribute('patternTransform'));
    const p: Pattern = { w, h, m, ops: [], image: null };
    const kids = [...el.children];
    const only = kids.length === 1 ? kids[0] : null;
    if (
      only?.tagName === 'image' &&
      !only.getAttribute('transform') &&
      num(only.getAttribute('x')) === 0 &&
      num(only.getAttribute('y')) === 0 &&
      Math.abs(num(only.getAttribute('width')) - w) < 1e-6 &&
      Math.abs(num(only.getAttribute('height')) - h) < 1e-6
    ) {
      p.image = this.image(hrefOf(only), false, w, h, coatOf(only));
    } else {
      for (const c of kids) this.pointedAt(c, ID, p.ops);
    }
    // (the same pattern keeps its number from one reading to the next)
    const key = JSON.stringify(p);
    let n = this.patternIds.get(key);
    if (n === undefined) {
      n = this.patterns.length;
      this.patterns.push(p);
      this.patternIds.set(key, n);
    }
    this.patternNow.set(el, n);
    return n;
  }

  /** Reads an element into `out`: where nothing changed, as it was read before (`again`: not even then). */
  private element(el: Element, parent: M, out: Op[], again = false) {
    again ||= this.restyled.has(el);
    if (this.pointed) return this.read(el, parent, out, again);
    let ops = again ? undefined : this.kept.get(el);
    if (!ops) {
      ops = [];
      this.read(el, parent, ops, again);
      this.kept.set(el, ops);
    }
    for (const op of ops) out.push(op);
  }

  private pointedAt(el: Element, m: M, out: Op[]) {
    const was = this.pointed;
    this.pointed = true;
    this.element(el, m, out);
    this.pointed = was;
  }

  private read(el: Element, parent: M, out: Op[], again: boolean) {
    const tag = el.tagName;
    if (SKIP.has(tag)) return;
    const st = this.style(el);
    if (!st.shown) return;
    let m = parent;
    const t = el.getAttribute('transform');
    if (t) m = mul(parent, parseTransform(t));
    // Group effects: see-through as a whole, cut to a shape, masked, blended.
    const clipId = urlId(el.getAttribute('clip-path'));
    const maskId = urlId(el.getAttribute('mask'));
    const isGroup = tag === 'g' || tag === 'svg' || tag === 'a';
    const groupAlpha = isGroup ? st.opacity : 1;
    const grouped = clipId || maskId || groupAlpha < 1 || (isGroup && st.blend !== 'source-over');
    let into = out;
    let group: Extract<Op, { k: 'group' }> | null = null;
    if (grouped) {
      group = { k: 'group', alpha: groupAlpha, blend: isGroup ? st.blend : 'source-over', clip: clipId ? this.clip(clipId, m) : null, mask: maskId ? this.mask(maskId, m) : null, ops: [] };
      into = group.ops;
    }
    if (isGroup) {
      for (const c of el.children) this.element(c, m, into, again);
    } else {
      this.leaf(el, st, m, into);
    }
    if (group && group.ops.length && group.clip && !group.mask && group.alpha === 1 && group.blend === 'source-over') {
      // Only cut to a shape: each thing carries the cut (see Op), so big groups stay findable by place.
      for (const o of group.ops) out.push(this.cutTo(group.clip, o));
    } else if (group && group.ops.length) {
      // (one shape in a see-through group is just a see-through shape)
      const one = group.ops.length === 1 && !group.clip && !group.mask && group.blend === 'source-over' ? group.ops[0] : null;
      if (one && (one.k === 'path' || one.k === 'text')) {
        out.push({ ...one, fillAlpha: one.fillAlpha * group.alpha, stroke: one.stroke && { ...one.stroke, alpha: one.stroke.alpha * group.alpha } });
      } else if (one && one.k === 'image') {
        out.push({ ...one, alpha: one.alpha * group.alpha });
      } else out.push(group);
    }
  }

  /** A thing cut to a shape: the very same one as last time for the same thing and shape. */
  private cutTo(clip: Clip, o: Op): Op {
    const was = this.cuts.get(o);
    if (was && was.clip!.d === clip.d && was.clip!.m.every((v, i) => v === clip.m[i])) return was;
    const cut: Op = o.k !== 'group' && !o.clip ? { ...o, clip } : { k: 'group', alpha: 1, blend: 'source-over', clip, mask: null, ops: [o] };
    this.cuts.set(o, cut);
    return cut;
  }
  private cuts = new WeakMap<Op, Op>();

  private clip(id: string, m: M): { d: string; m: M } | null {
    const el = this.byId(id);
    if (!el) return null;
    let d = '';
    for (const c of el.children) {
      const p = shapePath(c);
      if (!p) continue;
      // (a turned shape in a clip: rare; its own transform is applied by hand)
      const t = c.getAttribute('transform');
      d += t ? transformPathData(p, parseTransform(t)) : p;
    }
    return d ? { d, m } : null;
  }

  private mask(id: string, m: M): { img: number; x: number; y: number; w: number; h: number; m: M } | null {
    const el = this.byId(id);
    const im = el?.querySelector('image');
    if (!im) return null;
    const w = num(im.getAttribute('width'));
    const h = num(im.getAttribute('height'));
    return { img: this.image(hrefOf(im), true, w, h), x: num(im.getAttribute('x')), y: num(im.getAttribute('y')), w, h, m: mul(m, parseTransform(im.getAttribute('transform'))) };
  }

  private strokeOf(st: Style, alpha: number, box: { x: number; y: number; w: number; h: number } | null): Stroke | null {
    if (st.strokeWidth <= 0) return null;
    const paint = this.paint(st.stroke, st.strokeUrl, box);
    if (!paint) return null;
    const a = st.strokeOpacity * alpha;
    if (a <= 0) return null;
    return { paint, alpha: a, width: st.strokeWidth, cap: st.cap, join: st.join, miter: st.miter, dash: st.dash, dashOffset: st.dashOffset };
  }

  private leaf(el: Element, st: Style, m: M, out: Op[]) {
    if (!st.visible) return;
    const tag = el.tagName;
    const alpha = st.opacity;
    if (alpha <= 0) return;
    if (tag === 'image') {
      const w = num(el.getAttribute('width'));
      const h = num(el.getAttribute('height'));
      const src = hrefOf(el);
      if (!src || w <= 0 || h <= 0) return;
      out.push({ k: 'image', img: this.image(src, false, w, h), src: null, x: num(el.getAttribute('x')), y: num(el.getAttribute('y')), w, h, m, alpha, blend: st.blend });
      return;
    }
    if (tag === 'use') {
      const ref = this.byId((hrefOf(el) || '').replace(/^#/, ''));
      if (!ref) return;
      const x = num(el.getAttribute('x'));
      const y = num(el.getAttribute('y'));
      const um = x || y ? mul(m, [1, 0, 0, 1, x, y]) : m;
      if (ref.tagName === 'symbol') {
        const vb = (ref.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
        const im = ref.querySelector('image');
        const w = num(el.getAttribute('width'));
        const h = num(el.getAttribute('height'));
        if (!im || vb.length !== 4 || w <= 0 || h <= 0) return;
        const iw = num(im.getAttribute('width'));
        const ih = num(im.getAttribute('height'));
        out.push({ k: 'image', img: this.image(hrefOf(im), false, iw, ih), src: [vb[0], vb[1], vb[2], vb[3]], x: 0, y: 0, w, h, m: um, alpha, blend: st.blend, ...(coatOf(el) ? { coat: coatOf(el) } : {}) });
      } else {
        this.pointedAt(ref, um, out);
      }
      return;
    }
    if (tag === 'text') {
      const text = (el.textContent ?? '').trim();
      if (!text) return;
      const size = st.size;
      const dyRaw = el.getAttribute('dy');
      const dy = dyRaw ? (dyRaw.trim().endsWith('em') ? parseFloat(dyRaw) * size : num(dyRaw)) : 0;
      const box = null;
      const fill = this.paint(st.fill, st.fillUrl, box);
      out.push({
        k: 'text',
        text,
        x: num(el.getAttribute('x')),
        y: num(el.getAttribute('y')) + dy,
        m,
        family: st.family,
        weight: st.weight,
        style: st.fontStyle,
        size,
        align: st.anchor,
        spacing: st.spacing,
        fill,
        fillAlpha: st.fillOpacity * alpha,
        stroke: this.strokeOf(st, alpha, box),
        strokeFirst: st.strokeFirst,
      });
      return;
    }
    const d = shapePath(el);
    if (!d) return;
    // Gradients need the shape's box (only rectangles use them: the paper's vignette).
    const box =
      tag === 'rect' ? { x: num(el.getAttribute('x')), y: num(el.getAttribute('y')), w: num(el.getAttribute('width')), h: num(el.getAttribute('height')) } : null;
    const fill = tag === 'line' ? null : this.paint(st.fill, st.fillUrl, box);
    const stroke = this.strokeOf(st, alpha, box);
    const fillAlpha = st.fillOpacity * alpha;
    if ((!fill || fillAlpha <= 0) && !stroke) return;
    out.push({ k: 'path', d, m, fill: fillAlpha > 0 ? fill : null, fillAlpha, rule: st.rule, stroke, strokeFirst: st.strokeFirst });
  }
}

/** The coat a picture is asked in (`data-coat`, see coat.ts). */
const coatOf = (el: Element) => (el.getAttribute('data-coat') as CoatRef | null) ?? undefined;

function hrefOf(el: Element): string {
  return el.getAttribute('data-src') ?? el.getAttribute('href') ?? el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ?? '';
}

/** A gradient's stops and shape, in the frame of the shape it fills (box: the shape's box). */
function gradientOf(el: Element, box: { x: number; y: number; w: number; h: number }): Gradient {
  const user = el.getAttribute('gradientUnits') === 'userSpaceOnUse';
  const v = (name: string, d: number, along: 'x' | 'y' | 'r') => {
    const raw = el.getAttribute(name);
    let f = raw === null ? d : raw.trim().endsWith('%') ? parseFloat(raw) / 100 : parseFloat(raw);
    if (!Number.isFinite(f)) f = d;
    if (user) return f;
    if (along === 'x') return box.x + f * box.w;
    if (along === 'y') return box.y + f * box.h;
    // (a radius in a box that isn't square: the mean of its sides)
    return f * Math.sqrt((box.w * box.w + box.h * box.h) / 2);
  };
  const stops: [number, string][] = [];
  for (const s of el.querySelectorAll('stop')) {
    const c = getComputedStyle(s);
    const off = s.getAttribute('offset') ?? '0';
    const o = off.trim().endsWith('%') ? parseFloat(off) / 100 : parseFloat(off);
    stops.push([Math.min(1, Math.max(0, o || 0)), withAlpha(c.stopColor, num(c.stopOpacity, 1))]);
  }
  if (el.tagName === 'radialGradient') return { radial: [v('cx', 0.5, 'x'), v('cy', 0.5, 'y'), v('r', 0.5, 'r')], linear: null, stops };
  return { radial: null, linear: [v('x1', 0, 'x'), v('y1', 0, 'y'), v('x2', 1, 'x'), v('y2', 0, 'y')], stops };
}

/** A computed colour ("rgb(…)" or "rgba(…)") with an extra opacity. */
function withAlpha(c: string, a: number): string {
  const m = /rgba?\(([^)]+)\)/.exec(c);
  if (!m) return c;
  const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  return `rgba(${p[0]},${p[1]},${p[2]},${(p[3] ?? 1) * a})`;
}

/** Path data with a transform applied (only for clips: absolute commands M, L, H, V, Z, A with no turn). */
function transformPathData(d: string, m: M): string {
  const t = (x: number, y: number) => `${m[0] * x + m[2] * y + m[4]},${m[1] * x + m[3] * y + m[5]}`;
  const out: string[] = [];
  const re = /([MLHVZA])([^MLHVZA]*)/gi;
  let r: RegExpExecArray | null;
  let cx = 0;
  let cy = 0;
  while ((r = re.exec(d))) {
    const n = (r[2].match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number);
    const c = r[1].toUpperCase();
    if (c === 'M' || c === 'L') {
      for (let i = 0; i + 1 < n.length; i += 2) {
        cx = n[i];
        cy = n[i + 1];
        out.push(`${i === 0 ? c : 'L'}${t(cx, cy)}`);
      }
    } else if (c === 'H') {
      for (const v of n) out.push(`L${t((cx = v), cy)}`);
    } else if (c === 'V') {
      for (const v of n) out.push(`L${t(cx, (cy = v))}`);
    } else if (c === 'Z') out.push('Z');
    else if (c === 'A') {
      for (let i = 0; i + 6 < n.length; i += 7) {
        const s = Math.hypot(m[0], m[1]);
        cx = n[i + 5];
        cy = n[i + 6];
        out.push(`A${n[i] * s},${n[i + 1] * s} 0 ${n[i + 3]} ${n[i + 4]} ${t(cx, cy)}`);
      }
    }
  }
  return out.join('');
}

function hash(s: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 2246822519);
  }
  return `${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}${s.length}`;
}
