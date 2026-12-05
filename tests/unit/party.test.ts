// The party: who has a token, what happens to it when a player leaves, and which token a
// player gets back when they return (on the same phone or another one).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inParty, tokenForCharacter, tokensOfLeaver } from '../../shared/party.ts';
import type { Token } from '../../shared/protocol.ts';

const token = (id: string, extra: Partial<Token> = {}): Token => ({ id, x: 0, y: 0, name: id, label: id, color: '', kind: 'player', ownerId: null, speedFt: 30, ...extra });

test('a player token is in the party until its player leaves', () => {
  assert.equal(inParty(token('a')), true);
  assert.equal(inParty(token('a', { left: true })), false);
  assert.equal(inParty(token('g', { kind: 'monster' })), false);
});

test('leaving: the character token is parked, an empty token goes, other tokens stay', () => {
  const tokens = [
    token('hero', { ownerId: 'ana', characterId: 'c1' }),
    token('empty', { ownerId: 'ana' }),
    token('gone', { ownerId: 'ana', characterId: 'deleted' }),
    token('cat', { ownerId: 'ana', kind: 'npc' }), // a familiar
    token('bram', { ownerId: 'bram', characterId: 'c2' }),
  ];
  const r = tokensOfLeaver(tokens, 'ana', (id) => id === 'c1' || id === 'c2');
  assert.deepEqual(r, { park: ['hero'], remove: ['empty', 'gone'] });
});

test('coming back: the character keeps its own token, even one held by another phone', () => {
  const tokens = [token('old', { ownerId: 'old-phone', characterId: 'c1', left: true }), token('other', { ownerId: 'new-phone' })];
  assert.equal(tokenForCharacter(tokens, 'c1', 'new-phone')?.id, 'old');
});

test('coming back: an empty token of theirs is used when the character has none', () => {
  const tokens = [token('mine', { ownerId: 'p1' }), token('theirs', { ownerId: 'p2' }), token('other-hero', { ownerId: 'p1', characterId: 'c9' })];
  assert.equal(tokenForCharacter(tokens, 'c1', 'p1')?.id, 'mine');
  assert.equal(tokenForCharacter(tokens, 'c1', 'p3'), undefined);
});
