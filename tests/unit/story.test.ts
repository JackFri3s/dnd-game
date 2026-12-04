import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterCheck, directionWord, npcReply, playerLine, SOCIAL_DC, type TalkFacts } from '../../shared/talk.ts';
import { makeQuest } from '../../shared/quests.ts';
import { makeRng } from '../../shared/random.ts';

const facts: TalkFacts = {
  placeName: 'Oakvale',
  mood: 'peaceful',
  description: 'A quiet village by the river.',
  time: 'day',
  places: [{ name: 'Old Mine', dir: 'north', far: true }],
  quests: [{ title: 'Clear out the Old Mine', text: 'Goblins took the old mine.', reward: '50 gp' }],
};
const npc = { name: 'Wim Wainwright', role: 'guard', personality: 'calm', secret: 'stole from the temple years ago' };

test('social checks: the DC and how attitude changes', () => {
  assert.deepEqual(SOCIAL_DC, { friendly: 10, indifferent: 15, hostile: 20 });
  assert.equal(afterCheck('persuade', 'hostile', true), 'indifferent');
  assert.equal(afterCheck('persuade', 'indifferent', false), 'indifferent');
  assert.equal(afterCheck('intimidate', 'friendly', true), 'indifferent');
  assert.equal(afterCheck('deceive', 'indifferent', false), 'hostile');
  assert.equal(afterCheck('greet', 'friendly', false), 'friendly');
});

test('directions in words (y grows down the map)', () => {
  assert.equal(directionWord({ x: 0, y: 0 }, { x: 10, y: 0 }), 'east');
  assert.equal(directionWord({ x: 0, y: 0 }, { x: 0, y: -10 }), 'north');
  assert.equal(directionWord({ x: 0, y: 0 }, { x: -5, y: 5 }), 'south-west');
});

test('what the player says', () => {
  assert.equal(playerLine('greet'), 'Hello there!');
  assert.equal(playerLine('say', '  Where is the mayor? '), 'Where is the mayor?');
  assert.equal(playerLine('persuade', 'Please help us'), 'Please help us');
});

test('people answer from what they know', () => {
  const rng = makeRng(1);
  assert.match(npcReply(npc, 'work', 'indifferent', facts, rng), /Goblins took the old mine\. I can pay: 50 gp/);
  assert.match(npcReply(npc, 'work', 'hostile', facts, rng), /Prove you can be trusted/);
  assert.match(npcReply(npc, 'directions', 'friendly', facts, rng), /Old Mine is a good walk to the north/);
  assert.match(npcReply(npc, 'insight', 'indifferent', facts, rng, { success: true }), /Wim is hiding something\. They’re afraid/);
  assert.equal(npcReply(npc, 'insight', 'indifferent', facts, rng, { success: false }), 'They give nothing away.');
  assert.equal(npcReply(npc, 'about', 'hostile', facts, rng), 'That’s none of your business.');
});

test('made-up quests come from the place and its people', () => {
  const place = {
    name: 'Oakvale',
    npcs: [
      { id: 'a', name: 'Wim Wainwright', role: 'guard' },
      { id: 'b', name: 'Rosa Reed', role: 'baker' },
    ],
    entrances: [{ id: 'e', kind: 'cave', name: 'Wolf Cave' }],
    context: { level: 3 },
  } as unknown as Parameters<typeof makeQuest>[1];
  for (let seed = 1; seed < 30; seed++) {
    const q = makeQuest(makeRng(seed), place, place.npcs[0]);
    assert.equal(q.giver, 'Wim Wainwright');
    assert.equal(q.giverId, 'a');
    assert.equal(q.status, 'offered');
    assert.ok(q.title && q.text && q.reward, 'a title, a story and a reward');
    assert.ok(q.steps.length >= 2 && q.steps.every((s) => !s.done));
  }
});
