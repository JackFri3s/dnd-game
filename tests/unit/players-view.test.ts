// What players' screens get about a fight: never a monster's exact hit points, nor what they can't see.
import assert from 'node:assert/strict';
import test from 'node:test';
import { forPlayers, strikesSeen } from '../../worker/room/players.ts';
import { markExplored, type Sight } from '../../shared/vision.ts';
import type { RoomState, Strike, Token } from '../../shared/protocol.ts';
import type { StoredRoom } from '../../worker/room/types.ts';

const stats = (current: number, max: number) => ({ hp: { current, max, temp: 0 }, ac: 15, monster: 'goblin' });
const token = (id: string, more: object) => ({ id, name: id, x: 0, y: 0, kind: 'monster', ownerId: null, conditions: [], ...more }) as unknown as Token;
const tokens = [
  token('mira', { kind: 'player', ownerId: 'p1' }),
  token('fresh', { stats: stats(7, 7) }),
  token('hurt', { stats: stats(3, 7) }),
  token('dropped', { stats: stats(0, 7), conditions: ['unconscious'] }),
  token('owl', { stats: stats(1, 3), ownerId: 'p1', kind: 'npc' }),
];

function view(list: Token[]) {
  const full = { tokens: list, quests: [], talks: [], doors: {}, traps: [], areas: [], highlight: null, combat: null } as unknown as RoomState;
  return forPlayers(full, { tokens: Object.fromEntries(list.map((t) => [t.id, t])) } as unknown as StoredRoom, null);
}

test('players see that a monster is Bloodied, never its hit points, Armor Class or saves', () => {
  // (also when something is hidden: the other way through forPlayers)
  for (const list of [tokens, [...tokens, token('lurker', { hidden: true, stats: stats(2, 9) })]]) {
    const seen = view(list).tokens;
    const get = (id: string) => seen.find((t) => t.id === id);
    assert.equal(get('lurker'), undefined);
    for (const id of ['fresh', 'hurt', 'dropped']) assert.ok(!('hp' in get(id)!.stats!), `${id} keeps its hit points`);
    for (const id of ['fresh', 'hurt', 'dropped']) assert.ok(!('ac' in get(id)!.stats!) && !('saves' in get(id)!.stats!), `${id} keeps its Armor Class`);
    assert.equal(get('owl')!.stats!.ac, 15);
    assert.equal(get('fresh')!.bloodied, undefined);
    assert.equal(get('hurt')!.bloodied, true);
    assert.equal(get('dropped')!.bloodied, undefined);
    assert.equal(get('hurt')!.stats!.monster, 'goblin');
    // What a player summoned is theirs.
    assert.equal(get('owl')!.stats!.hp.current, 1);
    // The DM's own copy is untouched.
    assert.equal(tokens[2].stats!.hp.current, 3);
  }
});

test('what happened: only to creatures they see, and not who did it out of the dark', () => {
  const lurker = token('lurker', { hidden: true });
  const room = { tokens: Object.fromEntries([...tokens, lurker].map((t) => [t.id, t])) } as unknown as StoredRoom;
  const strike = (by: string, to: string): Strike => ({ id: 'r', by, to, with: 'Shortbow', how: 'ranged', result: 'hit', damage: 4 });
  const seen = strikesSeen([strike('lurker', 'mira'), strike('mira', 'lurker'), strike('mira', 'hurt')], room, null);
  assert.deepEqual(seen.map((s) => [s.by, s.to]), [[undefined, 'mira'], ['mira', 'hurt']]);
  assert.ok(!('by' in seen[0]));
});

test('magic for the picture: never whose or where, when it comes from someone they can’t see', () => {
  const lurker = token('lurker', { hidden: true });
  const room = { tokens: Object.fromEntries([...tokens, lurker].map((t) => [t.id, t])) } as unknown as StoredRoom;
  const cast = (by: string, to: string, more: Partial<Strike> = {}): Strike => ({ id: 'r', by, to, with: 'Fireball', how: 'cast', spell: 'fireball', areaId: 'a1', result: 'info', damage: 0, ...more });
  // An unseen caster's own burst, and one laid on somebody they see: neither is told.
  assert.deepEqual(strikesSeen([cast('lurker', 'lurker'), cast('lurker', 'mira'), cast('mira', 'lurker')], room, null), []);
  // What it does to somebody they see is told, but not the area it came with.
  const [hit] = strikesSeen([cast('lurker', 'mira', { how: 'spell', result: 'failed', damage: 9, condition: 'prone' })], room, null);
  assert.ok(!('by' in hit) && !('areaId' in hit));
  assert.equal(hit.condition, 'prone');
  assert.equal(strikesSeen([cast('mira', 'mira')], room, null)[0].areaId, 'a1');
});

test('harmless magic of someone who isn’t theirs: told only when it shows on somebody else they see', () => {
  const lurker = token('lurker', { hidden: true });
  const inn = token('innkeeper', { kind: 'npc' });
  const room = { tokens: Object.fromEntries([...tokens, lurker, inn].map((t) => [t.id, t])) } as unknown as StoredRoom;
  const cast = (by: string, to: string, more: Partial<Strike> = {}): Strike => ({ id: 'r', by, to, with: 'Mage Armor', how: 'cast', spell: 'mage-armor', result: 'info', damage: 0, ...more });
  const told = (...all: Strike[]) => strikesSeen(all, room, null).map((s) => s.to);
  // The innkeeper who quietly casts on himself, or on someone in hiding, gives himself away to nobody.
  assert.deepEqual(told(cast('innkeeper', 'innkeeper')), []);
  assert.deepEqual(told(cast('innkeeper', 'innkeeper', { id: 'x' }), cast('innkeeper', 'lurker', { id: 'x' })), []);
  assert.deepEqual(told(cast('innkeeper', 'innkeeper', { how: 'heal', spell: 'cure-wounds', healed: 4 })), []);
  // On somebody they see, with an area, as damage, or gone and there again: that is plain to see.
  assert.deepEqual(told(cast('innkeeper', 'innkeeper'), cast('innkeeper', 'hurt')), ['innkeeper', 'hurt']);
  assert.deepEqual(told(cast('innkeeper', 'innkeeper', { spell: 'fog-cloud', areaId: 'a1' })), ['innkeeper']);
  assert.deepEqual(told(cast('innkeeper', 'mira', { how: 'spell', spell: 'fire-bolt', result: 'hit', damage: 3 })), ['mira']);
  assert.deepEqual(told(cast('innkeeper', 'innkeeper', { spell: 'misty-step' })), ['innkeeper']);
  // Their own magic, and a potion's healing, they always see.
  assert.deepEqual(told(cast('mira', 'mira')), ['mira']);
  assert.deepEqual(told(cast('innkeeper', 'innkeeper', { how: 'heal', with: 'Potion of Healing', spell: undefined, healed: 4 })), ['innkeeper']);
});

test('an idea on its way to the players: no number to beat, and not what is planned', () => {
  const full = { tokens: [], quests: [], talks: [], doors: {}, traps: [], areas: [], attempts: [
    { id: 'a', at: 0, from: 'player', stage: 'roll', words: 'sand', who: [{ tokenId: 'mira' }], check: 'acrobatics', dc: 15, effect: { kind: 'prone', targetId: 'hurt' } },
    { id: 'b', at: 0, from: 'dm', stage: 'roll', words: '', who: [{ tokenId: 'mira' }], check: 'stealth', dc: 10, showDc: true },
  ] } as unknown as RoomState;
  const [a, b] = forPlayers(full, { tokens: {} } as unknown as StoredRoom, null).attempts!;
  assert.ok(!('dc' in a) && !('effect' in a));
  assert.equal(b.dc, 10);
  assert.equal(full.attempts![0].dc, 15);
});

test('who acts together stays with the DM: it could name a hidden creature', () => {
  const full = { tokens: [], quests: [], talks: [], doors: {}, traps: [], areas: [], combat: { round: 1, turn: 0, order: [{ tokenId: 'a', init: 9 }], moved: {}, used: {}, together: ['a', 'b'] } } as unknown as RoomState;
  assert.ok(!('together' in forPlayers(full, { tokens: {} } as unknown as StoredRoom, null).combat!));
});

test('what a creature quietly keeps up on itself is not in what players get; what it does to others is', () => {
  const token = (id: string, more: object) => ({ id, name: id, kind: 'npc', x: 1, y: 1, conditions: [], ...more });
  const view = (list: object[]) => {
    const full = { tokens: list, quests: [], talks: [], doors: {}, traps: [], areas: [] } as unknown as RoomState;
    return forPlayers(full, { tokens: Object.fromEntries(list.map((t) => [(t as { id: string }).id, t])), characters: {} } as unknown as StoredRoom, null).tokens;
  };
  const [keeper] = view([token('keeper', { concentration: { spell: 'Disguise' }, buffs: [{ spell: 'Disguise', by: 'keeper' }] })]);
  assert.ok(!JSON.stringify(keeper).includes('Disguise'));
  const [priest, ana] = view([token('priest', { concentration: { spell: 'Bane' } }), token('ana', { kind: 'player', buffs: [{ spell: 'Bane', by: 'priest' }] })]);
  assert.equal(priest.concentration?.spell, 'Bane');
  assert.equal(ana.buffs?.length, 1);
  const [mine] = view([token('mine', { kind: 'player', concentration: { spell: 'Fly' } })]);
  assert.equal(mine.concentration?.spell, 'Fly');
});

test('someone tapped in the scenery stays in the picture out of sight, as no more than a figure', () => {
  const blind = { sees: () => false } as unknown as Sight;
  const smith = (more: object = {}) => token('smith', { kind: 'npc', npcId: 'n1', stood: { x: 5, y: 5 }, x: 5, y: 5, stats: stats(1, 9), conditions: ['poisoned'], ...more });
  const explored: Record<string, string> = {};
  markExplored(explored, { sees: () => true, range: 10 } as unknown as Sight, [{ x: 5, y: 5, darkvision: 0, light: 0 }], 6);
  const look = (list: Token[], known: Record<string, string>) => {
    const full = { tokens: list, quests: [], talks: [], doors: {}, traps: [], areas: [], highlight: null, combat: null } as unknown as RoomState;
    const room = { placeId: 'v', places: { v: { explored: known } }, tokens: Object.fromEntries(list.map((t) => [t.id, t])) } as unknown as StoredRoom;
    return forPlayers(full, room, blind).tokens.find((t) => t.id === 'smith');
  };
  const mira = tokens[0];
  const seen = look([mira, smith()], explored);
  assert.ok(seen && !seen.stats && !seen.conditions && !seen.bloodied, 'there, and nothing of what happens to them');
  assert.equal(look([mira, smith()], {}), undefined, 'not where the party never was');
  assert.equal(look([mira, smith({ x: 9 })], explored), undefined, 'not once they walk about unseen');
  assert.equal(look([mira, smith({ hidden: true })], explored), undefined, 'not when the DM hides them');
  assert.equal(look([mira, smith({ stood: undefined })], explored), undefined, 'nor anyone who never was scenery');
  // Nobody of the party on the map: the Main Screen shows all of it, and them wherever the DM puts them.
  assert.ok(look([smith({ x: 9 })], {}));
  assert.equal(look([smith({ hidden: true })], {}), undefined);
});
