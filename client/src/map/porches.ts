// What lies at a front door, built for the house it belongs to: broad steps of hewn stone at a
// temple or a hall, a slab, a stoop of two or three boards, or a porch of planks with posts and a
// step down, on an inn or a shop most often. Each board is a piece of its own: uneven ends, gaps,
// nails, a newer one put in here and there, grey or brown wood by the house. A mat, a pot or a
// basket beside some. Only drawn (nothing here blocks), with the textures only. Seeded by the map
// and where the door is.

import { hashKey } from '../../../shared/art.ts';
import type { Point } from '../../../shared/geometry.ts';
import { inBuilding, type Feature, type Place } from '../../../shared/places.ts';
import { makeRng } from '../../../shared/random.ts';
import { distToPolyline } from '../../../shared/shapes.ts';
import type { Coat } from '../board/coat.ts';
import type { Layer, OuterDoor, Spot } from './art.ts';
import type { Climate } from './climate.ts';
import { houseLook } from './houses.ts';
import { LIGHT, P, add, boxOf, circleD, lineD, polyD, smoothBlob } from './svg.ts';

export interface Porches {
  layers: Layer[];
  spots: Spot[];
  /** The decks and steps, for the shadows of the hour: outline and height. */
  decks: { poly: Point[]; ht: number }[];
  /** The side rails (x1, y1, x2, y2). */
  rails: number[][];
}

/** How high a porch stands, and its rail (map units, for the shadows). */
const DECK = 0.22;
/** The woods: brown, grey with age, dark. A made-over grain each (board/coat.ts). */
type Wood = 'brown' | 'grey' | 'dark';
const WOOD: Record<Wood, Coat | undefined> = { brown: 'sunlit', grey: 'dry', dark: undefined };
/** The same in the snow, cold and rimed. */
const COLD: typeof WOOD = { brown: 'dusted', grey: 'dry', dark: 'dusted' };
/** Which of the hewn stones a step is cut from (coat.ts `hewn`): sound ones, a worn one among them. */
const STONES = [0, 2, 3, 5, 6, 9, 13];
const GRAND: Partial<Record<string, number>> = { temple: 3, hall: 3, keep: 3, tower: 2 };
/** How often the door has a real porch. */
const PORCH: Partial<Record<string, number>> = { inn: 0.85, shop: 0.5, smithy: 0.3, house: 0.24, farm: 0.4 };

const cache = new WeakMap<Place, Porches>();
/** What lies at a place's front doors (worked out once per version of the place). */
export function porchesOf(place: Place, doors: () => OuterDoor[], climate: Climate): Porches {
  let p = cache.get(place);
  if (!p) cache.set(place, (p = porchDrawing(place, doors(), climate)));
  return p;
}

function porchDrawing(place: Place, doors: OuterDoor[], climate: Climate): Porches {
  const out: Porches = { layers: [], spots: [], decks: [], rails: [] };
  const paths: Record<string, string> = {};
  const put = (name: string, d: string) => (paths[name] = (paths[name] ?? '') + d);
  const grain = new Map<string, string>();
  const buildings = place.features.filter((f): f is Extract<Feature, { t: 'building' }> => f.t === 'building' && !f.ruined);
  const roads = place.features.filter((f): f is Extract<Feature, { t: 'road' }> => f.t === 'road').map((r) => ({ pts: r.pts, w: r.w, box: boxOf(r.pts) }));
  const things = place.features.filter((f): f is Extract<Feature, { t: 'furniture' | 'stall' | 'well' | 'tree' }> => f.t === 'furniture' || f.t === 'stall' || f.t === 'well' || f.t === 'tree');

  for (const o of doors) {
    if (!o.front) continue;
    const b = o.building;
    const rng = makeRng((place.seed ^ hashKey(`porch${Math.round(o.x * 10)},${Math.round(o.y * 10)}`)) >>> 0);
    const span = (lo: number, hi: number) => lo + rng() * (hi - lo);
    const some = (k: number) => rng() < k;
    // (only the houses and lanes near by matter)
    const others = buildings.filter((q) => q !== b && q.poly.some((p) => Math.hypot(p.x - o.x, p.y - o.y) < 16));
    const lanes = roads.filter(({ box: m, w }) => Math.abs(o.x - m.x) < m.w / 2 + w + 4 && Math.abs(o.y - m.y) < m.h / 2 + w + 4);
    const along = { x: Math.cos(o.a), y: Math.sin(o.a) };
    /** A point `u` along the wall from the door's middle, `v` out from the wall's face. */
    const at = (u: number, v: number) => add(add(o, along, u), o.out, v + 0.14);
    const box = (u0: number, v0: number, u1: number, v1: number) => [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)];
    const spot = (group: string, keys: string[], u: number, v: number, w: number, h: number, turn = 0, more: Partial<Spot> = {}) => out.spots.push({ group, keys, ...at(u, v), w, h, a: o.a + turn, ...more });
    const blob = (u: number, v: number, ru: number, rv: number) =>
      smoothBlob(Array.from({ length: 7 }, (_, i) => {
        const k = 0.75 + rng() * 0.45;
        return at(u + Math.cos((i / 7) * Math.PI * 2) * ru * k, v + Math.sin((i / 7) * Math.PI * 2) * rv * k);
      }));

    // ---- which kind ----
    const grand = GRAND[b.type];
    const roll = rng();
    const stone = !!grand || climate === 'desert' || (roll > 0.72 && b.type !== 'farm');
    const door = Math.min(o.w, 2.4);
    let [left, right, deep] = [door / 2 + span(0.18, 0.4), door / 2 + span(0.18, 0.4), stone ? 0.5 : span(0.5, 0.78)];
    let porch = false;
    if (!stone && some(PORCH[b.type] ?? 0.12)) {
      const [l, r, d] = [door / 2 + span(0.5, 1.7), door / 2 + span(0.5, 1.7), span(1.05, 1.4)];
      // (only along a straight piece of its own wall, and where nothing stands or passes)
      const free = [-l, -l / 2, 0, r / 2, r].every((u) => inBuilding(b, at(u, -0.5)) && ![b, ...others].some((q) => inBuilding(q, at(u, 0.4)) || inBuilding(q, at(u, d + 0.7)))) &&
        !lanes.some((r2) => distToPolyline(at(0, d + 0.4), r2.pts) < r2.w * 0.3) &&
        !things.some((f) => Math.hypot(f.x - o.x, f.y - o.y) < 6 && [-l, 0, r].some((u) => Math.hypot(f.x - at(u, d / 2).x, f.y - at(u, d / 2).y) < 1.1));
      if (free) [left, right, deep, porch] = [l, r, d, true];
    }

    // ---- earth trodden where people step down ----
    const foot = porch ? deep + 0.45 : deep;
    if (climate !== 'snow') {
      const wide = door / 2 + 0.25;
      for (const k of [1, 0.62]) put('v-porch-earth', blob(span(-0.1, 0.1), foot + 0.12, wide * k, 0.42 * k));
    }

    if (stone) {
      // ---- steps of hewn stone, the lowest the broadest; or one slab ----
      const n = grand ?? (some(0.3) ? 2 : 1);
      const base = climate === 'desert' ? 100 : climate === 'snow' ? 200 : 0;
      const tread = grand ? 0.36 : 0.42;
      const flare = grand ? 0.24 : 0.14;
      for (let k = n; k >= 1; k--) {
        const [w, v1] = [door / 2 + 0.16 + flare * k, tread * k + 0.06];
        out.decks.push({ poly: box(-w, 0, w, v1), ht: 0.14 * (n - k + 1) });
        put(`v-porch-joint-${k}`, polyD(box(-w - 0.025, 0, w + 0.025, v1 + 0.025)));
        const m = Math.max(1, Math.round((2 * w) / span(0.6, 0.95)));
        const stone1 = (u: number, v: number, wide: number, long: number) =>
          spot(`porch-stone-${k}`, ['wall-block'], u, v, wide, long, span(-0.01, 0.01) + (some(0.5) ? Math.PI : 0), { coat: `hewn~${STONES[Math.floor(rng() * STONES.length)] + base}` });
        // (round the sides of the step above, back to the wall)
        if (k > 1) for (const e of [-1, 1]) stone1(e * (w - flare / 2 - 0.06), (v1 - tread) / 2 - 0.03, flare + 0.12, v1 - tread + 0.05);
        const cuts = Array.from({ length: m + 1 }, (_, i) => (i === 0 ? -w : i === m ? w : -w + ((i + span(-0.14, 0.14)) * 2 * w) / m));
        for (let i = 0; i < m; i++) {
          // (each reaches in under the step above it)
          const reach = k > 1 ? tread + 0.12 : v1;
          stone1((cuts[i] + cuts[i + 1]) / 2, v1 - reach / 2 + span(-0.01, 0.01), cuts[i + 1] - cuts[i] + 0.035, reach);
        }
        // Light along its worn front edge; the step above darkens the back of this one.
        put(`v-porch-nose-${k}`, lineD(at(-w + 0.04, v1 - 0.035), at(w - 0.04, v1 - 0.035)));
        if (k < n) put(`v-porch-shade-${k + 1}`, polyD([at(-w - 0.09, 0), at(-w - 0.09, v1 + 0.1), at(w + 0.09, v1 + 0.1), at(w + 0.09, 0)]));
      }
      if (n > 1 && some(0.5)) put('v-porch-grime', blob(span(-0.2, 0.2), tread * n * 0.6, door * 0.4, tread * 0.6));
    } else {
      // ---- boards ----
      const roof = houseLook(b, place.seed, climate).roof;
      const wood: Wood = roof === 'thatch' ? (some(0.7) ? 'grey' : 'brown') : roof === 'slate' ? (some(0.55) ? 'dark' : 'grey') : some(0.6) ? 'brown' : some(0.5) ? 'grey' : 'dark';
      const deg = Math.round((o.a * 180) / Math.PI);
      /** One board, its grain along it: `run` 'out' from the wall or 'along' it. */
      const board = (level: 'low' | 'top', run: 'out' | 'along', u0: number, v0: number, u1: number, v1: number) => {
        const slip = () => span(-0.012, 0.012);
        const q = [at(u0 + slip(), v0 + slip()), at(u1 + slip(), v0 + slip()), at(u1 + slip(), v1 + slip()), at(u0 + slip(), v1 + slip())];
        const d = polyD(q);
        // (the grain to the nearest 6 degrees: fewer patterns, and no one sees the rest)
        const turn = ((Math.round((deg + (run === 'out' ? 0 : 90)) / 6) * 6) % 180 + 180) % 180;
        const g = `${level} ${turn} ${wood}`;
        grain.set(g, (grain.get(g) ?? '') + d);
        const tone = rng();
        if (tone < 0.34) put(`${level}-dim`, d);
        else if (tone > 0.8) put(`${level}-new`, d);
        // Light along the edge that faces it, dark along the other.
        const [near, far] = run === 'out' ? [[q[0], q[3]], [q[1], q[2]]] : [[q[0], q[1]], [q[3], q[2]]];
        const across = run === 'out' ? along : o.out;
        const lit = across.x * LIGHT.x + across.y * LIGHT.y < 0;
        const inset = (e: Point[], k: number) => lineD(add(e[0], across, k), add(e[1], across, k));
        put(`${level}-light`, lit ? inset(near, 0.022) : inset(far, -0.022));
        // Nails where it lies on the beams, a split in some.
        const [len0, len1] = run === 'out' ? [v0, v1] : [u0, u1];
        const mid = run === 'out' ? (u0 + u1) / 2 : (v0 + v1) / 2;
        const p = (l: number, m: number) => (run === 'out' ? at(m, l) : at(l, m));
        const half = Math.abs(run === 'out' ? u1 - u0 : v1 - v0) / 2;
        for (const l of [len0 + 0.09, len1 - 0.09]) for (const s of [-0.5, 0.5]) {
          const c = p(l, mid + half * s);
          put(`${level}-nails`, `M${P(c)}h.01`);
        }
        if (some(0.35)) {
          const [l, m] = [some(0.5) ? len1 : len0, mid + half * span(-0.5, 0.5)];
          const way = l === len1 ? -1 : 1;
          put(`${level}-splits`, `${polyD([p(l, m), p(l + way * span(0.1, 0.2), m + span(-0.02, 0.02)), p(l + way * span(0.24, 0.42), m + span(-0.03, 0.03))], false)}`);
        }
      };
      /** Boards side by side over a box, with gaps between them. */
      const deck = (level: 'low' | 'top', run: 'out' | 'along', u0: number, v0: number, u1: number, v1: number, width: number) => {
        put(`${level}-under`, polyD(box(u0 - 0.035, v0, u1 + 0.035, v1 + 0.05)));
        const [a, z] = run === 'out' ? [u0, u1] : [v0, v1];
        const n = Math.max(1, Math.round((z - a) / width));
        const cut = [a];
        for (let i = 1; i < n; i++) cut.push(a + ((i + span(-0.13, 0.13)) * (z - a)) / n);
        cut.push(z);
        for (let i = 0; i < n; i++) {
          const [c0, c1] = [cut[i] + 0.012, cut[i + 1] - 0.012];
          // (ends sawn by eye; now and then one broken off short)
          if (run === 'out') board(level, run, c0, v0, c1, v1 + span(-0.03, 0.03) - (porch && some(0.05) ? span(0.08, 0.15) : 0));
          else board(level, run, u0 + span(-0.03, 0.03), c0, u1 + span(-0.03, 0.03), c1);
        }
      };
      if (porch) {
        // The step first, lower, then the deck over its back edge.
        const [s0, s1] = [-door / 2 - span(0.1, 0.3), door / 2 + span(0.1, 0.3)];
        deck('low', 'along', s0, deep, s1, deep + 0.44, 0.22);
        put('low-shade', polyD(box(s0 - 0.03, deep, s1 + 0.03, deep + 0.17)));
        out.decks.push({ poly: box(s0, deep, s1, deep + 0.44), ht: DECK / 2 }, { poly: box(-left, 0, right, deep), ht: DECK });
        deck('top', 'out', -left, 0, right, deep, 0.25);
        // Posts at the outer corners, and a rail back to the wall on the longer porches.
        for (const side of [-1, 1]) {
          const u = side < 0 ? -left + 0.1 : right - 0.1;
          const rail = (side < 0 ? left : right) > door / 2 + 0.75;
          for (const v of rail ? [0.12, deep - 0.1] : [deep - 0.1]) spot('porch-post', ['post-wood'], u, v, 0.23, 0.23, span(-0.1, 0.1));
          if (!rail) continue;
          const [p, q] = [at(u, 0.12), at(u, deep - 0.1)];
          out.rails.push([p.x, p.y, q.x, q.y]);
          const g = `rail ${((Math.round(deg / 6) * 6) % 180 + 180) % 180} ${wood}`;
          put('rail-line', lineD(p, q));
          grain.set(g, (grain.get(g) ?? '') + polyD(box(u - 0.045, 0.1, u + 0.045, deep - 0.1)));
        }
      } else {
        deck('top', 'along', -left, 0, right, deep, deep > 0.64 ? 0.24 : 0.29);
        out.decks.push({ poly: box(-left, 0, right, deep), ht: DECK * 0.6 });
      }
      // Dirt brought in at the edge.
      put('v-porch-grime', blob(span(-0.3, 0.3), deep - 0.12, door * 0.42, 0.13));
    }

    // ---- snow lying where nobody treads, sand blown into the corners ----
    if (climate === 'snow' || climate === 'desert') {
      // (each drift three times, smaller and smaller, so it thins out at its edge)
      const drift = (u: number, v: number, ru: number, rv: number) => {
        const ring = Array.from({ length: 6 }, (_, i) => ({ c: Math.cos((i / 6) * Math.PI * 2) * ru, s: Math.sin((i / 6) * Math.PI * 2) * rv, k: 0.6 + rng() * 0.75 }));
        [1, 0.76, 0.5].forEach((k, n) => put(`drift-${n}`, smoothBlob(ring.map((e) => at(u + e.c * e.k * k, v + e.s * e.k * k)))));
      };
      const w = stone ? door / 2 + (grand ? 0.5 : 0.26) : 0;
      const far = grand ? 0.36 * grand : deep;
      for (const side of [-1, 1]) {
        const u = side < 0 ? -(w || left) : w || right;
        for (let v = 0.05; v < far; v += span(0.2, 0.34)) drift(u - side * span(-0.02, 0.1), v, span(0.09, 0.2), span(0.14, 0.26));
        // (more in the corner at the wall, a little along the open edge)
        drift(u - side * 0.12, 0.08, span(0.2, 0.34), span(0.1, 0.18));
        if (porch) for (let t = 0.25; t < Math.abs(u) - door / 2; t += span(0.32, 0.55)) drift(u - side * t, deep - span(0, 0.07), span(0.18, 0.32), span(0.05, 0.1));
      }
    }

    // ---- a mat, and a thing or two beside the door ----
    if (some(climate === 'desert' ? 0.6 : 0.4) && deep > 0.45) {
      const [w, h, turn] = [Math.min(door * 0.62, span(0.62, 0.85)), Math.min(deep - 0.14, span(0.34, 0.44)), span(-0.06, 0.06)];
      if (climate === 'desert') spot('porch-mat', ['rug'], span(-0.05, 0.05), 0.06 + h / 2, w * 1.15, h, turn);
      else {
        const [c, s] = [Math.cos(turn), Math.sin(turn)];
        const m = (u: number, v: number) => at(u * c - v * s, 0.06 + h / 2 + u * s + v * c);
        put('v-porch-mat', polyD([m(-w / 2, -h / 2), m(w / 2, -h / 2), m(w / 2, h / 2), m(-w / 2, h / 2)]));
        for (let u = -w / 2 + 0.05; u < w / 2 - 0.02; u += 0.07) put('v-porch-weave', lineD(m(u, -h / 2 + 0.03), m(u + 0.012, h / 2 - 0.03)));
        put('v-porch-hem', polyD([m(-w / 2 + 0.045, -h / 2 + 0.045), m(w / 2 - 0.045, -h / 2 + 0.045), m(w / 2 - 0.045, h / 2 - 0.045), m(-w / 2 + 0.045, h / 2 - 0.045)]));
      }
    }
    for (const side of some(0.5) ? [-1, 1] : [1, -1]) {
      if (!some(side === 1 ? 0.6 : 0.3)) continue;
      const room = (side < 0 ? left : right) - door / 2;
      const on = porch && room > 0.6;
      const u = side * (on ? door / 2 + room - 0.36 : (side < 0 ? left : right) + 0.3);
      const v = on ? 0.32 : 0.24;
      if (!on && (!inBuilding(b, at(u, -0.5)) || [b, ...others].some((q) => inBuilding(q, at(u, v + 0.3))) || lanes.some((r) => distToPolyline(at(u, v), r.pts) < r.w * 0.35))) continue;
      const what = rng();
      if (on && room > 1.35 && what < 0.4) spot('porch-thing', ['furniture:bench'], side * (door / 2 + room / 2 + 0.02), 0.3, Math.min(1.5, room - 0.3), 0.34, 0, { v: Math.floor(rng() * 4) });
      else if (what < 0.55) {
        // A pot with something growing in it.
        const s = span(0.4, 0.52);
        spot('porch-thing', ['furniture:pottery'], u, v, s, s, rng() * 6, { v: 1 + Math.floor(rng() * 2) });
        if (climate !== 'snow') spot('porch-plant', [climate === 'desert' ? 'agave' : 'bush'], u, v, s * 0.94, s * 0.94, 0, { fit: true });
        if (climate === 'green' && some(0.6)) {
          const v2 = Math.floor(rng() * 6);
          for (let i = 0; i < 4; i++) spot('porch-bloom', ['flower-small'], u + Math.cos(i * 1.7) * s * 0.24, v + Math.sin(i * 1.7) * s * 0.24, 0.13, 0.13, i, { v: v2 });
        }
      } else if (what < 0.68) spot('porch-thing', ['furniture:bucket'], u, v, 0.4, 0.44, rng() * 6);
      else if (what < 0.82) spot('porch-thing', ['furniture:basket'], u, v, 0.46, 0.46, rng() * 6);
      else if (what < 0.92) spot('porch-thing', ['furniture:sack'], u, v, 0.5, 0.5, rng() * 6, { fit: true });
      else {
        // (boots left at the door)
        for (const k of [-0.075, 0.075]) {
          const turn = span(-0.25, 0.25);
          put('v-porch-boot', smoothBlob([[-0.05, 0], [-0.055, 0.12], [-0.045, 0.24], [0.045, 0.24], [0.055, 0.12], [0.05, 0]].map(([x, y]) => at(u + k + x * Math.cos(turn) - y * Math.sin(turn), v - 0.1 + y * Math.cos(turn) + x * Math.sin(turn)))));
          const top = at(u + k, v - 0.045);
          put('v-porch-boot-top', circleD(top.x, top.y, 0.028));
        }
      }
    }
  }

  // ---- bottom to top, each once for the whole map ----
  const layers: Layer[] = [];
  const flat = (name: string, className = name) => paths[name] && layers.push({ d: paths[name], className, when: 'tex' });
  const pics = (group: string) => out.spots.some((s) => s.group === group) && layers.push({ d: '', className: '', art: group, when: 'tex' });
  const wooden = (level: string) => {
    for (const [key, d] of grain) {
      const [l, turn, wood] = key.split(' ');
      if (l === level) layers.push({ d, className: 'v-porch', tex: 'wall:post', rot: (Number(turn) * Math.PI) / 180, coat: (climate === 'snow' ? COLD : WOOD)[wood as Wood], when: 'tex' });
    }
  };
  flat('v-porch-earth');
  for (const k of [3, 2, 1]) {
    flat(`v-porch-joint-${k}`, 'v-porch-joint');
    pics(`porch-stone-${k}`);
    flat(`v-porch-nose-${k}`, 'v-porch-nose');
    flat(`v-porch-shade-${k}`, 'v-porch-shade');
  }
  for (const level of ['low', 'top']) {
    flat(`${level}-under`, 'v-porch-under');
    wooden(level);
    for (const part of ['dim', 'new', 'light', 'splits', 'nails', 'shade']) flat(`${level}-${part}`, `v-porch-${part}`);
  }
  for (const n of [0, 1, 2]) flat(`drift-${n}`, `v-porch-drift ${climate}`);
  for (const name of ['v-porch-grime', 'v-porch-mat', 'v-porch-weave', 'v-porch-hem']) flat(name);
  pics('porch-mat');
  flat('rail-line', 'v-porch-rail');
  wooden('rail');
  pics('porch-post');
  flat('v-porch-boot');
  flat('v-porch-boot-top');
  pics('porch-thing');
  pics('porch-plant');
  pics('porch-bloom');
  return { ...out, layers };
}
