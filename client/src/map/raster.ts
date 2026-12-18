// Pictures worked out pixel by pixel for the textured ground (map/textured.ts, map/stream.ts):
// shape canvases, blurs, noise, masks and multiplied shades. Pure helpers, no state.

import type { Point } from '../../../shared/geometry.ts';

/** A picture laid over a part of the place (map units): a mask, or a shade to multiply. */
export interface Pic {
  href: string;
  x: number;
  y: number;
  w: number;
  h: number;
}


/** Blurs a one-channel picture in place (a box blur, run twice: close to a soft gaussian). */
export function blur(v: Float32Array, w: number, h: number, r: number) {
  if (r < 1) return;
  const tmp = new Float32Array(v.length);
  const pass = (src: Float32Array, dst: Float32Array, horizontal: boolean) => {
    const n = horizontal ? w : h;
    const lines = horizontal ? h : w;
    for (let l = 0; l < lines; l++) {
      let sum = 0;
      const at = (i: number) => {
        const k = Math.max(0, Math.min(n - 1, i));
        return horizontal ? src[l * w + k] : src[k * w + l];
      };
      for (let i = -r; i <= r; i++) sum += at(i);
      for (let i = 0; i < n; i++) {
        dst[horizontal ? l * w + i : i * w + l] = sum / (2 * r + 1);
        sum += at(i + r + 1) - at(i - r);
      }
    }
  };
  for (let k = 0; k < 2; k++) {
    pass(v, tmp, true);
    pass(tmp, v, false);
  }
}

/** A canvas to draw a one-channel shape picture on, `res` pixels per map unit. */
export function shapeCanvas(cw: number, ch: number, res: number) {
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.setTransform(res, 0, 0, res, 0, 0);
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#fff';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const read = () => {
    const data = ctx.getImageData(0, 0, cw, ch).data;
    const v = new Float32Array(cw * ch);
    // (the alpha: white drawn see-through keeps its colour channels at full white)
    for (let i = 0; i < v.length; i++) v[i] = data[i * 4 + 3] / 255;
    return v;
  };
  return { ctx, read };
}


export function toImage(cw: number, ch: number, fill: (i: number, px: Uint8ClampedArray) => void, jpeg = false) {
  const canvas = document.createElement('canvas');
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(cw, ch);
  for (let i = 0; i < cw * ch; i++) fill(i, img.data);
  ctx.putImageData(img, 0, 0);
  return jpeg ? canvas.toDataURL('image/jpeg', 0.92) : canvas.toDataURL();
}

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** 0 below a, 1 above b, smooth in between. */
export const sstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};


/**
 * Value noise with a lattice one unit apart, and its sum over octaves (fbm, 0…1): as the approved
 * test scene's ground masks, so their edges break up the same way.
 */
export function fieldNoise(seed: number) {
  const hash = (x: number, y: number) => {
    let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 982451653)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
  const value = (x: number, y: number) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    let fx = x - ix;
    let fy = y - iy;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy);
    const b = hash(ix + 1, iy);
    const c = hash(ix, iy + 1);
    const d = hash(ix + 1, iy + 1);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
  const fbm = (x: number, y: number, oct = 4) => {
    let s = 0;
    let a = 0.5;
    let f = 1;
    let t = 0;
    for (let o = 0; o < oct; o++) {
      s += a * value(x * f + o * 17.3, y * f - o * 9.1);
      t += a;
      a *= 0.5;
      f *= 2.03;
    }
    return s / t;
  };
  return { value, fbm };
}

/**
 * A smooth function of the place sampled on a grid `step` units apart over a box, blended in
 * between: broad noise needn't be worked out for every pixel.
 */
export function onGrid(fn: (x: number, y: number) => number, x0: number, y0: number, w: number, h: number, step: number) {
  const gw = Math.ceil(w / step) + 2;
  const gh = Math.ceil(h / step) + 2;
  const g = new Float32Array(gw * gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) g[j * gw + i] = fn(x0 + i * step, y0 + j * step);
  return (x: number, y: number) => {
    const fx = Math.max(0, (x - x0) / step);
    const fy = Math.max(0, (y - y0) / step);
    const i = Math.min(gw - 2, Math.floor(fx));
    const j = Math.min(gh - 2, Math.floor(fy));
    const tx = Math.min(1, fx - i);
    const ty = Math.min(1, fy - j);
    const a = g[j * gw + i];
    const b = g[j * gw + i + 1];
    const c = g[(j + 1) * gw + i];
    const d = g[(j + 1) * gw + i + 1];
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
  };
}

/** A picture over the box x, y, w, h (map units), cw × ch pixels, each pixel's colour from `fill`. */
export function pic(x: number, y: number, w: number, h: number, cw: number, ch: number, fill: (i: number, px: Uint8ClampedArray) => void): Pic {
  return { href: toImage(cw, ch, fill, true), x, y, w, h };
}
/** A mask picture: its brightness is the mask (an opaque JPEG: quick to make, small to send). */
export function maskPic(x: number, y: number, w: number, h: number, cw: number, ch: number, v: (i: number) => number): Pic {
  return pic(x, y, w, h, cw, ch, (i, px) => {
    px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = Math.round(clamp01(v(i)) * 255);
    px[i * 4 + 3] = 255;
  });
}

/** Multiplies a colour factor (0…1 a channel) into f at i, by a share a: mix(1, colour, a). */
export function mulInto(f: Float32Array, i: number, r: number, g: number, b: number, a: number) {
  if (a <= 0) return;
  f[i * 3] *= 1 - a * (1 - r / 255);
  f[i * 3 + 1] *= 1 - a * (1 - g / 255);
  f[i * 3 + 2] *= 1 - a * (1 - b / 255);
}


/**
 * Strokes a road on a shape canvas with its width changing along the way (`k` times its width
 * at each point, plus `add`): short pieces with round ends, so it joins up smoothly.
 */
export function strokeRoad(ctx: CanvasRenderingContext2D, pts: Point[], ws: number[], k: number, add = 0) {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)));
    for (let j = 0; j < n; j++) {
      const t0 = j / n;
      const t1 = (j + 1) / n;
      ctx.lineWidth = Math.max(0.2, (ws[i] + (ws[i + 1] - ws[i]) * (t0 + t1) * 0.5) * k + add);
      ctx.beginPath();
      ctx.moveTo(a.x + (b.x - a.x) * t0, a.y + (b.y - a.y) * t0);
      ctx.lineTo(a.x + (b.x - a.x) * t1, a.y + (b.y - a.y) * t1);
      ctx.stroke();
    }
  }
}

