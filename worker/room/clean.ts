import { BIOMES } from '../../shared/biomes.ts';
import srd from '../../client/src/rules/srd-2024.json' with { type: 'json' };
import { SKILLS } from '../../shared/checks.ts';
import { MAX_NPCS } from '../../shared/folk.ts';
import type { Point } from '../../shared/geometry.ts';
import { asSpellScroll } from '../../shared/magic.ts';
import { DAMAGE_TYPES, type HomebrewKind, SCHOOLS, WEAPON_PROPERTIES } from '../../shared/homebrew.ts';
import { BRIDGE_KINDS, BUILDING_TYPES, PATCH_KINDS, PUDDLE_KINDS, ROOF_LOOKS, SCHOOL_KINDS, FENCE_LOOKS, SQUARE_SHAPES, STREAM_BITS, STREAM_WHYS, TREE_KINDS, type Boards, type BridgeKind, type FenceLook, type StreamBit, type Npc, type PlaceContext, type RoofLook, type SquareShape, type TreeKind } from '../../shared/places.ts';
import { type Character, MAX_NAME_LENGTH, type Playing, type SoundSettings, type SpellCast, type StoredPlace, type TokenStats } from '../../shared/protocol.ts';
import { type Quest, type QuestStatus, STATUS_TEXT } from '../../shared/quests.ts';
import { ABILITIES, type Ability, BACKGROUND_TOOL_CHOICE, type CharacterItem } from '../../shared/rules.ts';
import { roundGp } from '../../shared/treasure.ts';
import { isUndergroundKind } from '../../shared/underground.ts';
import { GameError, type StoredMember, type StoredRoom } from './types.ts';

/** A string from a device, cut to `max` characters ('' if it isn't one). */
const str = (v: unknown, max = 60) => (typeof v === 'string' ? v.slice(0, max) : '');

/** A whole number from a device, kept between `min` and `max` (`dflt` if it isn't a number). */
const int = (v: unknown, min: number, max: number, dflt = min) => (Number.isFinite(Number(v)) ? Math.min(max, Math.max(min, Math.round(Number(v)))) : dflt);

export const KEY_LENGTH = 10;

export function requireRole(me: StoredMember | undefined, ...roles: StoredMember['role'][]) {
  if (!me || !roles.includes(me.role)) {
    throw new GameError(roles.includes('dm') ? 'Only the Dungeon Master can do that.' : 'Not allowed.');
  }
}

/** Changing which campaign is played (or going back in it) is for the main DM, not a co-DM. */
export function requireMainDm(me: StoredMember) {
  if (me.coDm) throw new GameError('Only the main Dungeon Master can do that.');
}

/** Anyone in the game except the Main Screen. */
export function requirePerson(me: StoredMember | undefined): asserts me is StoredMember {
  if (!me || me.role === 'table') throw new GameError('Not allowed.');
}

/** The DM may do it with anything; a player only with what is theirs. */
export function requireDmOrOwner(me: StoredMember | undefined, ownerId: string | null | undefined, message = 'Not allowed.'): asserts me is StoredMember {
  if (me?.role !== 'dm' && !(me?.role === 'player' && ownerId === me.id)) throw new GameError(message);
}

export function requireCampaign(room: StoredRoom) {
  if (!room.campaign) throw new GameError('No campaign is loaded.');
  return room.campaign;
}

export function num(value: unknown, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new GameError('Invalid number.');
  return Math.min(max, Math.max(min, n));
}

export function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

export function cleanName(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, MAX_NAME_LENGTH) : '';
}

export function cleanTitle(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, 60) : '';
}

export function cleanKey(value: unknown): string {
  const key = typeof value === 'string' ? value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
  if (key.length !== KEY_LENGTH) throw new GameError('A campaign key has 10 letters and numbers.');
  return key;
}

const AMBIENCES = ['village', 'market', 'tavern', 'home', 'smithy', 'temple', 'forest', 'river', 'swamp', 'sea', 'snow', 'cave', 'night', 'rain', 'storm', 'none', 'auto'] as const;

const MUSICS = ['town', 'inn', 'travel', 'night', 'mystery', 'tense', 'battle', 'sad', 'off', 'auto'] as const;

/** A recording's name (worker/sound.ts serves no other). */
const recording = (v: unknown) => (typeof v === 'string' && /^snd-[a-z0-9-]{1,60}\.mp3$/.test(v) ? v : undefined);
const GAPS = ['none', 'short', 'long'] as const;

export function cleanSound(s: SoundSettings): SoundSettings {
  const level = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : undefined);
  const count = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : undefined);
  const levels = (['musicVolume', 'placeVolume', 'effectsVolume', 'diceVolume'] as const).flatMap((k) => (level(s[k]) === undefined ? [] : [[k, level(s[k])]]));
  const picked = (['song', 'cue'] as const).flatMap((k) => {
    const file = recording(s[k]?.file);
    const n = count(s[k]?.n);
    return file && n !== undefined ? [[k, { file, n }]] : [];
  });
  return {
    ...Object.fromEntries([...levels, ...picked]),
    ...(typeof s.paused === 'boolean' ? { paused: s.paused } : {}),
    ...(GAPS.find((g) => g === s.gap) ? { gap: s.gap } : {}),
    ...(count(s.skip) !== undefined ? { skip: s.skip } : {}),
    ...(count(s.reroll) !== undefined ? { reroll: s.reroll } : {}),
    ...(AMBIENCES.find((a) => a === s.ambience) ? { ambience: s.ambience } : {}),
    ...(MUSICS.find((m) => m === s.music) ? { music: s.music } : {}),
    ...(typeof s.volume === 'number' && Number.isFinite(s.volume) ? { volume: Math.max(0, Math.min(1, s.volume)) } : {}),
    ...(typeof s.dice === 'boolean' ? { dice: s.dice } : {}),
  };
}

/** The recordings a Main Screen says it plays: only names a recording can have (worker/sound.ts). */
export function cleanPlaying(p: unknown): Playing | null {
  if (!p || typeof p !== 'object') return null;
  const { place, extra, music } = p as Record<string, unknown>;
  return { place: recording(place), extra: recording(extra), music: recording(music) };
}

export function cleanHouse(h: Record<string, unknown>) {
  return {
    encumbrance: (['off', 'capacity', 'variant'] as const).find((x) => x === h.encumbrance) ?? 'off',
    flanking: !!h.flanking,
    crits: h.crits === 'max' ? ('max' as const) : ('double' as const),
  };
}

/** The rules' spells, to recognise scrolls typed in by name. */
const SPELLS = (srd as unknown as { spells: { index: string; name: string; level: number }[] }).spells;

/** An item from a device, cleaned up. */
export function cleanItem(i: Partial<CharacterItem> | undefined): CharacterItem {
  // "Scroll of Fire Bolt" typed by the DM becomes a spell scroll that can be read.
  return asSpellScroll(cleanFields(i), SPELLS);
}

function cleanFields(i: Partial<CharacterItem> | undefined): CharacterItem {
  return {
    index: i?.index ? str(i.index) : null,
    name: str(i?.name, 80) || 'Item',
    qty: int(i?.qty, 0, 9999, 1),
    ...(i?.equipped ? { equipped: true } : {}),
    ...(i?.attuned ? { attuned: true } : {}),
    ...(i?.plus ? { plus: int(i.plus, 0, 3, 0) } : {}),
    ...(i?.spell ? { spell: str(i.spell) } : {}),
    ...(i?.chargesUsed ? { chargesUsed: int(i.chargesUsed, 0, 50, 0) } : {}),
    ...(i?.value ? { value: int(i.value, 0, 1_000_000, 0) } : {}),
  };
}

function cleanSkills(raw: unknown): Record<string, number> {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return Object.fromEntries(Object.keys(SKILLS).filter((k) => Number.isFinite(Number(src[k]))).map((k) => [k, Math.max(-10, Math.min(30, Math.round(Number(src[k]))))]));
}

/** Checks a character sent by a device, keeping only known fields with sensible values. */
export function sanitizeCharacter(raw: unknown): Character {
  const c = raw as Character;
  if (!c || typeof c !== 'object') throw new GameError('Invalid character.');
  if (JSON.stringify(c).length > 100_000) throw new GameError('This character is too large to save.');
  const strs = (v: unknown, max = 100) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, max).map((x) => x.slice(0, 80)) : []);
  const name = str(c.name).trim();
  if (!name) throw new GameError('Your character needs a name.');
  const abilities = {} as Character['abilities'];
  for (const a of ABILITIES) abilities[a] = int(c.abilities?.[a], 1, 30, 10);
  const maxHp = int(c.hp?.max, 1, 999, 1);
  return {
    id: str(c.id, 40),
    ownerId: null,
    name,
    level: int(c.level, 1, 20, 1),
    classIndex: str(c.classIndex),
    subclassIndex: c.subclassIndex ? str(c.subclassIndex) : null,
    ...(Array.isArray(c.multiclass) && c.multiclass.length
      ? {
          multiclass: c.multiclass.slice(0, 11).map((m) => ({ classIndex: str(m?.classIndex), subclassIndex: m?.subclassIndex ? str(m.subclassIndex) : null, level: int(m?.level, 1, 19, 1) })).filter((m) => m.classIndex),
        }
      : {}),
    speciesIndex: str(c.speciesIndex),
    subspeciesIndex: c.subspeciesIndex ? str(c.subspeciesIndex) : null,
    backgroundIndex: str(c.backgroundIndex),
    alignment: str(c.alignment),
    abilities,
    abilityMethod: (['roll', 'array', 'pointbuy', 'manual'] as const).includes(c.abilityMethod) ? c.abilityMethod : 'manual',
    skills: strs(c.skills, 30),
    languages: strs(c.languages, 30),
    feats: strs(c.feats, 30),
    items: (Array.isArray(c.items) ? c.items : []).slice(0, 200).map((i) => cleanItem(i)),
    gold: Number.isFinite(Number(c.gold)) ? Math.min(10_000_000, Math.max(0, roundGp(Number(c.gold)))) : 0,
    cantrips: strs(c.cantrips, 40),
    spells: strs(c.spells, 100),
    hp: { max: maxHp, current: int(c.hp?.current, -999, 999, maxHp), temp: int(c.hp?.temp, 0, 999, 0) },
    xp: int(c.xp, 0, 10_000_000, 0),
    inspiration: !!c.inspiration,
    hitDiceSpent: int(c.hitDiceSpent, 0, 20, 0),
    ...(c.hitDiceSpentBy && typeof c.hitDiceSpentBy === 'object'
      ? { hitDiceSpentBy: Object.fromEntries(Object.entries(c.hitDiceSpentBy).filter(([k]) => ['6', '8', '10', '12'].includes(k)).map(([k, v]) => [k, int(v, 0, 20, 0)])) }
      : {}),
    ...(c.levelGranted ? { levelGranted: int(c.levelGranted, 2, 20, 2) } : {}),
    deathSaves: { successes: int(c.deathSaves?.successes, 0, 3, 0), failures: int(c.deathSaves?.failures, 0, 3, 0) },
    autoUsed: Object.fromEntries(
      Object.entries(c.autoUsed && typeof c.autoUsed === 'object' ? c.autoUsed : {})
        .slice(0, 40)
        .map(([k, v]) => [str(k, 40), int(v, 0, 500, 0)]),
    ),
    choices: sanitizeChoices(c.choices),
    customFeatures: (Array.isArray(c.customFeatures) ? c.customFeatures : []).slice(0, 40).map((f) => ({
      name: str(f?.name, 80) || 'Feature',
      description: str(f?.description, 4000),
    })),
    trackers: (Array.isArray(c.trackers) ? c.trackers : []).slice(0, 30).map((t) => ({
      name: str(t?.name, 60) || 'Feature',
      max: int(t?.max, 1, 99, 1),
      used: int(t?.used, 0, 99, 0),
    })),
    spellSlotsUsed: Array.from({ length: 9 }, (_, i) => int(c.spellSlotsUsed?.[i], 0, 9, 0)),
    ...(c.pactUsed !== undefined ? { pactUsed: int(c.pactUsed, 0, 4, 0) } : {}),
    overrides: {
      ...(c.overrides?.ac !== undefined ? { ac: int(c.overrides.ac, 0, 40) } : {}),
      ...(c.overrides?.speed !== undefined ? { speed: int(c.overrides.speed, 0, 300) } : {}),
    },
    details: {
      appearance: str(c.details?.appearance, 2000),
      personality: str(c.details?.personality, 2000),
      ideals: str(c.details?.ideals, 2000),
      bonds: str(c.details?.bonds, 2000),
      flaws: str(c.details?.flaws, 2000),
      backstory: str(c.details?.backstory, 10000),
    },
    summary: {
      saves: Object.fromEntries(ABILITIES.map((a) => [a, int(c.summary?.saves?.[a], -10, 30, 0)])) as Record<Ability, number>,
      resistances: (Array.isArray(c.summary?.resistances) ? c.summary.resistances : []).filter((r) => typeof r === 'string').slice(0, 15).map((r) => r.slice(0, 20)),
      ac: int(c.summary?.ac, 0, 40, 10),
      speedFt: int(c.summary?.speedFt, 0, 300, 30),
      initiative: int(c.summary?.initiative, -10, 30, 0),
      passivePerception: int(c.summary?.passivePerception, 0, 40, 10),
      classLine: str(c.summary?.classLine, 120),
      darkvision: int(c.summary?.darkvision, 0, 300, 0),
      ...(c.summary?.skills ? { skills: cleanSkills(c.summary.skills) } : {}),
      ...(c.summary?.prof ? { prof: int(c.summary.prof, 2, 6, 2) } : {}),
      ...(c.summary?.load ? { load: { carried: int(c.summary.load.carried, 0, 100_000, 0), str: int(c.summary.load.str, 1, 30, 10), size: str(c.summary.load.size, 12) || 'Medium' } } : {}),
      ...(Array.isArray(c.summary?.slots) ? { slots: Array.from({ length: 9 }, (_, i) => int(c.summary?.slots?.[i], 0, 9, 0)) } : {}),
      ...(c.summary?.mods ? { mods: Object.fromEntries(ABILITIES.map((a) => [a, int(c.summary?.mods?.[a], -10, 15, 0)])) as Record<Ability, number> } : {}),
      ...(Array.isArray(c.summary?.saveAdvantage) ? { saveAdvantage: ABILITIES.filter((a) => c.summary.saveAdvantage!.includes(a)) } : {}),
    },
    createdWith: c.createdWith === 'manual' ? 'manual' : 'builder',
    updatedAt: 0,
  };
}

/** Keeps only well-formed rule choices (see CharacterChoices). */
function sanitizeChoices(raw: unknown): Character['choices'] {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Character['choices'];
  const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 60) : undefined);
  const strs = (v: unknown, max: number) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, max).map((x) => x.slice(0, 60)) : undefined);
  const ability = (v: unknown) => (ABILITIES as readonly string[]).includes(v as string) ? (v as Ability) : undefined;
  const out: Character['choices'] = {};
  if (str(c.fightingStyle)) out.fightingStyle = str(c.fightingStyle);
  if (strs(c.expertise, 12)) out.expertise = strs(c.expertise, 12);
  if (str(c.speciesSkill)) out.speciesSkill = str(c.speciesSkill);
  if (str(c.originFeat)) out.originFeat = str(c.originFeat);
  if (strs(c.skilled, 3)) out.skilled = strs(c.skilled, 3);
  if (ability(c.lineageAbility)) out.lineageAbility = ability(c.lineageAbility);
  if (str(c.size)) out.size = str(c.size);
  // The background's increase: +2 and +1, or +1 to three abilities (which three is up to the sheet).
  if (c.backgroundBonus && typeof c.backgroundBonus === 'object') {
    const bonus = Object.fromEntries(Object.entries(c.backgroundBonus).filter(([k, v]) => ability(k) && (v === 1 || v === 2)));
    const values = Object.values(bonus).sort().join();
    if (values === '1,2' || values === '1,1,1') out.backgroundBonus = bonus;
  }
  if (Array.isArray(c.multiclassPicks)) {
    out.multiclassPicks = c.multiclassPicks.slice(0, 11).filter((p) => typeof p?.classIndex === 'string').map((p) => ({
      classIndex: str(p.classIndex)!,
      ...(str(p.skill) ? { skill: str(p.skill) } : {}),
      ...(str(p.tool) ? { tool: str(p.tool) } : {}),
    }));
  }
  if (strs(c.weaponMasteries, 6)) out.weaponMasteries = strs(c.weaponMasteries, 6);
  if (c.divineOrder === 'protector' || c.divineOrder === 'thaumaturge') out.divineOrder = c.divineOrder;
  if (c.primalOrder === 'magician' || c.primalOrder === 'warden') out.primalOrder = c.primalOrder;
  if (strs(c.spellbook, 100)) out.spellbook = strs(c.spellbook, 100);
  if (str(c.highElfCantrip)) out.highElfCantrip = str(c.highElfCantrip);
  if (str(c.primalKnowledge)) out.primalKnowledge = str(c.primalKnowledge);
  // Only a tool some background offers (toolProficiencies checks it fits the character's background).
  if (typeof c.backgroundTool === 'string' && Object.values(BACKGROUND_TOOL_CHOICE).some((l) => l.includes(c.backgroundTool as string))) out.backgroundTool = c.backgroundTool;
  if (strs(c.loreSkills, 3)) out.loreSkills = strs(c.loreSkills, 3);
  if (Array.isArray(c.magicInitiate)) {
    out.magicInitiate = c.magicInitiate.slice(0, 3).map((m) => ({
      list: str(m?.list) ?? 'wizard',
      ability: ability(m?.ability) ?? 'int',
      cantrips: strs(m?.cantrips, 2) ?? [],
      spell: str(m?.spell) ?? '',
    }));
  }
  if (Array.isArray(c.levelUps)) {
    out.levelUps = c.levelUps.slice(0, 20).map((l) => ({
      level: Math.min(20, Math.max(2, Math.round(Number(l?.level) || 2))),
      hp: Math.min(30, Math.max(0, Math.round(Number(l?.hp) || 0))),
      ...(l?.asi ? { asi: Object.fromEntries(Object.entries(l.asi).filter(([k]) => ability(k)).map(([k, v]) => [k, Math.min(2, Math.max(0, Math.round(Number(v) || 0)))])) } : {}),
      ...(str(l?.feat) ? { feat: str(l?.feat) } : {}),
    }));
  }
  return out;
}

export function sanitizeStats(raw: TokenStats): TokenStats {
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 15).map((x) => x.slice(0, 40)) : []);
  const max = int(raw?.hp?.max, 1, 9999, 1);
  return {
    hp: { max, current: int(raw?.hp?.current, 0, 9999, max), temp: int(raw?.hp?.temp, 0, 999, 0) },
    ac: int(raw?.ac, 0, 40, 10),
    saves: Object.fromEntries(ABILITIES.map((a) => [a, int(raw?.saves?.[a], -10, 30, 0)])) as TokenStats['saves'],
    initiative: int(raw?.initiative, -10, 30, 0),
    resistances: list(raw?.resistances),
    immunities: list(raw?.immunities),
    vulnerabilities: list(raw?.vulnerabilities),
    ...(typeof raw?.monster === 'string' ? { monster: raw.monster.slice(0, 60) } : {}),
    ...(raw?.mods ? { mods: Object.fromEntries(ABILITIES.map((a) => [a, int(raw.mods?.[a], -10, 15, 0)])) as TokenStats['saves'] } : {}),
    ...(raw?.skills ? { skills: cleanSkills(raw.skills) } : {}),
    ...(raw?.prof ? { prof: int(raw.prof, 2, 9, 2) } : {}),
    ...(Number.isFinite(Number(raw?.cr)) ? { cr: Math.min(30, Math.max(0, Number(raw.cr))) } : {}),
    ...(raw?.xp ? { xp: int(raw.xp, 0, 1_000_000, 0) } : {}),
    ...(typeof raw?.creature === 'string' ? { creature: raw.creature.slice(0, 40) } : {}),
    ...(typeof raw?.size === 'string' ? { size: raw.size.slice(0, 12) } : {}),
  };
}

/** Keeps only known fields with the right types (the rule limits are checked by checkHomebrew). */
export function sanitizeHomebrew(kind: HomebrewKind, raw: unknown): Record<string, unknown> {
  const e = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (JSON.stringify(e).length > 30_000) throw new GameError('This is too large to save.');
  const text = (v: unknown, max = 60) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
  const ability = (v: unknown) => oneOf(v, ABILITIES, 'str');
  const texts = (v: unknown, max: number) =>
    (Array.isArray(v) ? v : []).slice(0, max).map((t) => ({ name: text(t?.name, 80) || 'Trait', description: text(t?.description, 3000) }));
  const base = { id: text(e.id, 40), name: text(e.name), by: '', byId: '' };
  if (kind === 'species') {
    return {
      ...base,
      size: oneOf(e.size, ['Small', 'Medium'] as const, 'Medium'),
      speed: int(e.speed, 0, 100, 30),
      darkvision: int(e.darkvision, 0, 200, 0),
      resistances: (Array.isArray(e.resistances) ? e.resistances : []).filter((r: unknown) => DAMAGE_TYPES.includes(r as string)).slice(0, 5),
      traits: texts(e.traits, 10),
    };
  }
  if (kind === 'classes') {
    return {
      ...base,
      hitDie: int(e.hitDie, 4, 20, 8),
      primary: ability(e.primary),
      saves: (Array.isArray(e.saves) ? e.saves : []).slice(0, 2).map(ability),
      skillCount: int(e.skillCount, 0, 10, 2),
      skills: (Array.isArray(e.skills) ? e.skills : []).filter((s: unknown) => typeof s === 'string').slice(0, 18).map((s: string) => s.slice(0, 40)),
      armor: (Array.isArray(e.armor) ? e.armor : []).filter((a: unknown) => ['Light', 'Medium', 'Heavy', 'Shields'].includes(a as string)),
      weapons: (Array.isArray(e.weapons) ? e.weapons : []).filter((w: unknown) => ['Simple', 'Martial'].includes(w as string)),
      caster: oneOf(e.caster, ['none', 'full', 'half', 'pact'] as const, 'none'),
      spellAbility: ability(e.spellAbility ?? 'int'),
      spellList: text(e.spellList, 40) || 'wizard',
      features: (Array.isArray(e.features) ? e.features : []).slice(0, 60).map((f: { level?: unknown; name?: unknown; description?: unknown }) => ({
        level: int(f?.level, 1, 20, 1),
        name: text(f?.name, 80) || 'Feature',
        description: text(f?.description, 3000),
      })),
      subclasses: (Array.isArray(e.subclasses) ? e.subclasses : []).filter((s: unknown) => typeof s === 'string').slice(0, 6).map((s: string) => s.slice(0, 60)),
    };
  }
  if (kind === 'spells') {
    return {
      ...base,
      level: int(e.level, 0, 9, 0),
      school: oneOf(e.school, SCHOOLS, 'Evocation'),
      classes: (Array.isArray(e.classes) ? e.classes : []).filter((c: unknown) => typeof c === 'string').slice(0, 20).map((c: string) => c.slice(0, 40)),
      castingTime: text(e.castingTime, 40) || 'Action',
      rangeFt: int(e.rangeFt, 0, 10_000, 60),
      duration: text(e.duration, 40) || 'Instantaneous',
      concentration: !!e.concentration,
      ritual: !!e.ritual,
      damage: text(e.damage, 30),
      save: e.save ? ability(e.save) : '',
      attack: oneOf(e.attack, ['', 'melee', 'ranged'] as const, ''),
      area: e.area ? { shape: oneOf(e.area.shape, AREA_SHAPES, 'sphere'), size: int(e.area.size, 0, 1000, 20) } : null,
      description: text(e.description, 4000),
    };
  }
  const kinds = ['weapon', 'armor', 'shield', 'gear'] as const;
  const itemKind = oneOf(e.kind, kinds, 'gear');
  return {
    ...base,
    kind: itemKind,
    description: text(e.description, 2000),
    ...(itemKind === 'weapon'
      ? {
          weapon: {
            category: oneOf(e.weapon?.category, ['simple', 'martial'] as const, 'simple'),
            damage: text(e.weapon?.damage, 10),
            type: oneOf(e.weapon?.type, DAMAGE_TYPES, 'Slashing'),
            properties: (Array.isArray(e.weapon?.properties) ? e.weapon.properties : []).filter((p: unknown) => WEAPON_PROPERTIES.includes(p as string)),
            ranged: !!e.weapon?.ranged,
            ...(e.weapon?.normal ? { normal: int(e.weapon.normal, 5, 600, 80) } : {}),
            ...(e.weapon?.long ? { long: int(e.weapon.long, 5, 1000, 320) } : {}),
          },
        }
      : {}),
    ...(itemKind === 'armor' ? { armor: { category: oneOf(e.armor?.category, ['light', 'medium', 'heavy'] as const, 'light'), base: int(e.armor?.base, 0, 30, 11) } } : {}),
  };
}

export const BUILDING_KINDS = BUILDING_TYPES.map((b) => b.type);

export const AREA_SHAPES = ['sphere', 'cone', 'cube', 'cylinder', 'emanation', 'line'] as const;

export const QUEST_STATUSES = Object.keys(STATUS_TEXT) as QuestStatus[];

export function sanitizeContext(raw: unknown): PlaceContext {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Partial<PlaceContext>;
  return {
    description: typeof c.description === 'string' ? c.description.slice(0, 500) : '',
    mood: typeof c.mood === 'string' ? c.mood.slice(0, 40) : 'peaceful',
    size: c.size === 'small' || c.size === 'large' ? c.size : 'medium',
    level: Math.round(num(c.level ?? 1, 1, 20)),
    ...(BIOMES.some((b) => b.biome === c.biome) ? { biome: c.biome } : {}),
    ...(isUndergroundKind(c.underground) ? { underground: c.underground } : {}),
    ...(Array.isArray(c.schools) && c.schools.length ? { schools: SCHOOL_KINDS.filter((k) => c.schools!.includes(k)) } : {}),
  };
}

export function sanitizeNpcs(raw: unknown): Npc[] {
  return (Array.isArray(raw) ? raw : []).slice(0, MAX_NPCS).map((n, i) => ({
    id: str(n?.id, 40) || `n${Date.now().toString(36)}${i}`,
    name: str(n?.name, 60) || 'Someone',
    role: str(n?.role, 60),
    personality: str(n?.personality, 200),
    look: str(n?.look, 200),
    secret: str(n?.secret, 300),
    ...(typeof n?.entranceId === 'string' ? { entranceId: n.entranceId.slice(0, 40) } : {}),
  }));
}

export const clampTo = (n: number, max: number) => Math.min(max + 5, Math.max(-5, n));

/** A hand-edited map from the DM: only well-formed features, with sensible numbers. */
export function sanitizeFeatures(raw: unknown, bound: { w: number; h: number }): StoredPlace['features'] {
  const list = Array.isArray(raw) ? raw.slice(0, 40000) : [];
  const n = (v: unknown, max: number) => {
    const x = Number(v);
    if (!Number.isFinite(x)) throw new GameError('The map has a broken number in it.');
    return Math.round(clampTo(x, max) * 100) / 100;
  };
  const size = (v: unknown) => Math.round(num(v, 0.05, 200) * 100) / 100;
  const angle = (v: unknown) => Math.round(num(v ?? 0, -100, 100) * 1000) / 1000;
  const pt = (p: { x: unknown; y: unknown }) => ({ x: n(p?.x, bound.w), y: n(p?.y, bound.h) });
  const pts = (v: unknown, min: number) => {
    if (!Array.isArray(v) || v.length < min || v.length > 4000) throw new GameError('The map has a broken shape in it.');
    return v.map(pt);
  };
  const color = (v: unknown) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : '#888888');
  const one = <T,>(v: unknown, options: readonly T[], fallback: T) => options.find((o) => o === v) ?? fallback;
  const out: StoredPlace['features'] = [];
  for (const f of list as Record<string, unknown>[]) {
    if (!f || typeof f !== 'object') continue;
    const before = out.length;
    switch (f.t) {
      case 'rail':
        out.push({ t: 'rail', pts: pts(f.pts, 2) });
        break;
      case 'road': {
        const line = pts(f.pts, 2);
        const ws = Array.isArray(f.ws) && f.ws.length === line.length ? f.ws.map(size) : undefined;
        out.push({ t: 'road', pts: line, w: size(f.w), ...(ws ? { ws } : {}), ...(f.path ? { path: true } : {}) });
        break;
      }
      case 'water': {
        // (a stream's width along it, and what is in and along it, each with its reason)
        const line = pts(f.pts, 2);
        const ws = Array.isArray(f.ws) && f.ws.length === line.length ? f.ws.map(size) : undefined;
        const bits = Array.isArray(f.bits)
          ? (f.bits.slice(0, 600) as Record<string, unknown>[])
              .filter((b) => b && STREAM_BITS.includes(b.k as StreamBit['k']) && STREAM_WHYS.includes(b.why as StreamBit['why']))
              .map((b): StreamBit => ({ k: b.k as StreamBit['k'], ...pt(b as { x: unknown; y: unknown }), r: size(b.r), ...(b.a !== undefined ? { a: angle(b.a) } : {}), why: b.why as StreamBit['why'] }))
          : [];
        out.push({ t: 'water', pts: line, w: size(f.w), ...(ws ? { ws } : {}), ...(bits.length ? { bits } : {}) });
        break;
      }
      case 'fence':
        out.push({ t: 'fence', pts: pts(f.pts, 2), ...(f.stone ? { stone: true } : {}), ...(FENCE_LOOKS.includes(f.look as FenceLook) ? { look: f.look as FenceLook } : {}) });
        break;
      case 'rampart': {
        const list = (v: unknown, max: number) => (Array.isArray(v) ? (v.slice(0, max) as Record<string, unknown>[]).filter((b) => b && typeof b === 'object') : []);
        const at = (b: Record<string, unknown>) => ({ x: n(b.x, bound.w), y: n(b.y, bound.h), w: size(b.w), d: size(b.d), a: angle(b.a) });
        out.push({
          t: 'rampart',
          kind: one(f.kind, ['stone', 'logs'] as const, 'stone'),
          thick: num(f.thick, 0.3, 10),
          high: num(f.high, 5, 40),
          ...(f.walk ? { walk: true } : {}),
          lines: (Array.isArray(f.lines) ? f.lines.slice(0, 40) : []).map((l) => pts(l, 2)),
          towers: list(f.towers, 80).map(at),
          gates: list(f.gates, 24).map((g) => ({ ...at(g), len: size(g.len), over: one(g.over, ['road', 'river'] as const, 'road'), ...(g.top ? { top: true } : {}), ...(typeof g.jut === 'number' && g.jut > 0 ? { jut: num(g.jut, 0, 3) } : {}), ...(g.rooms ? { rooms: true } : {}) })),
          ups: list(f.ups, 80).map((u) => ({ kind: one(u.kind, ['stairs', 'ladder'] as const, 'ladder'), ...at(u), path: pts(u.path, 2).slice(0, 10) })),
          ...(Array.isArray(f.ditch) && f.ditch.length ? { ditch: f.ditch.slice(0, 40).map((l) => pts(l, 2)) } : {}),
        });
        break;
      }
      case 'square':
        out.push({ t: 'square', poly: pts(f.poly, 3), ...(SQUARE_SHAPES.includes(f.shape as SquareShape) ? { shape: f.shape as SquareShape } : {}), ...(typeof f.edge === 'number' ? { edge: num(f.edge, 0, 1) } : {}), ...(Array.isArray(f.core) && f.core.length >= 3 ? { core: pts(f.core, 3) } : {}) });
        break;
      case 'rock':
        out.push({ t: f.t, poly: pts(f.poly, 3) });
        break;
      case 'field':
        out.push({ t: 'field', poly: pts(f.poly, 3), a: angle(f.a), crop: one(f.crop, ['soil', 'green', 'gold'] as const, 'soil') });
        break;
      case 'puddle':
        out.push({ t: 'puddle', poly: pts(f.poly, 3), kind: one(f.kind, PUDDLE_KINDS, 'water') });
        break;
      case 'floor': {
        const st = (f.step && typeof f.step === 'object' ? f.step : {}) as Record<string, unknown>;
        const step = [st.x, st.y, st.w, st.a].every((v) => typeof v === 'number' && Number.isFinite(v))
          ? { step: { x: st.x as number, y: st.y as number, w: Math.min(4, Math.max(0.5, st.w as number)), a: st.a as number } }
          : {};
        out.push({
          t: 'floor',
          poly: pts(f.poly, 3),
          ...(f.room ? { room: str(f.room) } : {}),
          material: one(f.material, ['wood', 'stone', 'flag', 'earth', 'tile', 'cave', 'brick'] as const, 'wood'),
          ...(typeof f.boards === 'string' && ['planks', 'wood', 'wood2', 'wood3', 'wood4'].includes(f.boards) ? { boards: f.boards as Boards } : {}),
          ...(f.raised === true ? { raised: true } : {}),
          ...step,
        });
        break;
      }
      case 'building': {
        const parts = Array.isArray(f.parts)
          ? (f.parts as Record<string, unknown>[]).slice(0, 12).map((p) => ({ x: n(p?.x, bound.w), y: n(p?.y, bound.h), w: size(p?.w), h: size(p?.h), a: angle(p?.a), ...(p?.round ? { round: true } : {}), ...(p?.roof === 'hip' || p?.roof === 'gable' || p?.roof === 'lean' ? { roof: p.roof as 'hip' | 'gable' | 'lean' } : {}), ...(Array.isArray(p?.cut) && p.cut.length === 4 ? { cut: (p.cut as unknown[]).map((k) => Math.max(0, Math.min(5, Number(k) || 0))) } : {}) }))
          : undefined;
        const bwalls = Array.isArray(f.walls)
          ? (f.walls as unknown[]).slice(0, 600).flatMap((w) => (Array.isArray(w) && w.length === 4 && w.every((v) => Number.isFinite(v)) ? [w.map((v, i) => Math.round(clampTo(Number(v), i % 2 ? bound.h : bound.w) * 100) / 100)] : []))
          : undefined;
        out.push({
          t: 'building',
          poly: pts(f.poly, 3),
          type: one(f.type, BUILDING_KINDS, 'house'),
          roof: one(f.roof, ['wood', 'slate', 'thatch'] as const, 'wood'),
          ...(f.ruined ? { ruined: true } : {}),
          ...(f.label ? { label: str(f.label) } : {}),
          ...(typeof f.id === 'string' ? { id: f.id.slice(0, 20) } : {}),
          ...(parts?.length ? { parts } : {}),
          ...(bwalls ? { walls: bwalls } : {}),
          ...(ROOF_LOOKS.includes(f.roofLook as RoofLook) ? { roofLook: f.roofLook as RoofLook } : {}),
          ...(Number.isFinite(f.storeys) ? { storeys: Math.max(1, Math.min(3, Math.round(Number(f.storeys)))) } : {}),
          ...(Array.isArray(f.chimneys) ? { chimneys: (f.chimneys as unknown[]).slice(0, 4).map((q) => pt(q as Point)) } : {}),
          ...(f.smoke ? { smoke: true } : {}),
        });
        break;
      }
      case 'bridge':
        out.push({ t: 'bridge', a: pt(f.a as Point), b: pt(f.b as Point), w: size(f.w), ...(BRIDGE_KINDS.includes(f.kind as BridgeKind) ? { kind: f.kind as BridgeKind } : {}) });
        break;
      case 'patch':
        out.push({ t: 'patch', poly: pts(f.poly, 3), kind: one(f.kind, PATCH_KINDS, 'dirt') });
        break;
      case 'cliff':
        out.push({ t: 'cliff', pts: pts(f.pts, 2), ...(f.high ? { high: true } : {}) });
        break;
      case 'tree':
        out.push({ t: 'tree', x: n(f.x, bound.w), y: n(f.y, bound.h), r: size(f.r), ...(TREE_KINDS.includes(f.kind as TreeKind) ? { kind: f.kind as TreeKind } : {}) });
        break;
      case 'column':
      case 'debris':
      case 'tower':
        out.push({ t: f.t, x: n(f.x, bound.w), y: n(f.y, bound.h), r: size(f.r), ...(f.t === 'column' && f.round ? { round: true } : {}) } as StoredPlace['features'][number]);
        break;
      case 'well':
        out.push({ t: 'well', x: n(f.x, bound.w), y: n(f.y, bound.h) });
        break;
      case 'stall':
      case 'rug':
        out.push({ t: f.t, x: n(f.x, bound.w), y: n(f.y, bound.h), w: size(f.w), h: size(f.h), a: angle(f.a), color: color(f.color) });
        break;
      case 'furniture':
        out.push({ t: 'furniture', kind: str(f.kind, 30) || 'table', x: n(f.x, bound.w), y: n(f.y, bound.h), w: size(f.w), h: size(f.h), a: angle(f.a), ...(typeof f.v === 'number' ? { v: Math.round(num(f.v, 0, 31)) } : {}), ...(typeof f.s === 'number' ? { s: num(f.s, 0.8, 1.2) } : {}), ...(f.who && typeof f.who === 'object' ? { who: { x: n((f.who as Point).x, bound.w), y: n((f.who as Point).y, bound.h) } } : {}) });
        break;
      case 'stairs':
        out.push({ t: 'stairs', x: n(f.x, bound.w), y: n(f.y, bound.h), w: size(f.w), h: size(f.h), a: angle(f.a) });
        break;
      case 'door':
        out.push({ t: 'door', x: n(f.x, bound.w), y: n(f.y, bound.h), a: angle(f.a), w: size(f.w), ...(typeof f.id === 'string' ? { id: f.id.slice(0, 20) } : {}), ...(f.open ? { open: true } : {}), ...(f.locked ? { locked: true } : {}), ...(f.secret ? { secret: true } : {}) });
        break;
      case 'window':
        out.push({ t: 'window', x: n(f.x, bound.w), y: n(f.y, bound.h), a: angle(f.a), w: size(f.w) });
        break;
      case 'cells':
        if (typeof f.d === 'string' && f.d.length < 400000 && /^[MLZHVQAmlzhvqa0-9.,\- ]*$/.test(f.d)) out.push({ t: 'cells', d: f.d, material: one(f.material, ['wood', 'stone', 'flag', 'earth', 'tile', 'cave', 'brick'] as const, 'cave') });
        break;
    }
    // Things that belong to a building keep saying so.
    if (out.length > before && typeof f.bid === 'string') out[out.length - 1].bid = f.bid.slice(0, 20);
  }
  return out;
}

/** Generated maps have long decimals; two places are plenty (and keep saves small). */
export function roundNumbers<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (_k, v) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 100) / 100 : v)));
}

/** A spell being cast, as sent by a screen (or null). */
export function castOf(x: unknown): SpellCast | null {
  const c = x as SpellCast | undefined;
  if (!c || typeof c !== 'object' || typeof c.spell !== 'string') return null;
  return { spell: c.spell.slice(0, 80), slotLevel: Math.round(num(c.slotLevel, 0, 9)), ...(c.via === 'scroll' || c.via === 'ritual' ? { via: c.via } : {}) };
}

/** A quest from a device, cleaned up. */
export function cleanQuest(q: Quest, room: StoredRoom): Quest {
  const giverId = typeof q.giverId === 'string' && Object.values(room.places).some((p) => p.npcs.some((n) => n.id === q.giverId)) ? q.giverId : undefined;
  return {
    id: str(q.id, 12),
    title: str(q.title, 100).trim() || 'A quest',
    giver: str(q.giver, 60),
    ...(giverId ? { giverId } : {}),
    text: str(q.text, 2000),
    reward: str(q.reward, 200),
    ...(Number(q.gold) > 0 ? { gold: Math.min(1_000_000, roundGp(Number(q.gold))) } : {}),
    ...(Number(q.xp) > 0 ? { xp: Math.min(1_000_000, Math.floor(Number(q.xp))) } : {}),
    status: QUEST_STATUSES.find((s) => s === q.status) ?? 'secret',
    steps: (Array.isArray(q.steps) ? q.steps : []).slice(0, 20).map((s) => ({ text: str(s?.text, 200), done: !!s?.done })).filter((s) => s.text),
    ...(typeof q.placeId === 'string' && room.places[q.placeId] ? { placeId: q.placeId } : {}),
    ...(q.paid ? { paid: true } : {}),
    createdAt: Number(q.createdAt) || Date.now(),
  };
}
