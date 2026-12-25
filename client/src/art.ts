// The art from the packs, on this screen (see shared/art.ts and docs/ART.md).
//
// Once this device is in a game it asks the game for a pass, downloads the art index and the
// atlases at this device's graphics quality (Settings, or picked from the device), and waits until
// the pictures are decoded. Only then does the map switch from drawn shapes to pictures, in one
// go: the painted map is drawn again once, never half-loaded. Without art (no storage yet, a
// failed download) nothing changes.

import { useSyncExternalStore } from 'react';
import { ART_INDEX, ART_LEVELS, atlasAt, autoArtLevel, parseArtIndex, type ArtIndex, type ArtLevel } from '../../shared/art.ts';
import { getSettings } from './settings.ts';

export { spriteFor, thingBox } from './map/pictures.ts';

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
/** Fetches one more file of the art, with this device's pass (once the art is in). */
let more: ((file: string) => Promise<Response>) | null = null;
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

/** Calls `fn` once, when the art has come in. */
export function whenArt(fn: () => void) {
  const stop = subscribe(() => {
    stop();
    fn();
  });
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
    more = get;
    listeners.forEach((fn) => fn());
  } catch {
    // No art this time: the drawn map stays.
  } finally {
    loading = false;
  }
}

/**
 * The pictures of the fight's effects, on a sheet of their own (scripts/art/effects.ts): asked for
 * when a fight starts. Sharp for the Main Screen and big screens, half size on phones. Null: this
 * screen has no art (or not yet), or art from before there was such a sheet.
 */
export function loadEffectSheet(): Promise<{ image: ImageBitmap; places: Record<string, [number, number, number, number]>; k: number }> | null {
  const fx = art?.index.fx;
  if (!fx || !more || !art) return null;
  const level: ArtLevel = art.k >= 1 ? 'ultra' : 'medium';
  return more(atlasAt(fx.file, level))
    .then((r) => r.blob())
    // (unpacked beside the page: as a plain picture the page unpacks it once more, in the middle of a fight)
    .then((blob) => createImageBitmap(blob))
    .then((image) => ({ image, places: fx.at, k: image.width / fx.w }));
}

export const hasArt = (a: LoadedArt | null, keys: string[]) => !!a && keys.some((k) => a.index.things[k]?.length);

export const spriteId = (n: number) => `art-${n}`;

