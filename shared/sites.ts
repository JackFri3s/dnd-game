// Outdoor sites found across open land: camps in forest clearings, hunters' camps, standing
// stones, ring-shaped ridges with sinkholes, shrines, wrecked carts by the road, old
// battlefields, fairy rings, crashed caravans, oases, shipwrecks, mushroom groves, lava vents,
// frozen ponds, witches' huts, graveyards... Which ones turn up depends on the biome; who waits
// there depends on the biome, the mood and the party's level. Everything comes from the seed.

import type { Biome } from './biomes.ts';
import type { Point } from './geometry.ts';
import type { Entrance, Feature, Npc, Place, PlaceContext } from './places.ts';
import type { Rng } from './random.ts';
import { blob, pointInPoly } from './shapes.ts';
import { patchBlob, pickTree, r1, treeSize } from './biome-land.ts';
import { makeBuilding } from './buildings.ts';
import { makeNpc, readContext } from './generate.ts';

export type SiteKind =
  | 'camp'
  | 'hunters'
  | 'stones'
  | 'ring'
  | 'shrine'
  | 'cart'
  | 'battle'
  | 'fairy'
  | 'caravan'
  | 'oasis'
  | 'wreck'
  | 'sinkholes'
  | 'grove'
  | 'crystals'
  | 'vent'
  | 'frozen'
  | 'bones'
  | 'hut'
  | 'graves';

/** Which sites turn up in each biome, with weights. */
export const SITES: Record<Biome, [SiteKind, number][]> = {
  woodland: [['camp', 2], ['hunters', 1.5], ['stones', 1], ['ring', 1.2], ['shrine', 1], ['cart', 1.5], ['battle', 0.8], ['fairy', 0.6], ['hut', 0.3], ['graves', 0.6]],
  grassland: [['ring', 2.5], ['stones', 2], ['camp', 1.5], ['cart', 2], ['battle', 1.5], ['shrine', 1], ['sinkholes', 1], ['graves', 0.6]],
  coast: [['wreck', 3], ['camp', 1], ['stones', 1], ['shrine', 1], ['cart', 1], ['graves', 0.5]],
  swamp: [['hut', 2], ['grove', 1.5], ['graves', 1], ['shrine', 1], ['hunters', 1], ['battle', 0.6], ['sinkholes', 0.6]],
  mountain: [['camp', 1.5], ['hunters', 1.5], ['stones', 1], ['shrine', 1.2], ['cart', 1], ['crystals', 1], ['bones', 0.6], ['battle', 0.6]],
  snow: [['frozen', 2.5], ['hunters', 2], ['camp', 1], ['stones', 1.2], ['bones', 1], ['shrine', 0.6]],
  desert: [['caravan', 3], ['oasis', 2], ['bones', 2], ['shrine', 1], ['stones', 0.8], ['sinkholes', 0.8]],
  jungle: [['camp', 1.5], ['shrine', 2], ['grove', 1], ['hunters', 1], ['stones', 1], ['bones', 0.6]],
  volcanic: [['vent', 3], ['bones', 1.5], ['shrine', 1], ['crystals', 1], ['battle', 0.6]],
  feywild: [['fairy', 3], ['grove', 2], ['stones', 1.5], ['shrine', 1.5], ['crystals', 1], ['camp', 0.6]],
  underdark: [['grove', 3], ['crystals', 2.5], ['sinkholes', 1.5], ['camp', 1], ['bones', 1], ['shrine', 1]],
};

/** What the DM sees written by a site (only the DM: it's tied to the site, like room names). */
const NAMES: Record<SiteKind, string[]> = {
  camp: ['Camp in a clearing', 'Old campsite'],
  hunters: ['Hunters’ camp', 'Trappers’ camp'],
  stones: ['Standing stones', 'Stone circle'],
  ring: ['Ring ridge', 'Sunken hollow'],
  shrine: ['Wayside shrine', 'Forgotten shrine'],
  cart: ['Wrecked cart', 'Overturned wagon'],
  battle: ['Old battlefield', 'Site of a skirmish'],
  fairy: ['Fairy ring', 'Mushroom circle'],
  caravan: ['Crashed caravan', 'Lost caravan'],
  oasis: ['Oasis'],
  wreck: ['Shipwreck', 'Beached wreck'],
  sinkholes: ['Sinkholes', 'Collapsed ground'],
  grove: ['Mushroom grove', 'Giant fungus grove'],
  crystals: ['Crystal outcrop', 'Glittering rocks'],
  vent: ['Lava vent', 'Smoking fissure'],
  frozen: ['Frozen pond', 'Ice-fishing hole'],
  bones: ['Giant bones', 'Bone field'],
  hut: ['Hut in the wilds', 'Witch’s hut'],
  graves: ['Lonely graves', 'Old graveyard'],
};

type Encounter = NonNullable<Place['encounters']>[number];

/** Monsters for a site, by biome where it matters: [monster index, challenge rating]. */
export const MONSTERS: Partial<Record<SiteKind, [string, number][]>> = {
  camp: [['bandit', 0.125], ['goblin-warrior', 0.25], ['hobgoblin-warrior', 0.5], ['gnoll-warrior', 0.5], ['bugbear-warrior', 1], ['bandit-captain', 2], ['ogre', 2]],
  battle: [['skeleton', 0.25], ['zombie', 0.25], ['swarm-of-ravens', 0.25], ['ghoul', 1], ['giant-vulture', 1], ['wight', 3]],
  fairy: [['sprite', 0.25], ['blink-dog', 0.25], ['satyr', 0.5], ['dryad', 1], ['will-o-wisp', 2]],
  caravan: [['jackal', 0], ['giant-vulture', 1], ['gnoll-warrior', 0.5], ['giant-hyena', 1], ['giant-scorpion', 3]],
  oasis: [['giant-lizard', 0.25], ['dust-mephit', 0.5], ['crocodile', 0.5], ['giant-scorpion', 3]],
  wreck: [['giant-crab', 0.125], ['sahuagin-warrior', 0.5], ['merrow', 2], ['sea-hag', 2]],
  grove: [['shrieker-fungus', 0], ['violet-fungus', 0.25], ['giant-frog', 0.25], ['grick', 2]],
  crystals: [['darkmantle', 0.5], ['rust-monster', 0.5], ['gargoyle', 2], ['basilisk', 3]],
  vent: [['magma-mephit', 0.5], ['steam-mephit', 0.25], ['hell-hound', 3], ['salamander', 5]],
  frozen: [['ice-mephit', 0.5], ['wolf', 0.25], ['polar-bear', 2], ['winter-wolf', 3]],
  bones: [['jackal', 0], ['giant-vulture', 1], ['hyena', 0], ['ghoul', 1], ['manticore', 3], ['wyvern', 6]],
  hut: [['giant-frog', 0.25], ['will-o-wisp', 2], ['green-hag', 3]],
  graves: [['skeleton', 0.25], ['zombie', 0.25], ['ghoul', 1], ['wight', 3], ['ghost', 4]],
  sinkholes: [['giant-spider', 1], ['swarm-of-bats', 0.25], ['grick', 2]],
  stones: [['will-o-wisp', 2], ['gargoyle', 2]],
};

/** Wild beasts of each biome (hunters' camps are left for a reason). */
export const BEASTS: Record<Biome, [string, number][]> = {
  woodland: [['wolf', 0.25], ['black-bear', 0.5], ['dire-wolf', 1], ['brown-bear', 1], ['giant-spider', 1], ['owlbear', 3]],
  grassland: [['wolf', 0.25], ['giant-boar', 2], ['lion', 1], ['hippogriff', 1], ['griffon', 2]],
  coast: [['giant-crab', 0.125], ['swarm-of-ravens', 0.25], ['harpy', 1], ['merrow', 2]],
  swamp: [['giant-frog', 0.25], ['crocodile', 0.5], ['swarm-of-insects', 0.5], ['giant-constrictor-snake', 2]],
  mountain: [['wolf', 0.25], ['giant-eagle', 1], ['griffon', 2], ['ogre', 2], ['hill-giant', 5]],
  snow: [['wolf', 0.25], ['ice-mephit', 0.5], ['polar-bear', 2], ['winter-wolf', 3]],
  desert: [['jackal', 0], ['giant-lizard', 0.25], ['giant-hyena', 1], ['giant-scorpion', 3]],
  jungle: [['panther', 0.25], ['ape', 0.5], ['tiger', 1], ['giant-constrictor-snake', 2], ['giant-ape', 7]],
  volcanic: [['magma-mephit', 0.5], ['hell-hound', 3], ['salamander', 5]],
  feywild: [['sprite', 0.25], ['blink-dog', 0.25], ['satyr', 0.5], ['dryad', 1]],
  underdark: [['giant-bat', 0.25], ['darkmantle', 0.5], ['grick', 2], ['gelatinous-cube', 2], ['ochre-jelly', 2]],
};

/** A group of monsters right for the party's level (stronger ones fewer). */
export function monstersFor(rng: Rng, table: [string, number][], level: number, at: Point): Encounter {
  const suitable = table.filter(([, cr]) => cr <= Math.max(0.25, level / 2) && cr >= level / 8);
  const [monster, cr] = rng.pick(suitable.length ? suitable : table.slice(0, 2));
  return { monster, count: Math.max(1, Math.min(6, Math.round(level / Math.max(cr, 0.25) / 3))), x: r1(at.x), y: r1(at.y) };
}

export interface SiteArgs {
  rng: Rng;
  kind: SiteKind;
  biome: Biome;
  at: Point;
  id: string;
  ctx: PlaceContext;
  /** A road near by (the wrecked cart lies by one), as a point on it and its direction. */
  road?: { p: Point; dir: number };
  /** Whether a spot (with this much room) is free. */
  free: (p: Point, r: number) => boolean;
}

export interface Site {
  features: Feature[];
  walls: number[][];
  entrances: Entrance[];
  npcs: Npc[];
  encounters: Encounter[];
  /** Ground it takes: nothing else is placed there. */
  footprint: Point[][];
  /** Trees keep out of this circle (the clearing). */
  clearing: { c: Point; r: number };
}

/** The furniture-like things sites are made of (drawn by the screens; see PlaceLayer). */
export const SITE_THINGS = ['tent', 'campfire', 'bedroll', 'log', 'lean-to', 'cart', 'banner', 'weapons', 'mushrooms', 'hull', 'grave', 'firewood', 'rib'] as const;

const edgesOf = (poly: Point[]): number[][] => poly.map((p, i) => [r1(p.x), r1(p.y), r1(poly[(i + 1) % poly.length].x), r1(poly[(i + 1) % poly.length].y)]);

/** Makes a site. Returns null when there's no room for it. */
export function makeSite(a: SiteArgs): Site | null {
  const { rng, kind, biome, at, id, ctx } = a;
  const level = ctx.level;
  const dark = /haunted|abandoned|war|danger|mysterious/.test(ctx.mood);
  const s: Site = { features: [], walls: [], entrances: [], npcs: [], encounters: [], footprint: [], clearing: { c: at, r: 0 } };
  const bid = `s${id}`;
  // Things of the site (tied to it: the DM can move or remove it as one).
  const thing = (k: string, p: Point, w: number, h: number, ang = rng.range(0, Math.PI * 2)) => {
    s.features.push({ t: 'furniture', kind: k, x: r1(p.x), y: r1(p.y), w, h, a: Math.round(ang * 100) / 100, bid });
  };
  const around = (r: number, ang: number): Point => ({ x: at.x + Math.cos(ang) * r, y: at.y + Math.sin(ang) * r });
  const patch = (k: Extract<Feature, { t: 'patch' }>['kind'], c: Point, r: number, n = 9) => {
    const poly = patchBlob(rng, c, r, n);
    s.features.push({ t: 'patch', kind: k, poly });
    return poly;
  };
  const rock = (c: Point, d: number, n = 7) => {
    const poly = blob(rng, c, d / 2, n).map((p) => ({ x: r1(p.x), y: r1(p.y) }));
    s.features.push({ t: 'rock', poly });
    s.walls.push(...edgesOf(poly));
    return poly;
  };
  const label = (text: string) => s.features.push({ t: 'label', x: r1(at.x), y: r1(at.y - 1), text, bid });
  const name = rng.pick(NAMES[kind]);
  const flavour = readContext(ctx, rng);
  const fight = (table: [string, number][] | undefined, chance: number, p: Point = at) => {
    if (table && rng.chance(chance)) s.encounters.push(monstersFor(rng, table, level, p));
  };
  const ring = (r: number) => Array.from({ length: 16 }, (_, i) => around(r, (i / 16) * Math.PI * 2));

  switch (kind) {
    case 'camp': {
      // A worn clearing with tents round one or two fires, bedrolls, logs to sit on, supplies.
      // (tight round the fire: everyone sleeps within its light)
      const R = rng.range(5.2, 6.6);
      if (!a.free(at, R)) return null;
      s.clearing = { c: at, r: R + 2.5 };
      patch('dirt', at, R * 0.8, 11);
      const fires = rng.chance(0.5) ? 2 : 1;
      const fireAt: Point[] = [];
      for (let f = 0; f < fires; f++) {
        const p = fires === 1 ? at : around(R * 0.3, f * Math.PI + rng.range(-0.4, 0.4));
        fireAt.push(p);
        thing('campfire', p, 1, 1);
        for (let l = 0; l < rng.int(2, 3); l++) {
          const ang = rng.range(0, Math.PI * 2);
          thing('log', { x: p.x + Math.cos(ang) * 1.6, y: p.y + Math.sin(ang) * 1.6 }, 2, 1, ang + Math.PI / 2);
        }
      }
      const tents = rng.int(3, 5);
      for (let t = 0; t < tents; t++) {
        const ang = (t / tents) * Math.PI * 2 + rng.range(-0.3, 0.3);
        const p = around(R * rng.range(0.6, 0.75), ang);
        // The tent's door faces the fire.
        thing('tent', p, rng.chance(0.3) ? 3 : 2, 2, ang + Math.PI / 2);
        if (rng.chance(0.5)) thing('bedroll', around(R * 0.45, ang + 0.5), 1, 2, ang);
      }
      // Supplies stacked between the tents, firewood by the fire, now and then a cart.
      for (let t = 0; t < tents; t++) {
        const ang = ((t + 0.5) / tents) * Math.PI * 2 + rng.range(-0.15, 0.15);
        const k = rng.pick(['crate', 'barrel', 'sack', 'sack']);
        thing(k, around(R * 0.78, ang), 1, 1);
        if (rng.chance(0.5)) thing(rng.pick(['crate', 'sack']), around(R * 0.78 + 0.9, ang + 0.12), 1, 1);
      }
      thing('firewood', { x: fireAt[0].x + 2.2, y: fireAt[0].y + 0.4 }, 2, 1, rng.range(-0.3, 0.3));
      if (rng.chance(0.4)) thing('cart', around(R + 1.6, rng.range(0, Math.PI * 2)), 2, 3);
      const bandits = dark || rng.chance(0.4);
      if (bandits) {
        fight(MONSTERS.camp, 1, around(1.5, 0));
        label(rng.pick(['Bandit camp', 'Raiders’ camp', name]));
      } else {
        label(rng.pick(['Travellers’ camp', name]));
        for (let n = 0; n < rng.int(1, 3); n++) s.npcs.push(makeNpc(rng, rng.pick(['traveller passing through', 'pilgrim', 'merchant on the road', 'hunter', 'wandering bard']), flavour));
      }
      break;
    }
    case 'hunters': {
      const R = 5;
      if (!a.free(at, R)) return null;
      s.clearing = { c: at, r: R + 1.5 };
      patch('dirt', at, 3.6, 9);
      thing('campfire', at, 1, 1);
      const ang = rng.range(0, Math.PI * 2);
      thing('lean-to', around(2.6, ang), 2, 2, ang + Math.PI / 2);
      thing('rack', around(2.6, ang + 1.8), 2, 1, ang + 1.8 + Math.PI / 2);
      thing('firewood', around(2.4, ang - 1.6), 1, 1);
      thing('log', around(1.5, ang + Math.PI), 2, 1, ang + Math.PI / 2);
      if (rng.chance(0.5)) thing('bones', around(3, ang + 2.8), 1, 1);
      label(biome === 'snow' ? 'Trappers’ camp' : name);
      if (rng.chance(0.6)) s.npcs.push(makeNpc(rng, biome === 'snow' ? 'trapper' : 'hunter', flavour));
      else fight(BEASTS[biome], 0.8, around(4, ang + Math.PI));
      break;
    }
    case 'stones': {
      // Tall stones in a circle (they block), a flat stone in the middle, worn grass.
      const R = rng.range(4, 6);
      if (!a.free(at, R + 1.5)) return null;
      s.clearing = { c: at, r: R + 2 };
      patch(biome === 'snow' ? 'snow' : biome === 'desert' ? 'sand' : 'moss', at, R + 0.8, 11);
      const n = rng.int(6, 9);
      const turn = rng.range(0, Math.PI);
      for (let k = 0; k < n; k++) {
        if (rng.chance(0.12)) continue; // one fallen
        const p = around(R, turn + (k / n) * Math.PI * 2);
        s.footprint.push(rock(p, rng.range(0.9, 1.3), 6));
      }
      thing('altar', at, 2, 1, turn);
      label(name);
      fight(MONSTERS.stones, dark ? 0.5 : 0.15);
      break;
    }
    case 'ring': {
      // A ring-shaped ridge round a sunken hollow (hard going to climb in or out, but for the
      // gaps), worn ground inside, sinkholes round about.
      const R = rng.range(8, 13);
      if (!a.free(at, R + 2)) return null;
      s.clearing = { c: at, r: R + 1 };
      patch('dirt', { x: at.x + rng.range(-2, 2), y: at.y + rng.range(-2, 2) }, R * 0.55, 11);
      patch('moss', { x: at.x + rng.range(-3, 3), y: at.y + rng.range(-3, 3) }, R * 0.4, 9);
      const gaps = rng.int(1, 2);
      const g0 = rng.range(0, Math.PI * 2);
      const steps = Math.ceil(R * 1.3);
      for (let g = 0; g < gaps; g++) {
        const from = g0 + (g / gaps) * Math.PI * 2 + 0.35;
        const to = g0 + ((g + 1) / gaps) * Math.PI * 2 - 0.35;
        const pts: Point[] = [];
        // (the high side, the hollow's rim, is on the left going clockwise... the hollow is low)
        for (let k = 0; k <= steps / gaps; k++) {
          const ang = from + ((to - from) * k) / (steps / gaps);
          const rr = R * (1 + Math.sin(ang * 3 + g0) * 0.06) + rng.range(-0.3, 0.3);
          pts.push({ x: r1(at.x + Math.cos(ang) * rr), y: r1(at.y + Math.sin(ang) * rr) });
        }
        s.features.push({ t: 'cliff', pts });
      }
      for (let k = 0; k < rng.int(1, 3); k++) {
        const p = around(R + rng.range(3, 5), rng.range(0, Math.PI * 2));
        if (!a.free(p, 1.5)) continue;
        const pit = patch('pit', p, rng.range(0.7, 1.2), 7);
        s.walls.push(...edgesOf(pit));
        s.footprint.push(pit);
      }
      for (let k = 0; k < rng.int(1, 3); k++) {
        const p = around(rng.range(0, R * 0.6), rng.range(0, Math.PI * 2));
        s.footprint.push(rock(p, rng.range(0.9, 1.6)));
      }
      label(name);
      fight(BEASTS[biome], 0.25);
      break;
    }
    case 'shrine': {
      if (!a.free(at, 4)) return null;
      s.clearing = { c: at, r: 4.5 };
      patch(biome === 'snow' ? 'snow' : 'dirt', at, 2.8, 9);
      const ang = rng.range(0, Math.PI * 2);
      thing('altar', at, 2, 1, ang);
      s.features.push({ t: 'column', x: r1(at.x + Math.cos(ang - Math.PI / 2) * 1.4), y: r1(at.y + Math.sin(ang - Math.PI / 2) * 1.4), r: 0.55, round: true, bid });
      for (const side of [-1, 1]) thing('urn', { x: at.x + Math.cos(ang) * side * 1.6, y: at.y + Math.sin(ang) * side * 1.6 }, 1, 1);
      if (rng.chance(0.5)) thing('mushrooms', around(2.5, ang + 2), 1, 1);
      label(name);
      if (dark) fight(MONSTERS.graves, 0.4);
      break;
    }
    case 'cart': {
      // On the roadside: an overturned cart, its load spilt, a broken wheel; maybe whoever did it.
      const road = a.road;
      const c = road ? { x: road.p.x - Math.sin(road.dir) * 3.2, y: road.p.y + Math.cos(road.dir) * 3.2 } : at;
      if (!a.free(c, 2.5)) return null;
      s.clearing = { c, r: 4 };
      const dir = (road?.dir ?? rng.range(0, Math.PI * 2)) + rng.range(-0.6, 0.6);
      s.features.push({ t: 'furniture', kind: 'cart', x: r1(c.x), y: r1(c.y), w: 2, h: 3, a: Math.round((dir + Math.PI / 2) * 100) / 100, bid });
      for (const k of ['crate', 'crate', 'barrel', 'sack', 'sack']) if (rng.chance(0.7)) thing(k, { x: c.x + rng.range(-3, 3), y: c.y + rng.range(-3, 3) }, 1, 1);
      s.features.push({ t: 'debris', x: r1(c.x + rng.range(-2, 2)), y: r1(c.y + rng.range(-2, 2)), r: 0.8, bid });
      if (rng.chance(0.6)) thing('bones', { x: c.x + rng.range(-2.5, 2.5), y: c.y + rng.range(-2.5, 2.5) }, 1, 1);
      if (rng.chance(0.4)) s.features.push({ t: 'puddle', poly: blob(rng, { x: c.x + rng.range(-2, 2), y: c.y + rng.range(-2, 2) }, 0.6, 7).map((p) => ({ x: r1(p.x), y: r1(p.y) })), kind: 'blood', bid });
      label(name);
      fight(rng.chance(0.5) ? MONSTERS.camp : BEASTS[biome], 0.7, { x: c.x + 3, y: c.y + 3 });
      break;
    }
    case 'battle': {
      // Churned mud, scorched ground, the fallen, broken weapons and banners, rubble.
      const R = rng.range(9, 13);
      if (!a.free(at, R * 0.6)) return null;
      s.clearing = { c: at, r: R * 0.8 };
      for (let k = 0; k < rng.int(2, 4); k++) {
        const p = around(rng.range(0, R * 0.6), rng.range(0, Math.PI * 2));
        if (a.free(p, 2.5)) s.footprint.push(patch('mud', p, rng.range(1.5, 3), 8));
      }
      for (let k = 0; k < rng.int(1, 3); k++) patch('ash', around(rng.range(0, R * 0.7), rng.range(0, Math.PI * 2)), rng.range(1.5, 3), 8);
      for (let k = 0; k < rng.int(6, 11); k++) thing('bones', around(rng.range(0, R), rng.range(0, Math.PI * 2)), 1, 1);
      for (let k = 0; k < rng.int(3, 6); k++) thing('weapons', around(rng.range(0, R), rng.range(0, Math.PI * 2)), 1, 1);
      for (let k = 0; k < rng.int(1, 3); k++) thing('banner', around(rng.range(0, R * 0.8), rng.range(0, Math.PI * 2)), 1, 1);
      for (let k = 0; k < rng.int(2, 4); k++) {
        const p = around(rng.range(1, R), rng.range(0, Math.PI * 2));
        s.features.push({ t: 'debris', x: r1(p.x), y: r1(p.y), r: r1(rng.range(0.7, 1.3)), bid });
      }
      label(name);
      fight(MONSTERS.battle, dark ? 0.8 : 0.45);
      break;
    }
    case 'fairy': {
      // A ring of mushrooms on bright, glowing grass. Odd things happen inside.
      const R = rng.range(2.5, 4);
      if (!a.free(at, R + 1.5)) return null;
      s.clearing = { c: at, r: R + 2 };
      patch('glow', at, R + 1, 11);
      const n = Math.round(R * 4);
      for (let k = 0; k < n; k++) thing('mushrooms', around(R, (k / n) * Math.PI * 2 + rng.range(-0.08, 0.08)), 1, 1);
      label(name);
      fight(MONSTERS.fairy, 0.55);
      break;
    }
    case 'caravan': {
      // Carts on their sides half-buried in the sand, crates and sacks strewn about, the bones of
      // the beasts that pulled them, a torn tent.
      const R = rng.range(7, 10);
      if (!a.free(at, R * 0.7)) return null;
      s.clearing = { c: at, r: R };
      for (let k = 0; k < rng.int(2, 3); k++) {
        const p = around(rng.range(1, R * 0.6), rng.range(0, Math.PI * 2));
        thing('cart', p, 2, 3);
        thing('bones', { x: p.x + rng.range(-2, 2), y: p.y + rng.range(-2, 2) }, 1, 1);
      }
      for (let k = 0; k < rng.int(5, 9); k++) thing(rng.pick(['crate', 'sack', 'barrel', 'sack']), around(rng.range(0, R), rng.range(0, Math.PI * 2)), 1, 1);
      if (rng.chance(0.6)) thing('tent', around(R * 0.7, rng.range(0, Math.PI * 2)), 2, 2);
      for (let k = 0; k < rng.int(1, 3); k++) {
        const p = around(rng.range(R * 0.6, R), rng.range(0, Math.PI * 2));
        if (a.free(p, 2.5)) s.footprint.push(patch('dune', p, rng.range(1.8, 3), 8));
      }
      label(name);
      fight(MONSTERS.caravan, 0.75);
      break;
    }
    case 'oasis': {
      // A pool under palms, a ring of green, maybe a nomad's tent.
      const R = rng.range(3.5, 5.5);
      if (!a.free(at, R + 4)) return null;
      s.clearing = { c: at, r: R + 5 };
      patch('moss', at, R + 3, 11);
      const pool = patch('water', at, R, 11);
      s.footprint.push(pool);
      const palms = rng.int(4, 7);
      for (let k = 0; k < palms; k++) {
        const p = around(R + rng.range(1.2, 2.8), (k / palms) * Math.PI * 2 + rng.range(-0.3, 0.3));
        s.features.push({ t: 'tree', x: r1(p.x), y: r1(p.y), r: r1(rng.range(1.6, 2.3)), kind: 'palm' });
      }
      if (rng.chance(0.5)) {
        const ang = rng.range(0, Math.PI * 2);
        thing('tent', around(R + 3.5, ang), 3, 2, ang + Math.PI / 2);
        thing('campfire', around(R + 2, ang + 0.6), 1, 1);
        s.npcs.push(makeNpc(rng, rng.pick(['nomad trader', 'water seller', 'desert guide']), flavour));
      } else fight(MONSTERS.oasis, 0.6);
      label(name);
      break;
    }
    case 'wreck': {
      // A ship's hull on its side on the beach (it blocks), spilt cargo, rocks.
      const ang = rng.range(0, Math.PI * 2);
      if (!a.free(at, 5)) return null;
      s.clearing = { c: at, r: 7 };
      s.features.push({ t: 'furniture', kind: 'hull', x: r1(at.x), y: r1(at.y), w: 4, h: 10, a: Math.round(ang * 100) / 100, bid });
      // (its sides are walls: one goes round it, or in through the broken side)
      const u = { x: Math.cos(ang), y: Math.sin(ang) };
      const n = { x: -u.y, y: u.x };
      const hull = [
        { x: at.x - n.x * 5 - u.x * 1.6, y: at.y - n.y * 5 - u.y * 1.6 },
        { x: at.x + n.x * 4 - u.x * 1.8, y: at.y + n.y * 4 - u.y * 1.8 },
        { x: at.x + n.x * 5, y: at.y + n.y * 5 },
        { x: at.x + n.x * 4 + u.x * 1.8, y: at.y + n.y * 4 + u.y * 1.8 },
      ];
      s.walls.push(...hull.slice(0, -1).map((p, i) => [r1(p.x), r1(p.y), r1(hull[i + 1].x), r1(hull[i + 1].y)]));
      s.footprint.push(hull);
      for (let k = 0; k < rng.int(4, 7); k++) thing(rng.pick(['crate', 'barrel', 'barrel', 'sack']), around(rng.range(3, 6), rng.range(0, Math.PI * 2)), 1, 1);
      for (let k = 0; k < 2; k++) s.features.push({ t: 'debris', x: r1(at.x + rng.range(-5, 5)), y: r1(at.y + rng.range(-5, 5)), r: 0.9, bid });
      label(name);
      fight(MONSTERS.wreck, 0.6);
      break;
    }
    case 'sinkholes': {
      if (!a.free(at, 5)) return null;
      s.clearing = { c: at, r: 6 };
      patch('dirt', at, 4.5, 10);
      for (let k = 0; k < rng.int(2, 4); k++) {
        const p = around(rng.range(0, 4.5), rng.range(0, Math.PI * 2));
        if (s.footprint.some((f) => pointInPoly(p, f) || f.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 2.2))) continue;
        const pit = patch('pit', p, rng.range(0.8, 1.6), 8);
        s.walls.push(...edgesOf(pit));
        s.footprint.push(pit);
      }
      patch('scree', around(5, rng.range(0, Math.PI * 2)), 1.6, 7);
      label(name);
      fight(MONSTERS.sinkholes, 0.4);
      // A way down, now and then.
      if (rng.chance(0.4)) s.entrances.push({ id: `${id}k`, name: 'Sinkhole', kind: 'cave', x: Math.floor(at.x) + 0.5, y: Math.floor(at.y + 3.5) + 0.5, targetId: null });
      break;
    }
    case 'grove': {
      // Giant mushrooms, softly glowing ground.
      if (!a.free(at, 4)) return null;
      s.clearing = { c: at, r: 3 };
      patch('glow', at, 5, 10);
      for (let k = 0; k < rng.int(5, 9); k++) {
        const p = around(rng.range(1.5, 6), rng.range(0, Math.PI * 2));
        if (!a.free(p, 1)) continue;
        s.features.push({ t: 'tree', x: r1(p.x), y: r1(p.y), r: r1(rng.range(1, 2.4)), kind: 'mushroom' });
      }
      for (let k = 0; k < rng.int(3, 6); k++) thing('mushrooms', around(rng.range(0, 5), rng.range(0, Math.PI * 2)), 1, 1);
      label(name);
      fight(MONSTERS.grove, 0.55);
      break;
    }
    case 'crystals': {
      if (!a.free(at, 4)) return null;
      s.clearing = { c: at, r: 4 };
      patch(biome === 'underdark' || biome === 'feywild' ? 'glow' : 'scree', at, 4.5, 10);
      for (let k = 0; k < rng.int(5, 10); k++) {
        const p = around(rng.range(0, 4.5), rng.range(0, Math.PI * 2));
        s.features.push({ t: 'tree', x: r1(p.x), y: r1(p.y), r: r1(rng.range(0.6, 1.4)), kind: 'crystal' });
      }
      label(name);
      fight(MONSTERS.crystals, 0.45);
      break;
    }
    case 'vent': {
      // A fissure of lava with scorched ground and black rocks round it.
      if (!a.free(at, 5)) return null;
      s.clearing = { c: at, r: 6 };
      patch('ash', at, 6, 11);
      s.footprint.push(patch('lava', at, rng.range(1.8, 3), 9));
      for (let k = 0; k < rng.int(2, 4); k++) {
        const p = around(rng.range(4, 6), rng.range(0, Math.PI * 2));
        if (a.free(p, 1.2)) s.footprint.push(rock(p, rng.range(1, 2)));
      }
      label(name);
      fight(MONSTERS.vent, 0.6);
      break;
    }
    case 'frozen': {
      if (!a.free(at, 6)) return null;
      s.clearing = { c: at, r: 7 };
      const ice = patch('ice', at, rng.range(4.5, 6.5), 11);
      s.footprint.push(ice);
      patch('water', { x: at.x + rng.range(-1.5, 1.5), y: at.y + rng.range(-1.5, 1.5) }, 0.6, 7);
      const side = around(rng.range(6.5, 8), rng.range(0, Math.PI * 2));
      if (a.free(side, 2)) {
        thing('campfire', side, 1, 1);
        thing('sack', { x: side.x + 1.2, y: side.y }, 1, 1);
        thing('rack', { x: side.x - 1.4, y: side.y + 0.6 }, 2, 1);
      }
      label(name);
      fight(MONSTERS.frozen, 0.5);
      break;
    }
    case 'bones': {
      // The ribs and skull of something huge, half sunk into the ground.
      if (!a.free(at, 6)) return null;
      s.clearing = { c: at, r: 6 };
      patch(biome === 'desert' ? 'sand' : biome === 'snow' ? 'snow' : 'dirt', at, 5.5, 10);
      const ang = rng.range(0, Math.PI * 2);
      const u = { x: Math.cos(ang), y: Math.sin(ang) };
      const n = { x: -u.y, y: u.x };
      for (let k = -3; k <= 3; k++)
        for (const side of [-1, 1]) {
          const p = { x: at.x + u.x * k * 1.3 + n.x * side * 2.2, y: at.y + u.y * k * 1.3 + n.y * side * 2.2 };
          // (a rib arching over: one walks under it)
          thing('rib', p, 1, 2, ang + (side > 0 ? 0 : Math.PI));
        }
      thing('bones', { x: at.x + u.x * 6, y: at.y + u.y * 6 }, 2, 2, ang);
      for (let k = 0; k < rng.int(2, 5); k++) thing('bones', around(rng.range(2, 6), rng.range(0, Math.PI * 2)), 1, 1);
      label(name);
      fight(MONSTERS.bones, 0.5);
      break;
    }
    case 'hut': {
      // A small hut on its own, a garden of odd plants, a cauldron fire.
      if (!a.free(at, 7)) return null;
      s.clearing = { c: at, r: 7.5 };
      patch(biome === 'swamp' ? 'mud' : 'dirt', at, 5.5, 10);
      const ang = rng.range(0, Math.PI * 2);
      const made = makeBuilding(rng, { id: bid, type: 'house', c: at, u: { x: Math.cos(ang), y: Math.sin(ang) }, n: { x: -Math.sin(ang), y: Math.cos(ang) }, W: 6, D: 5, shape: 'rect', roof: 'thatch' });
      s.features.push(made.building, ...made.inside);
      s.footprint.push(...made.footprint);
      const front = made.door.front;
      s.entrances.push({ id: `${bid}e`, name, kind: 'building', building: 'house', x: front.x, y: front.y, targetId: null, embedded: true, bid });
      const fire = { x: front.x + (front.x - at.x) * 0.5, y: front.y + (front.y - at.y) * 0.5 };
      if (a.free(fire, 1)) s.features.push({ t: 'furniture', kind: 'campfire', x: r1(fire.x), y: r1(fire.y), w: 1, h: 1, a: 0 });
      const witch = dark || rng.chance(0.4);
      if (witch && level >= 3) s.encounters.push({ monster: 'green-hag', count: 1, x: r1(at.x), y: r1(at.y) });
      else {
        s.npcs.push(makeNpc(rng, rng.pick(['hermit', 'herbalist', 'old storyteller']), flavour, `${bid}e`));
        fight(MONSTERS.hut, 0.25, fire);
      }
      break;
    }
    case 'graves': {
      // A few graves in a low wall's ring, a dead tree.
      if (!a.free(at, 6)) return null;
      s.clearing = { c: at, r: 6.5 };
      patch('dirt', at, 4.5, 10);
      const ang = rng.range(0, Math.PI * 2);
      const n = rng.int(4, 9);
      for (let k = 0; k < n; k++) {
        const p = { x: at.x + Math.cos(ang) * ((k % 3) - 1) * 1.8 - Math.sin(ang) * (Math.floor(k / 3) - 1) * 2.4, y: at.y + Math.sin(ang) * ((k % 3) - 1) * 1.8 + Math.cos(ang) * (Math.floor(k / 3) - 1) * 2.4 };
        thing('grave', p, 1, 2, ang);
      }
      const fence = ring(5.4);
      // (a gap for the gate)
      const gate = rng.int(0, 15);
      const pts = [...fence.slice(gate + 1), ...fence.slice(0, gate)].map((p) => ({ x: r1(p.x), y: r1(p.y) }));
      s.features.push({ t: 'fence', pts });
      s.walls.push(...pts.slice(1).map((p, i) => [pts[i].x, pts[i].y, p.x, p.y]));
      const tree = around(3, ang + Math.PI);
      s.features.push({ t: 'tree', x: r1(tree.x), y: r1(tree.y), r: 1.6, kind: 'dead' });
      label(name);
      fight(MONSTERS.graves, dark ? 0.8 : 0.35);
      break;
    }
  }
  // Ground it takes: the clearing's middle.
  s.footprint.push(blob(rng, s.clearing.c, Math.max(1.5, s.clearing.r * 0.6), 8));
  return s;
}

/** A kind of site for a biome. */
export function pickSite(rng: Rng, biome: Biome, nearRoad: boolean, nearSea = false): SiteKind {
  const list = SITES[biome].filter(([k]) => (k !== 'cart' || nearRoad) && (k !== 'wreck' || nearSea));
  let roll = rng() * list.reduce((s, [, w]) => s + w, 0);
  for (const [k, w] of list) if ((roll -= w) < 0) return k;
  return list[0][0];
}

/** Wild trees for a ruin to be overgrown with (kind and size). */
export function overgrowth(rng: Rng, biome: Biome) {
  const kind = pickTree(rng, biome);
  return { kind, r: treeSize(rng, kind, biome, false) };
}
