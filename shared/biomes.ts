// The kinds of country a place can lie in. Each changes how the ground, plants, rocks,
// water and buildings look and what lives there. Shared by the land, settlement, cave and
// travel-map generators, and by the drawing on the screens.

export type Biome =
  | 'woodland' // leafy forest and meadows (the default)
  | 'grassland' // open mossy plains, hills, few trees
  | 'coast' // shore, beaches, cliffs, sea
  | 'swamp' // marsh, pools, reeds, dead trees
  | 'mountain' // rocky slopes, pines, scree
  | 'snow' // cold north: snow, ice, firs
  | 'desert' // sand, dunes, scrub, rock
  | 'jungle' // thick tropical growth, vines, ferns
  | 'volcanic' // ash, lava, black rock
  | 'feywild' // glowing flowers, giant mushrooms, odd colours
  | 'underdark'; // underground: fungus, crystal, dark water

export const BIOMES: { biome: Biome; label: string }[] = [
  { biome: 'woodland', label: 'Woodland' },
  { biome: 'grassland', label: 'Grassland' },
  { biome: 'coast', label: 'Coast' },
  { biome: 'swamp', label: 'Swamp' },
  { biome: 'mountain', label: 'Mountains' },
  { biome: 'snow', label: 'Snowy north' },
  { biome: 'desert', label: 'Desert' },
  { biome: 'jungle', label: 'Jungle' },
  { biome: 'volcanic', label: 'Volcanic' },
  { biome: 'feywild', label: 'Feywild' },
  { biome: 'underdark', label: 'Underdark' },
];

/** A place's biome: as set, else woodland (places made before biomes existed). */
export const biomeOf = (ctx: { biome?: Biome } | undefined): Biome => ctx?.biome ?? 'woodland';
