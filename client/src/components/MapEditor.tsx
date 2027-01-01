import { useEffect, useMemo, useRef, useState } from 'react';
import type { Point } from '../../../shared/geometry.ts';
import { BUILDING_TYPES, inBuilding, type BuildingType, type Entrance, type Feature, type FloorMaterial, type Place, type Roof } from '../../../shared/places.ts';
import type { GameStore } from '../game.ts';
import type { MapTool } from './mapboard/types.ts';
import { makeBuilding, type Shape } from '../../../shared/buildings.ts';
import { RUG_COLORS } from '../../../shared/furnish.ts';
import { makeRng } from '../../../shared/random.ts';
import { cutDoor, edgesOf, frameOf, nearestWall, newEntranceId, pick, pickGrouped, rectPoly, removeFeature, rot, snapFeature, snapFrame, toCorner, transformFeature, type Frame, type MapData } from '../map/edit.ts';
import { Icon } from './Icon.tsx';

type ToolKind = 'select' | 'draw' | 'wall' | 'door' | 'add' | 'entrance' | 'erase';

const SHAPES: { shape: Shape; label: string }[] = [
  { shape: 'rect', label: 'Plain' },
  { shape: 'L', label: 'L with a wing' },
  { shape: 'T', label: 'T' },
  { shape: 'U', label: 'U around a yard' },
  { shape: 'cross', label: 'Cross' },
  { shape: 'tower', label: 'With a corner tower' },
  { shape: 'apse', label: 'With a narrower end' },
];

const ROOFS: { roof: Roof; label: string }[] = [
  { roof: 'wood', label: 'Wooden shingles' },
  { roof: 'slate', label: 'Slate' },
  { roof: 'thatch', label: 'Thatch' },
];
const MATERIALS: { material: FloorMaterial; label: string }[] = [
  { material: 'wood', label: 'Wooden boards' },
  { material: 'stone', label: 'Rough stone' },
  { material: 'flag', label: 'Flagstones' },
  { material: 'tile', label: 'Tiles' },
  { material: 'earth', label: 'Packed earth' },
  { material: 'cave', label: 'Cave floor' },
];
/** The shape a building gets with one more wing (none: it can't take another). */
function nextWing(b: Extract<Feature, { t: 'building' }>): Shape | null {
  const shape = b.spec?.shape ?? (b.parts && b.parts.length > 1 ? (b.parts.length > 2 ? 'U' : b.parts[1].round ? 'tower' : 'L') : 'rect');
  return shape === 'rect' ? 'L' : shape === 'L' || shape === 'T' ? 'U' : null;
}

/**
 * Whether a new building's footprint runs into a building already on the map (walls
 * touching is fine: points half a unit inside its edges are checked).
 */
function overlapsBuilding(footprint: Point[][], features: Feature[], except?: string): boolean {
  const others = features.filter((f): f is Extract<Feature, { t: 'building' }> => f.t === 'building' && (!except || f.id !== except));
  if (!others.length) return false;
  for (const poly of footprint) {
    const xs = poly.map((q) => q.x);
    const ys = poly.map((q) => q.y);
    for (let x = Math.min(...xs) + 0.25; x < Math.max(...xs); x += 0.5) {
      for (let y = Math.min(...ys) + 0.25; y < Math.max(...ys); y += 0.5) {
        const p = { x, y };
        if (pointIn(p, poly) && others.some((b) => inBuilding(b, p))) return true;
      }
    }
  }
  return false;
}

const pointIn = (p: Point, poly: Point[]) => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
};


/** Things the DM can put down, per kind of map. */
const OUTDOOR_ITEMS: Record<string, (at: Point) => Feature> = {
  Tree: (at) => ({ t: 'tree', ...at, r: 1.5 }),
  'Small tree': (at) => ({ t: 'tree', ...at, r: 0.9 }),
  Rock: (at) => ({ t: 'rock', poly: blob(at, 1) }),
  Well: (at) => ({ t: 'well', ...at }),
  'Market stall': (at) => ({ t: 'stall', ...at, w: 2.2, h: 1.6, a: 0, color: '#b5523b' }),
  Fence: (at) => ({ t: 'fence', pts: [{ x: at.x - 2, y: at.y }, { x: at.x + 2, y: at.y }] }),
  // Things that can be searched (treasure).
  Chest: (at) => ({ t: 'furniture', kind: 'chest', ...at, w: 1, h: 0.6, a: 0 }),
  Barrel: (at) => ({ t: 'furniture', kind: 'barrel', ...at, w: 0.9, h: 0.9, a: 0 }),
  Crate: (at) => ({ t: 'furniture', kind: 'crate', ...at, w: 1, h: 1, a: 0 }),
  'Pile of bones': (at) => ({ t: 'furniture', kind: 'bones', ...at, w: 1, h: 0.7, a: 0 }),
};
const furniture = (kind: string, w: number, h: number) => (at: Point): Feature => ({ t: 'furniture', kind, ...at, w, h, a: 0 });
const INDOOR_ITEMS: Record<string, (at: Point) => Feature> = {
  Table: furniture('table', 2, 1.4),
  Chair: furniture('chair', 0.55, 0.55),
  Bed: furniture('bed', 1.2, 2),
  Barrel: furniture('barrel', 0.9, 0.9),
  Crate: furniture('crate', 1, 1),
  Chest: furniture('chest', 1, 0.6),
  Desk: furniture('desk', 1.6, 0.9),
  Sack: furniture('sack', 0.8, 0.7),
  'Pile of bones': furniture('bones', 1, 0.7),
  Shelf: furniture('shelf', 2, 0.5),
  Hearth: furniture('hearth', 1.6, 0.8),
  Bar: furniture('bar', 4, 1),
  Altar: furniture('altar', 2.4, 1.2),
  Pew: furniture('pew', 3, 0.6),
  Throne: furniture('throne', 1.3, 1.2),
  Sarcophagus: furniture('sarcophagus', 1.2, 2.4),
  'Hay bale': furniture('hay', 2, 1.4),
  Rug: (at) => ({ t: 'rug', ...at, w: 3, h: 2, a: 0, color: RUG_COLORS[0] }),
  Pillar: (at) => ({ t: 'column', ...at, r: 0.4 }),
  Statue: (at) => ({ t: 'column', ...at, r: 0.7, round: true }),
  Stairs: (at) => ({ t: 'stairs', ...at, w: 2, h: 2, a: Math.PI / 2 }),
  Puddle: (at) => ({ t: 'puddle', poly: blob(at, 1.2), kind: 'water' }),
  Rubble: (at) => ({ t: 'debris', ...at, r: 0.6 }),
  Rock: (at) => ({ t: 'rock', poly: blob(at, 0.6) }),
};
const ENTRANCES: { kind: Entrance['kind']; label: string; name: string }[] = [
  { kind: 'building', label: 'Door into a building', name: 'New door' },
  { kind: 'cave', label: 'Cave mouth', name: 'Cave' },
  { kind: 'deeper', label: 'Stairs or trapdoor down', name: 'Stairs down' },
  { kind: 'up', label: 'Stairs up (inside a building)', name: 'Stairs up' },
  { kind: 'exit', label: 'Way out', name: 'Way out' },
];

function blob(c: Point, r: number): Point[] {
  return Array.from({ length: 8 }, (_, i) => {
    const a = (i / 8) * Math.PI * 2;
    const rad = r * (0.8 + 0.3 * Math.sin(i * 2.3));
    return { x: c.x + Math.cos(a) * rad, y: c.y + Math.sin(a) * rad };
  });
}

/** Things that block movement get walls around them. */
function wallsFor(f: Feature): number[][] {
  if (f.t === 'rock') return edgesOf(f.poly);
  if (f.t === 'column') {
    const r = f.r;
    return edgesOf(f.round ? Array.from({ length: 10 }, (_, k) => ({ x: f.x + Math.cos((k / 10) * Math.PI * 2) * r, y: f.y + Math.sin((k / 10) * Math.PI * 2) * r })) : [
      { x: f.x - r, y: f.y - r },
      { x: f.x + r, y: f.y - r },
      { x: f.x + r, y: f.y + r },
      { x: f.x - r, y: f.y + r },
    ]);
  }
  return [];
}

/** Whether an angle is a whole number of quarter turns (square to the grid). */
const squareTurn = (a: number) => Math.abs(a - (Math.PI / 2) * Math.round(a / (Math.PI / 2))) < 0.01;

const corners = (f: Frame) => [
  { x: -f.w / 2, y: -f.h / 2 },
  { x: f.w / 2, y: -f.h / 2 },
  { x: f.w / 2, y: f.h / 2 },
  { x: -f.w / 2, y: f.h / 2 },
].map((p) => {
  const r = rot(p, f.a);
  return { x: r.x + f.x, y: r.y + f.y };
});
const dataOf = (p: Place): MapData => ({ features: p.features, walls: p.walls, entrances: p.entrances, slot: p.slot });
/**
 * A quick fingerprint of a map, to notice it was changed by something else (the land growing,
 * a building made): what the server tidies (rounding, door ids) doesn't change it.
 */
const signature = (d: MapData) => `${d.slot}/${d.features.length}/${d.walls.length}/${d.entrances.map((e) => e.id).join(' ')}`;

/** Where a wall drawn from `start` ends: on a corner of squares, straight along a grid line. */
function wallEnd(start: Point, at: Point): Point {
  const c = toCorner(at);
  return Math.abs(c.x - start.x) >= Math.abs(c.y - start.y) ? { x: c.x, y: start.y } : { x: start.x, y: c.y };
}

type Drag =
  | { mode: 'move' | 'rotate'; index: number; start: Point; frame: Frame; data: MapData }
  | { mode: 'corner'; index: number; corner: number; frame: Frame; data: MapData }
  | { mode: 'rect' | 'wall'; start: Point; at: Point };

/**
 * The DM's map editor: a working copy of the place's map, the tools that change it,
 * and undo. Every finished change is saved to the game right away.
 */
export function useMapEditor(store: GameStore, place: Place | undefined, scale: number) {
  const [pending, setPending] = useState<MapData | null>(null);
  const [live, setLive] = useState<MapData | null>(null);
  const [history, setHistory] = useState<MapData[]>([]);
  const [tool, setTool] = useState<ToolKind>('select');
  const [selected, setSelected] = useState<number | null>(null);
  const [building, setBuilding] = useState<BuildingType>('house');
  const [roof, setRoof] = useState<Roof>('wood');
  const [shape, setShape] = useState<Shape>('rect');
  const [material, setMaterial] = useState<FloorMaterial>('wood');
  const [item, setItem] = useState('');
  const [entranceKind, setEntranceKind] = useState<Entrance['kind']>('building');
  const [error, setError] = useState<string | null>(null);
  const drag = useRef<Drag | null>(null);
  const [dragView, setDragView] = useState<Drag | null>(null);

  // Our changes on their way to the server. Until every one is answered, `pending` (the map
  // as it will be) is what we show and build on: a copy of the place sent in between (for
  // something else) would be missing our latest change, and the next change made on it
  // would wipe that change out again.
  const inFlight = useRef(0);
  // What the map looked like when we last heard back, to tell our changes from anyone else's.
  const saved = useRef('');
  useEffect(() => {
    if (!place || inFlight.current) return;
    setPending(null);
    // Changed by something else (the map growing, a building made inside): the old steps
    // would undo that too, so they're forgotten.
    if (saved.current && saved.current !== signature(dataOf(place))) setHistory([]);
    saved.current = signature(dataOf(place));
  }, [place]);
  useEffect(() => {
    setHistory([]);
    setSelected(null);
    saved.current = '';
  }, [place?.id]);

  const outdoor = place?.kind === 'village' || place?.kind === 'wild' || place?.kind === 'blank';
  const items = outdoor ? OUTDOOR_ITEMS : INDOOR_ITEMS;
  // The map as the server has it (or will, once our changes arrive): what Undo goes back to.
  const settled: MapData | null = pending ?? (place ? dataOf(place) : null);
  const current: MapData | null = live ?? settled;
  const view = useMemo(() => (place && current ? { ...place, ...current } : place), [place, current]);
  const slack = 10 / scale;

  function send(next: MapData) {
    if (!place) return;
    const placeId = place.id;
    setPending(next);
    setLive(null);
    inFlight.current++;
    store.request('place:map', { placeId, ...next }).then(
      () => {
        setError(null);
        if (--inFlight.current === 0) {
          // The new map came before the answer: show it as the server has it.
          saved.current = signature(next);
          setPending(null);
        }
      },
      (e: Error) => {
        setError(e.message);
        if (--inFlight.current === 0) setPending(null);
      },
    );
  }

  function commit(next: MapData) {
    // (never the half-way copy of a drag: that's the change itself)
    if (!settled) return;
    const before = settled;
    setHistory((h) => [...h.slice(-49), before]);
    send(next);
  }

  function undo() {
    const prev = history[history.length - 1];
    if (!prev || !place) return;
    setHistory((h) => h.slice(0, -1));
    setSelected(null);
    send(prev);
  }

  const selectedFeature = selected !== null ? current?.features[selected] : undefined;
  const selectedFrame = selectedFeature ? frameOf(selectedFeature) : null;

  const mapTool: MapTool | null = !place || !current
    ? null
    : {
        down(at) {
          const data = current;
          if (tool === 'select') {
            if (selectedFrame && selected !== null) {
              const handle = rot({ x: 0, y: -selectedFrame.h / 2 - 26 / scale }, selectedFrame.a);
              if (Math.hypot(at.x - (selectedFrame.x + handle.x), at.y - (selectedFrame.y + handle.y)) < 14 / scale) {
                drag.current = { mode: 'rotate', index: selected, start: at, frame: selectedFrame, data };
                return true;
              }
              const cs = corners(selectedFrame);
              const corner = cs.findIndex((c) => Math.hypot(at.x - c.x, at.y - c.y) < 14 / scale);
              if (corner >= 0 && selectedFeature?.t !== 'door' && selectedFeature?.t !== 'window' && selectedFeature?.t !== 'well') {
                drag.current = { mode: 'corner', index: selected, corner, frame: selectedFrame, data };
                return true;
              }
            }
            const index = pickGrouped(data.features, at, slack, selected);
            if (index === null) {
              setSelected(null);
              return false;
            }
            setSelected(index);
            const frame = frameOf(data.features[index]);
            if (frame) drag.current = { mode: 'move', index, start: at, frame, data };
            return true;
          }
          if (tool === 'draw' || tool === 'wall') {
            // On the grid: rooms, buildings and walls start on a corner of squares.
            const start = toCorner(at);
            drag.current = { mode: tool === 'draw' ? 'rect' : 'wall', start, at: start };
            setDragView(drag.current);
            return true;
          }
          if (tool === 'door') {
            const wall = nearestWall(data.walls, at, slack * 1.5);
            if (wall === null) return false;
            // One square wide, on the side of a square (walls along grid lines).
            const [x1, y1, x2, y2] = data.walls[wall];
            const spot = Math.abs(y1 - y2) < 0.01 ? { x: Math.floor(at.x) + 0.5, y: y1 } : Math.abs(x1 - x2) < 0.01 ? { x: x1, y: Math.floor(at.y) + 0.5 } : at;
            commit(cutDoor(data, wall, spot, 1));
            return true;
          }
          if (tool === 'add') {
            const make = items[item] ?? Object.values(items)[0];
            const f = snapFeature(make(at));
            commit({ ...data, features: [...data.features, f], walls: [...data.walls, ...wallsFor(f)] });
            setSelected(data.features.length);
            setTool('select');
            return true;
          }
          if (tool === 'entrance') {
            const kind = ENTRANCES.find((e) => e.kind === entranceKind)!;
            commit({ ...data, entrances: [...data.entrances, { id: newEntranceId(data.entrances), name: kind.name, kind: entranceKind, ...(entranceKind === 'building' ? { building: 'house' as const } : {}), x: Math.floor(at.x) + 0.5, y: Math.floor(at.y) + 0.5, targetId: null }] });
            return true;
          }
          if (tool === 'erase') {
            const index = pick(data.features, at, slack);
            if (index !== null) {
              commit(removeFeature(data, index));
              setSelected(null);
              return true;
            }
            const wall = nearestWall(data.walls, at, slack);
            if (wall !== null) {
              commit({ ...data, walls: data.walls.filter((_, i) => i !== wall) });
              return true;
            }
            const entrance = data.entrances.findIndex((e) => Math.hypot(e.x - at.x, e.y - at.y) < Math.max(0.8, slack * 1.5));
            if (entrance >= 0) {
              commit({ ...data, entrances: data.entrances.filter((_, i) => i !== entrance) });
              return true;
            }
            return false;
          }
          return false;
        },
        move(at) {
          const d = drag.current;
          if (!d) return;
          if (d.mode === 'rect' || d.mode === 'wall') {
            // To a corner of squares; a wall runs straight along a grid line.
            const end = d.mode === 'wall' ? wallEnd(d.start, at) : toCorner(at);
            drag.current = { ...d, at: end };
            setDragView(drag.current);
            return;
          }
          const t = d as Exclude<Drag, { mode: 'rect' | 'wall' }>;
          const f = t.frame;
          let next: Frame;
          const kind = current.features[t.index].t;
          const askew = !squareTurn(f.a);
          if (t.mode === 'move') {
            if (askew) {
              // Furniture in a building that stands at an angle: whole squares along the
              // building's own lines, keeping its angle (it stays lined up with the room).
              const d = rot({ x: at.x - t.start.x, y: at.y - t.start.y }, -f.a);
              const step = rot({ x: Math.round(d.x), y: Math.round(d.y) }, f.a);
              next = { ...f, x: f.x + step.x, y: f.y + step.y };
            } else {
              // Whole squares at a time.
              next = snapFrame({ ...f, x: f.x + at.x - t.start.x, y: f.y + at.y - t.start.y }, kind);
            }
          } else if (t.mode === 'rotate') {
            const turn = Math.atan2(at.y - f.y, at.x - f.x) - Math.atan2(t.start.y - f.y, t.start.x - f.x);
            // Quarter turns, so it stays on the squares (its own, in a building at an angle).
            next = askew ? { ...f, a: f.a + Math.round(turn / (Math.PI / 2)) * (Math.PI / 2) } : snapFrame({ ...f, a: f.a + turn }, kind);
          } else {
            const opposite = corners(f)[((t as Extract<Drag, { mode: 'corner' }>).corner + 2) % 4];
            // The corner dragged goes to a corner of squares.
            const local = rot({ x: Math.round(at.x) - opposite.x, y: Math.round(at.y) - opposite.y }, -f.a);
            const round = kind === 'tree' || kind === 'column' || kind === 'debris';
            let w = Math.max(1, Math.abs(local.x));
            let h = Math.max(1, Math.abs(local.y));
            if (round) w = h = Math.max(w, h);
            const half = rot({ x: (Math.sign(local.x) * w) / 2, y: (Math.sign(local.y) * h) / 2 }, f.a);
            next = { x: opposite.x + half.x, y: opposite.y + half.y, w, h, a: f.a };
          }
          setLive(transformFeature(t.data, t.index, f, next));
        },
        up(at) {
          const d = drag.current;
          drag.current = null;
          setDragView(null);
          if (!d) return;
          if (d.mode === 'rect') {
            const a = d.start;
            const b = toCorner(at);
            if (Math.abs(a.x - b.x) < 1 || Math.abs(a.y - b.y) < 1) return;
            const poly = rectPoly(a, b);
            if (outdoor) {
              const name = `New ${BUILDING_TYPES.find((t) => t.type === building)?.label.toLowerCase() ?? 'building'}`;
              // A walk-in building: rooms, furniture, a front door at the bottom.
              const seed = Math.floor(Math.random() * 2 ** 31);
              const used = new Set(current.features.flatMap((f) => (f.t === 'building' && f.id ? [f.id] : [])));
              let bid = `d${seed % 100000}`;
              while (used.has(bid)) bid += 'x';
              const made = makeBuilding(makeRng(seed), {
                id: bid,
                type: building,
                c: { x: (poly[0].x + poly[2].x) / 2, y: (poly[0].y + poly[2].y) / 2 },
                u: { x: 1, y: 0 },
                n: { x: 0, y: -1 },
                W: Math.max(3, Math.round(poly[2].x - poly[0].x)),
                D: Math.max(3, Math.round(poly[2].y - poly[0].y)),
                shape,
                roof,
                ruined: building === 'ruin',
              });
              if (overlapsBuilding(made.footprint, current.features)) {
                setError('There is already a building there. Draw it on open ground, or erase the old one first.');
                return;
              }
              // Trees where the building now stands are cut down.
              const cut = (f: Feature) => f.t === 'tree' && made.footprint.some((fp) => {
                const xs = fp.map((q) => q.x);
                const ys = fp.map((q) => q.y);
                return f.x > Math.min(...xs) - 0.5 && f.x < Math.max(...xs) + 0.5 && f.y > Math.min(...ys) - 0.5 && f.y < Math.max(...ys) + 0.5;
              });
              commit({
                ...current,
                features: [...current.features.filter((f) => !cut(f)), made.building, ...made.inside],
                entrances: [...current.entrances, { id: newEntranceId(current.entrances), name, kind: 'building', building, x: made.door.outside.x, y: made.door.outside.y, targetId: null, embedded: true, bid }],
              });
            } else {
              commit({ ...current, features: [...current.features, { t: 'floor', poly, material }], walls: [...current.walls, ...edgesOf(poly)] });
            }
            return;
          }
          if (d.mode === 'wall') {
            // Where the pointer let go (a quick drag may not have reported moving at all).
            const end = wallEnd(d.start, at);
            if (Math.hypot(end.x - d.start.x, end.y - d.start.y) < 0.5) return;
            commit({ ...current, walls: [...current.walls, [d.start.x, d.start.y, end.x, end.y]] });
            return;
          }
          if (live) commit(live);
        },
        overlay(px) {
          const out = [];
          const f = selectedFeature && live ? live.features[selected!] : selectedFeature;
          const frame = f ? frameOf(f) : null;
          if (tool === 'select' && frame) {
            const cs = corners(frame);
            const handle = rot({ x: 0, y: -frame.h / 2 - 26 * px }, frame.a);
            const top = rot({ x: 0, y: -frame.h / 2 }, frame.a);
            out.push(<polygon key="sel" className="edit-outline" points={cs.map((c) => `${c.x},${c.y}`).join(' ')} />);
            out.push(<line key="stem" className="edit-outline" x1={frame.x + top.x} y1={frame.y + top.y} x2={frame.x + handle.x} y2={frame.y + handle.y} />);
            out.push(<circle key="rot" className="edit-handle" cx={frame.x + handle.x} cy={frame.y + handle.y} r={8 * px} />);
            if (f?.t !== 'door' && f?.t !== 'window' && f?.t !== 'well') cs.forEach((c, i) => out.push(<rect key={`c${i}`} className="edit-handle" x={c.x - 6 * px} y={c.y - 6 * px} width={12 * px} height={12 * px} />));
          }
          if (dragView?.mode === 'rect') {
            const poly = rectPoly(dragView.start, dragView.at);
            out.push(<polygon key="draft" className="edit-draft" points={poly.map((c) => `${c.x},${c.y}`).join(' ')} />);
          }
          if (dragView?.mode === 'wall') out.push(<line key="wall" className="edit-line" x1={dragView.start.x} y1={dragView.start.y} x2={dragView.at.x} y2={dragView.at.y} />);
          return <g className="edit-overlay">{out}</g>;
        },
      };

  function changeSelected(patch: Partial<Feature>) {
    if (selected === null || !current) return;
    const features = current.features.slice();
    features[selected] = { ...features[selected], ...patch } as Feature;
    commit({ ...current, features });
  }

  /**
   * Adds a wing to the selected building: it is made again with one more piece at the back
   * (plain → L, L or T → U), same front, kind and roof; its rooms and furniture are redone.
   */
  function addWing() {
    if (selected === null || !current) return;
    const b = current.features[selected];
    if (b.t !== 'building' || !b.id) return;
    const bid = b.id;
    const shape = nextWing(b);
    if (!shape) return;
    const main = b.parts?.[0] ?? (() => {
      const [p0, p1, p2] = b.poly;
      return { x: (p0.x + p2.x) / 2, y: (p0.y + p2.y) / 2, w: Math.hypot(p1.x - p0.x, p1.y - p0.y), h: Math.hypot(p2.x - p1.x, p2.y - p1.y), a: Math.atan2(p1.y - p0.y, p1.x - p0.x) };
    })();
    const c = { x: main.x, y: main.y };
    const u = { x: Math.cos(main.a), y: Math.sin(main.a) };
    const n0 = { x: -u.y, y: u.x };
    // The front is where the door is: the building's own "down" points away from it.
    const door = current.entrances.find((e) => e.bid === bid && e.kind === 'building');
    const n = door && (door.x - c.x) * n0.x + (door.y - c.y) * n0.y > 0 ? { x: -n0.x, y: -n0.y } : n0;
    const ups = current.entrances.find((e) => e.bid === bid && e.kind === 'up');
    const down = current.entrances.find((e) => e.bid === bid && e.kind === 'deeper');
    const seed = b.spec?.seed ?? Math.floor(Math.random() * 2 ** 31);
    const made = makeBuilding(makeRng(seed), {
      id: bid, type: b.type, c, u, n, W: main.w, D: main.h, shape, roof: b.roof ?? 'wood',
      ...(b.label ? { label: b.label } : {}), ...(b.ruined ? { ruined: true } : {}),
      cellar: !!down, upstairs: !!ups, seed,
    });
    if (overlapsBuilding(made.footprint, current.features, bid)) {
      setError('No room for another wing: it would run into the building behind.');
      return;
    }
    const features = current.features.filter((f) => f !== b && f.bid !== bid && !(f.t === 'tree' && made.footprint.some((fp) => pointIn({ x: f.x, y: f.y }, fp))));
    const at = features.length;
    commit({
      ...current,
      features: [...features, made.building, ...made.inside],
      entrances: current.entrances.map((e) =>
        e === ups && made.upstairs ? { ...e, ...made.upstairs, targetId: null } : e === down && made.cellar ? { ...e, ...made.cellar } : e,
      ),
    });
    setSelected(at);
  }

  function rotateSelected() {
    if (selected === null || !current || !selectedFrame) return;
    commit(transformFeature(current, selected, selectedFrame, { ...selectedFrame, a: selectedFrame.a + Math.PI / 2 }));
  }

  function deleteSelected() {
    if (selected === null || !current) return;
    commit(removeFeature(current, selected));
    setSelected(null);
  }

  return {
    view,
    mapTool,
    outdoor,
    tool,
    setTool: (t: ToolKind) => {
      setTool(t);
      if (t !== 'select') setSelected(null);
    },
    items: Object.keys(items),
    item: item || Object.keys(items)[0],
    setItem,
    building,
    setBuilding,
    roof,
    setRoof,
    shape,
    setShape,
    material,
    setMaterial,
    entranceKind,
    setEntranceKind,
    selectedFeature,
    changeSelected,
    addWing,
    rotateSelected,
    deleteSelected,
    undo,
    canUndo: history.length > 0,
    error,
    clearError: () => setError(null),
  };
}

export type MapEditorState = ReturnType<typeof useMapEditor>;

const TOOLS: { tool: ToolKind; label: string; outdoor?: string; hint: string; hintIndoor?: string }[] = [
  { tool: 'select', label: 'Select', hint: 'Tap something to select it. Drag it to move it, drag a corner to resize it, drag the round handle to turn it. Everything snaps to the 5 ft squares.' },
  { tool: 'draw', label: 'Building', outdoor: 'Building', hint: 'Drag on the map to draw a building. It gets rooms, furniture and a front door at the bottom; the party can walk in.', hintIndoor: 'Drag on the map to draw a room: a floor with walls around it. Use Door to cut doorways.' },
  { tool: 'wall', label: 'Wall', hint: 'Drag to draw a wall along the grid lines. Walls stop players walking through.' },
  { tool: 'door', label: 'Door', hint: 'Tap a wall to cut a doorway with a door in it, one square wide.' },
  { tool: 'add', label: 'Add', hint: 'Choose a thing, then tap the map to put it down.' },
  { tool: 'entrance', label: 'Way in', hint: 'Tap the map to add a way into another place (a door, cave, stairs).' },
  { tool: 'erase', label: 'Erase', hint: 'Tap something to remove it: furniture, trees, buildings, walls or ways in.' },
];

/** The editor's controls (in the DM's side panel while editing). */
export function MapEditorPanel({ editor, onDone }: { editor: MapEditorState; onDone: () => void }) {
  const t = TOOLS.find((x) => x.tool === editor.tool)!;
  const f = editor.selectedFeature;
  return (
    <div className="stack-sm" data-testid="map-editor">
      <div className="selected-head">
        <strong className="grow">Editing the map</strong>
        <button className="button small" disabled={!editor.canUndo} onClick={editor.undo} data-testid="edit-undo">
          <Icon name="undo" size={18} />
          Undo
        </button>
        <button className="button small primary" onClick={onDone} data-testid="edit-done">
          Done
        </button>
      </div>
      <div className="tool-grid">
        {TOOLS.map((x) => (
          <button key={x.tool} className={`button small ${editor.tool === x.tool ? 'on' : ''}`} onClick={() => editor.setTool(x.tool)} data-testid={`tool-${x.tool}`}>
            {x.tool === 'draw' && !editor.outdoor ? 'Room' : x.label}
          </button>
        ))}
      </div>
      <p className="hint">{!editor.outdoor && t.hintIndoor ? t.hintIndoor : t.hint}</p>
      {editor.tool === 'draw' && editor.outdoor && (
        <>
          <label className="inline-label">
            Kind
            <select value={editor.building} onChange={(e) => editor.setBuilding(e.target.value as BuildingType)} aria-label="Kind of building">
              {BUILDING_TYPES.map((b) => (
                <option key={b.type} value={b.type}>
                  {b.label}
                </option>
              ))}
            </select>
          </label>
          <label className="inline-label">
            Shape
            <select value={editor.shape} onChange={(e) => editor.setShape(e.target.value as Shape)} aria-label="Shape of building">
              {SHAPES.map((x) => (
                <option key={x.shape} value={x.shape}>
                  {x.label}
                </option>
              ))}
            </select>
          </label>
          <label className="inline-label">
            Roof
            <select value={editor.roof} onChange={(e) => editor.setRoof(e.target.value as Roof)}>
              {ROOFS.map((r) => (
                <option key={r.roof} value={r.roof}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
      {editor.tool === 'draw' && !editor.outdoor && (
        <label className="inline-label">
          Floor
          <select value={editor.material} onChange={(e) => editor.setMaterial(e.target.value as FloorMaterial)}>
            {MATERIALS.map((m) => (
              <option key={m.material} value={m.material}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {editor.tool === 'add' && (
        <div className="chip-row" data-testid="add-items">
          {editor.items.map((name) => (
            <button key={name} className={`chip ${editor.item === name ? 'on' : ''}`} onClick={() => editor.setItem(name)}>
              {name}
            </button>
          ))}
        </div>
      )}
      {editor.tool === 'entrance' && (
        <label className="inline-label">
          Kind
          <select value={editor.entranceKind} onChange={(e) => editor.setEntranceKind(e.target.value as Entrance['kind'])}>
            {ENTRANCES.map((e) => (
              <option key={e.kind} value={e.kind}>
                {e.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {editor.tool === 'select' && f && (
        <div className="card stack-sm" data-testid="edit-selected">
          <strong>{f.t === 'furniture' ? f.kind : f.t === 'building' ? (f.label ?? BUILDING_TYPES.find((b) => b.type === f.type)?.label) : f.t === 'column' ? (f.round ? 'statue' : 'pillar') : f.t}</strong>
          {f.t === 'building' && (
            <>
              <label className="inline-label">
                Kind
                <select value={f.type} onChange={(e) => editor.changeSelected({ type: e.target.value as BuildingType })}>
                  {BUILDING_TYPES.map((b) => (
                    <option key={b.type} value={b.type}>
                      {b.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="inline-label">
                Roof
                <select value={f.roof ?? 'wood'} onChange={(e) => editor.changeSelected({ roof: e.target.value as Roof })}>
                  {ROOFS.map((r) => (
                    <option key={r.roof} value={r.roof}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="row check-row">
                <input type="checkbox" checked={!!f.ruined} onChange={(e) => editor.changeSelected({ ruined: e.target.checked || undefined })} /> Ruined
              </label>
              <p className="hint" data-testid="edit-inside-hint">Tap again to pick the furniture inside.</p>
              {f.id && nextWing(f) && (
                <button className="button" onClick={editor.addWing} data-testid="add-wing">
                  Add a wing
                </button>
              )}
            </>
          )}
          {f.t === 'floor' && (
            <label className="inline-label">
              Floor
              <select value={f.material ?? 'wood'} onChange={(e) => editor.changeSelected({ material: e.target.value as FloorMaterial })}>
                {MATERIALS.map((m) => (
                  <option key={m.material} value={m.material}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {f.t === 'field' && (
            <div className="segmented">
              {(['soil', 'green', 'gold'] as const).map((c) => (
                <button key={c} className={(f.crop ?? 'soil') === c ? 'on' : ''} onClick={() => editor.changeSelected({ crop: c })}>
                  {c === 'soil' ? 'Ploughed' : c === 'green' ? 'Young crops' : 'Ripe grain'}
                </button>
              ))}
            </div>
          )}
          {f.t === 'puddle' && (
            <div className="segmented">
              {(['water', 'mud', 'blood'] as const).map((k) => (
                <button key={k} className={(f.kind ?? 'water') === k ? 'on' : ''} onClick={() => editor.changeSelected({ kind: k })}>
                  {k[0].toUpperCase() + k.slice(1)}
                </button>
              ))}
            </div>
          )}
          {(f.t === 'rug' || f.t === 'stall') && (
            <div className="swatches">
              {(f.t === 'rug' ? RUG_COLORS : ['#b5523b', '#3f6fa0', '#c9a23a', '#5d8a4e', '#8b4f8f']).map((c) => (
                <button key={c} className={`swatch ${f.color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => editor.changeSelected({ color: c })} aria-label={`Colour ${c}`} />
              ))}
            </div>
          )}
          <div className="button-row">
            <button className="button small" onClick={editor.rotateSelected}>
              <Icon name="rotate" size={18} />
              Turn 90°
            </button>
            <button className="button small danger" onClick={editor.deleteSelected} data-testid="edit-delete">
              Remove
            </button>
          </div>
        </div>
      )}
      {editor.error && (
        <p className="error" onClick={editor.clearError}>
          {editor.error}
        </p>
      )}
      <p className="hint">Changes are saved and shown to everyone straight away.</p>
    </div>
  );
}
