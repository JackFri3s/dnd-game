// Campaigns from the time of the endless open land: its one big map (2000 × 2000, made in
// chunks as the party explored) becomes an ordinary open land with edges, cut to what had been
// made so far; stretches of road left over from finished trips are forgotten.

import type { Point } from '../../shared/geometry.ts';
import { shiftFeature } from '../../shared/buildings.ts';
import type { Feature, Place } from '../../shared/places.ts';
import { containersOf } from '../../shared/treasure.ts';
import type { StoredPlace, World } from '../../shared/protocol.ts';
import { r2 } from '../../shared/shapes.ts';
import { shiftExplored } from '../../shared/vision.ts';

/** Old chunks were this big (map units). */
const OLD_CHUNK = 50;

type OldPlace = Omit<StoredPlace, 'kind'> & { kind: string; land?: { chunks?: unknown } };

/** The box of an old land: the chunks made, and every building and way in (whole). */
function boundsOf(p: OldPlace) {
  const chunks = Array.isArray(p.land?.chunks) ? (p.land.chunks as unknown[]).filter((k): k is string => typeof k === 'string').map((k) => k.split(',').map(Number)).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y)) : [];
  if (!chunks.length) return { x0: 0, y0: 0, x1: p.size.w, y1: p.size.h };
  let x0 = Math.min(...chunks.map((c) => c[0])) * OLD_CHUNK;
  let y0 = Math.min(...chunks.map((c) => c[1])) * OLD_CHUNK;
  let x1 = (Math.max(...chunks.map((c) => c[0])) + 1) * OLD_CHUNK;
  let y1 = (Math.max(...chunks.map((c) => c[1])) + 1) * OLD_CHUNK;
  const grow = (pt: Point, m: number) => {
    x0 = Math.min(x0, pt.x - m);
    y0 = Math.min(y0, pt.y - m);
    x1 = Math.max(x1, pt.x + m);
    y1 = Math.max(y1, pt.y + m);
  };
  for (const f of p.features) if (f.t === 'building') for (const q of f.poly) grow(q, 3);
  for (const e of p.entrances) grow(e, 3);
  // (on whole cells of what's explored, so the shift keeps it exact)
  x0 = Math.max(0, Math.floor(x0 / 2) * 2);
  y0 = Math.max(0, Math.floor(y0 / 2) * 2);
  x1 = Math.min(p.size.w, Math.ceil(x1));
  y1 = Math.min(p.size.h, Math.ceil(y1));
  return { x0, y0, x1, y1 };
}

/** The parts of a line inside a box (w × h from 0, 0). */
function clipLine(pts: Point[], w: number, h: number): Point[][] {
  const out: Point[][] = [];
  let run: Point[] = [];
  const inside = (p: Point) => p.x >= 0 && p.y >= 0 && p.x <= w && p.y <= h;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    // Liang–Barsky: the part of a–b in the box.
    let t0 = 0;
    let t1 = 1;
    const d = { x: b.x - a.x, y: b.y - a.y };
    let gone = false;
    for (const [pp, q] of [[-d.x, a.x], [d.x, w - a.x], [-d.y, a.y], [d.y, h - a.y]]) {
      if (pp === 0) {
        if (q < 0) gone = true;
        continue;
      }
      const t = q / pp;
      if (pp < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
    }
    if (gone || t0 > t1) {
      if (run.length > 1) out.push(run);
      run = [];
      continue;
    }
    const s = { x: r2(a.x + d.x * t0), y: r2(a.y + d.y * t0) };
    const e = { x: r2(a.x + d.x * t1), y: r2(a.y + d.y * t1) };
    if (!run.length || !inside(a) || t0 > 0) {
      if (run.length > 1) out.push(run);
      run = [s];
    }
    run.push(e);
    if (t1 < 1) {
      out.push(run);
      run = [];
    }
  }
  if (run.length > 1) out.push(run);
  return out;
}

/** Turns an old open land into an open land with edges (in place). Returns the shift (dx, dy). */
function convertLand(p: OldPlace): Point {
  const { x0, y0, x1, y1 } = boundsOf(p);
  const w = x1 - x0;
  const h = y1 - y0;
  const dx = -x0;
  const dy = -y0;
  const sp = (q: Point) => ({ x: r2(q.x + dx), y: r2(q.y + dy) });
  const inMap = (q: Point) => q.x >= 0 && q.y >= 0 && q.x <= w && q.y <= h;
  const old = p.features;
  const moved = old.map((f) => shiftFeature(f, dx, dy));
  // What's in the chests is kept by where the chest stands: move the keys along.
  if (p.loot) {
    const before = containersOf({ features: old });
    const after = containersOf({ features: moved });
    const keys = new Map(before.map((c, i) => [c.key, after[i].key]));
    p.loot = Object.fromEntries(Object.entries(p.loot).flatMap(([k, v]) => (keys.has(k) ? [[keys.get(k)!, v]] : [])));
  }
  // Buildings kept (whole), and everything else that lies in the box (lines cut at its edge).
  const kept = new Set(moved.flatMap((f) => (f.t === 'building' && f.id && f.poly.some(inMap) ? [f.id] : [])));
  const features: Feature[] = [];
  for (const f of moved) {
    if (f.bid) {
      if (kept.has(f.bid) || (!moved.some((g) => g.t === 'building' && g.id === f.bid) && ('x' in f ? inMap(f as Point) : true))) features.push(f);
      continue;
    }
    switch (f.t) {
      case 'building':
        if (f.poly.some(inMap)) features.push(f);
        break;
      case 'road':
      case 'water':
      case 'fence':
      case 'cliff':
      case 'rail':
        for (const pts of clipLine(f.pts, w, h)) features.push({ ...f, pts });
        break;
      case 'square':
      case 'field':
      case 'patch':
      case 'rock':
      case 'floor':
      case 'puddle':
        if (f.poly.some(inMap)) features.push(f);
        break;
      case 'bridge':
        if (inMap(f.a) && inMap(f.b)) features.push(f);
        break;
      case 'cells':
      case 'rampart':
        features.push(f);
        break;
      default:
        if (inMap(f)) features.push(f);
    }
  }
  const buildings = features.filter((f): f is Extract<Feature, { t: 'building' }> => f.t === 'building');
  p.features = features;
  // Walls in the box (cut at its edge), and none left behind by things outside it.
  p.walls = p.walls.flatMap(([a, b, c, d]) => clipLine([sp({ x: a, y: b }), sp({ x: c, y: d })], w, h).flatMap(([s, e]) => (s.x === e.x && s.y === e.y ? [] : [[s.x, s.y, e.x, e.y]])));
  p.entrances = p.entrances.map((e) => ({ ...e, ...sp(e) })).filter((e) => inMap(e) || (e.bid && buildings.some((b) => b.id === e.bid)));
  const ways = new Set(p.entrances.map((e) => e.id));
  for (const n of p.npcs) if (n.entranceId && !ways.has(n.entranceId)) delete n.entranceId;
  if (p.encounters) p.encounters = p.encounters.map((e) => ({ ...e, ...sp(e) })).filter(inMap);
  if (p.traps) p.traps = p.traps.map((t) => ({ ...t, ...sp(t) })).filter(inMap);
  const start = sp(p.start);
  p.start = inMap(start) ? start : { x: Math.floor(w / 2) + 0.5, y: Math.floor(h / 2) + 0.5 };
  if (p.explored) p.explored = shiftExplored(p.explored, dx, dy);
  if (p.parked) {
    p.parked.tokens = Object.fromEntries(Object.entries(p.parked.tokens).map(([id, t]) => [id, { ...t, ...clampIn(sp(t), w, h) }]));
    p.parked.areas = p.parked.areas.map((a) => ({ ...a, origin: sp(a.origin), target: sp(a.target) }));
  }
  p.size = { w, h };
  delete p.land;
  p.kind = 'wild';
  return { x: dx, y: dy };
}

const clampIn = (q: Point, w: number, h: number) => ({ x: Math.min(w - 0.5, Math.max(0.5, q.x)), y: Math.min(h - 0.5, Math.max(0.5, q.y)) });

/**
 * Converts the open land of an older campaign (see the top of this file). Runs on every load
 * and import (a campaign converted before is left as it is).
 */
export function convertOldLand<T extends Partial<World>>(w: T): T {
  const places = w.places as Record<string, OldPlace> | undefined;
  if (!places) return w;
  for (const p of Object.values(places)) {
    if (p.kind !== 'land') continue;
    if (!p.land) {
      // A stretch of road made for a fight on a trip (it had no chunks): just the new kind.
      p.kind = 'wild';
      continue;
    }
    const shift = convertLand(p);
    if (p.id !== w.placeId) continue;
    // The party is there: everyone and everything on the map moves with it.
    const size = (p as unknown as Place).size;
    w.board = { ...size };
    if (w.tokens) for (const t of Object.values(w.tokens)) Object.assign(t, clampIn({ x: t.x + shift.x, y: t.y + shift.y }, size.w, size.h));
    if (w.areas) w.areas = w.areas.map((a) => ({ ...a, origin: { x: a.origin.x + shift.x, y: a.origin.y + shift.y }, target: { x: a.target.x + shift.x, y: a.target.y + shift.y } }));
    if (w.view) w.view = clampIn({ x: w.view.x + shift.x, y: w.view.y + shift.y }, size.w, size.h);
    w.highlight = null;
  }
  // Stretches of road from finished trips (the party isn't on them) are forgotten.
  for (const p of Object.values(places)) {
    if (!p.roadside || p.id === w.placeId) continue;
    delete places[p.id];
    if (w.pins?.[p.id]) delete w.pins[p.id];
    if (w.known?.[p.id] !== undefined) delete w.known[p.id];
    if (w.visited) w.visited = w.visited.filter((v) => v !== p.id);
  }
  return w;
}
