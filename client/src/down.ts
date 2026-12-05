// How a creature at 0 hit points looks: a character who is dying (making death saves)
// must not look like a dead monster.

import type { RoomState, Token } from '../../shared/protocol.ts';

/**
 * 'dying': a character at 0 HP making death saves. 'stable': knocked out but not dying
 * (stabilised, or asleep from a spell). 'out': dead, or a monster dropped to 0 HP.
 */
export function downState(token: Token, state: Pick<RoomState, 'characters'>): 'dying' | 'stable' | 'out' | null {
  const c = token.conditions ?? [];
  if (c.includes('dead')) return 'out';
  if (!c.includes('unconscious')) return null;
  // Only characters make death saves; a monster at 0 HP is out of the fight.
  if (!token.characterId && token.kind !== 'player') return 'out';
  const character = state.characters?.find((x) => x.id === token.characterId);
  if (c.includes('stable') || (character && character.hp.current > 0)) return 'stable';
  return 'dying';
}
