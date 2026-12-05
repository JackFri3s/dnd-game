import { BACKGROUND_TOOL_CHOICE, allFeats, classChoiceLevels, classLevels, spellbookNeed, weaponProficiency, type Ability, type Character, type CharacterChoices, type RulesData } from '../../../shared/rules.ts';
import { masteryCount, masteryOptions } from '../../../shared/mastery.ts';
import { ORDERS } from '../../../shared/features.ts';

/** Something the rules ask the player to choose, given the character as it is. */
export type ChoiceNeed =
  | { kind: 'fightingStyle'; label: string; options: { index: string; name: string; description: string }[] }
  | { kind: 'expertise'; label: string; count: number; options: string[] }
  | { kind: 'speciesSkill'; label: string; options: string[] }
  | { kind: 'originFeat'; label: string; options: { index: string; name: string; description: string }[] }
  | { kind: 'skilled'; label: string; count: number }
  | { kind: 'magicInitiate'; label: string; slot: number; list: string | null }
  | { kind: 'lineageAbility'; label: string }
  | { kind: 'size'; label: string; options: string[] }
  | { kind: 'weaponMastery'; label: string; count: number; options: string[] }
  | { kind: 'order'; key: 'divineOrder' | 'primalOrder'; label: string; options: readonly { index: string; name: string; description: string }[] }
  | { kind: 'spellbook'; label: string; count: number; options: string[] }
  | { kind: 'highElfCantrip'; label: string; options: string[] }
  | { kind: 'primalKnowledge'; label: string; options: string[] }
  | { kind: 'loreSkills'; label: string; count: number }
  | { kind: 'backgroundTool'; label: string; options: string[] };

const SPELL_LISTS = ['cleric', 'druid', 'wizard'];
export const MAGIC_INITIATE_LISTS = SPELL_LISTS;

/** Everything the character still needs (or may change) to choose, up to their current level. */
export function neededChoices(c: Character, rules: RulesData): ChoiceNeed[] {
  const needs: ChoiceNeed[] = [];
  const species = rules.species.find((x) => x.index === c.speciesIndex);
  // Each class counts at its own level (multiclassing).
  const perClass = classLevels(c).map((x) => ({ at: x.level, levels: classChoiceLevels(rules.classes.find((k) => k.index === x.classIndex)) }));
  const count = (key: keyof ReturnType<typeof classChoiceLevels>) => perClass.reduce((a, x) => a + x.levels[key].filter((l) => l <= x.at).length, 0);
  const ch = c.choices ?? {};

  const levels = classLevels(c);
  const levelOf = (index: string) => levels.find((x) => x.classIndex === index)?.level ?? 0;
  // Weapon Mastery: kinds of weapons (Barbarian, Fighter, Paladin, Ranger, Rogue).
  const masteries = masteryCount(levels);
  if (masteries > 0) {
    needs.push({
      kind: 'weaponMastery',
      label: `Weapon Mastery: ${masteries} kinds of weapons`,
      count: masteries,
      options: masteryOptions(levels, rules.items, weaponProficiency(c, rules)),
    });
  }
  if (levelOf('cleric')) needs.push({ kind: 'order', key: 'divineOrder', label: 'Divine Order', options: ORDERS.divineOrder });
  if (levelOf('druid')) needs.push({ kind: 'order', key: 'primalOrder', label: 'Primal Order', options: ORDERS.primalOrder });
  const book = spellbookNeed(c, rules);
  if (book) needs.push({ kind: 'spellbook', label: `Spellbook: ${book.count} wizard spells`, count: book.count, options: book.options });
  if (count('fightingStyle') > 0) {
    needs.push({ kind: 'fightingStyle', label: 'Fighting Style', options: rules.feats.filter((f) => f.type === 'fighting-style') });
  }
  // Deft Explorer (Ranger 2): Expertise in one skill.
  const expertiseCount = 2 * count('expertise') + count('scholar') + count('deftExplorer');
  if (expertiseCount) {
    const proficient = [...c.skills, ch.speciesSkill, ...(ch.skilled ?? []), ...(ch.multiclassPicks ?? []).map((p) => p.skill), ch.primalKnowledge, ...(ch.loreSkills ?? [])].filter((x): x is string => !!x);
    needs.push({ kind: 'expertise', label: `Expertise (${expertiseCount} skills you're proficient in)`, count: expertiseCount, options: [...new Set(proficient)] });
  }
  if (species?.traits.includes('keen-senses')) {
    needs.push({ kind: 'speciesSkill', label: 'Keen Senses: one skill', options: ['insight', 'perception', 'survival'] });
  }
  if (species?.traits.includes('skillful')) {
    needs.push({ kind: 'speciesSkill', label: 'Skillful: one extra skill', options: rules.skills.map((s) => s.index) });
  }
  if (species?.traits.includes('versatile')) {
    needs.push({ kind: 'originFeat', label: 'Versatile: an Origin feat', options: rules.feats.filter((f) => f.type === 'origin') });
  }
  const feats = allFeats(c);
  if (feats.includes('skilled')) needs.push({ kind: 'skilled', label: 'Skilled: three skills', count: 3 });
  // Magic Initiate can come from the background and from Versatile.
  const background = rules.backgrounds.find((b) => b.index === c.backgroundIndex);
  let slot = 0;
  if (background?.feat.index === 'magic-initiate') {
    const list = background.feat.note?.toLowerCase() ?? (background.index === 'sage' ? 'wizard' : null);
    needs.push({ kind: 'magicInitiate', label: `Magic Initiate${list ? ` (${list})` : ''}`, slot: slot++, list });
  }
  if (ch.originFeat === 'magic-initiate') needs.push({ kind: 'magicInitiate', label: 'Magic Initiate (Versatile)', slot: slot++, list: null });
  const sub = species?.subspecies.find((s) => s.index === c.subspeciesIndex);
  if ([...(species?.traits ?? []), ...(sub?.traits ?? [])].some((t) => t.startsWith('lineage-spell-'))) {
    needs.push({ kind: 'lineageAbility', label: 'Spellcasting ability for your species spells' });
  }
  if (species?.sizeOptions?.length) needs.push({ kind: 'size', label: 'Size', options: species.sizeOptions });
  if (sub?.traits.includes('high-elf-cantrip-versatility')) {
    needs.push({ kind: 'highElfCantrip', label: 'High Elf cantrip (you can change it after a Long Rest)', options: rules.spells.filter((s) => s.level === 0 && s.classes.includes('wizard')).map((s) => s.index) });
  }
  // Primal Knowledge (Barbarian 3): one more skill from the Barbarian list.
  if (count('primalKnowledge') > 0) {
    const barbarian = rules.classes.find((k) => k.index === 'barbarian');
    needs.push({ kind: 'primalKnowledge', label: 'Primal Knowledge: one more Barbarian skill', options: (barbarian?.skillChoice.from ?? []).filter((s) => !c.skills.includes(s) || s === ch.primalKnowledge) });
  }
  // Soldier: one kind of Gaming Set.
  const tools = BACKGROUND_TOOL_CHOICE[c.backgroundIndex];
  if (tools) needs.push({ kind: 'backgroundTool', label: `${background?.name ?? 'Background'}: one kind of Gaming Set`, options: tools });
  // College of Lore (Bard 3): three skills of your choice.
  if (levels.some((x) => x.subclassIndex === 'college-of-lore' && x.level >= 3)) needs.push({ kind: 'loreSkills', label: 'Bonus Proficiencies: three skills', count: 3 });
  return needs;
}

/** The choices still to make, by the name they have on screen. */
export function openChoices(c: Character, rules: RulesData): string[] {
  return neededChoices(c, rules)
    .filter((n) => !choiceMade(c, n))
    .map((n) => n.label);
}

/**
 * The choices still to make, for a "Still to do" list: a choice of several things that is
 * partly made says how many are left ("Weapon Mastery: weapons still to choose: 1").
 */
export function openChoiceItems(c: Character, rules: RulesData, prefix: string): { text: string; count?: number; target?: string }[] {
  return neededChoices(c, rules)
    .filter((n) => !choiceMade(c, n))
    .map((n) => {
      if (n.kind === 'weaponMastery') {
        const chosen = (c.choices?.weaponMasteries ?? []).filter((w) => n.options.includes(w)).length;
        if (chosen > 0) return { text: `${prefix}Weapon Mastery, weapons still to choose:`, count: Math.min(n.count, n.options.length) - chosen, target: n.label };
      }
      return { text: `${prefix}${n.label}`, target: n.label };
    });
}

/** Whether every choice has been made. */

export function choicesComplete(c: Character, rules: RulesData): boolean {
  return openChoices(c, rules).length === 0;
}

function choiceMade(c: Character, n: ReturnType<typeof neededChoices>[number]): boolean {
  const ch = c.choices ?? {};
  return ((n) => {
    switch (n.kind) {
      case 'fightingStyle':
        return !!ch.fightingStyle;
      case 'expertise':
        return (ch.expertise ?? []).length === Math.min(n.count, n.options.length);
      case 'speciesSkill':
        return !!ch.speciesSkill;
      case 'originFeat':
        return !!ch.originFeat;
      case 'skilled':
        return (ch.skilled ?? []).length === n.count;
      case 'magicInitiate': {
        const mi = ch.magicInitiate?.[n.slot];
        return !!mi && mi.cantrips.length === 2 && !!mi.spell;
      }
      case 'lineageAbility':
        return !!ch.lineageAbility;
      case 'size':
        return !!ch.size;
      case 'weaponMastery':
        return (ch.weaponMasteries ?? []).filter((w) => n.options.includes(w)).length >= Math.min(n.count, n.options.length);
      case 'order':
        return !!ch[n.key];
      case 'spellbook':
        return (ch.spellbook ?? []).filter((s) => n.options.includes(s)).length >= Math.min(n.count, n.options.length);
      case 'highElfCantrip':
        return true; // Prestidigitation unless another is chosen
      case 'primalKnowledge':
        return !!ch.primalKnowledge;
      case 'loreSkills':
        return (ch.loreSkills ?? []).length === n.count;
      case 'backgroundTool':
        return !!ch.backgroundTool && n.options.includes(ch.backgroundTool);
    }
  })(n);
}

export const pick = <T,>(list: T[]): T => list[Math.floor(Math.random() * list.length)];
export function sample<T>(list: T[], n: number): T[] {
  const copy = [...list];
  const out: T[] = [];
  while (out.length < n && copy.length) out.push(copy.splice(Math.floor(Math.random() * copy.length), 1)[0]);
  return out;
}

/** Sensible random choices for everything still open (used by "Roll me a character"). */
export function autoChoices(c: Character, rules: RulesData): CharacterChoices {
  let next: Character = { ...c, choices: { ...(c.choices ?? {}) } };
  const bestMental = (['int', 'wis', 'cha'] as Ability[]).sort((a, b) => c.abilities[b] - c.abilities[a])[0];
  // Two passes: some choices (Versatile -> Skilled / Magic Initiate) open new ones.
  for (let pass = 0; pass < 2; pass++) {
    const ch = next.choices;
    for (const n of neededChoices(next, rules)) {
      if (n.kind === 'fightingStyle' && !ch.fightingStyle) ch.fightingStyle = c.abilities.dex > c.abilities.str ? 'archery' : 'defense';
      if (n.kind === 'expertise' && (ch.expertise ?? []).length < n.count) ch.expertise = sample(n.options, n.count);
      if (n.kind === 'speciesSkill' && !ch.speciesSkill) ch.speciesSkill = pick(n.options.filter((o) => !c.skills.includes(o)));
      if (n.kind === 'originFeat' && !ch.originFeat) ch.originFeat = 'skilled';
      if (n.kind === 'skilled' && !(ch.skilled ?? []).length) {
        ch.skilled = sample(rules.skills.map((s) => s.index).filter((s) => !c.skills.includes(s) && s !== ch.speciesSkill), 3);
      }
      if (n.kind === 'magicInitiate' && !ch.magicInitiate?.[n.slot]) {
        const list = n.list ?? pick(SPELL_LISTS);
        const spells = rules.spells.filter((s) => s.classes.includes(list));
        const mi = [...(ch.magicInitiate ?? [])];
        mi[n.slot] = {
          list,
          ability: list === 'wizard' ? 'int' : 'wis',
          cantrips: sample(spells.filter((s) => s.level === 0).map((s) => s.index), 2),
          spell: pick(spells.filter((s) => s.level === 1)).index,
        };
        ch.magicInitiate = mi;
      }
      if (n.kind === 'lineageAbility' && !ch.lineageAbility) ch.lineageAbility = bestMental;
      if (n.kind === 'size' && !ch.size) ch.size = 'Medium';
      if (n.kind === 'weaponMastery' && (ch.weaponMasteries ?? []).length < n.count) {
        // The weapons they carry first, then others they can use.
        const carried = c.items.map((i) => i.index).filter((i): i is string => !!i && n.options.includes(i));
        const chosen = [...new Set([...(ch.weaponMasteries ?? []), ...carried])];
        ch.weaponMasteries = [...chosen, ...sample(n.options.filter((o) => !chosen.includes(o)), n.count)].slice(0, n.count);
      }
      if (n.kind === 'order' && !ch[n.key]) {
        if (n.key === 'divineOrder') ch.divineOrder = c.abilities.str > c.abilities.wis ? 'protector' : 'thaumaturge';
        else ch.primalOrder = c.abilities.str > c.abilities.wis ? 'warden' : 'magician';
      }
      if (n.kind === 'spellbook' && (ch.spellbook ?? []).length < n.count) {
        // The prepared spells are in the book, and a few more.
        const chosen = [...new Set([...(ch.spellbook ?? []), ...c.spells.filter((s) => n.options.includes(s))])];
        ch.spellbook = [...chosen, ...sample(n.options.filter((o) => !chosen.includes(o)), n.count)].slice(0, n.count);
      }
      if (n.kind === 'primalKnowledge' && !ch.primalKnowledge) ch.primalKnowledge = pick(n.options);
      if (n.kind === 'backgroundTool' && !(ch.backgroundTool && n.options.includes(ch.backgroundTool))) ch.backgroundTool = pick(n.options);
      if (n.kind === 'loreSkills' && !(ch.loreSkills ?? []).length) {
        ch.loreSkills = sample(rules.skills.map((s) => s.index).filter((s) => !c.skills.includes(s) && s !== ch.speciesSkill), 3);
      }
    }
    next = { ...next, choices: ch };
  }
  return next.choices;
}
