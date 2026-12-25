// The light on the ground over where someone can get to: a pool of light round them that runs
// round corners and fades out unevenly, never the squares themselves. (The furthest corners one
// can still get to lie in the dark: the way there and its feet show when one is chosen.)
// (Two pictures of it: one that makes the ground itself brighter, as light does, and a plain one
// for maps without textures, where there is nothing to brighten.)

/** Pixels a square, and squares of dark round the light (it fades out there). */
const Q = 12;
const PAD = 1;

/** Blurs one channel, three passes of a running mean each way (as every browser can, not all have canvas filters). */
function blur(a: Float32Array, w: number, h: number, r: number): Float32Array {
  let from: Float32Array = a;
  let to: Float32Array = new Float32Array(a.length);
  const pass = (n: number, m: number, step: number, next: number) => {
    for (let j = 0; j < m; j++) {
      const o = j * next;
      let sum = 0;
      for (let i = 0; i < Math.min(r, n); i++) sum += from[o + i * step];
      for (let i = 0; i < n; i++) {
        if (i + r < n) sum += from[o + (i + r) * step];
        if (i - r - 1 >= 0) sum -= from[o + (i - r - 1) * step];
        to[o + i * step] = sum / (2 * r + 1);
      }
    }
    [from, to] = [to, from === a ? new Float32Array(a.length) : from];
  };
  for (let k = 0; k < 3; k++) {
    pass(w, h, 1, w);
    pass(h, w, w, 1);
  }
  return from;
}
const smooth = (v: number, lo: number, hi: number) => {
  const k = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
  return k * k * (3 - 2 * k);
};

/** What the light is made from. */
export interface FieldSpec {
  /** Where the creature can stop, and the squares of its friends between those. */
  squares: Set<string>;
  /** Lines it doesn't shine through. */
  walls: number[][];
  /** Things standing so high that the light falls beside them, not on them. */
  tall: { x: number; y: number; w: number; h: number; a: number }[];
  from: { x: number; y: number };
  /** How far it can go, in squares. */
  reach: number;
}

/** Cells a square, for how far the light has run round corners. */
const C = 4;
/** An even number for a spot of the map, always the same. */
const speck = (x: number, y: number) => {
  const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return v - Math.floor(v);
};
/** Slow waves over the ground, 0 to 1: the light's edge is nowhere quite even. */
function waves(x: number, y: number): number {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [u, v] = [smooth(x - i, 0, 1), smooth(y - j, 0, 1)];
  return (speck(i, j) * (1 - u) + speck(i + 1, j) * u) * (1 - v) + (speck(i, j + 1) * (1 - u) + speck(i + 1, j + 1) * u) * v;
}

/** How far every cell is on foot, round walls, stalls and wagons (Infinity: not lit). */
function runOut(open: Uint8Array, w: number, h: number, fx: number, fy: number, most: number): Float32Array {
  const far = new Float32Array(w * h).fill(Infinity);
  // (cells by how far they are, in steps of a twentieth of a square)
  const rings: number[][] = [[]];
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    if (Math.hypot((i + 0.5) / C - fx, (j + 0.5) / C - fy) > 0.45) continue;
    far[j * w + i] = 0;
    rings[0].push(j * w + i);
  }
  for (let r = 0; r < rings.length; r++)
    for (const k of rings[r] ?? []) {
      if (Math.round(far[k] * 20) !== r) continue;
      const [x, y] = [k % w, Math.floor(k / w)];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const [nx, ny] = [x + dx, y + dy];
        if ((!dx && !dy) || nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const n = ny * w + nx;
        if (!open[n] || (dx && dy && (!open[y * w + nx] || !open[ny * w + x]))) continue;
        const d = far[k] + (dx && dy ? 0.34 : 0.25);
        if (d >= far[n] - 1e-4 || d > most) continue;
        far[n] = d;
        (rings[Math.round(d * 20)] ??= []).push(n);
      }
    }
  return far;
}

/** The light as a picture (white, to be tinted) and where it lies on the map: a pool round the creature, fading out unevenly. */
export function fieldLight({ squares, walls, tall, from, reach }: FieldSpec): { canvas: HTMLCanvasElement; glow: Uint8Array; x: number; y: number; w: number; h: number } | null {
  if (!squares.size) return null;
  const at = [...squares].map((k) => k.split(',').map(Number));
  const [xs, ys] = [at.map((p) => p[0]), at.map((p) => p[1])];
  const [x0, y0] = [Math.min(...xs) - PAD, Math.min(...ys) - PAD];
  const [across, down] = [Math.max(...xs) + 1 + PAD - x0, Math.max(...ys) + 1 + PAD - y0];
  const [w, h] = [across * C, down * C];
  const open = new Uint8Array(w * h);
  for (const [x, y] of at) for (let j = 0; j < C; j++) open.fill(1, ((y - y0) * C + j) * w + (x - x0) * C, ((y - y0) * C + j) * w + (x - x0 + 1) * C);
  const inTall = (x: number, y: number) =>
    tall.some((s) => {
      const [dx, dy, cos, sin] = [x - s.x, y - s.y, Math.cos(s.a), Math.sin(s.a)];
      return Math.abs(dx * cos + dy * sin) < s.w / 2 && Math.abs(dy * cos - dx * sin) < s.h / 2;
    });
  if (tall.length) for (let k = 0; k < open.length; k++) if (open[k] && inTall(x0 + ((k % w) + 0.5) / C, y0 + (Math.floor(k / w) + 0.5) / C)) open[k] = 0;
  for (const [ax, ay, bx, by] of walls) {
    const n = Math.ceil(Math.hypot(bx - ax, by - ay) * C * 2);
    for (let i = 0; i <= n; i++) {
      const [x, y] = [Math.floor((ax + ((bx - ax) * i) / n - x0) * C), Math.floor((ay + ((by - ay) * i) / n - y0) * C)];
      if (x >= 0 && y >= 0 && x < w && y < h) open[y * w + x] = 0;
    }
  }
  const far = runOut(open, w, h, from.x - x0, from.y - y0, reach + 1);
  const cells = new Float32Array(w * h);
  for (let k = 0; k < cells.length; k++) {
    const d = far[k];
    if (d === Infinity) continue;
    const [x, y] = [x0 + (k % w) / C, y0 + Math.floor(k / w) / C];
    // (bays and tongues, wide and small ones; never past where one can get to)
    const less = 1.7 * waves(x / 2.3, y / 2.3) + 0.5 * waves(x + 40, y + 40);
    const end = Math.max(1, reach + 0.7 - less);
    cells[k] = (1 - smooth(d, end - Math.min(2, end * 0.6), end)) * (0.7 + 0.3 * (1 - d / (reach + 1)));
  }
  const soft = blur(cells, w, h, 1);
  const [W, H] = [across * Q, down * Q];
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(W, H);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      // (between the four cells round this pixel)
      const [u, v] = [Math.max(0, ((i + 0.5) * C) / Q - 0.5), Math.max(0, ((j + 0.5) * C) / Q - 0.5)];
      const [x, y] = [Math.min(w - 2, Math.floor(u)), Math.min(h - 2, Math.floor(v))];
      const [p, q, k] = [Math.min(1, u - x), Math.min(1, v - y), y * w + x];
      const o = (j * W + i) * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = 255;
      img.data[o + 3] = 255 * 0.8 * ((soft[k] * (1 - p) + soft[k + 1] * p) * (1 - q) + (soft[k + w] * (1 - p) + soft[k + w + 1] * p) * q);
    }
  ctx.putImageData(img, 0, 0);
  ctx.globalCompositeOperation = 'destination-out';
  // It falls beside stalls and wagons, never on top of them.
  for (const s of tall) {
    ctx.save();
    ctx.translate((s.x - x0) * Q, (s.y - y0) * Q);
    ctx.rotate(s.a);
    ctx.fillRect((-s.w / 2) * Q, (-s.h / 2) * Q, s.w * Q, s.h * Q);
    ctx.restore();
  }
  // Beyond a wall it is dark: the strip behind each wall next to the light is wiped.
  const inside = (x: number, y: number) => squares.has(`${Math.floor(x)},${Math.floor(y)}`);
  for (const [ax, ay, bx, by] of walls) {
    if (Math.max(ax, bx) < x0 || Math.min(ax, bx) > x0 + W / Q || Math.max(ay, by) < y0 || Math.min(ay, by) > y0 + H / Q) continue;
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 0.05) continue;
    const [nx, ny] = [-(by - ay) / len, (bx - ax) / len];
    const n = Math.ceil(len);
    for (let i = 0; i < n; i++) {
      const [u, v] = [i / n, (i + 1) / n];
      const m = { x: ax + ((bx - ax) * (u + v)) / 2, y: ay + ((by - ay) * (u + v)) / 2 };
      const [l, r] = [inside(m.x + nx * 0.4, m.y + ny * 0.4), inside(m.x - nx * 0.4, m.y - ny * 0.4)];
      if (l === r) continue;
      const s = l ? -1 : 1;
      ctx.beginPath();
      for (const [k, d] of [[u, 0], [v, 0], [v, s * 1.2], [u, s * 1.2]]) ctx.lineTo((ax + (bx - ax) * k + nx * d - x0) * Q, (ay + (by - ay) * k + ny * d - y0) * Q);
      ctx.fill();
    }
  }
  // (colour without any cover: laid over the ground with "multiply" it only adds to what is there)
  const glow = new Uint8Array(ctx.getImageData(0, 0, W, H).data);
  for (let i = 0; i < glow.length; i += 4) {
    glow[i] = glow[i + 1] = glow[i + 2] = glow[i + 3];
    glow[i + 3] = 0;
  }
  return { canvas, glow, x: x0, y: y0, w: W / Q, h: H / Q };
}
