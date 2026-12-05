import type { Token } from './protocol.ts';

// Who is in the party. A player's token stands for their character, so a player gets one
// only once they have a character. When a player leaves (or the DM removes them) their
// character's token is parked out of sight instead of deleted: it belongs to the campaign,
// and they (or whoever the DM gives the character to) get it back where it was.

/** A player token that is really at the table: rolls initiative, travels, can be attacked. */
export function inParty(t: Pick<Token, 'kind' | 'left'>): boolean {
  return t.kind === 'player' && !t.left;
}

/** What happens to someone's tokens when they leave: their character's token is parked, an empty one goes. */
export function tokensOfLeaver(tokens: Token[], memberId: string, hasCharacter: (characterId: string) => boolean): { park: string[]; remove: string[] } {
  const park: string[] = [];
  const remove: string[] = [];
  for (const t of tokens) {
    if (t.ownerId !== memberId || t.kind !== 'player') continue;
    if (t.characterId && hasCharacter(t.characterId)) park.push(t.id);
    else remove.push(t.id);
  }
  return { park, remove };
}

/**
 * The token a player playing this character should use: the character's own token
 * (even if another device of theirs had it), else an empty player token they already own.
 */
export function tokenForCharacter(tokens: Token[], characterId: string, memberId: string): Token | undefined {
  return (
    tokens.find((t) => t.kind === 'player' && t.characterId === characterId) ??
    tokens.find((t) => t.kind === 'player' && t.ownerId === memberId && !t.characterId)
  );
}

/** Same name, ignoring capitals and spaces around it. */
export const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * A player back on a new phone asks for their character. They simply get it when nobody
 * is playing it right now and their name matches (the name its player used, or the
 * character's own name); otherwise the Dungeon Master is asked to hand it over.
 */
export function claimCheck(
  character: { name: string; ownerId: string | null },
  me: { id: string; name: string },
  owner: { name: string; connected: boolean } | undefined,
  alreadyPlaying: boolean,
): { result: 'take' | 'ask' } | { error: string } {
  if (character.ownerId === me.id) return { error: 'This is already your character.' };
  if (alreadyPlaying) return { error: 'You already play a character. Retire it first (on its sheet) to take another.' };
  if (owner?.connected) return { error: `Someone else is playing ${character.name} right now.` };
  // A character nobody played (made by the DM, or retired) is the DM's to give.
  if (!character.ownerId) return { result: 'ask' };
  const matches = (owner && sameName(owner.name, me.name)) || sameName(character.name, me.name);
  return { result: matches ? 'take' : 'ask' };
}
