import { memo, useEffect, useMemo, useState } from 'react';
import type { Point } from '../../../shared/geometry.ts';
import type { PlaceSummary } from '../../../shared/places.ts';
import { REGION_BIOMES, RES, generateRegion, regionNetwork, type Region, type Stamp } from '../../../shared/region.ts';
import { makeNoise } from '../../../shared/random.ts';
import { REGION } from '../../../shared/travel.ts';
import { mapText } from '../i18n.ts';

// The regional map, drawn like a hand-made fantasy map: a painted picture of the sea and the
// land's colours (one small picture each, stretched smoothly by the browser), and on top of
// it inked coasts, rivers, mountains, trees and lettering, joined into a few paths per CSS
// class (`.rg-*` in styles/map-land.css). Light from the top left.

const W = REGION.w;
const H = REGION.h;
const COLS = W * RES;
const ROWS = H * RES;

/** Land colours by biome (muted, earthy). */
const LAND: Record<string, [number, number, number]> = {
  woodland: [146, 158, 106],
  grassland: [176, 176, 122],
  coast: [184, 176, 130],
  swamp: [116, 124, 92],
  mountain: [174, 146, 108],
  snow: [226, 226, 218],
  desert: [204, 168, 112],
  jungle: [104, 132, 82],
  volcanic: [104, 90, 82],
  feywild: [156, 146, 176],
};
const DEEP: [number, number, number] = [64, 84, 90];
const SHALLOW: [number, number, number] = [92, 114, 116];

/** The two pictures (sea, land) as data URLs. Made once per map. */
function paintRegion(region: Region) {
  const noise = makeNoise(region.seed + 7);
  const canvas = document.createElement('canvas');
  canvas.width = COLS;
  canvas.height = ROWS;
  const g = canvas.getContext('2d')!;
  const sea = g.createImageData(COLS, ROWS);
  const land = g.createImageData(COLS, ROWS);
  const rgb = new Float32Array(COLS * ROWS * 3);
  const has = new Uint8Array(COLS * ROWS);
  const h = (cx: number, cy: number) => region.height[Math.min(ROWS - 1, Math.max(0, cy)) * COLS + Math.min(COLS - 1, Math.max(0, cx))];
  for (let cy = 0; cy < ROWS; cy++)
    for (let cx = 0; cx < COLS; cx++) {
      const i = cy * COLS + cx;
      const x = cx / RES;
      const y = cy / RES;
      const mottle = 1 + (noise(x, y, 3) - 0.5) * 0.1 + (noise(x + 40, y, 12) - 0.5) * 0.08;
      // Sea: lighter near the coasts, darker out in the deep (the bands are drawn on top).
      const deep = Math.min(1, region.seaDist[i] / 16);
      const c = DEEP.map((v, k) => v + (SHALLOW[k] - v) * (1 - deep) * (1 - deep));
      sea.data.set([c[0] * mottle, c[1] * mottle, c[2] * mottle, 255], i * 4);
      // Land: its biome's colour, shaded by the slope (lit towards the top left).
      const b = region.biome[i];
      if (!b) continue;
      const base = LAND[REGION_BIOMES[b - 1]];
      const slope = (h(cx + 1, cy + 1) - h(cx - 1, cy - 1)) * 2.4;
      const shade = mottle * (1 + Math.max(-0.3, Math.min(0.25, slope)));
      for (let k = 0; k < 3; k++) rgb[i * 3 + k] = base[k] * shade;
      has[i] = 1;
    }
  // Spread the land colours a little into the sea, so the coast line (which cuts the
  // picture) never shows a seam.
  for (let pass = 0; pass < 3; pass++) {
    const add: number[] = [];
    for (let i = 0; i < COLS * ROWS; i++) {
      if (has[i]) continue;
      const cx = i % COLS;
      const cy = (i / COLS) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
        const j = ny * COLS + nx;
        if (has[j] === 1) {
          add.push(i, j);
          break;
        }
      }
    }
    for (let k = 0; k < add.length; k += 2) {
      for (let c = 0; c < 3; c++) rgb[add[k] * 3 + c] = rgb[add[k + 1] * 3 + c];
      has[add[k]] = 2;
    }
    for (let i = 0; i < has.length; i++) if (has[i] === 2) has[i] = 1;
  }
  // Soften where one country meets another (two passes of a small blur).
  for (let pass = 0; pass < 2; pass++) {
    const src = rgb.slice();
    for (let cy = 0; cy < ROWS; cy++)
      for (let cx = 0; cx < COLS; cx++) {
        const i = cy * COLS + cx;
        if (!has[i]) continue;
        const sum = [0, 0, 0];
        let n = 0;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS || !has[ny * COLS + nx]) continue;
            const j = (ny * COLS + nx) * 3;
            sum[0] += src[j];
            sum[1] += src[j + 1];
            sum[2] += src[j + 2];
            n++;
          }
        for (let k = 0; k < 3; k++) rgb[i * 3 + k] = sum[k] / n;
      }
  }
  for (let i = 0; i < COLS * ROWS; i++) land.data.set([rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2], has[i] ? 255 : 0], i * 4);
  g.putImageData(sea, 0, 0);
  const seaUrl = canvas.toDataURL();
  g.clearRect(0, 0, COLS, ROWS);
  g.putImageData(land, 0, 0);
  return { sea: seaUrl, land: canvas.toDataURL() };
}

const f = (n: number) => String(Math.round(n * 100) / 100);
const loopPath = (l: Point[]) => 'M' + l.map((p) => `${f(p.x)} ${f(p.y)}`).join('L') + 'Z';
const linePath = (l: Point[]) => 'M' + l.map((p) => `${f(p.x)} ${f(p.y)}`).join('L');
const circle = (x: number, y: number, r: number) => `M${f(x - r)} ${f(y)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0`;
const poly = (...pts: number[]) => {
  let d = `M${f(pts[0])} ${f(pts[1])}`;
  for (let i = 2; i < pts.length; i += 2) d += `L${f(pts[i])} ${f(pts[i + 1])}`;
  return d + 'Z';
};
const seg = (...pts: number[]) => {
  let d = `M${f(pts[0])} ${f(pts[1])}`;
  for (let i = 2; i < pts.length; i += 2) d += `L${f(pts[i])} ${f(pts[i + 1])}`;
  return d;
};

/** The classes stamps are drawn in, in order (back to front within a row). */
const STAMP_CLASSES = [
  'rg-shadow',
  'rg-hill',
  'rg-hill-shade',
  'rg-dune',
  'rg-reed',
  'rg-peak-lit',
  'rg-peak',
  'rg-snow',
  'rg-lava',
  'rg-tree',
  'rg-tree-lit',
  'rg-pine',
  'rg-pine-lit',
  'rg-palm',
  'rg-palm-lit',
  'rg-fey',
  'rg-fey-lit',
  'rg-ink',
  'rg-ink-thin',
] as const;
type StampClass = (typeof STAMP_CLASSES)[number];

function drawStamp(s: Stamp, out: Partial<Record<StampClass, string>>) {
  const add = (c: StampClass, d: string) => (out[c] = (out[c] ?? '') + d);
  const { x, y } = s;
  const z = s.s;
  switch (s.k) {
    case 'leaf':
    case 'palm':
    case 'fey': {
      const r = (s.k === 'palm' ? 0.58 : 0.5) * z;
      const cy = y - r * 0.9;
      const body = s.k === 'leaf' ? 'rg-tree' : s.k === 'palm' ? 'rg-palm' : 'rg-fey';
      add('rg-shadow', circle(x + r * 0.45, y - r * 0.1, r * 0.75));
      add(body, circle(x, cy, r));
      add(`${body}-lit` as StampClass, circle(x - r * 0.28, cy - r * 0.28, r * 0.45));
      add('rg-ink-thin', circle(x, cy, r) + seg(x, cy + r, x, y + 0.1 * z));
      break;
    }
    case 'pine': {
      const w = 0.42 * z;
      const h = 1.35 * z;
      add('rg-shadow', poly(x, y, x + w * 1.8, y - h * 0.25, x + w, y));
      add('rg-pine-lit', poly(x - w, y, x, y - h, x, y));
      add('rg-pine', poly(x, y, x, y - h, x + w, y));
      add('rg-ink-thin', poly(x - w, y, x, y - h, x + w, y) + seg(x, y, x, y + 0.15 * z));
      break;
    }
    case 'dead': {
      const h = 1.1 * z;
      add('rg-ink-thin', seg(x, y, x, y - h) + seg(x, y - h * 0.55, x - 0.35 * z, y - h * 0.85) + seg(x, y - h * 0.4, x + 0.3 * z, y - h * 0.7));
      break;
    }
    case 'reeds': {
      const h = 0.55 * z;
      add('rg-reed', seg(x - 0.25 * z, y, x - 0.32 * z, y - h * 0.8) + seg(x, y, x, y - h) + seg(x + 0.25 * z, y, x + 0.34 * z, y - h * 0.75) + seg(x - 0.5 * z, y + 0.05, x + 0.5 * z, y + 0.05));
      break;
    }
    case 'peak':
    case 'snowpeak':
    case 'volcano': {
      const w = 1.15 * z;
      const h = (s.k === 'volcano' ? 1.25 : 1.45) * z;
      const ax = x + ((s.x * 7.3) % 1 - 0.5) * 0.3 * w;
      const ay = y - h;
      const foot = x + 0.18 * w;
      add('rg-shadow', poly(x + w, y, foot, y, x + w * 1.6, y - h * 0.2));
      if (s.k === 'volcano') {
        const t = 0.28 * w;
        add('rg-peak-lit', poly(x - w, y, ax - t, ay, ax, ay, foot, y));
        add('rg-peak', poly(ax, ay, ax + t, ay, x + w, y, foot, y));
        add('rg-lava', `M${f(ax - t)} ${f(ay)}a${f(t)} ${f(t * 0.4)} 0 1 0 ${f(2 * t)} 0a${f(t)} ${f(t * 0.4)} 0 1 0 ${f(-2 * t)} 0` + seg(ax - t * 0.3, ay + 0.1, ax - t * 0.6, ay + h * 0.45, ax - t * 0.2, ay + h * 0.42, ax - t * 0.05, ay + 0.1));
        add('rg-ink', poly(x - w, y, ax - t, ay, ax + t, ay, x + w, y).slice(0, -1) + `M${f(ax - t)} ${f(ay)}a${f(t)} ${f(t * 0.4)} 0 1 0 ${f(2 * t)} 0`);
        add('rg-ink-thin', circle(ax + 0.3 * z, ay - 0.9 * z, 0.35 * z) + circle(ax + 0.85 * z, ay - 1.5 * z, 0.45 * z));
        break;
      }
      add('rg-peak-lit', poly(x - w, y, ax, ay, foot, y));
      add('rg-peak', poly(ax, ay, x + w, y, foot, y));
      const cap = s.k === 'snowpeak' ? 0.48 : z > 1.45 ? 0.3 : 0;
      if (cap) {
        const cw = w * cap;
        const ch = h * cap;
        add('rg-snow', poly(ax, ay, ax + cw * 1.02, ay + ch, ax + cw * 0.35, ay + ch * 0.8, ax + cw * 0.05 + 0.05, ay + ch * 1.15, ax - cw * 0.4, ay + ch * 0.75, ax - cw * 0.98, ay + ch));
      }
      // Outline open at the foot, the ridge down the middle, hatching on the shaded side.
      add('rg-ink', seg(x - w, y, ax, ay, x + w, y) + seg(ax, ay, ax + (foot - ax) * 0.4, ay + h * 0.45, foot, y - h * 0.05));
      let hatch = '';
      for (let k = 1; k <= 3; k++) {
        const t = k / 4;
        const px = ax + (x + w - ax) * t;
        const py = ay + h * t;
        hatch += seg(px, py, px - w * 0.28 * (1 - t * 0.5), py + h * 0.14);
      }
      add('rg-ink-thin', hatch);
      break;
    }
    case 'hill': {
      const w = 1.1 * z;
      const h = 0.62 * z;
      // A rounded mound: lit on the left, shaded on the right, inked over the top.
      const top = `M${f(x - w)} ${f(y)}C${f(x - w * 0.75)} ${f(y - h * 1.3)} ${f(x + w * 0.45)} ${f(y - h * 1.5)} ${f(x + w)} ${f(y)}`;
      add('rg-hill', top + 'Z');
      add('rg-hill-shade', `M${f(x + w * 0.1)} ${f(y - h * 1.08)}C${f(x + w * 0.6)} ${f(y - h * 0.95)} ${f(x + w * 0.9)} ${f(y - h * 0.4)} ${f(x + w)} ${f(y)}L${f(x + w * 0.15)} ${f(y)}Q${f(x + w * 0.35)} ${f(y - h * 0.5)} ${f(x + w * 0.1)} ${f(y - h * 1.08)}Z`);
      add('rg-ink', top);
      break;
    }
    case 'dune': {
      const w = 1.2 * z;
      add('rg-dune', `M${f(x - w)} ${f(y)}Q${f(x - w * 0.3)} ${f(y - 0.7 * z)} ${f(x + w * 0.3)} ${f(y - 0.15)}` + `M${f(x - w * 0.2)} ${f(y + 0.55 * z)}Q${f(x + w * 0.4)} ${f(y - 0.1 * z)} ${f(x + w)} ${f(y + 0.4 * z)}`);
      break;
    }
  }
}

/** Stamps in rows from the back, each row a few paths. */
function stampRows(stamps: Stamp[]) {
  const rows: Partial<Record<StampClass, string>>[] = [];
  let row: Partial<Record<StampClass, string>> = {};
  let at = -1;
  for (const s of stamps) {
    const r = Math.floor(s.y * 2);
    if (r !== at && at >= 0) {
      rows.push(row);
      row = {};
    }
    at = r;
    drawStamp(s, row);
  }
  rows.push(row);
  return rows;
}

/** The map itself: sea, land, water, mountains, forests and names. Redrawn only for a new seed. */
export const RegionArt = memo(function RegionArt({ region }: { region: Region }) {
  const pics = useMemo(() => paintRegion(region), [region]);
  const drawn = useMemo(() => {
    const coast = region.coasts.map(loopPath).join('');
    const shallows = region.shallows.map((band) => band.map(loopPath).join(''));
    return {
      coast,
      shallows,
      lakes: region.lakes.map(loopPath).join(''),
      borders: region.borders.map(linePath).join(''),
      rivers: region.rivers.map(linePath).join(''),
      rows: stampRows(region.stamps),
    };
  }, [region]);
  const id = `rg${region.seed}`;
  return (
    <g className="rg">
      <defs>
        <clipPath id={`${id}-land`}>
          <path d={drawn.coast} />
        </clipPath>
        {region.labels.map((l, i) => (
          <path key={i} id={`${id}-l${i}`} d={`M${l.pts.map((p) => `${f(p.x)} ${f(p.y)}`).join('L')}`} />
        ))}
      </defs>
      <image href={pics.sea} x={0} y={0} width={W} height={H} preserveAspectRatio="none" />
      {[...drawn.shallows].reverse().map((d, i) => (
        <path key={i} d={d} className="rg-shallow-fill" />
      ))}
      {drawn.shallows.map((d, i) => (
        <path key={i} d={d} className={`rg-shallow rg-shallow-${i}`} />
      ))}
      <image href={pics.land} x={0} y={0} width={W} height={H} preserveAspectRatio="none" clipPath={`url(#${id}-land)`} />
      {drawn.borders && <path d={drawn.borders} className="rg-border-line" />}
      <path d={drawn.coast} className="rg-coast-glow" />
      <path d={drawn.coast} className="rg-coast" />
      <path d={drawn.rivers} className="rg-river-ink" />
      <path d={drawn.rivers} className="rg-river" />
      <path d={drawn.lakes} className="rg-lake" />
      {drawn.rows.map((row, i) => (
        <g key={i}>{STAMP_CLASSES.map((c) => row[c] && <path key={c} d={row[c]} className={c} />)}</g>
      ))}
      {region.labels.map((l, i) => (
        <text key={i} className={l.sea ? 'rg-sea-name' : 'rg-land-name'} style={{ fontSize: `${l.size}px` }}>
          <textPath href={`#${id}-l${i}`} startOffset="50%">
            {l.name}
          </textPath>
        </text>
      ))}
    </g>
  );
});

/** The frame, compass and scale, drawn over the map (under the places). */
export function RegionFrame() {
  const c = { x: W - 7, y: H - 8 };
  const r = 3.6;
  const star = (len: number, wid: number, n: number, rot: number) => {
    let lit = '';
    let dark = '';
    for (let k = 0; k < n; k++) {
      const a = rot + (k * Math.PI * 2) / n;
      const tip = { x: c.x + Math.cos(a) * len, y: c.y + Math.sin(a) * len };
      const l = { x: c.x + Math.cos(a - Math.PI / 2) * wid, y: c.y + Math.sin(a - Math.PI / 2) * wid };
      const rr = { x: c.x + Math.cos(a + Math.PI / 2) * wid, y: c.y + Math.sin(a + Math.PI / 2) * wid };
      lit += poly(c.x, c.y, l.x, l.y, tip.x, tip.y);
      dark += poly(c.x, c.y, rr.x, rr.y, tip.x, tip.y);
    }
    return { lit, dark };
  };
  const small = star(r * 0.62, 0.35, 4, Math.PI / 4);
  const big = star(r, 0.55, 4, -Math.PI / 2);
  return (
    <g className="rg-frame" pointerEvents="none">
      <g className="rg-compass">
        <circle cx={c.x} cy={c.y} r={r * 0.7} className="rg-compass-ring" />
        <path d={small.lit} className="rg-compass-lit" />
        <path d={small.dark} className="rg-compass-dark" />
        <path d={big.lit} className="rg-compass-lit" />
        <path d={big.dark} className="rg-compass-dark" />
        <text x={c.x} y={c.y - r - 0.5} className="rg-compass-n">
          N
        </text>
      </g>
      <g className="travel-scale">
        <path d={`M4 ${H - 4}h5v0.7h-5z`} className="rg-scale-a" />
        <path d={`M9 ${H - 4}h5v0.7h-5z`} className="rg-scale-b" />
        <text x={9} y={H - 5}>
          {mapText('10 miles')}
        </text>
      </g>
      <rect x={0.4} y={0.4} width={W - 0.8} height={H - 0.8} className="rg-border" />
      <rect x={1.3} y={1.3} width={W - 2.6} height={H - 2.6} className="rg-border-thin" />
    </g>
  );
}

/** The banner with the land's name and what the marks mean, in the corner with fewest places. */
export function RegionBanner({ name, pins }: { name: string; pins: Point[] }) {
  const bw = 15;
  const bh = 26;
  const corners = [
    { x: W - bw - 3, y: 0 },
    { x: 3, y: 0 },
  ];
  const busy = (c: { x: number; y: number }) => pins.filter((p) => p.x > c.x - 2 && p.x < c.x + bw + 2 && p.y < bh + 3).length;
  const at = busy(corners[0]) <= busy(corners[1]) ? corners[0] : corners[1];
  const rows: [PlaceSummary['kind'] | 'town', string][] = [
    ['town', 'Town'],
    ['village', 'Village'],
    ['cave', 'Cave'],
    ['dungeon', 'Dungeon'],
  ];
  const mid = bw / 2;
  return (
    <g className="rg-banner" transform={`translate(${at.x} ${at.y})`} pointerEvents="none">
      <path d={poly(0.6, 0, bw + 0.6, 0, bw + 0.6, bh, mid + 0.6, bh - 3, 0.6, bh)} className="rg-shadow" />
      <path d={poly(0, 0, bw, 0, bw, bh, mid, bh - 3, 0, bh)} className="rg-banner-cloth" />
      <path d={poly(0, 0, 1.6, 0, 1.6, bh - 0.75, 0, bh)} className="rg-banner-a" />
      <path d={poly(bw - 1.6, 0, bw, 0, bw, bh, bw - 1.6, bh - 0.75)} className="rg-banner-b" />
      <path d={poly(0, 0, bw, 0, bw, bh, mid, bh - 3, 0, bh)} className="rg-banner-edge" />
      <text x={mid} y={5} className="rg-banner-title" style={{ fontSize: `${Math.min(2.4, 11.5 / (name.length * 0.8))}px` }}>
        {name}
      </text>
      <path d={`M${3} 6.6H${bw - 3}`} className="rg-ink-thin" />
      {rows.map(([kind, label], i) => (
        <g key={kind} transform={`translate(4 ${9.6 + i * 3.6})`}>
          <PlaceMark kind={kind} scale={0.75} />
          <text x={2.4} y={0.6} className="rg-banner-text">
            {mapText(label)}
          </text>
        </g>
      ))}
    </g>
  );
}

/** A place's mark on the map: a castle for a town, a dot for a village, a cave mouth… */
export function PlaceMark({ kind, scale = 1 }: { kind: PlaceSummary['kind'] | 'town'; scale?: number }) {
  const s = scale;
  switch (kind) {
    case 'town':
      return (
        <g className="rg-mark" transform={`scale(${s})`}>
          <path d="M-1.7 1.1V-0.9h0.55v0.45h0.5v-0.45h0.55V-1.9h0.5v0.45h0.5V-1.9h0.5v1h0.55v0.45h0.5v-0.45h0.55V1.1Z" className="rg-mark-fill" />
          <path d="M-0.35 1.1v-0.8a0.35 0.35 0 0 1 0.7 0v0.8Z" className="rg-mark-door" />
        </g>
      );
    case 'village':
      return <circle r={0.75 * s} className="rg-mark-fill" />;
    case 'cave':
      return (
        <g className="rg-mark" transform={`scale(${s})`}>
          <path d="M-1.4 0.9Q-1.3 -1.3 0 -1.3Q1.3 -1.3 1.4 0.9Z" className="rg-mark-rock" />
          <path d="M-0.65 0.9Q-0.6 -0.45 0 -0.45Q0.6 -0.45 0.65 0.9Z" className="rg-mark-door" />
        </g>
      );
    case 'dungeon':
      return (
        <g className="rg-mark" transform={`scale(${s})`}>
          <path d="M-1.1 1V-1.2h0.55v0.4h0.3v-0.4h0.5v0.4h0.3v-0.4h0.55V1Z" className="rg-mark-rock" />
          <path d="M-0.4 1v-0.7a0.4 0.4 0 0 1 0.8 0v0.7Z" className="rg-mark-door" />
        </g>
      );
    case 'building':
      return (
        <g className="rg-mark" transform={`scale(${s})`}>
          <path d="M-1 0.9V-0.3L0 -1.2L1 -0.3V0.9Z" className="rg-mark-fill" />
        </g>
      );
    case 'wild':
      return (
        <g className="rg-mark" transform={`scale(${s})`}>
          <path d="M-1.1 0.8L0 -1.1L1.1 0.8Z" className="rg-mark-tent" />
          <path d="M-0.3 0.8L0 0.1L0.3 0.8Z" className="rg-mark-door" />
        </g>
      );
    default:
      return <path d={`M0 ${-0.9 * s}L${0.9 * s} 0L0 ${0.9 * s}L${-0.9 * s} 0Z`} className="rg-mark-fill" />;
  }
}

/** The regional map for a seed, made a moment after the screen shows (it takes a little while on a phone). */
export function useRegion(seed: number | null | undefined): Region | null {
  const [region, setRegion] = useState<Region | null>(null);
  useEffect(() => {
    if (seed === null || seed === undefined || region?.seed === seed) return;
    const t = setTimeout(() => setRegion(generateRegion(seed)), 0);
    return () => clearTimeout(t);
  }, [seed, region?.seed]);
  return seed === null || seed === undefined ? null : region;
}

/** Roads between the places (dashed) with a little plank bridge wherever one crosses a river. */
export function RegionRoads({ region, pins }: { region: Region; pins: Point[] }) {
  const key = pins.map((p) => `${p.x},${p.y}`).join(';');
  const drawn = useMemo(() => {
    const net = regionNetwork(region, pins);
    let deck = '';
    let rails = '';
    for (const b of net.bridges) {
      const c = Math.cos(b.a);
      const s = Math.sin(b.a);
      const L = 0.75;
      const Wd = 0.32;
      const at = (u: number, v: number) => [b.x + c * u - s * v, b.y + s * u + c * v];
      deck += poly(...at(-L, -Wd), ...at(L, -Wd), ...at(L, Wd), ...at(-L, Wd));
      rails += seg(...at(-L - 0.2, -Wd - 0.15), ...at(-L, -Wd), ...at(L, -Wd), ...at(L + 0.2, -Wd - 0.15)) + seg(...at(-L - 0.2, Wd + 0.15), ...at(-L, Wd), ...at(L, Wd), ...at(L + 0.2, Wd + 0.15));
    }
    return { roads: net.roads.map(linePath).join(''), deck, rails };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [region, key]);
  return (
    <g className="rg-roads" pointerEvents="none">
      {drawn.roads && <path d={drawn.roads} className="rg-road" />}
      {drawn.deck && <path d={drawn.deck} className="rg-bridge" />}
      {drawn.rails && <path d={drawn.rails} className="rg-ink" />}
    </g>
  );
}
