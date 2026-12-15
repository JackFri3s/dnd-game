// Shadows of the hour, baked once per map and time of day into one soft picture that goes into
// the map's tiles (over the ground, under the trees and roofs): each building, tree, rock, wall
// and tower is pushed along the sun's direction by its height, all into one layer (so where two
// overlap it isn't darker), softened, see-through, and dappled under the trees' crowns.

import type { Feature, Place } from '../../../shared/places.ts';
import { makeRng } from '../../../shared/random.ts';
import { rect } from '../../../shared/shapes.ts';
import type { Hour } from './light.ts';

type Building = Extract<Feature, { t: 'building' }>;
type Pt = { x: number; y: number };

/** Pixels a map unit (soft edges come from stretching it smoothly); at most 2048 across. */
const PX = 6;

/** Heights in map units (5 ft): eaves and ridges of buildings, crowns of trees, walls. */
const EAVE = 2;
const RIDGE = 3.2;

function hull(points: Pt[]): Pt[] {
  const p = points.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: Pt[] = [];
  const up: Pt[] = [];
  for (const q of p) {
    while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
    lo.push(q);
  }
  for (const q of p.reverse()) {
    while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop();
    up.push(q);
  }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

function poly(ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D, pts: Pt[]) {
  if (!pts.length) return;
  ctx.moveTo(pts[0].x, pts[0].y);
  for (const q of pts.slice(1)) ctx.lineTo(q.x, q.y);
  ctx.closePath();
}

const partsOf = (b: Building) => (b.parts?.length ? b.parts : null);

/** The shadow picture of a place at an hour, as a picture address (null: nothing casts one). */
export async function bakeShadows(place: Place, hour: Hour): Promise<string | null> {
  if (typeof document === 'undefined') return null;
  const { w, h } = place.size;
  const px = Math.min(PX, 2048 / Math.max(w, h));
  const W = Math.ceil(w * px);
  const H = Math.ceil(h * px);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(px, 0, 0, px, 0, 0);
  const sv = { x: hour.shadow.dx, y: hour.shadow.dy };
  const push = (p: Pt, k: number) => ({ x: p.x + sv.x * k, y: p.y + sv.y * k });
  ctx.fillStyle = '#000';
  ctx.strokeStyle = '#000';
  let any = false;

  // Buildings: the footprint swept up to the eaves, and the ridge a little further.
  ctx.beginPath();
  for (const f of place.features) {
    if (f.t !== 'building' || f.ruined) continue;
    const parts = partsOf(f);
    const shapes: Pt[][] = parts ? parts.map((p) => (p.round ? circlePts(p.x, p.y, p.w / 2) : rect(p.x, p.y, p.w, p.h, p.a))) : [f.poly];
    for (const s of shapes) {
      const c0 = s.reduce((a, q) => ({ x: a.x + q.x / s.length, y: a.y + q.y / s.length }), { x: 0, y: 0 });
      // (a hipped roof: its ridge is shorter than the eaves; half way in towards the middle)
      const ridge = s.map((q) => push({ x: c0.x + (q.x - c0.x) * 0.45, y: c0.y + (q.y - c0.y) * 0.45 }, RIDGE));
      poly(ctx, hull([...s, ...s.map((q) => push(q, EAVE)), ...ridge]));
      any = true;
    }
  }
  // Town walls and towers.
  for (const f of place.features) {
    if (f.t === 'tower') {
      const s = circlePts(f.x, f.y, f.r);
      poly(ctx, hull([...s, ...s.map((q) => push(q, 4))]));
      any = true;
    }
    if (f.t === 'rock') {
      poly(ctx, hull([...f.poly, ...f.poly.map((q) => push(q, 0.7))]));
      any = true;
    }
  }
  ctx.fill('nonzero');
  const wall = (pts: Pt[], width: number, height: number) => {
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const n = Math.max(1, Math.ceil((Math.hypot(sv.x, sv.y) * height) / 0.15));
    ctx.beginPath();
    for (let k = 0; k <= n; k++) {
      const t = (height * k) / n;
      pts.forEach((q, i) => (i ? ctx.lineTo(q.x + sv.x * t, q.y + sv.y * t) : ctx.moveTo(q.x + sv.x * t, q.y + sv.y * t)));
    }
    ctx.stroke();
    any = true;
  };
  for (const f of place.features) if (f.t === 'fence') wall(f.pts, f.stone ? 1.2 : 0.15, f.stone ? 3 : 0.6);

  // Trees: their crowns' shadows, high up so further off, with sun coming through the leaves.
  const trees = place.features.filter((f): f is Extract<Feature, { t: 'tree' }> => f.t === 'tree');
  if (trees.length) {
    const crowns = document.createElement('canvas');
    crowns.width = W;
    crowns.height = H;
    const t = crowns.getContext('2d')!;
    t.setTransform(px, 0, 0, px, 0, 0);
    t.fillStyle = '#000';
    t.strokeStyle = '#000';
    t.beginPath();
    for (const f of trees) {
      const ht = 1.6 + f.r * 0.9;
      const at = push(f, ht * 0.85);
      t.moveTo(at.x + f.r, at.y);
      t.ellipse(at.x, at.y, f.r * 0.95, f.r * 0.9, Math.atan2(sv.y, sv.x), 0, Math.PI * 2);
    }
    t.fill();
    t.lineCap = 'round';
    t.beginPath();
    for (const f of trees) {
      const at = push(f, (1.6 + f.r * 0.9) * 0.7);
      t.lineWidth = Math.max(0.15, f.r * 0.12);
      t.moveTo(f.x, f.y);
      t.lineTo(at.x, at.y);
    }
    t.stroke();
    // Sun through the leaves: soft holes.
    const r = makeRng(place.seed ^ 0x5a17);
    t.globalCompositeOperation = 'destination-out';
    for (const f of trees) {
      const at = push(f, (1.6 + f.r * 0.9) * 0.85);
      const n = Math.round(f.r * f.r * 6);
      for (let k = 0; k < n; k++) {
        const a = r() * Math.PI * 2;
        const d = f.r * 0.85 * Math.sqrt(r());
        const rr = 0.05 + Math.pow(r(), 2.2) * 0.3;
        t.globalAlpha = 0.5 + r() * 0.45;
        t.beginPath();
        t.ellipse(at.x + Math.cos(a) * d, at.y + Math.sin(a) * d, rr * 1.2, rr, Math.atan2(sv.y, sv.x), 0, Math.PI * 2);
        t.fill();
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 0.9;
    ctx.drawImage(crowns, 0, 0);
    ctx.globalAlpha = 1;
    any = true;
  }
  if (!any) return null;

  // Coloured by the hour, see-through, and softened.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = hour.shadow.color;
  ctx.fillRect(0, 0, W, H);
  const out = document.createElement('canvas');
  out.width = W;
  out.height = H;
  const o = out.getContext('2d')!;
  if ('filter' in o) o.filter = `blur(${Math.max(0.6, px * 0.08)}px)`;
  o.globalAlpha = hour.shadow.alpha;
  o.drawImage(c, 0, 0);
  const blob = await new Promise<Blob | null>((res) => out.toBlob(res, 'image/png'));
  return blob ? URL.createObjectURL(blob) : null;
}

function circlePts(x: number, y: number, r: number): Pt[] {
  const n = 16;
  return Array.from({ length: n }, (_, i) => ({ x: x + Math.cos((i / n) * Math.PI * 2) * r, y: y + Math.sin((i / n) * Math.PI * 2) * r }));
}
