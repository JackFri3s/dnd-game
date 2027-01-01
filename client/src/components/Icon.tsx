// Small line icons for the game's buttons, drawn in the text colour. The only icons in the app:
// no emojis or symbol characters (CLAUDE.md). They are decoration: the button's words (or its
// aria-label) say what it does.

const PATHS = {
  sheet: 'M7 3h8l4 4v14H7z M15 3v4h4 M10 11h6 M10 14h6 M10 17h4',
  bag: 'M9 6c0-2 1.3-3 3-3s3 1 3 3 M6 8h12l1 12H5z M9.5 11v1.5 M14.5 11v1.5',
  scroll: 'M7 4h11a2 2 0 0 1 0 4h-1v10a2 2 0 0 1-2 2H6a2 2 0 0 1 0-4h1z M7 16V4 M10 9h4 M10 12h4',
  letter: 'M4 6h16v12H4z M4 7l8 6 8-6',
  menu: 'M4 7h16 M4 12h16 M4 17h16',
  flame: 'M12 3c1 3 5 5 5 10a5 5 0 0 1-10 0c0-3 2-4 2-6 1 1 2 2 2 4 1-2 1-5 1-8z',
  target: 'M12 4a8 8 0 1 0 0 16 8 8 0 1 0 0-16 M12 1v5 M12 18v5 M1 12h5 M18 12h5 M12 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 1 0 0-3',
  screen: 'M3 5h18v12H3z M8 21h8 M12 17v4',
  undo: 'M9 5L4 10l5 5 M4 10h10a5 5 0 0 1 0 10h-3',
  curtain: 'M3 4h18 M5 4c0 6 1 11 4 16 M19 4c0 6-1 11-4 16 M5 4c2 4 4 6 7 6s5-2 7-6',
  follow: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6',
  pointer: 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18 M12 8a4 4 0 1 0 0 8 4 4 0 1 0 0-8',
  swords: 'M4 4l10 10 M4 4h3l9 9 M14 14l-2 2 M16 12l2-2 M15 15l4 4 M20 4L10 14 M20 4h-3l-4 4 M10 14l2 2 M8 12l-2-2 M9 15l-4 4',
  plus: 'M12 5v14 M5 12h14',
  castle: 'M4 20V9h3V6h2v3h2V6h2v3h2V6h2v3h3v11z M10 20v-5h4v5',
  book: 'M4 5c3-1 6-1 8 1v14c-2-2-5-2-8-1z M20 5c-3-1-6-1-8 1v14c2-2 5-2 8-1z',
  people: 'M9 11a3 3 0 1 0 0-6 3 3 0 1 0 0 6 M3 20c0-4 3-6 6-6s6 2 6 6 M16 11a2.5 2.5 0 1 0 0-5 M17 14c2.5 0 4 2 4 5',
  bookmark: 'M6 3h12v18l-6-4-6 4z',
  chevronRight: 'M9 5l7 7-7 7',
  chevronLeft: 'M15 5l-7 7 7 7',
  chevronDown: 'M5 9l7 7 7-7',
  chevronUp: 'M5 15l7-7 7 7',
  close: 'M6 6l12 12 M18 6L6 18',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18 M12 11v6 M12 7.6v.2',
  pencil: 'M4 20l4-1L19 8l-3-3L5 16z M14 7l3 3',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 1 0 0-8 M12 2v2 M12 20v2 M2 12h2 M20 12h2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z',
  dice: 'M5 5h14v14H5z M9 9h.01 M15 9h.01 M12 12h.01 M9 15h.01 M15 15h.01',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 1 0 0-13 M15.5 15.5L20 20',
  coins: 'M9 5c3.3 0 6 1.1 6 2.5S12.3 10 9 10 3 8.9 3 7.5 5.7 5 9 5z M3 7.5v4C3 12.9 5.7 14 9 14s6-1.1 6-2.5v-4 M3 11.5v4C3 16.9 5.7 18 9 18c1.2 0 2.3-.1 3.2-.4 M15 13c3.3 0 6 1.1 6 2.5S18.3 18 15 18s-6-1.1-6-2.5 M21 15.5v3c0 1.4-2.7 2.5-6 2.5s-6-1.1-6-2.5v-3',
  eyeOff: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6 M4 4l16 16',
  star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
  sparkle: 'M12 3c.8 4.5 2.5 6.2 7 7-4.5.8-6.2 2.5-7 7-.8-4.5-2.5-6.2-7-7 4.5-.8 6.2-2.5 7-7z',
  rotate: 'M20 12a8 8 0 1 1-2.3-5.7 M20 4v4h-4',
  drop: 'M12 3.5c3.6 4.6 5.5 7.6 5.5 10.6a5.5 5.5 0 0 1-11 0c0-3 1.9-6 5.5-10.6z',
  warning: 'M12 3l10 18H2z M12 10v5 M12 18v.01',
  cart: 'M3 4h2l2.5 11h10l2-8H6.2 M9 19.5v.01 M17 19.5v.01',
  image: 'M4 5h16v14H4z M4 16l5-5 4 4 3-3 4 4 M15 8.5v.01',
  play: 'M8 5l11 7-11 7z',
  pause: 'M8 5v14 M16 5v14',
  next: 'M6 5l9 7-9 7z M18 5v14',
  speaker: 'M4 9h4l5-4v14l-5-4H4z M16.5 9l4.5 6 M21 9l-4.5 6',
  speakerOn: 'M4 9h4l5-4v14l-5-4H4z M16 9a4 4 0 0 1 0 6 M18.5 6.5a7.5 7.5 0 0 1 0 11',
  share: 'M12 15V3 M8 7l4-4 4 4 M8 10H5v11h14V10h-3',
  offline: 'M3 3l18 18 M5 12.5a10 10 0 0 1 5-2.8 M14.5 9.8a10 10 0 0 1 4.5 2.7 M8.5 16a5 5 0 0 1 5-1.2 M2 8.8a15 15 0 0 1 4.6-2.9 M10.5 5a15 15 0 0 1 11.5 3.8 M12 19.5v.01',
  check: 'M5 12.5l4.5 4.5L19 7',
  clock: 'M12 4a8 8 0 1 0 0 16 8 8 0 1 0 0-16 M12 8v4.5l3 2',
  arrowRight: 'M4 12h15 M13 6l6 6-6 6',
  swap: 'M4 8h14 M14 4l4 4-4 4 M20 16H6 M10 12l-4 4 4 4',
  house: 'M4 11l8-7 8 7 M6 9.5V20h12V9.5',
  up: 'M12 5l8 13H4z',
  down: 'M12 19L4 6h16z',
  phone: 'M7 2.5h10v19H7z M11 18.5h2',
  crown: 'M3.5 8l4.5 4 4-7 4 7 4.5-4-2 11h-13z',
  feather: 'M20 4c-7 0-12 4-13 11l-1 5 M7 15c4 0 8-2 10-6 M10 11h6',
  door: 'M6 21V4h12v17 M3 21h18 M14.5 12.5v.01',
  stairs: 'M4 20h4v-4h4v-4h4V8h4 M4 20V8',
  route: 'M6 19a2 2 0 1 0 0-4 2 2 0 1 0 0 4 M18 9a2 2 0 1 0 0-4 2 2 0 1 0 0 4 M8 17h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7',
  paw: 'M12 13c-3 0-5 3-5 5 0 1.5 1.5 2 2.5 2s1.5-.5 2.5-.5 1.5.5 2.5.5 2.5-.5 2.5-2c0-2-2-5-5-5z M6 9.5a1.5 2 0 1 0 0 .1 M10 6a1.5 2 0 1 0 0 .1 M14 6a1.5 2 0 1 0 0 .1 M18 9.5a1.5 2 0 1 0 0 .1',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6 M12 2v3 M12 19v3 M2 12h3 M19 12h3 M4.9 4.9l2.1 2.1 M17 17l2.1 2.1 M4.9 19.1L7 17 M17 7l2.1-2.1',
} as const;

export type IconName = keyof typeof PATHS;

/** An icon's path data (24 × 24), for drawing it elsewhere (the map's PixiJS layers). */
export const iconPath = (name: IconName): string => PATHS[name];

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The same icons on the map (SVG, map units): centred on 0, `size` across, coloured by its CSS class. */
export function MapIcon({ name, size, className }: { name: IconName; size: number; className?: string }) {
  return <path className={className} d={PATHS[name]} transform={`translate(${-size / 2} ${-size / 2}) scale(${size / 24})`} />;
}

