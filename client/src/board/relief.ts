// The lie of the land out of doors, as light and dark for the shadow picture
// (board/shadows.ts): snowdrifts, dunes and grassy humps with a lit and a shaded side, banks blown up against
// walls, fences and trees, roads trodden down with their ruts and a bank along each edge, and
// footprints. One height for every point, lit by the sun of the hour. Worked out in pieces, so
// the page can answer a tap in between.

import type { Feature, Place } from '../../../shared/places.ts';
import { makeRng } from '../../../shared/random.ts';
import { partOutline, rect } from '../../../shared/shapes.ts';
import { fieldNoise, shapeCanvas, sstep } from '../map/raster.ts';
import { partsOf } from '../map/houses.ts';
import { offsetLine } from '../map/svg.ts';
import type { Climate } from '../map/climate.ts';
import { runoffs, type Ground } from '../map/textured.ts';

type Pt = { x: number; y: number };

/** Pixels a map unit, and at most this many in all. */
const RES = 8;
const MAX = 800_000;
/** The page gets a turn after this long (ms). */
const TURN = 10;

/** The colour the shaded side goes to, and the lit side (multiplied; flat ground lies in between). */
const TONES = {
  snow: { dark: [84, 104, 150], lit: [255, 253, 246], flat: 0.66 },
  desert: { dark: [92, 66, 50], lit: [255, 249, 232], flat: 0.66 },
  green: { dark: [58, 60, 62], lit: [255, 248, 222], flat: 0.58 },
} as const;

/** The shade of flat ground, laid over all of it until the picture is worked out (so nothing flashes up pale). */
export const flatShade = (climate: Exclude<Climate, null>) => {
  const { dark, lit, flat } = TONES[climate];
  return `rgb(${dark.map((d, i) => Math.round(d + (lit[i] - d) * flat)).join(', ')})`;
};

/** Gives the page its turn when the last one was a while ago. */
export function turns() {
  let t = performance.now();
  return async (now = false) => {
    if (!now && performance.now() - t < TURN) return;
    // (only when the page has nothing better to do: a tap always goes first)
    await new Promise<void>((done) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(() => done(), { timeout: 120 }) : setTimeout(done, 0)));
    t = performance.now();
  };
}

/** As `blur` (map/raster.ts), a few lines at a time. */
async function blurred(v: Float32Array, w: number, h: number, r: number, rest: ReturnType<typeof turns>) {
  let a = v;
  let b: Float32Array = new Float32Array(v.length);
  for (let pass = 0; pass < 4; pass++) {
    const flat = pass % 2 === 0;
    const [n, lines, along, across] = flat ? [w, h, 1, w] : [h, w, w, 1];
    for (let l = 0; l < lines; l++) {
      if (l % 4 === 0) await rest();
      const o = l * across;
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += a[o + Math.max(0, Math.min(n - 1, i)) * along];
      for (let i = 0; i < n; i++) {
        b[o + i * along] = sum / (2 * r + 1);
        sum += a[o + Math.min(n - 1, i + r + 1) * along] - a[o + Math.max(0, i - r) * along];
      }
    }
    [a, b] = [b, a];
  }
  // (four passes: the last one ends in v)
}

export async function reliefPicture(place: Place, ground: Ground, climate: Exclude<Climate, null>, sun: Pt, strength: number): Promise<HTMLCanvasElement | null> {
  const rest = turns();
  const { w, h } = place.size;
  const res = Math.min(RES, Math.sqrt(MAX / (w * h)));
  const cw = Math.ceil(w * res);
  const ch = Math.ceil(h * res);
  const by = <T extends Feature['t']>(t: T) => place.features.filter((f): f is Extract<Feature, { t: T }> => f.t === t);
  const px = (u: number) => Math.max(1, Math.round(u * res));
  const N = fieldNoise(place.seed + 77);
  const snow = climate === 'snow';
  const green = climate === 'green';

  const shape = async (soft: number, draw: (g: CanvasRenderingContext2D) => void) => {
    await rest(true);
    const s = shapeCanvas(cw, ch, res);
    draw(s.ctx);
    await rest(true);
    // (read a strip at a time: how much of each point is covered)
    const v = new Float32Array(cw * ch);
    for (let y = 0; y < ch; y += 32) {
      const { data } = s.ctx.getImageData(0, y, cw, Math.min(32, ch - y));
      for (let i = 3, o = y * cw; i < data.length; i += 4) v[o++] = data[i] / 255;
      await rest();
    }
    if (soft) await blurred(v, cw, ch, px(soft), rest);
    return v;
  };
  const line = (g: CanvasRenderingContext2D, pts: Pt[]) => {
    g.beginPath();
    pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
    g.stroke();
  };
  const outline = (g: CanvasRenderingContext2D, pts: Pt[]) => {
    g.beginPath();
    pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
    g.closePath();
    g.fill();
  };
  // ---- what the wind piles snow and sand against ----
  const walls = await shape(0.55, (g) => {
    g.lineJoin = 'round';
    g.lineWidth = 0.9;
    for (const b of by('building'))
      for (const p of partsOf(b)) {
        outline(g, partOutline(p));
        g.stroke();
      }
    g.lineWidth = 1.6;
    for (const f of by('fence')) if (f.stone) line(g, f.pts);
    // (earth thrown up against a town's wall)
    for (const f of by('rampart')) {
      const past = f.kind === 'stone' ? 1.5 : 0.6;
      g.lineWidth = f.thick + past * 2;
      for (const l of f.lines) line(g, l);
      for (const t of f.towers) outline(g, rect(t.x, t.y, t.w + past * 2, t.d + past * 2, t.a));
    }
  });
  // (snowdrifts and dunes of the map itself)
  const mounds = await shape(0.8, (g) => {
    for (const p of by('patch')) if (p.kind === 'drift' || p.kind === 'dune') outline(g, p.poly);
  });
  // Green country's painted patches (beaches, mud, the sea) aren't as bright as its ground: they
  // keep their own light, and water lies flat.
  const painted = green ? by('patch') : [];
  const wet = painted.filter((p) => p.kind === 'water' || p.kind === 'sea' || p.kind === 'deep' || p.kind === 'ice');
  const patches = painted.length ? await shape(0.25, (g) => {
    for (const p of painted) outline(g, p.poly);
  }) : null;
  const waters = wet.length ? await shape(0.25, (g) => {
    for (const p of wet) outline(g, p.poly);
  }) : null;
  // (a town's ditch, and the gullies the rain cut from its wall)
  const cut = by('rampart').length ? await shape(0.3, (g) => {
    const rng = makeRng(place.seed ^ 0xd219);
    g.lineCap = 'round';
    for (const f of by('rampart')) {
      g.lineWidth = 1.5;
      for (const d of f.ditch ?? []) line(g, d.flatMap((p, i) => {
        const q = d[Math.min(d.length - 1, i + 1)];
        const n = Math.max(1, Math.round(Math.hypot(q.x - p.x, q.y - p.y)));
        return Array.from({ length: n }, (_, k) => {
          const at = { x: p.x + ((q.x - p.x) * k) / n, y: p.y + ((q.y - p.y) * k) / n };
          return { x: at.x + (N.value(at.x * 0.5, at.y * 0.5) - 0.5) * 0.7, y: at.y + (N.value(at.x * 0.5 + 40, at.y * 0.5) - 0.5) * 0.7 };
        });
      }));
      g.lineWidth = 0.3;
      for (const l of f.lines)
        for (const p of runoffs(f, l, rng)) {
          const bend = rng() - 0.5;
          line(g, [0, 0.8, 1.6, 2.3 + rng()].map((k) => ({ x: p.x + p.nx * k - p.ny * bend * k * 0.6, y: p.y + p.ny * k + p.nx * bend * k * 0.6 })));
        }
    }
  }) : null;
  const small = await shape(0.28, (g) => {
    g.lineWidth = 0.55;
    g.lineCap = 'round';
    for (const f of by('fence')) if (!f.stone) line(g, f.pts);
    for (const t of by('tree')) {
      g.beginPath();
      g.arc(t.x, t.y, Math.min(1.2, t.r * 0.6), 0, Math.PI * 2);
      g.fill();
    }
    for (const s of ground.decor) {
      if (s.keys[0] !== 'bush' && s.keys[0] !== 'rock' && s.keys[0] !== 'agave') continue;
      g.beginPath();
      g.arc(s.x, s.y, s.w * 0.55, 0, Math.PI * 2);
      g.fill();
    }
  });
  // ---- the roads: trodden down, a bank along their edges, ruts, and people's footprints ----
  const bare = ground.bare;
  const road = new Float32Array(cw * ch);
  if (bare)
    for (let y = 0; y < ch; y++) {
      await rest();
      for (let x = 0; x < cw; x++) road[y * cw + x] = bare.v[Math.min(bare.h - 1, Math.floor((y / res) * bare.res)) * bare.w + Math.min(bare.w - 1, Math.floor((x / res) * bare.res))] / 255;
    }
  const edge = road.slice();
  await blurred(road, cw, ch, px(0.12), rest);
  await blurred(edge, cw, ch, px(0.5), rest);
  const marks = await shape(0, (g) => {
    g.lineCap = 'round';
    for (const r of by('road')) {
      if (r.w < 1.8) continue;
      for (const [d, lw] of [[-0.62, 0.2], [0.62, 0.2], [-0.95, 0.13], [0.34, 0.13]]) {
        g.lineWidth = lw;
        // (wandering a little off their line)
        line(g, offsetLine(r.pts, d).flatMap((p, i, all) => {
          const q = all[Math.min(all.length - 1, i + 1)];
          const n = Math.max(1, Math.round(Math.hypot(q.x - p.x, q.y - p.y) / 1.5));
          return Array.from({ length: n }, (_, k) => {
            const at = { x: p.x + ((q.x - p.x) * k) / n, y: p.y + ((q.y - p.y) * k) / n };
            return { x: at.x + (N.value(at.x * 0.3 + d * 9, at.y * 0.3) - 0.5) * 0.7, y: at.y + (N.value(at.x * 0.3, at.y * 0.3 + d * 9) - 0.5) * 0.7 };
          });
        }));
      }
    }
    const rng = makeRng(place.seed ^ 0xf007);
    for (const t of ground.tracks) {
      for (let walker = 0; walker < 2; walker++) {
        const off = (rng() - 0.5) * 0.9;
        let left = 1;
        for (let i = 0; i < t.length - 1; i++) {
          const [a, b] = [t[i], t[i + 1]];
          const L = Math.hypot(b.x - a.x, b.y - a.y);
          const [ux, uy] = [(b.x - a.x) / (L || 1), (b.y - a.y) / (L || 1)];
          for (let s = 0; s < L; s += 0.42) {
            left = -left;
            const o = off + left * 0.13 + (rng() - 0.5) * 0.08;
            g.beginPath();
            g.ellipse(a.x + ux * s - uy * o, a.y + uy * s + ux * o, 0.17, 0.085, Math.atan2(uy, ux), 0, Math.PI * 2);
            g.fill();
          }
        }
      }
    }
  });

  // ---- the open land: long drifts across the wind, a gentle slope up and a steep fall ----
  const step = Math.max(0.25, Math.sqrt((w * h) / 90_000));
  const grid = async (fn: (x: number, y: number) => number) => {
    const gw = Math.ceil(w / step) + 2;
    const gh = Math.ceil(h / step) + 2;
    const g = new Float32Array(gw * gh);
    for (let j = 0; j < gh; j++) {
      await rest();
      for (let i = 0; i < gw; i++) g[j * gw + i] = fn(i * step, j * step);
    }
    return (x: number, y: number) => {
      const [fx, fy] = [x / step, y / step];
      const [i, j] = [Math.floor(fx), Math.floor(fy)];
      const [u, v] = [fx - i, fy - j];
      const at = Math.min(gh - 2, j) * gw + Math.min(gw - 2, i);
      return (g[at] * (1 - u) + g[at + 1] * u) * (1 - v) + (g[at + gw] * (1 - u) + g[at + gw + 1] * u) * v;
    };
  };
  const swell = await grid((x, y) => N.fbm(x * 0.075, y * 0.11, 2));
  const where = await grid((x, y) => N.fbm(x * 0.06 + 31, y * 0.06 + 7, 2));
  const patchy = await grid((x, y) => N.fbm(x * 0.35 + 60, y * 0.35, 2));
  const H = new Float32Array(cw * ch);
  // (how high each thing stands: banks at walls, round small things, along the roads; how deep roads and ruts lie)
  const K = snow ? { walls: 0.95, small: 0.6, bank: 0.9, road: 0.28, marks: 0.3 } : green ? { walls: 0.4, small: 0.5, bank: 0.55, road: 0.42, marks: 0.26 } : { walls: 0.8, small: 0.42, bank: 0.42, road: 0.14, marks: 0.2 };
  const [wind, tall, fall] = snow ? [0.15, 0.62, 0.72] : [0.105, 1.05, 0.76];
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const i = y * cw + x;
      const ux = x / res;
      const uy = y / res;
      const sw = swell(ux, uy);
      const p = (ux * 0.86 + uy * 0.5) * wind + sw * 3.4;
      const f = p - Math.floor(p);
      const many = patchy(ux, uy);
      // (the shaded side is steep here and gentle there, and the crest comes and goes: never one even band)
      const top = fall - 0.3 * sstep(0.35, 0.65, swell(uy, ux));
      // (grass: low humps and hollows instead of drifts)
      const drift = green ? 0 : (f < top ? sstep(0, 1, f / top) : 1 - sstep(0, 1, (f - top) / (1 - top))) * (0.55 + 0.7 * sstep(0.3, 0.7, many));
      const open = Math.max(0, 1 - walls[i] * 1.4) * (1 - edge[i]);
      H[i] =
        sw * (green ? 7 : 2.4) * (0.3 + 0.7 * open) +
        (green ? many * 1.25 * (0.3 + 0.7 * open) : 0) +
        drift * tall * sstep(snow ? 0.42 : 0.36, 0.62, where(ux, uy)) * open +
        mounds[i] * (1 + 0.5 * many) +
        walls[i] * (0.35 + 1.1 * many) * K.walls +
        small[i] * (0.2 + 0.7 * many) * K.small +
        edge[i] * (1 - road[i]) * K.bank * (0.5 + many) -
        road[i] * K.road -
        (cut ? cut[i] * (green ? 1.15 : 1.7) * (0.7 + 0.6 * many) : 0) -
        marks[i] * K.marks;
    }
    await rest();
  }
  await blurred(H, cw, ch, 1, rest);

  // ---- lit by the sun ----
  const c = document.createElement('canvas');
  c.width = cw;
  c.height = ch;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const tones = TONES[climate];
  const rows = 4;
  for (let y0 = 0; y0 < ch; y0 += rows) {
    const n = Math.min(rows, ch - y0);
    const img = ctx.createImageData(cw, n);
    for (let y = y0; y < y0 + n; y++)
      for (let x = 0; x < cw; x++) {
        const i = y * cw + x;
        const gx = (H[y * cw + Math.min(cw - 1, x + 1)] - H[y * cw + Math.max(0, x - 1)]) * res * 0.5;
        const gy = (H[Math.min(ch - 1, y + 1) * cw + x] - H[Math.max(0, y - 1) * cw + x]) * res * 0.5;
        const v = -(gx * sun.x + gy * sun.y) * strength;
        // (the bottoms of roads and ruts get less of the sky)
        const flat = tones.flat - 0.02 * road[i] - 0.3 * marks[i];
        const t = v > 0 ? flat + (1 - flat) * Math.tanh(v * 1.5) : flat + flat * Math.tanh(v * 1.25) * 0.92;
        const water = ground.stream ? ground.stream.at(x / res, y / res).water : 0;
        const k = ((y - y0) * cw + x) * 4;
        const own = green ? Math.max(patches ? patches[i] : 0, water) : 0;
        const still = waters ? Math.max(waters[i], water) : water;
        for (let q = 0; q < 3; q++) {
          const at = (s: number) => tones.dark[q] + (tones.lit[q] - tones.dark[q]) * s;
          let m = at(t);
          m += (at(green ? tones.flat : 0.7) - m) * still;
          if (own) m += (Math.min(255, (m * 250) / at(tones.flat)) - m) * own;
          img.data[k + q] = m;
        }
        img.data[k + 3] = 255;
      }
    ctx.putImageData(img, 0, y0);
    await rest();
  }
  return c;
}
