import { squaresOfArea, type Point } from './geometry.ts';
import type { Spot } from './grid.ts';
import type { Feature, Place } from './places.ts';
import type { Area } from './protocol.ts';
import { pointInPoly } from './shapes.ts';

// Difficult terrain: every foot of movement through it costs an extra foot.
// Rubble, mud, deep water, ice and sewage, wading through a river (not on a bridge), and spells that make the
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

const cache = new WeakMap<Feature[], { tests: { box: number[]; test: Test }[]; bridges: Test[] }>();
function featureTests(features: Feature[]) {
  let out = cache.get(features);
  if (out) return out;
  const tests: { box: number[]; test: Test }[] = [];
  const bridges: Test[] = [];
  for (const f of features) {
    if (f.t === 'debris') tests.push({ box: [f.x - f.r, f.y - f.r, f.x + f.r, f.y + f.r], test: (p) => Math.hypot(p.x - f.x, p.y - f.y) < f.r });
    else if (f.t === 'puddle' && (f.kind === 'mud' || f.kind === 'deep' || f.kind === 'ice' || f.kind === 'sewage')) {
      const xs = f.poly.map((q) => q.x);
      const ys = f.poly.map((q) => q.y);
      tests.push({ box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], test: (p) => pointInPoly(p, f.poly) });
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
const isDifficultArea = (a: Pick<Area, 'label'>) => DIFFICULT_SPELLS.test(a.label);

/**
 * Whether a point is difficult terrain. Spell areas count by their squares (`tokens`: who
 * is on the map, for the size of the caster of an area around it).
 */
export function difficultAt(place: Pick<Place, 'features'> | null | undefined, areas: Area[] = [], tokens: (Spot & { id: string })[] = []): Test {
  const { tests, bridges } = place ? featureTests(place.features) : { tests: [], bridges: [] };
  const squares = areas.filter(isDifficultArea).map((a) => squaresOfArea(a, tokens));
  return (p) => {
    if (squares.length && squares.some((s) => s.has(`${Math.floor(p.x)},${Math.floor(p.y)}`))) return true;
    if (!tests.some((t) => p.x >= t.box[0] && p.x <= t.box[2] && p.y >= t.box[1] && p.y <= t.box[3] && t.test(p))) return false;
    return !bridges.some((b) => b(p));
  };
}

/** Whether the square around a point is difficult terrain: tested at the square's centre. */
export function difficultSquare(place: Pick<Place, 'features'> | null | undefined, areas: Area[] = [], tokens: (Spot & { id: string })[] = []): Test {
  const hard = difficultAt(place, areas, tokens);
  return (p) => hard({ x: Math.floor(p.x) + 0.5, y: Math.floor(p.y) + 0.5 });
}
