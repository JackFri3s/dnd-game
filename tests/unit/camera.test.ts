// The Main Screen camera: who the party is, split parties, fights, the map edge, zoom.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoFocus, biggestGroup, keepOnMap, partyTokens, tableCamera } from '../../client/src/camera.ts';
import type { Member, RoomState, Token } from '../../shared/protocol.ts';

const screen = { w: 1280, h: 720 };

function token(id: string, x: number, y: number, more: Partial<Token> = {}): Token {
  return { id, x, y, name: id, label: id[0], color: '#000', kind: 'player', ownerId: id, speedFt: 30, ...more };
}
function member(id: string, connected = true): Member {
  return { id, name: id, role: 'player', color: '#000', connected } as Member;
}
function room(tokens: Token[], members: Member[], more: Partial<RoomState> = {}): RoomState {
  return {
    tokens,
    members,
    board: { w: 200, h: 200 },
    view: { x: 0, y: 0 },
    combat: null,
    settings: {},
    table: { pxPerMm: 3.78, hexMm: 25.4, calibrated: true, calibrating: false, viewport: screen, camera: { mode: 'auto', scale: 40 } },
    ...more,
  } as unknown as RoomState;
}
const onScreen = (cam: { x: number; y: number; scale: number }, t: Token) =>
  Math.abs(t.x - cam.x) * cam.scale < screen.w / 2 && Math.abs(t.y - cam.y) * cam.scale < screen.h / 2;

test('the party: only living players still in the game, those at the table first', () => {
  const ana = token('ana', 100, 100);
  const bram = token('bram', 102, 100);
  const kicked = token('gone', 20, 20); // the player was removed, the token stayed
  const nobody = token('x', 30, 30, { ownerId: null });
  const deadOne = token('cid', 40, 40, { conditions: ['dead'] });
  const away = token('dee', 104, 100);
  const s = room([ana, bram, kicked, nobody, deadOne, away], [member('ana'), member('bram'), member('cid'), member('dee', false)]);
  assert.deepEqual(partyTokens(s).map((t) => t.id), ['ana', 'bram']);
  // Nobody connected: every living member's token.
  const s2 = room([ana, away], [member('ana', false), member('dee', false)]);
  assert.deepEqual(partyTokens(s2).map((t) => t.id), ['ana', 'dee']);
  // Nobody qualifies: still every player token, so the screen shows something.
  assert.deepEqual(partyTokens(room([kicked], [])).map((t) => t.id), ['gone']);
});

test('a leftover token far away does not widen the view', () => {
  const s = room([token('ana', 100, 100), token('bram', 103, 101), token('gone', 10, 10)], [member('ana'), member('bram')]);
  const cam = tableCamera(s, screen);
  assert.ok(cam.scale >= 60, `zoomed in on the two (${cam.scale})`);
  assert.ok(Math.abs(cam.x - 101.5) <= 0.5 && Math.abs(cam.y - 100.5) <= 0.5);
});

test('real miniatures, split party: frames a group, not the empty middle', () => {
  const a = token('a', 20, 100);
  const b = token('b', 22, 101);
  const c = token('c', 150, 100);
  const s = room([a, b, c], [member('a'), member('b'), member('c')], { settings: { miniatures: true } } as Partial<RoomState>);
  const cam = tableCamera(s, screen);
  assert.equal(cam.scale, Math.round(3.78 * 25.4));
  assert.ok(onScreen(cam, a) && onScreen(cam, b), 'the bigger group is on screen');
  // Equal groups: the one with whoever moved last.
  const s2 = room([a, c], [member('a'), member('c')], { settings: { miniatures: true } } as Partial<RoomState>);
  assert.ok(onScreen(tableCamera(s2, screen, { lastMovedId: 'c' }), c));
  assert.ok(onScreen(tableCamera(s2, screen, { lastMovedId: 'a' }), a));
});

test('fully digital, a party too wide to fit: someone is still on screen', () => {
  const a = token('a', 0.5, 100); // tokens stand at least their radius from the edge
  const b = token('b', 199.5, 100);
  const cam = tableCamera(room([a, b], [member('a'), member('b')]), screen);
  assert.ok(onScreen(cam, a) || onScreen(cam, b));
});

test('biggest group: the window with the most tokens, ties to the preferred one', () => {
  const ts = [token('a', 0, 0), token('b', 1, 1), token('c', 50, 0)];
  assert.deepEqual(biggestGroup(ts, { w: 20, h: 20 }).map((t) => t.id), ['a', 'b']);
  assert.deepEqual(biggestGroup(ts, { w: 20, h: 20 }, 'c', true).map((t) => t.id), ['c']);
});

test('biggest group on a small view (miniatures at true scale): two close together beat the one who moved last', () => {
  const ts = [token('a', 0, 0), token('b', 2, 0), token('c', 30, 0)];
  assert.deepEqual(biggestGroup(ts, { w: 9, h: 8 }, 'c').map((t) => t.id), ['a', 'b']);
});

test('in a fight: whose turn it is with the nearest foe, or the whole fight when it fits', () => {
  const hero = token('hero', 50, 50);
  const orc = token('orc', 62, 50, { kind: 'monster', ownerId: null }); // 60 ft away: not "near"
  const combat = { round: 1, turn: 0, order: [{ tokenId: 'hero', init: 15 }, { tokenId: 'orc', init: 10 }], moved: {}, used: {} };
  const s = room([hero, orc], [member('hero')], { combat } as Partial<RoomState>);
  assert.deepEqual(autoFocus(s).map((t) => t.id), ['hero', 'orc']);
  const cam = tableCamera(s, screen);
  assert.ok(onScreen(cam, hero) && onScreen(cam, orc));
  // Far apart: whose turn it is is always on screen.
  const far = token('orc', 190, 190, { kind: 'monster', ownerId: null });
  const s2 = room([hero, far], [member('hero')], { combat } as Partial<RoomState>);
  assert.ok(onScreen(tableCamera(s2, screen), hero));
});

test('the view stays on the map at an edge', () => {
  const s = room([token('a', 1, 1)], [member('a')]);
  const cam = tableCamera(s, screen);
  // No grey past the edge.
  assert.ok(cam.x - screen.w / cam.scale / 2 >= 0 && cam.y - screen.h / cam.scale / 2 >= 0);
  // Pointed past the edge by the DM: still inside the map.
  const d = room([token('a', 1, 1)], [member('a')], { view: { x: 0, y: 199 } } as Partial<RoomState>);
  d.table.camera = { mode: 'directed', scale: 40 };
  const dc = tableCamera(d, screen);
  assert.ok(dc.x - screen.w / 80 >= 0 && dc.y + screen.h / 80 <= 200);
  // A small map: zoomed in until it fills the screen.
  const small = room([token('a', 5, 5), token('b', 6, 5)], [member('a'), member('b')], { board: { w: 30, h: 20 } } as Partial<RoomState>);
  const sc = tableCamera(small, screen);
  assert.ok(sc.scale * 30 >= screen.w && sc.scale * 20 >= screen.h);
  // A map smaller than the screen: centred on it.
  assert.deepEqual(keepOnMap({ x: 0, y: 0, scale: 10 }, screen, { w: 20, h: 20 }), { x: 10, y: 10, scale: 10 });
});

test('zooming while following keeps following, closer or further', () => {
  const ts = [token('a', 100, 100), token('b', 103, 100)];
  const base = tableCamera(room(ts, [member('a'), member('b')]), screen);
  const s = room(ts, [member('a'), member('b')]);
  s.table.camera = { mode: 'auto', scale: 40, zoom: 0.5 };
  const out = tableCamera(s, screen);
  assert.equal(out.scale, Math.round(base.scale * 0.5));
  assert.ok(onScreen(out, ts[0]) && onScreen(out, ts[1]));
});

test('pointed by the DM: shows exactly that', () => {
  const s = room([token('a', 100, 100)], [member('a')], { view: { x: 30, y: 40 } } as Partial<RoomState>);
  s.table.camera = { mode: 'directed', scale: 55 };
  assert.deepEqual(tableCamera(s, screen), { x: 30, y: 40, scale: 55 });
});
