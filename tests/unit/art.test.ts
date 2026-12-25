// The art pipeline (scripts/art/) and the art index the screens load (shared/art.ts).
// No pictures here: the matcher is tried on made-up file names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ART_INDEX, MAP_THINGS, TEXTURES, atlasAt, autoArtLevel, isTvBrowser, lightAtlas, lighterLevel, npcGroup, parseArtIndex, pickVariant, placeSalt, type ArtIndex } from '../../shared/art.ts';
import { ART_FILE } from '../../worker/art.ts';
import { describe, headerSize, packShelves, type PackFile } from '../../scripts/art/pack.ts';
import { MAP_RULES, TEXTURE_RULES, matchMapThing, matchMonster, matchTexture, spread, tokenBase } from '../../scripts/art/match.ts';

const token = (path: string) => describe('tokens', path, { w: 400, h: 400 });
const core = (path: string) => describe('core', path, { w: 400, h: 400 });

test('a variant is the same every time, and always one of the n', () => {
  for (let i = 0; i < 200; i++) {
    const salt = placeSalt(i * 1.37, i * 0.51);
    const v = pickVariant(5, 42, salt);
    assert.ok(v >= 0 && v < 5);
    assert.equal(pickVariant(5, 42, salt), v);
  }
  assert.equal(pickVariant(1, 42, 'x'), 0);
  assert.equal(pickVariant(0, 42, 'x'), 0);
  // Different places and seeds spread over the variants.
  const seen = new Set(Array.from({ length: 50 }, (_, i) => pickVariant(4, 7, `t${i}`)));
  assert.equal(seen.size, 4);
  // Float noise in a position doesn't change the choice.
  assert.equal(placeSalt(3.00001, 4.99999), placeSalt(3, 5));
});

const goodIndex = (): ArtIndex => ({
  version: 1,
  credit: 'credit',
  ppu: 80,
  atlases: ['atlas-0-abc.webp'],
  sprites: [
    { a: 0, x: 0, y: 0, w: 80, h: 80, u: 80, fw: 1, fh: 1, cx: 40, cy: 40 },
    { a: 0, x: 80, y: 0, w: 160, h: 80, u: 80, fw: 2, fh: 1, cx: 80, cy: 40 },
  ],
  things: { tree: [0, 1], 'monster:goblin-boss': [1] },
});

test('a good art index is read as it is', () => {
  const index = parseArtIndex(JSON.parse(JSON.stringify(goodIndex())));
  assert.deepEqual(index, goodIndex());
});

test('an art index with the wrong shape is refused', () => {
  assert.equal(parseArtIndex(null), null);
  assert.equal(parseArtIndex('index'), null);
  assert.equal(parseArtIndex({ ...goodIndex(), version: 2 }), null);
  assert.equal(parseArtIndex({ ...goodIndex(), ppu: 0 }), null);
  assert.equal(parseArtIndex({ ...goodIndex(), atlases: ['../secret.webp'] }), null);
  assert.equal(parseArtIndex({ ...goodIndex(), atlases: ['atlas.png'] }), null);
  assert.equal(parseArtIndex({ ...goodIndex(), things: null }), null);
});

test('bad sprites and links are dropped, keeping the numbers in line', () => {
  const data = goodIndex() as unknown as { sprites: unknown[]; things: Record<string, unknown> };
  data.sprites[0] = { a: 3, x: 0, y: 0, w: 1, h: 1, u: 1, fw: 1, fh: 1, cx: 0, cy: 0 }; // no atlas 3
  data.things.rock = [5, -1, 1.5, 'x'];
  data.things.well = 'no';
  const index = parseArtIndex(data)!;
  assert.equal(index.sprites.length, 2);
  assert.equal(index.sprites[0].w, 0);
  assert.deepEqual(index.things.tree, [1]);
  assert.equal(index.things.rock, undefined);
  assert.equal(index.things.well, undefined);
});

test('textures are read with the index, bad ones dropped', () => {
  const data = { ...goodIndex(), textures: { 'ground:grass': { file: 'tex-ground-grass-1.webp', w: 6, h: 6 }, 'floor:wood': { file: '../x.webp', w: 5, h: 5 }, 'roof:slate': { file: 'tex-roof.webp', w: 0, h: 4 }, 'wall:wood': { file: 'tex-wall.webp', w: 4, h: 500 } } };
  const index = parseArtIndex(JSON.parse(JSON.stringify(data)))!;
  assert.deepEqual(index.textures, { 'ground:grass': { file: 'tex-ground-grass-1.webp', w: 6, h: 6 } });
  // An index with no good textures reads as one without any (older indexes).
  assert.equal(parseArtIndex({ ...goodIndex(), textures: { a: 1 } })!.textures, undefined);
});

test('the sheet of the fight effects is read with the index, a bad one dropped', () => {
  const fx = { file: 'fx-0123456789.webp', w: 100, h: 50, at: { sword: [0, 0, 40, 20] } };
  assert.deepEqual(parseArtIndex(JSON.parse(JSON.stringify({ ...goodIndex(), fx })))!.fx, fx);
  assert.equal(parseArtIndex({ ...goodIndex(), fx: { ...fx, file: '../x.webp' } })!.fx, undefined);
  assert.equal(parseArtIndex(goodIndex())!.fx, undefined);
});

test('every map thing and texture has a rule', () => {
  const noRule = ['market-stall']; // no picture in the packs yet (docs/ART-GAPS.md)
  for (const k of MAP_THINGS) if (!noRule.includes(k)) assert.ok(MAP_RULES[k], k);
  for (const k of TEXTURES) assert.ok(TEXTURE_RULES[k], k);
});

test('a texture is the first file its rule matches, by name only', () => {
  const dir = 'Woodlands/!Wilderness/Textures/Grass/';
  const files: PackFile[] = ['Grass_Short_A_02', 'Grass_Short_A_01', 'Grass_Rough_A_01'].map((n) => core(`${dir}${n}.webp`));
  const t = matchTexture(files, TEXTURE_RULES['ground:grass'])!;
  assert.equal(t.file, `core:${dir}Grass_Short_A_01.webp`);
  assert.equal(t.kind, 'tile');
  assert.ok(t.units > 0);
  assert.equal(matchTexture([], TEXTURE_RULES['ground:grass']), null);
  // Only the core pack: the same name among the tokens is not a texture.
  assert.equal(matchTexture([describe('tokens', `${dir}Grass_Short_A_01.webp`, { w: 400, h: 400 })], TEXTURE_RULES['ground:grass']), null);
});

test('townsfolk jobs map to look groups', () => {
  assert.equal(npcGroup('Innkeeper'), 'innkeeper');
  assert.equal(npcGroup('captain of the guard'), 'guard');
  assert.equal(npcGroup('blacksmith'), 'blacksmith');
  assert.equal(npcGroup('an orphan child'), 'child');
  assert.equal(npcGroup('weaver'), 'villager');
  assert.equal(npcGroup(''), 'villager');
});

test('file names give squares, size and scale', () => {
  const tree = core('Woodlands/!Wilderness/Flora/Trees/Tree_Green_A1_6x6.webp');
  assert.equal(tree.category, 'Woodlands/!Wilderness/Flora/Trees');
  assert.equal(tree.name, 'Tree_Green_A1_6x6');
  assert.deepEqual(tree.squares, { w: 6, h: 6 });
  const ogre = token('Creatures/Giant/Ogre_A1_Large_Scale150.webp');
  assert.equal(ogre.size, 'Large');
  assert.equal(ogre.scale, 1.5);
  assert.deepEqual(ogre.squares, { w: 2, h: 2 });
  // No squares in the name: from the pixels at 200 per square.
  assert.deepEqual(describe('core', 'A/Thing_A1.webp', { w: 300, h: 100 }).squares, { w: 1.5, h: 0.5 });
});

test('picture sizes are read from the first bytes of a file', () => {
  const png = Buffer.alloc(24);
  png.writeUInt32BE(0x89504e47, 0);
  png.writeUInt32BE(640, 16);
  png.writeUInt32BE(480, 20);
  assert.deepEqual(headerSize(png), { w: 640, h: 480 });
  const webp = Buffer.alloc(30);
  webp.write('RIFF', 0, 'ascii');
  webp.write('WEBP', 8, 'ascii');
  webp.write('VP8X', 12, 'ascii');
  webp.writeUIntLE(1999, 24, 3);
  webp.writeUIntLE(399, 27, 3);
  assert.deepEqual(headerSize(webp), { w: 2000, h: 400 });
  assert.deepEqual(headerSize(Buffer.from('not a picture')), { w: 0, h: 0 });
});

test('token names lose their variant code and plurals', () => {
  assert.deepEqual(tokenBase('Goblin_Fighter_B1_Greatsword_01'), ['goblin', 'fighter']);
  assert.deepEqual(tokenBase('Core_Giant_Spiders_A1_Large'), ['giant', 'spider']);
  assert.deepEqual(tokenBase('!Ogre_Large_Scale150'), ['ogre']);
});

const tokens = [
  token('Creatures/Beast/Spider_A1.webp'),
  token('Creatures/Beast/Giant_Spider_A1_Large.webp'),
  token('Creatures/Beast/Giant_Spider_B1_Large.webp'),
  token('Creatures/Giant/Ogre_B1_Large.webp'),
  token('Creatures/Giant/Ogre_A1_Large.webp'),
  token('Creatures/Giant/Ogre_Chieftain_A1_Large.webp'),
  token('Creatures/Giant/Ogre_Tail_A1_Large.webp'),
  token('Humanoids/Goblin/Goblin_Fighter_A1.webp'),
  token('Humanoids/Goblin/Goblin_Barbarian_A1.webp'),
];

test('a monster gets the tokens with its own name, sorted', () => {
  const ogre = matchMonster(tokens, { index: 'ogre', name: 'Ogre', size: 'Large' }).map((t) => t.name);
  assert.deepEqual(ogre, ['Ogre_A1_Large', 'Ogre_B1_Large']);
  // The same however the packs list their files.
  const again = matchMonster([...tokens].reverse(), { index: 'ogre', name: 'Ogre', size: 'Large' }).map((t) => t.name);
  assert.deepEqual(again, ogre);
});

test('a token drawn for another size is another creature', () => {
  const spider = matchMonster(tokens, { index: 'spider', name: 'Spider', size: 'Tiny' }).map((t) => t.name);
  assert.deepEqual(spider, ['Spider_A1']);
  const giant = matchMonster(tokens, { index: 'giant-spider', name: 'Giant Spider', size: 'Large' }).map((t) => t.name);
  assert.deepEqual(giant, ['Giant_Spider_A1_Large', 'Giant_Spider_B1_Large']);
});

test('hand-picked looks win over names', () => {
  const boss = matchMonster(tokens, { index: 'goblin-boss', name: 'Goblin Boss', size: 'Small' }).map((t) => t.name);
  assert.deepEqual(boss, ['Goblin_Barbarian_A1']);
});

test('spread picks evenly over a list', () => {
  assert.deepEqual(spread([1, 2, 3], 5), [1, 2, 3]);
  assert.deepEqual(spread([0, 1, 2, 3, 4, 5, 6, 7], 4), [0, 2, 4, 6]);
});

test('map things follow their rule, whatever the order of the files', () => {
  const dir = 'Woodlands/!Wilderness/Flora/Trees/';
  const files: PackFile[] = ['Tree_Green_B2_6x6', 'Tree_Green_A1_6x6', 'Tree_Dead_A1_6x6', 'Tree_Green_C3_7x7', 'Tree_Green_A1_2x2'].map((n) => core(`${dir}${n}.webp`));
  const a = matchMapThing(files, MAP_RULES.tree)!;
  const b = matchMapThing([...files].reverse(), MAP_RULES.tree)!;
  assert.deepEqual(a, b);
  assert.deepEqual(a.files, ['Tree_Green_A1_6x6', 'Tree_Green_B2_6x6', 'Tree_Green_C3_7x7'].map((n) => `core:${dir}${n}.webp`));
  assert.equal(a.as, 'object');
  assert.equal(matchMapThing([], MAP_RULES.tree), null);
});

test('atlas shelves never overlap and stay inside', () => {
  const sizes = Array.from({ length: 60 }, (_, i) => ({ w: 30 + ((i * 37) % 200), h: 20 + ((i * 53) % 180) }));
  const size = 512;
  const spots = packShelves(sizes, size, 4);
  assert.equal(spots.length, sizes.length);
  for (const [i, s] of spots.entries()) {
    assert.equal(s.x % 2, 0);
    assert.equal(s.y % 2, 0);
    assert.ok(s.x >= 0 && s.y >= 0 && s.x + sizes[i].w <= size && s.y + sizes[i].h <= size);
    for (let j = 0; j < i; j++) {
      const o = spots[j];
      if (o.a !== s.a) continue;
      const apart = s.x >= o.x + sizes[j].w || o.x >= s.x + sizes[i].w || s.y >= o.y + sizes[j].h || o.y >= s.y + sizes[i].h;
      assert.ok(apart, `pictures ${i} and ${j} overlap`);
    }
  }
  assert.ok(Math.max(...spots.map((s) => s.a)) >= 1, 'spills into a second atlas');
  assert.throws(() => packShelves([{ w: 600, h: 10 }], size, 4));
});

test('graphics levels: file names, and what each device gets on Automatic', () => {
  assert.equal(atlasAt('atlas-0-abc.webp', 'ultra'), 'atlas-0-abc.webp');
  assert.equal(atlasAt('atlas-0-abc.webp', 'high'), 'atlas-0-abc.hi.webp');
  assert.equal(atlasAt('atlas-0-abc.webp', 'medium'), 'atlas-0-abc.sd.webp');
  assert.equal(atlasAt('atlas-0-abc.webp', 'low'), 'atlas-0-abc.lo.webp');
  // Older screens still ask for the light one by its old name.
  assert.equal(lightAtlas('atlas-0-abc.webp'), 'atlas-0-abc.sd.webp');
  // The server hands out every level, and nothing else.
  for (const level of ['ultra', 'high', 'medium', 'low'] as const) assert.ok(ART_FILE.test(atlasAt('tex-grass-1a2b.webp', level)), level);
  assert.ok(!ART_FILE.test('atlas-0-abc.xx.webp') && !ART_FILE.test('../index.json'));
  assert.ok(ART_FILE.test('index.json') && ART_FILE.test(ART_INDEX), 'old and new indexes');

  const phone = { mainScreen: false, minSide: 390 };
  assert.equal(autoArtLevel({ mainScreen: true, minSide: 390, dpr: 1, memory: 8 }), 'ultra', 'a computer as Main Screen gets the sharpest');
  assert.equal(autoArtLevel({ mainScreen: true, minSide: 390, dpr: 1 }), 'ultra', 'also when it does not say its memory');
  assert.equal(autoArtLevel({ mainScreen: true, minSide: 1080, dpr: 1, memory: 2 }), 'medium', 'but not with little memory');
  assert.equal(autoArtLevel({ mainScreen: true, minSide: 1080, dpr: 1, tv: true }), 'medium', "a TV's own browser");
  assert.equal(autoArtLevel({ mainScreen: true, minSide: 1080, dpr: 1, tv: true, memory: 4 }), 'high', 'a TV with more memory');
  assert.equal(autoArtLevel({ ...phone, dpr: 3, memory: 8 }), 'high', 'a new phone');
  assert.equal(autoArtLevel({ ...phone, dpr: 3 }), 'high', 'an iPhone (no memory reported)');
  assert.equal(autoArtLevel({ ...phone, dpr: 2, memory: 4 }), 'medium', 'a phone with a less sharp screen');
  assert.equal(autoArtLevel({ ...phone, dpr: 3, memory: 3 }), 'medium', 'a sharp phone with little memory');
  assert.equal(autoArtLevel({ ...phone, dpr: 2, memory: 2 }), 'low', 'an old or cheap phone');
  assert.equal(autoArtLevel({ mainScreen: false, minSide: 800, dpr: 2 }), 'ultra', 'a tablet');
  assert.equal(autoArtLevel({ mainScreen: false, minSide: 900, dpr: 1, memory: 8 }), 'high', 'a laptop');

  assert.deepEqual((['ultra', 'high', 'medium', 'low'] as const).map(lighterLevel), ['high', 'medium', 'low', null]);
  const tvs = [
    'Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36',
    'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/94.0.4606.128 Safari/537.36 WebAppManager',
    'Mozilla/5.0 (Linux; Android 10; BRAVIA 4K VH2) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Linux; Android 9; AFTMM) AppleWebKit/537.36 (KHTML, like Gecko) Silk/120.0 like Chrome/120.0.0.0 Safari/537.36',
  ];
  for (const a of tvs) assert.ok(isTvBrowser(a), a);
  const others = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
  ];
  for (const a of others) assert.ok(!isTvBrowser(a), a);
});
