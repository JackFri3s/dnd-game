// Small geometry helpers for the PixiJS layers: SVG path data flattened into point lists, and
// dashed lines (PixiJS draws no dashes of its own).

import type { Graphics } from 'pixi.js';

export interface Loop {
  pts: number[];
  closed: boolean;
}

const NUM = /-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;

/** Path data (M, L, H, V, A, Z, absolute or relative) as point lists; arcs become short lines. */
export function flatten(d: string, arcStep = 0.15): Loop[] {
  const loops: Loop[] = [];
  let cur: Loop | null = null;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  const re = /([MLHVAZmlhvaz])([^MLHVAZmlhvaz]*)/g;
  let r: RegExpExecArray | null;
  const to = (x: number, y: number) => {
    if (!cur) {
      cur = { pts: [cx, cy], closed: false };
      loops.push(cur);
    }
    cur.pts.push(x, y);
    cx = x;
    cy = y;
  };
  while ((r = re.exec(d))) {
    const c = r[1];
    const n = (r[2].match(NUM) ?? []).map(Number);
    const rel = c === c.toLowerCase();
    switch (c.toUpperCase()) {
      case 'M':
        for (let i = 0; i + 1 < n.length; i += 2) {
          const x = rel ? cx + n[i] : n[i];
          const y = rel ? cy + n[i + 1] : n[i + 1];
          if (i === 0) {
            cur = { pts: [x, y], closed: false };
            loops.push(cur);
            cx = sx = x;
            cy = sy = y;
          } else to(x, y);
        }
        break;
      case 'L':
        for (let i = 0; i + 1 < n.length; i += 2) to(rel ? cx + n[i] : n[i], rel ? cy + n[i + 1] : n[i + 1]);
        break;
      case 'H':
        for (const v of n) to(rel ? cx + v : v, cy);
        break;
      case 'V':
        for (const v of n) to(cx, rel ? cy + v : v);
        break;
      case 'A':
        for (let i = 0; i + 6 < n.length; i += 7) {
          const x = rel ? cx + n[i + 5] : n[i + 5];
          const y = rel ? cy + n[i + 6] : n[i + 6];
          for (const p of arcPoints(cx, cy, n[i], n[i + 1], n[i + 3], n[i + 4], x, y, arcStep)) to(p[0], p[1]);
          to(x, y);
        }
        break;
      case 'Z':
        if (cur) cur.closed = true;
        cx = sx;
        cy = sy;
        cur = null;
        break;
    }
  }
  return loops.filter((l) => l.pts.length >= 4);
}

/** Points along an SVG arc (circles only: rx = ry), not counting the ends. */
function arcPoints(x1: number, y1: number, rx: number, ry: number, large: number, sweep: number, x2: number, y2: number, step: number): [number, number][] {
  const r0 = Math.max(Math.abs(rx), Math.abs(ry));
  const dx = (x2 - x1) / 2;
  const dy = (y2 - y1) / 2;
  const d2 = dx * dx + dy * dy;
  if (d2 === 0 || r0 === 0) return [];
  const r = Math.max(r0, Math.sqrt(d2));
  const h = Math.sqrt(Math.max(0, r * r - d2));
  const sign = large === sweep ? -1 : 1;
  const len = Math.sqrt(d2);
  const ccx = (x1 + x2) / 2 + (sign * h * -dy) / len;
  const ccy = (y1 + y2) / 2 + (sign * h * dx) / len;
  const a1 = Math.atan2(y1 - ccy, x1 - ccx);
  let a2 = Math.atan2(y2 - ccy, x2 - ccx);
  if (sweep && a2 < a1) a2 += Math.PI * 2;
  if (!sweep && a2 > a1) a2 -= Math.PI * 2;
  const total = a2 - a1;
  const segs = Math.max(4, Math.ceil(Math.abs(total * r) / step));
  const out: [number, number][] = [];
  for (let k = 1; k < segs; k++) {
    const a = a1 + (total * k) / segs;
    out.push([ccx + Math.cos(a) * r, ccy + Math.sin(a) * r]);
  }
  return out;
}

/** A circle as a closed point list. */
export function circleLoop(x: number, y: number, r: number, segs = Math.max(24, Math.min(160, Math.ceil(r * 40)))): Loop {
  const pts: number[] = [];
  for (let k = 0; k < segs; k++) {
    const a = (k / segs) * Math.PI * 2;
    pts.push(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  return { pts, closed: true };
}

/** Moves along loops putting dashes (on, off, on, off… lengths) into `g` as lines (stroke after). */
export function dashLoops(g: Graphics, loops: Loop[], dash: number[], k = 1) {
  const pattern = dash.length % 2 ? [...dash, ...dash] : dash;
  const total = pattern.reduce((a, b) => a + b, 0);
  if (total <= 0) {
    for (const l of loops) solidLoop(g, l, k);
    return;
  }
  for (const l of loops) {
    const p = l.pts;
    const n = p.length / 2;
    const segs = l.closed ? n : n - 1;
    let idx = 0;
    let left = pattern[0];
    let on = true;
    let pen = false;
    for (let s = 0; s < segs; s++) {
      const ax = p[s * 2];
      const ay = p[s * 2 + 1];
      const bx = p[((s + 1) % n) * 2];
      const by = p[((s + 1) % n) * 2 + 1];
      const len = Math.hypot(bx - ax, by - ay);
      let t = 0;
      while (t < len) {
        const take = Math.min(left, len - t);
        const x0 = ax + ((bx - ax) * t) / len;
        const y0 = ay + ((by - ay) * t) / len;
        const x1 = ax + ((bx - ax) * (t + take)) / len;
        const y1 = ay + ((by - ay) * (t + take)) / len;
        if (on) {
          if (!pen) g.moveTo(x0 * k, y0 * k);
          g.lineTo(x1 * k, y1 * k);
          pen = true;
        }
        t += take;
        left -= take;
        if (left <= 1e-9) {
          idx = (idx + 1) % pattern.length;
          left = pattern[idx];
          on = !on;
          pen = false;
        }
      }
    }
  }
}

/** A loop as one line (closed loops end where they began). */
export function solidLoop(g: Graphics, l: Loop, k = 1) {
  const p = l.pts;
  g.moveTo(p[0] * k, p[1] * k);
  for (let i = 2; i < p.length; i += 2) g.lineTo(p[i] * k, p[i + 1] * k);
  if (l.closed) g.closePath();
}

/** A loop as a filled polygon. */
export function fillLoop(g: Graphics, l: Loop, k = 1) {
  g.poly(k === 1 ? l.pts : l.pts.map((v) => v * k), true);
}
