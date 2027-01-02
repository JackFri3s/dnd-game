// Messages and data shared between the game server and every screen.

import type { Ability, AreaShape, Character } from './rules.ts';
import type { Woken } from './folk.ts';
import type { Homebrew, HomebrewKind } from './homebrew.ts';
import type { BuildingType, DoorState, Npc, Place, PlaceContext, PlaceSummary, GenerateKind } from './places.ts';
import type { Ground, Pace } from './travel.ts';
import type { TimeOfDay, Weather } from './vision.ts';
import type { Trap } from './traps.ts';
import type { Buff } from './effects.ts';
import type { CharacterItem } from './rules.ts';
import type { Loot } from './treasure.ts';
import type { Attitude, Conversation, TalkKind } from './talk.ts';
import type { Quest, QuestStatus } from './quests.ts';
export type { Character };

export type Role = 'table' | 'player' | 'dm';

/**
 * Seats around the Main Screen, clockwise, starting top-left.
 * Two seats per side. The side tells the Main Screen which way to rotate
 * text so it faces that player.
 */
export const SEATS = [
  { id: 'top-left', side: 'top' },
  { id: 'top-right', side: 'top' },
  { id: 'right-top', side: 'right' },
  { id: 'right-bottom', side: 'right' },
  { id: 'bottom-right', side: 'bottom' },
  { id: 'bottom-left', side: 'bottom' },
  { id: 'left-bottom', side: 'left' },
  { id: 'left-top', side: 'left' },
] as const;

export type SeatId = (typeof SEATS)[number]['id'];
export type Side = (typeof SEATS)[number]['side'];

export interface Member {
  id: string; // stable id kept in the device's browser, so it can reconnect
  role: Role;
  name: string;
  seat: SeatId | null; // players only
  /** The seat was given (the player didn't choose one): their text faces the bottom edge. */
  autoSeat?: boolean;
  color: string; // players only
  connected: boolean;
  /** Rolls their own real dice and types in the results. */
  physicalDice?: boolean;
  /** A second Dungeon Master, helping the first (joined with the campaign key). */
  coDm?: boolean;
  /** A player who said they are new: no class needed to walk about, and it can still be changed until their first fight. */
  isNew?: boolean;
}

export type Phase = 'lobby' | 'playing';

/** How the Main Screen is drawn at real-world size. Set by the DM during calibration. */
export interface TableSettings {
  pxPerMm: number; // screen pixels (CSS) per millimetre on the Main Screen
  hexMm: number; // how long 5 feet is on the table, in mm (1 inch = 25.4; the name is from the old hex grid)
  calibrated: boolean;
  calibrating: boolean; // the Main Screen is showing the calibration card right now
  viewport: { w: number; h: number } | null; // Main Screen size in CSS pixels
  /** How the Main Screen chooses what to show: following the party, or what the DM points at. */
  camera?: { mode: 'auto' | 'directed'; scale: number; zoom?: number }; // zoom: closer (>1) or further (<1) while following
  /** What the Main Screen shows right now (it reports this), for the frame on the DM's map. */
  shown?: { x: number; y: number; scale: number } | null;
  /** The DM has drawn the curtain: the Main Screen shows a "please wait" scene. */
  curtain?: boolean;
  /** The DM is preparing (the next session): screens wait, and new tokens start hidden. */
  prep?: boolean;
  /**
   * The Main Screen lies flat on the table with players all around it: players pick a seat,
   * and their words on it face them. Otherwise (it stands up, or lies at one end) everything
   * faces the bottom edge and nobody picks a seat.
   */
  flat?: boolean;
}

type FogLook = 'land' | 'open';
export type Daylight = 'morning' | 'midday' | 'evening';

/** How a campaign is played (the DM changes these in the game). */
export interface CampaignSettings {
  /** Real miniatures on the Main Screen: it stays at true size (5 ft = 1 inch) and only pans. */
  miniatures: boolean;
  /** Rolls are thrown as dice over the Main Screen (left out: they are). */
  rollingDice?: boolean;
  /** Faint lines of the 5 ft squares on every map (on unless the DM hides them). */
  grid?: boolean;
  /** Fog of war: players see only what their characters can see. */
  fog: boolean;
  /**
   * How the fog looks (when it's on): 'land' (the default) shows the lay of the land outdoors,
   * dimmed and grey where the party can't see, and keeps the unknown dark inside and
   * underground; 'open' shows the whole map and only leaves out the creatures nobody can see.
   */
  fogLook?: FogLook;
  time: TimeOfDay;
  /** The light of the day on the map (only the look: by the rules it's all daylight). */
  daylight?: Daylight;
  weather: Weather;
  /** Optional rules the table plays with. */
  house?: HouseRules;
  /** Who answers when a player talks to someone: the DM, or the people themselves (the DM can always step in). */
  voices?: 'dm' | 'auto';
  /** What the Main Screen plays: sounds of the place, music, and how loud (see client/src/sounds.ts). */
  sound?: SoundSettings;
}

export type Ambience = 'village' | 'market' | 'tavern' | 'home' | 'smithy' | 'temple' | 'forest' | 'river' | 'swamp' | 'sea' | 'snow' | 'cave' | 'night' | 'rain' | 'storm' | 'none';
export type Music = 'town' | 'inn' | 'travel' | 'night' | 'mystery' | 'tense' | 'battle' | 'sad' | 'off';
export interface SoundSettings {
  /** 'auto': picked from the place, the time, the weather and whether there's a fight. */
  ambience?: Ambience | 'auto';
  music?: Music | 'auto';
  /** 0–1. */
  volume?: number;
  /** Dice sounds on the Main Screen. */
  dice?: boolean;
  /** The music is paused. */
  paused?: boolean;
  /** The quiet between two pieces of music (none in a fight). */
  gap?: 'none' | 'short' | 'long';
  /** 0–1 each, times `volume`. */
  musicVolume?: number;
  placeVolume?: number;
  effectsVolume?: number;
  diceVolume?: number;
  /** What the DM asked for just now: each changes its number, and screens act on the change. */
  skip?: number;
  reroll?: number;
  /** A piece of music picked by hand, and a sound set off by hand. */
  song?: { file: string; n: number };
  cue?: { file: string; n: number };
}

/** The recordings the Main Screen plays now, by layer (none: that layer is quiet). */
export interface Playing {
  place?: string;
  /** Along with the place (the fire of an inn). */
  extra?: string;
  music?: string;
}

/** Optional and house rules, switched on by the DM. */
export interface HouseRules {
  /** Carrying weight: ignored, the 2024 capacity (over STR × 15: Speed 5 ft), or the older variant (−10/−20 ft). */
  encumbrance?: 'off' | 'capacity' | 'variant';
  /** Flanking: advantage on melee attacks when an ally is on the far side of the target. */
  flanking?: boolean;
  /** Critical hits: roll the dice twice (rules), or the extra dice count as their maximum. */
  crits?: 'double' | 'max';
}
export const HOUSE_DEFAULTS: Required<HouseRules> = { encumbrance: 'off', flanking: false, crits: 'double' };
export const DEFAULT_SETTINGS: CampaignSettings = { miniatures: false, fog: true, time: 'day', weather: 'clear' };

export type TokenKind = 'player' | 'npc' | 'monster';

export interface Token {
  id: string;
  x: number; // map units (1 unit = 5 ft)
  y: number;
  name: string;
  label: string; // 1-2 letters shown on the token
  color: string;
  kind: TokenKind;
  /** Up on the wall round a village or a town: how high, in feet (left out: on the ground). Set by the server. */
  up?: number;
  /** In a fight: how far from the middle of its squares it still stands, from before the fight (until it moves). */
  off?: { x: number; y: number };
  /** Which way it looks, in degrees (0 right, 90 down); left out: nobody turned it yet. Set by the server. */
  face?: number;
  /** The DM's only: it looks at someone the players can't see. They keep getting `face`. */
  faceDm?: number;
  ownerId: string | null; // the player who controls it (null = DM only)
  speedFt: number;
  characterId?: string; // the character this token stands for
  /** A creature someone summoned (Find Familiar…): who, and with which spell. */
  summon?: { by: string; spell: string; slotLevel?: number };
  /** Monsters and NPCs: their own numbers (player tokens use their character). */
  stats?: TokenStats;
  /** Half its hit points or less: what players get to know of a monster, instead of the number. */
  bloodied?: boolean;
  conditions?: string[]; // condition indexes, e.g. "prone", "poisoned"
  exhaustion?: number; // exhaustion level 1-6 (each: -2 to d20 rolls, -5 ft speed)
  raging?: boolean;
  /** Only the DM sees it (prepared monsters, someone hiding); players' screens don't get it. */
  hidden?: boolean;
  /** Bright light it carries, in feet (dim light as far again): a torch is 20. */
  light?: number;
  /** Conditions that end by themselves: after some rounds, or on a successful save at the end of its turns. */
  timed?: TimedEffect[];
  /** Spells working on it (Bless, Shield of Faith, Hunter's Mark on the caster…). */
  buffs?: Buff[];
  /** Rounds since it died (for Revivify, which works within a minute). */
  deadFor?: number;
  /** Shield: +5 AC until the start of its next turn. */
  shielded?: boolean;
  /** Legendary monsters: legendary actions used this round, Legendary Resistances used today. */
  legendary?: { actions: number; resist: number };
  /** The DM's only: what a monster has to wait for (its breath), until it recharges or the fight is over. */
  spent?: string[];
  /** Held by a grapple: who holds it and the DC to escape. */
  grappledBy?: { id: string; dc: number };
  /** Hidden (the Hide action): what a search has to beat to find it. */
  stealth?: number;
  /** A fallen creature that has been searched (its things taken). */
  looted?: boolean;
  /** The person (NPC card) this token stands for. */
  npcId?: string;
  /** Someone from the scenery, tapped by the DM: where they stood in it. Set by the server. */
  stood?: { x: number; y: number };
  /** People: the look that goes with their job (shared/art.ts `npcGroup`), for their picture. */
  look?: string;
  /** Gone home for the night (daily life): back in the morning. */
  away?: boolean;
  /** A player token whose player left the game: parked out of sight until they come back. */
  left?: boolean;
  /** The spell this creature is concentrating on, and what ends with it. */
  concentration?: { spell: string; areaId?: string; conditions?: { tokenId: string; condition: string }[]; rounds?: number };
  /** Weapon mastery effects on it (Sap, Slow) or held by it (Vex), see MasteryMark. */
  marks?: MasteryMark[];
}

/** Where someone means to go in a fight, or the area they are placing. */
export type Aiming =
  | { kind: 'move'; tokenId: string; to: { x: number; y: number } }
  | { kind: 'area'; area: Pick<Area, 'tokenId' | 'label' | 'shape' | 'sizeFt' | 'widthFt' | 'rangeFt' | 'origin' | 'target'> & { damage?: string } };

/**
 * What a weapon's mastery property left behind, until it is used up or runs out:
 * Sap (disadvantage on its next attack roll) and Slow (10 ft less speed) last until the start
 * of the attacker's next turn; Vex (advantage on the attacker's next attack against
 * `targetId`) lasts until the end of the attacker's next turn (`ends`: its turn ends to go).
 */
export interface MasteryMark {
  kind: 'sap' | 'slow' | 'vex';
  by: string; // the attacker's token id
  targetId?: string;
  ends?: number;
}

export interface TimedEffect {
  condition: string;
  /** What caused it (a spell's name). */
  label: string;
  /** Rounds left (counted at the end of the creature's turns); none: until removed. */
  rounds?: number;
  /** Repeats the save at the end of each of its turns; a success ends it. */
  save?: { ability: Ability; dc: number };
  /** Failing that save turns it into this condition instead (Sleep: Incapacitated, then Unconscious). */
  then?: string;
  /** Taking damage ends it (Sleep). */
  endsOnDamage?: boolean;
}

export interface TokenStats {
  hp: { current: number; max: number; temp: number };
  ac: number;
  saves: Record<Ability, number>; // total saving throw bonus per ability
  initiative: number; // initiative bonus
  resistances: string[];
  immunities: string[];
  vulnerabilities: string[];
  monster?: string; // SRD monster index
  /** Ability modifiers and skill bonuses, for checks (grapple, hide, search…). */
  mods?: Record<Ability, number>;
  skills?: Record<string, number>;
  /** Proficiency bonus (from the challenge rating). */
  prof?: number;
  /** Monsters: challenge rating, experience points and creature type (for XP and what it carries). */
  cr?: number;
  xp?: number;
  creature?: string;
  /** Size (Tiny … Gargantuan): Push only moves Large or smaller creatures. */
  size?: string;
}

/** What the party keeps together: shared loot and a gold pot. */
export interface PartyStash {
  gold: number;
  items: CharacterItem[];
}

/** A player asking the DM for a Long Rest for their character (the DM rests them, or the whole party). */
export interface RestAsk {
  characterId: string;
  name: string;
  at: number;
}

/** XP waiting to be shared after a fight (the DM decides). */
export interface PendingXp {
  total: number;
  /** What was beaten. */
  from: string[];
}

/** A running fight: initiative order, whose turn it is, and what they've used. */
export interface Combat {
  round: number; // 0 while initiative is being rolled
  turn: number; // index into order
  order: { tokenId: string; init: number | null }[];
  moved: Record<string, number>; // feet moved this turn
  used: Record<string, TurnUse>;
  /** Caught off guard when the fight started: disadvantage on initiative. */
  surprised?: string[];
  /** Help: the next attack against this creature (by id) has advantage; value: the helper. */
  helped?: Record<string, string>;
  /** Ready: what each creature is waiting for (it reacts when it happens). */
  readied?: Record<string, string>;
  /** Monsters beaten in this fight (for experience). */
  defeated?: { id: string; name: string; xp: number }[];
  /** Monsters of one kind that act at the same time, from the one whose turn it is on (DM only; left out when it's just one). */
  together?: string[];
  /** Kinds of monster the DM plays one by one: they stand apart in the turn order. */
  apart?: string[];
}

/** What a creature has used this turn (reset when its next turn starts). */
export interface TurnUse {
  action?: boolean;
  bonus?: boolean;
  reaction?: boolean;
  dash?: boolean;
  disengage?: boolean;
  dodge?: boolean;
  sneak?: boolean; // Sneak Attack used this turn
  attacks?: number; // attacks made with this turn's Attack action (Extra Attack allows more)
  extras?: number; // monsters: what their Multiattack does besides its attacks ("and uses Constrict")
  slot?: boolean; // a spell slot was expended to cast a spell this turn (only one a turn)
  deathSave?: boolean; // the death saving throw of this turn is rolled
  nick?: boolean; // Nick: the Light weapon's extra attack was part of the Attack action
  light?: boolean; // an Attack action attack this turn was made with a Light weapon (allows the off-hand attack)
  paid?: { dash?: 'action' | 'bonus'; disengage?: 'action' | 'bonus'; dodge?: 'action' }; // what Dash/Disengage/Dodge took (given back if switched off)
  cleave?: boolean; // Cleave's extra attack is made (once per turn)
  cleaveFrom?: string; // Cleave: the creature just hit (the second must be within 5 ft of it)
}
/** A spell being cast: the server checks the action it takes and spends the slot. */
export interface SpellCast {
  spell: string; // the spell's index
  slotLevel: number; // 0 for cantrips
  /** Read from a scroll, or cast as a ritual: no slot. */
  via?: 'scroll' | 'ritual';
}
type TurnUseKey = keyof TurnUse;
type ActKind = 'help' | 'hide' | 'grapple' | 'shove' | 'escape' | 'ready' | 'readied' | 'release' | 'stabilize';
export type Advantage = 'adv' | 'dis' | null;

/** What an attack or saving throw did, shown with its roll on every screen. */
export interface RollOutcome {
  target: string;
  /** 'info': nothing hit or missed, just what happened (the note), e.g. what a search found. */
  result: 'hit' | 'crit' | 'miss' | 'saved' | 'failed' | 'info';
  damage: number;
  /** Whose token it happened to, and whether this brought them down. */
  targetId?: string;
  fell?: boolean;
  note?: string; // e.g. "resisted", "down!"
  /** The numbers behind it, e.g. "d20 14 + 5 = 19 vs AC 15". */
  detail?: string;
  /** Healing: the hit points the target regained ("Ana regains 5 HP"). */
  healed?: number;
}

/**
 * Something that just happened to a creature: an attack, a spell, healing, a trap. Every screen
 * is told at once, just before the game's new state (so it still stands where it was), and only
 * about what the people there may see. They come in the order they happened, those of one roll
 * in one message; each screen notes when (`at`, see game.ts). The numbers at the creature come
 * from here, and so can anything that wants to show the blow itself.
 */
export interface Strike {
  /** The roll it came from: a Fireball strikes several creatures with one. */
  id: string;
  /** The one who did it (left out for a trap, or when players can't see who). */
  by?: string;
  to: string;
  /** "Longsword", "Fireball", the trap's name. */
  with: string;
  /** 'cast': magic that neither hurts nor heals (a blessing, a shield, where an area bursts): only for the picture. */
  how: 'melee' | 'ranged' | 'spell' | 'heal' | 'trap' | 'cast';
  /** The rules weapon or spell (item or spell index), when it is one; the area the spell filled. */
  weapon?: string;
  spell?: string;
  areaId?: string;
  damageType?: string;
  /** 'crit' is a Critical Hit. */
  result: RollOutcome['result'];
  damage: number;
  healed?: number;
  fell?: boolean;
  /** What a failed saving throw brought on ("paralyzed"). */
  condition?: string;
  /** Magic Missile: how many darts flew at this creature. */
  darts?: number;
  /** What turned the blow aside: the spell Shield, or a shield on the arm. */
  guard?: 'spell' | 'shield';
  /** Several monsters of one kind attacking together: the same for all of them. */
  together?: string;
}

/** What happens to a creature when an idea works. */
export interface AttemptEffect {
  kind: 'prone' | 'push' | 'damage'; // damage: 1d6
  targetId: string;
}

/**
 * Something that isn't on any list: a player says what they try and the DM answers with a
 * check, a yes or a no; or the DM asks one or more characters for a roll.
 */
export interface Attempt {
  id: string;
  at: number;
  from: 'player' | 'dm';
  /** 'asked': the DM decides; 'roll': waiting for the dice; 'done': everyone sees how it went. */
  stage: 'asked' | 'roll' | 'done';
  /** The player's own words, or what the DM lets them read. */
  words: string;
  targetId?: string;
  /** Who rolls (the one with the idea, or everyone the DM asked). */
  who: { tokenId: string; bonus?: number; d20?: number; total?: number; ok?: boolean; /** A save that fails by itself (Stunned, Paralyzed…). */ auto?: boolean }[];
  /** What is rolled (see checkLabel in checks.ts). */
  check?: string;
  /** The number to beat: only the DM gets it, unless they show it. Null: none. */
  dc?: number | null;
  showDc?: boolean;
  /** DM only: what happens if it works. */
  effect?: AttemptEffect;
  /** Done: whether it worked (the DM said no: `no`), and what it did. */
  ok?: boolean;
  no?: boolean;
  happened?: string;
  rollIds?: string[];
}

/** A question about someone's Reaction, on their own screen: one kind of card for all of them. */
export interface ReactionCard {
  kind: 'shield' | 'counterspell' | 'strike';
  /** Whose Reaction it is. */
  tokenId: string;
  /** An Opportunity Attack: at whom. */
  targetId?: string;
  title: string;
  /** Short sentences. */
  text: string[];
  /** The attack roll against the Armor Class now, and with Shield. */
  roll?: { hits: number; ac: number; then: number };
  cost: string;
  yes: string;
  no: string;
}

/** What an Opportunity Attack is made with (from the screen of whoever makes it). */
export type StrikeWith = Pick<Requests['combat:attack']['args'], 'label' | 'toHit' | 'damage' | 'damageBonus' | 'damageType'> & Partial<Pick<Requests['combat:attack']['args'], 'extra' | 'weapon' | 'mastery'>>;

/** A movement or range area shown around a token on every screen. */
export interface Highlight {
  tokenId: string;
  kind: 'move' | 'range' | 'spell';
  feet: number;
  longFeet?: number; // ranged weapons: long range (attacks at disadvantage)
  label?: string; // e.g. "Longbow" or "Fire Bolt"
}

/** A spell or effect area placed on the map (e.g. a Fireball), seen on every screen. */
export interface Area {
  id: string;
  tokenId: string | null; // who cast it
  placedBy: string; // member id
  label: string;
  shape: AreaShape;
  sizeFt: number;
  widthFt?: number;
  rangeFt: number | null;
  origin: { x: number; y: number };
  target: { x: number; y: number };
  at: number;
  /** Lasting areas without concentration (Grease): rounds left, counted at the end of the caster's turns. */
  rounds?: number;
  /** When an instant area (Burning Hands) was resolved: it is cleared away a moment later. */
  done?: number;
  /**
   * Areas that hurt whoever ends its turn inside (Spirit Guardians): the saving throw and its
   * damage. The caster's own side is spared. An emanation moves with its caster.
   */
  pulse?: { ability: Ability; dc: number; damage: { count: number; sides: number }[]; damageType: string; half: boolean };
}

/** A place as saved: while the party is elsewhere, its monsters, NPCs and spell areas wait in `parked`. */
export interface StoredPlace extends Place {
  parked?: { tokens: Record<string, Token>; areas: Area[] };
}

/** The part of a game that belongs to the campaign and is saved with it. */
export interface World {
  /** Every map in the campaign, and the one the party is in (board = its size). */
  places: Record<string, StoredPlace>;
  placeId: string;
  settings?: CampaignSettings;
  board: { w: number; h: number }; // map units (1 unit = 5 ft)
  tokens: Record<string, Token>;
  view: { x: number; y: number };
  highlight: Highlight | null;
  nextTokenId: number;
  characters: Record<string, Character>;
  areas: Area[];
  homebrew: Homebrew;
  combat: Combat | null;
  party?: PartyStash;
  xpPending?: PendingXp | null;
  quests?: Quest[];
  /** Conversations with the people of the world, by person. */
  talks?: Record<string, Conversation>;
  /** What happened, for the "last time on…" recap. */
  log?: LogEntry[];
  handouts?: Handout[];
  messages?: Message[];
  /** Where each place sits on the regional map (miles), and a trip broken off for a fight. */
  pins?: Record<string, { x: number; y: number }>;
  trip?: PendingTrip | null;
  /** The seed of the regional map (missing: the first place's seed). */
  region?: number;
  /** Top-level places the party has been to, and the DM's say on which places the party knows. */
  visited?: string[];
  known?: Record<string, boolean>;
  /** Game time that has passed (minutes), and when (in it) each character's last Long Rest ended. */
  clock?: number;
  longRests?: Record<string, number>;
}

/** A place on the regional map the party knows (as players and the Main Screen get it). */
export interface RegionPlace {
  id: string;
  name: string;
  kind: PlaceSummary['kind'];
  town?: boolean;
  x: number;
  y: number;
}

/** The regional map on the Main Screen: only places the party knows. */
export interface RegionShown {
  seed: number;
  places: RegionPlace[];
  /** Where the party is: a place, or (on the road) a spot between two. */
  here: string | null;
  road?: { from: string; to: string; x: number; y: number };
}

/** A trip stopped on the road for an encounter: carrying on goes the rest of the way. */
export interface PendingTrip {
  to: string;
  from: string;
  pace: Pace;
  ground: Ground;
  seed: number;
  encounters: boolean;
  /** The encounters up to this one have happened. */
  after: number;
  /** Minutes travelled before it was broken off. */
  passed?: number;
}

/** A letter, a note or a picture the DM gives to the players. */
export interface Handout {
  id: string;
  title: string;
  text: string;
  /** A picture, kept with the campaign: its id (fetched from /api/rooms/:code/images/:id). */
  image?: string;
  /** Who has been given it: character id → when. */
  given: Record<string, number>;
  createdAt: number;
}

/** A private message between the DM and one player's character. */
export interface Message {
  id: string;
  characterId: string;
  fromDm: boolean;
  text: string;
  at: number;
}

/** Something that happened, for the session recap. */
export interface LogEntry {
  at: number;
  text: string;
  /** A session started here. */
  session?: boolean;
}

/** The "last time on…" recap shown on the screens. */
export interface Recap {
  title: string;
  lines: string[];
}

/** A dice roll made through the app; shown on the Main Screen at the roller's seat. */
export interface DiceRoll {
  id: string;
  byId: string;
  byName: string;
  label: string; // e.g. "Strength (4d6, drop lowest)"
  groups: { sides: number; rolls: number[]; kept: number[]; total: number }[];
  modifier: number; // added once to the whole roll (e.g. +5 for a skill check)
  total: number; // all kept dice + modifier
  at: number;
  outcomes?: RollOutcome[]; // attacks and saves: what happened to each target
  /** The damage dice of an attack that hit, to be thrown with its d20. */
  damageDice?: { sides: number; rolls: number[] }[];
  /** DM only: the creatures in it the players couldn't see when it was rolled (see rollSeen). `by`: the one who rolled. */
  unseen?: { by?: boolean; targets: string[] };
}
interface DiceRequest {
  label: string;
  groups: { count: number; sides: number; dropLowest?: number }[];
  modifier?: number;
}

export interface CampaignSummary {
  key: string; // secret: whoever has it can open the campaign
  name: string;
  createdAt: number;
  updatedAt: number;
}

/** A save point the DM can go back to. */
export interface SnapshotInfo {
  id: string;
  name: string;
  at: number;
  auto: boolean; // made automatically (e.g. at the start of a session)
}

export interface RoomState {
  code: string;
  /** The server's clock when this was sent (client/src/clock.ts). */
  now?: number;
  members: Member[];
  phase: Phase;
  /** The campaign loaded in this game (needed before the DM can start). */
  campaign: { name: string } | null;
  table: TableSettings;
  /** Centre of what the Main Screen shows, in map units (see shared/geometry.ts). */
  view: { x: number; y: number };
  board: { w: number; h: number };
  tokens: Token[];
  highlight: Highlight | null;
  characters: Character[];
  rolls: DiceRoll[]; // the latest rolls, newest first
  areas: Area[];
  homebrew: Homebrew;
  combat: Combat | null;
  /** The place the party is in. Changes with `placeRev`; left out when this device already has it. */
  placeId: string;
  placeRev: number;
  place?: Place;
  /**
   * Sent instead of `place` when all that changed since the last version is that someone in the
   * scenery came to life: the screen makes that change to its map itself (see withoutFigure).
   */
  woken?: Woken;
  /** DM only: every place in the campaign. */
  places: PlaceSummary[];
  settings: CampaignSettings;
  /** Doors of the current place opened, closed (and, for the DM, locked) during play. */
  doors: Record<string, DoorState>;
  /** Traps here: all of them for the DM, the ones found (or sprung) for everyone else. */
  traps?: Trap[];
  /** What the party has explored here (see shared/vision.ts). Left out when this device already has it. */
  explored?: Record<string, string>;
  /** Darkvision of each player token, in feet. */
  darkvision?: Record<string, number>;
  /** Containers here that have been searched (keys, see shared/treasure.ts). */
  searched?: string[];
  /** DM only: what the DM has put in containers here, by key. */
  loot?: Record<string, Loot>;
  party: PartyStash;
  xpPending: PendingXp | null;
  /** Players waiting for the DM to say yes to a Long Rest. */
  restAsks: RestAsk[];
  /** Things being tried, and rolls the DM asked for (left out when there are none). */
  attempts?: Attempt[];
  /** Haggled deals at the shops here: shop key → character id → −0.1 (10% off)… */
  deals?: Record<string, Record<string, number>>;
  /** Limited goods sold at the shops here: shop key → item index → how many. */
  sold?: Record<string, Record<string, number>>;
  /** How shopkeepers here feel about each character, as a price change: shop key → character id → +0.2… */
  moods?: Record<string, Record<string, number>>;
  /** Quests (players: the ones they've been given). */
  quests: Quest[];
  /** Conversations with people in this place (players: without the DM's notes). */
  talks: Conversation[];
  /** The recap, while the DM shows it. */
  recap: Recap | null;
  /** DM only: the latest of what happened. */
  log?: LogEntry[];
  /** Handouts: all of them for the DM, the ones given to your character for a player. */
  handouts: Handout[];
  /** The handout shown on the Main Screen. */
  showing: Handout | null;
  /** DM only: the regional map's pins, a trip broken off on the road, and the map's seed (shared/region.ts). */
  travel?: {
    pins: Record<string, { x: number; y: number }>;
    trip: PendingTrip | null;
    region: number;
    /** Whether each place is known to the party (shown on the Main Screen's map). */
    known: Record<string, boolean>;
    /** The DM shows the regional map on the Main Screen. */
    shown: boolean;
  };
  /** The regional map as the party knows it, while it is on the Main Screen (else null). */
  region?: RegionShown | null;
  /** Private messages: all of them for the DM, your character's for a player. */
  messages: Message[];
  /** DM only: players removed and kept out of this game until the DM lets them back in. */
  keptOut?: { id: string; name: string }[];
  /** DM only: what the Main Screen plays, so the DM's device can play the same (null: it plays nothing). */
  playing?: Playing | null;
}

/** Standard CSS pixels per mm (96 per inch): used until the Main Screen is calibrated. */
export const DEFAULT_PX_PER_MM = 96 / 25.4;
export const DEFAULT_HEX_MM = 25.4;
export const CARD_MM = { w: 85.6, h: 53.98 }; // bank/credit card (ISO/IEC 7810 ID-1)

/** Muted colours so players can tell their tokens apart on an otherwise greyscale screen. */
export const PLAYER_COLORS = [
  '#a8574f', '#4f6fa8', '#5a8a63', '#a8894f',
  '#7d5fa0', '#4f9494', '#a05f82', '#6b6b6b',
];

export const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O: easy to read off a screen
export const CODE_LENGTH = 4;
export const MAX_NAME_LENGTH = 24;

// ---------------------------------------------------------------------------
// HTTP
// A device says who it is with its secret key (worker/devices.ts); everyone else only sees member ids.
//   POST /api/rooms            { key, old? }  -> { code }       (Main Screen creates a game)
//   GET  /api/rooms/:code                    -> RoomPeek        (look at a game before joining)
//   POST /api/rooms/:code/carry { code, key } -> { id, name }   (carry over from another device)
// WebSocket
//   /ws/:code                  one connection per device per game
// ---------------------------------------------------------------------------

/** A game as someone sees it who only has its code. */
export interface RoomPeek {
  code: string;
  campaign: { name: string } | null;
  table: { flat?: boolean };
  /** Who runs it, and which seats are taken. */
  members: { id: string; role: 'dm' | 'player'; name?: string; coDm?: boolean; seat?: SeatId | null }[];
}

/** Requests a device can send over the WebSocket, and what each one answers. */
export interface Requests {
  // A second DM joins as co-DM with the campaign's key (or when the campaign is already on their device).
  join: { args: { role: 'player' | 'dm'; name: string; seat: SeatId | null; coDmKey?: string; isNew?: boolean }; result: { member: Member } };
  rejoin: { args: Record<string, never>; result: { member: Member } };
  leave: { args: Record<string, never>; result: null };
  /** A player: a code that makes another device (the installed app, a new phone) theirs. Works once, for a few minutes. */
  'member:carry': { args: Record<string, never>; result: { code: string } };
  'seat:change': { args: { seat: SeatId }; result: null };
  'dm:kick': { args: { memberId: string; keepOut?: boolean }; result: null };
  'dm:letBackIn': { args: { memberId: string }; result: null };
  'dm:lead': { args: Record<string, never>; result: null }; // a co-DM becomes the main DM
  // DM: start the campaign, or go back to the lobby (e.g. to show the join code again)
  'game:phase': { args: { phase: Phase }; result: null };
  // DM (or the Main Screen itself): calibration
  'table:calibrate': {
    args: { pxPerMm?: number; hexMm?: number; calibrating?: boolean; done?: boolean };
    result: null;
  };
  // Main Screen reports its size so the DM can see what it shows
  'sound:playing': { args: { playing: Playing | null }; result: null }; // Main Screen: the recordings it plays now
  'table:viewport': { args: { w: number; h: number; shown?: { x: number; y: number; scale: number } | null }; result: null };
  // DM: show this on the Main Screen (switches it to "directed"); scale only without miniatures
  'view:set': { args: { x: number; y: number; scale?: number }; result: null };
  // DM: the Main Screen follows the party by itself, or shows what the DM points at
  'view:mode': { args: { mode: 'auto' | 'directed'; zoom?: number }; result: null };
  'campaign:settings': { args: { settings: Partial<CampaignSettings> }; result: null }; // DM
  'table:curtain': { args: { on: boolean }; result: null }; // DM
  'table:flat': { args: { on: boolean }; result: null }; // DM: the Main Screen lies flat on the table
  'game:prep': { args: { on: boolean }; result: null }; // DM: preparing mode
  'token:hidden': { args: { tokenId: string; hidden: boolean }; result: null }; // DM
  'token:reveal-all': { args: Record<string, never>; result: null }; // DM: show every hidden token
  /** Open or close a door (players: within reach, and not locked). */
  'door:toggle': { args: { doorId: string; tokenId?: string }; result: { open: boolean } };
  'door:lock': { args: { doorId: string; locked: boolean }; result: null }; // DM
  'explore:search': { args: { tokenId: string }; result: { roll: DiceRoll; found: string[] } }; // the Search action
  /** Search a chest, barrel, desk… (key) or a fallen creature (bodyId): what's found goes to the character. */
  'loot:search': { args: { tokenId: string; key?: string; bodyId?: string }; result: { roll: DiceRoll; found: { gold: number; items: CharacterItem[] } } };
  /** DM: decide what's in a container (or, with clear, let it be rolled again / searched again). */
  'loot:set': { args: { key: string; gold?: number; items?: CharacterItem[]; clear?: boolean }; result: null };
  // ---- shops (the shop is the building the character stands in) ----
  'shop:buy': { args: { tokenId: string; index: string; qty: number }; result: { paid: number } };
  'shop:sell': { args: { tokenId: string; item: number; qty: number }; result: { got: number } };
  'shop:haggle': { args: { tokenId: string }; result: { roll: DiceRoll } };
  // ---- the party's shared things, and giving things to each other ----
  'party:put': { args: { characterId: string; item?: number; qty?: number; gold?: number }; result: null };
  'party:take': { args: { characterId: string; item?: number; qty?: number; gold?: number }; result: null };
  'party:split': { args: Record<string, never>; result: null }; // DM: share the party's gold out evenly
  'party:add': { args: { gold?: number; items?: CharacterItem[] }; result: null }; // DM: a reward for the party
  'item:give': { args: { fromId: string; toId: string; item?: number; qty?: number; gold?: number }; result: null };
  // ---- quests ----
  'quest:save': { args: { quest: Partial<Quest> & { title: string } }; result: { questId: string } }; // DM (new without id)
  'quest:make': { args: { giverId?: string }; result: { questId: string } }; // DM: one made up from this place
  'quest:delete': { args: { questId: string }; result: null }; // DM
  /** DM: any change; players: take on an offered quest, or tick a step. Done pays the reward. */
  'quest:update': { args: { questId: string; status?: QuestStatus; step?: number }; result: null };
  // ---- talking to people ----
  'talk:say': { args: { tokenId: string; npcTokenId: string; kind: TalkKind; text?: string }; result: { roll: DiceRoll | null } };
  'talk:reply': { args: { key: string; text: string }; result: null }; // DM: speak as the person (or a note: as 'dm')
  'talk:take': { args: { key: string; on: boolean }; result: null }; // DM: answer this one yourself
  'talk:attitude': { args: { key: string; characterId: string; attitude: Attitude }; result: null }; // DM
  // ---- the recap ----
  'recap:show': { args: { on: boolean }; result: null }; // DM
  'log:add': { args: { text: string }; result: null }; // DM: a note for the recap
  // DM: write a handout (a picture comes as a data: URL, made small by the device first; null removes it)
  'handout:save': { args: { handout: { id?: string; title: string; text: string }; image?: string | null }; result: { id: string } };
  'handout:delete': { args: { handoutId: string }; result: null }; // DM
  // DM: show it on the Main Screen, or give it to everyone or one character (it pops up on their phone)
  'handout:give': { args: { handoutId: string; to: 'table' | 'everyone' | string }; result: null };
  'handout:hide': { args: Record<string, never>; result: null }; // DM: take it off the Main Screen
  'travel:pin': { args: { placeId: string; x: number; y: number }; result: null }; // DM: move a place on the regional map
  'travel:map': { args: { seed: number }; result: null }; // DM: draw a new regional map
  'travel:show': { args: { on: boolean }; result: null }; // DM: the regional map on the Main Screen, or not
  'travel:known': { args: { placeId: string; known: boolean }; result: null }; // DM: whether the party knows a place
  // DM: travel to a place (the plan is made from the seed, as the DM's preview); stopAt: stop for that encounter
  'travel:go': { args: { placeId: string; pace: Pace; ground: Ground; seed: number; encounters: boolean; stopAt?: number }; result: null };
  'travel:resume': { args: Record<string, never>; result: null }; // DM: carry on after a fight on the road
  'travel:cancel': { args: Record<string, never>; result: null };
  // A private message: a player writes to the DM (as their character), the DM to one character
  'msg:send': { args: { characterId: string; text: string }; result: null };
  // ---- experience ----
  /** DM: give XP (each) to these characters; clears the XP waiting from a fight. */
  'xp:award': { args: { amount: number; characterIds: string[] }; result: null };
  'xp:dismiss': { args: Record<string, never>; result: null };
  'trap:disarm': { args: { tokenId: string; trapId: string }; result: { roll: DiceRoll; success: boolean } };
  'trap:add': { args: { kind: string; x: number; y: number }; result: { trapId: string } }; // DM
  'trap:update': { args: { trapId: string; found?: boolean; rearm?: boolean; remove?: boolean }; result: null }; // DM
  'door:secret': { args: { doorId: string; secret: boolean }; result: null }; // DM
  'door:repair': { args: { doorId: string }; result: null }; // DM: mend a broken door
  'door:force': { args: { doorId: string; tokenId: string; how: 'force' | 'pick' }; result: { roll: DiceRoll; success: boolean } };
  'door:smash': {
    args: { doorId: string; attackerId: string; label: string; toHit: number; damage: { count: number; sides: number }[]; damageBonus: number; damageType: string; weapon?: string; bonusAction?: boolean; anyway?: boolean };
    result: { roll: DiceRoll };
  };
  'token:move': { args: { tokenId: string; x: number; y: number }; result: null };
  'token:light': { args: { tokenId: string; light: number }; result: null }; // light a torch (feet of bright light; 0 = none)
  'fog:reset': { args: { reveal: boolean }; result: null }; // DM: forget what was explored here, or show all of it
  // DM: add or remove NPC/monster tokens
  'folk:wake': { args: { placeId: string; x: number; y: number; to?: { x: number; y: number } }; result: { tokenId: string; npcId: string } }; // DM: someone standing about becomes a real person
  'token:add': { args: { name: string; color: string; kind: TokenKind; x?: number; y?: number; stats?: TokenStats; speedFt?: number; npcId?: string }; result: { tokenId: string } };
  // DM (any token) or the token's player: hit points and conditions
  'token:hp': { args: { tokenId: string; change: number; temp?: number }; result: null }; // negative = damage
  'token:conditions': { args: { tokenId: string; conditions: string[] }; result: null };

  // ---- combat ----
  'combat:start': { args: { tokenIds: string[]; surprised?: string[] }; result: null }; // DM
  /** Other actions: Help, Hide, Grapple, Shove, escape a grapple, Ready (and use a readied action). */
  'spell:effect': { args: { casterId: string; spell: string; targetIds: string[]; slotLevel: number; cast?: SpellCast }; result: { roll: DiceRoll | null } };
  'monster:legendary': { args: { tokenId: string; actions?: number; resist?: number }; result: null }; // DM: legendary uses
  'token:timed': { args: { tokenId: string; condition: string; rounds: number | null }; result: null }; // DM: how long a condition lasts
  'combat:act': {
    args: { what: ActKind; tokenId: string; targetId?: string; shove?: 'push' | 'prone'; text?: string };
    result: { roll: DiceRoll | null };
  };
  'combat:initiative': { args: { tokenId: string; value?: number }; result: { init: number } }; // value omitted = roll
  'combat:begin': { args: Record<string, never>; result: null }; // DM: rolls anyone missing, round 1
  'combat:next': { args: { of?: string; together?: boolean }; result: null }; // DM or whoever's turn it is (`of`: whose turn it ends, `together`: DM, the whole group whose turn it is)
  /** DM: the monsters of one kind whose turn it is move and attack, one after another (see Combat.together). */
  'combat:together': {
    args: { rows: { attackerId: string; targetId: string; moveTo?: { x: number; y: number }; attacks: (StrikeWith & { melee?: boolean; rangeFt?: number; longFt?: number })[] }[] };
    result: { rows: { attackerId: string; targetId: string; hits: { total: number; result: RollOutcome['result']; damage: number }[]; note?: string }[]; targets: { id: string; before: number | null; after: number | null }[] };
  };
  'combat:apart': { args: { tokenId: string; apart: boolean }; result: null }; // DM: play this kind of monster one by one, or together again
  'combat:end': { args: Record<string, never>; result: null }; // DM
  'combat:use': { args: { tokenId: string; what: TurnUseKey; value: boolean }; result: null };
  'combat:rage': { args: { tokenId: string; on: boolean }; result: null };
  'combat:deathsave': { args: { tokenId: string }; result: { roll: DiceRoll } };
  /** Fighter's Second Wind: a Bonus Action to regain 1d10 + Fighter level HP (uses per the Fighter table). */
  'combat:second-wind': { args: { tokenId: string }; result: { roll: DiceRoll } };
  // ---- resting and recovery ----
  /** Spend one Hit Die of this size during a Short Rest: roll it, plus the CON modifier, in HP back. */
  'rest:hitdie': { args: { characterId: string; sides: number }; result: { roll: DiceRoll } };
  /** A Short Rest (1 hour) for one character: features that recharge come back. Not in a fight. */
  'rest:short': { args: { characterId: string }; result: null };
  /** After a fight: spend a minute to pick up half the ammunition this character used in it. */
  'ammo:pickup': { args: { characterId: string }; result: null };
  /** A player asks the DM for a Long Rest. */
  'rest:ask': { args: { characterId: string }; result: null };
  /** DM: these characters finish a Long Rest (8 hours, at most one in 24 hours). */
  'rest:long': { args: { characterIds: string[] }; result: null };
  'rest:decline': { args: { characterId: string }; result: null }; // DM: not now
  /** DM: let a character level up without the XP (milestone levelling), or take it back. */
  'character:grant-level': { args: { characterId: string; on: boolean }; result: null };
  /** Drink or give a potion, or read a spell scroll (it's used up). Potions: a Bonus Action. */
  /** Revivify, Raise Dead…, and Spare the Dying. */
  /** Find Familiar, Animate Dead…: creatures that appear next to the caster, controlled by its player. */
  'spell:summon': { args: { casterId: string; spell: string; slotLevel: number; monster: string; name: string; stats: TokenStats; speedFt: number; count: number; cast?: SpellCast }; result: null };
  'spell:revive': { args: { casterId: string; spell: string; targetId: string; slotLevel?: number; cast?: SpellCast }; result: { roll: DiceRoll | null } };
  /** A player gives up their character (dead, or retired): it stays in the game, without a player. */
  // A newcomer standing at a place that teaches a class becomes that class.
  'school:learn': { args: { character: Character }; result: null };
  'character:retire': { args: { characterId: string }; result: null };
  'item:use': { args: { tokenId: string; item: number; targetId?: string; resist?: string }; result: { roll: DiceRoll | null } };
  'combat:heal': { args: { healerId: string | null; targetId: string; label: string; dice: { count: number; sides: number }[]; bonus: number; cast?: SpellCast }; result: { roll: DiceRoll } };
  /** Start (or, with spell null, drop) concentration; a new spell ends the old one. */
  'combat:concentrate': { args: { tokenId: string; spell: string | null; areaId?: string; cast?: SpellCast }; result: null };
  /** Spiritual Weapon: cast it next to a creature and attack (cast), or move it and attack again (a Bonus Action). */
  'spell:weapon': { args: { casterId: string; targetId: string; toHit: number; damageBonus: number; cast?: SpellCast }; result: { roll: DiceRoll } };
  /** Magic Missile: darts that always hit, shared out between creatures (target ids, one per dart). */
  'spell:missile': { args: { casterId: string; targetIds: string[]; cast: SpellCast }; result: { roll: DiceRoll } };
  /** DM: time passes (minutes): spells, conditions and areas with a duration run down and end. */
  'time:pass': { args: { minutes: number }; result: null };
  /** A spell with nothing to roll (Light, Mage Armor…): uses its action and slot. Misty Step: `to`, where it teleports. */
  'combat:cast': { args: { tokenId: string; cast: SpellCast; to?: { x: number; y: number } }; result: null };
  'token:exhaustion': { args: { tokenId: string; level: number }; result: null };
  /** An attack roll against a target's AC; on a hit the damage is rolled and applied. */
  'combat:attack': {
    args: {
      attackerId: string;
      targetId: string;
      label: string;
      toHit: number;
      damage: { count: number; sides: number }[];
      damageBonus: number;
      damageType: string;
      extra?: { count: number; sides: number; type: string }[]; // more damage on a hit (e.g. "plus 2d4 Fire")
      melee?: boolean; // within 5 ft: matters for prone targets and automatic critical hits
      advantage?: Advantage; // chosen by the player/DM; conditions are added by the server
      sneakAttack?: { count: number; sides: number }; // rogues, once per turn
      concentration?: string; // the spell needs concentration
      ignoreCover?: boolean; // the DM says cover doesn't count this time
      bonusAction?: boolean; // an off-hand attack (Light weapons)
      cast?: SpellCast; // a spell attack (Fire Bolt): its action and slot instead of the Attack action
      /** Eldritch Blast's beams, Scorching Ray's rays: the targets of the attacks after the first. */
      moreTargetIds?: string[];
      rangeFt?: number; // a ranged attack's normal range, and its long one if it has it (Disadvantage beyond the normal one)
      longFt?: number;
      weapon?: string; // the rules weapon (item index): its mastery property if the attacker has mastered it
      mastery?: boolean; // use the mastery property (Push and Topple are a choice); default yes
      cleave?: boolean; // Cleave's extra attack against a second creature
      nick?: boolean; // Nick: a Light weapon's extra attack as part of the Attack action
      anyway?: boolean; // the DM lets a monster attack though it has used that up
      legendary?: boolean; // DM: it takes one of its Legendary Actions
    };
    /** cleaveFrom: the hit allows Cleave's extra attack (on a creature within 5 ft of this one). */
    result: { roll: DiceRoll; cleaveFrom?: string };
  };
  /** A saving throw for one or more targets; damage on a failure (half on a success if `half`). */
  'combat:save': {
    args: {
      attackerId: string | null;
      targetIds: string[];
      label: string;
      ability: Ability;
      dc: number;
      damage: { count: number; sides: number }[];
      damageBonus: number;
      damageType: string;
      half: boolean;
      breath?: boolean; // Dragonborn Breath Weapon: the server works out DC and damage, and counts the use
      condition?: string; // given on a failed save (e.g. "paralyzed")
      concentration?: string; // the spell needs concentration (conditions end with it)
      areaId?: string;
      /** How long the condition lasts: rounds (1 minute = 10), and whether the target repeats the save each turn. */
      lasting?: { rounds?: number; repeatSave?: boolean };
      cast?: SpellCast;
      anyway?: boolean; // the DM lets a monster do it though it has used that up
    };
    result: { roll: DiceRoll };
  };
  'token:remove': { args: { tokenId: string }; result: null };
  // Shows the other screens what this one is choosing (light: nothing is saved, only that is sent)
  'aim:show': { args: { aim: Aiming | null }; result: null };
  'highlight:set': { args: { highlight: Highlight | null }; result: null };
  // DM: hand a player token to another player (e.g. they use a different phone this time)
  'token:assign': { args: { tokenId: string; memberId: string | null }; result: null };

  // ---- characters ----
  // Players save their own character; the DM can save any (e.g. pre-made ones).
  'character:save': { args: { character: Character }; result: { id: string } };
  'character:delete': { args: { characterId: string }; result: null };
  'character:assign': { args: { characterId: string; memberId: string | null }; result: null }; // DM
  /** A player back on a new phone takes their own character (or, if that can't be told, the DM is asked). */
  'character:claim': { args: { characterId: string }; result: { claimed: false } }; // (a page from before this only asked the DM reads `claimed`)
  // ---- custom content (anyone can add; the DM or the maker can change or delete) ----
  'homebrew:save': { args: { kind: HomebrewKind; entry: Record<string, unknown> }; result: { entryId: string } };
  'homebrew:delete': { args: { kind: HomebrewKind; entryId: string }; result: null };
  // ---- spell and effect areas on the map ----
  'area:add': { args: { area: Omit<Area, 'id' | 'placedBy' | 'at' | 'done'>; cast?: SpellCast }; result: { id: string } };
  'area:remove': { args: { areaId: string }; result: null };
  // ---- art from the packs: a pass for this device to download it (null: the art is switched off) ----
  'art:ticket': { args: Record<string, never>; result: { ticket: string | null } };
  // ---- real dice: the server asks ("dice:ask") and the person answers with what they rolled ----
  'member:dice': { args: { physical: boolean }; result: null };
  'dice:answer': { args: { askId: string; values: number[][] | null; choice?: string; attack?: StrikeWith }; result: null }; // null: let the server roll; choice: a reaction picked (or 'no')
  // ---- something else: an idea for the DM, or a roll the DM asks for ----
  'try:ask': { args: { tokenId: string; words: string; targetId?: string }; result: null };
  'try:cancel': { args: { attemptId: string }; result: null }; // the player takes it back, or the DM drops it
  'try:decide': { args: { attemptId: string; answer: 'yes' | 'no' | 'roll'; check?: string; dc?: number | null; showDc?: boolean; effect?: AttemptEffect; free?: boolean }; result: null }; // DM
  /** DM: these characters roll. `secret`: rolled for them, only the DM gets the results. */
  'try:request': { args: { tokenIds: string[]; check: string; dc?: number | null; showDc?: boolean; words?: string; secret?: boolean }; result: { results: { tokenId: string; total: number; ok?: boolean }[] } };
  'try:roll': { args: { attemptId: string; tokenId: string }; result: null };
  'reaction:skip': { args: { askId: string }; result: null }; // DM: go on without waiting for this Reaction
  'combat:casting': { args: { tokenId: string; anyway?: boolean }; result: { stopped: boolean } }; // DM: this monster casts a spell (someone may Counterspell it)
  // ---- dice (rolled by the server, so everyone can trust them) ----
  'dice:roll': { args: DiceRequest; result: { roll: DiceRoll } };

  // ---- campaigns (DM only) ----
  'campaign:list': { args: Record<string, never>; result: { campaigns: CampaignSummary[]; current: string | null } };
  'campaign:create': { args: { name: string }; result: { campaign: CampaignSummary } };
  'campaign:load': { args: { key: string }; result: null };
  'campaign:add': { args: { key: string }; result: { campaign: CampaignSummary } }; // open on another DM device
  'campaign:forget': { args: { key: string }; result: null }; // remove from this device's list
  'campaign:rename': { args: { name: string }; result: null };
  'campaign:snapshots': { args: Record<string, never>; result: { snapshots: SnapshotInfo[] } };
  'campaign:snapshot': { args: { name: string }; result: { snapshot: SnapshotInfo } };
  'campaign:restore': { args: { snapshotId: string }; result: null };
  'campaign:delete-snapshot': { args: { snapshotId: string }; result: null };
  'campaign:export': { args: Record<string, never>; result: { data: unknown; name: string } };
  'campaign:import': { args: { data: unknown }; result: { campaign: CampaignSummary } };

  // ---- places (procedural maps) ----
  /**
   * DM: make a new place from a seed (everyone's generator gives the same result).
   * With entranceId it is what lies behind that entrance of the current place.
   */
  'place:generate': {
    args: { kind: GenerateKind; seed: number; context: PlaceContext; name?: string; building?: BuildingType; entranceId?: string; go?: boolean };
    result: { placeId: string };
  };
  'place:go': { args: { placeId: string }; result: null }; // DM: the party moves there
  /** Go through an entrance of the current place (DM), or ask the DM to (players). */
  'place:enter': { args: { entranceId: string }; result: null };
  'place:update': {
    args: {
      placeId: string;
      name?: string;
      description?: string;
      npcs?: Npc[];
      encounters?: Place['encounters'];
      entrance?: { entranceId: string; name?: string; hidden?: boolean };
    };
    result: null;
  };
  'place:delete': { args: { placeId: string }; result: null }; // with everything inside it
  // ---- the DM's undo log and the nightly backups ----
  'dm:undo': { args: Record<string, never>; result: { label: string } };
  'campaign:backups': { args: Record<string, never>; result: { backups: { id: string; at: number; size: number }[] } };
  /** A nightly backup comes back as a new campaign (a copy), so nothing is overwritten. */
  'campaign:restore-backup': { args: { backupId: string }; result: { campaign: CampaignSummary } };
  /** DM: the map drawn by hand (what's on it, its walls and its ways in and out). */
  'place:map': { args: { placeId: string; features: Place['features']; walls: Place['walls']; entrances: Place['entrances']; slot?: Place['slot'] }; result: null };
}
export type RequestName = keyof Requests;

// Note: request arguments must not use the field names "id" or "type": those belong to the message.
export type ClientMessage = {
  [K in RequestName]: { id: number; type: K } & Requests[K]['args'];
}[RequestName];

export type ServerMessage =
  | { type: 'reply'; id: number; ok: true; data: unknown }
  | { type: 'reply'; id: number; ok: false; error: string; broken?: true } // broken: a fault, not the game saying no
  | { type: 'busy'; id: number } // that request is still waiting for someone's dice or answer
  | { type: 'room:state'; state: RoomState }
  | { type: 'version'; version: string; you: string } // the first message: which build the server is, and this device's member id
  | { type: 'notice'; text: string }
  | { type: 'dice'; roll: DiceRoll }
  | { type: 'strikes'; strikes: Strike[]; /** This group (Strike.together) has made its last attack. */ ended?: string }
  /** What someone is about to do, while they still choose (null: no longer). */
  | { type: 'aim'; by: string; aim: Aiming | null }
  | { type: 'room:kicked' }
  | { type: 'undo'; items: { label: string; at: number }[] } // DM only: what can be undone, newest first
  | { type: 'dice:ask'; askId: string; label: string; groups: { sides: number; count: number }[]; reaction?: ReactionCard } // roll your real dice, or take a Reaction or not
  | { type: 'dice:wait'; askId: string; name: string; what: string } // the fight waits for this creature's Reaction (DM and Main Screen)
  | { type: 'dice:done'; askId: string }; // that roll was answered (or timed out)

/** WebSocket close codes with a special meaning (the client should not reconnect). */
export const CLOSE_REPLACED = 4000; // the same device opened the game somewhere else
export const CLOSE_KICKED = 4001; // the DM removed this player
export const CLOSE_NO_ROOM = 4004; // this game doesn't exist

// Compile-time check: no request may use "id" or "type" as an argument name
// (they would overwrite the message's own fields). A clash names the request here.
type ClashingRequest = { [K in RequestName]: Extract<keyof Requests[K]['args'], 'id' | 'type'> extends never ? never : K }[RequestName];
/** @public Only a compile-time check: nothing reads it. */
export const NO_CLASHING_ARGS: [ClashingRequest] extends [never] ? true : ClashingRequest = true;
