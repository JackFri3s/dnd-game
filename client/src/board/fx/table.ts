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
  /** The weapon's picture and its length. */
  tool: string;
  len: number;
  /** The streak of light its edge leaves. */
  sweep: 'sweep' | 'sweepW' | 'sweepS';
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

const swing = (tool: string, len: number, wind: number, arc: number, force: number, more: Partial<Swing> = {}): Swing => ({ act: 'swing', tool, len, sweep: force > 1.1 ? 'sweepW' : force < 0.9 ? 'sweepS' : 'sweep', wind, cut: 0.09 + force * 0.03, arc, force, ...more });
const thrust = (tool: string, len: number, wind: number, force: number): Thrust => ({ act: 'thrust', tool, len, wind, force });
const shoot = (tool: string, len: number, draw: number, shot: Shot): Shoot => ({ act: 'shoot', tool, len, draw, shot });
const cast = (tool: string, len: number, spin: boolean, sticks: boolean): Throw => ({ act: 'throw', tool, len, spin, sticks });
const beast = (act: Beast['act'], force = 1): Beast => ({ act, force });

/** Every weapon of the rules, in the hand. */
const HELD: Record<string, Move> = {
  longsword: swing('longsword', 62, 0.24, 2.6, 1),
  shortsword: swing('shortsword', 46, 0.17, 2.1, 0.8),
  greatsword: swing('greatsword', 80, 0.34, 3, 1.4),
  scimitar: swing('scimitar', 44, 0.18, 2.3, 0.8),
  sickle: swing('sickle', 36, 0.17, 2.2, 0.7),
  rapier: thrust('rapier', 60, 0.18, 0.9),
  battleaxe: swing('battleaxe', 58, 0.3, 2.7, 1.2),
  greataxe: swing('greataxe', 68, 0.36, 2.9, 1.5),
  handaxe: swing('handaxe', 38, 0.2, 2.3, 0.85),
  club: swing('club', 42, 0.22, 2.2, 0.9, { blunt: true }),
  greatclub: swing('greatclub', 64, 0.36, 2.6, 1.4, { blunt: true }),
  'light-hammer': swing('hammer', 38, 0.2, 2.1, 0.85, { blunt: true }),
  warhammer: swing('warhammer', 58, 0.32, 2.5, 1.3, { blunt: true }),
  maul: swing('maul', 72, 0.4, 2.7, 1.6, { blunt: true }),
  'war-pick': swing('warpick', 50, 0.27, 2.3, 1.1),
  mace: swing('mace', 48, 0.26, 2.4, 1.1, { blunt: true }),
  morningstar: swing('morningstar', 48, 0.26, 2.4, 1.1, { blunt: true }),
  quarterstaff: swing('staff', 76, 0.2, 2.6, 0.9, { blunt: true }),
  flail: swing('flail', 56, 0.3, 3.2, 1.1, { blunt: true }),
  spear: thrust('spear', 84, 0.22, 1),
  glaive: swing('glaive', 100, 0.32, 2.5, 1.3),
  halberd: swing('halberd', 100, 0.34, 2.5, 1.4),
  pike: thrust('pike', 112, 0.28, 1.2),
  lance: thrust('lance', 104, 0.3, 1.4),
  trident: thrust('trident', 82, 0.24, 1),
  javelin: thrust('javelin', 70, 0.2, 0.9),
  dagger: thrust('dagger', 32, 0.13, 0.7),
  dart: thrust('dagger', 22, 0.12, 0.5),
  whip: beast('lash', 0.7),
  shortbow: shoot('shortbow', 46, 0.42, 'arrow'),
  longbow: shoot('longbow', 58, 0.5, 'arrow'),
  'light-crossbow': shoot('crossbow', 46, 0.34, 'bolt'),
  'heavy-crossbow': shoot('crossbow2', 54, 0.42, 'bolt'),
  'hand-crossbow': shoot('handbow', 30, 0.26, 'bolt'),
  blowgun: shoot('staff', 40, 0.34, 'needle'),
  sling: shoot('sling', 34, 0.44, 'stone'),
  musket: shoot('musket', 62, 0.42, 'bullet'),
  pistol: shoot('pistol', 30, 0.32, 'bullet'),
};
/** The ones that leave the hand, when they are used from afar. */
const THROWN: Record<string, Move> = {
  dagger: cast('dagger', 30, true, true),
  dart: cast('dagger', 20, false, true),
  handaxe: cast('handaxe', 36, true, true),
  'light-hammer': cast('hammer', 36, true, false),
  javelin: cast('javelin', 66, false, true),
  spear: cast('spear', 78, false, true),
  trident: cast('trident', 78, false, true),
  club: cast('club', 40, true, false),
};

/** Monsters' attacks go by their names. The first that fits. */
const NAMED: [RegExp, Move][] = [
  [/\bbites?\b|\bbeaks?\b|smother|attach|proboscis|snake hair|\bbeard\b/i, beast('bite')],
  [/claw|rend|talon|scratch|rake|shred|slash|pincer|gouge|bladed arm|swipe|grasping|\bgrab\b/i, beast('claw')],
  [/gore|horn|tusk|\bram\b|charge|hooves|hoof|foreleg/i, beast('gore', 1.3)],
  [/sting|spike\b|stinger/i, beast('sting', 0.8)],
  [/tentacle|tendril|\btail\b|\bwhip\b|lash|vine|\bchain\b|constrict|pseudopod|tongue/i, beast('lash')],
  [/hammer throw/i, cast('hammer', 44, true, false)],
  [/harpoon/i, cast('javelin', 72, false, true)],
  [/rock|boulder|lob\b|launch/i, cast('boulder', 34, true, false)],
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
  if (/fire|flame|burn|scorch|inferno|meteor|ember|incendiary|searing|heat/.test(n)) return 'fire';
  if (/cold|frost|freez|sleet|snow|\bice\b|\bice-|winter/.test(n)) return 'cold';
  if (/lightning|shock|electr/.test(n)) return 'lightning';
  if (/thunder|shatter|sonic|storm/.test(n)) return 'thunder';
  if (/acid|vitriol|slime/.test(n)) return 'acid';
  if (/poison|stinking|cloudkill|sickness|venom|contagion/.test(n)) return 'poison';
  if (/necrotic|blight|death|wither|chill-touch|vampir|harm|undead|negative/.test(n)) return 'necrotic';
  if (/radiant|sacred|holy|divine|sun|moon|dawn|heal|cure|starry|celestial|bless|faerie/.test(n)) return 'radiant';
  if (/psychic|mind|dream|phantas|dissonant|mockery|weird|confus|fear/.test(n)) return 'psychic';
  if (/force|missile|eldritch|disintegrat/.test(n)) return 'force';
  if (/thorn|vine|entangle|plant|bark|nature|insect|spike-growth|goodberry/.test(n)) return 'nature';
  return null;
}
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
  'spiritual-weapon': swing('longsword', 66, 0.24, 2.6, 1, { conjured: true }),
  'arcane-sword': swing('greatsword', 78, 0.28, 2.8, 1.2, { conjured: true }),
  'flame-blade': { ...swing('scimitar', 50, 0.2, 2.4, 0.9, { conjured: true }), power: 'fire' },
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
const VANISHES = among('misty-step dimension-door teleport invisibility greater-invisibility blink etherealness gaseous-form word-of-recall transport-via-plants tree-stride plane-shift maze banishment mislead');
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
    const power = typed ?? powerOf(key);
    if (s.areaId) return spell('burst', power ?? 'arcane');
    if (RAISES.has(key)) return spell('raise', 'radiant');
    if (WARDS.has(key)) return spell('ward', power ?? 'force');
    if (CURSES.has(key)) return spell('curse', power ?? 'necrotic');
    if (VANISHES.has(key)) return spell('vanish', 'arcane');
    if (SUMMONS.has(key)) return spell('summon', power ?? 'arcane');
    if (LIGHTS.has(key)) return spell('light', 'radiant');
    if (s.how === 'cast') return spell(s.result === 'info' ? 'bless' : 'cast', power ?? 'arcane');
    if (s.result === 'hit' || s.result === 'miss' || s.result === 'crit') return spell('bolt', power ?? (PHYSICAL.test(s.damageType ?? '') ? 'nature' : 'arcane'));
    return power === 'psychic' ? spell('mind', power) : power ? spell('well', power) : spell('curse', 'psychic');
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
    if (/web/i.test(s.with)) return shoot('', 0, 0.2, 'web');
    return cast(/bark|thorn|spike|needle|quill/i.test(s.with) ? 'dagger' : 'boulder', 22, true, false);
  }
  if (named && named.act !== 'shoot') return { ...named, ...more };
  return { ...beast(typed ? 'touch' : 'slam'), ...more };
}

const SPEED: Record<Shot, number> = { arrow: 1100, bolt: 1300, bullet: 2600, stone: 950, needle: 1000, web: 900 };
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
      return 0.3 + far / 900;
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
