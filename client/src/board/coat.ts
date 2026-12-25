// Coats: the packs' pictures made over for other countries, pixel by pixel, when they are loaded
// (the packs have nothing for snow or desert, and more pictures would mean more to download).
// Snow lies on what is lit and leaves the dark gaps and outlines, so a coated picture keeps its
// drawing; dry country turns greens to straw. Each picture is made over once, in the painter.

/**
 * snow: laid thick (trees, bushes, rocks, hay) · dusted: a little in places (carts, barrels) ·
 * fir: a snowy fir's tiers of branches · rime: along bare branches · snowroof: lodged in the courses of a roof · furrow: drifted over a field's rows · snowfield: sand seen as snow · frost: frozen earth
 * and stones with snow in the hollows · withered: dead grass · dry: scrub and straw · sandy: sand
 * blown over it · clay: sunbaked plaster · faded: bleached by the sun · sunlit: sand in full light (the lie of the land darkens it, relief.ts) · trodden: earth the colour of the sand · crop: a thirsty green field · ripe: one of straw · icy: cold grey water ·
 * meadow: green country's ground in full light · tilled: its fields, the furrows deeper · leafy: its crowns and bushes ·
 * dye-…: the pale cloth of a picture dyed, the rest left alone · cloth-…: a rippled ground seen as dyed cloth.
 */
/** The dyes of a desert town's cloths, all earthy. */
export const DYES = ['red', 'ochre', 'blue', 'green', 'plum'] as const;
export type Dye = (typeof DYES)[number];
const DYE: Record<Dye | 'linen', RGB> = { red: [128, 54, 40], ochre: [146, 104, 50], blue: [62, 84, 94], green: [80, 92, 60], plum: [92, 58, 70], linen: [150, 134, 108] };

export type Coat = 'snow' | 'dusted' | 'snowroof' | 'snowfield' | 'frost' | 'withered' | 'dry' | 'sandy' | 'clay' | 'furrow' | 'faded' | 'fir' | 'rime' | 'sunlit' | 'trodden' | 'crop' | 'ripe' | 'icy' | 'meadow' | 'tilled' | 'leafy' | `dye-${Dye}` | `cloth-${Dye | 'linen'}`;

/** A coat, and for rounded things the way to the sun in eighths of a turn (`snow~3`): lit on that side, darker on the other. */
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

/** Makes a picture over in place: `p` its pixels (RGBA), `uw` × `uh` the map units it covers. */
export function coatPixels(p: Uint8ClampedArray, w: number, h: number, ref: CoatRef, uw: number, uh: number) {
  const [coat, eighth] = ref.split('~') as [Coat, string?];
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
      const lum = (r * 54 + g * 183 + b * 19) / 256;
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
