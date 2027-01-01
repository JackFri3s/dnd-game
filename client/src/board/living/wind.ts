// The wind and the water: the finished map (its tiles, drawn once into a picture of the screen)
// is laid on the screen again with its leaves a little to the side, its water running and, in the
// rain, wet. One drawing for all of it, so a hundred trees cost what one does; and nothing shows
// that isn't on the map already, so it can't give anything away.

import { BufferImageSource, ImageSource, Mesh, MeshGeometry, RenderTexture, Shader, Texture, UniformGroup } from 'pixi.js';
import type { Point } from '../../../../shared/geometry.ts';
import { makeRng } from '../../../../shared/random.ts';
import type { Alive } from './ground.ts';

const VERTEX = `#version 300 es
in vec2 aPosition;
out vec2 vAt;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
void main() {
  vAt = aPosition;
  gl_Position = vec4((uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 vAt;
out vec4 colour;
uniform sampler2D uMap;
uniform sampler2D uParts;
uniform sampler2D uNoise;
uniform sampler2D uInside;
uniform vec2 uSize;
uniform vec4 uView;
uniform vec4 uBoard;
uniform vec4 uWeather;
uniform vec3 uGlint;
// 1: trees and water move; 0: they are held still (an effect or a walk is on).
uniform float uStir;

const mat2 SKEW = mat2(0.447, 0.337, -0.337, 0.447);

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
// The clouds' shadows going over, by day.
float cloud(vec2 at, float t) {
  return smoothstep(0.42, 0.72, texture(uNoise, at * 0.0075 - vec2(t * 0.0045, t * -0.0016)).g);
}
// Rings where drops fall: each cell of the ground gets one now and then, never at the same spot twice.
float rings(vec2 at, float t, float wide) {
  vec2 cell = floor(at);
  float own = hash(cell);
  float turn = t * (0.8 + own * 0.5) + own * 7.0;
  float k = fract(turn);
  vec2 c = 0.25 + 0.5 * vec2(hash(cell + floor(turn) * 1.7), hash(cell + 9.1 + floor(turn) * 2.3));
  float d = length(fract(at) - c);
  // (half of them miss, and no two are as strong; a ring is lit from one side only)
  float strong = max(0.0, hash(cell + floor(turn) * 3.1 + 4.4) * 1.9 - 0.9);
  float side = 0.45 + 0.55 * dot(normalize(fract(at) - c + 1e-4), vec2(-0.7, -0.7));
  return strong * side * smoothstep(0.045, 0.0, abs(d - k * wide)) * (1.0 - k) * (1.0 - k);
}

void main() {
  vec2 at = uView.xy + (vAt - uView.zw) / uBoard.z;
  float t = uBoard.w;
  float wind = uWeather.x;
  float rain = uWeather.y;
  vec4 part = texture(uParts, at / uBoard.xy);
  vec2 on = step(vec2(0.0), at) * step(at, uBoard.xy);
  float leaves = part.r * on.x * on.y * uStir;
  float water = part.g * on.x * on.y * uStir;
  // Cloth (flags: ground.ts marks it).
  float cloth = smoothstep(0.985, 1.0, part.b) * on.x * on.y * uStir;
  // Where nothing moves and no rain has wet anything, it is the map under the clouds and no more.
  if (leaves + water + cloth + uWeather.z == 0.0) {
    vec4 still = texture(uMap, vAt / uSize);
    colour = vec4(still.rgb * (1.0 - uWeather.w * cloud(at, t)), still.a);
    return;
  }

  // Gusts cross the land; every crown answers them in its own time.
  float gust = smoothstep(0.38, 0.68, texture(uNoise, at * vec2(0.011, 0.014) - vec2(t * 0.021, t * -0.008)).r);
  float own = texture(uNoise, at * 0.017 + 0.3).g * 25.0;
  float lean = 0.5 + 0.55 * gust * (1.0 + 0.5 * sin(t * 1.7 + own * 1.3)) + 0.3 * sin(t * 0.93 + own) + 0.13 * sin(t * 2.17 + own * 2.1);
  vec2 off = leaves * wind * vec2(0.95, -0.35) * lean * 0.09;

  // Short waves run along cloth, downwind.
  off += cloth * wind * vec2(0.35, 0.94) * sin(dot(at, vec2(0.94, -0.35)) * 8.0 - t * 5.0) * (0.035 + 0.035 * gust);

  // The water: the bed seen through it wavers, ripples run down it.
  vec2 way = (part.ba * 255.0 - 128.0) / 120.0;
  float k1 = fract(t * 0.31);
  float k2 = fract(t * 0.31 + 0.5);
  float to2 = abs(2.0 * k1 - 1.0);
  vec4 n = vec4(0.5);
  float streak = 0.5;
  if (water > 0.01) {
    vec2 u = at * 0.21;
    vec2 run = way * 0.62;
    n = mix(texture(uNoise, u - run * k1), texture(uNoise, u + 0.37 - run * k2), to2);
    // (drawn out along the current, as ripples are)
    streak = 0.0;
    for (int i = -2; i <= 2; i++) {
      // (turned a little, or the chance's own rows would line up with the water)
      vec2 q = at + way * float(i) * 0.17 + (n.rg - 0.5) * 0.6;
      streak += 0.2 * mix(texture(uNoise, SKEW * (q - way * 2.95 * k1)).b, texture(uNoise, SKEW * (q - way * 2.95 * k2) + 0.61).b, to2);
    }
    off += water * ((n.rg - 0.5) * 0.17 + way * (streak - 0.5) * 0.12);
  }
  // (never read from past the screen's edge: that smears it)
  vec2 edge = min(vAt, uSize - vAt) / (uBoard.z * 0.25);
  off *= clamp(min(edge.x, edge.y), 0.0, 1.0);
  vec4 map = texture(uMap, (vAt - off * uBoard.z) / uSize);
  vec3 c = map.rgb;

  // Leaves turn their pale side up.
  float grass = smoothstep(0.0, 0.07, c.g - max(c.r * 0.94, c.b)) * (1.0 - water);
  c *= 1.0 + leaves * wind * (gust - 0.4) * 0.12;

  if (water > 0.01) {
    float crest = smoothstep(0.535, 0.66, streak);
    float sun = smoothstep(0.44, 0.66, texture(uNoise, at * 0.035 - way * t * 0.004).g);
    float twinkle = smoothstep(0.5, 0.78, texture(uNoise, at * 0.24 - way * t * 0.09 + n.rg * 0.1).a) * smoothstep(0.42, 0.7, texture(uNoise, at * 0.19 + t * 0.043).a);
    c *= 1.0 - water * 0.3 * smoothstep(0.5, 0.36, streak);
    c += uGlint * water * crest * (0.12 + 0.2 * sun + 1.5 * twinkle * (0.25 + 0.75 * sun));
    // (it laps at its banks)
    float edge = part.g + 0.16 * (n.r - 0.5);
    c += uGlint * 0.13 * smoothstep(0.25, 0.5, edge) * smoothstep(0.85, 0.55, edge) * smoothstep(0.4, 0.65, n.b);
  }

  c *= 1.0 - uWeather.w * cloud(at, t);

  // Rain: everything darker and fuller, wet stones and earth with a little sky in them, and the drops.
  float outside = 1.0 - texture(uInside, at / uBoard.xy).r;
  float wet = uWeather.z * outside;
  if (wet > 0.0) {
    float grey = dot(c, vec3(0.3, 0.59, 0.11));
    c = mix(c, mix(vec3(grey), c, 1.1) * vec3(0.7, 0.74, 0.8), wet);
    float bare = (1.0 - grass) * (1.0 - leaves) * (1.0 - water);
    float pool = smoothstep(0.5, 0.66, texture(uNoise, at * 0.083 + 0.21).r) * bare;
    c = mix(c, c * 0.8 + vec3(0.028, 0.034, 0.043) * (0.7 + texture(uNoise, at * 0.2 + t * 0.012).b), wet * pool);
    float drops = rings(at * 1.5, t * 1.15, 0.45) + rings(at * 2.1 + 5.3, t * 1.3, 0.42);
    c += vec3(0.62, 0.7, 0.78) * rain * outside * drops * (water * 0.55 + (1.0 - water) * (1.0 - leaves) * (0.05 + 0.16 * pool));
  }
  colour = vec4(c, map.a);
}`;

/** Smooth chance that joins at its edges, four of a kind: two broad, two fine. */
function noise(): Uint8Array {
  const N = 256;
  const out = new Float32Array(N * N * 4);
  const rng = makeRng(4711);
  for (const [ch, cells] of [[0, [4, 8, 16, 32]], [1, [5, 10, 20, 40]], [2, [10, 21, 43]], [3, [42, 85]]] as const) {
    let share = 1;
    let all = 0;
    for (const n of cells) {
      const lattice = Float32Array.from({ length: n * n }, () => rng());
      const smooth = (v: number) => v * v * (3 - 2 * v);
      const steps = Array.from({ length: N }, (_, i) => {
        const v = (i / N) * n;
        return [Math.floor(v), (Math.floor(v) + 1) % n, smooth(v % 1)] as const;
      });
      for (let j = 0; j < N; j++) {
        const [y0, y1, fy] = steps[j];
        for (let i = 0; i < N; i++) {
          const [x0, x1, fx] = steps[i];
          const top = lattice[y0 * n + x0] * (1 - fx) + lattice[y0 * n + x1] * fx;
          const low = lattice[y1 * n + x0] * (1 - fx) + lattice[y1 * n + x1] * fx;
          out[(j * N + i) * 4 + ch] += (top * (1 - fy) + low * fy) * share;
        }
      }
      all += share;
      share *= 0.5;
    }
    for (let i = ch; i < out.length; i += 4) out[i] = (out[i] / all) * 255;
  }
  return Uint8Array.from(out);
}
let chance: BufferImageSource | null = null;
const buffer = (resource: Uint8Array, width: number, height: number, repeat = false) =>
  new BufferImageSource({ resource, width, height, format: 'rgba8unorm', alphaMode: 'no-premultiply-alpha', scaleMode: 'linear', addressMode: repeat ? 'repeat' : 'clamp-to-edge' });

export interface Air {
  /** Seconds. */
  t: number;
  wind: number;
  /** Rain falling, and how wet everything is by now. */
  rain: number;
  wet: number;
  /** How dark the clouds' shadows are. */
  clouds: number;
  /** The colour of the light on the water. */
  glint: [number, number, number];
}

export class Wind {
  readonly mesh: Mesh<MeshGeometry, Shader>;
  /** The map as it is painted: drawn into this when it or the view changes. */
  readonly map: RenderTexture;
  private parts: BufferImageSource;
  private inside: Texture = new Texture({ source: buffer(new Uint8Array(4), 1, 1) });
  private indoors = '';
  private u = { size: new Float32Array(2), view: new Float32Array(4), board: new Float32Array(4), weather: new Float32Array(4), glint: new Float32Array(3) };
  private air: UniformGroup;

  private shader: Shader;

  constructor(alive: Alive, w: number, h: number, resolution: number) {
    this.map = RenderTexture.create({ width: w, height: h, resolution, antialias: false, scaleMode: 'linear' });
    this.parts = buffer(alive.parts.data, alive.parts.w, alive.parts.h);
    chance ??= buffer(noise(), 256, 256, true);
    this.u.board.set([alive.size.w, alive.size.h, 40, 0]);
    this.air = new UniformGroup({
      uSize: { value: this.u.size, type: 'vec2<f32>' },
      uView: { value: this.u.view, type: 'vec4<f32>' },
      uBoard: { value: this.u.board, type: 'vec4<f32>' },
      uWeather: { value: this.u.weather, type: 'vec4<f32>' },
      uGlint: { value: this.u.glint, type: 'vec3<f32>' },
      uStir: { value: 1, type: 'f32' },
    });
    this.shader = Shader.from({
      gl: { vertex: VERTEX, fragment: FRAGMENT },
      resources: { uMap: this.map.source, uParts: this.parts, uNoise: chance, uInside: this.inside.source, air: this.air },
    });
    this.mesh = new Mesh({ geometry: new MeshGeometry({ positions: new Float32Array(8), uvs: new Float32Array(8), indices: new Uint32Array([0, 1, 2, 0, 2, 3]) }), shader: this.shader });
    this.size(w, h);
  }

  size(w: number, h: number) {
    this.map.resize(w, h);
    this.mesh.geometry.positions = new Float32Array([0, 0, w, 0, w, h, 0, h]);
    this.u.size.set([w, h]);
  }

  view(cam: Point & { scale: number }, mid: Point) {
    this.u.view.set([cam.x, cam.y, mid.x, mid.y]);
    this.u.board[2] = cam.scale;
  }

  /** The houses that are open to look into: no rain falls in. */
  open(houses: Point[][]) {
    const key = JSON.stringify(houses);
    if (key === this.indoors) return;
    this.indoors = key;
    const c = document.createElement('canvas');
    [c.width, c.height] = [Math.ceil(this.u.board[0] * 4), Math.ceil(this.u.board[1] * 4)];
    const g = c.getContext('2d')!;
    g.fillRect(0, 0, c.width, c.height);
    g.setTransform(4, 0, 0, 4, 0, 0);
    g.fillStyle = '#fff';
    for (const poly of houses) {
      g.beginPath();
      for (const p of poly) g.lineTo(p.x, p.y);
      g.fill();
    }
    const last = this.inside;
    this.inside = new Texture({ source: new ImageSource({ resource: c, scaleMode: 'linear' }) });
    this.shader.resources.uInside = this.inside.source;
    last.destroy(true);
  }

  /** How much trees and water move (1: as ever; 0: held still). */
  stir(k: number) {
    this.air.uniforms.uStir = k;
    this.air.update();
  }

  blow(a: Air) {
    this.u.board[3] = a.t;
    this.u.weather.set([a.wind, a.rain, a.wet, a.clouds]);
    this.u.glint.set(a.glint);
    this.air.update();
  }

  destroy() {
    this.mesh.geometry.destroy();
    this.mesh.destroy();
    this.shader.destroy();
    this.map.destroy(true);
    this.parts.destroy();
    this.inside.destroy(true);
  }
}
