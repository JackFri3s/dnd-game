// Reading the Forgotten Adventures packs: what a file is, from its folder and name.
// The packs themselves never go into the repository (see docs/ART.md); these helpers only
// look at names and image headers.

import { closeSync, openSync, readSync } from 'node:fs';
import { SIZE_SQUARES } from '../../shared/art.ts';

/** One picture in a pack, as listed by the indexer. */
export interface PackFile {
  /** Which pack: the mapmaking assets or the tokens. */
  pack: 'core' | 'tokens';
  /** Path inside the pack's folder, with forward slashes. */
  path: string;
  /** The folders it sits in, e.g. "Woodlands/!Wilderness/Flora/Trees". */
  category: string;
  /** The file name without its extension. */
  name: string;
  /** The space it covers in 5 ft squares, when known (from the name, else from the pixels). */
  squares: { w: number; h: number } | null;
  /** Tokens: the creature's size word in the name (Tiny … Gargantuan). */
  size?: string;
  /** Tokens: how much bigger than the creature's space the picture is (Scale200 = 2). */
  scale?: number;
  /** Pixel size of the file. */
  px: { w: number; h: number };
}


/** Pixels per square in the packs: map assets are made at 200, tokens at 400. */
export const PACK_PPS = { core: 200, tokens: 400 } as const;

/** The words of a name, lower case ("Tree_Green_A1_6x6" → tree, green, a1, 6x6). */
export function nameWords(name: string): string[] {
  return name
    .replace(/^!+/, '')
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}

/**
 * What a file's name says about it: squares ("_6x6"), a creature size word and a token scale.
 * `px` is used when the name gives no squares.
 */
export function describe(pack: PackFile['pack'], path: string, px: { w: number; h: number }): PackFile {
  const parts = path.split('/');
  const file = parts.pop()!;
  const name = file.replace(/\.[a-z0-9]+$/i, '');
  const category = parts.join('/');
  const out: PackFile = { pack, path, category, name, squares: null, px };
  const dims = name.match(/(?:^|_)(\d{1,2})x(\d{1,2})(?=_|$)/);
  const size = name.match(/(?:^|_)(Tiny|Small|Medium|Large|Huge|Gargantuan)(?=_|$)/i);
  const scale = name.match(/(?:^|_)Scale(\d{2,3})(?=_|$)/i);
  if (size) out.size = size[1][0].toUpperCase() + size[1].slice(1).toLowerCase();
  if (scale) out.scale = Number(scale[1]) / 100;
  if (dims) {
    out.squares = { w: Number(dims[1]), h: Number(dims[2]) };
  } else if (pack === 'tokens') {
    // A token covers its creature's space, times its scale (long weapons and wings stick out).
    const s = SIZE_SQUARES[out.size ?? 'Medium'] ?? 1;
    out.squares = { w: s, h: s };
  } else if (px.w > 0) {
    out.squares = { w: round1(px.w / PACK_PPS.core), h: round1(px.h / PACK_PPS.core) };
  }
  return out;
}

const round1 = (v: number) => Math.round(v * 10) / 10;

/** Width and height of a WebP, PNG or JPEG file, from its first bytes (no decoding). */
export function imageSize(file: string): { w: number; h: number } {
  const fd = openSync(file, 'r');
  try {
    // WebP and PNG say it in the first bytes; a JPEG may have other data first.
    for (const bytes of [4096, 256 * 1024]) {
      const head = Buffer.alloc(bytes);
      const n = readSync(fd, head, 0, head.length, 0);
      const size = headerSize(head.subarray(0, n));
      if (size.w || n < bytes) return size;
    }
    return { w: 0, h: 0 };
  } finally {
    closeSync(fd);
  }
}

/** The pixel size written in an image file's header (0 × 0 if it can't be read). */
export function headerSize(b: Buffer): { w: number; h: number } {
  // WebP: RIFF....WEBP then a VP8X, VP8L or VP8 chunk.
  if (b.length >= 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = b.toString('ascii', 12, 16);
    if (chunk === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
    if (chunk === 'VP8L') {
      const bits = b.readUInt32LE(21);
      return { w: 1 + (bits & 0x3fff), h: 1 + ((bits >> 14) & 0x3fff) };
    }
    if (chunk === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
  }
  // PNG: the IHDR chunk comes first.
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  // JPEG: walk the markers to the frame header (SOF0…SOF15, not DHT/JPG/DAC).
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = b[i + 1];
      const length = b.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
      }
      i += 2 + length;
    }
  }
  return { w: 0, h: 0 };
}

/**
 * Places rectangles on shelves in square atlases of `size` (tallest first, then by order given),
 * `pad` pixels apart, at even positions. Returns the atlas and position of each, in input order.
 */
export function packShelves(sizes: { w: number; h: number }[], size: number, pad: number): { a: number; x: number; y: number }[] {
  const order = sizes.map((s, i) => i).sort((i, j) => sizes[j].h - sizes[i].h || sizes[j].w - sizes[i].w || i - j);
  const out: { a: number; x: number; y: number }[] = new Array(sizes.length);
  let a = 0;
  let x = pad;
  let y = pad;
  let shelf = 0;
  for (const i of order) {
    const w = sizes[i].w + (sizes[i].w % 2);
    const h = sizes[i].h + (sizes[i].h % 2);
    if (w + pad * 2 > size || h + pad * 2 > size) throw new Error(`A picture of ${w}×${h} does not fit in a ${size} atlas.`);
    if (x + w + pad > size) {
      x = pad;
      y += shelf + pad;
      shelf = 0;
    }
    if (y + h + pad > size) {
      a++;
      x = pad;
      y = pad;
      shelf = 0;
    }
    out[i] = { a, x, y };
    x += w + pad;
    shelf = Math.max(shelf, h);
  }
  return out;
}
