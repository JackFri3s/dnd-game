// The light on the ground over where someone can get to: the squares themselves never show,
// only a soft shape round them with a gentle edge that stops at walls.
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

/** The light as a picture (white, to be tinted) and where it lies on the map. `walls`: lines it doesn't shine through. */
export function fieldLight(squares: Set<string>, walls: number[][]): { canvas: HTMLCanvasElement; glow: Uint8Array; x: number; y: number; w: number; h: number } | null {
  if (!squares.size) return null;
  const at = [...squares].map((k) => k.split(',').map(Number));
  const [xs, ys] = [at.map((p) => p[0]), at.map((p) => p[1])];
  const [x0, y0] = [Math.min(...xs) - PAD, Math.min(...ys) - PAD];
  const [W, H] = [(Math.max(...xs) + 1 + PAD - x0) * Q, (Math.max(...ys) + 1 + PAD - y0) * Q];
  const raw = new Float32Array(W * H);
  for (const [x, y] of at) for (let j = 0; j < Q; j++) raw.fill(1, ((y - y0) * Q + j) * W + (x - x0) * Q, ((y - y0) * Q + j) * W + (x - x0 + 1) * Q);
  // The staircase edge rounded off, then light that is strongest near the edge and faint in the middle.
  const shape = blur(raw, W, H, 5).map((v) => smooth(v, 0.3, 0.6));
  const near = blur(shape, W, H, 2);
  const wide = blur(shape, W, H, 6);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(W, H);
  for (let i = 0; i < near.length; i++) {
    const v = near[i];
    const edge = Math.max(0, 1 - Math.abs(v - 0.5) * 2) ** 2;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 255;
    img.data[i * 4 + 3] = 255 * Math.min(1, 0.42 * v + 0.3 * edge + 0.5 * v * Math.max(0, 1 - wide[i] * 1.05));
  }
  ctx.putImageData(img, 0, 0);
  // Beyond a wall it is dark: the strip behind each wall next to the light is wiped.
  ctx.globalCompositeOperation = 'destination-out';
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
