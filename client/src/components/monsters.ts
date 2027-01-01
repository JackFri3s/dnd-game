import { useEffect, useState } from 'react';
import type { TokenStats } from '../../../shared/protocol.ts';
import { ABILITIES, mod, type Ability, type RulesMonster } from '../../../shared/rules.ts';
import { monsterSkills } from '../../../shared/checks.ts';

// The monsters from the rules, loaded when first needed.

let monstersLoading: Promise<RulesMonster[]> | null = null;
export function useMonsters(): RulesMonster[] | null {
  const [list, setList] = useState<RulesMonster[] | null>(null);
  useEffect(() => {
    monstersLoading ??= import('../rules/monsters-2024.json').then((m) => (m.default as unknown as { monsters: RulesMonster[] }).monsters);
    monstersLoading.then(setList);
  }, []);
  return list;
}

/** Token numbers for a monster from the rules. */
export function monsterStats(m: RulesMonster): TokenStats {
  const saves = Object.fromEntries(ABILITIES.map((a) => [a, m.saves[a] ?? mod(m.abilities[a])])) as Record<Ability, number>;
  return {
    hp: { current: m.hp, max: m.hp, temp: 0 },
    ac: m.ac,
    saves,
    initiative: mod(m.abilities.dex),
    resistances: m.resistances,
    immunities: m.immunities,
    vulnerabilities: m.vulnerabilities,
    monster: m.index,
    mods: Object.fromEntries(ABILITIES.map((a) => [a, mod(m.abilities[a])])) as Record<Ability, number>,
    skills: monsterSkills(m.skills),
    prof: Math.max(2, Math.floor((Math.max(m.cr, 1) - 1) / 4) + 2),
    cr: m.cr,
    xp: m.xp,
    creature: m.type,
    size: m.size,
  };
}
