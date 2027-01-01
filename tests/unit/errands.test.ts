import assert from 'node:assert/strict';
import { test } from 'node:test';
import { errandWalks, lengthOf } from '../../client/src/board/living/walks.ts';
import { errandsAt, MINUTE, NEAR } from '../../shared/errands.ts';
import { publicPlace, type Place } from '../../shared/places.ts';

const folk = (x: number, y: number) => ({ t: 'furniture' as const, kind: 'townsfolk' as const, x, y, w: 0.9, h: 0.9, a: 0 });
const village = (seed = 7): Place =>
  ({
    kind: 'village',
    seed,
    size: { w: 30, h: 30 },
    walls: [],
    entrances: [{ id: 'd', name: 'Door', kind: 'building', bid: 'b', x: 20.5, y: 20.5 }],
    features: [folk(5.5, 5.5), folk(8.5, 12.5), folk(12.5, 6.5), { t: 'well', x: 11, y: 11 }],
  }) as unknown as Place;

test('the same minute on the same map gives the same errands, and one or two of them', () => {
  for (let m = 0; m < 30; m++) {
    const walks = errandWalks(village(), m, []);
    assert.deepEqual(walks, errandWalks(village(), m, []));
    assert.ok(walks.length >= 1 && walks.length <= 2);
    for (const w of walks) {
      assert.ok(lengthOf(w.route!.way!) <= NEAR);
      // (there, the pause and back are over before the next minute's)
      assert.ok(w.errand! + ((2 * lengthOf(w.route!.way!)) / 0.9 + 6) * 1000 < (m + 1) * MINUTE);
    }
  }
});

test('who goes does not hang on where the party stands', () => {
  for (let m = 0; m < 30; m++) {
    const free = errandWalks(village(), m, []).map((w) => [w.id, w.to]);
    const round = errandWalks(village(), m, [{ x: 8.5, y: 8.5 }]).map((w) => [w.id, w.to]);
    assert.deepEqual(round, free);
  }
});

test('no errands outside a village, nor with nobody about', () => {
  assert.equal(errandsAt({ ...village(), kind: 'building' }, 1).count, 0);
  assert.equal(errandsAt({ ...village(), features: [] }, 1).count, 0);
});

test('a player screen, sent only what players may know, works out the same errands', () => {
  const dm = { ...village(), stands: [{ x: 5.5, y: 5.5, a: 0, why: 'door' }], indoors: [folk(1, 1)], slot: 'midday' } as unknown as Place;
  dm.entrances.push({ id: 'h', name: 'Cellar', kind: 'building', x: 3.5, y: 14.5, hidden: true });
  for (let m = 0; m < 30; m++) assert.deepEqual(errandWalks(publicPlace(dm), m, []), errandWalks(dm, m, []));
});
