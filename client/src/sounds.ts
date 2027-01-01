import type { Ambience, Music, RoomState, SoundSettings } from '../../shared/protocol.ts';
import { hashKey } from '../../shared/art.ts';
import { inBuilding, type BuildingType } from '../../shared/places.ts';
import { distToPolyline } from '../../shared/shapes.ts';
import type { Scene as FightScene } from './board/fx/when.ts';
import { partyTokens } from './camera.ts';
import { downState } from './down.ts';

// Which sounds play when. The recordings are in the game's storage, not in the code (docs/SOUND.md
// says where each comes from). Every place has several backgrounds, small sounds now and then
// and a pile of music, shuffled anew on every visit, so it doesn't get repetitive.

export const AMBIENCES: { id: Ambience; label: string }[] = [
  { id: 'village', label: 'Village' },
  { id: 'market', label: 'Market' },
  { id: 'tavern', label: 'Tavern' },
  { id: 'home', label: 'House (a fire, creaking wood)' },
  { id: 'smithy', label: 'Smithy' },
  { id: 'temple', label: 'Temple' },
  { id: 'forest', label: 'Forest' },
  { id: 'river', label: 'River' },
  { id: 'swamp', label: 'Swamp' },
  { id: 'sea', label: 'Sea' },
  { id: 'snow', label: 'Snow and wind' },
  { id: 'cave', label: 'Cave or dungeon' },
  { id: 'night', label: 'Night' },
  { id: 'rain', label: 'Rain' },
  { id: 'storm', label: 'Storm' },
  { id: 'none', label: 'Silence' },
];

export const MUSICS: { id: Music; label: string }[] = [
  { id: 'town', label: 'Town' },
  { id: 'inn', label: 'Inn' },
  { id: 'travel', label: 'Travel' },
  { id: 'night', label: 'Quiet night' },
  { id: 'mystery', label: 'Mystery' },
  { id: 'tense', label: 'Tense' },
  { id: 'battle', label: 'Battle' },
  { id: 'sad', label: 'Sad' },
  { id: 'off', label: 'No music' },
];

export const SOUND_DEFAULTS: Required<Omit<SoundSettings, 'song' | 'cue'>> = {
  ambience: 'auto', music: 'auto', volume: 0.8, dice: true, paused: false, gap: 'short',
  musicVolume: 1, placeVolume: 1, effectsVolume: 1, diceVolume: 1, skip: 0, reroll: 0,
};

/** The music that goes with a place. */
const MUSIC_OF: Record<Ambience, Music> = {
  village: 'town', market: 'town', smithy: 'town', tavern: 'inn', home: 'night', night: 'night', temple: 'sad',
  forest: 'travel', river: 'travel', sea: 'travel', snow: 'travel', rain: 'travel', swamp: 'mystery', cave: 'mystery', storm: 'tense', none: 'travel',
};
const INSIDE: Partial<Record<BuildingType, Ambience>> = { inn: 'tavern', smithy: 'smithy', temple: 'temple', ruin: 'cave' };
/** How near the party hears a market or a stream (map units: 40 and 30 feet). */
const MARKET_NEAR = 8;
const WATER_NEAR = 6;

export interface Spot {
  ambience: Ambience;
  /** Changes when the party goes somewhere else: time for another recording. */
  visit: string;
}

/** What it sounds like where the party is: the place, the building they stand in, what is near, the weather and the hour. */
export function spotOf(state: RoomState): Spot {
  const { place } = state;
  if (!place) return { ambience: 'none', visit: '' };
  const spot = (ambience: Ambience, where = ''): Spot => ({ ambience, visit: `${place.id}/${where}` });
  if (place.kind === 'cave' || place.kind === 'dungeon') return spot('cave');
  const party = partyTokens(state);
  const at = party.length ? { x: party.reduce((s, t) => s + t.x, 0) / party.length, y: party.reduce((s, t) => s + t.y, 0) / party.length } : null;
  const buildings = place.features.filter((f) => f.t === 'building');
  // Inside: a building on its own, or one in a village with most of the party in it.
  const inside = place.kind === 'building' ? buildings[0] : buildings.find((b) => party.filter((t) => inBuilding(b, t)).length * 2 > party.length);
  if (inside || place.kind === 'building') return spot(INSIDE[inside?.type ?? 'house'] ?? 'home', inside?.id);
  const { weather, time } = state.settings;
  if (weather === 'rain') return spot('rain');
  if (weather === 'snow' || place.context.biome === 'snow') return spot('snow');
  if (time === 'night') return spot('night');
  if (place.kind === 'village') return spot(at && place.features.some((f) => (f.t === 'stall' || (f.t === 'furniture' && /stall$/.test(f.kind))) && Math.hypot(f.x - at.x, f.y - at.y) < MARKET_NEAR) ? 'market' : 'village');
  if (place.context.biome === 'swamp') return spot('swamp');
  if (place.context.biome === 'coast') return spot('sea');
  if (at && place.features.some((f) => f.t === 'water' && distToPolyline(at, f.pts) - f.w / 2 < WATER_NEAR)) return spot('river');
  return spot('forest');
}


export interface Scene extends Spot, Required<Omit<SoundSettings, 'ambience' | 'music' | 'song' | 'cue'>> {
  music: Music;
  song?: SoundSettings['song'];
  cue?: SoundSettings['cue'];
  /** A fight in a tavern: the chatter drops. */
  hush: boolean;
}

/** What plays: the DM's choice, or picked from where the party is and any fight. */
export function soundScene(state: RoomState, spot = spotOf(state)): Scene {
  const saved = state.settings.sound ?? {};
  const s = { ...SOUND_DEFAULTS, ...saved };
  const ambience = AMBIENCES.find((a) => a.id === s.ambience)?.id ?? spot.ambience;
  // (games saved with music there no longer is go back to automatic)
  const chosen = MUSICS.find((m) => m.id === s.music)?.id;
  const mood = state.place?.context.mood ?? '';
  let music: Music;
  if (chosen) music = chosen;
  else if (state.combat) music = 'battle';
  else if (/haunted|abandoned|cursed|dangerous/i.test(mood)) music = 'tense';
  else if (/war/i.test(mood)) music = 'sad';
  else if (/mysterious/i.test(mood)) music = 'mystery';
  else music = MUSIC_OF[ambience === 'none' ? spot.ambience : ambience];
  return { ...s, ambience, visit: spot.visit, music, volume: Math.max(0, Math.min(1, s.volume)), hush: !!state.combat && ambience === 'tavern' };
}

export type Moment = 'victory' | 'defeat';

/** How a fight ended: the whole party down, or monsters beaten and none left standing (null: neither). */
export function fightEnd(before: RoomState, now: RoomState): Moment | null {
  if (!before.combat?.round || now.combat || before.place?.id !== now.place?.id) return null;
  const fighters = before.combat.order.flatMap((o) => now.tokens.find((t) => t.id === o.tokenId) ?? []);
  const party = fighters.filter((t) => t.kind === 'player');
  if (party.length && party.every((t) => downState(t, now))) return 'defeat';
  const foes = fighters.filter((t) => t.kind === 'monster' && !t.summon && !t.characterId);
  return before.combat.defeated?.length && foes.every((t) => downState(t, now)) ? 'victory' : null;
}

/** A shuffled pile: everything once before anything again, and never the same twice in a row. */
export class Pile {
  private left: string[] = [];
  private last: string | undefined;
  private all: readonly string[];
  constructor(all: readonly string[]) {
    this.all = all;
  }

  next(): string | undefined {
    if (!this.left.length) this.left = [...this.all];
    const fresh = this.left.filter((f) => f !== this.last);
    const options = fresh.length ? fresh : this.left;
    const file = options[Math.floor(Math.random() * options.length)];
    this.left = this.left.filter((f) => f !== file);
    return (this.last = file);
  }
}

/** Small sounds: one in every so long (ms), and the quiet kept before the next. */
export const LITTLE_EVERY = 19_000;
const LITTLE_QUIET = 8000;

/**
 * The small sound of a stretch of time (Date.now() / LITTLE_EVERY, whole), and how far into it (ms).
 * Picked from the clock, not by chance, so the DM's device plays the same ones as the Main Screen.
 */
export function littleSound(a: Ambience, stretch: number): { file: string; after: number; volume: number; pan: number } | null {
  const files = LITTLE[a];
  if (!files) return null;
  // Every file once in each round, in an order of that round (two files just take turns).
  const n = files.length;
  const order = (round: number) => [...files].sort((x, y) => hashKey(x, round) - hashKey(y, round));
  const round = Math.floor(stretch / n);
  const now = order(n > 2 ? round : 0);
  // (never the same twice in a row)
  if (n > 2 && now[0] === order(round - 1)[n - 1]) [now[0], now[1]] = [now[1], now[0]];
  const chance = (what: string) => (hashKey(`${what} ${a} ${stretch}`) % 1000) / 1000;
  return { file: now[stretch % n], after: chance('after') * (LITTLE_EVERY - LITTLE_QUIET), volume: 0.3 + chance('volume') * 0.5, pan: chance('pan') * 1.4 - 0.7 };
}

/** The background of a place (one plays, then another). */
export const PLACES: Partial<Record<Ambience, string[]>> = {
  village: [
    'snd-farm-rooster-ducks-birds-b8b0a70c.mp3',
    'snd-farm-chickens-and-sheep-24faa877.mp3',
    'snd-village-913c2ce5.mp3',
  ],
  market: [
    'snd-market-7e1e8552.mp3',
    'snd-medieval-market-da340dce.mp3',
    'snd-medieval-street-c7beb91d.mp3',
    'snd-village-913c2ce5.mp3',
  ],
  tavern: [
    'snd-pirate-tavern-b7fca37f.mp3',
    'snd-tavern-in-greece-54da2e11.mp3',
    'snd-quiet-bar-glasses-and-chatter-a147bcb0.mp3',
    'snd-crowded-pub-a021f680.mp3',
    'snd-tavern-e1ccfd32.mp3',
  ],
  home: [
    'snd-fire-in-a-stove-3edee1ab.mp3',
    'snd-crackling-fire-3003b322.mp3',
    'snd-small-fire-crackling-wood-bd6cdffe.mp3',
    'snd-fireside-bcdde925.mp3',
  ],
  smithy: [
    'snd-blacksmith-workshop-4fe850d6.mp3',
    'snd-by-the-blacksmith-3f278aa0.mp3',
    'snd-anvil-hammering-5c26b7c4.mp3',
    'snd-steady-hammering-b41f5e93.mp3',
  ],
  temple: [
    'snd-small-quiet-church-d63b9774.mp3',
    'snd-quiet-church-127714b2.mp3',
    'snd-chanting-e7ed7340.mp3',
    'snd-church-bells-bb6e838c.mp3',
  ],
  forest: [
    'snd-wind-and-birds-c4d26860.mp3',
    'snd-blackbirds-at-dawn-34ce6d69.mp3',
    'snd-early-summer-wood-009ca939.mp3',
    'snd-forest-ecff6d98.mp3',
  ],
  river: [
    'snd-gentle-stream-14e11074.mp3',
    'snd-forest-river-7648b803.mp3',
  ],
  swamp: [
    'snd-frogs-and-crickets-6855bfdb.mp3',
    'snd-forest-swamp-b7f044ba.mp3',
    'snd-swamp-insects-d73b91b6.mp3',
    'snd-swamp-frogs-at-night-080fc6dd.mp3',
  ],
  sea: [
    'snd-pier-and-boats-99246f45.mp3',
    'snd-sea-896cac92.mp3',
  ],
  snow: [
    'snd-howling-winter-storm-f0bfafe8.mp3',
    'snd-snowstorm-cea8cff8.mp3',
    'snd-wind-lashing-snow-8cab9372.mp3',
  ],
  cave: [
    'snd-water-dripping-in-a-cave-763e322b.mp3',
    'snd-slow-drips-13cea0b6.mp3',
    'snd-dungeon-air-5867c045.mp3',
    'snd-dungeon-35aba904.mp3',
  ],
  night: [
    'snd-night-forest-with-an-owl-b4a12d2a.mp3',
    'snd-owls-in-the-woods-93ee7053.mp3',
    'snd-owl-at-night-4e76f918.mp3',
    'snd-night-7475607f.mp3',
  ],
  rain: [
    'snd-soft-rain-on-leaves-1ab51951.mp3',
    'snd-heavy-rain-in-the-country-475fc09c.mp3',
    'snd-soft-rain-on-a-roof-window-bbd568ad.mp3',
    'snd-rain-36662aab.mp3',
  ],
  storm: [
    'snd-thunderstorm-034e947c.mp3',
    'snd-rushing-thunder-1770efcc.mp3',
    'snd-strong-wind-ca05379b.mp3',
    'snd-storm-1aa566ae.mp3',
  ],
};

/** What plays along with it. */
export const EXTRAS: Partial<Record<Ambience, string[]>> = { tavern: PLACES.home };

const ANVIL = 'snd-anvil-9bf4d27a.mp3';
const STONES = 'snd-falling-stones-4e8a626f.mp3';
const YARD = [
  'snd-dog-far-away-2b1b3683.mp3',
  'snd-dog-in-the-street-3c3c5869.mp3',
  'snd-rooster-595a409f.mp3',
  'snd-rooster-longer-f4359d0c.mp3',
  'snd-bells-far-away-72f1521c.mp3',
  'snd-tolling-bell-2e5ddc2c.mp3',
  'snd-horse-and-wagon-f79e2164.mp3',
  'snd-smith-at-work-aaf22677.mp3',
  ANVIL,
  'snd-chickens-3685f533.mp3',
  'snd-horse-whinny-cfa6ba2c.mp3',
  'snd-small-horse-57a3c36a.mp3',
];
const WOODS = [
  'snd-woodpecker-1201cc24.mp3',
  'snd-grey-woodpecker-7aa33dee.mp3',
  'snd-crow-6a4ddc49.mp3',
  'snd-crows-and-birds-3ff0270c.mp3',
];
const NIGHT = [
  'snd-owl-b0911de7.mp3',
  'snd-owl-further-off-782ca7c3.mp3',
  'snd-wolf-2f5bcfdf.mp3',
];
const INN = [
  'snd-door-57d87f82.mp3',
  'snd-laughter-9f2b9721.mp3',
  'snd-pouring-a-beer-bc088498.mp3',
];
const DEEP = [
  'snd-echoing-drop-bb805522.mp3',
  STONES,
  'snd-chains-4808e2ad.mp3',
];
const THUNDER = [
  'snd-growling-thunder-0daa786b.mp3',
  'snd-big-thunder-5defec42.mp3',
  'snd-rumbling-thunder-dd9f7825.mp3',
];
const GULLS = [
  'snd-seagulls-8726d936.mp3',
  'snd-seagulls-longer-1cd458a4.mp3',
];
const HOUSE = [
  'snd-floorboard-a0afeccc.mp3',
  'snd-creaking-wood-7c3232e0.mp3',
];

/** The recordings of weapons and spells. */
const HIT = {
  sword: 'snd-sword-hit-f8454fd6.mp3',
  thud: 'snd-wood-thud-e6d66981.mp3',
  axe: 'snd-axe-chop-d88743de.mp3',
  stab: 'snd-stab-f0077507.mp3',
  bow: 'snd-bow-shot-dc583cfa.mp3',
  arrow: 'snd-arrow-hit-5c0472b2.mp3',
  punch: 'snd-punch-99917576.mp3',
  bite: 'snd-bite-9d00f5d8.mp3',
  miss: 'snd-swing-miss-25300aec.mp3',
  fire: 'snd-fire-spell-90ec5155.mp3',
  ice: 'snd-ice-spell-18f19fc3.mp3',
  zap: 'snd-zap-spell-f437bbc6.mp3',
  heal: 'snd-healing-spell-63a9e4ba.mp3',
  missiles: 'snd-magic-missiles-1c70e8f3.mp3',
  spell: 'snd-spell-cast-92218fff.mp3',
};

type Blow = Pick<FightScene, 'move' | 'on' | 'late' | 'start' | 'lands'>;
export interface BlowSound {
  file: string;
  volume: number;
  /** When it is heard (ms, as Date.now()). */
  at: number;
}

/** The sound of a spell: by what it is made of. (There is none for acid, poison and the like: they get the plain one.) */
function spellSound(form: string, power: string): string {
  if (form === 'heal' || form === 'raise') return HIT.heal;
  if (power === 'fire') return HIT.fire;
  if (power === 'cold') return HIT.ice;
  if (power === 'lightning') return HIT.zap;
  if (power === 'thunder') return THUNDER[1];
  if (form === 'darts' || (power === 'force' && (form === 'bolt' || form === 'ray' || form === 'burst' || form === 'strike'))) return HIT.missiles;
  return HIT.spell;
}

/** What a weapon, a claw or a spell sounds like, and when. */
export function blowSounds(scene: Blow): BlowSound[] {
  const { move, lands } = scene;
  if (scene.late) return [];
  const at = (file: string, volume = 0.7, when = lands): BlowSound => ({ file, volume, at: when });
  if (move.act === 'spell') {
    const first = at(spellSound(move.form, move.power), 0.8);
    // (a far growl under a big fire)
    return move.form === 'burst' && move.power === 'fire' ? [first, at(THUNDER[2], 0.7)] : [first];
  }
  const hit = scene.on.some((o) => o.strike.result !== 'miss');
  const shield = scene.on.some((o) => o.strike.guard === 'shield');
  if (move.act === 'shoot') {
    const arrow = move.shot === 'arrow' || move.shot === 'bolt' || move.shot === 'needle';
    const loosed = at(HIT.bow, 0.7, scene.start + move.draw * 1000);
    const landed = shield ? [at(ANVIL, 0.5)] : hit ? [at(arrow ? HIT.arrow : HIT.thud)] : [];
    return [loosed, ...landed];
  }
  if (shield) return [at(ANVIL, 0.5)];
  if (!hit) return [at(HIT.miss)];
  if (move.act === 'swing') return [at(move.blunt ? HIT.thud : /axe/i.test(move.tool) ? HIT.axe : HIT.sword)];
  if (move.act === 'thrust') return [at(HIT.stab)];
  if (move.act === 'throw') return [at(/axe/i.test(move.tool) ? HIT.axe : move.sticks ? HIT.stab : HIT.thud)];
  if (move.act === 'bite') return [at(HIT.bite)];
  // (no recording of a claw: a stab is the closest)
  if (move.act === 'claw' || move.act === 'gore' || move.act === 'sting') return [at(HIT.stab)];
  return [at(move.act === 'touch' && move.power ? HIT.spell : HIT.punch)];
}

/** Sounds the DM can set off by hand. */
export const CUES: { label: string; file: string }[] = [
  { label: 'Door', file: INN[0] },
  { label: 'Bell', file: 'snd-tolling-bell-2e5ddc2c.mp3' },
  { label: 'Thunder', file: THUNDER[1] },
  { label: 'Wolf', file: NIGHT[2] },
  { label: 'Crow', file: WOODS[2] },
  { label: 'Owl', file: NIGHT[0] },
  { label: 'Laughter', file: INN[1] },
  { label: 'Anvil', file: ANVIL },
  { label: 'Horse', file: 'snd-horse-whinny-cfa6ba2c.mp3' },
];

/** Titles that a file name doesn't spell out. */
const TITLES: Record<string, string> = {
  'kings-feast': 'King’s Feast', 'the-bards-tale': 'The Bard’s Tale', 'lament-for-a-warriors-soul': 'Lament for a Warrior’s Soul',
  'fiddles-mcginty': 'Fiddles McGinty', 'suonatore-di-liuto': 'Suonatore di Liuto',
};
const SMALL_WORDS = new Set(['a', 'and', 'for', 'of', 'the']);

/** The name of a piece of music, from its file. */
export function songTitle(file: string): string {
  const name = file.replace(/^snd-|-[0-9a-f]{8}\.mp3$/g, '');
  return TITLES[name] ?? name.split('-').map((w, i) => (i && SMALL_WORDS.has(w) ? w : w[0].toUpperCase() + w.slice(1))).join(' ');
}

/** Small sounds now and then, over the background. */
export const LITTLE: Partial<Record<Ambience, string[]>> = {
  village: YARD, market: YARD, smithy: YARD, tavern: [...INN, ...HOUSE], home: HOUSE, temple: HOUSE, forest: WOODS, river: WOODS,
  sea: GULLS, cave: DEEP, night: NIGHT, snow: NIGHT, swamp: NIGHT, rain: THUNDER, storm: THUNDER,
};

/** The music: a pile for every mood. */
export const MUSIC: Record<Exclude<Music, 'off'>, string[]> = {
  town: [
    'snd-market-day-a0b643cf.mp3',
    'snd-the-britons-437b620f.mp3',
    'snd-harvest-season-be194522.mp3',
    'snd-village-consort-05e7a00a.mp3',
  ],
  inn: [
    'snd-minstrel-guild-f0edbff7.mp3',
    'snd-pippin-the-hunchback-39b82685.mp3',
    'snd-fiddles-mcginty-28e3bb2d.mp3',
    'snd-kings-feast-1622360a.mp3',
    'snd-minstrel-dance-ef6bc9d5.mp3',
    'snd-the-bards-tale-a858b8f4.mp3',
    'snd-the-old-tower-inn-5178671d.mp3',
    'snd-midnight-tale-fd4a59d7.mp3',
  ],
  travel: [
    'snd-ascending-the-vale-7d82b287.mp3',
    'snd-skye-cuillin-9c4be019.mp3',
    'snd-lord-of-the-land-7bf4a790.mp3',
    'snd-exploration-19e795d9.mp3',
  ],
  night: [
    'snd-suonatore-di-liuto-8b84e621.mp3',
    'snd-teller-of-the-tales-eaf99ee1.mp3',
    'snd-errigal-4862b596.mp3',
    'snd-rising-moon-04caeee7.mp3',
    'snd-winter-courtyard-b4f38102.mp3',
  ],
  mystery: [
    'snd-the-other-side-of-the-door-f1829b21.mp3',
    'snd-folk-round-fffcba8f.mp3',
    'snd-hidden-past-ae4e71de.mp3',
    'snd-willow-and-the-light-964e6cbd.mp3',
    'snd-angevin-b-a1677bd2.mp3',
    'snd-dark-cavern-ambient-21c2c43d.mp3',
  ],
  tense: [
    'snd-drums-of-the-deep-fdee3acf.mp3',
    'snd-oppressive-gloom-25756fbf.mp3',
    'snd-gloom-horizon-c75414e4.mp3',
  ],
  battle: [
    'snd-crusade-7c43292a.mp3',
    'snd-clash-defiant-0177bab2.mp3',
    'snd-prelude-and-action-8e906202.mp3',
    'snd-strength-of-the-titans-bd7f90a7.mp3',
    'snd-curse-of-the-scarab-bd1b79f0.mp3',
    'snd-battle-cdb60a26.mp3',
    'snd-death-and-axes-19c5bfea.mp3',
    'snd-battle-theme-a-db5a2615.mp3',
  ],
  sad: [
    'snd-heavy-heart-edd84e26.mp3',
    'snd-decline-6e246f44.mp3',
    'snd-angevin-f1de4a29.mp3',
    'snd-night-vigil-d7ae1e80.mp3',
    'snd-lament-for-a-warriors-soul-a82d7a27.mp3',
  ],
};

/** Played once, when a fight ends. */
export const MOMENTS: Record<Moment, string[]> = {
  victory: [
    'snd-victory-4a92979e.mp3',
    'snd-rejoicing-fc89a065.mp3',
  ],
  defeat: [
    'snd-defeat-5dd99fa2.mp3',
  ],
};

/** One knock of a die on wood, cut out of those recordings: which, from where and how long (s). */
export const KNOCKS: [file: string, from: number, long: number][] = [
  ['snd-dice-ca3130d3.mp3', 0, 0.055],
  ['snd-dice-3b3670d1.mp3', 0, 0.08],
  ['snd-dice-3b3670d1.mp3', 0.08, 0.055],
  ['snd-dice-2b05fd20.mp3', 0.26, 0.13],
  ['snd-dice-2b05fd20.mp3', 0.415, 0.115],
  ['snd-dice-2b05fd20.mp3', 0.535, 0.085],
  ['snd-dice-2b05fd20.mp3', 0.62, 0.08],
  ['snd-dice-52193351.mp3', 0, 0.1],
];

/** A natural 20 rings, a natural 1 is a dull heap of stones. */
export const FELT = { best: { file: ANVIL, volume: 0.55, rate: 1.5 }, worst: { file: STONES, volume: 0.9, rate: 0.62 } };

/** Dice thrown on wood. */
export const DICE = ['snd-dice-ca3130d3.mp3', 'snd-dice-3b3670d1.mp3', 'snd-dice-2b05fd20.mp3', 'snd-dice-52193351.mp3'];

/** His pieces ask for this credit (Settings shows it). */
export const KEVIN_MACLEOD = ['The Britons', 'Minstrel Guild', 'Pippin the Hunchback', 'Fiddles McGinty', 'Ascending the Vale', 'Skye Cuillin', 'Lord of the Land', 'Suonatore di Liuto', 'Teller of the Tales', 'Errigal', 'The Other Side of the Door', 'Folk Round', 'Hidden Past', 'Willow and the Light', 'Angevin B', 'Drums of the Deep', 'Oppressive Gloom', 'Gloom Horizon', 'Crusade', 'Clash Defiant', 'Prelude and Action', 'Strength of the Titans', 'Curse of the Scarab', 'Heavy Heart', 'Decline', 'Angevin', 'Village Consort', 'Midnight Tale', 'Death and Axes', 'Night Vigil'];

/** These ask for a credit too: place recordings, shortened and made as loud as the rest. */
export const CC_BY_SOUNDS = [
  { title: 'solid steel hammering LOOP', by: 'klankbeeld', url: 'https://freesound.org/people/klankbeeld/sounds/207758/' },
  { title: 'Medieval market', by: 'Metzik', url: 'https://freesound.org/people/Metzik/sounds/371222/' },
  { title: 'Medieval City', by: 'OGsoundFX', url: 'https://freesound.org/people/OGsoundFX/sounds/423119/' },
];
