// Keeps furniture's pictures off the walls and off each other. The pictures are as big as the
// packs drew them, often a little more than their squares (a table 1.18 deep), and walls have
// a thickness; a picture is moved in from the wall, and made a little smaller where it stands
// hemmed in, so nothing sticks out over a wall or into its neighbour. (Drawing only.)

import { hashKey } from '../../../shared/art.ts';
import { drawnAt } from './clutter.ts';
import { inBuilding, type Feature } from '../../../shared/places.ts';

type Furniture = Extract<Feature, { t: 'furniture' }>;
type Building = Extract<Feature, { t: 'building' }>;
export type Box = { x: number; y: number; w: number; h: number };

/** What is at each side of a piece (its left, right, back and front, before its turn): how far in the picture must stay from its box's edge; undefined: open floor. `t`: its little turn off the grid. */
export interface Gaps {
  l?: number;
  r?: number;
  b?: number;
  f?: number;
  t: number;
}

/** How far walls reach in over the floor: inside ones, timber, an inn's, stone. */
const REACH = { inner: 0.1, wood: 0.15, frame: 0.17, stone: 0.2 };
/** How far a window's frame does. */
const FRAME = 0.21;
const STONE = new Set(['temple', 'keep', 'tower', 'hall', 'smithy', 'library']);
/** Buildings that may have pale stone walls between timber posts, by how well off they are. */
const MAY_BE_STONE = new Set(['house', 'shop']);

/**
 * What a building's outside walls are of: stone for the great ones and round a smithy's open fire,
 * stone with timber posts for inns and for the better half of houses and shops, timber for the rest.
 */
export function wallOf(b: Building): 'stone' | 'frame' | 'wood' {
  if (STONE.has(b.type)) return 'stone';
  if (b.type === 'inn') return 'frame';
  if (!MAY_BE_STONE.has(b.type) || b.spec?.wealth === 'poor') return 'wood';
  return b.spec?.wealth === 'rich' || hashKey('walls', b.spec?.seed ?? 0) % 2 ? 'frame' : 'wood';
}
/** The walls between its rooms: stone in stone houses, but timber in a smithy (its people live there). */
export const innerWallOf = (b: Building): 'stone' | 'inner' => (STONE.has(b.type) && b.type !== 'smithy' ? 'stone' : 'inner');
/** Seats go under tables, beasts stand on their straw, rugs lie under all: they take no room from others. */
const LOOSE = new Set(['chair', 'stool', 'armchair', 'bench', 'pew', 'partition', 'horse', 'ox', 'trough', 'townsfolk', 'bedroll', 'planks', 'bones', 'rubble', 'bar']);
/** Drawn where they are, walls or not: a bar runs into its wall. */
const FREE = new Set(['partition', 'townsfolk', 'rubble', 'bones', 'bar']);
/** Things with a back: flat against the wall there. */
const FLUSH = new Set(['oven', 'stores', 'workbench', 'counter', 'cupboard', 'shelf', 'bookshelf', 'wine rack', 'rack', 'tool rack', 'firewood', 'desk', 'forge', 'bed', 'chest', 'altar', 'barrels', 'hearth', 'coal', 'side table', 'wardrobe', 'nightstand', 'washstand', 'loom', 'throne']);

/** The gap between a wall (its dark edge is drawn 0.05 out) and what stands against it. */
const AIR = 0.09;

/** How long the faded end of the packs' counters is: it goes under the piece before it. */
export const COUNTER_FADE = 0.22;

/** For a map's features: what is round each piece of furniture that stands in a building. */
export function gapsOf(features: readonly Feature[], turnOf: (f: Furniture) => number): (f: Furniture) => Gaps | undefined {
  const buildings = new Map<string, Building>();
  const things = new Map<string, { kind?: string;  x: number; y: number; w: number; h: number; a: number }[]>();
  const windows = new Map<string, number[][]>();
  const stands = (bid: string, f: { kind?: string; x: number; y: number; w: number; h: number; a: number }) => things.set(bid, [...(things.get(bid) ?? []), f]);
  for (const f of features) {
    if (f.t === 'building' && f.id && f.walls?.length) buildings.set(f.id, f);
    // (a window by its ends: its frame stands proud of the wall)
    else if (f.t === 'window' && f.bid) {
      const [x, y] = [Math.cos(f.a) * (f.w / 2 + 0.06), Math.sin(f.a) * (f.w / 2 + 0.06)];
      windows.set(f.bid, [...(windows.get(f.bid) ?? []), [f.x - x, f.y - y, f.x + x, f.y + y]]);
    } else if (f.t === 'furniture' && f.bid && !LOOSE.has(f.kind)) stands(f.bid, f);
    // (stairs as they are drawn: down along their turn)
    else if (f.t === 'stairs' && f.bid) stands(f.bid, { ...f, w: f.h, h: f.w });
  }
  // (each wall once: its ends and how far it reaches in)
  const walls = new Map<string, { x1: number; y1: number; x2: number; y2: number; reach: number }[]>();
  const wallsOf = (b: Building) => {
    let list = walls.get(b.id!);
    if (!list) {
      list = (b.walls ?? []).map(([x1, y1, x2, y2]) => {
        const L = Math.hypot(x2 - x1, y2 - y1) || 1;
        const n = { x: (-(y2 - y1) / L) * 0.35, y: ((x2 - x1) / L) * 0.35 };
        const m = { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
        const outer = !inBuilding(b, { x: m.x + n.x, y: m.y + n.y }) || !inBuilding(b, { x: m.x - n.x, y: m.y - n.y });
        return { x1, y1, x2, y2, reach: REACH[outer ? wallOf(b) : innerWallOf(b)] };
      });
      for (const [x1, y1, x2, y2] of windows.get(b.id!) ?? []) list.push({ x1, y1, x2, y2, reach: FRAME });
      walls.set(b.id!, list);
    }
    return list;
  };
  // (what stands outside the walls of a building with the map to itself keeps off them too)
  const alone = buildings.size === 1 ? [...buildings.values()][0] : undefined;
  return (f0) => {
    // (a seat where it is drawn: up to its table)
    const f = drawnAt(f0, turnOf(f0));
    const b = f.bid ? buildings.get(f.bid) : alone;
    if (!b || FREE.has(f.kind)) return undefined;
    const q = turnOf(f) + (Math.PI / 2) * Math.round((f.a - turnOf(f)) / (Math.PI / 2));
    const [ux, uy] = [Math.cos(q), Math.sin(q)];
    const near = wallsOf(b);
    // (a long table's top is drawn past its squares: a wall that ends at its corner is in its way too)
    const table = f.w > 1 && (f.kind === 'table' || f.kind === 'long table');
    const others = f.bid ? (things.get(b.id!) ?? []) : [];
    /** What is at the side towards (dx, dy): the furthest a wall there reaches in; 0 for a neighbour. */
    const at = (dx: number, dy: number, half: number, across: number) => {
      let gap: number | undefined;
      for (const w of near) {
        // (the wall in this side's own frame: how far out, and along it)
        const o1 = (w.x1 - f.x) * dx + (w.y1 - f.y) * dy - half;
        const o2 = (w.x2 - f.x) * dx + (w.y2 - f.y) * dy - half;
        if (Math.min(o1, o2) > 0.3 || Math.max(o1, o2) < -0.3) continue;
        const s1 = -(w.x1 - f.x) * dy + (w.y1 - f.y) * dx;
        const s2 = -(w.x2 - f.x) * dy + (w.y2 - f.y) * dx;
        // (a round bay's walls run at a slant: as far as they come in over most of this side)
        const slant = Math.abs(o1 - o2) / (Math.abs(s1 - s2) + 1e-9);
        if (slant > 0.1 && slant < 1.2) {
          const o = [-0.8 * across, 0.8 * across].map((s) => Math.max(Math.min(s1, s2), Math.min(Math.max(s1, s2), s))).map((s) => o1 + ((s - s1) / (s2 - s1)) * (o2 - o1));
          if (Math.min(s1, s2) < 0.8 * across && Math.max(s1, s2) > -0.8 * across && Math.min(...o) < 0.3) gap = Math.max(gap ?? 0, w.reach + AIR - Math.min(...o));
          continue;
        }
        const end = table && Math.abs(s1 - s2) > 1.05 ? -0.12 : 0.1;
        // (only along it: a wall that meets this side end on is another side's)
        if (Math.abs(o1 - o2) > 0.1 || Math.min(s1, s2) > across - end || Math.max(s1, s2) < end - across) continue;
        gap = Math.max(gap ?? 0, w.reach + AIR - (o1 + o2) / 2);
      }
      if (gap !== undefined || LOOSE.has(f.kind) || f.kind === 'rug') return gap;
      for (const o of others) {
        // (a counter's pieces run together)
        if (o === f0 || (o.x === f.x && o.y === f.y) || (f.kind === 'counter' && o.kind === 'counter')) continue;
        // (the bellows' nozzle goes into the fire)
        if ((f.kind === 'bellows' && o.kind === 'forge') || (f.kind === 'forge' && o.kind === 'bellows')) continue;
        const side = Math.abs(Math.cos(o.a - q)) > 0.7;
        const [hw, hh] = side ? [o.w / 2, o.h / 2] : [o.h / 2, o.w / 2];
        const lx = Math.abs((o.x - f.x) * ux + (o.y - f.y) * uy);
        const ly = Math.abs(-(o.x - f.x) * uy + (o.y - f.y) * ux);
        const [out, along, ho, ha] = Math.abs(dx * ux + dy * uy) > 0.7 ? [lx, ly, hw, hh] : [ly, lx, hh, hw];
        if ((o.x - f.x) * dx + (o.y - f.y) * dy > 0 && Math.abs(out - half - ho) < 0.2 && along < across + ha - 0.1) return 0;
      }
      return undefined;
    };
    return { l: at(-ux, -uy, f.w / 2, f.h / 2), r: at(ux, uy, f.w / 2, f.h / 2), b: at(uy, -ux, f.h / 2, f.w / 2), f: at(-uy, ux, f.h / 2, f.w / 2), t: f.a - q };
  };
}

/** A picture's box (before its turn, round the middle of its w × h squares), kept inside its gaps. */
export function settle(kind: string, box: Box, w: number, h: number, g: Gaps | undefined): Box {
  if (!g || (g.l === undefined && g.r === undefined && g.b === undefined && g.f === undefined)) return box;
  // (a counter is cut to the length there is, so its pieces stay one depth; a rug to the floor there is)
  if (kind === 'rug') {
    const x0 = -w / 2 + (g.l ?? 0);
    const y0 = -h / 2 + (g.b ?? 0);
    return { x: x0, y: y0, w: w / 2 - (g.r ?? 0) - x0, h: h / 2 - (g.f ?? 0) - y0 };
  }
  if (kind === 'counter') {
    const x0 = Math.max(box.x, -w / 2 + (g.l ?? 0));
    box = { ...box, x: x0, w: Math.min(box.x + box.w, w / 2 - (g.r ?? 0)) - x0 };
  }
  const c = Math.cos(g.t);
  const s = Math.sin(g.t);
  const lo = { x: g.l === undefined ? -Infinity : -w / 2 + g.l, y: g.b === undefined ? -Infinity : -h / 2 + g.b - (kind === 'hearth' && g.b ? AIR - 0.04 : 0) };
  const hi = { x: g.r === undefined ? Infinity : w / 2 - g.r, y: g.f === undefined ? ((kind === 'goods' || kind === 'side table') && g.b ? h / 2 + 0.05 : Infinity) : h / 2 - g.f };
  // (as it stands turned: half its reach each way)
  const reach = (k: number) => ({ x: ((box.w * Math.abs(c) + box.h * Math.abs(s)) / 2) * k, y: ((box.w * Math.abs(s) + box.h * Math.abs(c)) / 2) * k });
  const full = reach(1);
  const k = Math.max(0.6, Math.min(1, (hi.x - lo.x) / 2 / full.x, (hi.y - lo.y) / 2 / full.y));
  const half = reach(k);
  const mx = box.x + box.w / 2;
  const my = box.y + box.h / 2;
  const keep = (v: number, a: number, b: number) => (a > b ? (a + b) / 2 : Math.max(a, Math.min(b, v)));
  const x = keep(mx * c - my * s, lo.x + half.x, hi.x - half.x);
  const y = FLUSH.has(kind) && g.b ? lo.y + half.y : keep(mx * s + my * c, lo.y + half.y, hi.y - half.y);
  return { x: x * c + y * s - (box.w * k) / 2, y: -x * s + y * c - (box.h * k) / 2, w: box.w * k, h: box.h * k };
}
