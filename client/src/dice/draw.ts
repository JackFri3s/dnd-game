// Draws the dice: a small WebGL picture of its own over the screen, empty and hidden most of the
// time. Real bodies with rounded edges, lit from the top left like the map, each with a soft
// shadow of its own shape. Its own picture, and not the map's, so the map isn't drawn again
// for every step of a die. No library: two small programs and one mesh a kind.

import { add, cross, dot, solid, unit, type Kind, type Quat, type V3 } from './solids.ts';
import { placeAt, type Throw } from './throw.ts';

const KINDS: Kind[] = [4, 6, 8, 10, 12, 20, 100];
/** How far above the table we look from, against the screen's height. */
const EYE = 1.9;
/** The light comes from there: top left, high. */
const LIGHT = unit([-0.5, 0.58, 0.95]);
/** The numbers' picture: this many across and down, each this big. */
const CELLS = 8;
const CELL = 128;
/** The cell with the cracks of a natural 1. */
const CRACKS = 63;

/** Which cell: 0 to 20, then 00 to 90. */
const cellOf = (kind: Kind, value: number) => (kind === 100 ? 21 + (value % 10) : kind === 10 ? value % 10 : value);

function numbers(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = CELLS * CELL;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, c.width, c.height);
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.lineJoin = 'round';
  const at = (cell: number, draw: () => void) => {
    g.save();
    g.beginPath();
    g.rect((cell % CELLS) * CELL, Math.floor(cell / CELLS) * CELL, CELL, CELL);
    g.clip();
    g.translate((cell % CELLS) * CELL + CELL / 2, Math.floor(cell / CELLS) * CELL + CELL / 2);
    draw();
    g.restore();
  };
  // Red: the number. Green: a soft edge around it, where the paint sank in.
  const write = (text: string) => () => {
    const wide = text.length > 1;
    g.font = `700 ${wide ? 82 : 96}px "EB Garamond", Georgia, serif`;
    if (wide) g.scale(0.94, 1);
    const line = (paint: () => void) => {
      paint();
      if (text === '6' || text === '9') g.fillRect(-22, 40, 44, 8);
    };
    g.globalCompositeOperation = 'lighter';
    g.fillStyle = g.strokeStyle = '#0f0';
    g.filter = 'blur(3px)';
    g.lineWidth = 11;
    line(() => g.strokeText(text, 0, 29));
    g.filter = 'none';
    g.fillStyle = g.strokeStyle = '#f00';
    g.lineWidth = 3.5;
    line(() => (g.strokeText(text, 0, 29), g.fillText(text, 0, 29)));
  };
  for (let v = 0; v <= 20; v++) at(v, write(`${v}`));
  for (let v = 0; v < 10; v++) at(21 + v, write(`${v}0`));
  at(CRACKS, () => {
    g.strokeStyle = '#f00';
    g.lineCap = 'round';
    let a = 0.4;
    for (const [turn, long] of [[0, 62], [1.3, 40], [2.2, 58], [3.7, 60], [4.9, 36]]) {
      g.beginPath();
      let [x, y] = [-6, 4];
      g.moveTo(x, y);
      for (let i = 0; i < 6; i++) {
        a = turn + Math.sin(i * 2.3 + turn * 5) * 0.75;
        x += (Math.cos(a) * long) / 6;
        y += (Math.sin(a) * long) / 6;
        g.lineWidth = 5.4 - i * 0.8;
        g.lineTo(x, y);
        g.stroke();
        g.beginPath();
        g.moveTo(x, y);
      }
    }
  });
  return c;
}

/** Corners as numbers: place 3, direction 3, where on the number's cell 2, cell 1. */
const EACH = 9;

/** A die with its edges and corners cut round. */
function mesh(kind: Kind) {
  const s = solid(kind);
  const cut = kind === 6 ? 0.085 : 0.05;
  const out: number[] = [];
  const no: [number, number, number] = [9, 9, 0];
  const push = (p: V3, n: V3, g = no) => out.push(...p, ...n, ...g);
  const same = (a: V3, b: V3) => Math.hypot(...add(a, b, -1)) < 1e-4;
  // Every face a little smaller than it was.
  const small = s.faces.map((f) =>
    f.at.map((p, i) => {
      const a = unit(add(f.at[(i + 1) % f.at.length], p, -1));
      const b = unit(add(f.at[(i + f.at.length - 1) % f.at.length], p, -1));
      const half = Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) / 2;
      return add(p, unit(add(a, b)), cut / Math.sin(half));
    }),
  );
  s.faces.forEach((f, i) => {
    const x = cross(f.up, f.normal);
    const spot = (p: V3): [number, number, number] => {
      if (f.value === null) return no;
      const d = add(p, f.middle, -1);
      return [dot(d, x) / s.glyph + 0.5, 0.5 - dot(d, f.up) / s.glyph, cellOf(kind, f.value)];
    };
    const at = small[i];
    for (let k = 1; k < at.length - 1; k++) for (const p of [at[0], at[k], at[k + 1]]) push(p, f.normal, spot(p));
    // The edges: a strip from this face to the one beside it.
    f.at.forEach((p, k) => {
      const q = f.at[(k + 1) % f.at.length];
      const j = s.faces.findIndex((g, n) => n > i && g.at.some((o) => same(o, p)) && g.at.some((o) => same(o, q)));
      if (j < 0) return;
      const g = s.faces[j];
      const [a, b] = [at[k], at[(k + 1) % at.length]];
      const [c, d] = [small[j][g.at.findIndex((o) => same(o, p))], small[j][g.at.findIndex((o) => same(o, q))]];
      for (const [v, n] of [[a, f.normal], [c, g.normal], [b, f.normal], [b, f.normal], [c, g.normal], [d, g.normal]] as const) push(v, n);
    });
  });
  for (const corner of s.corners) {
    const meet = s.faces.flatMap((f, i) => {
      const k = f.at.findIndex((p) => same(p, corner));
      return k < 0 ? [] : [{ p: small[i][k], n: f.normal }];
    });
    const axis = unit(corner);
    const x = unit(add(meet[0].p, axis, -dot(meet[0].p, axis)));
    const y = cross(axis, x);
    meet.sort((a, b) => Math.atan2(dot(a.p, y), dot(a.p, x)) - Math.atan2(dot(b.p, y), dot(b.p, x)));
    for (let k = 1; k < meet.length - 1; k++) for (const m of [meet[0], meet[k], meet[k + 1]]) push(m.p, m.n);
  }
  return new Float32Array(out);
}

const DIE_V = `
attribute vec3 aAt; attribute vec3 aOut; attribute vec3 aCell;
uniform mat3 uTurn; uniform vec4 uPlace; uniform vec3 uHalf; uniform vec4 uShade;
varying vec3 vOut; varying vec3 vCell; varying vec3 vIn; varying vec3 vTurned;
void main() {
  vTurned = uTurn * aAt;
  vec3 p = vTurned * uPlace.w + uPlace.xyz;
  vOut = uTurn * aOut; vCell = aCell; vIn = aAt;
  // (its shadow: the same body pressed flat, away from the light)
  if (uShade.w > 0.0) p = vec3(p.xy + uShade.xy * p.z + (p.xy - uPlace.xy) * uShade.z, 0.0);
  float near = uHalf.z / (uHalf.z - p.z);
  gl_Position = vec4(p.xy * near / uHalf.xy, -p.z / 4000.0, 1.0);
}`;
const DIE_F = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D uNumbers; uniform vec3 uLight; uniform vec4 uShade; uniform vec3 uBody; uniform vec3 uInk; uniform vec4 uMood; uniform float uAlpha;
varying vec3 vOut; varying vec3 vCell; varying vec3 vIn; varying vec3 vTurned;
float lump(vec3 p) { return sin(p.x * 3.1 + 1.7 * sin(p.y * 2.3)) + sin(p.y * 2.7 + 1.9 * sin(p.z * 2.9)) + sin(p.z * 3.3 + 1.6 * sin(p.x * 2.1)); }
vec4 number(vec2 at, float cell) {
  vec2 t = clamp(at, 0.01, 0.99);
  vec4 c = texture2D(uNumbers, (vec2(mod(cell, 8.0), floor(cell / 8.0)) + t) / 8.0);
  return c * step(abs(at.x - 0.5), 0.49) * step(abs(at.y - 0.5), 0.49);
}
void main() {
  if (uShade.w > 0.0) { gl_FragColor = vec4(uBody * uShade.w, uShade.w); return; }
  float len = length(vOut);
  vec3 n = vOut / len;
  float edge = clamp((1.0 - len) * 6.0, 0.0, 1.0);
  float gold = uMood.x, ash = uMood.y, less = uMood.z, dim = uMood.w;
  // Cast resin: dark in the depth, a paler cloud in it, and fine veins.
  float cloud = lump(vIn * 1.7 + 0.6) + 0.5 * lump(vIn * 5.1 + 2.0);
  vec3 body = uBody * (0.86 + 0.13 * cloud);
  float vein = smoothstep(0.16, 0.0, abs(cloud - 0.35)) * 0.16;
  body = mix(body, vec3(0.80, 0.66, 0.40), vein * (1.0 - ash));
  body = mix(body, vec3(dot(body, vec3(0.34, 0.5, 0.16))) * (1.0 + ash * 0.7) * vec3(0.98, 0.92, 0.88), max(ash * 0.94, less * 0.65));
  // (its sides are a touch rounded, so light runs over them)
  vec3 round = normalize(n + (vTurned - n * dot(vTurned, n)) * 0.34);
  float lit = dot(round, uLight);
  float soft = smoothstep(-0.35, 1.0, lit);
  vec3 col = body * mix(vec3(0.20, 0.17, 0.27), vec3(1.62, 1.46, 1.18), soft * soft);
  // Light that went through comes out on the far side.
  float through = max(0.0, dot(round.xy, -normalize(uLight.xy)));
  col += body * vec3(1.05, 0.8, 0.6) * through * through * 0.55 * (1.0 - ash);
  // It turns dark where it turns away, and near the table.
  col *= (0.45 + 0.55 * smoothstep(0.02, 0.5, n.z)) * (0.62 + 0.38 * smoothstep(-0.7, 0.25, vTurned.z));
  vec3 h = normalize(uLight + vec3(0.0, 0.0, 1.0));
  float shine = max(0.0, dot(round, h));
  float gloss = 1.0 - ash * 0.85;
  col += (0.42 * pow(shine, 120.0) + 0.17 * pow(shine, 16.0)) * gloss * vec3(1.0, 0.93, 0.78);
  // Edges catch the light, and are worn a little.
  col += edge * (0.05 + 0.36 * max(0.0, lit)) * mix(uBody, vec3(1.0, 0.88, 0.68), 0.5) * (1.0 - ash * 0.5);
  float top = smoothstep(0.72, 0.98, n.z);
  col *= mix(0.8, 1.06, top);
  if (vCell.x < 5.0) {
    vec4 t = number(vCell.xy, vCell.z);
    if (ash > 0.0) col = mix(col, vec3(0.03, 0.02, 0.02), number((vCell.xy - 0.5) * 0.6 + 0.5, 63.0).r * ash);
    col = mix(col, col * 0.42, t.g * 0.62 * (1.0 - t.r));
    // (the number on top is the one that counts: those down the sides stay quiet)
    vec3 ink = uInk * mix(0.42, 1.06, soft) * mix(0.5, 1.0, top);
    ink = mix(ink, vec3(0.86, 0.80, 0.70), ash * 0.7);
    ink += gold * vec3(0.6, 0.42, 0.12);
    col = mix(col, ink, t.r * (1.0 - less * 0.45) * mix(0.62, 1.0, top));
  }
  col = mix(col, vec3(1.0, 0.66, 0.2) * (0.3 + 0.9 * dot(col, vec3(0.5))), gold * 0.85 * (1.0 - number(vCell.xy, vCell.z).r * step(vCell.x, 5.0)));
  col += gold * vec3(0.4, 0.24, 0.05) * edge;
  col *= dim;
  gl_FragColor = vec4(col, 1.0) * uAlpha;
}`;
const GLOW_V = `
attribute vec2 aAt; uniform vec4 uBox; uniform vec2 uTurned; uniform vec2 uSize; varying vec2 vAt;
void main() {
  vAt = aAt;
  vec2 p = aAt * uBox.zw;
  gl_Position = vec4((uBox.xy + vec2(p.x * uTurned.x - p.y * uTurned.y, p.x * uTurned.y + p.y * uTurned.x)) / uSize, 0.0, 1.0);
}`;
const GLOW_F = `
precision mediump float;
uniform vec4 uColour; uniform vec2 uRing; varying vec2 vAt;
void main() {
  float r = length(vAt);
  float a = uRing.y > 0.0 ? smoothstep(uRing.y, 0.0, abs(r - uRing.x)) : pow(max(0.0, 1.0 - r), 2.0);
  gl_FragColor = uColour * a;
}`;

type Uniforms = Record<string, WebGLUniformLocation | null>;

/** A throw on the screen now. Times by performance.now(). */
export interface Shown {
  thrown: Throw;
  start: number;
  /** When it begins to fade (null: not known yet). */
  goes: number | null;
  colour: string;
  /** What everyone should feel: a natural 20 or 1. */
  felt: 'best' | 'worst' | null;
  /** The box of what it says, for the next throw to keep off. */
  says: { x0: number; y0: number; x1: number; y1: number };
  /** They lie there at once. */
  still: boolean;
}
export const FADE_MS = 420;

const rgb = (hex: string): V3 => {
  const n = parseInt(/^#[\da-f]{6}$/i.test(hex) ? hex.slice(1) : '6b6b6b', 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
/** The colour as cast resin: the players' muted colours, stronger. */
function resin(hex: string): V3 {
  const c = rgb(hex);
  const grey = dot(c, [0.33, 0.5, 0.17]);
  return c.map((v) => Math.min(0.82, Math.max(0.02, (grey + (v - grey) * 1.6) * 0.6))) as V3;
}
const easeOut = (k: number) => 1 - (1 - k) ** 3;
const span = (t: number, a: number, b: number) => Math.min(1, Math.max(0, (t - a) / (b - a)));

export class DiceView {
  shown: Shown[] = [];
  /** How bright the world is (1: day). */
  dim = 1;
  private gl: WebGLRenderingContext;
  private die: { program: WebGLProgram; u: Uniforms };
  private glow: { program: WebGLProgram; u: Uniforms };
  private meshes = new Map<Kind, { buffer: WebGLBuffer; count: number }>();
  private quad: WebGLBuffer;
  private frame = 0;
  private lost = false;

  private constructor(
    private canvas: HTMLCanvasElement,
    gl: WebGLRenderingContext,
  ) {
    this.gl = gl;
    this.die = this.program(DIE_V, DIE_F);
    this.glow = this.program(GLOW_V, GLOW_F);
    for (const kind of KINDS) {
      const data = mesh(kind);
      this.meshes.set(kind, { buffer: this.buffer(data), count: data.length / EACH });
    }
    this.quad = this.buffer(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, numbers());
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    canvas.addEventListener('webglcontextlost', () => (this.lost = true));
    // Drawn once unseen: a graphics chip gets its programs ready at the first drawing, which would stall the first throw.
    this.shown = [{ thrown: { dice: [{ kind: 20, value: 20, dropped: false, size: 1, way: new Float32Array(14), rest: { x: 0, y: 0 } }], ms: 1, hits: [], label: { x: 0, y: 0 } }, start: 0, goes: 0, colour: '#000000', felt: 'best', says: { x0: 0, y0: 0, x1: 0, y1: 0 }, still: false }];
    this.draw(100);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    this.shown = [];
  }

  /** Null: this browser can't (the cards say it all then). */
  static async on(canvas: HTMLCanvasElement): Promise<DiceView | null> {
    const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: 'low-power' });
    if (!gl) return null;
    await document.fonts?.load('700 80px "EB Garamond"').catch(() => {});
    try {
      return new DiceView(canvas, gl);
    } catch {
      return null;
    }
  }

  get works() {
    return !this.lost;
  }

  private buffer(data: Float32Array<ArrayBuffer>) {
    const { gl } = this;
    const b = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    return b;
  }

  private program(vertex: string, fragment: string) {
    const { gl } = this;
    const program = gl.createProgram()!;
    for (const [type, code] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, code);
      gl.compileShader(s);
      gl.attachShader(program, s);
    }
    ['aAt', 'aOut', 'aCell'].forEach((name, i) => gl.bindAttribLocation(program, i, name));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'no dice');
    const u: Uniforms = {};
    for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
      const { name } = gl.getActiveUniform(program, i)!;
      u[name] = gl.getUniformLocation(program, name);
    }
    return { program, u };
  }

  /** Something changed: drawn from now on, for as long as anything moves. */
  wake() {
    if (!this.frame) this.frame = requestAnimationFrame(this.run);
  }

  private run = () => {
    this.frame = 0;
    const now = performance.now();
    this.shown = this.shown.filter((s) => s.goes === null || now < s.goes + FADE_MS);
    this.canvas.style.display = this.shown.length ? 'block' : 'none';
    if (!this.shown.length || this.lost) return;
    // When they all go together, the finished picture fades as a whole: nothing is drawn again.
    const [{ goes }] = this.shown;
    const fades = goes !== null && now >= goes && this.shown.every((s) => s.goes === goes);
    this.canvas.style.opacity = fades ? String(1 - span(now, goes, goes + FADE_MS)) : '';
    if (!fades) this.draw(now);
    const moves = this.shown.some((s) => (!s.still && now < s.start + s.thrown.ms + (s.felt ? 1700 : 280)) || now < s.start + 350 || (s.goes !== null && now >= s.goes));
    if (moves) this.wake();
    else {
      // (they only lie there: nothing to draw until the next one goes)
      const next = Math.min(...this.shown.map((s) => s.goes ?? Infinity));
      if (next < Infinity) setTimeout(() => this.wake(), Math.max(0, next - now));
    }
  };

  private draw(now: number) {
    const { gl, canvas } = this;
    const [w, h] = [canvas.clientWidth, canvas.clientHeight];
    // (sharp enough: a 4K screen doesn't get four times the work)
    const sharp = Math.min(devicePixelRatio || 1, Math.max(1, 2200 / Math.max(w, h)));
    const [pw, ph] = [Math.round(w * sharp), Math.round(h * sharp)];
    if (canvas.width !== pw || canvas.height !== ph) [canvas.width, canvas.height] = [pw, ph];
    gl.viewport(0, 0, pw, ph);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const all = this.shown.map((s) => {
      const t = now - s.start;
      const k = s.still ? 1 : span(t, 0, s.thrown.ms);
      const alpha = (s.still ? span(t, 0, 300) : 1) * (s.goes === null ? 1 : 1 - span(now, s.goes, s.goes + FADE_MS));
      return { s, alpha, after: t - s.thrown.ms, dice: s.thrown.dice.map((d) => ({ d, ...placeAt(d, k) })) };
    });
    for (const o of all) this.light(o, w, h, true);

    gl.useProgram(this.die.program);
    const { u } = this.die;
    gl.uniform3f(u.uHalf, w / 2, h / 2, h * EYE);
    gl.uniform3f(u.uLight, ...LIGHT);
    gl.enable(gl.CULL_FACE);
    gl.disable(gl.DEPTH_TEST);
    // The shadows first: a few on top of each other, a little apart, make a soft one.
    for (const { alpha, dice } of all)
      for (const { d, p, q } of dice) {
        this.place(d.kind, d.size, p, q);
        const lift = Math.max(0, p[2] - d.size * 0.8);
        const dark = (alpha * 0.74 * this.dim) / (1 + lift / (d.size * 3.2));
        gl.uniform3f(u.uBody, 0.07, 0.035, 0.02);
        for (let i = 0; i < 6; i++) {
          const a = i * 1.047;
          const wide = 0.05 + (0.32 * lift) / (d.size * 3);
          const grow = i % 2 ? 0.05 : -0.03;
          gl.uniform4f(u.uShade, (-LIGHT[0] / LIGHT[2]) * 0.8 + Math.cos(a) * wide * 0.7, (-LIGHT[1] / LIGHT[2]) * 0.8 + Math.sin(a) * wide * 0.7, grow, 1 - (1 - dark) ** (1 / 6));
          gl.drawArrays(gl.TRIANGLES, 0, this.meshes.get(d.kind)!.count);
        }
      }
    gl.enable(gl.DEPTH_TEST);
    gl.uniform4f(u.uShade, 0, 0, 0, 0);
    for (const { s, alpha, after, dice } of all) {
      const body = resin(s.colour);
      const light = dot(body, [0.3, 0.55, 0.15]);
      gl.uniform3f(u.uBody, ...body);
      gl.uniform3f(u.uInk, ...((light > 0.5 ? [0.16, 0.09, 0.05] : light < 0.11 ? [1, 0.76, 0.36] : [1, 0.93, 0.76]) as V3));
      gl.uniform1f(u.uAlpha, alpha);
      for (const { d, p, q } of dice) {
        const best = s.felt === 'best' && !d.dropped ? (s.still ? 0.8 : span(after, -30, 90) * (0.8 + 0.2 * (1 - span(after, 90, 1100)))) : 0;
        const worst = s.felt === 'worst' && !d.dropped ? (s.still ? 1 : span(after, 40, 420)) : 0;
        gl.uniform4f(u.uMood, best, worst, d.dropped ? span(after, 0, 260) : 0, this.dim);
        this.place(d.kind, d.size, p, q);
        gl.drawArrays(gl.TRIANGLES, 0, this.meshes.get(d.kind)!.count);
      }
    }
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.DEPTH_TEST);
    for (const o of all) this.light(o, w, h, false);
  }

  private place(kind: Kind, size: number, p: V3, [x, y, z, w]: Quat) {
    const { gl } = this;
    const { u } = this.die;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.meshes.get(kind)!.buffer);
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 3, gl.FLOAT, false, EACH * 4, i * 12);
    }
    gl.uniformMatrix3fv(u.uTurn, false, [
      1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w),
      2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w),
      2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y),
    ]);
    gl.uniform4f(u.uPlace, ...p, size);
  }

  /** A natural 20: gold light runs out over the table, with sparks. A natural 1: dust, and the light goes. */
  private light({ s, alpha, after, dice }: { s: Shown; alpha: number; after: number; dice: { d: Throw['dice'][number]; p: V3 }[] }, w: number, h: number, under: boolean) {
    if (!s.felt || s.still || after < 0 || after > 1700) return;
    const { gl } = this;
    const { u } = this.glow;
    gl.useProgram(this.glow.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(0);
    gl.disableVertexAttribArray(1);
    gl.disableVertexAttribArray(2);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(u.uSize, w / 2, h / 2);
    const near = (h * EYE) / (h * EYE - 60);
    /** `solid` 0: it only adds light; 1: it covers. */
    const spot = (x: number, y: number, rx: number, ry: number, colour: V3, a: number, solid = 0, ring: [number, number] = [0, 0], turn = 0) => {
      gl.uniform4f(u.uBox, x * near, y * near, rx, ry);
      gl.uniform2f(u.uTurned, Math.cos(turn), Math.sin(turn));
      gl.uniform2f(u.uRing, ...ring);
      gl.uniform4f(u.uColour, colour[0] * a, colour[1] * a, colour[2] * a, a * solid);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    const luck = (i: number) => Math.abs(Math.sin(i * 127.1 + s.thrown.dice[0].rest.x) * 43758.5) % 1;
    for (const { d, p } of dice) {
      if (d.dropped) continue;
      const r = d.size;
      if (s.felt === 'best') {
        const fade = 1 - easeOut(span(after, 80, 1500));
        if (under) {
          spot(p[0], p[1], r * 9, r * 9, [1, 0.62, 0.18], 0.62 * fade * alpha);
          const go = easeOut(span(after, 0, 850));
          spot(p[0], p[1], r * 8 * go + 1, r * 8 * go + 1, [1, 0.72, 0.28], 0.75 * (1 - go) * alpha, 0, [0.9, 0.09]);
        } else {
          spot(p[0], p[1], r * 2.4, r * 2.4, [1, 0.85, 0.5], 0.7 * (1 - span(after, 0, 380)) * alpha);
          for (let i = 0; i < 18; i++) {
            const a = (i / 18) * 6.283 + luck(i) * 0.5;
            const life = span(after, 0, 500 + 700 * luck(i + 40));
            if (life >= 1) continue;
            const far = r * (0.9 + easeOut(life) * (2.2 + 3.4 * luck(i + 20)));
            const fall = life * life * r * 0.9;
            spot(p[0] + Math.cos(a) * far, p[1] + Math.sin(a) * far - fall, r * (0.26 - 0.18 * life), r * 0.05, [1, 0.8 - 0.3 * life, 0.4 - 0.3 * life], 1.5 * (1 - life) * alpha, 0, [0, 0], a);
          }
        }
      } else if (under) {
        const go = easeOut(span(after, 40, 1200));
        spot(p[0], p[1], r * 6, r * 6, [0.02, 0.015, 0.03], 0.75 * span(after, 0, 160) * (1 - span(after, 700, 1700)) * alpha, 1);
        for (let i = 0; i < 9; i++) {
          const a = (i / 9) * 6.283 + luck(i);
          const far = r * (0.7 + go * (0.9 + luck(i + 9)));
          const wide = r * (0.45 + go * 0.75);
          spot(p[0] + Math.cos(a) * far, p[1] + Math.sin(a) * far, wide, wide, [0.6, 0.54, 0.46], 0.62 * (1 - go) * alpha, 1);
        }
      }
    }
  }

  end() {
    cancelAnimationFrame(this.frame);
    this.shown = [];
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
