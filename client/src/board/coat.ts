// Coats: the packs' pictures made over for other countries, pixel by pixel, when they are loaded
// (the packs have nothing for snow or desert, and more pictures would mean more to download).
// Snow lies on what is lit and leaves the dark gaps and outlines, so a coated picture keeps its
// drawing; dry country turns greens to straw. Each picture is made over once, in the painter.

/**
 * snow: laid thick (trees, bushes, rocks, hay) · dusted: a little in places (carts, barrels) ·
 * fir: a snowy fir's tiers of branches · rime: along bare branches · snowroof: lodged in the courses of a roof · furrow: drifted over a field's rows · snowfield: sand seen as snow · frost: frozen earth
 * and stones with snow in the hollows · withered: dead grass · dry: scrub and straw · sandy: sand
 * blown over it · slabs: a floor of square slabs grown old (`slabs~1`: well kept, `~2` worn, `~3` ancient; `~0`: its stone alone, without joints) · hewn: the blocks of an old wall (`hewn~0` to `~7`: eight well kept ones, `~8` to `~15` worn, `~16` to `~23` ancient, `~24` to `~27` fallen and lying in the earth); a hundred more on each is the same in sandstone, two hundred more under frost, two hundred more under frost · clay: sunbaked plaster · faded: bleached by the sun · sunlit: sand in full light (the lie of the land darkens it, relief.ts) · trodden: earth the colour of the sand · crop: a thirsty green field · ripe: one of straw · icy: cold grey water ·
 * meadow: green country's ground in full light · tilled: its fields, the furrows deeper · leafy: its crowns and bushes ·
 * daylit: a thing standing in the open, its dark parts lifted so it reads across a room (the ink stays) ·
 * dye-…: the pale cloth of a picture dyed, the rest left alone · cloth-…: a rippled ground seen as dyed cloth.
 */
/** The dyes of a desert town's cloths, all earthy. */
export const DYES = ['red', 'ochre', 'blue', 'green', 'plum'] as const;
export type Dye = (typeof DYES)[number];
const DYE: Record<Dye | 'linen', RGB> = { red: [128, 54, 40], ochre: [146, 104, 50], blue: [62, 84, 94], green: [80, 92, 60], plum: [92, 58, 70], linen: [150, 134, 108] };

export type Coat = 'snow' | 'dusted' | 'snowroof' | 'snowfield' | 'frost' | 'withered' | 'dry' | 'sandy' | 'clay' | 'furrow' | 'faded' | 'fir' | 'rime' | 'sunlit' | 'trodden' | 'crop' | 'ripe' | 'icy' | 'meadow' | 'tilled' | 'leafy' | 'daylit' | 'slabs' | 'hewn' | `dye-${Dye}` | `cloth-${Dye | 'linen'}`;

/** A coat, and for rounded things the way to the sun in eighths of a turn (`snow~3`): lit on that side, darker on the other. (Old stone: how old it is instead.) */
export type CoatRef = Coat | `${Coat}~${number}`;

type RGB = [number, number, number];
/** Snow in the shade and in the light, under a grey winter sky. */
const SNOW_DARK: RGB = [106, 117, 136];
const SNOW_LIGHT: RGB = [200, 206, 213];

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const step = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Smooth noise (about 0 to 1) over a picture, `nx` × `ny` cells across, joining at its edges (tiles repeat). */
function noiseOver(w: number, h: number, nx: number, ny: number, salt: number) {
  // (a slope in a chance direction at each corner of the cells: patches with no squares in them)
  const gx = new Float32Array(nx * ny);
  const gy = new Float32Array(nx * ny);
  for (let i = 0; i < gx.length; i++) {
    let k = Math.imul(i + 1, 374761393) ^ Math.imul(salt + 7, 668265263);
    k = Math.imul(k ^ (k >>> 13), 1274126177);
    const a = (((k ^ (k >>> 16)) >>> 0) / 4294967296) * Math.PI * 2;
    gx[i] = Math.cos(a);
    gy[i] = Math.sin(a);
  }
  return (x: number, y: number) => {
    const fx = (x / w) * nx;
    const fy = (y / h) * ny;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const u = fx - x0;
    const v = fy - y0;
    const l = x0 % nx;
    const r = (x0 + 1) % nx;
    const t = (y0 % ny) * nx;
    const b = ((y0 + 1) % ny) * nx;
    const su = u * u * u * (u * (u * 6 - 15) + 10);
    const sv = v * v * v * (v * (v * 6 - 15) + 10);
    const top = (gx[t + l] * u + gy[t + l] * v) * (1 - su) + (gx[t + r] * (u - 1) + gy[t + r] * v) * su;
    const low = (gx[b + l] * u + gy[b + l] * (v - 1)) * (1 - su) + (gx[b + r] * (u - 1) + gy[b + r] * (v - 1)) * su;
    return 0.5 + (top + (low - top) * sv) * 1.05;
  };
}

/** Where a picture's darks and lights lie (the tenth and ninetieth part of what is drawn). */
function range(p: Uint8ClampedArray): [number, number] {
  const count = new Uint32Array(256);
  let all = 0;
  for (let i = 0; i < p.length; i += 4)
    if (p[i + 3] > 160) {
      count[(p[i] * 54 + p[i + 1] * 183 + p[i + 2] * 19) >> 8]++;
      all++;
    }
  const at = (share: number) => {
    let left = all * share;
    for (let v = 0; v < 256; v++) if ((left -= count[v]) <= 0) return v;
    return 255;
  };
  const lo = at(0.1);
  return [lo, Math.max(lo + 12, at(0.9))];
}

/** How light a thing's own colours (not its ink) should be on average, and the most they are lifted. */
const DAYLIT = 104;
const LIFT = 0.64;
/**
 * Things out in the open, brought out of the dark: the packs paint many nearly black (cloaks,
 * barrels, benches), and from across a room they were blots. The darker the picture, the more its
 * middle tones come up; ink, lights and pictures that are light already stay as they are.
 */
function daylit(p: Uint8ClampedArray) {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < p.length; i += 4) {
    const lum = (p[i] * 54 + p[i + 1] * 183 + p[i + 2] * 19) >> 8;
    if (p[i + 3] > 160 && lum > 14) {
      sum += lum;
      n++;
    }
  }
  if (!n || sum / n >= DAYLIT) return;
  const power = Math.max(LIFT, Math.log(DAYLIT / 255) / Math.log(sum / n / 255));
  // (worked out once for every lightness)
  const gain = Float32Array.from({ length: 256 }, (_, v) => 1 + ((v / 255) ** (power - 1) - 1) * step(3, 16, v));
  for (let i = 0; i < p.length; i += 4) {
    if (!p[i + 3]) continue;
    const lum = (p[i] * 54 + p[i + 1] * 183 + p[i + 2] * 19) >> 8;
    const k = gain[lum];
    // (lighter, not gaudier: the packs' orange wood would glow)
    const grey = lum * k * Math.min(0.3, (k - 1) * 0.5);
    const own = k - k * Math.min(0.3, (k - 1) * 0.5);
    for (let c = i; c < i + 3; c++) p[c] = p[c] * own + grey;
  }
}

/** Makes a picture over in place: `p` its pixels (RGBA), `uw` × `uh` the map units it covers. */
export function coatPixels(p: Uint8ClampedArray, w: number, h: number, ref: CoatRef, uw: number, uh: number) {
  const [coat, eighth] = ref.split('~') as [Coat, string?];
  if (coat === 'daylit') return daylit(p);
  if (coat === 'slabs' || coat === 'hewn') return weather(p, w, h, coat, Number(eighth ?? 1), uw, uh);
  const way = (Number(eighth ?? 0) * Math.PI) / 4;
  const [sunX, sunY] = eighth === undefined ? [0, 0] : [Math.cos(way), Math.sin(way)];
  const dyed = /^(dye|cloth)-(.+)$/.exec(coat);
  const dye = dyed && DYE[dyed[2] as Dye | 'linen'];
  const [lo, hi] = range(p);
  const across = (cell: number) => [Math.max(2, Math.round(uw / cell)), Math.max(2, Math.round(uh / cell))] as const;
  const plain = noiseOver(w, h, ...across(coat === 'frost' || coat === 'snowroof' || coat === 'sandy' ? 0.9 : 0.6), 1);
  const fine = noiseOver(w, h, ...across(0.17), 2);
  // (pulled about by smaller noise, so no patch shows the noise's own squares)
  const pull = noiseOver(w, h, ...across(0.38), 3);
  const far = Math.min(w, h, (w / Math.max(0.1, uw)) * 0.3);
  const wrap = (v: number, n: number) => ((Math.round(v) % n) + n) % n;
  const broad = (x: number, y: number) => plain(wrap(x + (pull(x, y) - 0.5) * far, w), wrap(y + (pull(y % w, x % h) - 0.5) * far, h));
  let r = 0;
  let g = 0;
  let b = 0;
  const mix = (c: RGB, k: number) => {
    r += (c[0] - r) * k;
    g += (c[1] - g) * k;
    b += (c[2] - b) * k;
  };
  const snow: RGB = [0, 0, 0];
  const lay = (light: number, k: number) => {
    for (let c = 0; c < 3; c++) snow[c] = SNOW_DARK[c] + (SNOW_LIGHT[c] - SNOW_DARK[c]) * light;
    mix(snow, k);
  };
  /** Paler or stronger colour, darker or lighter, cooler or warmer. */
  const tone = (sat: number, red: number, green: number, blue: number) => {
    const grey = r * 0.21 + g * 0.715 + b * 0.075;
    r = (grey + (r - grey) * sat) * red;
    g = (grey + (g - grey) * sat) * green;
    b = (grey + (b - grey) * sat) * blue;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (!p[i + 3]) continue;
      r = p[i];
      g = p[i + 1];
      b = p[i + 2];
      let lum = (r * 54 + g * 183 + b * 19) / 256;
      const t = clamp01((lum - lo) / (hi - lo));
      const n = broad(x, y) * 0.62 + fine(x, y) * 0.38;
      if (dye) {
        const top = Math.max(r, g, b);
        const grey = (top - Math.min(r, g, b)) / (top || 1);
        if (dyed[1] === 'cloth') {
          const k = 0.94 + ((lum - (lo + hi) / 2) / (hi - lo)) * 0.4 + (n - 0.5) * 0.16;
          [r, g, b] = [dye[0] * k, dye[1] * k, dye[2] * k];
        } else mix([(dye[0] * lum) / 158, (dye[1] * lum) / 158, (dye[2] * lum) / 158], step(58, 96, lum) * (1 - step(0.2, 0.32, grey)));
      }
      switch (coat) {
        case 'snow':
          // (in clumps: here the snow lies thick, there the branches show, frosted)
          tone(0.42, 0.86, 0.9, 1);
          mix([66, 74, 86], 0.4);
          lay(0.22 + 0.7 * t, step(0.3, 0.74, t * 0.46 + broad(x, y) * 0.62 + fine(x, y) * 0.16) * 0.9);
          break;
        case 'fir': {
          // (a fir from above: rings of branches, each snowy at its tips and dark green where it
          // comes out from under the one above)
          const u = (x / w - 0.5) * 2;
          const v = (y / h - 0.5) * 2;
          const out = Math.hypot(u, v);
          const turn = Math.atan2(v, u) / (Math.PI * 2);
          const ring = (k: number) => out * 3.4 + 0.42 * Math.abs((((turn * (7 + k * 4) + k * 0.37) % 1) + 1) % 1 - 0.5);
          const tier = Math.max(0, Math.floor(ring(Math.floor(out * 3.4))));
          const tip = ring(tier) % 1;
          tone(0.3, 0.6, 0.7, 0.78);
          mix([40, 53, 55], 0.62);
          lay(0.2 + 0.5 * t + 0.3 * tip, step(0.3, 0.84, tip * 0.36 + t * 0.5 + (n - 0.5) * 0.8 + (out < 0.16 ? 0.3 : 0.06)) * 0.92);
          break;
        }
        case 'rime':
          tone(0.5, 0.8, 0.82, 0.92);
          lay(0.5 + 0.4 * t, step(0.42, 0.74, t * 0.55 + n * 0.5) * 0.8);
          break;
        case 'dusted':
          tone(0.8, 0.94, 0.96, 1.04);
          // (never in the dark of a barrel's or a well's mouth)
          lay(0.45 + 0.45 * t, step(0.56, 0.78, n * 0.95 + t * 0.14) * 0.8 * step(26, 58, lum));
          break;
        case 'snowroof':
          tone(0.6, 0.72, 0.76, 0.86);
          lay(0.35 + 0.65 * t, step(0.5, 0.78, t * 0.42 + n * 0.72) * 0.85);
          break;
        case 'snowfield': {
          // (the sand's own light and dark, much softer)
          const k = 1.06 + ((lum - (lo + hi) / 2) / (hi - lo)) * 0.34 + (broad(x, y) - 0.5) * 0.08;
          r = 128 + 110 * k;
          g = 140 + 101 * k;
          b = 158 + 87 * k;
          break;
        }
        case 'frost':
          tone(0.28, 1.28, 1.3, 1.4);
          lay(0.6 + 0.4 * t, step(0.4, 0.74, broad(x, y) * 0.78 + fine(x, y) * 0.1 + (1 - t) * 0.18) * 0.7);
          break;
        case 'furrow':
          // (snow over the whole field: the furrows only a softer grey, a crest of earth here and there)
          tone(0.6, 0.95, 0.96, 1.02);
          mix([98, 98, 102], 0.45);
          lay(0.32 + 0.5 * t, step(0.1, 0.62, n * 0.66 + t * 0.4) * 0.9);
          r *= 1.24;
          g *= 1.24;
          b *= 1.22;
          break;
        case 'withered':
          tone(0, 1.12, 0.98, 0.74);
          lay(0.5 + 0.5 * t, step(0.58, 0.8, n * 0.7 + t * 0.4) * 0.7);
          break;
        case 'dry': {
          // (fields and tufts lie flat: the land's own shade darkens them)
          const up = eighth === undefined ? 1.35 : 1;
          tone(0.3, 1.06 * up, 0.95 * up, 0.74 * up);
          r += 16;
          g += 13;
          b += 7;
          break;
        }
        case 'icy':
          tone(0.3, 0.98, 1.04, 1.12);
          break;
        case 'meadow':
        case 'tilled':
        case 'leafy': {
          // (more between light and dark round the picture's own middle, then brighter and warmer)
          const mid = (lo + hi) / 2;
          const [gap, up] = coat === 'meadow' ? [1.3, 1.56] : coat === 'tilled' ? [1.4, 2.05] : [1.22, 0.98];
          const k = (Math.max(2, mid + (lum - mid) * gap) / Math.max(2, lum)) * up;
          if (coat === 'leafy') tone(0.84, 1, 1, 1);
          else tone(0.95, 1.01, 1, 0.96);
          r *= k;
          g *= k;
          b *= k;
          break;
        }
        case 'crop':
        case 'ripe':
        case 'trodden': {
          const k = 0.98 + ((lum - (lo + hi) / 2) / (hi - lo)) * 0.42 + (n - 0.5) * 0.14;
          const base = coat === 'crop' ? [142, 134, 80] : coat === 'ripe' ? [196, 166, 98] : [188, 157, 112];
          r = base[0] * k;
          g = base[1] * k;
          b = base[2] * k;
          break;
        }
        case 'sunlit':
          tone(0.9, 1.42, 1.42, 1.46);
          break;
        case 'faded':
          tone(0.62, 1, 0.95, 0.83);
          break;
        case 'sandy':
          tone(0.7, 1.12, 1.04, 0.84);
          mix([148, 122, 80], step(0.3, 0.85, n * 0.85 + (1 - t) * 0.2) * 0.6 * step(26, 58, lum));
          break;
        case 'clay': {
          const k = 0.94 + ((lum - (lo + hi) / 2) / (hi - lo)) * 0.24 + (n - 0.5) * 0.16;
          r = 168 * k;
          g = 143 * k;
          b = 104 * k;
        }
      }
      if (eighth !== undefined) {
        // (a round thing: bright where it faces the sun, dark and cooler underneath)
        const side = ((x / w - 0.5) * sunX + (y / h - 0.5) * sunY) * 2;
        const out = Math.min(1, Math.hypot(x / w - 0.5, y / h - 0.5) * 2);
        const k = side > 0 ? 1 + 0.26 * step(0, 0.75, side) : 1 - 0.5 * step(0, 0.85, -side);
        const deep = k * (1.06 - 0.2 * out * out);
        r *= deep * (side < 0 ? 1 + 0.1 * side : 1.02);
        g *= deep;
        b *= deep * (side < 0 ? 1 - 0.06 * side : 0.98);
      }
      p[i] = r;
      p[i + 1] = g;
      p[i + 2] = b;
    }
}

/** A number from 0 to 1 by chance, always the same for the same two (and salt). */
function chance(i: number, j: number, salt: number) {
  let k = Math.imul(i + 11, 374761393) ^ Math.imul(j + 17, 668265263) ^ Math.imul(salt + 3, 1440662683);
  k = Math.imul(k ^ (k >>> 13), 1274126177);
  return ((k ^ (k >>> 16)) >>> 0) / 4294967296;
}

/** A length cut into uneven pieces, `lo` to `hi` long: where each ends (the last at the full length). */
function cutsOf(all: number, lo: number, hi: number, salt: number, row: number): number[] {
  const ends: number[] = [];
  for (let at = 0, i = 0; at < all - lo * 0.5; i++) ends.push((at += lo + (hi - lo) * chance(i, row, salt + 60) ** 1.4));
  const k = all / ends[ends.length - 1];
  return ends.map((v, i) => (i === ends.length - 1 ? all + 1 : v * k));
}

/**
 * Old stone: what the years do to a floor of slabs and to hewn blocks, worked into the picture
 * itself, so no wear has to be drawn on the map. Joints open and fill with dirt, corners break off,
 * hairline cracks, slabs sunk or mended with other stone, damp, moss and lichen.
 */
function weather(p: Uint8ClampedArray, w: number, h: number, coat: 'slabs' | 'hewn', ref: number, uw: number, uh: number) {
  const [n, sandstone, frosted] = [ref % 100, ref >= 100 && ref < 200, ref >= 200];
  // (a block's picture is laid some six tenths of a square long)
  if (coat === 'hewn') [uw, uh] = [0.62, (0.62 * h) / w];
  const px = w / uw; // (pixels a square)
  const cells = (c: number) => [Math.max(2, Math.round(uw / c)), Math.max(2, Math.round(uh / c))] as const;
  const salt = n * 31;
  const broad = noiseOver(w, h, ...cells(coat === 'hewn' ? 0.3 : 1.3), salt + 1);
  const mid = noiseOver(w, h, ...cells(coat === 'hewn' ? 0.13 : 0.42), salt + 2);
  const fine = noiseOver(w, h, ...cells(coat === 'hewn' ? 0.05 : 0.11), salt + 3);
  const line = noiseOver(w, h, ...cells(coat === 'hewn' ? 0.4 : 0.85), salt + 4);
  const [lo, hi] = range(p);
  const middle = (lo + hi) / 2;
  let [r, g, b] = [0, 0, 0];
  const mix = (c: RGB, k: number) => {
    r += (c[0] - r) * k;
    g += (c[1] - g) * k;
    b += (c[2] - b) * k;
  };
  const dirt: RGB = [30, 24, 16];
  const age = coat === 'slabs' ? [0.4, 0.25, 0.65, 1][Math.min(3, n)] : coat === 'hewn' ? [0.25, 0.65, 1, 0.2][Math.min(3, Math.floor(n / 8))] : 0;
  // Its slabs: rows of uneven depth, each cut its own way, some twice as long as others.
  const S = 0.5;
  const rows = coat === 'slabs' && n ? cutsOf(uh, 0.4, 0.62, salt, 0) : [];
  const cuts = rows.map((_, k) => cutsOf(uw, 0.38, 1.15, salt, k + 1));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (!p[i + 3]) continue;
      [r, g, b] = [p[i], p[i + 1], p[i + 2]];
      let lum = (r * 54 + g * 183 + b * 19) / 256;
      const [B, M, F] = [broad(x, y), mid(x, y), fine(x, y)];
      if (coat === 'slabs') {
        const [ux, uy] = [x / px, y / px];
        // (the picture's own joints, half a square apart, are left out: only its grain stays)
        const own = (v: number) => Math.min(v - Math.floor(v / S) * S, S - (v - Math.floor(v / S) * S));
        if (Math.min(own(ux), own(uy)) < 0.055) lum = middle + (F - 0.5) * (hi - lo) * 0.3;
        // Which slab this is, how far in from its edges; the joints waver, as if cut by hand.
        let [si, sj, ex, ey, fx, fy] = [0, 0, 1, 1, 1, 1];
        if (n) {
          const at = (v: number, all: number) => ((v % all) + all) % all;
          const [wx, wy] = [at(ux + (M - 0.5) * 0.07, uw), at(uy + (line(x, y) - 0.5) * 0.09 + (M - 0.5) * 0.04, uh)];
          sj = rows.findIndex((v) => wy < v);
          fy = wy - (sj ? rows[sj - 1] : 0);
          ey = Math.min(fy, rows[sj] - wy);
          si = cuts[sj].findIndex((v) => wx < v);
          fx = wx - (si ? cuts[sj][si - 1] : 0);
          ex = Math.min(fx, cuts[sj][si] - wx);
        }
        const one = chance(si, sj, salt);
        // (each corner has its own number, the same for the slabs that meet there)
        const [ci, cj] = [Math.round((ux + 0.13) / 0.31), Math.round(uy / 0.31)];
        // Its colour: warm grey, darker and lighter in wide patches, each slab only a shade off.
        let k = 0.93 + ((lum - middle) / (hi - lo)) * 0.17 + (B - 0.5) * 0.34 + (n ? (one - 0.5) * 0.13 : 0) + (F - 0.5) * 0.12;
        const sunk = n > 0 && one < 0.09 * age + 0.015;
        if (sunk) k *= 0.82;
        const warm = (n ? chance(si, sj, salt + 5) - 0.5 : 0) * 7 + Math.max(-0.2, M - 0.5) * 12;
        [r, g, b] = [(101 + warm) * k, (90 + warm * 0.45) * k, (72 - warm * 0.4) * k];
        // (a slab put in later: other stone, paler and cooler)
        if (n && one > 0.975) mix([118, 114, 104], 0.4);
        const near = Math.min(ex, ey);
        // Joints, wider where the mortar is gone; a worn rim on the far side, light catching it.
        const open = 0.012 + 0.045 * age * step(0.52, 0.8, M) + 0.008 * F;
        const crumble = near + (F - 0.5) * 0.035 * age;
        if (sunk && (fx < 0.07 || fy < 0.07)) mix(dirt, 0.4 * (1 - Math.min(fx, fy) / 0.07));
        if (n && near < open + 0.035 && (fx < 0.05 || fy < 0.05)) mix([140, 129, 108], 0.13);
        if (crumble < open) mix(dirt, 0.72);
        else if (crumble < open + 0.025) mix(dirt, 0.16);
        // Corners broken off.
        const reach = 0.03 + 0.2 * age * Math.max(0, chance(ci, cj, salt + 9) - 0.55) * 2;
        if (ex + ey < reach + (F - 0.5) * 0.06) mix(dirt, 0.6);
        // A slab broken right through, its halves a shade apart.
        if (n && chance(si, sj, salt + 30) < 0.03 + 0.09 * age) {
          const lean = (chance(si, sj, salt + 31) - 0.5) * 1.6;
          const off = (fx - 0.24) * (0.8 + Math.abs(lean)) + (fy - 0.24) * lean + (M - 0.5) * 0.16;
          if (Math.abs(off) < 0.011 + 0.01 * F) mix(dirt, 0.78);
          else if (off > 0) mix(dirt, 0.11);
        }
        // Hairline cracks here and there.
        const crack = Math.abs(line(x, y) - 0.5 + (F - 0.5) * 0.03);
        if (crack < 0.0045 + 0.003 * F && B > 0.62 - 0.12 * age) mix(dirt, 0.62);
        // Damp in patches, green in the joints there.
        const wet = step(0.55, 0.85, 1 - B + (M - 0.5) * 0.5) * (0.12 + 0.24 * age);
        mix([38, 37, 24], wet);
        if (near < 0.05 && M > 0.6 && B < 0.47) mix([56, 64, 30], 0.55 * age * step(0.6, 0.7, M));
      } else {
        // A hewn block: warm grey, stained, its edges and corners worn off.
        const k = 1 + (B - 0.5) * 0.42 + (F - 0.5) * 0.22;
        const v = (0.8 + ((lum - middle) / (hi - lo)) * 0.42) * k;
        const warm = (chance(n, 1, 5) - 0.3) * 14 + Math.max(-0.2, M - 0.5) * 14;
        [r, g, b] = [(114 + warm) * v, (103 + warm * 0.5) * v, (84 - warm * 0.4) * v];
        // (one that fell: earth and damp all over it)
        if (n >= 24) mix([46, 38, 25], 0.36 + 0.3 * step(0.35, 0.7, B + (F - 0.5) * 0.3));
        const [ex, ey] = [Math.min(x, w - x) / px, Math.min(y, h - y) / px];
        const crack = Math.abs(line(x, y) - 0.5 + (F - 0.5) * 0.05);
        if (crack < 0.012 && chance(n, 2, 7) < 0.3 + age * 0.4) mix(dirt, 0.6);
        // (lichen in small pale and ochre spots, moss creeping in from an edge)
        if (M > 0.71 - 0.05 * age && F > 0.42) mix(chance(n, 3, 1) < 0.5 ? [126, 122, 86] : [122, 98, 50], 0.4);
        mix([50, 58, 27], step(0.62, 0.8, B + 0.18 - ey * 1.1) * 0.55 * age);
        const corner = chance(x < w / 2 ? 1 : 2, y < h / 2 ? 1 : 2, salt + 9);
        const nib = Math.min(Math.min(ex, ey) - (0.012 + 0.09 * age * Math.max(0, M - 0.42) * 2.2), ex + ey - (0.05 + 0.2 * age * corner + (F - 0.5) * 0.07));
        if (nib < 0) p[i + 3] = 0;
        else if (nib < 0.022) mix(dirt, 0.8);
        else if (nib < 0.05 && F > 0.45) mix(dirt, 0.25);
      }
      if (sandstone) {
        // (sandstone, bleached by the sun, sand blown into every hollow)
        const v = (r * 54 + g * 183 + b * 19) / 256;
        const blown = step(0.56, 0.8, B + (F - 0.5) * 0.3) * 0.5;
        [r, g, b] = [v * 1.42 + 14, v * 1.18 + 8, v * 0.86 + 2];
        mix([150, 116, 70], blown);
      }
      if (frosted) {
        // (cold grey stone, snow blown over the floor and into the hollows)
        const v = (r * 54 + g * 183 + b * 19) / 256;
        [r, g, b] = [v * 0.98 + 6, v * 1.05 + 9, v * 1.2 + 14];
        const lies = coat === 'slabs' && n ? step(0.4, 0.85, B * 0.7 + M * 0.3 + (F - 0.5) * 0.2) * 0.62 : step(0.6, 0.75, M + (F - 0.5) * 0.3) * 0.42;
        mix([188, 199, 216], lies);
      }
      p[i] = r;
      p[i + 1] = g;
      p[i + 2] = b;
    }
}
