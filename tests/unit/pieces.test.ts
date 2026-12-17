// Pieces (shared/pieces.ts): small hand-arranged groups of things. Each stays inside its box
// whichever way it's turned or mirrored, its things never overlap, and its kinds have art.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PIECES, layPiece, pickPiece, pieceBox } from '../../shared/pieces.ts';
import { FURNITURE_KINDS } from '../../shared/art.ts';
import { makeRng } from '../../shared/random.ts';
import { rect } from '../../shared/shapes.ts';
import { polysOverlap } from '../../shared/settle.ts';
import { pointInPoly } from '../../shared/shapes.ts';

test('every piece fits its box, turned and mirrored, and its things never overlap (small ones only just touch)', () => {
  assert.ok(PIECES.length >= 15, `${PIECES.length} pieces`);
  for (const piece of PIECES) {
    for (let way = 0; way < 8; way++) {
      const a = (way % 4) * (Math.PI / 2);
      const u = { x: Math.cos(a), y: Math.sin(a) };
      const n = { x: -Math.sin(a), y: Math.cos(a) };
      const at = { x: 50, y: 50 };
      const box = pieceBox(piece, at, u, n);
      // (a little slack: things wobble a few degrees)
      const grown = box.map((p) => ({ x: p.x + Math.sign(p.x - (box[0].x + box[2].x) / 2) * 0.15, y: p.y + Math.sign(p.y - (box[0].y + box[2].y) / 2) * 0.15 }));
      for (let s = 0; s < 12; s++) {
        const laid = layPiece(makeRng(way * 100 + s), piece, at, u, n, way >= 4);
        // (small things lie loosely and may touch a little: their middles never overlap)
        const things = laid.flatMap((l) => (l.t === 'thing' ? [l.w === 1 && l.h === 1 ? rect(l.x, l.y, 0.6, 0.6, l.a) : rect(l.x, l.y, l.w * 0.92, l.h * 0.92, l.a)] : []));
        for (let i = 0; i < things.length; i++) for (let j = i + 1; j < things.length; j++) assert.ok(!polysOverlap(things[i], things[j], 0), `${piece.name}: things overlap`);
        for (const l of laid) {
          const pts = l.t === 'thing' ? (l.w === 1 && l.h === 1 ? rect(l.x, l.y, 0.6, 0.6, l.a) : rect(l.x, l.y, l.w * 0.92, l.h * 0.92, l.a)) : l.t === 'track' ? l.pts : l.poly;
          for (const p of pts) assert.ok(pointInPoly(p, grown), `${piece.name}: sticks out of its box`);
          if (l.t === 'thing') assert.ok((FURNITURE_KINDS as readonly string[]).includes(l.kind), `${piece.name}: no art for ${l.kind}`);
        }
      }
    }
  }
});

test('the spots each have pieces, and the same seed picks the same piece and lays it out the same', () => {
  for (const spot of ['door', 'shop door', 'side wall', 'back wall', 'yard', 'square edge', 'stall row', 'square', 'well', 'street', 'farmyard', 'smithy', 'field gate'] as const) {
    const a = pickPiece(makeRng(7), spot);
    assert.ok(a, `pieces for ${spot}`);
    assert.equal(pickPiece(makeRng(7), spot), a);
    const at = { x: 10, y: 10 };
    assert.deepEqual(layPiece(makeRng(3), a!, at, { x: 1, y: 0 }, { x: 0, y: 1 }), layPiece(makeRng(3), a!, at, { x: 1, y: 0 }, { x: 0, y: 1 }));
  }
});
