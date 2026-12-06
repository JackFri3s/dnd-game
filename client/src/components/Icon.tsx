// Small line icons for the game's buttons, drawn in the text colour (gold in the Fantasy look).
// They are decoration: the button's words (or its aria-label) say what it does.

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
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6 M12 2v3 M12 19v3 M2 12h3 M19 12h3 M4.9 4.9l2.1 2.1 M17 17l2.1 2.1 M4.9 19.1L7 17 M17 7l2.1-2.1',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={PATHS[name]} fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
