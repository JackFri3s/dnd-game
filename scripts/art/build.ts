// Builds the game's art from the packs: the pictures named in scripts/art/mapping.json are
// resized to the game's scale, cut to what is drawn, and packed into a few WebP atlases, each in
// four graphics levels (ultra, high, medium, low; see ART_LEVELS), plus the index (ART_INDEX in shared/art.ts).
// Output goes to art-build/art/ (git-ignored): this is what gets uploaded to private storage.
//
//   node --experimental-strip-types scripts/art/build.ts
//
// Needs the indexer's art-build/pack-index.json (it knows where the packs are) and the mapping.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { ART_CREDIT, ART_INDEX, ART_LEVELS, atlasAt, type ArtIndex, type ArtLevel, type ArtSprite, type ArtTexture } from '../../shared/art.ts';
import { BUILD_DIR, PACK_INDEX, type PackIndex } from './index.ts';
import { MAPPING_FILE, type MappedTexture, type MappedThing, type Mapping } from './match.ts';
import { PACK_PPS, packShelves, type PackFile } from './pack.ts';

/** Pixels per 5 ft square at the sharpest level ('ultra'); the other levels are scaled down from it. */
export const PPU = Number(process.env.ART_PPU) || 160;
/** No picture bigger than this (huge dragons are drawn less sharp instead). */
const MAX_SIDE = Math.round((768 * PPU) / 80);
const ATLAS = PPU > 80 ? 4096 : 2048;
/** Space around each picture, so neighbours never bleed in when drawn smaller (even: halves cleanly). */
const PAD = 8;
/** The most each graphics level may download (atlases and textures together). */
const MB = 1024 * 1024;
export const BUDGET: Record<ArtLevel, number> = { ultra: 25 * MB, high: 15.5 * MB, medium: 8.5 * MB, low: 3.5 * MB };
/** WebP quality per level (lighter levels a little lower). */
export const QUALITY: Record<ArtLevel, number> = { ultra: 88, high: 85, medium: 86, low: 82 };
const LEVELS = Object.keys(ART_LEVELS) as ArtLevel[];

export const OUT_DIR = process.env.ART_OUT || join(BUILD_DIR, 'art');

/**
 * Every picture gets the same gentle lift as a bright midday (a little brighter, more colour, a
 * touch more contrast): the packs' own bright, clear colours, as in the approved look. The light
 * of the hour is laid over them in the game (client/src/board/light.ts).
 */
export const GRADE = { brightness: 1.1, saturation: 1.12 };
export const CONTRAST = 1.06;
export const CONTRAST_OFFSET = -128 * (CONTRAST - 1);

/**
 * Then calmer, as the references: things a little, plants more and warmer (less blue); trees and
 * bushes lighter than the grass, so they stand out of it. Creatures
 * and people keep their full colours, so they stand out on the map.
 */
export const CALM = { thing: { saturation: 0.82, gain: [0.9, 0.9, 0.9] }, plant: { saturation: 0.85, gain: [0.874, 0.806, 0.605] }, tree: { saturation: 0.85, gain: [1.16, 1.06, 0.78] } };
const PLANTS = new Set(['tuft', 'grass', 'fern', 'leaves', 'crop', 'reeds', 'agave']);
const TREES = new Set(['tree', 'tree-small', 'tree-pine', 'bush']);
type Look = keyof typeof CALM | null;
const lookOf = (key: string, f: PackFile): Look => (f.pack === 'tokens' ? null : PLANTS.has(key) ? 'plant' : TREES.has(key) ? 'tree' : 'thing');

interface Picture {
  ref: string;
  data: Buffer; // raw RGBA
  w: number;
  h: number;
  sprite: Omit<ArtSprite, 'a' | 'x' | 'y'>;
}

/** Up to a multiple of 4, so every level's atlas scales to whole pixels. */
const four = (v: number) => Math.ceil(v / 4) * 4;

/** Pixels per square in a pack file (tokens may be drawn bigger than their space: Scale200…). */
function filePps(f: PackFile): number {
  if (!f.squares || !f.px.w) return PACK_PPS[f.pack];
  return f.px.w / (f.squares.w * (f.pack === 'tokens' && !/\d+x\d+/.test(f.name) ? (f.scale ?? 1) : 1));
}

/** Loads, turns, resizes and trims one pack file. */
async function loadPicture(root: string, f: PackFile, thing: MappedThing, look: Look): Promise<Picture | null> {
  const turn = ((thing.turn ?? 0) % 4 + 4) % 4;
  const pps = filePps(f);
  let k = (PPU / pps) * (thing.scale ?? 1);
  const longest = Math.max(f.px.w, f.px.h) * k;
  if (longest > MAX_SIDE * 1.6) k *= (MAX_SIDE * 1.6) / longest; // trimmed later; this keeps decoding sane
  const w = Math.max(1, Math.round(f.px.w * k));
  const h = Math.max(1, Math.round(f.px.h * k));
  let img = sharp(join(root, f.path)).ensureAlpha().resize(w, h, { kernel: 'lanczos3' });
  if (thing.tone) img = img.modulate({ brightness: thing.tone.brightness ?? 1, saturation: thing.tone.saturation ?? 1 });
  img = sharp(await img.png().toBuffer()).modulate(GRADE).linear([CONTRAST, CONTRAST, CONTRAST, 1], [CONTRAST_OFFSET, CONTRAST_OFFSET, CONTRAST_OFFSET, 0]);
  if (look) img = sharp(await img.png().toBuffer()).modulate({ saturation: CALM[look].saturation }).linear([...CALM[look].gain, 1], [0, 0, 0, 0]);
  if (turn) img = sharp(await img.png().toBuffer()).rotate(turn * 90);
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  // Cut away the empty (transparent) edges.
  let x0 = info.width;
  let y0 = info.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < info.height; y++)
    for (let x = 0; x < info.width; x++)
      if (data[(y * info.width + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return null;
  let cw = x1 - x0 + 1;
  let ch = y1 - y0 + 1;
  let u = pps * k;
  let cut = sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).extract({ left: x0, top: y0, width: cw, height: ch });
  // Very big creatures: smaller, so they fit in an atlas.
  let shrink = 1;
  if (Math.max(cw, ch) > MAX_SIDE) {
    shrink = MAX_SIDE / Math.max(cw, ch);
    cut = sharp(await cut.png().toBuffer()).resize(Math.round(cw * shrink), Math.round(ch * shrink));
  }
  const out = await cut.raw().toBuffer({ resolveWithObject: true });
  cw = out.info.width;
  ch = out.info.height;
  u *= shrink;
  // The space's size and middle (tokens are centred on their creature; objects fill their space).
  const sq = f.squares ?? { w: f.px.w / pps, h: f.px.h / pps };
  const [fw, fh] = turn % 2 ? [sq.h, sq.w] : [sq.w, sq.h];
  const cx = (info.width / 2 - x0) * shrink;
  const cy = (info.height / 2 - y0) * shrink;
  return { ref: `${f.pack}:${f.path}`, data: out.data, w: cw, h: ch, sprite: { w: cw, h: ch, u: round2(u), fw, fh, cx: round2(cx), cy: round2(cy) } };
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** Of a map object's candidates, the ones shaped most like it is placed in the game. */
function closestShapes(pics: Picture[], thing: MappedThing): Picture[] {
  if (thing.perSize && thing.keep) {
    // (the first `keep` of each size, in the mapping's order)
    const seen = new Map<string, number>();
    return pics.filter((p) => {
      const k = `${p.sprite.fw}x${p.sprite.fh}`;
      seen.set(k, (seen.get(k) ?? 0) + 1);
      return seen.get(k)! <= thing.keep!;
    });
  }
  if (!thing.aspect || !thing.keep) return pics;
  const off = (p: Picture) => Math.abs(Math.log(p.w / p.h / thing.aspect!));
  const ranked = pics.map((p, i) => ({ p, i })).sort((a, b) => off(a.p) - off(b.p) || a.i - b.i);
  return ranked.slice(0, thing.keep).sort((a, b) => a.i - b.i).map((r) => r.p);
}

/** The rows of a raw RGBA picture that are solid. */
function drawnRange(data: Buffer, w: number, h: number): [number, number] {
  let lo = -1;
  let hi = -1;
  const n = h;
  const m = w;
  for (let i = 0; i < n; i++) {
    let count = 0;
    for (let j = 0; j < m; j++) if (data[(i * w + j) * 4 + 3] > 200) count++;
    // A row counts when most of it is solid (a path's ragged ends don't).
    if (count > m * 0.6) {
      if (lo < 0) lo = i;
      hi = i;
    }
  }
  return [lo, hi];
}

/**
 * One repeating picture, in both sizes. Tiles are resized as a 3 × 3 block and cut from the
 * middle, so they still join seamlessly; strips keep their middle rows only (no outline), resized
 * three in a row.
 */
export async function loadTexture(root: string, f: PackFile, t: MappedTexture, overs: string[] = []): Promise<{ files: Record<ArtLevel, Buffer>; tex: Omit<ArtTexture, 'file'> }> {
  const turn = ((t.turn ?? 0) % 4 + 4) % 4;
  let img = sharp(join(root, f.path)).ensureAlpha();
  // (worn-in overlays first, stretched to the tile: scratches and chips in the boards)
  if (overs.length) {
    const meta = await img.metadata();
    const layers = await Promise.all(overs.map((o) => sharp(o).resize(meta.width, meta.height, { fit: 'fill' }).png().toBuffer()));
    img = sharp(await img.composite(layers.map((input) => ({ input }))).png().toBuffer());
  }
  if (turn) img = sharp(await img.png().toBuffer()).rotate(turn * 90);
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  // Cut to the solid part: roofs have a ragged eave at the bottom, strips are thin.
  let [y0, y1] = drawnRange(data, info.width, info.height);
  if (y0 < 0) throw new Error('nothing solid in it');
  if (t.kind === 'strip' && !t.whole) {
    // A strip: its middle (the outline is drawn by the map itself, so walls join cleanly).
    const inset = Math.round((y1 - y0 + 1) * 0.2);
    y0 += inset;
    y1 -= inset;
  }
  // Paths and textures repeat across their whole width.
  const x0 = 0;
  const x1 = info.width - 1;
  const cw = x1 - x0 + 1;
  const ch = y1 - y0 + 1;
  const cut = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .extract({ left: x0, top: y0, width: cw, height: ch })
    .flatten({ background: { r: 40, g: 30, b: 22 } })
    .raw()
    .toBuffer();
  // Its size in units: tiles by width, strips by height.
  const k = t.kind === 'tile' ? t.units / cw : t.units / ch;
  const uw = cw * k;
  const uh = ch * k;
  const make = async (ppu: number, quality: number) => {
    const w = Math.max(4, Math.round(uw * ppu));
    const h = Math.max(4, Math.round(uh * ppu));
    const rep = t.kind === 'tile' ? 3 : 1;
    const block = sharp({ create: { width: cw * 3, height: ch * rep, channels: 3, background: '#000' } }).composite(
      Array.from({ length: 3 * rep }, (_, i) => ({ input: cut, raw: { width: cw, height: ch, channels: 3 as const }, left: (i % 3) * cw, top: Math.floor(i / 3) * ch })),
    );
    let out = sharp(await block.png().toBuffer()).resize(w * 3, h * rep, { kernel: 'lanczos3', fit: 'fill' });
    out = sharp(await out.png().toBuffer()).extract({ left: w, top: rep === 3 ? h : 0, width: w, height: h });
    if (t.tone) {
      const { brightness = 1, saturation = 1, hue = 0, gamma, contrast } = t.tone;
      out = sharp(await out.png().toBuffer()).modulate({ brightness, saturation, hue });
      if (gamma) out = out.gamma(gamma);
      // (contrast round the middle grey: darker joints, lighter stones)
      if (contrast) out = sharp(await out.png().toBuffer()).linear(contrast, 128 * (1 - contrast));
    }
    if (t.middle) {
      // (every pixel moved by the same step from the middle colour, by its mean light)
      const { channels } = await sharp(cut, { raw: { width: cw, height: ch, channels: 3 } }).stats();
      const { rgb, contrast } = t.middle;
      const k = (contrast * (rgb[0] + rgb[1] + rgb[2])) / channels.reduce((s, c) => s + c.mean, 0);
      return sharp(await out.png().toBuffer()).removeAlpha().linear([k, k, k], rgb.map((v, i) => v - channels[i].mean * k)).webp({ quality, effort: 5 }).toBuffer();
    }
    out = sharp(await out.png().toBuffer()).removeAlpha().modulate(GRADE).linear([CONTRAST, CONTRAST, CONTRAST], [CONTRAST_OFFSET, CONTRAST_OFFSET, CONTRAST_OFFSET]);
    return out.webp({ quality, effort: 5 }).toBuffer();
  };
  const files = {} as Record<ArtLevel, Buffer>;
  for (const level of LEVELS) files[level] = await make(PPU * ART_LEVELS[level].k * (t.scale ?? 1), QUALITY[level]);
  return { files, tex: { w: round2(uw), h: round2(uh) } };
}

export async function buildArt(mapping: Mapping, packs: PackIndex): Promise<{ index: ArtIndex; files: { name: string; bytes: number }[] }> {
  const byRef = new Map(packs.files.map((f) => [`${f.pack}:${f.path}`, f]));
  const loaded = new Map<string, Picture | null>();
  const things: Record<string, Picture[]> = {};
  for (const key of Object.keys(mapping.things).sort()) {
    const thing = mapping.things[key];
    const pics: Picture[] = [];
    for (const ref of thing.files) {
      const f = byRef.get(ref);
      const root = f && packs.roots[f.pack];
      if (!f || !root) continue;
      const look = lookOf(key, f);
      // The same file turned differently is a different picture.
      const id = `${ref}@${thing.turn ?? 0}@${JSON.stringify(thing.tone ?? {})}@${look}`;
      if (!loaded.has(id)) loaded.set(id, await loadPicture(root, f, thing, look).catch((e) => (console.warn(`Skipped ${ref}: ${e.message}`), null)));
      const pic = loaded.get(id);
      if (pic) pics.push(pic);
    }
    const kept = thing.as === 'object' ? closestShapes(pics, thing) : pics;
    if (kept.length) things[key] = kept;
  }
  // Each picture once, in a stable order.
  const unique = [...new Set(Object.values(things).flat())];
  const spots = packShelves(unique, ATLAS, PAD);
  const atlasCount = Math.max(0, ...spots.map((s) => s.a)) + 1;
  const sprites: ArtSprite[] = unique.map((p, i) => ({ a: spots[i].a, x: spots[i].x, y: spots[i].y, ...p.sprite }));
  const number = new Map(unique.map((p, i) => [p, i]));

  rmSync(OUT_DIR, { recursive: true, force: true });
  mkdirSync(OUT_DIR, { recursive: true });
  const atlases: string[] = [];
  const files: { name: string; bytes: number }[] = [];
  for (let a = 0; a < atlasCount; a++) {
    const members = unique.map((p, i) => ({ p, s: spots[i] })).filter((m) => m.s.a === a);
    const height = four(Math.max(...members.map((m) => m.s.y + m.p.h)) + PAD);
    const canvas = sharp({ create: { width: ATLAS, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(
      members.map((m) => ({ input: m.p.data, raw: { width: m.p.w, height: m.p.h, channels: 4 as const }, left: m.s.x, top: m.s.y })),
    );
    const png = await canvas.png().toBuffer();
    const made = {} as Record<ArtLevel, Buffer>;
    // (the levels side by side: this is the slow part)
    await Promise.all(
      LEVELS.map(async (level) => {
        const { k } = ART_LEVELS[level];
        const img = k === 1 ? sharp(png) : sharp(png).resize(Math.round(ATLAS * k), Math.round(height * k), { kernel: 'lanczos3' });
        made[level] = await img.webp({ quality: QUALITY[level], alphaQuality: 90, effort: 5 }).toBuffer();
      }),
    );
    // Named by content: a new build gets new names, so screens can keep old ones cached for good.
    const name = `atlas-${a}-${createHash('sha256').update(made.ultra).digest('hex').slice(0, 10)}.webp`;
    for (const level of LEVELS) {
      writeFileSync(join(OUT_DIR, atlasAt(name, level)), made[level]);
      files.push({ name: atlasAt(name, level), bytes: made[level].length });
    }
    atlases.push(name);
  }
  // Textures: a small file each (two sizes), named by content like the atlases.
  const textures: Record<string, ArtTexture> = {};
  for (const key of Object.keys(mapping.textures ?? {}).sort()) {
    const t = mapping.textures![key];
    const f = byRef.get(t.file);
    const root = f && packs.roots[f.pack];
    if (!f || !root) continue;
    try {
      const overs = (t.over ?? []).flatMap((r) => {
        const o = byRef.get(r);
        const or = o && packs.roots[o.pack];
        return o && or ? [join(or, o.path)] : [];
      });
      const made = await loadTexture(root, f, t, overs);
      const name = `tex-${key.replace(/[^a-z]+/g, '-')}-${createHash('sha256').update(made.files.ultra).digest('hex').slice(0, 10)}.webp`;
      for (const level of LEVELS) {
        writeFileSync(join(OUT_DIR, atlasAt(name, level)), made.files[level]);
        files.push({ name: atlasAt(name, level), bytes: made.files[level].length });
      }
      textures[key] = { file: name, ...made.tex };
    } catch (e) {
      console.warn(`Skipped texture ${key}: ${(e as Error).message}`);
    }
  }
  const index: ArtIndex = {
    version: 1,
    credit: ART_CREDIT,
    ppu: PPU,
    atlases,
    sprites,
    things: Object.fromEntries(Object.entries(things).map(([k, pics]) => [k, pics.map((p) => number.get(p)!)])),
    textures,
  };
  const json = JSON.stringify(index);
  writeFileSync(join(OUT_DIR, ART_INDEX), json);
  files.push({ name: ART_INDEX, bytes: json.length });
  return { index, files };
}

const mb = (b: number) => `${(b / 1024 / 1024).toFixed(2)} MB`;

// Run from the command line.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const packs = JSON.parse(readFileSync(PACK_INDEX, 'utf8')) as PackIndex;
  const mapping = JSON.parse(readFileSync(MAPPING_FILE, 'utf8')) as Mapping;
  const started = Date.now();
  const { index, files } = await buildArt(mapping, packs);
  const levelOf = (name: string): ArtLevel => LEVELS.find((l) => ART_LEVELS[l].suffix && name.endsWith(`${ART_LEVELS[l].suffix}.webp`)) ?? 'ultra';
  const bytes = Object.fromEntries(LEVELS.map((l) => [l, files.filter((f) => f.name.endsWith('.webp') && levelOf(f.name) === l).reduce((s, f) => s + f.bytes, 0)])) as Record<ArtLevel, number>;
  console.log(`${index.sprites.length} pictures for ${Object.keys(index.things).length} things in ${index.atlases.length} atlases, ${Object.keys(index.textures ?? {}).length} textures (${((Date.now() - started) / 1000).toFixed(0)} s)`);
  for (const f of readdirSync(OUT_DIR).sort()) console.log(`  ${f.padEnd(34)} ${mb(statSync(join(OUT_DIR, f)).size)}`);
  for (const l of LEVELS) console.log(`${l.padEnd(7)} (${PPU * ART_LEVELS[l].k} px a square): ${mb(bytes[l])} of a ${mb(BUDGET[l])} budget`);
  if (LEVELS.some((l) => bytes[l] > BUDGET[l])) {
    console.error('Over budget: keep fewer variants in scripts/art/match.ts.');
    process.exitCode = 1;
  }
}
