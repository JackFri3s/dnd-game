// The painted edge of a reach: exactly the squares that count lie inside it, walls stop it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reachEdge } from '../../client/src/board/reach.ts';
import { pointInPoly } from '../../shared/shapes.ts';

const board = { w: 200, h: 200 };
const none = { behind: new Set<string>(), walls: [], board };

test('the middle of every square that counts is inside the edge, of every other one outside', () => {
  for (const span of [1, 2, 4])
    for (const squares of [1, 2, 6, 12, 30])
      for (const x of [90, 97]) {
        const box = { x0: x, y0: 100, x1: x + span, y1: 100 + span };
        const edge = reachEdge({ box, squares, ...none });
        for (let i = -squares - 1; i <= span + squares; i++)
          for (let j = -squares - 1; j <= span + squares; j++) {
            const counts = i >= -squares && j >= -squares && i < span + squares && j < span + squares;
            assert.equal(pointInPoly({ x: x + i + 0.5, y: 100 + j + 0.5 }, edge), counts, `size ${span}, ${squares} squares, square ${i},${j}`);
          }
      }
});

test('it stops at a wall, and nothing is painted past the map', () => {
  const box = { x0: 10, y0: 10, x1: 11, y1: 11 };
  const behind = new Set(['11,9', '11,10', '11,11', '12,9', '12,10', '12,11', '12,8', '12,12', '11,8', '11,12']);
  const edge = reachEdge({ box, squares: 2, behind, walls: [[11.2, 0, 11.2, 30]], board });
  assert.ok(edge.every((p) => p.x < 11.25), 'no point behind the wall');
  assert.ok(edge.some((p) => p.x > 11.15 && !p.full), 'the paint goes up to it, the line does not run along it');
  const corner = reachEdge({ box: { x0: 0, y0: 0, x1: 1, y1: 1 }, squares: 6, ...none });
  assert.ok(corner.every((p) => p.x >= 0 && p.y >= 0));
});
