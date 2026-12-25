// The inside of every building, room by room, over many seeds: every kind alone, its floor above,
// and all those standing at an angle in villages and towns, in any country. Nothing goes through a
// wall or into something else, doors, stairs and windows stay clear, every room can be walked
// through and everything in it reached, and things stand as people would have them: beds with
// their head to the wall, chairs drawn up to something, a chimney over every fire.
// REPORT=1 prints how many of each fault there are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateFor, generatePlace } from '../../shared/generate.ts';
import type { Point } from '../../shared/geometry.ts';
import { inBuilding, type BuildingType, type Feature, type Place } from '../../shared/places.ts';
import { pointInPoly } from '../../shared/shapes.ts';
import { buildingTurns } from '../../client/src/map/clutter.ts';
import { gapsOf, settle } from '../../client/src/map/settle.ts';

type Building = Extract<Feature, { t: 'building' }>;
type Furniture = Extract<Feature, { t: 'furniture' }>;
type Got = { features: Feature[]; entrances: Place['entrances'] };
const ctx = (over: object = {}) => ({ level: 3, size: 'medium', description: '', mood: 'peaceful', ...over }) as Place['context'];

/** How big the packs' pictures are (squares), for what really shows: the rest fills its box. */
const DRAWN: Record<string, [number, number]> = {
  anvil: [0.84, 0.49], armchair: [0.86, 0.74], barrel: [0.76, 0.76], basket: [0.44, 0.44], bed: [1.1, 1.85], bench: [2.05, 0.45], bucket: [0.5, 0.64], cauldron: [0.67, 0.59],
  chair: [0.6, 0.6], chest: [0.72, 0.47], coal: [0.57, 0.6], crate: [0.8, 0.55], cupboard: [1.04, 0.43], desk: [1.54, 0.8], 'farm tools': [0.3, 1.39], firewood: [1.88, 0.49],
  grindstone: [0.63, 0.8], hearth: [1.3, 0.51], keg: [1.12, 0.84], pew: [1.6, 0.4], 'plant pot': [0.29, 0.29], pottery: [0.28, 0.3], quench: [0.66, 0.86], rack: [1.6, 0.4], sack: [0.96, 0.67],
  shelf: [1.54, 0.46], stool: [0.46, 0.47], table: [1.87, 1.18], 'tool rack': [0.9, 0.89], urn: [0.4, 0.4], 'wine rack': [1.57, 0.53], workbench: [1.98, 1], bellows: [2.46, 1.25], cat: [0.2, 0.68], dog: [0.32, 1],
  goods: [0.95, 0.99], 'milk churn': [0.46, 0.44], counter: [1.91, 0.74], altar: [1.75, 0.9], trough: [1.02, 0.43], stall: [1.73, 2.51], millstone: [1.79, 1.79], horse: [0.69, 2.56], ox: [0.8, 2.5], oven: [1.77, 1.03], stores: [1.99, 1], heap: [1.96, 1.98], hay: [1.32, 0.72], pig: [0.43, 0.96], goat: [0.35, 0.96], sheep: [0.41, 0.86], 'fish basket': [0.62, 0.46],
};
const SEATS = new Set(['chair', 'stool', 'armchair', 'bench', 'pew', 'throne']);
/** What one steps over or sits on: the rest is in the way. */
const UNDERFOOT = new Set([...SEATS, 'bedroll', 'hay', 'tools', 'bones', 'rubble', 'cat', 'dog', 'chicken', 'partition', 'townsfolk']);
const SIT_AT = new Set(['table', 'long table', 'desk', 'workbench', 'counter', 'bar', 'hearth', 'side table', 'millstone', 'altar', 'barrels', 'grindstone']);
const TALL = new Set(['shelf', 'cupboard', 'wine rack', 'rack', 'tool rack', 'stores', 'heap', 'oven', 'forge', 'hearth', 'bellows']);
/** Things with a back, that belongs against a wall (or against a row of the same). */
const BACKED = new Set(['shelf', 'cupboard', 'wine rack', 'rack', 'hearth', 'oven', 'forge', 'firewood', 'tool rack']);
/** Things people come up to: a square beside them has to be reached. */
const USED = new Set(['bed', 'chest', 'hearth', 'oven', 'forge', 'anvil', 'workbench', 'desk', 'table', 'long table', 'cupboard', 'shelf', 'wine rack', 'rack', 'counter', 'grindstone', 'altar', 'stall']);
/** Loose stores: beside a wall or another thing, never lost in the middle of the floor. */
const STORED = new Set(['barrel', 'crate', 'sack', 'basket', 'bucket', 'goods', 'coal', 'urn', 'plant pot', 'pottery', 'barrels', 'crates', 'stores', 'heap', 'keg', 'chest', 'farm tools', 'milk churn', 'fish basket']);
const FIRES = new Set(['hearth', 'oven', 'forge']);

const SKIN = 0.15;
/** How deep two turned boxes overlap (0: not at all). */
function overlap(a: Point[], b: Point[]) {
  let least = Infinity;
  for (const poly of [a, b])
    for (let i = 0; i < 2; i++) {
      const d = Math.hypot(poly[i + 1].x - poly[i].x, poly[i + 1].y - poly[i].y);
      const n = { x: (poly[i + 1].x - poly[i].x) / d, y: (poly[i + 1].y - poly[i].y) / d };
      const span = (q: Point[]) => {
        const v = q.map((p) => p.x * n.x + p.y * n.y);
        return [Math.min(...v), Math.max(...v)];
      };
      const [a0, a1] = span(a);
      const [b0, b1] = span(b);
      least = Math.min(least, Math.min(a1, b1) - Math.max(a0, b0));
    }
  return Math.max(0, least);
}
const boxAt = (f: { x: number; y: number; a: number }, w: number, h: number): Point[] =>
  [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => ({ x: f.x + Math.cos(f.a) * i * (w / 2) - Math.sin(f.a) * j * (h / 2), y: f.y + Math.sin(f.a) * i * (w / 2) + Math.cos(f.a) * j * (h / 2) }));

/** Everything wrong inside one building: a word for each fault, and where; `gaps`: what the drawing keeps each thing clear of. */
function faults(place: Got, b: Building, gaps: ReturnType<typeof gapsOf>): string[] {
  const out: string[] = [];
  const own = place.features.filter((f) => (f as { bid?: string }).bid === b.id);
  // Its own frame: the main part's front left corner, along the front (x) and back (y), in whole squares.
  const [o, p, , q] = b.poly;
  const len = (a: Point, c: Point) => Math.hypot(c.x - a.x, c.y - a.y);
  const u = { x: (p.x - o.x) / len(o, p), y: (p.y - o.y) / len(o, p) };
  const n = { x: (q.x - o.x) / len(o, q), y: (q.y - o.y) / len(o, q) };
  const local = (w: Point) => ({ x: (w.x - o.x) * u.x + (w.y - o.y) * u.y, y: (w.x - o.x) * n.x + (w.y - o.y) * n.y });
  const turned = (a: number) => {
    // (what points along +y of a thing, its front, seen in this frame)
    const f = { x: -Math.sin(a), y: Math.cos(a) };
    return Math.atan2(-(f.x * u.x + f.y * u.y), f.x * n.x + f.y * n.y);
  };
  const put = <T extends { x: number; y: number; a: number }>(f: T): T => ({ ...f, ...local(f), a: turned(f.a) });
  const say = (what: string, f?: { x: number; y: number; kind?: string }) => out.push(`${what}${f ? ` (${f.kind ?? ''} at ${f.x.toFixed(1)},${f.y.toFixed(1)})` : ''}`);
  const walls = (b.walls ?? []).map((w) => [local({ x: w[0], y: w[1] }), local({ x: w[2], y: w[3] })]);
  const rooms = own.filter((f): f is Extract<Feature, { t: 'floor' }> => f.t === 'floor' && !!f.room && f.room !== 'porch' && !f.raised).map((f) => ({ name: f.room!, poly: f.poly.map(local) }));
  // (the piece of a bay's floor is part of the room it opens off)
  const bayFloor = (poly: Point[]) => poly.some((c) => [c.x, c.y].some((v) => Math.abs(v * 2 - Math.round(v * 2)) > 0.02));
  const roomAt = (at: Point) => rooms.find((r) => pointInPoly(at, r.poly));
  const all = own.filter((f): f is Furniture => f.t === 'furniture' && f.kind !== 'townsfolk' && f.kind !== 'partition' && inBuilding(b, f));
  const things = all.map(put);
  const doors = own.filter((f): f is Extract<Feature, { t: 'door' }> => f.t === 'door').map(put);
  const windows = own.filter((f): f is Extract<Feature, { t: 'window' }> => f.t === 'window').map(put);
  const stairs = own.filter((f): f is Extract<Feature, { t: 'stairs' }> => f.t === 'stairs').map(put);
  const columns = own.filter((f): f is Extract<Feature, { t: 'column' }> => f.t === 'column').map((c) => ({ ...local(c), r: c.r }));
  // (each picture as the screens draw it: at its own size, kept off the walls and its neighbours)
  const boxes = things.map((f, i) => {
    const [w, h] = DRAWN[f.kind] ?? [f.w, f.h];
    const k = Math.min(1, (f.w + 0.15) / w, (f.h + 0.15) / h);
    const box = settle(f.kind, { x: (-w * k) / 2, y: (-h * k) / 2, w: w * k, h: h * k }, f.w, f.h, gaps(all[i]));
    const { x, y, a } = all[i];
    const seen = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([p, q]) => {
      const [dx, dy] = [box.x + box.w * p, box.y + box.h * q];
      return local({ x: x + Math.cos(a) * dx - Math.sin(a) * dy, y: y + Math.sin(a) * dx + Math.cos(a) * dy });
    });
    return { f, seen, whole: boxAt({ ...f, a: Math.round(f.a / (Math.PI / 2)) * (Math.PI / 2) }, f.w, f.h) };
  });
  const seat = (k: string) => SEATS.has(k);
  const covers = (box: Point[], at: Point) => pointInPoly(at, box);

  // ---- through walls, into each other ----
  for (const { f, seen } of boxes) {
    if (!roomAt(f)) say('outside its room', f);
    if (seen.some((c) => walls.some(([a, e]) => (f.kind !== 'bar' && crosses(f, { x: c.x + (f.x - c.x) * 0.06, y: c.y + (f.y - c.y) * 0.06 }, a, e)) || (!SEATS.has(f.kind) && f.kind !== 'bar' && f.kind !== 'long table' && apart(c, a, e) < 0.07)))) say('over a wall', f);
    // (a bar fades out at the end that runs into its wall)
    for (const c of columns) if (overlap(seen, boxAt({ ...c, a: 0 }, 0.7, 0.7)) > SKIN) say('in a pillar', f);
    for (const s of stairs) if (overlap(seen, boxAt(s, s.h, s.w).map((c) => c)) > SKIN && overlap(seen, boxAt(s, s.w, s.h)) > SKIN) say('on the stairs', f);
  }
  const beasts = new Set(['horse', 'ox', 'trough']);
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const [a, c] = [boxes[i], boxes[j]];
      if (Math.hypot(a.f.x - c.f.x, a.f.y - c.f.y) > 4) continue;
      // (a seat is drawn up under its table; a beast stands on its straw; what serves a bar is up against it)
      if (seat(a.f.kind) !== seat(c.f.kind) || (a.f.kind === 'stall' && beasts.has(c.f.kind)) || (c.f.kind === 'stall' && beasts.has(a.f.kind)) || (beasts.has(a.f.kind) && beasts.has(c.f.kind)) || a.f.kind === 'bar' || c.f.kind === 'bar') continue;
      const deep = overlap(a.seen, c.seen);
      if (deep > SKIN) say(`into a ${c.f.kind}`, process.env.REPORT ? { ...a.f, kind: `${a.f.kind} ${deep.toFixed(2)}` } : a.f);
    }

  // ---- doors, windows, stairs ----
  const beside = (f: { x: number; y: number; a: number; w: number }) => {
    const pts: Point[] = [];
    for (let t = -(Math.round(f.w) - 1) / 2; t <= (Math.round(f.w) - 1) / 2 + 1e-9; t++) for (const s of [-0.5, 0.5]) pts.push({ x: f.x + Math.cos(f.a) * t - Math.sin(f.a) * s, y: f.y + Math.sin(f.a) * t + Math.cos(f.a) * s });
    return pts;
  };
  for (const d of doors) for (const at of beside(d)) for (const { f, whole } of boxes) if (covers(whole, at)) say('in front of a door', f);
  for (const w of windows) for (const at of beside(w)) for (const { f, whole } of boxes) if (TALL.has(f.kind) && covers(whole, at)) say('in front of a window', f);

  // ---- getting about: from the way in, square by square ----
  const x0 = Math.min(...rooms.flatMap((r) => r.poly.map((c) => c.x)));
  const y0 = Math.min(...rooms.flatMap((r) => r.poly.map((c) => c.y)));
  const x1 = Math.max(...rooms.flatMap((r) => r.poly.map((c) => c.x)));
  const y1 = Math.max(...rooms.flatMap((r) => r.poly.map((c) => c.y)));
  const key = (x: number, y: number) => `${x},${y}`;
  const open = new Map<string, { at: Point; room: (typeof rooms)[number] }>();
  const floor = new Map<string, (typeof rooms)[number]>();
  for (let y = Math.floor(y0 + 1e-6); y < y1; y++)
    for (let x = Math.floor(x0 + 1e-6); x < x1; x++) {
      const at = { x: x + 0.5, y: y + 0.5 };
      const room = roomAt(at);
      if (!room) continue;
      floor.set(key(x, y), room);
      if (boxes.some(({ f, whole }) => !UNDERFOOT.has(f.kind) && covers(whole, at)) || columns.some((c) => Math.hypot(c.x - at.x, c.y - at.y) < c.r)) continue;
      if (stairs.some((s) => covers(boxAt(s, s.w - 0.1, s.h - 0.1), at) || covers(boxAt(s, s.h - 0.1, s.w - 0.1), at))) continue;
      open.set(key(x, y), { at, room });
    }
  const front = doors.find((d) => Math.abs(d.y) < 0.05 && beside(d).some((at) => !roomAt(at)));
  const from = (front ? beside(front) : stairs.flatMap((s) => [[0, 1.5], [0, -1.5], [1, 0], [-1, 0]].map(([dx, dy]) => ({ x: s.x + dx, y: s.y + dy })))).filter((at) => open.has(key(Math.floor(at.x), Math.floor(at.y))));
  const seen = new Set(from.map((at) => key(Math.floor(at.x), Math.floor(at.y))));
  const todo = [...seen];
  while (todo.length) {
    const { at } = open.get(todo.pop()!)!;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const k = key(Math.floor(at.x + dx), Math.floor(at.y + dy));
      if (seen.has(k) || !open.has(k) || walls.some(([a, e]) => crosses(at, { x: at.x + dx, y: at.y + dy }, a, e))) continue;
      seen.add(k);
      todo.push(k);
    }
  }
  for (const d of doors) for (const at of beside(d)) if (roomAt(at) && open.has(key(Math.floor(at.x), Math.floor(at.y))) && !seen.has(key(Math.floor(at.x), Math.floor(at.y)))) say('a door that cannot be reached', d);
  for (const { f, whole } of boxes) {
    if (!USED.has(f.kind)) continue;
    const room = roomAt(f);
    const near = [...seen].some((k) => {
      const at = open.get(k)!;
      if (at.room !== room) return false;
      return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => covers(whole, { x: at.at.x + dx, y: at.at.y + dy }));
    });
    if (!near) say('out of reach', f);
  }

  // ---- how things stand ----
  const wallBy = (at: Point, dx: number, dy: number, far = 0.75) => walls.some(([a, e]) => crosses(at, { x: at.x + dx * far, y: at.y + dy * far }, a, e));
  for (const { f, whole } of boxes) {
    const back = { x: Math.sin(f.a), y: -Math.cos(f.a) };
    const atBack = { x: f.x + back.x * (f.h / 2 - 0.5), y: f.y + back.y * (f.h / 2 - 0.5) };
    if (f.kind === 'bed' && !wallBy(atBack, back.x, back.y)) say('a bed with its head off the wall', f);
    if (BACKED.has(f.kind) && !(f.kind === 'firewood' && things.some((o) => o.kind === 'hearth' && Math.hypot(o.x - f.x, o.y - f.y) < 2.1)) && !wallBy(atBack, back.x, back.y)) say('its back to nothing', f);
    if (STORED.has(f.kind)) {
      const touches = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
        const reach = (Math.abs(Math.cos(f.a)) > 0.7 === (dx !== 0) ? f.w : f.h) / 2;
        const at = { x: f.x + dx * (reach + 0.4), y: f.y + dy * (reach + 0.4) };
        return walls.some(([a, e]) => apart(f, a, e) < reach + 0.5) || boxes.some((c) => c.f !== f && !UNDERFOOT.has(c.f.kind) && covers(c.whole, at)) || columns.some((c) => Math.hypot(c.x - at.x, c.y - at.y) < 0.6);
      });
      if (!touches) say('lost in the middle of the floor', f);
    }
    if (f.kind === 'chair' || f.kind === 'stool') {
      const to = { x: -back.x, y: -back.y };
      const sees = [0.9, 1.4].some((d) => boxes.some((c) => SIT_AT.has(c.f.kind) && covers(c.whole, { x: f.x + to.x * d, y: f.y + to.y * d })));
      if (!sees) say('a seat facing nothing', f);
    }
    if ((f.kind === 'table' || f.kind === 'long table' || f.kind === 'desk') && !boxes.some((c) => seat(c.f.kind) && Math.hypot(c.f.x - f.x, c.f.y - f.y) < Math.max(f.w, f.h) / 2 + 1.2)) say('nothing to sit on at it', f);
  }

  // ---- rooms: none bare, none crammed, each with what it is for ----
  for (const r of rooms) {
    if (bayFloor(r.poly)) continue;
    // (a room of more than one part counts as one)
    const inside = things.filter((f) => roomAt(f)?.name === r.name && (pointInPoly(f, r.poly) || /nave|barn|main room|shop floor|common room/.test(r.name)));
    const what = inside.length + stairs.filter((f) => pointInPoly(f, r.poly)).length;
    const area = [...floor.values()].filter((x) => x === r).length;
    if (r.poly.length > 4 ? area >= 6 && what < (area < 10 ? 1 : 2) : what < (area < 6 ? 0 : area < 13 ? 2 : 3)) say(`a bare ${r.name}`, r.poly[0]);
    const free = [...open.values()].filter((x) => x.room === r).length;
    if (area >= 6 && free < area * (area < 13 ? 0.29 : 0.34)) say(`a crammed ${r.name}`, r.poly[0]);
    if (area < (r.poly.length > 4 ? 9 : 8)) continue;
    const has = (...kinds: string[]) => inside.some((f) => kinds.includes(f.kind));
    const need: Record<string, string[][]> = {
      'main room': [rooms.some((x) => x.name === 'kitchen') ? ['bed', 'table', 'hearth'] : ['hearth', 'oven'], area < 14 ? ['table', 'long table', 'hearth'] : ['table', 'long table']],
      kitchen: [['oven', 'hearth'], area < 13 ? ['counter', 'table', 'cauldron', 'cupboard', 'shelf', 'basket', 'sack', 'barrel'] : ['counter', 'table']],
      bedroom: [['bed']],
      'guest room': [['bed']],
      'living room': [area < (stairs.length ? 13 : 10) ? ['bed', 'table', 'chest', 'basket'] : ['bed'], area < 10 ? ['table', 'hearth', 'chest', 'cupboard', 'basket'] : ['table', 'hearth']],
      barracks: [['bed']],
      forge: [['forge'], ['anvil'], ['quench'], ['bellows']],
      workshop: [area < 10 ? ['workbench', 'tool rack'] : ['workbench']],
      'shop floor': [['counter']],
      nave: [['altar'], ['pew']],
      stable: [area < 17 ? ['stall', 'hay', 'firewood', 'workbench'] : ['stall']],
      'mill floor': [['millstone']],
      'great hall': [['table', 'long table'], ['hearth']],
      'guard room': [['rack'], ['table']],
      office: [['desk']],
      study: [['desk']],
      library: [['shelf']],
    };
    // (a cross's transept and an apse's chancel are the nave too)
    if (r.name === 'nave' && rooms.some((x) => x !== r && x.name === 'nave')) continue;
    for (const kinds of need[r.name] ?? []) if (!has(...kinds)) say(`a ${r.name} without a ${kinds[0]}`, r.poly[0]);
  }
  // (a bay that nobody uses)
  for (const part of b.parts ?? []) if (part.round && part.w > 3.2) {
    const c = local(part);
    if (!things.some((f) => Math.hypot(f.x - c.x, f.y - c.y) < part.w / 2 + 0.3 && !pointInMain(f, len(o, p), len(o, q)))) say('an empty bay', c);
  }

  // ---- fires and chimneys ----
  if (b.chimneys) for (const f of things) if (FIRES.has(f.kind) && !b.chimneys.some((c) => Math.hypot(local(c).x - f.x, local(c).y - f.y) < 1.6)) say('a fire with no chimney over it', f);
  return out;
}
const pointInMain = (f: Point, W: number, D: number) => f.x > 0 && f.x < W && f.y > 0 && f.y < D;
/** How far a point is from the wall c-d. */
function apart(p: Point, c: Point, d: Point) {
  const l = (d.x - c.x) ** 2 + (d.y - c.y) ** 2;
  const t = l ? Math.max(0, Math.min(1, ((p.x - c.x) * (d.x - c.x) + (p.y - c.y) * (d.y - c.y)) / l)) : 0;
  return Math.hypot(p.x - c.x - (d.x - c.x) * t, p.y - c.y - (d.y - c.y) * t);
}
/** Whether a-b crosses c-d. */
function crosses(a: Point, b: Point, c: Point, d: Point) {
  const den = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
  if (Math.abs(den) < 1e-9) return false;
  const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / den;
  const s = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / den;
  return t > 0 && t < 1 && s > -1e-6 && s < 1 + 1e-6;
}

const TYPES: BuildingType[] = ['house', 'farm', 'smithy', 'shop', 'inn', 'temple', 'hall', 'keep', 'mill', 'stable', 'tower'];
const kindOf = (fault: string) => fault.replace(/ \(.*/, '');

/** Every fault in many buildings, by what it is; and how many buildings that was. */
function survey(alone: number, places: number) {
  const found = new Map<string, string[]>();
  let buildings = 0;
  const look = (p: Got, name: string) => {
    const gaps = gapsOf(p.features, buildingTurns(p.features));
    for (const b of p.features) {
      if (b.t !== 'building' || !b.walls?.length || b.ruined) continue;
      buildings++;
      for (const f of faults(p, b, gaps)) found.set(kindOf(f), [...(found.get(kindOf(f)) ?? []), `${name} ${b.type} ${b.id}: ${f}`]);
    }
  };
  for (const type of TYPES)
    for (let s = 0; s < alone; s++) {
      const seed = s * 7919 + 3;
      const p = generatePlace('building', seed, ctx({ size: (['small', 'medium', 'large'] as const)[s % 3] }), 'x', type);
      look(p, `${type} ${seed}`);
      const up = p.entrances.find((e) => e.kind === 'up');
      if (up) look(generateFor(up, p as Place, seed), `${type} ${seed} upstairs`);
    }
  for (let s = 0; s < places; s++) {
    look(generatePlace('village', s + 1, ctx({ biome: (['woodland', 'snow', 'desert'] as const)[s % 3] })), `village ${s + 1}`);
    if (s % 3 === 0) look(generatePlace('town', s + 1, ctx()), `town ${s + 1}`);
    if (s % 3 === 1) look(generatePlace('wild', s + 1, ctx()), `wild ${s + 1}`);
  }
  return { found, buildings };
}

test('the insides of buildings: nothing in the way, nothing sticking out, every room as it is used', () => {
  const many = !!process.env.REPORT;
  const { found, buildings } = survey(many ? 60 : 9, many ? 15 : 3);
  if (many) {
    console.log(`${buildings} buildings`);
    for (const [k, list] of [...found].sort((a, b) => b[1].length - a[1].length)) console.log(`${String(list.length).padStart(6)}  ${k}\n          ${list.slice(0, process.env.REPORT === 'all' ? 1e9 : 3).join('\n          ')}`);
  }
  const lines = [...found].map(([k, list]) => `${list.length} × ${k}: ${list[0]}`);
  assert.deepEqual(lines, [], `in ${buildings} buildings`);
});

test('no two homes are set out alike, and the same seed always gives the same one', () => {
  const inside = (seed: number) => {
    const p = generatePlace('building', seed, ctx(), 'x', 'house');
    return p.features.flatMap((f) => (f.t === 'furniture' && f.bid ? [`${f.kind}${f.v ?? ''}@${f.x},${f.y}`] : [])).sort().join(' ');
  };
  const homes = Array.from({ length: 24 }, (_, i) => inside(i * 31 + 5));
  assert.equal(new Set(homes).size, homes.length);
  assert.equal(inside(5), homes[0]);
});
