// Walking into a building on the map (and arriving at a place) puts each of the party on a
// square of their own: inside, lined up with the grid, not on furniture and with no wall
// running through their square.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePlace } from '../../shared/generate.ts';
import { allWalls, ensureDoorIds, inBuilding, insideDoor, type Feature, type Place } from '../../shared/places.ts';
import type { Token } from '../../shared/protocol.ts';
import { setDown } from '../../shared/arrive.ts';

type Building = Extract<Feature, { t: 'building' }>;
type P = { x: number; y: number };
const ctx = (size: Place['context']['size']): Place['context'] => ({ description: '', mood: '', size, level: 3 });
const stored = <T>(place: T): T => JSON.parse(JSON.stringify(place, (_k, v) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 100) / 100 : v)));
const half = (v: number) => Math.abs(v - Math.floor(v) - 0.5) < 1e-6;

const party = (n: number): Token[] =>
  Array.from({ length: n }, (_, i) => ({ id: `t${i}`, x: 0, y: 0, name: `P${i}`, label: `P${i}`, color: '#fff', kind: 'player', ownerId: null, speedFt: 30 }) as Token);

function segDist(p: P, [x1, y1, x2, y2]: number[]) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((p.x - x1) * dx + (p.y - y1) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - x1 - dx * t, p.y - y1 - dy * t);
}

/** What's wrong with where a creature stands (nothing: fine). Checked the way a playtester would. */
function trouble(place: Place, t: P): string | null {
  if (!half(t.x) || !half(t.y)) return 'off the squares';
  for (const f of place.features) {
    if (f.t !== 'furniture' && f.t !== 'stairs') continue;
    const dx = t.x - f.x;
    const dy = t.y - f.y;
    const lx = dx * Math.cos(f.a) + dy * Math.sin(f.a);
    const ly = -dx * Math.sin(f.a) + dy * Math.cos(f.a);
    if (Math.abs(lx) < f.w / 2 - 0.1 && Math.abs(ly) < f.h / 2 - 0.1) return `on ${f.t === 'furniture' ? f.kind : 'stairs'}`;
  }
  const near = Math.min(...allWalls(place).map((w) => segDist(t, w)));
  if (near < 0.499) return `in a wall (${near.toFixed(2)})`;
  return null;
}

test('walking into any building puts the party inside (or, in a cramped cottage, at its door), on free squares clear of furniture and walls', () => {
  let checked = 0;
  let people = 0;
  let outside = 0;
  const bad: string[] = [];
  for (const seed of [3, 7922, 15841, 23760, 31679]) {
    for (const kind of ['village', 'town', 'land'] as const) {
      const v = stored(generatePlace(kind, seed, ctx('medium'))) as Place;
      ensureDoorIds(v.features);
      for (const e of v.entrances.filter((x) => x.embedded && x.kind === 'building')) {
        const b = v.features.find((f): f is Building => f.t === 'building' && f.id === e.bid);
        const who = party(4);
        setDown(v, [{ at: insideDoor(v, e), within: b ? (p) => inBuilding(b, p) : undefined }, { at: e }], who, [], v.size);
        const spots = new Set(who.map((t) => `${t.x},${t.y}`));
        if (spots.size !== who.length) bad.push(`${kind} ${seed} ${e.name}: two on one square`);
        for (const t of who) {
          const why = trouble(v, t);
          if (why) bad.push(`${kind} ${seed} ${e.name}: ${t.name} at ${t.x},${t.y} ${why}`);
          people++;
          if (b && !inBuilding(b, t)) {
            outside++;
            if (Math.hypot(t.x - e.x, t.y - e.y) > 4) bad.push(`${kind} ${seed} ${e.name}: ${t.name} outside, away from the door`);
          }
        }
        checked++;
      }
    }
  }
  assert.ok(checked > 40, `only ${checked} buildings`);
  assert.deepEqual(bad, []);
  console.log(`walk-in: ${checked} buildings, ${outside} of ${people} wait at the door`);
  assert.ok(outside < people * 0.08, `${outside} of ${people} left outside`);
});

test('arriving at a place puts the party on free squares near the start', () => {
  for (const seed of [3, 7922, 15841]) {
    for (const kind of ['village', 'town', 'land', 'cave', 'dungeon'] as const) {
      const v = stored(generatePlace(kind, seed, ctx('medium'))) as Place;
      ensureDoorIds(v.features);
      const who = party(5);
      setDown(v, [{ at: v.start }], who, [], v.size);
      assert.equal(new Set(who.map((t) => `${t.x},${t.y}`)).size, who.length, `${kind} ${seed}: two on one square`);
      for (const t of who) assert.equal(trouble(v, t), null, `${kind} ${seed}: ${t.name} at ${t.x},${t.y}`);
    }
  }
});
