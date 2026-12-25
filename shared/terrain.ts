import { squaresOfArea, type Point } from './geometry.ts';
import type { Spot } from './grid.ts';
import { HARD_PATCHES, type Feature, type Place } from './places.ts';
import { ditchBridge } from './rampart.ts';
import type { Area } from './protocol.ts';
import { pointInPoly } from './shapes.ts';

// Difficult terrain: every foot of movement through it costs an extra foot.
// Rubble, mud, a dry ditch, deep water, ice and sewage, wading through a river (not on a bridge), marsh, thickets,
// scree, deep sand, snowdrifts, swimming, climbing a ridge, and spells that make the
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

type BoxTest = { box: number[]; test: Test; deep?: boolean };
/** Tests filed by 16-square cells of the map (open land has thousands). */
const CELL = 16;
const cache = new WeakMap<Feature[], { tests: Map<number, BoxTest[]>; bridges: Test[] }>();
const cellKey = (i: number, j: number) => i * 65536 + j;
function featureTests(features: Feature[]) {
  let out = cache.get(features);
  if (out) return out;
  const tests: BoxTest[] = [];
  const bridges: Test[] = [];
  for (const f of features) {
    if (f.t === 'debris') tests.push({ box: [f.x - f.r, f.y - f.r, f.x + f.r, f.y + f.r], test: (p) => Math.hypot(p.x - f.x, p.y - f.y) < f.r });
    else if (f.t === 'puddle' && (f.kind === 'mud' || f.kind === 'deep' || f.kind === 'ice' || f.kind === 'sewage')) {
      const xs = f.poly.map((q) => q.x);
      const ys = f.poly.map((q) => q.y);
      tests.push({ box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], test: (p) => pointInPoly(p, f.poly), deep: f.kind === 'deep' });
    } else if (f.t === 'patch' && HARD_PATCHES.has(f.kind)) {
      const xs = f.poly.map((q) => q.x);
      const ys = f.poly.map((q) => q.y);
      tests.push({ box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], test: (p) => pointInPoly(p, f.poly) });
    } else if (f.t === 'cliff' && !f.high) {
      // Climbing a ridge: the squares along its edge.
      for (let i = 1; i < f.pts.length; i++) {
        const a = f.pts[i - 1];
        const b = f.pts[i];
        tests.push({ box: [Math.min(a.x, b.x) - 0.7, Math.min(a.y, b.y) - 0.7, Math.max(a.x, b.x) + 0.7, Math.max(a.y, b.y) + 0.7], test: (p) => distToSeg(p, a, b) < 0.7 });
      }
    } else if (f.t === 'water') {
      for (let i = 1; i < f.pts.length; i++) {
        const a = f.pts[i - 1];
        const b = f.pts[i];
        const r = f.w / 2;
        tests.push({ box: [Math.min(a.x, b.x) - r, Math.min(a.y, b.y) - r, Math.max(a.x, b.x) + r, Math.max(a.y, b.y) + r], test: (p) => distToSeg(p, a, b) < r });
      }
    } else if (f.t === 'rampart' && f.ditch) {
      for (const l of f.ditch)
        for (let i = 1; i < l.length; i++) {
          const [a, b] = [l[i - 1], l[i]];
          tests.push({ box: [Math.min(a.x, b.x) - 1, Math.min(a.y, b.y) - 1, Math.max(a.x, b.x) + 1, Math.max(a.y, b.y) + 1], test: (p) => distToSeg(p, a, b) < 1 });
        }
      const over = ditchBridge(f);
      if (over) bridges.push((p) => distToSeg(p, over.a, over.b) < over.w / 2 + 0.2);
    } else if (f.t === 'bridge') bridges.push((p) => distToSeg(p, f.a, f.b) < f.w / 2 + 0.2);
  }
  const cells = new Map<number, BoxTest[]>();
  for (const t of tests)
    for (let i = Math.floor(t.box[0] / CELL); i <= Math.floor(t.box[2] / CELL); i++)
      for (let j = Math.floor(t.box[1] / CELL); j <= Math.floor(t.box[3] / CELL); j++) {
        const k = cellKey(i, j);
        const list = cells.get(k);
        if (list) list.push(t);
        else cells.set(k, [t]);
      }
  out = { tests: cells, bridges };
  cache.set(features, out);
  return out;
}

/** Whether a point is in deep water: nobody stands or walks there. */
export function deepWater(place: Pick<Place, 'features'>): Test {
  const { tests, bridges } = featureTests(place.features);
  return (p) => !!tests.get(cellKey(Math.floor(p.x / CELL), Math.floor(p.y / CELL)))?.some((t) => t.deep && t.test(p)) && !bridges.some((b) => b(p));
}

/** Areas on the map that make the ground difficult (by the spell's name). */
const isDifficultArea = (a: Pick<Area, 'label'>) => DIFFICULT_SPELLS.test(a.label);

/**
 * Whether a point is difficult terrain. Spell areas count by their squares (`tokens`: who
 * is on the map, for the size of the caster of an area around it).
 */
export function difficultAt(place: Pick<Place, 'features'> | null | undefined, areas: Area[] = [], tokens: (Spot & { id: string })[] = []): Test {
  const { tests, bridges } = place ? featureTests(place.features) : { tests: new Map<number, BoxTest[]>(), bridges: [] };
  const squares = areas.filter(isDifficultArea).map((a) => squaresOfArea(a, tokens));
  return (p) => {
    if (squares.length && squares.some((s) => s.has(`${Math.floor(p.x)},${Math.floor(p.y)}`))) return true;
    const here = tests.get(cellKey(Math.floor(p.x / CELL), Math.floor(p.y / CELL)));
    if (!here?.some((t) => p.x >= t.box[0] && p.x <= t.box[2] && p.y >= t.box[1] && p.y <= t.box[3] && t.test(p))) return false;
    return !bridges.some((b) => b(p));
  };
}

/** Whether the square around a point is difficult terrain: tested at the square's centre. */
export function difficultSquare(place: Pick<Place, 'features'> | null | undefined, areas: Area[] = [], tokens: (Spot & { id: string })[] = []): Test {
  const hard = difficultAt(place, areas, tokens);
  return (p) => hard({ x: Math.floor(p.x) + 0.5, y: Math.floor(p.y) + 0.5 });
}
