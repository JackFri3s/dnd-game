// The pictures the effects are made of. Some are painted here, always (soft light, sparks, the
// streak a blade leaves, claws, teeth). The rest come from the art's own sheet
// (scripts/art/effects.ts), downloaded when a fight starts; until it is there, or without any
// art at all, they are painted here too, simply.

import { BufferImageSource, ImageSource, Rectangle, Texture } from 'pixi.js';
import { loadEffectSheet, whenArt } from '../../art.ts';

type Ctx = CanvasRenderingContext2D;
type Paint = (g: Ctx, w: number, h: number, luck: () => number) => void;

const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const clamp = (v: number) => Math.min(1, Math.max(0, v));

/** A brush stroke round the middle, streaky, thin at its tail and broad at its head. */
function sweep(size: number, r0: number, r1: number, span: number, edge: number, seed: number, taper: number, hot: number[], cool: number[]): ImageData {
  const im = new ImageData(size, size);
  const luck = rng(seed);
  const rough = Array.from({ length: 221 }, luck).map((v, i, a) => (a[Math.max(0, i - 1)] + 2 * v + a[Math.min(220, i + 1)]) / 4);
  const fine = Array.from({ length: 881 }, luck);
  const at = (a: number[], q: number) => a[Math.min(a.length - 2, q | 0)] * (1 - (q % 1)) + a[Math.min(a.length - 1, (q | 0) + 1)] * (q % 1);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const [px, py] = [(x / size - 0.5) * 2, (y / size - 0.5) * 2];
      const r = Math.hypot(px, py);
      if (r >= r1 || r < r0 * 0.2) continue;
      const th = Math.atan2(py, px);
      if (Math.abs(th) >= span / 2) continue;
      const u = (th + span / 2) / span;
      const w = (r1 - r0) * (0.18 + 0.82 * Math.max(0, Math.sin(u ** 0.75 * Math.PI * 0.92)) ** taper);
      const v = (r - (r1 - w)) / Math.max(w, 1e-3);
      if (v <= 0) continue;
      const s = at(rough, r * 220) * 0.75 + at(fine, r * 880) * 0.25;
      const al = clamp(v ** edge * clamp(u * 1.35) ** 1.4 * clamp((1 - u) * 14) * (0.25 + 0.95 * s ** 1.6) * 1.5) * clamp((r1 - r) * 60);
      const i = (y * size + x) * 4;
      for (let k = 0; k < 3; k++) im.data[i + k] = hot[k] * v * v + cool[k] * (1 - v * v);
      im.data[i + 3] = al * 255;
    }
  return im;
}

/** What a blade leaves in the air: a crescent, thin and faint at its tail, broad behind the blade, with a bright edge. */
function trail(size: number): ImageData {
  const im = new ImageData(size, size);
  const luck = rng(5);
  const rough = Array.from({ length: 90 }, luck);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const [px, py] = [(x / size - 0.5) * 2, (y / size - 0.5) * 2];
      const r = Math.hypot(px, py);
      const u = (Math.atan2(py, px) + TRAIL / 2) / TRAIL;
      if (r >= 0.99 || u <= 0 || u >= 1) continue;
      const w = 0.62 * u ** 0.7;
      const v = (r - (0.985 - w)) / Math.max(w, 1e-3);
      if (v <= 0) continue;
      const at = r * 88;
      const s = rough[at | 0] * (1 - (at % 1)) + rough[(at | 0) + 1] * (at % 1);
      const al = u ** 1.1 * clamp((1 - u) * 24) * clamp((0.99 - r) * 45) * clamp(v ** 1.7 * (0.45 + 0.6 * s) + clamp((v - 0.8) * 9));
      const i = (y * size + x) * 4;
      im.data.set([mixed(206, 255, v), mixed(216, 255, v), mixed(232, 250, v), al * 255], i);
    }
  return im;
}
const mixed = (a: number, b: number, k: number) => a + (b - a) * k * k;
/** How far round the crescent goes (radians): its head is half of it from its middle. */
export const TRAIL = 2.3;

/** Four long scratches that taper off. */
function claws(size: number): ImageData {
  const im = new ImageData(size, size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let al = 0;
      for (let k = 0; k < 4; k++) {
        const len = 0.44 - 0.05 * Math.abs(k - 1.4);
        const u = (y / size - 0.5 + len) / (2 * len);
        if (u <= 0 || u >= 1) continue;
        const cx = -0.35 + 0.17 * k + 0.4 * (u - 0.5) ** 2 + 0.05 * Math.sin(u * 3 + k);
        const w = 0.021 * Math.sin(u * Math.PI) ** 0.6;
        al = Math.max(al, clamp(1 - Math.abs(x / size - 0.5 - cx) / Math.max(w, 1e-4)) ** 0.55 * clamp(u * 3));
      }
      im.data.set([255, 244, 224, al * 255], (y * size + x) * 4);
    }
  return im;
}

const radial = (g: Ctx, w: number, h: number, stops: [number, string][]) => {
  const r = Math.min(w, h) / 2;
  const grad = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, r);
  for (const [at, colour] of stops) grad.addColorStop(at, colour);
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
};
const white = (power: number): [number, string][] => Array.from({ length: 9 }, (_, i) => [i / 8, `rgba(255,255,255,${((1 - i / 8) ** power).toFixed(3)})`]);

const OWN: Record<string, [w: number, h: number, Paint]> = {
  trail: [384, 384, (g) => g.putImageData(trail(384), 0, 0)],
  // (behind an arrow: from nothing on the left to its brightest at the right end)
  tail: [
    256,
    32,
    (g, w, h) => {
      const im = g.createImageData(w, h);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const off = Math.abs((y + 0.5) / h - 0.5) * 2;
          const wide = 0.25 + 0.75 * (x / w);
          im.data.set([255, 255, 255, 255 * (x / w) ** 1.4 * clamp(1 - off / wide) ** 1.3 * clamp((w - x) / 44)], (y * w + x) * 4);
        }
      g.putImageData(im, 0, 0);
    },
  ],
  sweepS: [320, 320, (g) => g.putImageData(sweep(320, 0.55, 0.95, 2.2, 1.6, 21, 1, [255, 252, 240], [255, 214, 160]), 0, 0)],
  clawsw: [256, 256, (g) => g.putImageData(claws(256), 0, 0)],
  soft: [128, 128, (g, w, h) => radial(g, w, h, white(1.7))],
  speck: [32, 32, (g, w, h) => radial(g, w, h, [[0, '#fff'], [0.4, 'rgba(255,255,255,1)'], [1, 'rgba(255,255,255,0)']])],
  ring: [
    256,
    256,
    (g, w) => {
      for (const [width, a] of [[26, 0.08], [15, 0.16], [7, 0.35], [2.5, 0.9]]) {
        g.strokeStyle = `rgba(255,255,255,${a})`;
        g.lineWidth = width;
        g.beginPath();
        g.arc(w / 2, w / 2, w * 0.43, 0, 7);
        g.stroke();
      }
    },
  ],
  fang: [
    32,
    48,
    (g) => {
      const grad = g.createLinearGradient(4, 0, 28, 0);
      grad.addColorStop(0, '#fffdf2');
      grad.addColorStop(1, '#c9b48e');
      g.fillStyle = grad;
      g.strokeStyle = '#3a2a1c';
      g.lineWidth = 2.5;
      g.beginPath();
      g.moveTo(4, 3);
      g.quadraticCurveTo(16, -1, 28, 3);
      g.quadraticCurveTo(26, 26, 14, 45);
      g.quadraticCurveTo(5, 24, 4, 3);
      g.fill();
      g.stroke();
    },
  ],
};

// ---- Simple pictures for a game without the art

const blade = (steel: number, colour = '#c9cdd3'): Paint => (g, w, h) => {
  g.lineJoin = 'round';
  g.strokeStyle = '#17130f';
  g.lineWidth = 3;
  g.fillStyle = '#7a4c26';
  g.fillRect(w * 0.42, h * steel, w * 0.16, h * (0.98 - steel));
  g.strokeRect(w * 0.42, h * steel, w * 0.16, h * (0.98 - steel));
  g.fillStyle = colour;
  g.beginPath();
  g.moveTo(w * 0.5, 2);
  g.lineTo(w * 0.68, h * 0.12);
  g.lineTo(w * 0.62, h * steel);
  g.lineTo(w * 0.38, h * steel);
  g.lineTo(w * 0.32, h * 0.12);
  g.closePath();
  g.fill();
  g.stroke();
};
/** A shaft with a head: an axe's (both sides, or one), a hammer's, a spear's. */
const hafted = (head: 'axe' | 'block' | 'point' | 'ball' | 'none'): Paint => (g, w, h) => {
  g.lineJoin = 'round';
  g.strokeStyle = '#17130f';
  g.lineWidth = 2.5;
  g.fillStyle = '#8a5a30';
  g.fillRect(w * 0.44, h * 0.05, w * 0.12, h * 0.93);
  g.strokeRect(w * 0.44, h * 0.05, w * 0.12, h * 0.93);
  g.fillStyle = '#b9bfc7';
  g.beginPath();
  if (head === 'axe') {
    g.moveTo(w * 0.5, h * 0.06);
    g.quadraticCurveTo(w * 0.1, 0, w * 0.04, h * 0.16);
    g.quadraticCurveTo(w * 0.1, h * 0.32, w * 0.5, h * 0.24);
    g.closePath();
  } else if (head === 'block') g.rect(w * 0.12, h * 0.03, w * 0.76, h * 0.2);
  else if (head === 'point') {
    g.moveTo(w * 0.5, 2);
    g.lineTo(w * 0.72, h * 0.16);
    g.lineTo(w * 0.5, h * 0.22);
    g.lineTo(w * 0.28, h * 0.16);
    g.closePath();
  } else if (head === 'ball') g.arc(w * 0.5, h * 0.13, w * 0.36, 0, 7);
  g.fill();
  g.stroke();
};
const bow: Paint = (g, w, h) => {
  g.lineCap = 'round';
  for (const [colour, width] of [['#17130f', 7], ['#9a6532', 4]] as const) {
    g.strokeStyle = colour;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(5, h - 6);
    g.quadraticCurveTo(w / 2, -h * 0.55, w - 5, h - 6);
    g.stroke();
  }
  g.strokeStyle = '#e8dcc0';
  g.lineWidth = 1.2;
  g.beginPath();
  g.moveTo(5, h - 6);
  g.lineTo(w - 5, h - 6);
  g.stroke();
};
/** A ragged round of soft blobs: a flame, a puff of smoke, ice. */
const blobs = (n: number, colours: string[], spread: number, big: number): Paint => (g, w, h, luck) => {
  for (let i = 0; i < n; i++) {
    const a = luck() * 6.283;
    const d = Math.sqrt(luck()) * spread * 0.5;
    const r = big * w * (0.5 + 0.5 * luck()) * (1 - d);
    const [x, y] = [w / 2 + Math.cos(a) * d * w, h / 2 + Math.sin(a) * d * h];
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    const c = colours[Math.min(colours.length - 1, Math.floor((d / (spread * 0.5)) * colours.length))];
    grad.addColorStop(0, `rgba(${c},0.8)`);
    grad.addColorStop(0.55, `rgba(${c},0.35)`);
    grad.addColorStop(1, `rgba(${c},0)`);
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
};
const FLAME = blobs(26, ['255,236,150', '255,180,60', '240,96,20', '170,40,10'], 0.62, 0.17);
/** Jagged lines from one place to another. */
const jagged = (lines: (luck: () => number) => [number, number, number, number][]): Paint => (g, w, h, luck) => {
  g.lineCap = g.lineJoin = 'round';
  for (const [x0, y0, x1, y1] of lines(luck)) {
    const pts = Array.from({ length: 9 }, (_, i) => {
      const k = i / 8;
      const off = (luck() - 0.5) * 0.16 * Math.sin(k * Math.PI);
      return [(x0 + (x1 - x0) * k + off * (y1 - y0 || 0.4)) * w, (y0 + (y1 - y0) * k + off * (x1 - x0 || 0.4) * (w / h > 3 ? 6 : 1)) * h];
    });
    for (const [width, a] of [[7, 0.12], [3.5, 0.35], [1.4, 1]]) {
      g.strokeStyle = `rgba(255,255,255,${a})`;
      g.lineWidth = width;
      g.beginPath();
      pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.stroke();
    }
  }
};
const star = (n: number, r = 0.47) => jagged((luck) => Array.from({ length: n }, (_, i) => [0.5, 0.5, 0.5 + Math.cos((i / n) * 6.283 + luck()) * r, 0.5 + Math.sin((i / n) * 6.283 + luck()) * r] as [number, number, number, number]));
const round = (from: number, to: number) => jagged(() => Array.from({ length: 12 }, (_, i) => [i, i + 1].flatMap((k) => { const a = from + ((to - from) * k) / 12; return [0.5 + Math.cos(a) * 0.44, 0.5 + Math.sin(a) * 0.44]; }) as [number, number, number, number]));
const circle: Paint = (g, w, _h, luck) => {
  g.strokeStyle = 'rgba(255,255,255,0.9)';
  g.lineWidth = 1.6;
  for (const r of [0.47, 0.38, 0.2]) {
    g.beginPath();
    g.arc(w / 2, w / 2, w * r, 0, 7);
    g.stroke();
  }
  const [n, turn] = [luck() > 0.5 ? 3 : 4, luck()];
  for (let k = 0; k < 2; k++) {
    g.beginPath();
    for (let i = 0; i <= n; i++) g.lineTo(w / 2 + Math.cos(((i + k / 2) / n) * 6.283 + turn) * w * 0.38, w / 2 + Math.sin(((i + k / 2) / n) * 6.283 + turn) * w * 0.38);
    g.stroke();
  }
};
const crystal: Paint = (g, w, h, luck) => {
  g.strokeStyle = '#33465a';
  g.lineWidth = 1.5;
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * 6.283 + luck();
    const r = (0.3 + 0.18 * luck()) * w;
    g.fillStyle = i % 2 ? '#eef6fb' : '#c3d4e0';
    g.beginPath();
    g.moveTo(w / 2 + Math.cos(a) * r, h / 2 + Math.sin(a) * r);
    g.lineTo(w / 2 + Math.cos(a + 1.5) * w * 0.09, h / 2 + Math.sin(a + 1.5) * w * 0.09);
    g.lineTo(w / 2 + Math.cos(a - 1.5) * w * 0.09, h / 2 + Math.sin(a - 1.5) * w * 0.09);
    g.closePath();
    g.fill();
    g.stroke();
  }
};
const web: Paint = (g, w, _h, luck) => {
  g.strokeStyle = 'rgba(255,255,255,0.8)';
  g.lineWidth = 1.2;
  const n = 9;
  const ends = Array.from({ length: n }, (_, i) => [(i / n) * 6.283, (0.36 + 0.12 * luck()) * w]);
  for (const [a, r] of ends) {
    g.beginPath();
    g.moveTo(w / 2, w / 2);
    g.lineTo(w / 2 + Math.cos(a) * r, w / 2 + Math.sin(a) * r);
    g.stroke();
  }
  for (let k = 1; k < 6; k++) {
    g.beginPath();
    for (let i = 0; i <= n; i++) g.lineTo(w / 2 + (Math.cos(ends[i % n][0]) * ends[i % n][1] * k) / 6, w / 2 + (Math.sin(ends[i % n][0]) * ends[i % n][1] * k) / 6);
    g.stroke();
  }
};
const vine: Paint = (g, w, h, luck) => {
  g.lineCap = 'round';
  const turn = 1 + luck();
  for (const [colour, width] of [['#16240c', 13], ['#4f7a26', 9], ['#7ba544', 3]] as const) {
    g.strokeStyle = colour;
    g.lineWidth = width;
    g.beginPath();
    for (let i = 0; i < 24; i++) g.lineTo(w / 2 + Math.cos(i * 0.22 * turn) * w * (0.4 - i * 0.012), h / 2 + Math.sin(i * 0.22 * turn) * h * (0.4 - i * 0.012));
    g.stroke();
  }
};
const splat = (red: string): Paint => (g, w, h, luck) => {
  g.fillStyle = red;
  for (let i = 0; i < 22; i++) {
    const [a, d] = [luck() * 6.283, luck() ** 1.6 * 0.42];
    g.beginPath();
    g.arc(w / 2 + Math.cos(a) * d * w, h / 2 + Math.sin(a) * d * h, w * (0.15 * (1 - d * 2) + 0.02 + 0.03 * luck()), 0, 7);
    g.fill();
  }
};
const scorch: Paint = (g, w, h, luck) => {
  radial(g, w, h, [[0, 'rgba(8,5,3,0.9)'], [0.45, 'rgba(10,7,4,0.7)'], [1, 'rgba(10,7,4,0)']]);
  g.strokeStyle = 'rgba(8,5,3,0.5)';
  for (let i = 0; i < 40; i++) {
    const [a, r] = [luck() * 6.283, (0.3 + 0.2 * luck()) * w];
    g.lineWidth = 1 + 2 * luck();
    g.beginPath();
    g.moveTo(w / 2, h / 2);
    g.lineTo(w / 2 + Math.cos(a) * r, h / 2 + Math.sin(a) * r);
    g.stroke();
  }
};
const lump: Paint = (g, w, h) => {
  g.fillStyle = '#7d766c';
  g.strokeStyle = '#1d1913';
  g.lineWidth = 3;
  g.beginPath();
  for (const [x, y] of [[0.2, 0.15], [0.7, 0.08], [0.95, 0.45], [0.8, 0.9], [0.3, 0.95], [0.05, 0.6]]) g.lineTo(x * w, y * h);
  g.closePath();
  g.fill();
  g.stroke();
};
const guard: Paint = (g, w, h) => {
  g.fillStyle = '#8b9097';
  g.strokeStyle = '#1d1913';
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(4, 4);
  g.lineTo(w - 4, 4);
  g.quadraticCurveTo(w - 4, h * 0.7, w / 2, h - 4);
  g.quadraticCurveTo(4, h * 0.7, 4, 4);
  g.fill();
  g.stroke();
};

/** By the start of a picture's name: its shape, and how to paint it. */
const SIMPLE: [RegExp, number, number, Paint][] = [
  [/^(longsword|greatsword|rapier|javelin)$/, 26, 104, blade(0.76)],
  [/^(shortsword|scimitar|sickle|dagger)$/, 30, 84, blade(0.72)],
  [/axe$|^(halberd|glaive)$/, 42, 104, hafted('axe')],
  [/hammer$|^maul$/, 44, 100, hafted('block')],
  [/^(mace|morningstar|club|greatclub|flail|warpick)$/, 34, 100, hafted('ball')],
  [/^(spear|pike|lance|trident|arrow|bolt)$/, 16, 104, hafted('point')],
  [/^(staff|musket|pistol)$/, 14, 104, hafted('none')],
  [/bow/, 100, 40, bow],
  [/^shield$/, 78, 100, guard],
  [/^boulder$/, 90, 80, lump],
  [/^cone/, 104, 60, FLAME],
  [/^line30/, 104, 14, FLAME],
  [/^ring15/, 104, 104, (g, w, h, luck) => { for (let i = 0; i < 40; i++) { const a = (i / 40) * 6.283; g.save(); g.translate(Math.cos(a) * w * 0.4, Math.sin(a) * h * 0.4); FLAME(g, w, h, luck); g.restore(); if (i > 6) i += 3; } }],
  [/^(fire|solo|small|imp|area|sph)/, 104, 104, FLAME],
  [/^blast/, 104, 104, scorch],
  [/^bolt\d/, 104, 12, jagged(() => [[0, 0.5, 1, 0.5], [0, 0.5, 1, 0.5]])],
  [/^zapcone/, 104, 60, jagged(() => [0.05, 0.25, 0.5, 0.75, 0.95].map((y) => [0, 0.5, 1, y]))],
  [/^(zaparea|zap|spark)/, 104, 104, star(9)],
  [/^hoop/, 104, 104, round(0, 6.283)],
  [/^arc/, 104, 104, round(3.4, 6)],
  [/^fork/, 104, 104, jagged(() => [[0.5, 1, 0.5, 0.5], [0.5, 0.5, 0.2, 0.05], [0.5, 0.5, 0.8, 0.05]])],
  [/^circ/, 104, 104, circle],
  [/^smd/, 104, 104, blobs(18, ['18,14,12'], 0.55, 0.3)],
  [/^(puff|cloud)/, 104, 104, blobs(18, ['225,225,225'], 0.55, 0.26)],
  [/^ice/, 104, 104, crystal],
  [/^web/, 104, 104, web],
  [/^vine/, 104, 104, vine],
  [/^(spl|pud|cut)/, 104, 104, splat('#5e0d0a')],
];

export interface Pictures {
  get(name: string): Texture;
  /** A soft round of light without opacity, for "multiply": the painting itself gets brighter. */
  light: Texture;
}

const texture = (resource: HTMLCanvasElement | HTMLImageElement) => new Texture({ source: new ImageSource({ resource, scaleMode: 'linear', autoGenerateMipmaps: true }) });
const part = (whole: Texture, x: number, y: number, w: number, h: number) => new Texture({ source: whole.source, frame: new Rectangle(x, y, w, h) });

/** Every map's pictures: made once, kept while the page is open. */
let own: { at: Map<string, Texture>; light: Texture } | null = null;
let sheet: Map<string, Texture> | 'loading' | null = null;
let page: { g: Ctx; texture: Texture; n: number } | null = null;
const simple = new Map<string, Texture>();

function paintOwn() {
  if (own) return own;
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 768;
  const g = c.getContext('2d')!;
  const places: [string, number, number][] = [];
  let [x, y, row] = [2, 2, 0];
  for (const [name, [w, h, paint]] of Object.entries(OWN)) {
    if (x + w + 2 > c.width) [x, y, row] = [2, y + row + 4, 0];
    const one = document.createElement('canvas');
    one.width = w;
    one.height = h;
    paint(one.getContext('2d')!, w, h, rng(7));
    g.drawImage(one, x, y);
    places.push([name, x, y]);
    x += w + 4;
    row = Math.max(row, h);
  }
  const whole = texture(c);
  const N = 128;
  const d = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const q = Math.max(0, 1 - Math.hypot(i - N / 2 + 0.5, j - N / 2 + 0.5) / (N / 2));
      d.fill(255 * Math.min(1, q * q * (3 - 2 * q)), (j * N + i) * 4, (j * N + i) * 4 + 3);
    }
  const light = new Texture({ source: new BufferImageSource({ resource: d, width: N, height: N, format: 'rgba8unorm', alphaMode: 'no-premultiply-alpha', scaleMode: 'linear' }) });
  own = { at: new Map(places.map(([name, px, py]) => [name, part(whole, px, py, OWN[name][0], OWN[name][1])])), light };
  return own;
}

/** A simple picture, painted the first time it is asked for. */
function paintSimple(name: string): Texture {
  const CELL = 108;
  const kind = SIMPLE.find(([re]) => re.test(name)) ?? SIMPLE.find(([re]) => re.test('puff'))!;
  if (!page) {
    const c = document.createElement('canvas');
    c.width = c.height = CELL * 12;
    page = { g: c.getContext('2d')!, texture: texture(c), n: 0 };
  }
  const [, w, h, paint] = kind;
  const [x, y] = [(page.n % 12) * CELL + 2, Math.floor(page.n / 12) * CELL + 2];
  page.n++;
  const one = document.createElement('canvas');
  one.width = w;
  one.height = h;
  paint(one.getContext('2d')!, w, h, rng(name.length * 77 + name.charCodeAt(name.length - 1) * 13));
  page.g.drawImage(one, x, y);
  page.texture.source.update();
  return part(page.texture, x, y, w, h);
}

/** The maps that want to know when the sheet has come in. */
const waiting = new Set<() => void>();
let awaited = false;

/**
 * Asks for the art's sheet, unless it is here or on its way: when a map first shows an effect,
 * again with every fight (a download can fail), and once more when the art itself comes in later.
 * `ready` is called when it is there; until then the simple pictures do.
 */
export function askSheet(ready: () => void) {
  if (sheet instanceof Map) return;
  waiting.add(ready);
  if (sheet) return;
  const asked = loadEffectSheet();
  if (!asked) {
    if (!awaited) whenArt(() => ((awaited = false), waiting.forEach(askSheet)));
    awaited = true;
    return;
  }
  sheet = 'loading';
  asked.then(
    ({ image, places, k }) => {
      const whole = texture(image);
      sheet = new Map(Object.entries(places).map(([name, [x, y, w, h]]) => [name, part(whole, x * k, y * k, w * k, h * k)]));
      waiting.forEach((fn) => fn());
      waiting.clear();
    },
    () => {
      sheet = null;
    },
  );
}
/** A map that is gone waits for nothing. */
export const forgetSheet = (ready: () => void) => waiting.delete(ready);

/** The effects' pictures. */
export function pictures(): Pictures {
  const { at, light } = paintOwn();
  return {
    light,
    get(name) {
      const have = at.get(name) ?? (sheet instanceof Map ? sheet.get(name) : undefined) ?? simple.get(name);
      if (have) return have;
      const made = paintSimple(name);
      simple.set(name, made);
      return made;
    },
  };
}
