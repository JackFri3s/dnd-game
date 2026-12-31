// The Main Screen camera: who the party is, split parties, fights, the map edge, zoom.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Lead, autoFocus, biggestGroup, keepOnMap, partyTokens, tableCamera } from '../../client/src/camera.ts';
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
  assert.ok(onScreen(tableCamera(s2, screen, { lead: 'c' }), c));
  assert.ok(onScreen(tableCamera(s2, screen, { lead: 'a' }), a));
});

test('nobody has moved yet and the party is far apart: someone is on screen, big enough to read', () => {
  const a = token('a', 0.5, 100); // tokens stand at least their radius from the edge
  const b = token('b', 199.5, 100);
  const cam = tableCamera(room([a, b], [member('a'), member('b')]), screen);
  assert.ok(onScreen(cam, a) || onScreen(cam, b));
  assert.ok(cam.scale >= 36);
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

test('outside a fight: stays with whoever moved last, companions only as far as they fit', () => {
  const [a, b, c] = [token('a', 40, 100), token('b', 52, 103), token('c', 120, 100)];
  const s = room([a, b, c], ['a', 'b', 'c'].map((id) => member(id)));
  const withA = tableCamera(s, screen, { lead: 'a' });
  assert.ok(onScreen(withA, a) && onScreen(withA, b) && !onScreen(withA, c));
  const withC = tableCamera(s, screen, { lead: 'c', held: withA });
  assert.ok(onScreen(withC, c) && !onScreen(withC, a));
  assert.ok(withA.scale >= 36 && withC.scale >= 36, 'never far out to fit them all');
});

test('small steps do not move the view, leaving its middle does', () => {
  const at = (x: number) => room([token('a', x, 100), token('b', 100, 101)], [member('a'), member('b')]);
  const held = tableCamera(at(101), screen, { lead: 'a' });
  assert.equal(tableCamera(at(102.5), screen, { lead: 'a', held }), held);
  const gone = tableCamera(at(112), screen, { lead: 'a', held });
  assert.notDeepEqual(gone, held);
  assert.ok(onScreen(gone, token('a', 112, 100)));
});

test('two who walk at once: it stays with the first until that one stands still', () => {
  const lead = new Lead();
  lead.moved('a', 0);
  lead.moved('b', 500);
  lead.moved('a', 1000);
  lead.moved('b', 1500);
  assert.equal(lead.id, 'a');
  assert.equal(lead.settle(1500), 2000);
  assert.equal(lead.settle(3500), null);
  assert.equal(lead.id, 'b');
  // Someone who moves long after leads at once.
  lead.moved('a', 9000);
  assert.equal(lead.id, 'a');
  // Who had stopped before the other did isn't gone back to.
  lead.moved('b', 9100);
  lead.moved('a', 9200);
  lead.settle(12000);
  assert.equal(lead.id, 'a');
});

const fight = (turn: number, ...ids: string[]) => ({ combat: { round: 1, turn, order: ids.map((tokenId) => ({ tokenId, init: 10 })), moved: {}, used: {} } }) as Partial<RoomState>;

test('in a fight: with whoever has the turn and who is near; both ends while they aim or strike', () => {
  const [a, orc] = [token('a', 60, 100), token('orc', 63, 100, { kind: 'monster', ownerId: null })];
  const [b, wolf] = [token('b', 100, 100), token('wolf', 102, 100, { kind: 'monster', ownerId: null })];
  const s = (turn: number) => room([a, orc, b, wolf], [member('a'), member('b')], fight(turn, 'a', 'orc', 'b', 'wolf'));
  const first = tableCamera(s(0), screen);
  assert.ok(onScreen(first, a) && onScreen(first, orc) && !onScreen(first, b) && first.scale >= 36);
  // The orc, seen from here, takes its turn: nothing moves. Then over to the other two.
  assert.equal(tableCamera(s(1), screen, { held: first }), first);
  const second = tableCamera(s(2), screen, { held: first });
  assert.ok(onScreen(second, b) && onScreen(second, wolf) && !onScreen(second, a));
  // An arrow at the orc: both ends, further out than otherwise.
  const shot = tableCamera(s(2), screen, { held: second, ends: [b, orc], still: true });
  assert.ok(onScreen(shot, b) && onScreen(shot, orc));
  // While it flies nothing moves any more, also when the next turn begins.
  assert.equal(tableCamera(s(3), screen, { held: shot, ends: [b, orc], still: true }), shot);
});

test('the turn of someone unseen: the view stays, wherever they are', () => {
  const [a, far] = [token('a', 60, 100), token('b', 150, 100)];
  const orc = token('orc', 63, 100, { kind: 'monster', ownerId: null });
  // (players' screens are told that it is nobody's turn)
  const s = room([a, far, orc], [member('a'), member('b')], fight(-1, 'a', 'orc', 'b'));
  const held = { x: 61.5, y: 100, scale: 60 };
  assert.equal(tableCamera(s, screen, { held, lead: 'b' }), held);
  // The DM's own state has them, marked hidden: not framed either.
  const spy = token('spy', 20, 20, { kind: 'monster', ownerId: null, hidden: true });
  const dm = room([a, spy], [member('a')], fight(0, 'spy', 'a'));
  assert.ok(!onScreen(tableCamera(dm, screen), spy));
});

test('in a fight: whose turn it is with the nearest foe', () => {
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
