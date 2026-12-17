// A coarse map of what's already used in a village (one cell per square), so the generator can
// check quickly whether a spot is free: 0 free, 1 road, 2 building, 3 water, 4 square, 5 field,
// 6 rock, 7 yard.

import type { Point } from '../geometry.ts';
import { distToSegment, pointInPoly } from '../shapes.ts';

/** A coarse map of what's already used, for placing things quickly. */
export class Occupancy {
  readonly cells: Uint8Array;
  private readonly cw: number;
  private readonly ch: number;
  constructor(w: number, h: number) {
    this.cw = Math.ceil(w);
    this.ch = Math.ceil(h);
    this.cells = new Uint8Array(this.cw * this.ch);
  }
  get(x: number, y: number) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (ix < 0 || iy < 0 || ix >= this.cw || iy >= this.ch) return 255;
    return this.cells[iy * this.cw + ix];
  }
  private set(ix: number, iy: number, v: number) {
    if (ix < 0 || iy < 0 || ix >= this.cw || iy >= this.ch) return;
    this.cells[iy * this.cw + ix] = v;
  }
  markPoly(poly: Point[], v: number, margin = 0) {
    const xs = poly.map((p) => p.x);
    const ys = poly.map((p) => p.y);
    for (let y = Math.floor(Math.min(...ys) - margin); y <= Math.max(...ys) + margin; y++)
      for (let x = Math.floor(Math.min(...xs) - margin); x <= Math.max(...xs) + margin; x++) {
        const c = { x: x + 0.5, y: y + 0.5 };
        if (pointInPoly(c, poly) || (margin > 0 && poly.some((p, i) => distToSegment(c, p, poly[(i + 1) % poly.length]) < margin))) this.set(x, y, v);
      }
  }
  markLine(pts: Point[], radius: number, v: number) {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      for (let y = Math.floor(Math.min(a.y, b.y) - radius); y <= Math.max(a.y, b.y) + radius; y++)
        for (let x = Math.floor(Math.min(a.x, b.x) - radius); x <= Math.max(a.x, b.x) + radius; x++) {
          if (distToSegment({ x: x + 0.5, y: y + 0.5 }, a, b) < radius) this.set(x, y, v);
        }
    }
  }
  free(pts: Point[]) {
    return pts.every((p) => this.get(p.x, p.y) === 0);
  }
}
