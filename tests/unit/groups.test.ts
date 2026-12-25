import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tagSizes, type Tagged } from '../../client/src/board/tags.ts';
import { outlineOf } from '../../shared/grid.ts';
import { actingNow, kindName, several, turnPlaces } from '../../shared/groups.ts';
import type { Combat, Token } from '../../shared/protocol.ts';

// Monsters of one kind in one place of the turn order, and what the map shows of crowds and areas.

const goblin = (id: string, o: Partial<Token> = {}) => ({ id, name: id, label: id, x: 0, y: 0, kind: 'monster', ownerId: null, stats: { hp: null, ac: null, monster: 'goblin-warrior' }, ...o }) as unknown as Token;
const tokens: Record<string, Token> = Object.fromEntries([goblin('g1'), goblin('g2'), goblin('g3'), goblin('ana', { kind: 'player' }), goblin('pet', { ownerId: 'ana' })].map((t) => [t.id, t]));
const order = (...of: [string, number][]) => of.map(([tokenId, init]) => ({ tokenId, init }));
const places = (o: ReturnType<typeof order>, apart?: string[]) => turnPlaces(o, (id) => tokens[id], apart).map((p) => p.map((e) => e.tokenId).join('+'));

test('monsters of one kind with the same Initiative take one place; another Initiative or the DM parts them', () => {
  assert.deepEqual(places(order(['ana', 15], ['g1', 12], ['g2', 12], ['g3', 12])), ['ana', 'g1+g2+g3']);
  assert.deepEqual(places(order(['g3', 18], ['ana', 15], ['g1', 12], ['g2', 12])), ['g3', 'ana', 'g1+g2']);
  assert.deepEqual(places(order(['g1', 12], ['pet', 12], ['g2', 12])), ['g1', 'pet', 'g2']);
  assert.deepEqual(places(order(['g1', 12], ['g2', 12]), ['goblin-warrior']), ['g1', 'g2']);
});

test('who acts now: the rest of the group, from the one whose turn it is', () => {
  const combat = { round: 1, turn: 2, order: order(['ana', 15], ['g1', 12], ['g2', 12], ['g3', 12]), moved: {}, used: {} } as Combat;
  assert.deepEqual(actingNow(combat, (id) => tokens[id]), ['g2', 'g3']);
  assert.deepEqual(actingNow({ ...combat, round: 0 }, (id) => tokens[id]), []);
});

test('several of them, by name', () => {
  assert.equal(kindName('Goblin Warrior 3'), 'Goblin Warrior');
  assert.deepEqual(['Goblin Warrior 2', 'Wolf', 'Harpy', 'Swarm of Rats', 'Merfolk Shaman'].map(several), ['Goblin Warriors', 'Wolves', 'Harpies', 'Swarms of Rats', 'Merfolk Shamans']);
});

test('an area has one edge around it, without the lines between its squares', () => {
  assert.equal(outlineOf(['0,0', '1,0', '0,1', '1,1']).match(/L/g)!.length, 3);
  // A ring of squares: the edge outside and the one round the hole.
  const ring = ['0,0', '1,0', '2,0', '0,1', '2,1', '0,2', '1,2', '2,2'];
  assert.equal(outlineOf(ring).match(/M/g)!.length, 2);
  assert.equal(outlineOf([]), '');
});

test('name tags: readable zoomed out, gone where they would cover others, kept for whoever is tapped', () => {
  const t = (id: string, x: number, y: number, rank = 2): Tagged => ({ id, x, y, span: 1, label: 'GW2', rank });
  const alone = tagSizes([t('a', 0, 0), t('b', 9, 9)], 90);
  assert.deepEqual([...alone.values()], [1, 1]);
  assert.ok(tagSizes([t('a', 0, 0)], 30).get('a')! > 1.5);
  const crowd = [t('a', 0, 0), t('b', 1, 0), t('c', 0, 1), t('d', 1, 1, 0)];
  const sizes = tagSizes(crowd, 24);
  assert.ok(sizes.get('d')! > 0);
  assert.equal(sizes.get('a'), 0);
});
