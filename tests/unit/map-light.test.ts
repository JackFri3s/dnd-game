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
  // (the approved test scene's midday: a faint warm white)
  assert.equal(noon.ambient, 0xfffcf4);
  assert.equal(noon.lights.filter((g) => g.kind === 'window').length, 0);
  const evening = lightFor(town, HOURS.evening, []);
  const windows = evening.lights.filter((g) => g.kind === 'window');
  assert.ok(windows.length > 50, `many lit windows (${windows.length})`);
  const buildings = town.features.filter((f): f is Extract<Feature, { t: 'building' }> => f.t === 'building');
  const inside = windows.filter((w) => buildings.some((b) => inBuilding(b, w)));
  assert.ok(inside.length < windows.length * 0.1, `the light falls outside (${inside.length} of ${windows.length} inside)`);
  // At night only some houses are still lit, and the same ones every time.
  const night = lightFor(town, HOURS.night, []).lights.filter((g) => g.kind === 'window');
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

test("a building's lamps at night stay inside its walls, and so do an opened house's in a village", () => {
  const ctx = { description: '', mood: 'peaceful' as const, size: 'medium' as const, level: 1 };
  const inn = { ...generatePlace('building', 13, ctx, undefined, 'inn'), id: 'i', parentId: null, parentEntranceId: null };
  const night = lightFor(inn, HOURS.night, []);
  assert.ok(night.indoor && night.indoor.lights.length > 3, 'lamps on the tables and the bar');
  assert.ok(night.indoor.within.length > 0, 'kept inside the walls');
  assert.equal(night.lights.length, 0, 'no light left unclipped');
  const made = generatePlace('village', 42, ctx);
  const village = { ...made, id: 'v', parentId: null, parentEntranceId: null };
  const b = village.features.find((f): f is Extract<Feature, { t: 'building' }> => f.t === 'building' && f.type === 'inn' && !!f.id)!;
  assert.equal(lightFor(village, HOURS.night, []).indoor, undefined);
  const open = lightFor(village, HOURS.night, [], b.id);
  assert.ok(open.indoor && open.indoor.lights.length > 0 && open.indoor.lights.every((l) => inBuilding(b, l)), 'lamps inside the opened inn');
  assert.equal(lightFor(village, HOURS.midday, [], b.id).indoor, undefined, 'none by day');
});
