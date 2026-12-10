// The kinds of place under the ground (caves, mines, crypts, lairs...). Kept apart from the
// generator (shared/dungeons.ts) so the screens can name and draw them without loading it.

export type UndergroundKind =
  | 'dungeon' // stone rooms joined by rough, rubble-strewn tunnels
  | 'crypt' // tiled tombs: sarcophagi, burial niches, urns
  | 'mine' // rough tunnels, mine-cart rails, timber supports, ore
  | 'cave' // natural caverns: sinkholes, stalagmites, pools
  | 'temple' // a cult's hidden temple: altar, ritual circle, candles, pillars
  | 'hideout' // bandits in a cave: camp, loot, cages
  | 'ruin' // a flooded, half-collapsed ruin
  | 'sewer' // vaulted tunnels with channels of filth
  | 'warren' // goblins: cramped burrows, nests, junk
  | 'lair' // a dragon's lair: great caverns, a hoard
  | 'underdark' // deep caverns: fungus, crystal, dark water
  | 'lava' // volcanic caves: lava pools, black rock
  | 'ice' // frozen caves: ice, snow
  | 'cellar'; // under a house: a few stores

/** The kinds the DM can choose from (cellars come with houses). */
export const UNDERGROUND_KINDS: { kind: UndergroundKind; label: string }[] = [
  { kind: 'dungeon', label: 'Dungeon halls' },
  { kind: 'crypt', label: 'Crypt or tomb' },
  { kind: 'mine', label: 'Mine' },
  { kind: 'cave', label: 'Natural cave' },
  { kind: 'temple', label: 'Cult temple' },
  { kind: 'hideout', label: 'Bandit hideout' },
  { kind: 'ruin', label: 'Flooded ruin' },
  { kind: 'sewer', label: 'Sewers' },
  { kind: 'warren', label: 'Goblin warren' },
  { kind: 'lair', label: 'Dragon lair' },
  { kind: 'underdark', label: 'Underdark caverns' },
  { kind: 'lava', label: 'Lava caves' },
  { kind: 'ice', label: 'Ice caves' },
];

export const isUndergroundKind = (k: unknown): k is UndergroundKind => k === 'cellar' || UNDERGROUND_KINDS.some((u) => u.kind === k);
