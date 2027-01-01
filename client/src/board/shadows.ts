// Shadows of the hour, baked once per map and time of day (the numbers of the approved test
// scene, board/light.ts HOURS), as two pictures that go into the map's tiles, multiplied:
// - `ground`, over the ground and under everything standing on it: every building, wall,
//   tower, tree, rock, stall, cart, barrel and bush pushed along the sun's direction by its
//   height (a picture's own outline, swept, so each shadow matches its thing), the trees'
//   with sun coming through the leaves, and a contact shadow at the foot of each: deep and wide
//   round a house, tight and light under a basket.
// - `over`, laid over the things on the ground: the shadows of the tall things (buildings,
//   town walls, trees) falling on the low ones (stalls, carts, crates) that stand in them.
// Both are opaque (white where there is no shadow), so they are quick to make and to paint.

import type { Feature, Place } from '../../../shared/places.ts';
import { inBuilding } from '../../../shared/places.ts';
import { furnitureKey, placeSalt } from '../../../shared/art.ts';
import { makeRng } from '../../../shared/random.ts';
import { gateDeck, rampartDeck, rampartSolids } from '../../../shared/rampart.ts';
import { hull, rect } from '../../../shared/shapes.ts';
import type { LoadedArt } from '../art.ts';
import { spriteFor, thingBox } from '../art.ts';
import { bakeIndoor } from './indoor.ts';
import { drawPlace, type Spot } from '../map/art.ts';
import { BRIDGE_HEIGHT, bridgeDeck } from '../map/bridges.ts';
import { BATTLEMENT_HEIGHT, standsUp } from '../map/rampart.ts';
import { drawnAt } from '../map/clutter.ts';
import { FENCE_BULK, fenceLook } from '../map/fences.ts';
import { castOf, climateOf } from '../map/climate.ts';
import { houseLook, partShape, partsOf, type Part } from '../map/houses.ts';
import { groundOf } from '../map/textured.ts';
import { sunOf, type Hour } from './light.ts';
import { reliefPicture, turns } from './relief.ts';

type Building = Extract<Feature, { t: 'building' }>;
type Pt = { x: number; y: number };
type Ctx = CanvasRenderingContext2D;

/** Pixels a map unit (the browser stretches the pictures smoothly), at most this many pixels in all. */
const PX = 12;
const MAX_PIXELS = 3_000_000;

/** How tall things stand (map units, 5 ft), by furniture kind; 0 casts none. */
const HEIGHT: Record<string, number> = {
  'market stall': 1.3, 'small stall': 1.2, stall: 1.3, wagon: 1.3, 'farm cart': 0.9, cart: 0.9, handcart: 0.8, wheelbarrow: 0.5,
  crate: 0.6, barrel: 0.7, 'covered barrel': 0.7, sack: 0.3, goods: 0.35, bucket: 0.3, bench: 0.4, trough: 0.4, firewood: 0.5,
  hay: 0.8, 'lean-to': 1.3, 'clothes line': 2.2, sign: 1.6, 'sign board': 1.2, 'lamp post': 2.4, table: 0.6, chair: 0.5,
  urn: 0.5, tent: 1.6, campfire: 0.2, log: 0.3, cage: 0.9, basket: 0.35, ladder: 1.2, coop: 0.9, 'plant pot': 0.35,
  pottery: 0.35, grindstone: 0.5, 'farm tools': 0.6, 'fishing net': 0.2, 'fish basket': 0.3, beehive: 0.6, 'milk churn': 0.5,
  scarecrow: 1.8, 'water butt': 0.8, anvil: 0.5, rubble: 0.3, junk: 0.4, planks: 0.2, rug: 0, bedroll: 0.1,
  chicken: 0.2, cat: 0.2, dog: 0.4, goat: 0.45, pig: 0.4, sheep: 0.45, horse: 0.9, ox: 0.9, townsfolk: 0.9,
};
/** Things whose shadow starts high up (a canopy on poles, a line between posts). */
const LIFT = new Set(['clothes line', 'lamp post', 'sign', 'scarecrow']);
/**
 * Things whose shadow is cast from their picture's own outline (open shapes: a stall's canopy, a
 * cart's shafts, a lamp post); the rest are near enough a box or a disc, and quicker.
 */
const OUTLINED = new Set(['market stall', 'small stall', 'stall', 'wagon', 'farm cart', 'cart', 'handcart', 'wheelbarrow', 'trough', 'hay', 'lean-to', 'clothes line', 'lamp post', 'sign', 'sign board', 'bench', 'scarecrow', 'ladder', 'farm tools', 'horse', 'ox', 'goat', 'sheep', 'pig', 'dog', 'cat', 'chicken', 'townsfolk', 'coop', 'tent', 'log', 'stone', 'rock']);
/** Decor by its first key: how tall. */
const DECOR_HEIGHT: Record<string, number> = { bush: 0.45, stump: 0.4, rock: 0.4, stone: 0.15, log: 0.35, cart: 0.9, hay: 0.8, 'lean-to': 1.3, firewood: 0.5, wheelbarrow: 0.5 };

interface Thing {
  /** Draws its outline (black) moved by dx, dy. */
  draw: (c: Ctx, dx: number, dy: number) => void;
  ht: number;
  lift: boolean;
}

function poly(ctx: Ctx, pts: Pt[]) {
  if (!pts.length) return;
  ctx.moveTo(pts[0].x, pts[0].y);
  for (const q of pts.slice(1)) ctx.lineTo(q.x, q.y);
  ctx.closePath();
}

function circlePts(x: number, y: number, r: number): Pt[] {
  const n = 16;
  return Array.from({ length: n }, (_, i) => ({ x: x + Math.cos((i / n) * Math.PI * 2) * r, y: y + Math.sin((i / n) * Math.PI * 2) * r }));
}

/** The ridge line of a part (a hip's is shorter than the eaves; a gable's runs end to end). */
function ridgeOf(p: Part): [Pt, Pt] {
  const long = p.w >= p.h;
  const L = long ? p.w : p.h;
  const W = long ? p.h : p.w;
  const u = long ? { x: Math.cos(p.a), y: Math.sin(p.a) } : { x: -Math.sin(p.a), y: Math.cos(p.a) };
  const half = p.roof === 'gable' ? L / 2 : Math.max(0, (L - W) / 2);
  return [
    { x: p.x - u.x * half, y: p.y - u.y * half },
    { x: p.x + u.x * half, y: p.y + u.y * half },
  ];
}

function canvas(W: number, H: number) {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  return c;
}

/** The pictures of a place at an hour (null: nothing casts one). */
export interface Baked {
  ground: string | null;
  over: string | null;
  /** The floors' shade indoors (board/indoor.ts), the same at every hour. */
  inside?: string | null;
}

/** Bakes the shadows (`art`: the pictures, so things' shadows have their outlines; `living`: villagers move and carry their own, board/living/). */
export async function bakeShadows(place: Place, hour: Hour, art: LoadedArt | null, living = false): Promise<Baked | null> {
  if (typeof document === 'undefined') return null;
  const { w, h } = place.size;
  const px = Math.min(PX, Math.sqrt(MAX_PIXELS / (w * h)));
  const W = Math.ceil(w * px);
  const H = Math.ceil(h * px);
  const climate = climateOf(place);
  const sv = castOf(hour.shadow, climate);
  const svLen = Math.hypot(sv.x, sv.y);
  const step = Math.max(0.1, 1.2 / px);
  const lenF = Math.min(1.6, 0.6 + (svLen / 0.6) * 0.4);
  const ctxOf = (c: HTMLCanvasElement) => {
    const g = c.getContext('2d')!;
    g.setTransform(px, 0, 0, px, 0, 0);
    g.fillStyle = '#000';
    g.strokeStyle = '#000';
    return g;
  };
  const tex = !!art && Object.keys(art.tex).length > 0;
  // (the floors indoors: with the textures only, the inked plans keep their look)
  const inside = tex ? await bakeIndoor(place, art, px, W, H) : null;
  const drawing = drawPlace(place);
  const walls = place.features.filter((f): f is Extract<Feature, { t: 'rampart' }> => f.t === 'rampart');
  const buildings = place.features.filter((f): f is Building => f.t === 'building');
  const byId = new Map(buildings.filter((b) => b.id).map((b) => [b.id!, b]));
  const indoors = (f: { x: number; y: number; bid?: string }) => {
    const b = f.bid ? byId.get(f.bid) : undefined;
    return b ? inBuilding(b, f) : false;
  };

  const unpacked = new Map<HTMLImageElement, ImageBitmap>();
  /** The sheet a spot's picture is on. */
  const sheetOf = (s: { keys: string[]; x: number; y: number; w: number; h: number; fit?: boolean }) => {
    const n = art ? spriteFor(art, s.keys, place.seed, placeSalt(s.x, s.y), undefined, s.fit ? undefined : { w: s.w, h: s.h }) : null;
    return n !== null && art ? art.images[art.index.sprites[n].a] : null;
  };

  // A picture's outline (from the art), or a plain shape, at a box turned by a.
  const sprite = (keys: string[], x: number, y: number, bw: number, bh: number, a: number, fit: boolean, shape: 'box' | 'round', outlined = true, variant?: number): Thing['draw'] => {
    const n = art ? spriteFor(art, keys, place.seed, placeSalt(x, y), variant, fit ? undefined : { w: bw, h: bh }) : null;
    const sp = n !== null && art ? art.index.sprites[n] : null;
    const img = sp && art ? art.images[sp.a] : null;
    // (plants keep their shape; furniture is drawn at its own size in its box, as on the map)
    const b = !sp?.w ? { x: -bw * 0.45, y: -bh * 0.45, w: bw * 0.9, h: bh * 0.9 } : fit ? { x: -bw / 2, y: -(bw * sp.h) / sp.w / 2, w: bw, h: (bw * sp.h) / sp.w } : thingBox(keys[0], sp, bw, bh);
    if (outlined && sp?.w && img) {
      const k = art!.k;
      return (c, dx, dy) => {
        c.save();
        c.translate(x + dx, y + dy);
        if (a) c.rotate(a);
        c.drawImage(unpacked.get(img) ?? img, sp.x * k, sp.y * k, sp.w * k, sp.h * k, b.x, b.y, b.w, b.h);
        c.restore();
      };
    }
    return (c, dx, dy) => {
      c.save();
      c.translate(x + dx, y + dy);
      if (a) c.rotate(a);
      c.beginPath();
      if (shape === 'round') c.ellipse(b.x + b.w / 2, b.y + b.h / 2, b.w * 0.47, b.h * 0.47, 0, 0, Math.PI * 2);
      else c.rect(b.x, b.y, b.w, b.h);
      c.fill();
      c.restore();
    };
  };
  const ROUND = new Set(['barrel', 'bucket', 'urn', 'sack', 'basket', 'plant pot', 'pottery', 'milk churn', 'beehive', 'campfire', 'chicken', 'cat', 'dog', 'goat', 'pig', 'sheep', 'horse', 'ox', 'townsfolk']);

  // ---- what stands on the ground (low: they take the tall things' shadows) ----
  const low: Thing[] = [];
  for (const it of drawing.items) {
    if (it.k === 'stall') {
      const f = it.f;
      low.push({ draw: sprite([furnitureKey('market stall'), 'market-stall'], f.x, f.y, f.w, f.h, f.a, false, 'box'), ht: 1.3, lift: false });
    } else if (it.k === 'furniture' && !indoors(it.f) && !(living && it.f.kind === 'townsfolk')) {
      const f = drawnAt(it.f, it.base);
      const ht = HEIGHT[f.kind] ?? 0.5;
      if (ht <= 0) continue;
      const k = typeof f.s === 'number' && Number.isFinite(f.s) ? Math.min(1.15, Math.max(0.85, f.s)) : 1;
      low.push({ draw: sprite([furnitureKey(f.kind)], f.x, f.y, f.w * k, f.h * k, f.a, false, ROUND.has(f.kind) ? 'round' : 'box', OUTLINED.has(f.kind), f.v), ht: ht * k, lift: LIFT.has(f.kind) });
    }
  }
  // (bridges: their decks stand over the water, so the shadow falls a little off them)
  for (const f of place.features) {
    if (f.t !== 'bridge') continue;
    const deck = bridgeDeck(f);
    low.push({ draw: (c, dx, dy) => { c.beginPath(); poly(c, deck.map((q) => ({ x: q.x + dx, y: q.y + dy }))); c.fill(); }, ht: BRIDGE_HEIGHT[f.kind ?? 'plank'], lift: true });
  }
  // (porches and doorsteps stand a step up: in the picture too, so the eaves' shadow falls on them)
  for (const { poly: q, ht } of drawing.porches ?? []) low.push({ draw: (c, dx, dy) => { c.beginPath(); poly(c, q.map((p) => ({ x: p.x + dx, y: p.y + dy }))); c.fill(); }, ht, lift: false });
  // (cloths hang free over the ground)
  for (const q of drawing.cloths ?? []) low.push({ draw: (c, dx, dy) => { c.beginPath(); poly(c, q.map((p) => ({ x: p.x + dx, y: p.y + dy }))); c.fill(); }, ht: 1.7, lift: true });
  for (const s of drawing.spots) {
    if (s.group === 'well') low.push({ draw: sprite(s.keys, s.x, s.y, s.w, s.h, s.a, !!s.fit, 'round'), ht: 0.9, lift: false });
    else if (s.group === 'porch-thing') low.push({ draw: sprite(s.keys, s.x, s.y, s.w, s.h, s.a, !!s.fit, 'round', false), ht: 0.35, lift: false });
    else if (s.group === 'rock') low.push({ draw: sprite(s.keys, s.x, s.y, s.w, s.h, s.a, !!s.fit, 'round', false), ht: 0.7, lift: false });
  }
  if (tex) {
    for (const s of groundOf(place).decor as Spot[]) {
      const k = s.keys[0].replace(/^furniture:/, '');
      const ht = DECOR_HEIGHT[k] ?? (s.keys[0].startsWith('furniture:') ? (HEIGHT[k] ?? 0.5) : 0);
      if (ht > 0) low.push({ draw: sprite(s.keys, s.x, s.y, s.w, s.h * (s.fit ? 1 : 1), s.a, !!s.fit, k === 'bush' || k === 'stump' || k === 'stone' || k === 'rock' ? 'round' : 'box', OUTLINED.has(k)), ht, lift: false });
    }
  }
  const sweep = (c: Ctx, t: Thing) => {
    const from = t.lift ? t.ht * 0.55 : 0;
    const n = Math.max(1, Math.ceil((svLen * (t.ht - from)) / step));
    for (let k = 0; k <= n; k++) {
      const d = from + ((t.ht - from) * k) / n;
      t.draw(c, sv.x * d, sv.y * d);
    }
  };

  // ---- the tall things' shadows: buildings, town walls and towers, trees ----
  const tall = canvas(W, H);
  const tc = ctxOf(tall);
  let any = false;
  tc.beginPath();
  for (const b of buildings) {
    if (b.ruined) continue;
    const look = houseLook(b, place.seed, climate);
    for (const p of partsOf(b)) {
      if (p.round) {
        const s = circlePts(p.x, p.y, p.w / 2);
        const top = circlePts(p.x + sv.x * look.ridge, p.y + sv.y * look.ridge, 0.2);
        poly(tc, hull([...s, ...s.map((q) => ({ x: q.x + sv.x * look.eave, y: q.y + sv.y * look.eave })), ...top]));
      } else {
        const s = partShape(p);
        // (a lean-to stands lower: its high side under the main roof's eave)
        const lean = p.roof === 'lean';
        const r = lean ? [] : ridgeOf(p).map((q) => ({ x: q.x + sv.x * look.ridge, y: q.y + sv.y * look.ridge }));
        const eave = lean ? look.eave * 0.75 : look.eave;
        poly(tc, hull([...s, ...s.map((q) => ({ x: q.x + sv.x * eave, y: q.y + sv.y * eave })), ...r]));
      }
      any = true;
    }
    // (chimneys stand a square above the ridge)
    for (const ch of look.chimneys) {
      const s = circlePts(ch.x, ch.y, 0.4);
      poly(tc, hull([...s, ...s.map((q) => ({ x: q.x + sv.x * (look.ridge + 0.9), y: q.y + sv.y * (look.ridge + 0.9) }))]));
    }
  }
  for (const f of place.features) {
    if (f.t === 'tower') {
      const s = circlePts(f.x, f.y, f.r);
      poly(tc, hull([...s, ...s.map((q) => ({ x: q.x + sv.x * 4, y: q.y + sv.y * 4 }))]));
      any = true;
    }
  }
  const sweepUp = (s: Pt[], height: number) => poly(tc, hull([...s, ...s.map((q) => ({ x: q.x + sv.x * height, y: q.y + sv.y * height }))]));
  for (const f of walls) {
    // (stairs lower than the wall they go up)
    for (const s of rampartSolids({ ...f, ups: [], towers: [] })) sweepUp(s, f.high / 5);
    // (a palisade's lookouts a storey higher; stone towers stand well over the wall, those of its gates most of all)
    for (const t of f.towers) sweepUp(rect(t.x, t.y, t.w, t.d, t.a), f.high / 5 + (f.kind === 'logs' ? 1.6 : t.w === 6 ? 3.6 : 2.8));
    for (const u of f.ups) {
      if (u.kind !== 'stairs') continue;
      const [a, b, c, d] = rect(u.x, u.y, u.w, u.d, u.a);
      poly(tc, hull([a, b, c, d, ...[b, c].map((q) => ({ x: q.x + (sv.x * f.high) / 5, y: q.y + (sv.y * f.high) / 5 }))]));
    }
    // (the bridge over a gate throws its own, from as high up as it is)
    for (const g of f.gates)
      if (g.top) for (const s of gateDeck(g)) poly(tc, hull([0.62, 1].flatMap((k) => s.map((q) => ({ x: q.x + ((sv.x * f.high) / 5) * k, y: q.y + ((sv.y * f.high) / 5) * k })))));
    any = true;
  }
  tc.fill('nonzero');
  const wall = (c: Ctx, pts: Pt[], width: number, height: number) => {
    c.lineWidth = width;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    const n = Math.max(1, Math.ceil((svLen * height) / step));
    c.beginPath();
    for (let k = 0; k <= n; k++) {
      const t = (height * k) / n;
      pts.forEach((q, i) => (i ? c.lineTo(q.x + sv.x * t, q.y + sv.y * t) : c.moveTo(q.x + sv.x * t, q.y + sv.y * t)));
    }
    c.stroke();
    any = true;
  };
  for (const f of place.features) if (f.t === 'fence' && f.stone) wall(tc, f.pts, 1.2, 3);

  // Trees: their crowns high up (the shadow starts half way up), sun through the leaves.
  const trees = place.features.filter((f): f is Extract<Feature, { t: 'tree' }> => f.t === 'tree');
  if (trees.length) {
    // On snow and sand a shadow shows every edge: there each crown throws its own outline, softly
    // (so at half the size, a few at a time).
    const outlined = tex && climate !== null;
    const half = outlined ? 0.5 : 1;
    const crowns = canvas(Math.ceil(W * half), Math.ceil(H * half));
    const t = ctxOf(crowns);
    if (outlined) t.setTransform(px * half, 0, 0, px * half, 0, 0);
    const height = (f: { r: number; kind?: string }) => (f.kind === 'cactus' ? 0.6 : Math.min(4.2, 2 + f.r * 1.1));
    if (outlined) {
      // (the sheets the trees are on are unpacked first, away from the page: drawing straight from
      // the picture holds a phone up for most of a second)
      const sheets = new Set(drawing.spots.flatMap((s) => (s.group === 'tree' || s.group === 'cactus' ? [sheetOf(s)] : [])));
      for (const img of sheets)
        if (img)
          await fetch(img.src).then((r) => r.blob()).then((b) => createImageBitmap(b)).then((b) => unpacked.set(img, b), () => {});
      const rest = turns();
      for (const s of drawing.spots) {
        if (s.group !== 'tree' && s.group !== 'cactus') continue;
        const ht = s.group === 'cactus' ? 0.6 : height({ r: s.w / 2.2 });
        const draw = sprite(s.keys, s.x, s.y, s.w, s.h, s.a, !!s.fit, 'round');
        for (let k = 0; k < 7; k++) draw(t, sv.x * ht * (0.2 + k * 0.12), sv.y * ht * (0.2 + k * 0.12));
        await rest();
      }
      for (const b of unpacked.values()) b.close();
      unpacked.clear();
    } else for (const f of trees) {
      if (f.kind === 'dead' || f.kind === 'charred') continue;
      // (a round crown swept from half way up to the top: one thick line with round ends)
      const ht = height(f);
      const from = ht * 0.55;
      t.lineCap = 'round';
      t.lineWidth = f.r * 1.84;
      t.beginPath();
      t.moveTo(f.x + sv.x * from, f.y + sv.y * from);
      t.lineTo(f.x + sv.x * ht + 0.001, f.y + sv.y * ht);
      t.stroke();
      // (the trunk, from the foot up)
      t.lineCap = 'round';
      t.lineWidth = Math.max(0.2, f.r * 0.14);
      t.beginPath();
      t.moveTo(f.x, f.y);
      t.lineTo(f.x + sv.x * ht * 0.85, f.y + sv.y * ht * 0.85);
      t.stroke();
    }
    // Sun through the leaves: soft holes.
    const r = makeRng(place.seed ^ 0x5a17);
    t.globalCompositeOperation = 'destination-out';
    for (const f of outlined ? [] : trees) {
      const ht = height(f) * 0.8;
      const cx = f.x + sv.x * ht;
      const cy = f.y + sv.y * ht;
      const R = f.r * 0.85;
      const n = Math.round(R * R * 7);
      for (let k = 0; k < n; k++) {
        const a = r() * Math.PI * 2;
        const d = R * Math.sqrt(r());
        const rr = 0.05 + Math.pow(r(), 2.2) * 0.32;
        t.globalAlpha = 0.55 + r() * 0.45;
        t.beginPath();
        t.ellipse(cx + Math.cos(a) * d, cy + Math.sin(a) * d, rr * (1 + Math.abs(sv.x) * 0.3), rr, Math.atan2(sv.y, sv.x), 0, Math.PI * 2);
        t.fill();
      }
    }
    // (the crowns' shadows are softer than the buildings')
    tc.setTransform(1, 0, 0, 1, 0, 0);
    tc.filter = `blur(${Math.max(0.5, (outlined ? 0.11 : 0.025) * lenF * px)}px)`;
    if (outlined) tc.globalAlpha = 0.66;
    tc.drawImage(crowns, 0, 0, W, H);
    tc.globalAlpha = 1;
    tc.filter = 'none';
    tc.setTransform(px, 0, 0, px, 0, 0);
    crowns.width = 0;
    any = true;
  }
  if (!any && !low.length) {
    tall.width = 0;
    return inside ? { ground: null, over: null, inside } : null;
  }

  const css = hour.shadow.color;
  const colourise = (c: HTMLCanvasElement, colour: string) => {
    const g = c.getContext('2d')!;
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = colour;
    g.fillRect(0, 0, W, H);
    g.restore();
  };
  const blurPx = (sq: number) => `blur(${Math.max(0.6, sq * px)}px)`;
  const encode = async (c: HTMLCanvasElement) => {
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', 0.9));
    return blob ? URL.createObjectURL(blob) : null;
  };
  const white = () => {
    const c = canvas(W, H);
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, W, H);
    return { c, g };
  };

  // ---- over the low things: the tall shadows where they stand ----
  let over: string | null = null;
  const sil = canvas(W, H);
  const sc = ctxOf(sil);
  for (const t of low) t.draw(sc, 0, 0);
  if ((low.length && any) || walls.length) {
    const o = canvas(W, H);
    const og = ctxOf(o);
    og.save();
    og.setTransform(1, 0, 0, 1, 0, 0);
    og.drawImage(tall, 0, 0);
    og.globalCompositeOperation = 'destination-in';
    og.drawImage(sil, 0, 0);
    og.restore();
    // (and up on a town's wall: the battlements' shadows on the walk behind them, not on the blocks themselves)
    if (walls.length) {
      const blocks = drawing.spots.filter(standsUp).map((s) => rect(s.x, s.y, s.w * 0.95, s.h * 0.95, s.a));
      og.save();
      og.beginPath();
      for (const f of walls) for (const q of rampartDeck(f)) poly(og, q);
      og.clip();
      og.beginPath();
      const far = { x: sv.x * BATTLEMENT_HEIGHT, y: sv.y * BATTLEMENT_HEIGHT };
      for (const q of blocks) poly(og, hull([...q, ...q.map((p) => ({ x: p.x + far.x, y: p.y + far.y }))]));
      og.fill();
      og.globalCompositeOperation = 'destination-out';
      og.beginPath();
      for (const q of blocks) poly(og, q);
      og.fill();
      og.restore();
    }
    colourise(o, css);
    const out = white();
    out.g.globalAlpha = hour.shadow.alpha * 0.9;
    out.g.globalCompositeOperation = 'multiply';
    out.g.drawImage(o, 0, 0);
    o.width = 0;
    over = await encode(out.c);
    out.c.width = 0;
  }

  // ---- the ground: tall and low shadows (one layer, so where two meet it isn't darker),
  // and the contact shadows at the foot of things ----
  for (const t of low) sweep(tc, t);
  tc.lineCap = 'round';
  for (const c of drawing.casters ?? []) for (const [x1, y1, x2, y2] of c.segs) wall(tc, [{ x: x1, y: y1 }, { x: x2, y: y2 }], c.w, c.h);
  for (const f of place.features) {
    if (f.t !== 'fence' || f.stone) continue;
    const bulk = FENCE_BULK[fenceLook(f) ?? 'rail'];
    wall(tc, f.pts, bulk.w, bulk.h);
  }
  for (const f of place.features) {
    if (f.t === 'rock') {
      tc.beginPath();
      poly(tc, hull([...f.poly, ...f.poly.map((q) => ({ x: q.x + sv.x * 0.7, y: q.y + sv.y * 0.7 }))]));
      tc.fill();
    }
  }
  colourise(tall, css);
  // (contact shadows: the outlines of the buildings, then of the things, softened)
  const DARK = 'rgb(20,16,12)';
  sc.clearRect(0, 0, w, h);
  sc.beginPath();
  for (const b of buildings) if (!b.ruined) for (const p of partsOf(b)) (p.round ? poly(sc, circlePts(p.x, p.y, p.w / 2)) : poly(sc, partShape(p)));
  sc.fill();
  colourise(sil, DARK);
  const out = white();
  out.g.globalCompositeOperation = 'multiply';
  // Out of doors: the lie of the land under it all (board/relief.ts), a deep soft shade round
  // the foot of the houses only (round small things it drowned them: a black cloud on a TV), and
  // softer edges to the longer shadows.
  const lie = tex && climate ? await reliefPicture(place, groundOf(place), climate, sunOf(hour), hour.name === 'night' ? 0.7 : 1) : null;
  if (lie) {
    out.g.imageSmoothingQuality = 'high';
    out.g.drawImage(lie, 0, 0, W, H);
    lie.width = 0;
    out.g.filter = blurPx(0.42);
    out.g.globalAlpha = 0.62;
    out.g.drawImage(sil, 0, 0);
  }
  out.g.filter = blurPx(0.09);
  out.g.globalAlpha = 0.55;
  out.g.drawImage(sil, 0, 0);
  // Small things: a thin dark line where they touch the ground, the lower the lighter.
  sc.clearRect(0, 0, w, h);
  for (const t of low) {
    sc.globalAlpha = 0.22 + 0.24 * Math.min(1, t.ht);
    t.draw(sc, 0, 0);
  }
  sc.globalAlpha = 1;
  colourise(sil, DARK);
  out.g.filter = blurPx(0.055);
  out.g.globalAlpha = 1;
  out.g.drawImage(sil, 0, 0);
  out.g.filter = blurPx((lie ? 0.1 : 0.045) * lenF);
  out.g.globalAlpha = hour.shadow.alpha;
  out.g.drawImage(tall, 0, 0);
  out.g.filter = 'none';
  sil.width = 0;
  tall.width = 0;
  const ground = await encode(out.c);
  out.c.width = 0;
  return { ground, over, inside };
}
