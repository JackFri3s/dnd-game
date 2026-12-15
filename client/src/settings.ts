import { useEffect, useState, useSyncExternalStore } from 'react';
import { read, write } from './socket.ts';
import { isArtLevel, type ArtLevel } from '../../shared/art.ts';

// Settings for this device (chosen from the home menu: Settings).

export type DistanceUnit = 'ft' | 'm';
/** The look of the screens: Parchment (light, the default) or Candlelight (the same pages, dark). */
export type Look = 'parchment' | 'candlelight';
/** Where the controls sit during play, around the map ('top' is from before: it means bottom now). */
export type PanelSide = 'auto' | 'bottom' | 'right' | 'top' | 'left';

export interface Settings {
  unit: DistanceUnit;
  look: Look;
  panel: PanelSide;
  /** Roll real dice and type in the results, or let the screen roll. */
  dice: 'screen' | 'real';
  /** How sharp the map art is on this device ('auto': picked from the device). */
  graphics: 'auto' | ArtLevel;
}

const DEFAULTS: Settings = { unit: 'ft', look: 'parchment', panel: 'auto', dice: 'screen', graphics: 'auto' };
const listeners = new Set<() => void>();

let current: Settings = (() => {
  try {
    const { style, theme, styleChosen, ...saved } = { ...DEFAULTS, ...JSON.parse(read('dnd.settings') ?? '{}') };
    if (saved.unit !== 'ft' && saved.unit !== 'm') saved.unit = 'ft'; // "hexes" is gone with the grid
    // The looks before Parchment and Candlelight: a dark one picked on purpose becomes Candlelight.
    if (saved.look !== 'parchment' && saved.look !== 'candlelight') saved.look = (style === 'fantasy' && styleChosen) || theme === 'dark' ? 'candlelight' : 'parchment';
    if (saved.graphics !== 'auto' && !isArtLevel(saved.graphics)) saved.graphics = 'auto';
    if (saved.panel === 'top') saved.panel = 'bottom'; // the top of the screen is for your character now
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

/** The panel side to use now: "auto" means at the side when the screen is wide, at the bottom when tall. */
export function usePanelSide(): Exclude<PanelSide, 'auto'> {
  const { panel } = useSettings();
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.innerWidth > window.innerHeight && window.innerWidth >= 700);
  useEffect(() => {
    const onResize = () => setWide(window.innerWidth > window.innerHeight && window.innerWidth >= 700);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return panel === 'auto' ? (wide ? 'right' : 'bottom') : panel === 'top' ? 'bottom' : panel;
}

const NEXT_SIDE: Record<Exclude<PanelSide, 'auto'>, Exclude<PanelSide, 'auto'>> = { bottom: 'right', right: 'left', top: 'right', left: 'bottom' };

/** A small button that moves the controls to the next side of the map. */
export function nextPanelSide(current: Exclude<PanelSide, 'auto'>) {
  updateSettings({ panel: NEXT_SIDE[current] });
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
