// Character creation rules shared by the step-by-step builder, hand entry and levelling up
// (2024 rules, SRD 5.2.1): what a background gives, and what a class taken by
// multiclassing lets you choose.

import { ABILITIES, ABILITY_NAMES, MULTICLASS_PICKS, classLevels, type Ability, type Character, type RulesBackground, type RulesData } from './rules.ts';

export type AbilityBonus = Partial<Record<Ability, number>>;

/**
 * Whether a background ability increase follows the 2024 rules: +2 to one and +1 to another,
 * or +1 to all three, only among the background's three abilities.
 */
export function backgroundBonusValid(bonus: AbilityBonus, background: Pick<RulesBackground, 'abilities'> | undefined): boolean {
  if (!background) return false;
  const entries = Object.entries(bonus).filter(([, v]) => v);
  if (entries.some(([a]) => !background.abilities.includes(a as Ability))) return false;
  const values = entries.map(([, v]) => v).sort();
  return values.join() === '1,2' || values.join() === '1,1,1';
}

/** Scores with one background bonus taken off and another added (kept between 1 and 30, as the server does). */
export function swapAbilityBonus(scores: Record<Ability, number>, before: AbilityBonus | undefined, after: AbilityBonus | undefined): Record<Ability, number> {
  const out = { ...scores };
  for (const a of ABILITIES) out[a] = Math.max(1, Math.min(30, scores[a] - (before?.[a] ?? 0) + (after?.[a] ?? 0)));
  return out;
}

/** "+2 Strength, +1 Constitution", for showing a bonus. */
export function bonusText(bonus: AbilityBonus | undefined): string {
  return ABILITIES.filter((a) => bonus?.[a]).map((a) => `+${bonus![a]} ${ABILITY_NAMES[a]}`).join(', ');
}

/**
 * Hand entry: a new background swaps in its two skills and its Origin feat (taking out the
 * old background's ones), and takes off the old background's ability bonus. The new bonus
 * is chosen afterwards, because the player picks where the +2 and +1 go.
 */
export function switchBackground(c: Character, rules: RulesData, index: string): Character {
  const old = rules.backgrounds.find((b) => b.index === c.backgroundIndex);
  const next = rules.backgrounds.find((b) => b.index === index);
  const skills = c.skills.filter((s) => !old?.skills.includes(s));
  const feats = c.feats.filter((f) => f !== old?.feat.index);
  const choices = { ...(c.choices ?? {}) };
  const abilities = swapAbilityBonus(c.abilities, choices.backgroundBonus, undefined);
  delete choices.backgroundBonus;
  delete choices.backgroundTool; // the new background may offer other tools (or none)
  return {
    ...c,
    backgroundIndex: index,
    skills: [...new Set([...skills, ...(next?.skills ?? [])])],
    feats: [...new Set([...feats, ...(next ? [next.feat.index] : [])])],
    abilities,
    choices,
  };
}

/** What a class taken by multiclassing lets the character choose. */
export interface MulticlassNeed {
  classIndex: string;
  className: string;
  /** Skills to choose one from (already known ones left out), or null when the class gives none. */
  skillOptions: string[] | null;
  /** Tools to choose one from, or null. */
  toolOptions: string[] | null;
  /** A tool the class simply gives (the Rogue's Thieves' Tools). */
  tool: string | null;
}

/** For each class after the first: the skill and tool it lets the character choose. */
export function multiclassNeeds(c: Character, rules: RulesData): MulticlassNeed[] {
  const ch = c.choices ?? {};
  const out: MulticlassNeed[] = [];
  for (const x of classLevels(c).slice(1)) {
    const rule = MULTICLASS_PICKS[x.classIndex];
    if (!rule) continue;
    const cls = rules.classes.find((k) => k.index === x.classIndex);
    const mine = (ch.multiclassPicks ?? []).find((p) => p.classIndex === x.classIndex);
    // Skills the character already has from elsewhere can't be picked again.
    const known = new Set([...c.skills, ch.speciesSkill, ...(ch.skilled ?? []), ...(ch.multiclassPicks ?? []).filter((p) => p !== mine).map((p) => p.skill)]);
    const list = rule.skill === 'any' ? rules.skills.map((s) => s.index) : rule.skill === 'class' ? (cls?.skillChoice.from ?? []) : null;
    out.push({
      classIndex: x.classIndex,
      className: cls?.name ?? x.classIndex,
      skillOptions: list ? list.filter((s) => !known.has(s)) : null,
      toolOptions: rule.toolChoice ?? null,
      tool: rule.tool ?? null,
    });
  }
  return out;
}

/** What's still to choose for classes taken by multiclassing (empty: nothing). */
export function multiclassMissing(c: Character, rules: RulesData): { kind: 'skill' | 'instrument'; classIndex: string; className: string }[] {
  const picks = c.choices?.multiclassPicks ?? [];
  const missing: { kind: 'skill' | 'instrument'; classIndex: string; className: string }[] = [];
  for (const n of multiclassNeeds(c, rules)) {
    const mine = picks.find((p) => p.classIndex === n.classIndex);
    if (n.skillOptions?.length && !(mine?.skill && n.skillOptions.includes(mine.skill))) missing.push({ kind: 'skill', classIndex: n.classIndex, className: n.className });
    if (n.toolOptions?.length && !(mine?.tool && n.toolOptions.includes(mine.tool))) missing.push({ kind: 'instrument', classIndex: n.classIndex, className: n.className });
  }
  return missing;
}

/** The character with one multiclass pick changed. */
export function setMulticlassPick(c: Character, classIndex: string, patch: { skill?: string; tool?: string }): Character['choices'] {
  const ch = c.choices ?? {};
  const picks = ch.multiclassPicks ?? [];
  const mine = picks.find((p) => p.classIndex === classIndex) ?? { classIndex };
  return { ...ch, multiclassPicks: [...picks.filter((p) => p.classIndex !== classIndex), { ...mine, ...patch }] };
}

/** Hit dice in the order they were gained: the first class's level 1 die, then the rest. */
function hitDiceOf(c: Character, rules: RulesData): number[] {
  return classLevels(c).flatMap((x) => Array.from({ length: x.level }, () => rules.classes.find((k) => k.index === x.classIndex)?.hitDie ?? 8));
}

/** Average hit points for all of a character's classes (level 1: full die; then the average roll), without species bonuses. */
export function averageHpFor(c: Character, rules: RulesData, conMod: number): number {
  const [first = 8, ...rest] = hitDiceOf(c, rules);
  return Math.max(1, first + conMod + rest.reduce((a, d) => a + Math.max(1, Math.floor(d / 2) + 1 + conMod), 0));
}

/** The most hit points a character's classes can give (every die rolled its highest), without species bonuses. */
export function maxHpFor(c: Character, rules: RulesData, conMod: number): number {
  const [first = 8, ...rest] = hitDiceOf(c, rules);
  return Math.max(1, first + conMod + rest.reduce((a, d) => a + Math.max(1, d + conMod), 0));
}
