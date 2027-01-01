// The dice thrown over the map (client/src/dice): they end on the number the game rolled, off the
// creatures, and nothing is thrown for a roll players shouldn't know of.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Timetable } from '../../client/src/board/fx/when.ts';
import { solid, turned, type Kind } from '../../client/src/dice/solids.ts';
import { numbersOf, throwDice } from '../../client/src/dice/throw.ts';
import { canThrow, diceOf, missedRolls } from '../../client/src/dice/when.ts';
import type { DiceRoll, Side } from '../../shared/protocol.ts';
import { rollSeen } from '../../worker/room/players.ts';

const screen = { w: 1280, h: 720 };
const SIDES: Side[] = ['bottom', 'left', 'right', 'top'];
const UP: Record<Side, [number, number]> = { bottom: [0, 1], top: [0, -1], left: [1, 0], right: [-1, 0] };

test('every die ends flat on the table with its number on top, the right way up for who reads it', () => {
  for (const kind of [4, 6, 8, 10, 12, 20, 100] as Kind[])
    for (let value = 1; value <= (kind === 100 ? 10 : kind); value++) {
      const side = SIDES[value % 4];
      const t = throwDice({ dice: [{ kind, value, dropped: false }], side, reads: side, along: 0.5, screen, busy: [], label: { w: 260, h: 90 }, ms: 1500, seed: `${kind} ${value}`, short: value % 2 === 0 });
      const [x, y, z, w] = t.dice[0].way.slice(-4);
      const face = solid(kind).faces.find((f) => f.value === value)!;
      assert.ok(turned([x, y, z, w], face.normal)[2] > 0.999, `d${kind}: ${value} is on top`);
      const up = turned([x, y, z, w], face.up);
      assert.ok(up[0] * UP[side][0] + up[1] * UP[side][1] > 0.9, `d${kind}: ${value} can be read from the ${side}`);
      assert.ok(t.hits.length > 0 && t.hits.every((h) => h.at <= 1500), 'it is heard, until it lies still');
    }
});

test('dice lie on the screen, not on the creatures and not on each other', () => {
  const busy = [{ x: 500, y: 300, r: 40 }, { x: 640, y: 360, r: 40 }, { x: 760, y: 330, r: 70 }, { x0: 340, y0: 580, x1: 940, y1: 720 }];
  for (let i = 0; i < 40; i++) {
    const dice = Array.from({ length: 1 + (i % 8) }, () => ({ kind: 6 as Kind, value: 1 + (i % 6), dropped: false }));
    const t = throwDice({ dice, side: SIDES[i % 4], reads: 'bottom', along: 0.5, screen, busy, label: { w: 200, h: 60 }, ms: 900, seed: `throw ${i}`, short: true });
    for (const [n, d] of t.dice.entries()) {
      const { x, y } = d.rest;
      const r = d.size * 0.8;
      assert.ok(x > r && y > r && x < screen.w - r && y < screen.h - r, `throw ${i}: on the screen`);
      for (const b of busy) if ('r' in b) assert.ok(Math.hypot(b.x - x, b.y - y) > b.r + d.size * 0.6, `throw ${i}: off the creatures`);
      for (const o of t.dice.slice(n + 1)) assert.ok(Math.hypot(o.rest.x - x, o.rest.y - y) > d.size * 1.7, `throw ${i}: beside each other`);
    }
  }
});

const roll = (more: Partial<DiceRoll>): DiceRoll => ({ id: 'r', byId: 'dm', byName: 'Goblin', label: 'Goblin attacks Ana: Scimitar', groups: [{ sides: 20, rolls: [14], kept: [14], total: 14 }], modifier: 4, total: 18, at: 0, ...more });

test('which dice are thrown for a roll', () => {
  assert.deepEqual(diceOf(roll({})), [{ kind: 20, value: 14, dropped: false }]);
  assert.deepEqual(diceOf(roll({ groups: [{ sides: 20, rolls: [7, 7], kept: [7], total: 7 }] })).map((d) => d.dropped), [false, true], 'Advantage: one doesn’t count');
  assert.deepEqual(diceOf(roll({ groups: [{ sides: 100, rolls: [100, 45, 3], kept: [100, 45, 3], total: 148 }] })).map((d) => [d.kind, d.value]), [[100, 10], [10, 10], [100, 4], [10, 5], [100, 10], [10, 3]]);
  assert.equal(diceOf(roll({ groups: [{ sides: 4, rolls: [7], kept: [7], total: 7 }] }))[0].kind, 8, 'a number the die doesn’t have: the next one that does');
  assert.equal(diceOf(roll({ groups: [] })).length, 0);
});

test('the damage dice of a hit are thrown with its d20, unless someone unseen is in it', () => {
  const damageDice = [{ sides: 6, rolls: [3, 5] }];
  assert.deepEqual(diceOf(roll({ damageDice })).map((d) => [d.kind, d.value, d.dropped]), [[20, 14, false], [6, 3, false], [6, 5, false]]);
  const outcomes = [{ target: 'Ana', targetId: 'a', result: 'hit' as const, damage: 8 }];
  assert.deepEqual(rollSeen(roll({ damageDice, outcomes }))!.damageDice, damageDice);
  assert.equal(rollSeen(roll({ damageDice, outcomes, unseen: { by: true, targets: [] } }))!.damageDice, undefined);
  assert.equal(rollSeen(roll({ damageDice, outcomes, unseen: { targets: ['a'] } }))!.damageDice, undefined);
});

test('dice leave the room above a creature free for its numbers', () => {
  const creatures = [{ x: 640, y: 360, r: 40 }, { x: 760, y: 330, r: 70 }, { x: 500, y: 300, r: 40 }];
  const busy = [...creatures, ...creatures.map(numbersOf)];
  for (let i = 0; i < 20; i++) {
    const dice = Array.from({ length: 8 }, () => ({ kind: 6 as Kind, value: 1 + (i % 6), dropped: false }));
    const t = throwDice({ dice, side: SIDES[i % 4], reads: 'bottom', along: 0.5, screen, busy, label: { w: 96, h: 58 }, ms: 900, seed: `numbers ${i}`, short: true });
    for (const d of t.dice)
      for (const c of creatures) assert.ok(!(Math.abs(d.rest.x - c.x) < 2 * c.r && d.rest.y > c.y - 4 * c.r && d.rest.y < c.y), `throw ${i}: not where a number stands`);
  }
});

test('a roll whose dice can’t be drawn gets its card, unless something else tells it', () => {
  const told = new Set(['strike']);
  assert.equal(canThrow('ready', { works: true }, told), true);
  assert.equal(canThrow('early', null, told), false);
  assert.equal(canThrow('lost', { works: false }, told), false);
  assert.equal(canThrow('strike', null, told), false);
  assert.deepEqual([...missedRolls()], ['early', 'lost']);
});

test('nothing is thrown for someone players can’t see, not even on the DM’s device', () => {
  const hidden = roll({ unseen: { by: true, targets: [] }, outcomes: [{ target: 'Ana', targetId: 'a', result: 'hit', damage: 5 }] });
  assert.equal(diceOf(hidden).length, 0);
  const told = rollSeen(hidden)!;
  assert.ok(told.outcomes!.length, 'players learn that Ana was hit');
  assert.equal(diceOf(told).length, 0, 'but no die comes from nowhere');
});

test('a blow lands when its die can be read, and only where dice are thrown', () => {
  const strike = { id: 'r', by: 'g', to: 'a', with: 'Scimitar', how: 'melee' as const, weapon: 'scimitar', result: 'hit' as const, damage: 5, at: 10_000 };
  const around = { spot: () => ({ x: 1, y: 1 }), area: () => null };
  const [plain] = new Timetable().plan([strike], around);
  const [waits] = new Timetable().plan([{ ...strike }], { ...around, dice: () => 10_800 });
  assert.equal(plain.scene.start, 10_000);
  assert.ok(waits.hit >= 10_800 && waits.hit < 10_900, 'as it comes to rest');
  assert.ok(waits.scene.start > 10_000 && waits.scene.start < 10_800, 'the swing begins while it still rolls');
});
