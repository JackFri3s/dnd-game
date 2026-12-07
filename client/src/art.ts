// The art from the packs, on this screen (see shared/art.ts and docs/ART.md).
//
// Once this device is in a game it asks the game for a pass, downloads the art index and the
// atlases (sharp ones for the Main Screen and big screens, light ones for phones), and waits until
// the pictures are decoded. Only then does the map switch from drawn shapes to pictures, in one
// go: the painted map is drawn again once, never half-loaded. Without art (no storage yet, a
// failed download) nothing changes.

import { useSyncExternalStore } from 'react';
import { lightAtlas, parseArtIndex, pickVariant, type ArtIndex, type ArtSprite } from '../../shared/art.ts';

export interface LoadedArt {
  index: ArtIndex;
  /** The atlases, as local object URLs, in index order. */
  urls: string[];
  /** Their pixel sizes as downloaded. */
  sizes: { w: number; h: number }[];
  /** 1 with the sharp atlases, 0.5 with the light ones (sprite positions are for the sharp ones). */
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

/** Big screens get the sharp pictures; phones the light ones. */
export const wantsSharp = (mainScreen: boolean) => mainScreen || Math.min(screen.width, screen.height) >= 700;

/** Loads the art for this game (once per page; tried again on the next connection if it failed). */
export async function startArt(askTicket: () => Promise<{ ticket: string | null }>, code: string, sharp: boolean) {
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
    const index = parseArtIndex(await (await get('index.json')).json());
    if (!index || !index.atlases.length) return;
    const texList = Object.entries(index.textures ?? {});
    const [blobs, texBlobs] = await Promise.all([
      Promise.all(index.atlases.map(async (a) => (await get(sharp ? a : lightAtlas(a))).blob())),
      Promise.all(texList.map(async ([, t]) => (await get(sharp ? t.file : lightAtlas(t.file))).blob())),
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
    art = { index, urls, sizes: images.slice(0, urls.length).map((i) => ({ w: i.naturalWidth, h: i.naturalHeight })), k: sharp ? 1 : 0.5, tex };
    listeners.forEach((fn) => fn());
  } catch {
    // No art this time: the drawn map stays.
  } finally {
    loading = false;
  }
}

/** The sprite number for the first of `keys` that has pictures, chosen the same way on every screen. */
export function spriteFor(a: LoadedArt, keys: string[], seed: number, salt: string): number | null {
  for (const key of keys) {
    const list = a.index.things[key];
    if (list?.length) return list[pickVariant(list.length, seed, salt)];
  }
  return null;
}

export const hasArt = (a: LoadedArt | null, keys: string[]) => !!a && keys.some((k) => a.index.things[k]?.length);

export const spriteId = (n: number) => `art-${n}`;

/** One sprite's size in map units at its natural scale (a token's picture with its weapons). */
export const spriteUnits = (s: ArtSprite) => ({ w: s.w / s.u, h: s.h / s.u });
