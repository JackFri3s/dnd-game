// What kind of power a spell is made of, and its light: the edge of its area, and the glow of
// those it strikes.

const COLOURS = {
  fire: { edge: 0xffa24a, hot: 0xffe9a6, glow: 0xff7a24 },
  cold: { edge: 0x5cc4ff, hot: 0xd8f4ff, glow: 0x18a4ff },
  storm: { edge: 0xffe45c, hot: 0xfffbe0, glow: 0xf5c518 },
  poison: { edge: 0x8fe05a, hot: 0xe6ffc8, glow: 0x5fc52e },
  dark: { edge: 0xa06be0, hot: 0xe2c8ff, glow: 0x9a4dff },
  light: { edge: 0xffe9a0, hot: 0xffffff, glow: 0xffd860 },
  magic: { edge: 0xb08cff, hot: 0xeee4ff, glow: 0xa77bff },
};
export type Element = keyof typeof COLOURS;
export const elementColours = (e: Element) => COLOURS[e];
/** Your own side in an area: blue-white, whatever the spell (and a warning mark, so it isn't told by colour alone). */
export const OWN_SIDE = 0xa9d4ff;

/** The element of a damage type ("8d6 Fire") or, for want of one, of a spell's name. */
export function elementOf(words: string): Element {
  const n = words.toLowerCase();
  if (/fire|flame|burn|scorch|inferno|meteor|heat|ember|incendiary/.test(n)) return 'fire';
  if (/cold|ice|frost|freez|sleet|snow|chill/.test(n)) return 'cold';
  if (/lightning|thunder|shock|storm|wave/.test(n)) return 'storm';
  if (/poison|stinking|cloud|acid|insect|plague/.test(n)) return 'poison';
  if (/necrotic|blight|death|darkness|hunger|shadow|fear/.test(n)) return 'dark';
  if (/radiant|sacred|holy|sun|moon|daylight|spirit|guardian|bless|heal|faerie/.test(n)) return 'light';
  return 'magic';
}
