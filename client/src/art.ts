// The art from the packs, on this screen (see shared/art.ts and docs/ART.md).
//
// Once this device is in a game it asks the game for a pass, downloads the art index and the
// atlases at this device's graphics quality (Settings, or picked from the device), and waits until
// the pictures are decoded. Only then does the map switch from drawn shapes to pictures, in one
// go: the painted map is drawn again once, never half-loaded. Without art (no storage yet, a
// failed download) nothing changes.

import { useSyncExternalStore } from 'react';
import { ART_INDEX, ART_LEVELS, atlasAt, autoArtLevel, parseArtIndex, pickVariant, type ArtIndex, type ArtLevel, type ArtSprite } from '../../shared/art.ts';
import { getSettings } from './settings.ts';

export interface LoadedArt {
  index: ArtIndex;
  /** The atlases, as local object URLs, in index order. */
  urls: string[];
  /** The atlases, decoded (for the shadows of the hour, board/shadows.ts). */
  images: HTMLImageElement[];
  /** Their pixel sizes as downloaded. */
  sizes: { w: number; h: number }[];
  /** The level's scale: 1 for the sharpest atlases, less for lighter ones (sprite positions are for the sharpest). */
  k: number;
  /** Repeating pictures by texture key (shared/art.ts TEXTURES): a local URL and one tile's size in map units. */
  tex: Record<string, { url: string; w: number; h: number }>;
}

let art: LoadedArt | null = null;
let loading = false;
// Decoded pictures are kept, so the browser doesn't drop and decode them again.
const keep: HTMLImageElement[] = [];
const listeners = new Set<() => void>();

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** The art, once it is ready on this screen (null until then, and when there is none). */
export function useArt(): LoadedArt | null {
  return useSyncExternalStore(subscribe, () => art);
}

/**
 * For trying the art on this computer without the private storage: `?art=local` (remembered on
 * this device, `?art=off` to forget) asks for the files the local test server serves from
 * art-build/ (see vite.config.ts). On the real site there is no such server: nothing loads.
 */
function localArt(): boolean {
  try {
    const p = new URLSearchParams(location.search).get('art');
    if (p === 'local') localStorage.setItem('dnd.art', 'local');
    if (p === 'off') localStorage.removeItem('dnd.art');
    return localStorage.getItem('dnd.art') === 'local';
  } catch {
    return false;
  }
}

/** This device's graphics quality: the one chosen in Settings, or picked from the device. */
export function artLevel(mainScreen: boolean): ArtLevel {
  const chosen = getSettings().graphics;
  if (chosen !== 'auto') return chosen;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return autoArtLevel({ mainScreen, minSide: Math.min(screen.width, screen.height), dpr: window.devicePixelRatio || 1, memory });
}

/** Loads the art for this game (once per page; tried again on the next connection if it failed). */
export async function startArt(askTicket: () => Promise<{ ticket: string | null }>, code: string, level: ArtLevel) {
  if (art || loading) return;
  loading = true;
  try {
    const { ticket } = await askTicket();
    const local = localArt();
    if (!ticket && !local) return;
    const headers = { 'x-game': code, 'x-art-ticket': ticket ?? 'local' };
    const get = async (file: string) => {
      const res = await fetch(`/api/art/${encodeURIComponent(file)}`, { headers });
      if (!res.ok) throw new Error(`art ${res.status}`);
      return res;
    };
    const index = parseArtIndex(await (await get(ART_INDEX)).json());
    if (!index || !index.atlases.length) return;
    const texList = Object.entries(index.textures ?? {});
    const [blobs, texBlobs] = await Promise.all([
      Promise.all(index.atlases.map(async (a) => (await get(atlasAt(a, level))).blob())),
      Promise.all(texList.map(async ([, t]) => (await get(atlasAt(t.file, level))).blob())),
    ]);
    const urls = blobs.map((b) => URL.createObjectURL(b));
    const texUrls = texBlobs.map((b) => URL.createObjectURL(b));
    const images = await Promise.all(
      [...urls, ...texUrls].map(async (u) => {
        const img = new Image();
        img.src = u;
        await img.decode();
        return img;
      }),
    );
    keep.push(...images);
    const tex = Object.fromEntries(texList.map(([key, t], i) => [key, { url: texUrls[i], w: t.w, h: t.h }]));
    art = { index, urls, images: images.slice(0, urls.length), sizes: images.slice(0, urls.length).map((i) => ({ w: i.naturalWidth, h: i.naturalHeight })), k: ART_LEVELS[level].k, tex };
    listeners.forEach((fn) => fn());
  } catch {
    // No art this time: the drawn map stays.
  } finally {
    loading = false;
  }
}

/** The sprite number for the first of `keys` that has pictures, chosen the same way on every screen. */
export function spriteFor(a: LoadedArt, keys: string[], seed: number, salt: string, variant?: number, size?: { w: number; h: number }): number | null {
  for (const key of keys) {
    let list = a.index.things[key];
    if (!list?.length) continue;
    // Furniture: the pictures made for a box its shape (a 2 × 1 table, not a square one squashed), if any.
    if (size && list.length > 1) {
      const fit = list.filter((n) => sameShape(a.index.sprites[n], size.w, size.h));
      if (fit.length) list = fit;
    }
    // A variant set by the map (neighbours of a kind get different ones), taken modulo the pictures.
    if (variant !== undefined && Number.isInteger(variant)) return list[((variant % list.length) + list.length) % list.length];
    return list[pickVariant(list.length, seed, salt)];
  }
  return null;
}

/** Whether a picture was drawn for a space the shape of a w × h box. */
const sameShape = (sp: ArtSprite, w: number, h: number) => !!sp.fw && !!sp.fh && w > 0 && h > 0 && Math.abs(Math.log(sp.fw / sp.fh / (w / h))) < 0.3;

/**
 * Where a piece of furniture's picture goes in its box (w × h around its middle, before its
 * turn). Drawn for a space of the box's shape: at its own size, the space stretched to the box,
 * so a chair that fills half its square stays half a square. Otherwise (a long table's picture
 * with room round it): what's drawn, as big as fits in the box, in its middle. Never blown up
 * much past the picture's own size (things keep their true size against each other).
 */
export function pictureBox(sp: ArtSprite, w: number, h: number): { x: number; y: number; w: number; h: number } {
  if (!sp.u || !sp.w || !sp.h) return { x: -w / 2, y: -h / 2, w, h };
  if (sp.fw && sp.fh && Math.abs(Math.log(sp.fw / sp.fh / (w / h))) < 0.35) {
    // (never blown up: a 1 × 1 table in a 2 × 2 box stays a 1 × 1 table, in its middle)
    const up = Math.min(w / sp.fw, h / sp.fh) > 1.2;
    const sx = up ? 1 : w / sp.fw;
    const sy = up ? 1 : h / sp.fh;
    return { x: -(sp.cx / sp.u) * sx, y: -(sp.cy / sp.u) * sy, w: (sp.w / sp.u) * sx, h: (sp.h / sp.u) * sy };
  }
  const cw = sp.w / sp.u;
  const ch = sp.h / sp.u;
  const k = Math.min(w / cw, h / ch, 1.15);
  return { x: (-cw * k) / 2, y: (-ch * k) / 2, w: cw * k, h: ch * k };
}

export const hasArt = (a: LoadedArt | null, keys: string[]) => !!a && keys.some((k) => a.index.things[k]?.length);

export const spriteId = (n: number) => `art-${n}`;

