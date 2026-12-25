// The art from the packs, on this screen (see shared/art.ts and docs/ART.md).
//
// Once this device is in a game it asks the game for a pass, downloads the art index and the
// atlases at this device's graphics quality (Settings, or picked from the device), and waits until
// the pictures are decoded. Only then does the map switch from drawn shapes to pictures, in one
// go: the painted map is drawn again once, never half-loaded. Without art (no storage yet, a
// failed download) nothing changes. Pictures too big for this device (a TV's browser has little
// memory) make way for lighter ones, a level at a time, and the device remembers what fits.

import { useSyncExternalStore } from 'react';
import { ART_INDEX, ART_LEVELS, atlasAt, autoArtLevel, isArtLevel, isTvBrowser, lighterLevel, parseArtIndex, type ArtIndex, type ArtLevel } from '../../shared/art.ts';
import { reportError } from './errors.ts';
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
  level: ArtLevel;
  /** How many times lighter pictures took the place of too heavy ones on this page. */
  swaps: number;
  /** Repeating pictures by texture key (shared/art.ts TEXTURES): a local URL and one tile's size in map units. */
  tex: Record<string, { url: string; w: number; h: number }>;
  /** Every decoded picture, kept so the browser doesn't drop and decode them again. */
  kept: HTMLImageElement[];
}

let art: LoadedArt | null = null;
/** Fetches one more file of the art, with this device's pass (once the art is in). */
let more: ((file: string) => Promise<Response>) | null = null;
let loading = false;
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
  const level = autoArtLevel({ mainScreen, minSide: Math.min(screen.width, screen.height), dpr: window.devicePixelRatio || 1, memory, tv: isTvBrowser(navigator.userAgent) });
  const most = remembered(FITS);
  return most && ART_LEVELS[most].k < ART_LEVELS[level].k ? most : level;
}

/** The sharpest level that fits this device, once a sharper one didn't. */
const FITS = 'dnd.artFits';
/** The level being unpacked now: still there at the next visit, the browser gave up on the page. */
const TRYING = 'dnd.artTrying';

function remembered(key: string): ArtLevel | null {
  try {
    const v = localStorage.getItem(key);
    return isArtLevel(v) ? v : null;
  } catch {
    return null;
  }
}
function remember(key: string, level: ArtLevel | null) {
  try {
    if (level) localStorage.setItem(key, level);
    else localStorage.removeItem(key);
  } catch {
    // (a private window: then it finds out again next time)
  }
}

/** Forgets what didn't fit: somebody chose the map's detail in Settings. */
export const forgetArtFit = () => remember(FITS, null);

/** The pictures of a level don't fit in this device's memory. */
class TooHeavy extends Error {}

/** Writes down that a level is too heavy, and gives the next lighter one (null: there is none). */
function tooHeavy(level: ArtLevel, why: string): ArtLevel | null {
  reportError(new Error(`Map pictures too heavy for this device: ${level} (${why})`));
  const next = lighterLevel(level);
  if (next) remember(FITS, next);
  return next;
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
    more = get;
    // (the browser gave up on the page the last time it unpacked this level)
    const gaveUp = remembered(TRYING);
    const from = gaveUp && ART_LEVELS[level].k >= ART_LEVELS[gaveUp].k ? tooHeavy(gaveUp, 'the page was closed') : level;
    remember(TRYING, null);
    await loadLevel(index, from ?? 'low', 0);
  } catch {
    // No art this time: the drawn map stays.
  } finally {
    loading = false;
  }
}

/** Loads the pictures at `level`, or at the first lighter one that fits, and puts them on the map. */
async function loadLevel(index: ArtIndex, level: ArtLevel, swaps: number) {
  for (let l: ArtLevel | null = level; l; ) {
    try {
      const next = await unpack(index, l, swaps);
      const old = art;
      art = next;
      listeners.forEach((fn) => fn());
      if (old) for (const u of [...old.urls, ...Object.values(old.tex).map((t) => t.url)]) URL.revokeObjectURL(u);
      return;
    } catch (e) {
      if (!(e instanceof TooHeavy)) throw e;
      l = tooHeavy(l, e.message);
    }
  }
}

async function unpack(index: ArtIndex, level: ArtLevel, swaps: number): Promise<LoadedArt> {
  const get = more!;
  const texList = Object.entries(index.textures ?? {});
  const files = [...index.atlases, ...texList.map(([, t]) => t.file)];
  const blobs = await Promise.all(files.map(async (f) => (await get(atlasAt(f, level))).blob()));
  const all = blobs.map((b) => URL.createObjectURL(b));
  remember(TRYING, level);
  addEventListener('pagehide', done);
  try {
    const images = await Promise.all(
      all.map(async (u) => {
        const img = new Image();
        img.src = u;
        await img.decode();
        return img;
      }),
    );
    // (the map's painter unpacks them as well: only after that is it sure)
    setTimeout(done, 20000);
    const n = index.atlases.length;
    const tex = Object.fromEntries(texList.map(([key, t], i) => [key, { url: all[n + i], w: t.w, h: t.h }]));
    return { index, urls: all.slice(0, n), images: images.slice(0, n), sizes: images.slice(0, n).map((i) => ({ w: i.naturalWidth, h: i.naturalHeight })), k: ART_LEVELS[level].k, level, swaps, tex, kept: images };
  } catch (e) {
    done();
    for (const u of all) URL.revokeObjectURL(u);
    throw new TooHeavy(String((e as Error)?.message ?? e));
  }
}

function done() {
  removeEventListener('pagehide', done);
  remember(TRYING, null);
}

/** The map's painter couldn't unpack these pictures (local addresses): lighter ones take their place. */
export async function artLost(lost: string[]) {
  const now = art;
  if (!now || loading || !lost.some((u) => now.urls.includes(u) || Object.values(now.tex).some((t) => t.url === u))) return;
  const next = tooHeavy(now.level, 'the painter');
  if (!next) return;
  loading = true;
  try {
    await loadLevel(now.index, next, now.swaps + 1);
  } catch {
    // (no connection: what there is stays)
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

