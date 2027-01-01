import assert from 'node:assert/strict';
import { test } from 'node:test';
import { medians, slower, type Run } from '../../scripts/tap-judge.ts';

const run = (answer: number | null, freeze = 200): Run => ({ rows: [{ who: 'phone', name: 'tap', answer, frozen_dm: 100, frozen_phone: 90, frozen_main: 80 }], longest: { main: freeze } });
const runs = (...answers: number[]) => answers.map((a) => run(a));

test('medians: one wild run does not move them', () => {
  assert.equal(medians(runs(100, 120, 900)).get('answer phone tap'), 120);
  assert.equal(medians(runs(100, 120)).get('answer phone tap'), 110);
});

test('slower needs both 35% and 75 ms over the median', () => {
  assert.deepEqual(slower(runs(100, 100, 100), runs(100, 400, 100)), []);
  assert.deepEqual(slower(runs(20, 20, 20), runs(90, 90, 90)), [], '70 ms more');
  assert.deepEqual(slower(runs(300, 300, 300), runs(390, 390, 390)), [], '30% more');
  assert.deepEqual(slower(runs(200, 200, 200), runs(280, 280, 280)), ['answer phone tap']);
});

test('a freeze in most runs, an answer that never comes and a tap that is gone all fail', () => {
  const base = [run(100, 200), run(100, 220), run(100, 210)];
  assert.deepEqual(slower(base, [run(100, 440), run(100, 150), run(100, 400)]), ['longest freeze main']);
  assert.deepEqual(slower(base, [run(null, 200), run(null, 200), run(100, 200)]), ['answer phone tap']);
  assert.deepEqual(slower(base, [{ rows: [], longest: { main: 200 } }]), ['answer phone tap']);
});
