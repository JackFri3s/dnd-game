// Things outside in villages, towns, camps and castles (furniture without a building: barrels,
// carts, tents, campfires, a market stage…), painted from above in the villages' style.
// Everything of one kind and colour is one path, so a city's hundreds of things stay a few
// dozen paths. With the art packs, each kind is a group whose picture replaces its shapes.

import type { Point } from '../../../shared/geometry.ts';
import type { Feature } from '../../../shared/places.ts';
import { furnitureKey } from '../../../shared/art.ts';
import type { Layer, Spot } from './art.ts';

type Furniture = Extract<Feature, { t: 'furniture' }>;

const n2 = (v: number) => Math.round(v * 100) / 100;
const P = (p: Point) => `${n2(p.x)},${n2(p.y)}`;
const polyD = (pts: Point[], close = true) => `M${pts.map(P).join('L')}${close ? 'Z' : ''}`;
const circleD = (x: number, y: number, r: number) => `M${n2(x - r)},${n2(y)}a${n2(r)},${n2(r)} 0 1 0 ${n2(2 * r)},0a${n2(r)},${n2(r)} 0 1 0 ${n2(-2 * r)},0Z`;

/** The order classes are drawn in (bottom first). */
const ORDER = [
  'p-shadow', 'p-glow', 'p-deck', 'p-canvas', 'p-canvas-dark', 'p-wood', 'p-wood-light', 'p-hay', 'p-sack', 'p-clay', 'p-stone',
  'p-metal', 'p-coal', 'p-water', 'p-straw', 'p-cloth-a', 'p-cloth-b', 'p-cloth-c', 'p-bedroll', 'p-leaf', 'p-flower-a', 'p-flower-b',
  'p-produce-a', 'p-produce-b', 'p-produce-c', 'p-paper', 'p-fire', 'p-flame', 'p-line', 'p-rope', 'p-net', 'p-hoop', 'p-ring',
];

/** Pictures that can stand for a kind, best first (shared/art.ts keys). */
const KEYS: Record<string, string[]> = {
  cart: [furnitureKey('cart'), 'cart'],
  wagon: [furnitureKey('wagon'), furnitureKey('cart'), 'cart'],
  firewood: [furnitureKey('firewood'), 'firewood'],
  hay: [furnitureKey('hay'), 'hay'],
};

export function propDrawing(props: Furniture[]): { layers: Layer[]; spots: Spot[] } {
  const byKind = new Map<string, Map<string, string>>();
  const spots: Spot[] = [];
  for (const f of props) {
    let paths = byKind.get(f.kind);
    if (!paths) byKind.set(f.kind, (paths = new Map()));
    const add = (cls: string, d: string) => paths!.set(cls, (paths!.get(cls) ?? '') + d);
    drawProp(f, add);
    spots.push({ group: `prop-${f.kind}`, keys: KEYS[f.kind] ?? [furnitureKey(f.kind)], x: f.x, y: f.y, w: f.w, h: f.h, a: f.a });
  }
  const layers: Layer[] = [];
  // Low things first (stages, tents) so carts and barrels on them read on top.
  const kinds = [...byKind.keys()].sort((a, b) => low(b) - low(a) || a.localeCompare(b));
  for (const kind of kinds) {
    const paths = byKind.get(kind)!;
    for (const cls of ORDER) {
      const d = paths.get(cls);
      if (d) layers.push({ d, className: `p ${cls}`, art: `prop-${kind}` });
    }
  }
  return { layers, spots };
}

const low = (kind: string) => (kind === 'stage' ? 3 : kind === 'tent' ? 2 : kind === 'boat' || kind === 'bedroll' || kind === 'laundry' ? 1 : 0);

function drawProp(f: Furniture, add: (cls: string, d: string) => void) {
  const ca = Math.cos(f.a);
  const sa = Math.sin(f.a);
  /** A point in the thing's own frame (x along its width, y along its depth). */
  const L = (x: number, y: number): Point => ({ x: f.x + x * ca - y * sa, y: f.y + x * sa + y * ca });
  const box = (cx: number, cy: number, w: number, h: number) => polyD([L(cx - w / 2, cy - h / 2), L(cx + w / 2, cy - h / 2), L(cx + w / 2, cy + h / 2), L(cx - w / 2, cy + h / 2)]);
  const line = (x1: number, y1: number, x2: number, y2: number) => `M${P(L(x1, y1))}L${P(L(x2, y2))}`;
  const dot = (x: number, y: number, r: number) => {
    const p = L(x, y);
    return circleD(p.x, p.y, r);
  };
  const shadow = (w: number, h: number) => add('p-shadow', polyD([L(-w / 2, -h / 2), L(w / 2, -h / 2), L(w / 2, h / 2), L(-w / 2, h / 2)].map((p) => ({ x: p.x + 0.14, y: p.y + 0.18 }))));
  const roundShadow = (r: number) => add('p-shadow', circleD(f.x + 0.12, f.y + 0.16, r));
  const { w, h } = f;
  // A little variety that stays the same on every screen.
  const pick = <T,>(list: T[]) => list[Math.abs(Math.round(f.x * 7 + f.y * 13)) % list.length];
  switch (f.kind) {
    case 'barrel':
      roundShadow(0.42);
      add('p-wood', dot(0, 0, 0.42));
      add('p-hoop', dot(0, 0, 0.3));
      add('p-line', dot(0, 0, 0.05));
      return;
    case 'urn':
      roundShadow(0.36);
      add('p-clay', dot(0, 0, 0.36));
      add('p-hoop', dot(0, 0, 0.16));
      return;
    case 'crate':
      shadow(0.82, 0.82);
      add('p-wood-light', box(0, 0, 0.82, 0.82));
      add('p-line', line(-0.41, -0.41, 0.41, 0.41) + line(0.41, -0.41, -0.41, 0.41) + box(0, 0, 0.62, 0.62));
      return;
    case 'goods': {
      shadow(0.82, 0.82);
      add('p-wood', box(0, 0, 0.82, 0.82));
      const cls = pick(['p-produce-a', 'p-produce-b', 'p-produce-c']);
      for (const [x, y] of [[-0.18, -0.18], [0.18, -0.15], [-0.15, 0.18], [0.17, 0.17], [0, 0]]) add(cls, dot(x, y, 0.15));
      return;
    }
    case 'sack':
      roundShadow(0.35);
      add('p-sack', polyD([L(-0.32, -0.2), L(0, -0.34), L(0.32, -0.2), L(0.34, 0.2), L(0, 0.34), L(-0.34, 0.22)]));
      add('p-rope', line(-0.1, -0.3, 0.1, -0.3));
      return;
    case 'cart':
    case 'wagon': {
      const bw = w * 0.72;
      const bh = h * 0.7;
      shadow(bw, bh);
      // Wheels at the sides, the box, planks, the shafts forward (and a canvas cover on a wagon).
      for (const s of [-1, 1]) add('p-coal', box((s * (bw + 0.18)) / 2, 0.05 * h, 0.18, h * 0.32));
      add('p-wood', box(0, 0.05 * h, bw, bh));
      let planks = '';
      for (let x = -bw / 2 + 0.33; x < bw / 2 - 0.1; x += 0.33) planks += line(x, 0.05 * h - bh / 2, x, 0.05 * h + bh / 2);
      add('p-line', planks + line(-0.25, -bh / 2 + 0.05 * h, -0.32, -h / 2) + line(0.25, -bh / 2 + 0.05 * h, 0.32, -h / 2));
      if (f.kind === 'wagon') {
        add('p-canvas', box(0, 0.12 * h, bw + 0.1, bh * 0.75));
        let ribs = '';
        for (let y = 0.12 * h - bh * 0.3; y < 0.12 * h + bh * 0.36; y += 0.6) ribs += line(-bw / 2, y, bw / 2, y);
        add('p-line', ribs);
      } else if (pick([0, 1, 2]) > 0) {
        add('p-sack', dot(-0.25, 0.2, 0.28) + dot(0.25, 0.45, 0.26));
        add('p-hay', box(0.15, -0.35, 0.6, 0.45));
      }
      return;
    }
    case 'trough':
      shadow(w * 0.92, 0.62);
      add('p-wood', box(0, 0, w * 0.92, 0.62));
      add('p-water', box(0, 0, w * 0.92 - 0.24, 0.38));
      return;
    case 'firewood': {
      shadow(w * 0.92, 0.7);
      add('p-wood', box(0, 0.05, w * 0.92, 0.66));
      let ends = '';
      for (let x = -w * 0.46 + 0.17; x < w * 0.46 - 0.1; x += 0.3) ends += dot(x, -0.12, 0.13) + dot(x + 0.15, 0.17, 0.13);
      add('p-wood-light', ends);
      add('p-hoop', ends);
      return;
    }
    case 'laundry': {
      // A line between two posts with washing pegged on it.
      add('p-coal', dot(-w / 2 + 0.15, 0, 0.1) + dot(w / 2 - 0.15, 0, 0.1));
      add('p-rope', line(-w / 2 + 0.15, 0, w / 2 - 0.15, 0));
      const cls = ['p-cloth-a', 'p-cloth-b', 'p-cloth-c'];
      let x = -w / 2 + 0.5;
      for (let k = 0; x < w / 2 - 0.4; k++) {
        const cw = 0.35 + ((k * 3 + Math.round(f.x)) % 3) * 0.12;
        add(cls[(k + Math.round(f.y)) % 3], box(x + cw / 2, 0.12, cw, 0.3 + (k % 2) * 0.12));
        x += cw + 0.12;
      }
      return;
    }
    case 'signpost':
      roundShadow(0.12);
      add('p-wood-light', box(0.15, -0.08, 0.7, 0.18) + box(-0.12, 0.12, 0.6, 0.16));
      add('p-coal', dot(0, 0, 0.1));
      return;
    case 'brazier':
      add('p-glow', dot(0, 0, 1.2));
      roundShadow(0.4);
      add('p-metal', dot(0, 0, 0.4));
      add('p-coal', dot(0, 0, 0.28));
      add('p-fire', dot(0, 0, 0.22));
      add('p-flame', dot(-0.04, -0.03, 0.1));
      return;
    case 'lantern':
      add('p-glow', dot(0, 0, 0.9));
      add('p-coal', box(0, 0, 0.18, 0.18));
      add('p-fire', dot(0.12, -0.12, 0.12));
      return;
    case 'campfire': {
      add('p-glow', dot(0, 0, 1.6));
      add('p-coal', dot(0, 0, 0.45));
      let stones = '';
      for (let k = 0; k < 9; k++) {
        const a = (k / 9) * Math.PI * 2;
        stones += dot(Math.cos(a) * 0.48, Math.sin(a) * 0.48, 0.11);
      }
      add('p-stone', stones);
      add('p-wood', box(0, 0, 0.6, 0.12) + polyD([L(-0.05, -0.3), L(0.05, -0.3), L(0.05, 0.3), L(-0.05, 0.3)]));
      add('p-fire', polyD([L(-0.22, 0.05), L(-0.1, -0.2), L(0, -0.05), L(0.1, -0.25), L(0.22, 0.05), L(0, 0.2)]));
      add('p-flame', dot(0, -0.02, 0.08));
      return;
    }
    case 'log':
      shadow(w * 0.88, 0.42);
      add('p-wood', box(0, 0, w * 0.88, 0.42));
      add('p-wood-light', dot(w * 0.44, 0, 0.2));
      add('p-hoop', dot(w * 0.44, 0, 0.11));
      add('p-line', line(-w * 0.35, -0.08, w * 0.2, -0.08));
      return;
    case 'bench':
      shadow(w * 0.88, 0.4);
      add('p-wood', box(0, 0, w * 0.88, 0.4));
      add('p-line', line(-w * 0.44, 0, w * 0.44, 0));
      return;
    case 'table':
      shadow(w * 0.9, h * 0.8);
      add('p-wood-light', box(0, 0, w * 0.9, h * 0.8));
      add('p-line', line(-w * 0.45, 0, w * 0.45, 0));
      add('p-clay', dot(-w * 0.2, 0.05, 0.1) + dot(w * 0.25, -0.1, 0.09));
      return;
    case 'flowers': {
      add('p-wood', box(0, 0.05, w * 0.9, 0.42));
      add('p-leaf', box(0, 0.05, w * 0.85, 0.32));
      const cls = pick(['p-flower-a', 'p-flower-b']);
      let d = '';
      for (let x = -w * 0.35; x <= w * 0.35; x += 0.22) d += dot(x, 0.05 + ((Math.round(x * 10) % 2) - 0.5) * 0.12, 0.07);
      add(cls, d);
      return;
    }
    case 'tent': {
      // A ridge tent: two canvas slopes, the ridge along its depth, the flap at the front.
      shadow(w * 0.9, h * 0.92);
      const ww = w * 0.9;
      const hh = h * 0.92;
      add('p-canvas', polyD([L(-ww / 2, -hh / 2), L(0, -hh / 2), L(0, hh / 2), L(-ww / 2, hh / 2)]));
      add('p-canvas-dark', polyD([L(0, -hh / 2), L(ww / 2, -hh / 2), L(ww / 2, hh / 2), L(0, hh / 2)]));
      add('p-line', line(0, -hh / 2 - 0.15, 0, hh / 2 + 0.15) + polyD([L(-ww / 2, -hh / 2), L(ww / 2, -hh / 2), L(ww / 2, hh / 2), L(-ww / 2, hh / 2)]));
      add('p-coal', polyD([L(-0.35, -hh / 2), L(0.35, -hh / 2), L(0, -hh / 2 + 0.6)]));
      add('p-rope', line(-ww / 2, -hh / 2, -ww / 2 - 0.35, -hh / 2 - 0.35) + line(ww / 2, -hh / 2, ww / 2 + 0.35, -hh / 2 - 0.35) + line(-ww / 2, hh / 2, -ww / 2 - 0.35, hh / 2 + 0.35) + line(ww / 2, hh / 2, ww / 2 + 0.35, hh / 2 + 0.35));
      return;
    }
    case 'bedroll':
      add('p-bedroll', box(0, 0.1, w * 0.62, h * 0.78));
      add('p-cloth-c', box(0, -h * 0.32, w * 0.5, h * 0.16));
      return;
    case 'boat': {
      // A rowing boat: pointed at both ends, thwarts across.
      const hull = [L(0, -h / 2), L(w * 0.32, -h * 0.25), L(w * 0.42, h * 0.1), L(w * 0.3, h * 0.42), L(0, h * 0.48), L(-w * 0.3, h * 0.42), L(-w * 0.42, h * 0.1), L(-w * 0.32, -h * 0.25)];
      add('p-shadow', polyD(hull.map((p) => ({ x: p.x + 0.15, y: p.y + 0.2 }))));
      add('p-wood', polyD(hull));
      add('p-wood-light', polyD([L(0, -h * 0.4), L(w * 0.24, -h * 0.2), L(w * 0.32, h * 0.1), L(w * 0.22, h * 0.36), L(0, h * 0.4), L(-w * 0.22, h * 0.36), L(-w * 0.32, h * 0.1), L(-w * 0.24, -h * 0.2)]));
      add('p-line', line(-w * 0.3, -h * 0.05, w * 0.3, -h * 0.05) + line(-w * 0.3, h * 0.2, w * 0.3, h * 0.2) + line(0, -h * 0.4, 0, h * 0.4));
      return;
    }
    case 'nets': {
      add('p-coal', dot(-w * 0.42, 0, 0.09) + dot(w * 0.42, 0, 0.09));
      let mesh = '';
      for (let x = -w * 0.4; x <= w * 0.4; x += 0.2) mesh += line(x, -0.3, x + 0.15, 0.3);
      for (let y = -0.25; y <= 0.25; y += 0.17) mesh += line(-w * 0.42, y, w * 0.42, y);
      add('p-net', mesh);
      add('p-rope', line(-w * 0.42, -0.3, w * 0.42, -0.3));
      return;
    }
    case 'stage': {
      // An octagonal wooden stage with steps up on four sides.
      const r = Math.min(w, h) / 2 - 0.45;
      const oct = Array.from({ length: 8 }, (_, k) => L(Math.cos(((k + 0.5) / 8) * Math.PI * 2) * r, Math.sin(((k + 0.5) / 8) * Math.PI * 2) * r));
      add('p-shadow', polyD(oct.map((p) => ({ x: p.x + 0.25, y: p.y + 0.3 }))));
      let steps = '';
      let stepLines = '';
      for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
        const cx = dx * (r + 0.1);
        const cy = dy * (r + 0.1);
        steps += dx ? box(cx, cy, 0.7, r * 0.75) : box(cx, cy, r * 0.75, 0.7);
        stepLines += dx ? line(cx + dx * 0.1, cy - r * 0.37, cx + dx * 0.1, cy + r * 0.37) : line(cx - r * 0.37, cy + dy * 0.1, cx + r * 0.37, cy + dy * 0.1);
      }
      add('p-wood', steps);
      add('p-deck', polyD(oct));
      let planks = '';
      for (let x = -r + 0.4; x < r; x += 0.4) planks += line(x, -Math.sqrt(Math.max(0, r * r - x * x)) * 0.95, x, Math.sqrt(Math.max(0, r * r - x * x)) * 0.95);
      add('p-line', planks + stepLines + polyD(oct));
      return;
    }
    case 'coal':
      roundShadow(0.36);
      add('p-coal', polyD([L(-0.36, 0.1), L(-0.2, -0.3), L(0.15, -0.34), L(0.38, -0.05), L(0.28, 0.3), L(-0.1, 0.36)]));
      add('p-stone', dot(-0.1, -0.1, 0.06) + dot(0.12, 0.08, 0.05));
      return;
    case 'weapon rack':
    case 'rack': {
      shadow(w * 0.9, 0.35);
      add('p-wood', box(0, 0, w * 0.9, 0.3));
      // Spears and swords leaning in it (a hunter's rack: a hide stretched on it).
      let arms = '';
      let tips = '';
      for (let x = -w * 0.36; x <= w * 0.36; x += 0.3) {
        arms += line(x, -0.45, x + 0.05, 0.4);
        tips += dot(x, -0.45, 0.07);
      }
      if (f.kind === 'rack') add('p-sack', box(-w * 0.15, 0.05, w * 0.4, 0.5));
      add('p-line', arms);
      add('p-metal', tips);
      return;
    }
    case 'target':
      roundShadow(0.42);
      add('p-straw', dot(0, 0, 0.42));
      add('p-ring', dot(0, 0, 0.27) + dot(0, 0, 0.1));
      return;
    case 'board':
      shadow(w * 0.9, 0.28);
      add('p-wood', box(0, 0, w * 0.9, 0.28));
      add('p-paper', box(-0.4, 0, 0.3, 0.2) + box(0.05, 0, 0.28, 0.2) + box(0.45, 0, 0.25, 0.2));
      return;
    case 'anvil':
      shadow(0.8, 0.45);
      add('p-metal', polyD([L(-0.42, -0.14), L(0.25, -0.14), L(0.42, 0), L(0.25, 0.14), L(-0.42, 0.14)]));
      add('p-wood', box(0, 0.35, 0.5, 0.25));
      return;
    case 'hay':
      shadow(w * 0.92, h * 0.8);
      add('p-hay', box(0, 0, w * 0.92, h * 0.8));
      add('p-line', line(-w * 0.15, -h * 0.4, -w * 0.15, h * 0.4) + line(w * 0.15, -h * 0.4, w * 0.15, h * 0.4));
      return;
    case 'rubble': {
      let stones = '';
      for (const [x, y, r] of [[-0.25, -0.2, 0.22], [0.2, -0.1, 0.18], [0, 0.22, 0.2], [0.3, 0.3, 0.12], [-0.3, 0.25, 0.1]]) stones += dot(x * w, y * h, r * Math.min(w, h));
      add('p-shadow', stones);
      add('p-stone', stones);
      return;
    }
    case 'chest':
      shadow(0.85, 0.6);
      add('p-wood', box(0, 0, 0.85, 0.6));
      add('p-metal', box(-0.25, 0, 0.08, 0.6) + box(0.25, 0, 0.08, 0.6));
      return;
    case 'altar':
      shadow(w * 0.9, h * 0.8);
      add('p-stone', box(0, 0, w * 0.9, h * 0.8));
      add('p-paper', dot(-w * 0.25, 0, 0.08) + dot(w * 0.25, 0, 0.08));
      return;
    default:
      shadow(w * 0.85, h * 0.85);
      add('p-wood', box(0, 0, w * 0.85, h * 0.85));
      add('p-line', box(0, 0, w * 0.6, h * 0.6));
  }
}
