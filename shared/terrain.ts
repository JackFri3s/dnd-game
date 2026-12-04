import { areaGeometry, touchesArea, type Point } from './geometry.ts';
import type { Feature, Place } from './places.ts';
import type { Area } from './protocol.ts';

// Difficult terrain: every foot of movement through it costs an extra foot.
// Rubble, mud, wading through a river (not on a bridge), and spells that make the
// ground hard going (Web, Spike Growth, Entangle, Grease…).

const DIFFICULT_SPELLS = /spike growth|web|entangle|grease|plant growth|sleet storm|black tentacles|evard|wall of thorns|difficult|rubble|undergrowth|ice storm/i;

type Test = (p: Point) => boolean;

function distToSeg(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y);
}

function inPoly(p: Point, pts: Point[]) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i];
    const b = pts[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

const cache = new WeakMap<Feature[], { tests: { box: number[]; test: Test }[]; bridges: Test[] }>();
function featureTests(features: Feature[]) {
  let out = cache.get(features);
  if (out) return out;
  const tests: { box: number[]; test: Test }[] = [];
  const bridges: Test[] = [];
  for (const f of features) {
    if (f.t === 'debris') tests.push({ box: [f.x - f.r, f.y - f.r, f.x + f.r, f.y + f.r], test: (p) => Math.hypot(p.x - f.x, p.y - f.y) < f.r });
    else if (f.t === 'puddle' && f.kind === 'mud') {
      const xs = f.poly.map((q) => q.x);
      const ys = f.poly.map((q) => q.y);
      tests.push({ box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], test: (p) => inPoly(p, f.poly) });
    } else if (f.t === 'water') {
      for (let i = 1; i < f.pts.length; i++) {
        const a = f.pts[i - 1];
        const b = f.pts[i];
        const r = f.w / 2;
        tests.push({ box: [Math.min(a.x, b.x) - r, Math.min(a.y, b.y) - r, Math.max(a.x, b.x) + r, Math.max(a.y, b.y) + r], test: (p) => distToSeg(p, a, b) < r });
      }
    } else if (f.t === 'bridge') bridges.push((p) => distToSeg(p, f.a, f.b) < f.w / 2 + 0.2);
  }
  out = { tests, bridges };
  cache.set(features, out);
  return out;
}

/** Areas on the map that make the ground difficult (by the spell's name). */
export const isDifficultArea = (a: Pick<Area, 'label'>) => DIFFICULT_SPELLS.test(a.label);

/** Whether a point is difficult terrain. */
export function difficultAt(place: Pick<Place, 'features'> | null | undefined, areas: Area[] = []): Test {
  const { tests, bridges } = place ? featureTests(place.features) : { tests: [], bridges: [] };
  const shapes = areas.filter(isDifficultArea).map((a) => areaGeometry({ shape: a.shape, sizeFt: a.sizeFt, widthFt: a.widthFt }, a.origin, a.target, a.rangeFt));
  return (p) => {
    if (shapes.some((g) => touchesArea(g, p))) return true;
    if (!tests.some((t) => p.x >= t.box[0] && p.x <= t.box[2] && p.y >= t.box[1] && p.y <= t.box[3] && t.test(p))) return false;
    return !bridges.some((b) => b(p));
  };
}

/** What a straight move costs in feet (difficult terrain counts double). */
export function moveCostFt(place: Pick<Place, 'features'> | null | undefined, areas: Area[], a: Point, b: Point): { feet: number; difficult: boolean } {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.max(1, Math.ceil(len / 0.25));
  const hard = difficultAt(place, areas);
  let rough = 0;
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) / steps;
    if (hard({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })) rough++;
  }
  const roughLen = (rough / steps) * len;
  return { feet: (len + roughLen) * 5, difficult: rough > 0 };
}
