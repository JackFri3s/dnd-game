// The villagers' day (shared/daily.ts): where they go by the time of day, and that whoever
// they are stays the same, in games made before this too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayAt, folkId, slotOf, type Slot } from '../../shared/daily.ts';
import { wakeFolk } from '../../shared/folk.ts';
import { generatePlace } from '../../shared/generate.ts';
import type { Feature } from '../../shared/places.ts';
import { walksBetween } from '../../client/src/board/living/walks.ts';

const village = () => ({ id: 'p', ...generatePlace('village', 5, { description: '', mood: 'peaceful', size: 'medium', level: 1 }) });
type Village = ReturnType<typeof village>;
const folk = (p: { features: Feature[] }) => p.features.flatMap((f) => (f.t === 'furniture' && f.kind === 'townsfolk' ? [f] : []));
const go = (p: Village, slot: Slot, taken: { x: number; y: number }[] = []): Village => ({ ...p, ...dayAt(p, slot, taken)! });
const who = (p: Village) => new Map(folk(p).map((f) => [folkId(f), wakeFolk(p, f)] as const).map(([id, n]) => [id, `${n.role} ${n.personality} ${n.secret}`]));

test('the button names the time of day', () => {
  assert.equal(slotOf('night', 'morning'), 'night');
  assert.equal(slotOf('day', undefined), 'midday');
});

test('a village made before this goes about its day, and everyone stays the same person', () => {
  const made = village();
  assert.ok(folk(made).length >= 4 && !made.indoors && folk(made).every((f) => !f.who));
  const before = who(made);
  let place = made;
  for (const slot of ['morning', 'evening', 'night', 'midday', 'morning'] as const) {
    place = go(place, slot);
    if (slot === 'night') {
      assert.equal(folk(place).length, 0);
      assert.equal(place.indoors!.length, before.size);
    } else assert.deepEqual(who(place), before, slot);
  }
  assert.equal(place.features.length, made.features.length);
});

test('they move, nobody onto a creature or onto each other, the same way every time', () => {
  const made = village();
  const evening = go(made, 'evening');
  assert.ok(folk(evening).some((f) => f.who!.x !== f.x || f.who!.y !== f.y));
  assert.deepEqual(go(made, 'evening').features, evening.features);
  const taken = folk(evening).map((f) => ({ x: f.x, y: f.y }));
  for (const f of folk(go(made, 'evening', taken))) assert.ok(!taken.some((t) => Math.hypot(t.x - f.x, t.y - f.y) < 0.9));
});

test('someone the DM put somewhere by hand stays there', () => {
  const made = village();
  const mine: Feature = { t: 'furniture', kind: 'townsfolk', x: 2.5, y: 2.5, w: 1, h: 1, a: 0 };
  made.features.push(mine);
  assert.ok(go(made, 'night').features.includes(mine));
  assert.equal(dayAt({ seed: 1, features: [mine] }, 'night', []), null);
});

test('the screens see who walks: to a new spot, indoors at night, out again', () => {
  const made = village();
  const night = go(made, 'night');
  const leaving = walksBetween(made, night, new Set());
  assert.equal(leaving.length, folk(made).length);
  assert.ok(leaving.every((w) => !w.key && w.path.length >= 2));
  const out = walksBetween(night, go(night, 'morning'), new Set());
  assert.ok(out.length === leaving.length && out.every((w) => w.key));
  // (one brought to life is no walker)
  const f = folk(made)[0];
  assert.equal(walksBetween(made, night, new Set([`${f.x},${f.y}`])).length, leaving.length - 1);
});
