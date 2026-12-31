// Walls drawn with their textures (and the plain line through them), for every kind of map.

import { rect } from '../../../shared/shapes.ts';
import { add, n2, polyD } from './svg.ts';
import type { Layer } from './art.ts';

/**
 * What a run of walls is built of, with textures: 'frame' the thick stone outside walls of an
 * inn with timber posts along them, 'inner' the thinner timber walls between rooms, 'part' the
 * low partitions between booths.
 */
export type WallMat = 'wood' | 'stone' | 'breast' | 'dungeon' | 'cave' | 'town' | 'low' | 'fence' | 'frame' | 'inner' | 'part';

/** How thick each kind of wall is drawn (map units; the walls that block are lines). */
export const WALL_T: Record<WallMat, number> = { wood: 0.3, stone: 0.4, breast: 0.4, dungeon: 0.5, cave: 0.3, town: 0.8, low: 0.35, fence: 0.16, frame: 0.34, inner: 0.2, part: 0.16 };
const WALL_TEX: Record<WallMat, string> = {
  wood: 'wall:wood', stone: 'wall:stone', breast: 'wall:stone', dungeon: 'wall:dungeon', cave: 'rock:cave', town: 'wall:town', low: 'wall:low', fence: 'wall:fence',
  frame: 'wall:frame', inner: 'wall:beam', part: 'wall:beam',
};
/**
 * Walls whose strip is laid whole (its courses across the wall, outline and all, as the pack's wall
 * pieces): each band starts its pattern at its inner edge.
 */
const LAID: Partial<Record<WallMat, true>> = { frame: true, inner: true, part: true };
/** Timber posts along a wall, about this far apart (besides its corners and joins). */
const POST_EVERY: Partial<Record<WallMat, number>> = { wood: 4 };

export const wallsD = (walls: number[][]) => walls.map(([x1, y1, x2, y2]) => `M${n2(x1)},${n2(y1)}L${n2(x2)},${n2(y2)}`).join('');

/**
 * Walls with textures: a dark outline under everything (so joins are seamless), then each wall
 * as a band of the wall's texture laid along it (one pattern per direction), then square posts at
 * the corners, joins and door frames. Caves get a rough rock edge instead. A few paths in all,
 * whatever the number of walls or their angles.
 */
export function wallLayers(walls: number[][], mat: WallMat): Layer[] {
  if (!walls.length) return [];
  const t = WALL_T[mat];
  const d = wallsD(walls);
  if (mat === 'cave') {
    // A soft dark band where floor meets rock, then a sharp rim.
    return [
      { d, className: 'w-cave-shadow', width: 1.4, when: 'tex' },
      { d, className: 'w-cave-shadow', width: 0.7, when: 'tex' },
      { d, className: 'w-outline w-cave', width: 0.16, when: 'tex' },
    ];
  }
  const bands = new Map<string, string>();
  const posts = new Map<string, { x: number; y: number; a: number; dirs: number[] }>();
  for (const [x1, y1, x2, y2] of walls) {
    const L = Math.hypot(x2 - x1, y2 - y1);
    if (L < 0.01) continue;
    const u = { x: (x2 - x1) / L, y: (y2 - y1) / L };
    const n = { x: -u.y, y: u.x };
    const a0 = { x: x1 - (u.x * t) / 2, y: y1 - (u.y * t) / 2 };
    const a1 = { x: x2 + (u.x * t) / 2, y: y2 + (u.y * t) / 2 };
    const band = [add(a0, n, t / 2), add(a1, n, t / 2), add(a1, n, -t / 2), add(a0, n, -t / 2)];
    if (LAID[mat]) {
      // (a whole turn: the strip's top, its inner face, on the wall's left; the pattern from the
      // band's left edge, at the point of that line nearest the map's corner, so walls in line share it)
      const deg = ((Math.round((Math.atan2(u.y, u.x) * 180) / Math.PI) % 360) + 360) % 360;
      const r = (deg * Math.PI) / 180;
      const m = { x: -Math.sin(r), y: Math.cos(r) };
      const e = add({ x: x1, y: y1 }, n, -t / 2);
      const k = Math.round((e.x * m.x + e.y * m.y) * 100) / 100;
      const key = `${deg} ${k}`;
      bands.set(key, (bands.get(key) ?? '') + polyD(band));
    } else {
      const deg = ((Math.round((Math.atan2(u.y, u.x) * 180) / Math.PI) % 180) + 180) % 180;
      bands.set(`${deg}`, (bands.get(`${deg}`) ?? '') + polyD(band));
    }
    for (const p of [{ x: x1, y: y1 }, { x: x2, y: y2 }]) {
      const k = `${Math.round(p.x * 20)},${Math.round(p.y * 20)}`;
      const post = posts.get(k) ?? { ...p, a: Math.atan2(u.y, u.x), dirs: [] };
      post.dirs.push(Math.atan2(u.y, u.x));
      posts.set(k, post);
    }
    // (and along long walls, evenly)
    const every = POST_EVERY[mat];
    if (every && L > every * 1.4) {
      const n = Math.round(L / every);
      for (let i = 1; i < n; i++) {
        const p = add({ x: x1, y: y1 }, u, (L * i) / n);
        posts.set(`${Math.round(p.x * 20)},${Math.round(p.y * 20)}`, { ...p, a: Math.atan2(u.y, u.x), dirs: [Math.atan2(u.y, u.x), Math.atan2(u.y, u.x) + Math.PI / 2] });
      }
    }
  }
  const out: Layer[] = [{ d, className: `w-outline w-${mat}`, width: t + 0.1, when: 'tex' }];
  for (const [key, band] of bands) {
    const [deg, k] = key.split(' ').map(Number);
    const r = (deg * Math.PI) / 180;
    const org: [number, number] | undefined = k === undefined ? undefined : [-Math.sin(r) * k, Math.cos(r) * k];
    out.push({ d: band, className: `w-band w-${mat}`, tex: WALL_TEX[mat], rot: r, ...(org ? { org } : {}), when: 'tex' });
  }
  // Posts: timber walls, stone walls, fences and town walls (low walls and dungeons are one piece).
  if (mat === 'wood' || mat === 'stone' || mat === 'fence' || mat === 'town' || mat === 'frame' || mat === 'inner' || mat === 'part') {
    const side = mat === 'fence' ? 0.3 : mat === 'town' ? 1.1 : mat === 'frame' ? t + 0.06 : mat === 'part' ? 0.22 : mat === 'inner' ? 0.28 : t * 1.45;
    let postD = '';
    for (const p of posts.values()) {
      // Not where two pieces of a curved wall (bays, round ends) meet almost in line.
      if (p.dirs.length === 2) {
        const turn = Math.abs(((p.dirs[0] - p.dirs[1] + Math.PI / 2) % Math.PI + Math.PI) % Math.PI - Math.PI / 2);
        if (turn < 0.45) continue;
      }
      postD += polyD(rect(p.x, p.y, side, side, p.a));
    }
    out.push({ d: postD, className: `w-post w-post-${mat}`, tex: mat === 'stone' || mat === 'town' ? 'floor:flag' : 'wall:post', when: 'tex' });
  }
  return out;
}
