// Who may get each part of the game. Every field of what the server sends has a mark here, and the
// typecheck fails until a new one has its mark:
//   'all'    players and the Main Screen get it as it is
//   'part'   they get it sometimes, or changed: the code that decides is in worker/room/players.ts
//   'empty'  they get the field, with nothing in it
//   'dm'     never leaves for them
// strip() does what the marks say, and also drops anything that isn't listed. A field with fields
// of its own is marked one by one (or 'dm' / 'empty' as a whole).

import type { Buff } from './effects.ts';
import type { Woken } from './folk.ts';
import type { Point } from './geometry.ts';
import type { Homebrew, HomebrewClass, HomebrewItem, HomebrewSpecies, HomebrewSpell } from './homebrew.ts';
import type { BuildingPart, DoorState, Entrance, Feature, Place, PlaceContext, SchoolSpot, StreamBit } from './places.ts';
import type { Area, Attempt, CampaignSettings, Combat, DiceRoll, Handout, Highlight, HouseRules, MasteryMark, Member, Message, PartyStash, PendingXp, Recap, RegionPlace, RegionShown, RestAsk, RollOutcome, RoomState, SoundSettings, Strike, TableSettings, TimedEffect, Token, TokenStats, TurnUse } from './protocol.ts';
import type { Quest } from './quests.ts';
import type { Character, CharacterChoices, CharacterItem } from './rules.ts';
import type { Conversation, TalkLine } from './talk.ts';
import type { Trap } from './traps.ts';

export type Rule = 'all' | 'part' | 'empty' | 'dm' | { [field: string]: Rule };

/** What is left of a type once lists and dictionaries are looked through: never for plain values. */
type Deep<T> = T extends readonly (infer U)[] ? Deep<U> : T extends object ? (string extends keyof T ? Deep<T[keyof T]> : T) : never;
type Item<T> = T extends readonly (infer U)[] ? Item<U> : T;
/** Every field of every kind of thing in a union (map features come in many kinds). */
type Keys<T> = T extends unknown ? keyof T : never;
type Get<T, K> = T extends unknown ? (K extends keyof T ? T[K] : never) : never;
type Table<T> = { [K in Keys<T>]-?: Mark<Get<T, K>> };
type Nested<T> = string extends keyof T ? { '*': Mark<T[keyof T]> } : Table<Extract<T, object>>;
type Mark<V> = 'dm' | 'empty' | ([Deep<NonNullable<V>>] extends [never] ? 'all' | 'part' : Nested<Item<NonNullable<V>>>);

const rules =
  <T>() =>
  (table: Table<T>) =>
    table;
/** A dictionary (by id, by key): the same rules for every entry. */
const each = <R extends Rule>(rule: R) => ({ '*': rule });

/** The value with only what its rules let through. */
export function strip<T>(value: T, rule: Rule): T {
  if (rule === 'all' || rule === 'part' || value === null || typeof value !== 'object') return value;
  if (rule === 'empty') return (Array.isArray(value) ? [] : {}) as T;
  if (rule === 'dm') return undefined as T;
  if (Array.isArray(value)) return value.map((v) => strip(v, rule)) as T;
  const out: Record<string, unknown> = {};
  for (const key in value) {
    const of = rule['*'] ?? rule[key];
    if (of && of !== 'dm') out[key] = strip((value as Record<string, unknown>)[key], of);
  }
  return out as T;
}

const member = rules<Member>()({ id: 'all', role: 'all', name: 'all', seat: 'all', autoSeat: 'all', color: 'all', connected: 'all', physicalDice: 'all', coDm: 'all', isNew: 'all' });

const tableSettings = rules<TableSettings>()({
  pxPerMm: 'all',
  hexMm: 'all',
  calibrated: 'all',
  calibrating: 'all',
  viewport: { w: 'all', h: 'all' },
  camera: { mode: 'all', scale: 'all', zoom: 'all' },
  shown: { x: 'all', y: 'all', scale: 'all' },
  curtain: 'all',
  prep: 'all',
  flat: 'all',
});

const tokenStats = rules<TokenStats>()({
  hp: { current: 'part', max: 'part', temp: 'part' },
  ac: 'part',
  saves: { str: 'part', dex: 'part', con: 'part', int: 'part', wis: 'part', cha: 'part' },
  initiative: 'all',
  resistances: 'all',
  immunities: 'all',
  vulnerabilities: 'all',
  monster: 'all',
  mods: { str: 'all', dex: 'all', con: 'all', int: 'all', wis: 'all', cha: 'all' },
  skills: 'all',
  prof: 'all',
  cr: 'all',
  xp: 'all',
  creature: 'all',
  size: 'all',
});

const timedEffect = rules<TimedEffect>()({ condition: 'all', label: 'all', rounds: 'all', save: { ability: 'all', dc: 'all' }, then: 'all', endsOnDamage: 'all' });

const buff = rules<Buff>()({
  spell: 'all',
  by: 'all',
  attack: 'all',
  save: 'all',
  ac: 'all',
  speed: 'all',
  speedTimes: 'all',
  mark: { targetId: 'all', dice: 'all', type: 'all' },
  resist: 'all',
  rounds: 'all',
  exposed: 'all',
});

const masteryMark = rules<MasteryMark>()({ kind: 'all', by: 'all', targetId: 'all', ends: 'all' });

const token = rules<Token>()({
  id: 'all',
  x: 'all',
  y: 'all',
  name: 'all',
  label: 'all',
  color: 'all',
  kind: 'all',
  up: 'all',
  off: { x: 'all', y: 'all' },
  face: 'all',
  faceDm: 'dm',
  ownerId: 'all',
  speedFt: 'all',
  characterId: 'all',
  summon: { by: 'all', spell: 'all', slotLevel: 'all' },
  stats: tokenStats,
  bloodied: 'all',
  conditions: 'all',
  exhaustion: 'all',
  raging: 'all',
  hidden: 'all',
  light: 'all',
  timed: timedEffect,
  buffs: buff,
  deadFor: 'all',
  shielded: 'all',
  legendary: { actions: 'all', resist: 'all' },
  spent: 'dm',
  grappledBy: { id: 'all', dc: 'all' },
  stealth: 'all',
  looted: 'all',
  npcId: 'all',
  stood: { x: 'all', y: 'all' },
  look: 'all',
  away: 'all',
  left: 'all',
  concentration: { spell: 'all', areaId: 'all', conditions: { tokenId: 'all', condition: 'all' }, rounds: 'all' },
  marks: masteryMark,
});

const highlight = rules<Highlight>()({ tokenId: 'all', kind: 'all', feet: 'all', longFeet: 'all', label: 'all' });

const characterItem = rules<CharacterItem>()({ index: 'all', name: 'all', qty: 'all', equipped: 'all', attuned: 'all', plus: 'all', spell: 'all', chargesUsed: 'all', value: 'all' });

const characterChoices = rules<CharacterChoices>()({
  fightingStyle: 'all',
  expertise: 'all',
  speciesSkill: 'all',
  originFeat: 'all',
  skilled: 'all',
  magicInitiate: { list: 'all', ability: 'all', cantrips: 'all', spell: 'all' },
  lineageAbility: 'all',
  size: 'all',
  backgroundBonus: { str: 'all', dex: 'all', con: 'all', int: 'all', wis: 'all', cha: 'all' },
  multiclassPicks: { classIndex: 'all', skill: 'all', tool: 'all' },
  levelUps: { level: 'all', hp: 'all', asi: { str: 'all', dex: 'all', con: 'all', int: 'all', wis: 'all', cha: 'all' }, feat: 'all' },
  weaponMasteries: 'all',
  divineOrder: 'all',
  primalOrder: 'all',
  spellbook: 'all',
  highElfCantrip: 'all',
  primalKnowledge: 'all',
  loreSkills: 'all',
  backgroundTool: 'all',
});

const character = rules<Character>()({
  id: 'all',
  ownerId: 'all',
  name: 'all',
  level: 'all',
  classIndex: 'all',
  subclassIndex: 'all',
  multiclass: { classIndex: 'all', subclassIndex: 'all', level: 'all' },
  speciesIndex: 'all',
  subspeciesIndex: 'all',
  backgroundIndex: 'all',
  alignment: 'all',
  abilities: { str: 'all', dex: 'all', con: 'all', int: 'all', wis: 'all', cha: 'all' },
  abilityMethod: 'all',
  skills: 'all',
  languages: 'all',
  feats: 'all',
  items: characterItem,
  gold: 'all',
  cantrips: 'all',
  spells: 'all',
  hp: { max: 'all', current: 'all', temp: 'all' },
  xp: 'all',
  inspiration: 'all',
  hitDiceSpent: 'all',
  hitDiceSpentBy: 'all',
  levelGranted: 'all',
  deathSaves: { successes: 'all', failures: 'all' },
  trackers: { name: 'all', max: 'all', used: 'all' },
  autoUsed: 'all',
  choices: characterChoices,
  customFeatures: { name: 'all', description: 'all' },
  spellSlotsUsed: 'all',
  pactUsed: 'all',
  ammoUsed: 'all',
  overrides: { ac: 'all', speed: 'all' },
  details: { appearance: 'all', personality: 'all', ideals: 'all', bonds: 'all', flaws: 'all', backstory: 'all' },
  summary: {
    ac: 'all',
    speedFt: 'all',
    initiative: 'all',
    passivePerception: 'all',
    classLine: 'all',
    saves: { str: 'all', dex: 'all', con: 'all', int: 'all', wis: 'all', cha: 'all' },
    resistances: 'all',
    darkvision: 'all',
    skills: 'all',
    mods: { str: 'all', dex: 'all', con: 'all', int: 'all', wis: 'all', cha: 'all' },
    prof: 'all',
    slots: 'all',
    load: { carried: 'all', str: 'all', size: 'all' },
    saveAdvantage: 'all',
  },
  createdWith: 'all',
  updatedAt: 'all',
});

const rollOutcome = rules<RollOutcome>()({ target: 'all', result: 'all', damage: 'all', targetId: 'all', fell: 'all', note: 'part', detail: 'part', healed: 'all' });

export const diceRoll = rules<DiceRoll>()({
  id: 'all',
  byId: 'all',
  byName: 'all',
  label: 'all',
  groups: { sides: 'all', rolls: 'all', kept: 'all', total: 'all' },
  modifier: 'all',
  total: 'all',
  at: 'all',
  outcomes: rollOutcome,
  damageDice: { sides: 'all', rolls: 'all' },
  unseen: 'dm',
});

const area = rules<Area>()({
  id: 'all',
  tokenId: 'all',
  placedBy: 'all',
  label: 'all',
  shape: 'all',
  sizeFt: 'all',
  widthFt: 'all',
  rangeFt: 'all',
  origin: { x: 'all', y: 'all' },
  target: { x: 'all', y: 'all' },
  at: 'all',
  rounds: 'all',
  done: 'all',
  pulse: { ability: 'all', dc: 'all', damage: { count: 'all', sides: 'all' }, damageType: 'all', half: 'all' },
});

const homebrewSpecies = rules<HomebrewSpecies>()({ size: 'all', speed: 'all', darkvision: 'all', resistances: 'all', traits: { name: 'all', description: 'all' }, id: 'all', name: 'all', by: 'all', byId: 'all' });

const homebrewClass = rules<HomebrewClass>()({
  hitDie: 'all',
  primary: 'all',
  saves: 'all',
  skillCount: 'all',
  skills: 'all',
  armor: 'all',
  weapons: 'all',
  caster: 'all',
  spellAbility: 'all',
  spellList: 'all',
  features: { level: 'all', name: 'all', description: 'all' },
  subclasses: 'all',
  id: 'all',
  name: 'all',
  by: 'all',
  byId: 'all',
});

const homebrewSpell = rules<HomebrewSpell>()({
  level: 'all',
  school: 'all',
  classes: 'all',
  castingTime: 'all',
  rangeFt: 'all',
  duration: 'all',
  concentration: 'all',
  ritual: 'all',
  damage: 'all',
  save: 'all',
  attack: 'all',
  area: { shape: 'all', size: 'all' },
  description: 'all',
  id: 'all',
  name: 'all',
  by: 'all',
  byId: 'all',
});

const homebrewItem = rules<HomebrewItem>()({
  kind: 'all',
  description: 'all',
  weapon: { category: 'all', damage: 'all', type: 'all', properties: 'all', ranged: 'all', normal: 'all', long: 'all' },
  armor: { category: 'all', base: 'all' },
  id: 'all',
  name: 'all',
  by: 'all',
  byId: 'all',
});

const homebrew = rules<Homebrew>()({ species: homebrewSpecies, classes: homebrewClass, spells: homebrewSpell, items: homebrewItem });

const turnUse = rules<TurnUse>()({
  action: 'all',
  bonus: 'all',
  reaction: 'all',
  dash: 'all',
  disengage: 'all',
  dodge: 'all',
  sneak: 'all',
  attacks: 'all',
  extras: 'all',
  slot: 'all',
  deathSave: 'all',
  nick: 'all',
  light: 'all',
  paid: { dash: 'all', disengage: 'all', dodge: 'all' },
  cleave: 'all',
  cleaveFrom: 'all',
});

const combat = rules<Combat>()({
  round: 'all',
  turn: 'part',
  order: { tokenId: 'part', init: 'all' },
  moved: 'part',
  used: each(turnUse),
  surprised: 'all',
  helped: 'all',
  readied: 'all',
  defeated: { id: 'all', name: 'all', xp: 'all' },
  together: 'dm',
  apart: 'part',
});

const point = rules<Point>()({ x: 'all', y: 'all' });

const streamBit = rules<StreamBit>()({ k: 'all', x: 'all', y: 'all', r: 'all', a: 'all', why: 'all' });

const buildingPart = rules<BuildingPart>()({ x: 'all', y: 'all', w: 'all', h: 'all', a: 'all', round: 'all', roof: 'all', cut: 'all' });

const feature = rules<Feature>()({
  t: 'all',
  who: point,
  pts: point,
  w: 'all',
  ws: 'all',
  path: 'all',
  bid: 'all',
  poly: point,
  shape: 'all',
  edge: 'all',
  core: point,
  a: point,
  crop: 'all',
  bits: streamBit,
  b: point,
  kind: 'all',
  type: 'all',
  ruined: 'all',
  label: 'all',
  roof: 'all',
  id: 'all',
  parts: buildingPart,
  walls: 'all',
  spec: { seed: 'all', c: point, u: point, n: point, W: 'all', D: 'all', shape: 'all', wealth: 'all' },
  roofLook: 'all',
  storeys: 'all',
  chimneys: point,
  smoke: 'all',
  x: 'all',
  y: 'all',
  r: 'all',
  high: 'all',
  stone: 'all',
  look: 'all',
  thick: 'all',
  walk: 'all',
  lines: point,
  towers: { x: 'all', y: 'all', w: 'all', d: 'all', a: 'all' },
  gates: { x: 'all', y: 'all', a: 'all', w: 'all', len: 'all', d: 'all', over: 'all', top: 'all', jut: 'all', rooms: 'all' },
  ups: { kind: 'all', x: 'all', y: 'all', w: 'all', d: 'all', a: 'all', path: point },
  ditch: point,
  h: 'all',
  color: 'all',
  room: 'all',
  material: 'all',
  boards: 'all',
  raised: 'all',
  step: { x: 'all', y: 'all', w: 'all', a: 'all' },
  d: 'all',
  v: 'all',
  s: 'all',
  open: 'all',
  locked: 'dm',
  secret: 'all',
  round: 'all',
});

const entrance = rules<Entrance>()({ id: 'all', name: 'all', kind: 'all', building: 'all', x: 'all', y: 'all', targetId: 'all', hidden: 'all', embedded: 'all', bid: 'all' });

const placeContext = rules<PlaceContext>()({ description: 'all', mood: 'all', size: 'all', level: 'all', biome: 'all', underground: 'all', schools: 'all' });

const schoolSpot = rules<SchoolSpot>()({ kind: 'all', poly: { x: 'all', y: 'all' } });

const doorState = rules<DoorState>()({ open: 'all', locked: 'dm', broken: 'all', damage: 'dm', secret: 'dm', found: 'dm' });

const trap = rules<Trap>()({ id: 'all', kind: 'all', x: 'all', y: 'all', r: 'all', found: 'all', disarmed: 'all', sprung: 'all' });

export const place = rules<Place>()({
  schools: schoolSpot,
  id: 'all',
  name: 'all',
  kind: 'all',
  seed: 'all',
  parentId: 'all',
  parentEntranceId: 'all',
  size: { w: 'all', h: 'all' },
  ground: 'all',
  features: feature,
  walls: 'all',
  entrances: entrance,
  npcs: 'empty',
  start: point,
  context: placeContext,
  explored: 'dm',
  encounters: 'dm',
  roadside: 'all',
  doors: 'dm',
  traps: 'dm',
  loot: 'dm',
  stands: 'dm',
  indoors: 'dm',
  slot: 'dm',
  shops: 'dm',
});

export const woken = rules<Woken>()({ x: 'all', y: 'all', npc: 'dm', tokenId: 'dm' });

const houseRules = rules<HouseRules>()({ encumbrance: 'all', flanking: 'all', crits: 'all' });

const soundSettings = rules<SoundSettings>()({ ambience: 'all', music: 'all', volume: 'all', dice: 'all', paused: 'all', gap: 'all', musicVolume: 'all', placeVolume: 'all', effectsVolume: 'all', diceVolume: 'all',
  skip: 'all', reroll: 'all', song: rules<NonNullable<SoundSettings['song']>>()({ file: 'all', n: 'all' }), cue: rules<NonNullable<SoundSettings['cue']>>()({ file: 'all', n: 'all' }) });

const campaignSettings = rules<CampaignSettings>()({ miniatures: 'all', rollingDice: 'all', grid: 'all', fog: 'all', fogLook: 'all', time: 'all', daylight: 'all', weather: 'all', house: houseRules, voices: 'all', sound: soundSettings });

const partyStash = rules<PartyStash>()({ gold: 'all', items: characterItem });

const pendingXp = rules<PendingXp>()({ total: 'all', from: 'all' });

const restAsk = rules<RestAsk>()({ characterId: 'all', name: 'all', at: 'all' });

const attempt = rules<Attempt>()({
  id: 'all',
  at: 'all',
  from: 'all',
  stage: 'all',
  words: 'all',
  targetId: 'part',
  who: { tokenId: 'all', bonus: 'all', d20: 'all', total: 'all', ok: 'all', auto: 'all' },
  check: 'all',
  dc: 'part',
  showDc: 'all',
  effect: 'dm',
  ok: 'all',
  no: 'all',
  happened: 'part',
  rollIds: 'all',
});

const quest = rules<Quest>()({
  id: 'all',
  title: 'all',
  giver: 'all',
  giverId: 'all',
  text: 'all',
  reward: 'all',
  gold: 'all',
  xp: 'all',
  status: 'all',
  steps: { text: 'all', done: 'all' },
  placeId: 'all',
  paid: 'all',
  createdAt: 'all',
});

const talkLine = rules<TalkLine>()({ from: 'all', who: 'all', text: 'all', at: 'all', characterId: 'all', check: { label: 'all', total: 'all', success: 'all' } });

const conversation = rules<Conversation>()({ key: 'all', name: 'all', placeId: 'all', tokenId: 'all', lines: talkLine, attitude: 'empty', waiting: 'all', dmTook: 'all', updatedAt: 'all' });

const recap = rules<Recap>()({ title: 'all', lines: 'all' });

export const handout = rules<Handout>()({ id: 'all', title: 'all', text: 'all', image: 'all', given: 'all', createdAt: 'all' });

const regionPlace = rules<RegionPlace>()({ id: 'all', name: 'all', kind: 'all', town: 'all', x: 'all', y: 'all' });

const regionShown = rules<RegionShown>()({ seed: 'all', places: regionPlace, here: 'all', road: { from: 'all', to: 'all', x: 'all', y: 'all' } });

export const message = rules<Message>()({ id: 'all', characterId: 'all', fromDm: 'all', text: 'all', at: 'all' });

export const roomState = rules<RoomState>()({
  code: 'all',
  now: 'all',
  members: member,
  phase: 'all',
  campaign: { name: 'all' },
  table: tableSettings,
  view: { x: 'all', y: 'all' },
  board: { w: 'all', h: 'all' },
  tokens: token,
  highlight: highlight,
  characters: character,
  rolls: diceRoll,
  areas: area,
  homebrew: homebrew,
  combat: combat,
  placeId: 'all',
  placeRev: 'all',
  place: place,
  woken: woken,
  places: 'empty',
  settings: campaignSettings,
  doors: each(doorState),
  traps: trap,
  explored: 'all',
  darkvision: 'all',
  searched: 'all',
  loot: 'dm',
  party: partyStash,
  xpPending: pendingXp,
  restAsks: restAsk,
  attempts: attempt,
  deals: 'all',
  sold: 'all',
  moods: 'all',
  quests: quest,
  talks: conversation,
  recap: recap,
  log: 'dm',
  handouts: handout,
  showing: handout,
  travel: 'dm',
  region: regionShown,
  messages: message,
  keptOut: 'dm',
  playing: 'dm',
});

export const strike = rules<Strike>()({
  id: 'all',
  by: 'all',
  to: 'all',
  with: 'all',
  how: 'all',
  weapon: 'all',
  spell: 'all',
  areaId: 'all',
  damageType: 'all',
  result: 'all',
  damage: 'all',
  healed: 'all',
  fell: 'all',
  condition: 'all',
  darts: 'all',
  guard: 'all',
  together: 'all',
});
