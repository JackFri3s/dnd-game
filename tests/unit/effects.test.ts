// What a fight looks like: which effect belongs to which weapon, spell and damage (board/fx/table.ts),
// and when each blow lands (board/fx/when.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { POWERS, SIZES, bleeds, landsAt, lengthOf, lingers, moveOf, powerOf, type Move } from '../../client/src/board/fx/table.ts';
import { Timetable, type Around } from '../../client/src/board/fx/when.ts';
import { blowSounds } from '../../client/src/sounds.ts';
import type { Strike } from '../../shared/protocol.ts';

const data = (name: string) => JSON.parse(readFileSync(new URL(`../../client/src/rules/${name}.json`, import.meta.url), 'utf8'));
const strike = (more: Partial<Strike>): Strike => ({ id: 'r1', to: 'b', by: 'a', how: 'melee', with: '', result: 'hit', damage: 5, ...more });
const form = (m: Move) => (m.act === 'spell' ? m.form : m.act);

test('every weapon of the rules has its own effect', () => {
  const weapons = (data('srd-2024').items as { index: string; name: string; kind: string }[]).filter((i) => i.kind === 'weapon');
  assert.ok(weapons.length >= 35, `${weapons.length} weapons`);
  for (const w of weapons) {
    const m = moveOf(strike({ weapon: w.index, with: w.name }));
    assert.ok(['swing', 'thrust', 'shoot', 'lash'].includes(m.act), `${w.index} is ${m.act}`);
  }
  const tool = (index: string, how: Strike['how'] = 'melee') => {
    const m = moveOf(strike({ weapon: index, with: index, how }));
    return 'tool' in m ? `${m.act} ${m.tool}` : m.act;
  };
  assert.equal(tool('longsword'), 'swing longsword');
  assert.equal(tool('mace'), 'swing mace');
  assert.equal(tool('spear'), 'thrust spear');
  assert.equal(tool('spear', 'ranged'), 'throw spear');
  assert.equal(tool('longbow', 'ranged'), 'shoot longbow');
});

test('weapons keep their proportion to whoever holds them', () => {
  const within = (names: (keyof typeof SIZES)[], from: number, to: number) => {
    for (const n of names) assert.ok(SIZES[n] >= from && SIZES[n] <= to, `${n} is ${SIZES[n]} of a body`);
  };
  within(['dagger', 'dart', 'sickle', 'pistol', 'handbow'], 0.2, 0.4);
  within(['longsword', 'shortsword', 'scimitar', 'rapier', 'battleaxe', 'mace', 'warhammer', 'handaxe'], 0.4, 0.75);
  within(['greatsword', 'greataxe', 'maul', 'greatclub', 'spear', 'staff', 'trident'], 0.7, 1);
  within(['longbow', 'shortbow'], 0.6, 0.95);
  within(['arrow', 'bolt'], 0.3, 0.55);
  // Only what has reach is longer than its bearer.
  for (const [n, size] of Object.entries(SIZES)) assert.ok(size <= (['glaive', 'halberd', 'lance', 'pike'].includes(n) ? 1.3 : 1), n);
  // An ogre's club is twice a man's.
  assert.equal(lengthOf(SIZES.greatclub, 60), 2 * lengthOf(SIZES.greatclub, 30));
});

test('monsters fight with what their attack is called', () => {
  const act = (name: string, how: Strike['how'] = 'melee') => form(moveOf(strike({ with: name, how })));
  assert.equal(act('Bite'), 'bite');
  assert.equal(act('Rend'), 'claw');
  assert.equal(act('Slam'), 'slam');
  assert.equal(act('Tentacles'), 'lash');
  assert.equal(act('Unarmed Strike'), 'slam');
  assert.equal(act('Scimitar'), 'swing');
  assert.equal(act('Rock', 'ranged'), 'throw');
  assert.equal(act('Light Crossbow', 'ranged'), 'shoot');
  assert.equal(act('Something nobody thought of'), 'slam');
  // A flaming sword is still a sword.
  const m = moveOf(strike({ weapon: 'longsword', with: 'Longsword', damageType: 'fire' }));
  assert.deepEqual([m.act, m.act === 'swing' && m.power], ['swing', 'fire']);
});

test('every spell of the rules shows something, in the colour of its damage', () => {
  const spells = data('srd-2024').spells as { index: string; name: string; damage?: { type?: string } }[];
  assert.ok(spells.length > 300);
  for (const s of spells)
    for (const how of ['spell', 'cast'] as const)
      for (const areaId of [undefined, 'x']) {
        const m = moveOf(strike({ how, with: s.name, spell: s.index, areaId, damageType: s.damage?.type }));
        assert.ok(landsAt(m, false, 300) > 0 && landsAt(m, true, 300) < 3, `${s.index} lands`);
        assert.ok(lingers(m) > 0.5, `${s.index} is seen`);
        if (m.act === 'spell') assert.ok(POWERS.includes(m.power), s.index);
      }
  const look = (spell: string, more: Partial<Strike> = {}) => {
    const m = moveOf(strike({ how: 'spell', with: spell, spell, ...more }));
    return m.act === 'spell' ? `${m.form} ${m.power}` : m.act;
  };
  assert.equal(look('fire-bolt', { damageType: 'fire' }), 'bolt fire');
  assert.equal(look('magic-missile', { damageType: 'force' }), 'darts force');
  assert.equal(look('chromatic-orb', { damageType: 'cold' }), 'bolt cold');
  assert.equal(look('cone-of-cold', { damageType: 'cold', areaId: 'x' }), 'burst cold');
  assert.equal(look('cure-wounds', { how: 'heal', healed: 5 }), 'heal radiant');
  assert.equal(look('shield', { how: 'cast' }), 'ward force');
  assert.equal(look('counterspell', { how: 'cast' }), 'counter arcane');
  assert.equal(look('misty-step', { how: 'cast' }), 'vanish arcane');
});

test('a spell is made of what it is, not of letters in its name', () => {
  const power = (spell: string, more: Partial<Strike> = {}) => {
    const m = moveOf(strike({ how: 'cast', with: spell, spell, damage: 0, result: 'info', ...more }));
    return m.act === 'spell' ? m.power : m.act;
  };
  // Charm holds no harm, a tsunami no sun; faerie fire doesn't burn, and a ward against poison isn't poison.
  assert.deepEqual(['charm-person', 'charm-monster', 'tsunami', 'faerie-fire', 'protection-from-poison', 'death-ward'].map((s) => power(s)), ['psychic', 'psychic', 'cold', 'arcane', 'force', 'radiant']);
  assert.deepEqual(['wall-of-fire', 'flaming-sphere', 'finger-of-death', 'ice-knife', 'sunbeam', 'wall-of-ice', 'harm'].map((s) => power(s)), ['fire', 'fire', 'necrotic', 'cold', 'radiant', 'cold', 'necrotic']);
  assert.equal(powerOf('charming'), null);
  assert.equal(powerOf('Alarm'), null);
  // Every spell with damage is made of that damage, whatever it is called.
  for (const s of data('srd-2024').spells as { index: string; name: string; damage?: { type?: string } }[]) {
    const typed = powerOf(s.damage?.type);
    const named = powerOf(s.index);
    if (typed && named) assert.ok(typed === named || ['ice-knife', 'flame-strike', 'storm-of-vengeance', 'meteor-swarm', 'ice-storm', 'insect-plague', 'wall-of-thorns'].includes(s.index), `${s.index}: ${named}, not ${typed}`);
  }
});

test('every kind of damage has an effect of its own', () => {
  for (const type of ['fire', 'cold', 'lightning', 'thunder', 'acid', 'poison', 'necrotic', 'radiant', 'force', 'psychic']) {
    assert.equal(powerOf(type), type);
    for (const areaId of [undefined, 'x']) {
      const m = moveOf(strike({ how: 'spell', with: 'Homebrew', damageType: type, areaId }));
      assert.ok(m.act === 'spell' && m.power === type, type);
    }
  }
});

test('bones, stone and ghosts leave no blood', () => {
  assert.equal(bleeds(undefined), true);
  assert.equal(bleeds({ creature: 'Fiend', monster: 'gnoll-warrior' }), true);
  for (const s of [{ creature: 'Undead', monster: 'skeleton' }, { creature: 'Construct', monster: 'stone-golem' }, { creature: 'Ooze' }, { creature: 'Elemental' }]) assert.equal(bleeds(s), false);
});

const spots: Record<string, { x: number; y: number }> = { a: { x: 0, y: 0 }, b: { x: 1, y: 0 }, c: { x: 3, y: 0 }, far: { x: 9, y: 0 } };
const around: Around = {
  spot: (id) => spots[id] ?? null,
  area: (id) => (id === 'ball' ? { id, shape: 'sphere', sizeFt: 20, label: 'Fireball', origin: { x: 0, y: 0 }, target: { x: 3, y: 0 }, g: { kind: 'circle', cx: 3, cy: 0, r: 4 } } : null) as ReturnType<Around['area']>,
};
const at = 1000;

test('blows of a group play one after another, quickly; the same strike keeps its time', () => {
  const plan = new Timetable();
  const all = ['r1', 'r2', 'r3'].map((id) => ({ ...strike({ id, weapon: 'scimitar', with: 'Scimitar', together: 'g' }), at }));
  const first = plan.plan(all.slice(0, 1), around);
  const timed = plan.plan(all, around);
  assert.equal(timed[0], first[0]);
  assert.ok(timed[0].hit < timed[1].hit && timed[1].hit < timed[2].hit);
  assert.ok(timed[2].hit - timed[0].hit < 1500, 'quickly');
});

test('an area bursts once, for everyone in it, further out a little later', () => {
  const plan = new Timetable();
  const ball = { how: 'spell' as const, with: 'Fireball', spell: 'fireball', damageType: 'fire', areaId: 'ball' };
  const all = [strike({ ...ball, how: 'cast', to: 'a', damage: 0, result: 'info' }), strike({ ...ball, to: 'c' }), strike({ ...ball, to: 'far' })].map((s) => ({ ...s, at }));
  const timed = plan.plan(all, around);
  assert.equal(new Set(timed.map((s) => s.scene)).size, 1);
  const [scene] = timed.map((s) => s.scene);
  assert.deepEqual(scene.on.map((o) => o.to), ['c', 'far']);
  assert.ok(scene.on[1].hit > scene.on[0].hit && scene.on[0].hit > scene.start + 1000, 'it has to fly there first');
  assert.equal(blowSounds(scene)[0]?.file.startsWith('snd-fire-spell'), true);
  // Someone who walks into it later: the ball doesn't burst again.
  const later = plan.plan([...all, { ...strike({ ...ball, id: 'r2', to: 'b' }), at: at + 5000 }], around);
  assert.equal(later[3].scene.late, true);
});

test('nobody a screen cannot see is given a place', () => {
  const [s] = new Timetable().plan([{ ...strike({ by: undefined, weapon: 'longbow', how: 'ranged' }), at }], around);
  assert.equal(s.scene.by, undefined);
  assert.equal(s.scene.from, undefined);
});
