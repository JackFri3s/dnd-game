// The light of the hour on the map (client/src/board/light.ts): the same from the place and the
// time on every screen; lamps only at dusk and night, and only outdoors a tint.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOURS, hourOf, lightFor } from '../../client/src/board/light.ts';
import { inBuilding, type Feature } from '../../shared/places.ts';
import { speedTestPlace } from '../../client/src/speedtest/town.ts';
import { generatePlace } from '../../shared/generate.ts';

test('the hour comes from day or night and the light of the day', () => {
  assert.equal(hourOf('night', 'morning').name, 'night');
  assert.equal(hourOf('day', undefined).name, 'midday');
  assert.equal(hourOf('day', 'evening').name, 'evening');
});

test('a town at midday has no lamps; in the evening its windows light the ground outside', () => {
  const town = speedTestPlace();
  const noon = lightFor(town, HOURS.midday, []);
  assert.equal(noon.ambient, 0xffffff);
  assert.equal(noon.glows.filter((g) => g.color === 0xffb45a).length, 0);
  const evening = lightFor(town, HOURS.evening, []);
  const windows = evening.glows.filter((g) => g.color === 0xffb45a);
  assert.ok(windows.length > 50, `many lit windows (${windows.length})`);
  const buildings = town.features.filter((f): f is Extract<Feature, { t: 'building' }> => f.t === 'building');
  const inside = windows.filter((w) => buildings.some((b) => inBuilding(b, w)));
  assert.ok(inside.length < windows.length * 0.1, `the light falls outside (${inside.length} of ${windows.length} inside)`);
  // At night only some houses are still lit, and the same ones every time.
  const night = lightFor(town, HOURS.night, []).glows.filter((g) => g.color === 0xffb45a);
  assert.ok(night.length < windows.length && night.length > 0);
  assert.deepEqual(lightFor(town, HOURS.night, []), lightFor(town, HOURS.night, []));
});

test('caves get no tint (the fog makes them dark), but a torch still glows', () => {
  const made = generatePlace('cave', 5, { description: '', mood: 'peaceful', size: 'small', level: 1, biome: 'woodland' });
  const cave = { ...made, id: 'c', parentId: null, parentEntranceId: null };
  const l = lightFor(cave, HOURS.midday, [{ x: 3, y: 3, light: 20 }]);
  assert.equal(l.ambient, null);
  assert.ok(l.glows.some((g) => g.x === 3 && g.y === 3));
});
