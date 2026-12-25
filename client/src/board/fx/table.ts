// What a blow, a shot or a spell looks like: from the server's word of it (Strike) to one of the
// scenes the effects know (weapons.ts, spells.ts). Only choosing and timing here, no drawing, so
// it can be checked without a screen. Nothing is ever without an effect: what isn't named here
// falls back to its damage type, and that to plain magic.

import type { Strike } from '../../../../shared/protocol.ts';

export const POWERS = ['fire', 'cold', 'lightning', 'thunder', 'acid', 'poison', 'necrotic', 'radiant', 'force', 'psychic', 'nature', 'arcane'] as const;
/** What magic is made of: its colours, and what it throws about. */
export type Power = (typeof POWERS)[number];

/** Distances in the effects are in sixtieths of a square, as in the approved films. */
export const UNIT = 60;

interface Swing {
  act: 'swing';
  /** The weapon's picture and its length (SIZES). */
  tool: string;
  len: number;
  /** Drawn back, the cut itself (seconds), how far round it goes, how hard it lands. */
  wind: number;
  cut: number;
  arc: number;
  force: number;
  /** It breaks rather than cuts: dust and stars, less blood. */
  blunt?: boolean;
  /** Of light, in the air by itself (Spiritual Weapon). */
  conjured?: boolean;
}
interface Thrust {
  act: 'thrust';
  tool: string;
  len: number;
  wind: number;
  force: number;
}
export type Shot = 'arrow' | 'bolt' | 'bullet' | 'stone' | 'needle' | 'web';
interface Shoot {
  act: 'shoot';
  tool: string;
  len: number;
  /** How long it is drawn (seconds). */
  draw: number;
  shot: Shot;
}
interface Throw {
  act: 'throw';
  tool: string;
  len: number;
  spin: boolean;
  /** It stays in whoever it hits. */
  sticks: boolean;
}
export interface Beast {
  act: 'bite' | 'claw' | 'slam' | 'gore' | 'sting' | 'lash' | 'touch';
  force: number;
}
type Form =
  /** Flies there (a bolt), is there at once (a ray), or homes in (Magic Missile's darts). */
  | 'bolt' | 'ray' | 'darts'
  /** By hand, from above, or welling up where the target stands. */
  | 'grasp' | 'strike' | 'well' | 'mind'
  /** A whole area. */
  | 'burst'
  | 'heal' | 'raise' | 'bless' | 'curse' | 'ward' | 'counter' | 'vanish' | 'summon' | 'light' | 'cast';
export interface Spell {
  act: 'spell';
  form: Form;
  power: Power;
  /** Areas with a look of their own. */
  look?: 'fireball' | 'web' | 'vines' | 'tentacles' | 'fog' | 'dark' | 'grease' | 'hail' | 'blades' | 'still' | 'swarm' | 'spirits';
}
export type Move = (Swing | Thrust | Shoot | Throw | Beast | Spell) & { /** A flaming sword, a poisoned bite. */ power?: Power };

/**
 * How long everything one can hold is, as a share of the body height of the one who holds it (an
 * ogre's club is an ogre's). True proportions with a little on top, as the drawn figures are stocky:
 * a dagger is a forearm, a sword an arm, two-handed weapons at most a body, only weapons with
 * reach longer. What makes them easy to see is their trail, their light and the dust, not their size.
 */
export const SIZES = {
  dagger: 0.36, dart: 0.24, sickle: 0.4, hammer: 0.42, handaxe: 0.46, club: 0.5, pistol: 0.36,
  shortsword: 0.55, scimitar: 0.58, mace: 0.58, morningstar: 0.62, warpick: 0.62, warhammer: 0.66, battleaxe: 0.68, flail: 0.68, longsword: 0.72, rapier: 0.72, blowgun: 0.6,
  greatclub: 0.75, greataxe: 0.95, maul: 0.95, greatsword: 1, staff: 1, spear: 1, trident: 0.95, javelin: 0.8,
  glaive: 1.2, halberd: 1.2, lance: 1.2, pike: 1.3,
  shortbow: 0.7, longbow: 0.9, handbow: 0.36, crossbow: 0.6, crossbow2: 0.68, sling: 0.34, musket: 0.8,
  arrow: 0.5, bolt: 0.34, needle: 0.2, stone: 0.12, bullet: 0.1, web: 0.55, boulder: 0.5,
} as const;
type Tool = keyof typeof SIZES;
/** How long that is on the map, for somebody `r` across from the middle: a body lies a little longer than its square is wide. */
export const lengthOf = (share: number, r: number) => share * r * 2.4;

const swing = (tool: Tool, wind: number, arc: number, force: number, more: Partial<Swing> = {}): Swing => ({ act: 'swing', tool, len: SIZES[tool], wind, cut: 0.09 + force * 0.03, arc, force, ...more });
const thrust = (tool: Tool, wind: number, force: number): Thrust => ({ act: 'thrust', tool, len: SIZES[tool], wind, force });
const shoot = (tool: Tool, draw: number, shot: Shot): Shoot => ({ act: 'shoot', tool, len: SIZES[tool], draw, shot });
const cast = (tool: Tool, spin: boolean, sticks: boolean): Throw => ({ act: 'throw', tool, len: SIZES[tool], spin, sticks });
const beast = (act: Beast['act'], force = 1): Beast => ({ act, force });

/** Every weapon of the rules, in the hand. */
const HELD: Record<string, Move> = {
  longsword: swing('longsword', 0.24, 2.6, 1),
  shortsword: swing('shortsword', 0.17, 2.1, 0.8),
  greatsword: swing('greatsword', 0.34, 3, 1.4),
  scimitar: swing('scimitar', 0.18, 2.3, 0.8),
  sickle: swing('sickle', 0.17, 2.2, 0.7),
  rapier: thrust('rapier', 0.18, 0.9),
  battleaxe: swing('battleaxe', 0.3, 2.7, 1.2),
  greataxe: swing('greataxe', 0.36, 2.9, 1.5),
  handaxe: swing('handaxe', 0.2, 2.3, 0.85),
  club: swing('club', 0.22, 2.2, 0.9, { blunt: true }),
  greatclub: swing('greatclub', 0.36, 2.6, 1.4, { blunt: true }),
  'light-hammer': swing('hammer', 0.2, 2.1, 0.85, { blunt: true }),
  warhammer: swing('warhammer', 0.32, 2.5, 1.3, { blunt: true }),
  maul: swing('maul', 0.4, 2.7, 1.6, { blunt: true }),
  'war-pick': swing('warpick', 0.27, 2.3, 1.1),
  mace: swing('mace', 0.26, 2.4, 1.1, { blunt: true }),
  morningstar: swing('morningstar', 0.26, 2.4, 1.1, { blunt: true }),
  quarterstaff: swing('staff', 0.2, 2.6, 0.9, { blunt: true }),
  flail: swing('flail', 0.3, 3.2, 1.1, { blunt: true }),
  spear: thrust('spear', 0.22, 1),
  glaive: swing('glaive', 0.32, 2.5, 1.3),
  halberd: swing('halberd', 0.34, 2.5, 1.4),
  pike: thrust('pike', 0.28, 1.2),
  lance: thrust('lance', 0.3, 1.4),
  trident: thrust('trident', 0.24, 1),
  javelin: thrust('javelin', 0.2, 0.9),
  dagger: thrust('dagger', 0.13, 0.7),
  dart: { ...thrust('dagger', 0.12, 0.5), len: SIZES.dart },
  whip: beast('lash', 0.7),
  shortbow: shoot('shortbow', 0.42, 'arrow'),
  longbow: shoot('longbow', 0.5, 'arrow'),
  'light-crossbow': shoot('crossbow', 0.34, 'bolt'),
  'heavy-crossbow': shoot('crossbow2', 0.42, 'bolt'),
  'hand-crossbow': shoot('handbow', 0.26, 'bolt'),
  blowgun: { ...shoot('staff', 0.34, 'needle'), len: SIZES.blowgun },
  sling: shoot('sling', 0.44, 'stone'),
  musket: shoot('musket', 0.42, 'bullet'),
  pistol: shoot('pistol', 0.32, 'bullet'),
};
/** The ones that leave the hand, when they are used from afar. */
const THROWN: Record<string, Move> = {
  dagger: cast('dagger', true, true),
  dart: { ...cast('dagger', false, true), len: SIZES.dart },
  handaxe: cast('handaxe', true, true),
  'light-hammer': cast('hammer', true, false),
  javelin: cast('javelin', false, true),
  spear: cast('spear', false, true),
  trident: cast('trident', false, true),
  club: cast('club', true, false),
};

/** Monsters' attacks go by their names. The first that fits. */
const NAMED: [RegExp, Move][] = [
  [/\bbites?\b|\bbeaks?\b|smother|attach|proboscis|snake hair|\bbeard\b/i, beast('bite')],
  [/claw|rend|talon|scratch|rake|shred|slash|pincer|gouge|bladed arm|swipe|grasping|\bgrab\b/i, beast('claw')],
  [/gore|horn|tusk|\bram\b|charge|hooves|hoof|foreleg/i, beast('gore', 1.3)],
  [/sting|spike\b|stinger/i, beast('sting', 0.8)],
  [/tentacle|tendril|\btail\b|\bwhip\b|lash|vine|\bchain\b|constrict|pseudopod|tongue/i, beast('lash')],
  [/hammer throw/i, cast('hammer', true, false)],
  [/harpoon/i, cast('javelin', false, true)],
  [/rock|boulder|lob\b|launch/i, cast('boulder', true, false)],
  [/hand crossbow/i, HELD['hand-crossbow']],
  [/heavy crossbow/i, HELD['heavy-crossbow']],
  [/crossbow/i, HELD['light-crossbow']],
  [/shortbow/i, HELD.shortbow],
  [/bow\b/i, HELD.longbow],
  [/war ?pick/i, HELD['war-pick']],
  [/warhammer|hammer/i, HELD.warhammer],
  [/maul/i, HELD.maul],
  [/greatclub|tree club|stone club|cudgel/i, HELD.greatclub],
  [/great ?sword/i, HELD.greatsword],
  [/short ?sword/i, HELD.shortsword],
  [/needle sword/i, HELD.rapier],
  [/sword|blade|\bmoon\b/i, HELD.longsword],
  [/great ?axe/i, HELD.greataxe],
  [/battle ?axe|\baxe\b/i, HELD.battleaxe],
  [/fork/i, HELD.trident],
  [/staff/i, HELD.quarterstaff],
  [/slam|fist|crush|punch|kick|unarmed|smash|stomp|trample|buffet/i, beast('slam', 1.2)],
  [/touch|drain|burn\b|shock\b|slime|grave strike/i, beast('touch')],
  ...Object.entries(HELD).map(([key, move]): [RegExp, Move] => [new RegExp(`\\b${key.replace('-', '[- ]')}\\b`, 'i'), move]),
];

/** The power of a damage type, or of the words of a spell. Null for plain blows (and for no word at all). */
export function powerOf(words: string | undefined): Power | null {
  const n = (words ?? '').toLowerCase();
  return WORDS.find(([re]) => re.test(n))?.[1] ?? null;
}
/** Whole words (a charm does no harm, a tsunami has no sun in it), the first that fits. */
const WORDS: [RegExp, Power][] = [
  [/\b(fire\w*|fiery|flam\w+|burn\w*|scorch\w*|inferno|meteors?|embers?|incendiary|searing|heat)\b/, 'fire'],
  [/\b(cold|frost\w*|freez\w+|sleet|snow\w*|ice|icy|winter)\b/, 'cold'],
  [/\b(lightning|shock\w*|electric\w*)\b/, 'lightning'],
  [/\b(thunder\w*|shatter\w*|sonic|storm)\b/, 'thunder'],
  [/\b(acid|vitriol\w*|slime)\b/, 'acid'],
  [/\b(poison\w*|stinking|cloudkill|sickness|venom\w*|contagion)\b/, 'poison'],
  [/\b(necrotic|blight|death|wither\w*|vampir\w+|harm|undead|negative)\b/, 'necrotic'],
  [/\b(radiant|sacred|holy|divine|sun\w*|moon\w*|dawn|heal\w*|cure|starry|celestial|bless\w*)\b/, 'radiant'],
  [/\b(psychic|mind|dream|phantas\w+|dissonant|mockery|weird|confus\w+|fear)\b/, 'psychic'],
  [/\b(force|missiles?|eldritch|disintegrate)\b/, 'force'],
  [/\b(thorns?|vines?|entangle|plants?|bark\w*|nature|insect|goodberry)\b/, 'nature'],
];
/** Spells whose name doesn't say what they are made of (those of Enchantment are of the mind). */
const MADE_OF: Record<string, Power> = Object.fromEntries(
  (
    [
      ['psychic', 'animal-friendship charm-person charm-monster command compulsion dominate-beast dominate-monster dominate-person enthrall hideous-laughter hold-monster hold-person irresistible-dance mass-suggestion modify-memory power-word-stun suggestion befuddlement antipathy-sympathy slow telepathic-bond detect-thoughts'],
      ['radiant', 'guiding-bolt shining-smite hallow greater-restoration lesser-restoration regenerate beacon-of-hope aura-of-life guidance daylight death-ward dispel-evil-and-good remove-curse true-seeing color-spray prismatic-spray prismatic-wall'],
      ['necrotic', 'false-life power-word-kill astral-projection blindness-deafness magic-jar speak-with-dead'],
      ['cold', 'tsunami control-water create-or-destroy-water water-breathing water-walk wall-of-ice'],
      ['nature', 'druidcraft animal-messenger animal-shapes speak-with-animals gust-of-wind wind-wall wind-walk flesh-to-stone move-earth stone-shape wall-of-stone meld-into-stone shillelagh awaken'],
      ['fire', 'hellish-rebuke'],
      ['arcane', 'faerie-fire detect-poison-and-disease'],
      ['force', 'protection-from-poison telekinesis floating-disk'],
    ] as [Power, string][]
  ).flatMap(([power, names]) => names.split(' ').map((n) => [n, power])),
);
const PHYSICAL = /slashing|piercing|bludgeoning/i;

const spell = (form: Form, power: Power, look?: Spell['look']): Spell => ({ act: 'spell', form, power, ...(look ? { look } : {}) });

/** Spells with a look of their own, by index. */
const SPELLS: Record<string, Move> = {
  'magic-missile': spell('darts', 'force'),
  'eldritch-blast': spell('ray', 'force'),
  'ray-of-frost': spell('ray', 'cold'),
  'ray-of-sickness': spell('ray', 'poison'),
  'ray-of-enfeeblement': spell('ray', 'necrotic'),
  disintegrate: spell('ray', 'acid'),
  'scorching-ray': spell('bolt', 'fire'),
  'chain-lightning': spell('ray', 'lightning'),
  'witch-bolt': spell('ray', 'lightning'),
  'shocking-grasp': spell('grasp', 'lightning'),
  'chill-touch': spell('grasp', 'necrotic'),
  'vampiric-touch': spell('grasp', 'necrotic'),
  'inflict-wounds': spell('grasp', 'necrotic'),
  'spiritual-weapon': swing('longsword', 0.24, 2.6, 1, { conjured: true }),
  'arcane-sword': swing('greatsword', 0.28, 2.8, 1.2, { conjured: true }),
  'flame-blade': { ...swing('scimitar', 0.2, 2.4, 0.9, { conjured: true }), power: 'fire' },
  'arcane-hand': { ...beast('slam', 1.5), power: 'force' },
  'sacred-flame': spell('strike', 'radiant'),
  'flame-strike': spell('burst', 'radiant', 'fireball'),
  'call-lightning': spell('strike', 'lightning'),
  'guardian-of-faith': spell('strike', 'radiant'),
  'divine-smite': spell('strike', 'radiant'),
  fireball: spell('burst', 'fire', 'fireball'),
  'delayed-blast-fireball': spell('burst', 'fire', 'fireball'),
  'meteor-swarm': spell('burst', 'fire', 'fireball'),
  web: spell('burst', 'arcane', 'web'),
  entangle: spell('burst', 'nature', 'vines'),
  'spike-growth': spell('burst', 'nature', 'vines'),
  'plant-growth': spell('burst', 'nature', 'vines'),
  'wall-of-thorns': spell('burst', 'nature', 'vines'),
  'ensnaring-strike': spell('well', 'nature', 'vines'),
  'black-tentacles': spell('burst', 'necrotic', 'tentacles'),
  'fog-cloud': spell('burst', 'cold', 'fog'),
  'stinking-cloud': spell('burst', 'poison', 'fog'),
  cloudkill: spell('burst', 'poison', 'fog'),
  'incendiary-cloud': spell('burst', 'fire', 'fog'),
  darkness: spell('burst', 'necrotic', 'dark'),
  silence: spell('burst', 'psychic', 'still'),
  'zone-of-truth': spell('burst', 'radiant', 'still'),
  'calm-emotions': spell('burst', 'radiant', 'still'),
  'hypnotic-pattern': spell('burst', 'psychic', 'still'),
  sleep: spell('burst', 'psychic', 'still'),
  grease: spell('burst', 'nature', 'grease'),
  'ice-storm': spell('burst', 'cold', 'hail'),
  'sleet-storm': spell('burst', 'cold', 'hail'),
  'insect-plague': spell('burst', 'nature', 'swarm'),
  'spirit-guardians': spell('burst', 'radiant', 'spirits'),
  'conjure-woodland-beings': spell('burst', 'nature', 'spirits'),
  'conjure-minor-elementals': spell('burst', 'fire', 'spirits'),
  'blade-barrier': spell('burst', 'force', 'blades'),
  earthquake: spell('burst', 'thunder'),
  'mass-cure-wounds': spell('heal', 'radiant'),
  shield: spell('ward', 'force'),
  counterspell: spell('counter', 'arcane'),
};
const among = (names: string) => new Set(names.split(' '));
const WARDS = among('mage-armor shield-of-faith sanctuary stoneskin barkskin globe-of-invulnerability protection-from-energy protection-from-evil-and-good protection-from-poison resistance warding-bond fire-shield death-ward mind-blank resilient-sphere antilife-shell tiny-hut forcecage wall-of-force magic-circle');
const CURSES = among('bane hex hunters-mark bestow-curse slow confusion eyebite contagion fear geas');
const VANISHES = among('misty-step dimension-door teleport invisibility greater-invisibility blink etherealness gaseous-form word-of-recall transport-via-plants tree-stride plane-shift teleportation-circle maze banishment mislead');
const SUMMONS = among('find-familiar find-steed phantom-steed animate-dead create-undead animate-objects conjure-animals conjure-celestial conjure-elemental conjure-fey giant-insect summon-dragon unseen-servant faithful-hound planar-ally gate mage-hand arcane-eye');
const LIGHTS = among('light daylight dancing-lights continual-flame');
const RAISES = among('revivify raise-dead resurrection true-resurrection reincarnate spare-the-dying');

/** The same spells by their names, for those who only know the name (a monster's, the DM's own). */
const indexOf = (name: string) => name.toLowerCase().replace(/[’']/g, '').replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');

/** What `s` looks like. */
export function moveOf(s: Pick<Strike, 'how' | 'with' | 'weapon' | 'spell' | 'damageType' | 'areaId' | 'healed' | 'result'>): Move {
  const key = s.spell ?? indexOf(s.with);
  const typed = powerOf(s.damageType);
  if (s.how === 'heal' || s.healed !== undefined) return spell('heal', 'radiant');
  if (s.how === 'cast' || s.how === 'spell') {
    const own = SPELLS[key];
    // (a spell that comes in several kinds, as Chromatic Orb and a dragon's breath, says which)
    if (own) return own.act === 'spell' && own.form !== 'burst' && typed && own.power !== 'acid' ? { ...own, power: typed } : own;
    const power = typed ?? MADE_OF[key] ?? powerOf(key);
    if (s.areaId) return spell('burst', power ?? 'arcane');
    if (RAISES.has(key)) return spell('raise', 'radiant');
    if (WARDS.has(key)) return spell('ward', power ?? 'force');
    if (CURSES.has(key)) return spell('curse', power ?? 'necrotic');
    if (VANISHES.has(key)) return spell('vanish', 'arcane');
    if (SUMMONS.has(key)) return spell('summon', power ?? 'arcane');
    if (LIGHTS.has(key)) return spell('light', 'radiant');
    if (s.how === 'cast') return spell(s.result === 'info' ? 'bless' : 'cast', power ?? 'arcane');
    if (s.result === 'hit' || s.result === 'miss' || s.result === 'crit') return spell('bolt', power ?? (PHYSICAL.test(s.damageType ?? '') ? 'nature' : 'arcane'));
    // (what only takes hold of a mind closes in on it; what hurts it travels there)
    return power === 'psychic' && !MADE_OF[key] ? spell('mind', power) : power && power !== 'psychic' ? spell('well', power) : spell('curse', 'psychic');
  }
  if (s.how === 'trap') return typed ? spell('well', typed) : beast('sting');
  const more = typed ? { power: typed } : {};
  const weapon = s.weapon?.replace(/-[123]$|^(\+\d|magic)-/, '');
  const thrown = s.how === 'ranged' && weapon ? THROWN[weapon] : undefined;
  if (thrown) return { ...thrown, ...more };
  if (weapon && HELD[weapon]) return { ...HELD[weapon], ...more };
  const named = NAMED.find(([re]) => re.test(s.with))?.[1];
  if (s.how === 'ranged') {
    if (named?.act === 'shoot' || named?.act === 'throw') return { ...named, ...more };
    const far = Object.entries(THROWN).find(([k]) => new RegExp(`\\b${k.replace('-', '[- ]')}\\b`, 'i').test(s.with));
    if (far) return { ...far[1], ...more };
    if (typed) return spell('bolt', typed);
    if (/web/i.test(s.with)) return { act: 'shoot', tool: '', len: 0, draw: 0.2, shot: 'web' };
    return { ...cast(/bark|thorn|spike|needle|quill/i.test(s.with) ? 'dagger' : 'boulder', true, false), len: 0.3 };
  }
  if (named && named.act !== 'shoot') return { ...named, ...more };
  return { ...beast(typed ? 'touch' : 'slam'), ...more };
}

const SPEED: Record<Shot, number> = { arrow: 900, bolt: 1050, bullet: 2400, stone: 800, needle: 900, web: 900 };
export const shotSpeed = (s: Shot) => SPEED[s];
/** A burst thrown from the caster's hand: gathered, on its way, then there (seconds). */
export const FIREBALL = { charge: 0.75, fly: 0.52 };
const BURST_CHARGE = 0.45;

/** When it lands, in seconds from its start. `far`: how far away the target is (in the effects' distances). */
export function landsAt(m: Move, crit: boolean, far: number): number {
  switch (m.act) {
    case 'swing':
      return m.wind * (crit ? 1.55 : 1) + m.cut * 0.62;
    case 'thrust':
      return m.wind * (crit ? 1.5 : 1) + 0.07;
    case 'shoot':
      return m.draw * (crit ? 1.25 : 1) + far / SPEED[m.shot];
    case 'throw':
      return 0.34 + far / 760;
    case 'bite':
      return 0.37;
    case 'claw':
      return 0.26;
    case 'gore':
      return 0.4;
    case 'slam':
      return 0.36;
    case 'sting':
      return 0.32;
    case 'lash':
      return 0.36;
    case 'touch':
      return 0.34;
    case 'spell':
      switch (m.form) {
        case 'bolt':
          return 0.42 + far / 980;
        case 'ray':
          return 0.42;
        case 'darts':
          return 0.38 + 0.34;
        case 'grasp':
          return 0.42;
        case 'strike':
          return 0.5;
        case 'burst':
          return m.look === 'fireball' && m.power === 'fire' ? FIREBALL.charge + FIREBALL.fly : BURST_CHARGE;
        case 'heal':
        case 'raise':
          return 0.6;
        case 'counter':
          return 0.4;
        default:
          return 0.45;
      }
  }
}

/** Whether a creature is flesh and blood: bones, stone, slime, wood and ghosts leave no red on the floor. */
export function bleeds(stats?: { creature?: string; monster?: string }): boolean {
  const kind = `${stats?.creature ?? ''} ${stats?.monster ?? ''}`.toLowerCase();
  if (/construct|elemental|ooze|plant|golem|animated|skelet|ghost|specter|spectre|wraith|shadow|wisp|banshee|phantom|mephit|gargoyle|lich/.test(kind)) return false;
  return true;
}

/** How long it goes on after it has landed (seconds): then only its marks stay. */
export function lingers(m: Move): number {
  // (an arrow or an axe stays in them for a while)
  if (m.act === 'shoot' || m.act === 'throw') return 2.4;
  if (m.act !== 'spell') return m.power ? 1.4 : 1.1;
  switch (m.form) {
    case 'burst':
      return m.look === 'fireball' && m.power === 'fire' ? 9 : m.look ? 3.4 : m.power === 'fire' ? 4.5 : 3;
    case 'heal':
    case 'raise':
      return 1.9;
    case 'bolt':
      return 2.4;
    case 'bless':
    case 'ward':
    case 'curse':
    case 'summon':
    case 'light':
      return 2;
    default:
      return 1.8;
  }
}
