import { useEffect, useState, useSyncExternalStore } from 'react';
import { read, write } from './socket.ts';
import { isArtLevel, type ArtLevel } from '../../shared/art.ts';

// Settings for this device (chosen from the home menu: Settings).

export type DistanceUnit = 'ft' | 'm';
/** The look of the screens: Parchment (light, the default) or Candlelight (the same pages, dark). */
export type Look = 'parchment' | 'candlelight';
/** Where the controls sit during play: at the side when the screen is wide, at the bottom when it's tall. */
export type PanelSide = 'bottom' | 'right';

export interface Settings {
  unit: DistanceUnit;
  look: Look;
  /** Sound on this device (the Main Screen, or a player at home): places, music, dice. */
  sound: 'on' | 'off';
  /** The DM's device plays what the Main Screen plays too, and how loud here (0–1, times the game's volume). */
  dmSound: 'on' | 'off';
  dmVolume: number;
  /** Roll real dice and type in the results, or let the screen roll. */
  dice: 'screen' | 'real';
  /** How sharp the map art is on this device ('auto': picked from the device). */
  graphics: 'auto' | ArtLevel;
  /** The DM's own map: roofs drawn see-through (as before), or taken off to see inside plainly. */
  dmRoofs: 'on' | 'off';
  /** The effects of a fight: all of them, or calm (no flashes, no flicker). */
  effects: 'full' | 'calm';
  blood: 'on' | 'off';
  /** The place moves (wind, water, smoke, animals) or stands still. */
  living: 'on' | 'off';
}

const DEFAULTS: Settings = { unit: 'ft', look: 'parchment', sound: 'on', dmSound: 'off', dmVolume: 0.8, dice: 'screen', graphics: 'auto', dmRoofs: 'on', effects: 'full', blood: 'on', living: 'on' };
const listeners = new Set<() => void>();

let current: Settings = (() => {
  try {
    // (`panel` was where the controls sat: they now always find their own place)
    const { style, theme, styleChosen, panel, ...saved } = { ...DEFAULTS, ...JSON.parse(read('dnd.settings') ?? '{}') };
    if (saved.unit !== 'ft' && saved.unit !== 'm') saved.unit = 'ft'; // "hexes" is gone with the grid
    // The looks before Parchment and Candlelight: a dark one picked on purpose becomes Candlelight.
    if (saved.look !== 'parchment' && saved.look !== 'candlelight') saved.look = (style === 'fantasy' && styleChosen) || theme === 'dark' ? 'candlelight' : 'parchment';
    if (saved.graphics !== 'auto' && !isArtLevel(saved.graphics)) saved.graphics = 'auto';
    if (saved.sound !== 'on' && saved.sound !== 'off') saved.sound = 'on';
    if (saved.dmSound !== 'on') saved.dmSound = 'off';
    if (typeof saved.dmVolume !== 'number' || !(saved.dmVolume >= 0 && saved.dmVolume <= 1)) saved.dmVolume = DEFAULTS.dmVolume;
    if (saved.dmRoofs !== 'on' && saved.dmRoofs !== 'off') saved.dmRoofs = 'on';
    if (saved.effects !== 'calm') saved.effects = 'full';
    if (saved.blood !== 'off') saved.blood = 'on';
    if (saved.living !== 'off') saved.living = 'on';
    return saved;
  } catch {
    return DEFAULTS;
  }
})();

export function getSettings() {
  return current;
}

export function updateSettings(patch: Partial<Settings>) {
  current = { ...current, ...patch };
  write('dnd.settings', JSON.stringify(current));
  applyLook();
  listeners.forEach((fn) => fn());
}

export function useSettings(): Settings {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => current,
  );
}

export function applyLook() {
  const root = document.documentElement;
  if (current.look === 'candlelight') root.setAttribute('data-look', 'candlelight');
  else root.removeAttribute('data-look');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', current.look === 'candlelight' ? '#1c1209' : '#e3cfa4');
}

/** A rules distance (in feet, as 5e uses) shown in the chosen unit; 5 ft = 1.5 m as in the metric rules. */
export function formatDistance(feet: number, unit: DistanceUnit): string {
  if (unit === 'm') return `${+((feet / 5) * 1.5).toFixed(1)} m`;
  return `${feet} ft`;
}

/** A range as the rules write it ("60 feet", "Touch", "1 mile") in the chosen unit; words stay as they are. */
export function formatRange(range: string, unit: DistanceUnit): string {
  const m = /^(\d+) (?:feet|foot|ft)$/.exec(range.trim());
  return m ? formatDistance(Number(m[1]), unit) : range;
}

/** A physical size on the table (e.g. how long 5 ft is), metric or imperial to match the unit. */
export function formatLength(mm: number, unit: DistanceUnit): string {
  return unit === 'm' ? `${+mm.toFixed(1)} mm` : `${+(mm / 25.4).toFixed(2)} in`;
}

/** Where the controls go now: at the side when the screen is wide, at the bottom when it's tall. */
export function usePanelSide(): PanelSide {
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.innerWidth > window.innerHeight && window.innerWidth >= 700);
  useEffect(() => {
    const onResize = () => setWide(window.innerWidth > window.innerHeight && window.innerWidth >= 700);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return wide ? 'right' : 'bottom';
}

const HAND = '(max-width: 560px), (max-height: 500px) and (max-width: 950px)';

/** A phone, upright or sideways: the DM's fight shows one thing to do, the rest a tap away. */
export function useHandheld(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const mq = window.matchMedia(HAND);
      mq.addEventListener('change', changed);
      return () => mq.removeEventListener('change', changed);
    },
    () => window.matchMedia(HAND).matches,
  );
}

/** The Settings page, remembering the page it was opened from (a game) to go back to. */
export function settingsLink() {
  return `/settings?from=${encodeURIComponent(location.pathname + location.search)}`;
}

/** Where Settings' "Back" goes: the game it was opened from (only a page of this site), or null. */
export function settingsBack(): string | null {
  const from = new URLSearchParams(location.search).get('from');
  return from && from.startsWith('/') && !from.startsWith('//') && !from.startsWith('/settings') ? from : null;
}
