// The floors' light and shade indoors, baked once per map into one opaque picture that is
// multiplied over the floors (under the walls and the furniture; see board/shadows.ts):
// - broad, soft patches of darker and lighter boards (no tile repeat shows), a few old stains;
// - the boards worn lighter where people walk: from each door into the room, to the bar;
// - dark where floor meets wall (the walls stand up and shade the floor along them);
// - each piece of furniture sits in its own soft shadow: a dark contact edge and a short drop
//   down and to the right (the painted light comes from the top left).
// Outside the floors it is white (no change), so it can lie over the whole map.

import type { Feature, Place } from '../../../shared/places.ts';
import { placeSalt } from '../../../shared/art.ts';
import { makeNoise, makeRng } from '../../../shared/random.ts';
import type { LoadedArt } from '../art.ts';
import { spriteFor, thingBox } from '../art.ts';
import { buildingTurns, drawnAt, pictureOf } from '../map/clutter.ts';
import { gapsOf, settle, type Gaps } from '../map/settle.ts';

type Ctx = CanvasRenderingContext2D;
type Pt = { x: number; y: number };
type Furniture = Extract<Feature, { t: 'furniture' }>;

/** Things lying flat on the floor: no drop shadow, only a faint edge. */
const FLAT = new Set(['rug', 'bedroll', 'planks', 'bones', 'coal']);
/** How far the light of a flame shows on the floor by day. */
const SHINES: Record<string, number> = { forge: 3.5, hearth: 2.9, oven: 2, altar: 1.8, 'candle stand': 1.7, lantern: 2 };
/** Tall things throw a longer shadow. */
const TALL = new Set(['shelf', 'bookshelf', 'cupboard', 'wine rack', 'keg', 'rack', 'tool rack', 'hearth', 'oven', 'forge', 'bar', 'stall', 'bed', 'heap', 'stores', 'barrels', 'crates', 'partition']);

const path = (c: Ctx, pts: Pt[]) => {
  c.moveTo(pts[0].x, pts[0].y);
  for (const q of pts.slice(1)) c.lineTo(q.x, q.y);
  c.closePath();
};

/** Bakes the floors' shade (null: no floors inside buildings). */
export async function bakeIndoor(place: Place, art: LoadedArt | null, px: number, W: number, H: number): Promise<string | null> {
  const floors = place.features.filter((f): f is Extract<Feature, { t: 'floor' }> => f.t === 'floor' && !!f.bid);
  if (!floors.length) return null;
  const canvas = (w = W, h = H) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  };
  const ctx = (c: HTMLCanvasElement) => {
    const g = c.getContext('2d')!;
    g.setTransform(px, 0, 0, px, 0, 0);
    return g;
  };
  const rng = makeRng(place.seed ^ 0x1d00);
  const noise = makeNoise(place.seed ^ 0x2f1);
  const inFloors = (f: { bid?: string }) => !!f.bid;

  // ---- the floors' own shade (warm: multiplied, it darkens them and deepens their brown, so
  // what stands on them reads bright; the light over the room is kept pale, see board/light.ts) ----
  const out = canvas();
  const g = ctx(out);
  g.fillStyle = 'rgb(246,240,231)';
  g.beginPath();
  for (const f of floors) path(g, f.poly);
  g.fill();
  // Broad patches, a few squares across, from noise (a small picture, stretched smoothly).
  const NW = Math.ceil(W / px) * 2;
  const NH = Math.ceil(H / px) * 2;
  const patch = canvas(NW, NH);
  const pg = patch.getContext('2d')!;
  const img = pg.createImageData(NW, NH);
  for (let j = 0; j < NH; j++)
    for (let i = 0; i < NW; i++) {
      const n = noise(i / 2, j / 2, 4) * 0.65 + noise(i / 2 + 31, j / 2 + 17, 1.6) * 0.35;
      const v = Math.round(255 * (0.88 + n * 0.18));
      const o = (j * NW + i) * 4;
      img.data[o] = v;
      img.data[o + 1] = Math.round(v * 0.985);
      img.data[o + 2] = Math.round(v * 0.97);
      img.data[o + 3] = 255;
    }
  pg.putImageData(img, 0, 0);
  g.save();
  g.globalCompositeOperation = 'multiply';
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.imageSmoothingEnabled = true;
  g.drawImage(patch, 0, 0, NW, NH, 0, 0, (NW / 2) * px, (NH / 2) * px);
  g.restore();

  // Worn paths: from each doorway into its room, on to the bar (or the room's middle).
  const doors = place.features.filter((f): f is Extract<Feature, { t: 'door' }> => f.t === 'door' && inFloors(f));
  const furniture = place.features.filter((f): f is Furniture => f.t === 'furniture' && inFloors(f));
  const onEdge = (p: Pt, poly: Pt[]) =>
    poly.some((a, i) => {
      const b = poly[(i + 1) % poly.length];
      const vx = b.x - a.x;
      const vy = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / (vx * vx + vy * vy || 1)));
      return Math.hypot(p.x - a.x - t * vx, p.y - a.y - t * vy) < 0.12;
    });
  const inside = (p: Pt, poly: Pt[]) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i];
      const b = poly[j];
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  };
  const wear = canvas();
  const wg = ctx(wear);
  wg.strokeStyle = '#fff';
  wg.lineCap = 'round';
  wg.lineJoin = 'round';
  for (const fl of floors) {
    // (rooms: four corners, or a few more where a corner is cut)
    if (fl.poly.length < 4 || fl.poly.length > 6) continue;
    const ds = doors.filter((d) => onEdge(d, fl.poly));
    if (!ds.length) continue;
    const c = { x: fl.poly.reduce((s, p) => s + p.x, 0) / fl.poly.length, y: fl.poly.reduce((s, p) => s + p.y, 0) / fl.poly.length };
    const bar = furniture.find((f) => f.kind === 'bar' && inside(f, fl.poly));
    // (in front of the bar: a square out from it)
    const heart = bar ? { x: bar.x - Math.sin(bar.a) * 1.1, y: bar.y + Math.cos(bar.a) * 1.1 } : c;
    // (a smithy's floor is worn where the smith goes: from the fire to the anvil, on to the tub)
    const [forge, anvil, tub] = ['forge', 'anvil', 'quench'].map((kind) => furniture.find((f) => f.kind === kind && inside(f, fl.poly)));
    if (forge && anvil) {
      wg.lineWidth = 1.5;
      wg.globalAlpha = 0.6;
      wg.beginPath();
      wg.moveTo(forge.x - Math.sin(forge.a) * 1.4, forge.y + Math.cos(forge.a) * 1.4);
      wg.lineTo(anvil.x, anvil.y);
      if (tub) wg.lineTo(tub.x, tub.y);
      wg.stroke();
    }
    for (const d of ds) {
      // (a step into the room, square to the door's wall)
      const nx = -Math.sin(d.a);
      const ny = Math.cos(d.a);
      const s = inside({ x: d.x + nx * 0.6, y: d.y + ny * 0.6 }, fl.poly) ? 1 : -1;
      const inn = { x: d.x + nx * 1.4 * s, y: d.y + ny * 1.4 * s };
      wg.lineWidth = 1.1 + rng() * 0.3;
      wg.globalAlpha = 0.55;
      wg.beginPath();
      wg.moveTo(d.x, d.y);
      wg.lineTo(inn.x, inn.y);
      wg.lineTo(heart.x, heart.y);
      wg.stroke();
    }
  }
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.filter = `blur(${Math.max(1, 0.4 * px)}px)`;
  g.globalAlpha = 0.6;
  g.drawImage(wear, 0, 0);
  g.restore();
  wear.width = 0;

  // A few old stains, near where people eat and drink.
  const tables = furniture.filter((f) => f.kind === 'table' || f.kind === 'long table' || f.kind === 'bar' || f.kind === 'counter');
  g.save();
  g.filter = `blur(${Math.max(1, 0.12 * px)}px)`;
  for (const t of tables) {
    if (rng() > 0.55) continue;
    const a = rng() * Math.PI * 2;
    const d = Math.max(t.w, t.h) / 2 + 0.3 + rng() * 0.6;
    g.fillStyle = `rgba(70,45,25,${0.18 + rng() * 0.16})`;
    g.beginPath();
    g.ellipse(t.x + Math.cos(a) * d, t.y + Math.sin(a) * d, 0.18 + rng() * 0.3, 0.12 + rng() * 0.2, rng() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();

  // Soot round the fires: black by the forge and thinning out over the floor in blotches, with coal
  // dust where the coal lies; a little by a hearth. (The fire's own light lies over it: board/light.ts.)
  const smudge = (x: number, y: number, r: number, alpha: number) => {
    const s = g.createRadialGradient(x, y, 0, x, y, r);
    s.addColorStop(0, `rgba(26,22,20,${alpha})`);
    s.addColorStop(0.45, `rgba(26,22,20,${alpha * 0.55})`);
    s.addColorStop(1, 'rgba(26,22,20,0)');
    g.fillStyle = s;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  };
  for (const f of furniture) {
    const fl = floors.find((q) => inside(f, q.poly));
    if (!fl || (f.kind !== 'forge' && f.kind !== 'hearth' && f.kind !== 'coal')) continue;
    g.save();
    g.beginPath();
    path(g, fl.poly);
    g.clip();
    if (f.kind === 'forge') {
      g.fillStyle = 'rgba(26,24,24,0.2)';
      g.fill();
      smudge(f.x, f.y, 3, 0.6);
      for (let i = 0; i < 60; i++) {
        const [a, d] = [rng() * Math.PI * 2, 1.2 + rng() * 5];
        smudge(f.x + Math.cos(a) * d, f.y + Math.sin(a) * d, 0.25 + rng() * 0.8, 0.75 * (1 - d / 8));
      }
    } else smudge(f.x - Math.sin(f.a) * 0.4, f.y + Math.cos(f.a) * 0.4, f.kind === 'coal' ? 1.2 : 1.5, 0.42);
    g.restore();
  }
  // Firelight on the floor in front of each fire: warm and bright close by, broken up a little, gone
  // a few squares out.
  for (const f of furniture) {
    const fl = floors.find((q) => inside(f, q.poly));
    const reach = SHINES[f.kind];
    if (!fl || !reach) continue;
    g.save();
    g.beginPath();
    path(g, fl.poly);
    g.clip();
    const shine = (x: number, y: number, r: number, alpha: number) => {
      const s = g.createRadialGradient(x, y, 0, x, y, r);
      s.addColorStop(0, `rgba(255,190,112,${alpha})`);
      s.addColorStop(0.4, `rgba(255,164,84,${alpha * 0.62})`);
      s.addColorStop(0.75, `rgba(240,140,70,${alpha * 0.2})`);
      s.addColorStop(1, 'rgba(230,130,60,0)');
      g.fillStyle = s;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    };
    const at = { x: f.x - Math.sin(f.a) * 0.4, y: f.y + Math.cos(f.a) * 0.4 };
    shine(at.x, at.y, reach, reach > 2.5 ? 0.85 : 0.6);
    for (let i = 0; i < 14; i++) {
      const [a, d] = [rng() * Math.PI * 2, reach * (0.3 + rng() * 0.5)];
      shine(at.x + Math.cos(a) * d, at.y + Math.sin(a) * d, 0.4 + rng() * 0.7, 0.3 * (1 - d / reach));
    }
    g.restore();
  }

  // Dark where the floor meets the walls: a broad shade a square or so out (deepest in the
  // corners, where two walls' shade overlaps), and a tight, dark line right at the wall's foot.
  const walls = place.features.flatMap((f) => (f.t === 'building' && f.walls ? f.walls : []));
  const ao = canvas();
  const ag = ctx(ao);
  const wallLines = (width: number) => {
    ag.setTransform(1, 0, 0, 1, 0, 0);
    ag.clearRect(0, 0, W, H);
    ag.setTransform(px, 0, 0, px, 0, 0);
    ag.strokeStyle = 'rgb(34,22,12)';
    ag.lineCap = 'square';
    ag.lineWidth = width;
    ag.beginPath();
    for (const [x1, y1, x2, y2] of walls) {
      ag.moveTo(x1, y1);
      ag.lineTo(x2, y2);
    }
    ag.stroke();
  };
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'multiply';
  for (const [width, blur, alpha] of [
    [1.6, 0.5, 0.26],
    [0.8, 0.2, 0.45],
    [0.5, 0.06, 0.42],
  ]) {
    wallLines(width);
    g.filter = `blur(${Math.max(0.6, blur * px)}px)`;
    g.globalAlpha = alpha;
    g.drawImage(ao, 0, 0);
  }
  g.restore();
  ao.width = 0;

  // ---- the furniture's shadows: outlines from the pictures ----
  const sil = canvas();
  const tall = canvas();
  const sc = ctx(sil);
  const tc = ctx(tall);
  const turnOf = buildingTurns(place.features);
  const gaps = gapsOf(place.features, turnOf);
  for (const f of furniture) {
    if (FLAT.has(f.kind)) continue;
    const c = TALL.has(f.kind) ? tc : sc;
    outline(c, f, art, place.seed, turnOf(f), gaps(f));
  }
  for (const f of place.features) if (f.t === 'column' && f.bid) outline(tc, { t: 'furniture', kind: 'pillar', x: f.x, y: f.y, w: f.r * 2, h: f.r * 2, a: 0 }, null, place.seed);
  const tint = (c: HTMLCanvasElement) => {
    const t = c.getContext('2d')!;
    t.save();
    t.setTransform(1, 0, 0, 1, 0, 0);
    t.globalCompositeOperation = 'source-in';
    t.fillStyle = 'rgb(30,20,12)';
    t.fillRect(0, 0, W, H);
    t.restore();
  };
  tint(sil);
  tint(tall);
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'multiply';
  // (the drop: down and to the right, longer for tall things)
  for (const [c, d, blur, alpha] of [
    [sil, 0.14, 0.1, 0.5],
    [tall, 0.3, 0.16, 0.58],
    [sil, 0.04, 0.05, 0.62],
    [tall, 0.06, 0.06, 0.66],
    // (a broad, faint shade round everything that stands on the floor: the references' deep shade under furniture)
    [sil, 0.06, 0.32, 0.22],
    [tall, 0.1, 0.4, 0.26],
  ] as [HTMLCanvasElement, number, number, number][]) {
    g.filter = `blur(${Math.max(0.6, blur * px)}px)`;
    g.globalAlpha = alpha;
    g.drawImage(c, d * px, d * 1.3 * px);
  }
  g.restore();
  sil.width = 0;
  tall.width = 0;

  // Only on the floors: white everywhere else.
  const mask = canvas();
  const mg = ctx(mask);
  mg.fillStyle = '#000';
  mg.beginPath();
  for (const f of floors) path(mg, f.poly);
  mg.fill();
  const fin = canvas();
  const fg = fin.getContext('2d')!;
  fg.fillStyle = '#fff';
  fg.fillRect(0, 0, W, H);
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'destination-in';
  g.drawImage(mask, 0, 0);
  g.restore();
  fg.drawImage(out, 0, 0);
  mask.width = 0;
  out.width = 0;
  const blob = await new Promise<Blob | null>((res) => fin.toBlob(res, 'image/jpeg', 0.9));
  fin.width = 0;
  return blob ? URL.createObjectURL(blob) : null;
}

/** A piece of furniture's outline (its picture's, at its own size), filled black. */
function outline(c: Ctx, f0: Furniture, art: LoadedArt | null, seed: number, base = 0, gaps?: Gaps) {
  const f = drawnAt(f0, base);
  const k = typeof f.s === 'number' && Number.isFinite(f.s) ? Math.min(1.15, Math.max(0.85, f.s)) : 1;
  const w = f.w * k;
  const h = f.h * k;
  c.save();
  c.translate(f.x, f.y);
  if (f.a) c.rotate(f.a);
  const n = art ? spriteFor(art, [pictureOf(f).key], seed, placeSalt(f.x, f.y), pictureOf(f).v, f) : null;
  const sp = n !== null && art ? art.index.sprites[n] : null;
  const img = sp && art ? art.images[sp.a] : null;
  if (sp && img && sp.w && art) {
    const b = settle(f.kind, thingBox(pictureOf(f).key, sp, w, h), f.w, f.h, gaps);
    c.drawImage(img, sp.x * art.k, sp.y * art.k, sp.w * art.k, sp.h * art.k, b.x, b.y, b.w, b.h);
  } else {
    c.fillStyle = '#000';
    c.fillRect(-w * 0.42, -h * 0.42, w * 0.84, h * 0.84);
  }
  c.restore();
}
