// Bridges, built as they would be: a road's bridge is a deck of planks laid across it, piece by
// piece (the packs' plank pieces, each a little different, now and then one set askew), with a
// rail along each side on posts; a footpath's is a narrow run of logs lashed side by side, earth
// spilling over its ends. Without the art: the same shapes drawn (planks or logs, rails, posts)
// and a soft shadow on the water. Seeded from the map and each bridge's place, so every screen
// draws the same; one wood per village.

import type { Point } from '../../../shared/geometry.ts';
import { hashKey } from '../../../shared/art.ts';
import type { Feature } from '../../../shared/places.ts';
import { makeRng } from '../../../shared/random.ts';
import { rect } from '../../../shared/shapes.ts';
import { LIGHT, add, len, lineD, norm, polyD, sub } from './svg.ts';
import type { Layer, Spot } from './art.ts';

type Bridge = Extract<Feature, { t: 'bridge' }>;

/** How high a bridge's deck stands over the water (for the shadows of the hour). */
export const BRIDGE_HEIGHT = { plank: 0.6, log: 0.35 };

/** The deck's corners: a's left, b's left, b's right, a's right. */
export function bridgeDeck(b: Bridge): Point[] {
  const dir = norm(sub(b.b, b.a));
  const side = { x: -dir.y, y: dir.x };
  return [add(b.a, side, b.w / 2), add(b.b, side, b.w / 2), add(b.b, side, -b.w / 2), add(b.a, side, -b.w / 2)];
}

export function bridgeLayers(bridges: Bridge[], seed: number): { layers: Layer[]; spots: Spot[] } {
  const spots: Spot[] = [];
  // One wood for the village's plank bridges: mostly walnut, weathered grey in about a third of them.
  const wood = hashKey('bridge-wood', seed) % 3 === 0 ? 'bridge-plank-ashen' : 'bridge-plank';
  const shadowOff = { x: -LIGHT.x * 0.35, y: -LIGHT.y * 0.35 };
  let shadows = '';
  const decks: Layer[] = [];
  let under = '';
  let planks = '';
  let logDeck = '';
  let logs = '';
  let railLine = '';
  const railBands = new Map<number, string>();
  let posts = '';
  for (const b of bridges) {
    const L = len(sub(b.b, b.a));
    if (L < 0.5 || !(b.w > 0)) continue;
    const dir = norm(sub(b.b, b.a));
    const side = { x: -dir.y, y: dir.x };
    const ang = Math.atan2(dir.y, dir.x);
    const deck = bridgeDeck(b);
    const rng = makeRng((seed ^ hashKey(`${Math.round(b.a.x * 10)},${Math.round(b.a.y * 10)}`)) >>> 0);
    const at = (t: number, s: number) => add(add(b.a, dir, t), side, s);
    shadows += polyD(deck.map((p) => add(p, shadowOff)));
    if (b.kind === 'log') {
      // ---- logs: an end at each bank (turned for the far one), long and short pieces between,
      // fitted to the length ----
      const s = b.w / 4;
      const end = Math.min(2 * s, L / 4);
      const mid = L - 2 * end;
      const long = Math.floor(mid / (7 * s));
      const short = Math.max(long ? 0 : 1, Math.round((mid - long * 7 * s) / (2 * s)));
      const pieces = [...Array(long).fill(7), ...Array(short).fill(2)] as number[];
      for (let i = pieces.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [pieces[i], pieces[j]] = [pieces[j], pieces[i]];
      }
      const k = mid / pieces.reduce((t, n) => t + n * s, 0);
      const push = (key: string, t0: number, l: number, turn: number) => {
        const c = at(t0 + l / 2, 0);
        // (a hair longer, so no seam shows between pieces)
        spots.push({ group: 'bridge-log', keys: [key], x: c.x, y: c.y, w: l + 0.03, h: b.w, a: ang + turn });
      };
      push('bridge-log-end', 0, end, 0);
      let t = end;
      for (const n of pieces) {
        push(n === 7 ? 'bridge-log-long' : 'bridge-log-short', t, n * s * k, rng() < 0.5 ? 0 : Math.PI);
        t += n * s * k;
      }
      push('bridge-log-end', L - end, end, Math.PI);
      // (drawn: the logs across, a little uneven)
      logDeck += polyD(deck);
      for (let u = 0.14; u < L - 0.1; u += 0.24 + rng() * 0.06) {
        const j = (rng() - 0.5) * 0.08;
        logs += lineD(at(u, b.w / 2 + j), at(u + (rng() - 0.5) * 0.04, -b.w / 2 + j));
      }
      continue;
    }
    // ---- planks: pieces as wide as the bridge, about a third as deep, laid end to end ----
    const n = Math.max(1, Math.round(L / (b.w / 3)));
    const step = L / n;
    for (let i = 0; i < n; i++) {
      const c = at((i + 0.5) * step, 0);
      // (now and then a piece set a little askew or off line)
      const skew = rng() < 0.25 ? (rng() - 0.5) * 0.07 : 0;
      const off = rng() < 0.25 ? (rng() - 0.5) * 0.1 : 0;
      spots.push({ group: 'bridge-plank', keys: [wood, 'bridge-plank'], x: c.x + side.x * off, y: c.y + side.y * off, w: b.w, h: step + 0.02, a: ang + Math.PI / 2 + skew });
    }
    under += polyD(deck);
    decks.push({ d: polyD(deck), className: 'v-bridge', art: 'bridge-plank', tex: 'floor:planks', rot: ang + Math.PI / 2 });
    for (let u = 0.15; u < L - 0.05; u += 0.4) planks += lineD(at(u, b.w / 2 - 0.05), at(u, -b.w / 2 + 0.05));
    // ---- rails on posts along both sides: posts at the corners and every few squares ----
    const inset = Math.min(0.22, b.w * 0.08);
    const spans = Math.max(1, Math.round((L - 0.4) / 3));
    for (const sd of [1, -1]) {
      const e = sd * (b.w / 2 - inset);
      const ps: Point[] = [];
      for (let i = 0; i <= spans; i++) ps.push(at(0.2 + ((L - 0.4) * i) / spans, e));
      railLine += polyD(ps, false);
      const deg = ((Math.round((ang * 180) / Math.PI / 2) * 2) % 180 + 180) % 180;
      railBands.set(deg, (railBands.get(deg) ?? '') + polyD([at(0.2, e + 0.09), at(L - 0.2, e + 0.09), at(L - 0.2, e - 0.09), at(0.2, e - 0.09)]));
      for (const p of ps) posts += polyD(rect(p.x, p.y, 0.34, 0.34, ang + (rng() - 0.5) * 0.12));
    }
  }
  const layers: Layer[] = [
    // (on the plain map: a soft shadow on the water; with the art, the shadows of the hour)
    { d: shadows, className: 'v-bridge-shadow', when: 'plain' },
    // (the dark under the deck, seen between the pack's planks)
    { d: under, className: 'v-bridge-under', when: 'tex' },
    { d: logDeck, className: 'v-bridge-log', art: 'bridge-log' },
    { d: logs, className: 'v-bridge-logs', art: 'bridge-log' },
    ...decks,
    { d: planks, className: 'v-bridge-planks', art: 'bridge-plank' },
    { d: railLine, className: 'v-bridge-rail', when: 'plain' },
    { d: railLine, className: 'w-outline w-fence', width: 0.28, when: 'tex' },
    ...[...railBands].map(([deg, d]): Layer => ({ d, className: 'w-band v-bridge-railband', tex: 'floor:planks', rot: (deg * Math.PI) / 180, when: 'tex' })),
    { d: posts, className: 'v-bridge-post', when: 'plain' },
    { d: posts, className: 'w-post w-post-fence', tex: 'wall:post', when: 'tex' },
  ];
  return { layers: layers.filter((l) => l.d), spots };
}
