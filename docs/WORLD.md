# The world: what we're aiming for

Noah's goal: generated places that feel hand-made, like the Forgotten Adventures battle maps,
and make players want to explore. Read this before any work on generators or map art.

## Principles
- **Fresh every time.** Pick a map type (village, farmstead, gatehouse, forest, cave, crypt…) or
  Random and get a new layout each click. No fixed hand-drawn layouts, not even for a single
  building: repeats get noticed. Only pictures are reused; turn, scale, variant and arrangement vary.
- **Everything has a reason.** Objects sit where someone would put them (coal by the forge, hay by
  the stalls, crates by the warehouse door, goods by their stall). Measure it: things without a
  reason stay under 1%.
- **Grown, not drawn.** No ruler-straight lines or plain boxes where real places would be irregular:
  buildings with wings, porches, cut corners, round ends; fences that bend and kink; fields that
  follow the land; squares of many shapes, crisp or loose; caves that wander.
- **Worn in, not drawn.** Roads vary in width (wider where carts turn, at doors, junctions and the
  inn; narrower between buildings), fray into grass with tufts, mud and ruts, run fairly straight and
  kink round obstacles instead of sweeping in perfect arcs, and sprout footpaths and shortcuts.
  A square is the open space left between the buildings that face it, not a drawn shape: patchy
  cobbles in the middle, worn dirt around, grass creeping in, roads merging in with no outline.
  Fields are strips and wedges along roads and the land, sharing edges; fences only where needed and
  always joined to something.
- **Buildings are built up, not drawn** (`pickShape`, `partsFor`, `trimsFor` in shared/buildings.ts): a main
  block with a back wing narrower than it and off its middle (no courtyard U), corners cut at 45 degrees
  (1.5 or 2.5 squares, so the cut runs between square centres; the long cut only over a big room), lean-tos
  against the back or a side (one storey: a woodshed, a pantry, a store; their roofs slope from the wall),
  and on a lone inn, shop or house a porch of planks a step up. All from the building's own random numbers,
  the same on every floor; in a village the yard goes round a lean-to.
- **Rooms are planned, one purpose each** (shared/rooms.ts). A smithy stands round its forge, a kitchen round its
  fire, a shop has its keeper's side and its customers' side; poor and rich homes differ, and so do two of a
  kind (what the family lives by). Rooms look lived in: something in use along every wall, small things on and beside
  the bigger ones, floors by use and worn where people walk (every kind of building, each by what is done there:
  saddles by the stalls, tall candles round the altar, armour on its stand in a keep). One can always walk through and fight in a room. An inn's common room is laid out before it's furnished
  (shared/tavern.ts): the bar (an L where its end stands open) with the keeper's space behind, the
  hearth with seats facing it, the way from the door to the bar kept clear, then long tables, rows of
  alcoves (along the walls, and in a big room back to back down a half wall out in the middle,
  each side its own mix; a half wall only at one side of a set, never a stall round it) and small tables, with walkways about a square wide; a small room seats its guests
  before the fireside chairs. Pieces are as long as the packs' pictures (bars and benches 2 or 3,
  long tables 3, firewood 2); common room tables are laid: the packs' laden long table (about
  3.3 × 1.15, as in the reference tavern) with chairs drawn up both sides or a bench along one.
  A kitchen has a laid work table out in its middle and a cooking station (oven and grill) along a
  wall, hams and sausages hung by it and over its counters, which hold boards of chopped food.
  Nothing stands grid-perfect in a common room: sets and seats are turned a little (within what the
  grid allows), now and then a chair turned away or knocked over, something dropped by a chair.
- **Floors by use and standing** (`floorOf` in shared/buildings.ts), never just for variety: rough planks
  in a roadside alehouse, boards in a village inn, parquet (square panels of short boards) in a town
  tavern, herringbone on its raised fireside; flagstones where
  barrels and wet work are (behind the bar, under the barrel stores, kitchens, stores), a red
  brick kitchen in a fine place, earth in barns and stables. A big common room's fireside is a step up. Bedrooms hold beds,
  chests, side tables and cupboards, no dining sets. Inns come in sizes by place, from the seed
  (`innScale`, shared/village/builders.ts): a roadside alehouse in a hamlet, a fair inn in a village,
  a big tavern in a town (a standalone inn map: small, medium or large by the map size).
- **Small details tell stories.** A rubble pile, a missing rail, washing across a lane, a ruin by a
  lone tower, moss where walls meet the ground, cart tracks where wagons turn.
- **Many kinds of place.** Lone buildings, a wall with a gate, bridges, camps, farmsteads, not only
  villages and dungeons.
- **Light and mood.** Sharp window light at night, glowing forges, dark around caves; the same place
  by day, night and season.

- **Defences worth looking at.** The walls round villages, towns and cities (Noah, 24 Dec: plain and boring now)
  aim for `ref-38aec7ee` and `24-town-gate-wall`: battlements, a walkway, stairs up, towers, braziers, a real gatehouse. Players can go up and
  fight from the top. About one village in four has a wall of sharpened
  logs (more in dangerous country, always when the DM's words ask for it): bigger or richer ones with a walkway
  all along, small ones with a few lookout platforms on ladders. Towns: straight stretches with square towers and
  a gatehouse; cities thicker, with guard rooms. Lots of detail, as realistic as the references: not a clean drawing.
  Round two (Noah, 25 Dec: a good base, but illogical and less detailed than its surroundings): one continuous
  building with one floor and one row of battlements, towers as bays on the outside and on the corners, long straight
  stretches, stairs that land at an opening, the road really running through the gate, things in sensible groups.
  Rough, worn and used, old like real walls. Still a little bland and not robust enough
  (Noah, 25 Dec, round 2b): heavy and high, towers that differ, something to discover every few steps, every town its own.
- **Moodier light.** Noah (24 Dec): the references feel darker and more moody than our maps. Measured: ours are
  about 25% brighter (mean light 0.25 against 0.20) and 75% more colourful (0.22 against 0.13), mostly the bright green grass.
  Their light is uneven too: warm pools round fires, shade elsewhere. The grass itself matters
  most: dark olive with brown in it, soft round the houses, wild with earth showing through further out (Noah chose both).

## Plan (after the villages go live)
1. Buildings of any shape, roofs per part, clutter by purpose.
2. Small special places from rules, plus the map-type picker and Random.
3. Forests and seasons; art split into packs loaded only when needed.
4. Caves and dungeons.
5. Insides (roof off when the party goes in).
6. Towns and cities.

Each stage: study the references and write down their rules, design with Noah first (options and
screenshots), build, check with measurements over many seeds and side by side with the references,
then Noah decides whether it goes live.

## References
Noah's reference maps (Forgotten Adventures art, never in this public repo) are in the private R2
bucket `ctm-dnd-source` under `refs/2026-12-17/` (35 maps: forests, swamps, caves, mines, crypts,
cellars, tavern, warehouses, stable yard, smithy, farmstead, lone tower, town gate, streets, bazaar,
bridge) and `refs/2026-12-earlier/` (8 village and town maps). Download with
`npx wrangler r2 object get "ctm-dnd-source/refs/<folder>/<name>" --file <out> --remote`.

## Keeping the code lean
- Remove what a change replaces; report lines added and removed.
- Reuse one toolkit for shapes, bendy lines, noise and placement by reason.
- Keep files small enough to read in one go; split by area when they grow.
- Save tokens: run only the tests for your area while working and the full suite once at the end;
  check your own screenshots small; continue existing agents rather than starting new ones.
