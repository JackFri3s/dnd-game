# Art guide

The maps should look hand-made, like a game master's prepared map, and read well on a TV across a table.

## Two styles
- **Painted** (villages, towns, open land; `villageDrawing` in `client/src/map/art.ts`): soft greens
  (`.v-grass` #9cbf84), pale sandy roads, patchwork fields, round bumpy tree crowns in two greens with a
  light highlight, roofs in sections with ridges, valleys and shading. Dark brown-black outlines (#2a1f17).
  Walls the DM draws outdoors (`looseWalls`) are low grey dry-stone walls (`.v-lowwall*`): anything that
  blocks movement must be visible.
- **Inked** (building interiors, caves, dungeons; `insideDrawing`): paper background, bold ink walls,
  patterned floors (wood, flagstone, tile, earth, cave), simple top-down furniture (`PlaceLayer.tsx`).
- **Textured** (when the art packs are on, see below): the whole map looks like a pack battlemap. Dark,
  rich grass; soft dirt roads with ragged edges; plank, flagstone and tile floors; timber and stone
  walls with posts; shingle, slate and thatch roofs; crops in the fields; tufts, ferns, bushes and yard
  clutter. Moody and dark, so tokens and the movement, range and spell colours stay the brightest
  things on the map. The two styles above stay as they are: they are what every screen shows
  without the art, and the textured look is drawn from the same layers.
- The UI around the map comes in two looks, **Parchment** (default) and **Candlelight** (`data-look='candlelight'`); see docs/UI.md. Creature tags sit on paper slips (`.slip`, `--slip*` variables) that match the look. Nothing else is written on the map (no room, building, ward or entrance names: they cluttered it); the place title card sits in a corner and the DM finds names in the Places panel.

## Rules
- **Light comes from the top left** on the painted maps (`LIGHT` in art.ts): lit faces lighter, shadows down and right. The textured map follows the sun of the hour instead (see "The hour" below).
- Map units: 1 unit = 5 ft. Line widths are in map units (outlines about 0.12–0.2), so they scale with zoom.
- Generated places are at the grid's scale (1 square = 1 unit) but not snapped to it: furniture, stairs and rugs
  are whole squares in their building's own frame (turned with the building, which can stand at any angle), so a
  pack picture named `_2x1` fits its box exactly. The drawn shapes of small pieces (chairs, chests, shelves,
  barrels…) take only part of their squares (`DRAWN_SIZE` in `PlaceLayer.tsx`). The grid itself is only a faint
  overlay for play; nothing should look lined up with it.
- Colours are muted and earthy; strong colour only for small accents (market awnings, rugs, blankets, water).
- Everything readable at TV distance and on a phone: clear silhouettes over fine detail.
- Things must be drawn in layers that keep the map fast (paths joined per class, no per-object filters).
- New feature types need: drawing (art.ts / PlaceLayer.tsx), CSS classes (`.v-*` painted, `.i-*` / `.fu-*` inked),
  server checks (`sanitizeFeatures` in worker/room/clean.ts) and, if solid, cover (`shared/cover.ts`).
- Check work with screenshots (Playwright at deviceScaleFactor 1 for your own checks), on the DM map and the Main Screen.

## The regional (travel) map
A hand-drawn fantasy map of the whole country, made from one seed (`shared/region.ts`, drawn by
`client/src/components/RegionMap.tsx`, classes `.rg-*`). In miles, 120 × 80.
- **Seed**: the DM's choice ("Draw a new map", `travel:map`), else the campaign's first place's seed;
  fixed in the saved game the first time a pin is moved.
- **Look**: dark grey-teal sea, lighter near the coasts, with three inked lines following each coast
  (the outer one dashed); land in muted biome colours (green woodland, yellow-green grassland, tan
  desert, white snow, olive swamp, brown mountains…), softly blended and shaded by the slope with
  light from the top left; a dark ink coast line with a pale glow. Rivers in blue-grey with an ink
  edge, lakes the same. Mountains are little inked peaks (lit left face, shaded right face, hatching,
  snow caps on the high and cold ones), hills inked mounds, forests clumps of round crowns or
  pines, swamps dead trees and reeds, deserts dune strokes, a volcano with a red crater. Names of
  the lands in big faded IM Fell English capitals along gentle curves; seas in pale italics. A ribbon banner
  with the land's name and the marks, a compass and a 10-mile scale.
- **Places** on top: a castle for a walled town, a dot for a village, a cave mouth, a dungeon
  tower, a tent for open land; names in IM Fell English with a paper halo. They grow a little when the map
  is drawn small. Roads (dashed brown) join the places along easy ground, never over the sea (a
  place dragged out to sea gets none), with a little plank bridge where one crosses a river. Faint
  dotted borders run between the named lands. Places the party doesn't know are faded on the DM's map.
- **Main Screen**: the DM can show the map there ("Show on the Main Screen"); it also shows by itself
  while the party is stopped on the road, with the party's star between the two places. It fills the
  screen (3:2, dark bars at the sides on a 16:9 TV) and holds only the places the party knows: where
  they have been, what the DM marks as known, and where a trip on the road is heading. The server
  sends only those (`regionShown` in `worker/room/region.ts`), so nothing else reaches the table or phones.
- **Speed**: the sea and the land colours are two small pictures (240 × 160, stretched smoothly by
  the browser); everything else is a few paths per class, the trees and peaks in rows from the back
  so nearer ones overlap. Made once per seed (about 0.1 s on a laptop), after the tab opens.
- `biomeAt(region, x, y)` says what country a spot lies in; `suggestBiome(region, pin)` the biome a
  new place pinned there should get (the country beside a river or lake, coast out at sea). Places'
  first spots (`defaultPin`) are always dry land, never on a lake or river.

## Pictures from the art packs
The two free Forgotten Adventures packs (mapmaking assets and top-down tokens) give pictures for
trees, rocks, wells, columns, statues, rubble, furniture, monsters, townsfolk and adventurers.
What they don't cover is listed in [ART-GAPS.md](ART-GAPS.md).

**The pack files never go into this repository** (it is public): not the packs, not the built
atlases. They live in private storage and are only handed to devices in a game. `art-build/` is
git-ignored; `scripts/art/mapping.json` (names and paths only, no pictures) is committed.

The packs' licence asks for a credit wherever their pictures are shown: the map shows
"Map art and tokens from Forgotten Adventures, www.forgotten-adventures.net" (`ART_CREDIT` in
`shared/art.ts`, kept in the built index) in a corner whenever pictures are on.

### How it works
- `shared/art.ts`: the index format (atlases, sprites, and which sprites each thing can use), the
  keys (`furniture:bed`, `monster:goblin-boss`, `npc:innkeeper`, `player:dwarf:fighter`…) and the
  variant choice. A variant comes from the map's seed and the thing's place (tokens: their id),
  so every screen shows the same picture. Furniture with a `v` uses that picture instead (modulo
  how many there are), so neighbours of a kind differ; an `s` (0.85 to 1.15, small clutter) draws
  it, and its shadow, that much bigger or smaller around its centre.
- Server: a device in a game asks for a pass (`art:ticket`, 16 hours, dropped when it leaves),
  then downloads `/api/art/<file>` with the headers `x-game` and `x-art-ticket`
  (`worker/index.ts`, `worker/art.ts`). Without the `ART` storage binding no passes are given and
  the map keeps its drawn shapes. Wrong passes count towards the same limit as wrong game codes.
- Screens (`client/src/art.ts`): each device loads one **graphics level** (Settings → Map quality,
  or Automatic): Low 40, Medium 80, High 120, Ultra 160 pixels a square (`ART_LEVELS` and
  `autoArtLevel` in shared/art.ts). Automatic gives the Main Screen, tablets and sharp computers
  Ultra, new phones High, most phones Medium and weak ones Low. The map switches to pictures only once every atlas is downloaded and decoded,
  in one repaint. Fog, walls, highlights, HP bars and selection rings stay on top; a token keeps
  its owner's colour ring and a small tag with its short name. Large and bigger creatures are
  drawn at their size (cut at a circle) under the creatures standing next to them.

### The textured map
The packs' textures (grass, dirt, floors, walls, roofs, fields, rock, water; `TEXTURES` in
`shared/art.ts`, picked in `TEXTURE_RULES` in `scripts/art/match.ts`) are built as small
seamless tiles (`tex-<key>-<hash>.webp`, one per graphics level) and drawn as SVG patterns: one
`<pattern>` per texture and angle, defined once per map, so a whole town is still a few hundred
paths. How the pieces fit together:
- **Layers** (`Layer` in `client/src/map/art.ts`): `tex` names the texture and `rot` its turn
  (floors follow their room's longest wall, roofs the slope of each face, fields their furrows,
  wall bands their wall). `when: 'plain'` layers are only drawn without textures (the painted and
  inked look), `when: 'tex'` only with them. Everything else is drawn in both.
- **Soft ground** (`client/src/map/textured.ts`, once per place, from its seed; ported from the
  approved test scene's ground, so its textures, scale, layer order, masks and edges match): mask
  pictures (greyscale JPEGs, their brightness the mask) of a second grass in broad, very soft
  patches; rough wild grass (`ground:wild`) everywhere but round the houses and the square, the
  two running into each other in ragged patches; the trodden, grassy edge of the dirt; the dirt itself (squares, roads, banks, trodden
  ground at every outside door, a curved path from each front door to the nearest road; grass
  kept along the house walls), each from one blurred shape broken up by noise at two sizes, so
  the edges are soft, irregular and textured, never blobs. Per square, at a finer resolution:
  the cobbles with a broken edge of loose stones, the same stones re-laid turned and shifted in
  patches (a second laying of the fans, `ground:cobble2`) so no repeat shows, earth washed over
  the outer stones and in patches, earth in the joints near the edge, a few missing stones, and
  their shade. Any outline works (oval, wedge, L, a widened road); a square's `edge` (0 loose to
  1 crisp, default 0.3) sets how neat its edge is. One opaque picture multiplied over the ground: the dirt's reddish brown, a dark
  worn lip just inside its edge, mud (not round wells: on cobbles it read as a smudge), darker
  grass at the walls, broad light
  and dark everywhere.
  Roads are drawn about as wide as the map's `ws` (the bare earth a little narrower, the trodden
  fray a little wider), so a road never looks wider than it is. A square's open ground reaches
  the house fronts: patchy cobbles densest in its `core` and in patches beyond, worn earth, and
  trodden grass at the rim and in the corners (no ring of road colour).
  The browser stretches the pictures smoothly: no filters. Slots in the layer list (`slot:
  'grass2' | 'wild' | 'worn' | 'dirt' | 'cobbles' | 'shade' | 'decor'`) say where they are drawn. Outside
  doors and front doors come from `outerDoors` in art.ts.
- **Walls** (`wallLayers`): a dark outline along the wall line, a band of wall texture on top
  turned to each wall, and square posts at the ends and joins (timber posts for wooden buildings,
  dressed stone for temples, keeps, towers and halls; inside buildings see below). Dungeons get thick stone without posts,
  caves a soft dark rim. These are only drawings: what blocks movement and sight are the walls in
  the place's data.
- **Town and village walls** (`map/rampart.ts`; their shape is in `shared/rampart.ts`): built piece by piece from
  the seed, like the reference `ref-38aec7ee`. Heavy, worn and alive: every town has its own temper (`wallTemper`: kept, patched, garrison,
  merchants), which sets its age, what each tower is for and what there is to come across along the walk (`rampart-finds.ts`). Stone: a
  sloping foot of blocks, slabs, an open kerb inside, and battlements: long pale blocks with lower dark ones between, each its own
  picture. Only what the rules count as cover stands up. A gatehouse has its arch, doors swung out, gratings over the way through, winch and
  cauldron; a city's has two rows of gratings and guard rooms, seen (`inside`) while someone is in them. Roofs on walls lift like a
  house's (`openWallRoofs`). Where a river goes through: quays, an iron grille, a hoist. Logs: thick trunks in a bank of field stones,
  lashed to a rail, planks on beams behind, a roof over the gate, each lookout its own.
- **The foot of a wall** belongs to the ground, never a picture laid on it (Noah saw the first one floating). textured.ts paints the road's own
  earth there (`wallEarth`, wide here and narrow there), damp towards the wall and darkest at its stones (`near`, `under`), and the ditch
  (`pit`); relief.ts raises the ground against the wall and cuts the ditch and the rain's gullies. On it lie single things with a shadow
  of their own (`footOf`, `sunk`, `heap`), and grass grows in from outside. Keep earth and stones readable in the dark of the ditch.
  Each piece (stretch, gatehouse, tower) is a `Pass` with its own layers, a tower's over a wall's, and nothing is
  laid where a higher piece covers it. Guards' things stay by the edges, so whoever stands up there shows.
  The battlements' shadows fall on the walk (`over` in shadows.ts), each block is lit from the hour's sun
  (`rampartSun`), braziers glow at night (`wallFires`; drawing only, sight doesn't count them). A mood or
  description of war or ruin breaks more blocks and burns the slabs (`WORN`); a siege leaves ladders, arrows and hurled stones (`FOUGHT`).
  Drawing data: about 450 KB for a small town, 170 for a large village, 720 for a large city. Small marks are dots (`Pass.dot`), numbers short.
- **Fields** (`map/fields.ts`): any outline (strips, wedges, five-sided, curved). Soil turned along
  its furrows; crops get rows drawn (a dark furrow and a lit crest) along the field's long
  direction, or along its curved side. No outline: a field without a hedge or wall fades into the
  grass, with tufts over its edge. Hedges and walls are the map's own fences, along shared lines.
- **Streams** (`map/stream.ts`): the water through an uneven mask, wider and narrower (`ws`), light
  shallows by the banks and a darker middle, a dark wet rim, mud on the banks in places; the
  map's `bits` (rocks with foam and a wake, logs, reed beds of long grass and cattails, bushes
  leaning out, bare mud, fords with stepping stones), or seeded ones on older maps; ripples with
  the current.
- **Fences** (`map/fences.ts`): along any polyline, built by hand: rail fences with posts a little
  uneven in spacing, size and turn, rails slightly bowed, now and then a rail missing or fallen
  beside it and a post leaning out; low dry-stone walls and hedges (rows of bush pictures)
  wander a little along their line. A fence's `look` (`'rail' | 'hedge' | 'drystone'`) picks one;
  without it a garden's fence is dry stone and the rest are rails. All seeded from the fence's place.
- **Bridges** (`map/bridges.ts`, a bridge's `kind`): a road crosses on planks, the pack's plank
  pieces (3 squares across, 1 along) laid one after another and fitted to the bridge's width, each
  piece picked by its place so neighbours differ, now and then one set a little askew; dark under
  the deck between the planks, a rail along each side on posts at the corners and every few
  squares. One wood per village (walnut, or weathered grey in about a third). A footpath crosses
  on a narrow bridge of grey logs (`kind: 'log'`, about half of the tracks that would ford a
  stream): an end piece at each bank with the path's earth over it, long and short pieces fitted
  between. Drawn above the water and its shade; the deck casts its shadow of the hour on the water
  (it stands above it). Without the art: drawn planks or logs, rails and posts, and a soft shadow.
- **Rooms by what they are for** (`shared/rooms.ts`, one plan a room; `shared/furnish.ts` does the placing): the
  fire or the forge first, then what belongs beside it, the table where there is floor, stores together in a
  corner, and it stops at a little under half the floor. `homeOf` says what the people live by and how well off
  they are (0 poor, 1 plain, 2 rich, from the seed and the size, or the village's own poor and rich houses): that
  picks the seats, the floor, the rugs and what stands about. Where it matters which picture a thing gets, the room sets
  `v` (a table laid or bare, a rack of tools or, from 12 on, one of the weapon racks `wall-rack`; a counter's
  `v` in threes says what is sold), and `varyLooks` leaves it.
- **Set pieces** (`scripts/art/rooms.ts`): a workbench with its vice, tongs and a blade half done, an anvil on its
  block, a forge under its hood, a made bed, a set cupboard. Each is several pack pictures laid together when the
  art is built, every part over its own small shadow, so the map draws one picture for all of it. The generator
  asks for one with `v` from 12 on (`pictureOf` in clutter.ts: `set-…`). Beds, hearths, cupboards, stores
  along a wall, millstones, side tables (what lies on one: `ON_TABLE` in rooms.ts, by trade, or books, a map, offerings, candles),
  a miller's sacks, hay, goods half unpacked (`set-iron` from the third on), flowers in a tub, a stable's barrow. The arms of a cross-shaped temple are side chapels.
- **Rugs**: a rug's colour is its picture (`RUG_COLORS` in shared/furnish.ts, in the order of `set-rug`): worn ones first, fine ones
  last; each floor has its own order (`rugsOf`, by wealth), so no two near each other are the same. One at least 2.5 times as long as
  it is wide is a runner: two ends and a middle that repeats (`runner-end`, `runner`), one carpet however long.
- **What lies about** (`client/src/map/lived.ts`, keys `lie-…` and `hang-…`, every building but a ruin): a mat, boots, clothes on
  their pegs, herbs, ash, coal, scrap, a broom; straw, tack, dung and hoof prints in a stable, banners, candles, flowers and cushions in a temple or a hall, what a shop sells hung on its walls,
  papers by a desk, grain and flour with footprints in a mill, quivers and rope in a guard room, chips in a woodshed. Worked out from where the furniture stands, never stored,
  each on a free piece of floor or wall (what is flat, `FLAT`, may run in under things).
- **Nothing sticks out** (`client/src/map/settle.ts`): the pictures are often a little bigger than their squares and
  walls have a thickness, so each picture is moved in from the walls and made a little smaller where it is hemmed in.
  `tests/unit/interiors.test.ts` checks every kind of building (in the way, out of reach, bare, crammed, over a wall,
  a window's or a door's frame, into a neighbour) by the line round what each picture really shows: numbers only,
  in `tests/unit/fixtures/pictures.json`, made again with `scripts/art/outlines.ts` when furniture's pictures change; `REPORT=1` runs it over about 1800 buildings and prints how many of each fault.
- **Small things** (`client/src/map/clutter.ts`) are not stored: the screens draw them from the seed (food and mugs
  along a bar, wares on a shop's counter, papers on a desk, dominoes on the watch's table, tools on a workbench,
  coal and slag round a forge); rows of barrels or crates (`barrels`, `crates`) are one record drawn a picture a
  square. Without the art the newer kinds borrow an older drawn shape (`DRAWN_AS`).
- **Planned rooms** (`shared/tavern.ts`, the inn's common room): the room is
  planned before it is furnished, like the references' taverns. The bar runs along a wall near the kitchen door
  with the keeper's walk behind it (kegs, a wine rack, a cupboard against the wall) and stools in front; the hearth
  sits on another wall with a stone apron and, in a big room, a rug and two armchairs turned to the fire; clear
  the way from the front door to the bar's gap is kept empty (walls cost more to walk along, so it keeps off them).
  Then tables in sets that make sense, each a square clear of the next (1-square walkways; benches may stand back
  to back): long tables with benches both sides, most with a half wall behind one bench, or pushed against a wall
  between two half walls, or a laden long table with chairs drawn up round it; then rows of alcoves along the free
  walls, a half wall only now and then at an end (booths, a table with two chairs each side, a small table with
  three chairs, a long table with its bench), and in a big room islands down a half wall, each side its own mix;
  small tables with their chairs where room is left
  (`partition` records, drawn as thin timber walls). Stores in one corner by the kitchen door (else the bar).
  Never grid-perfect (`lived` in tavern.ts, from the seed): each set turned a few degrees, each table, bench and
  chair a little more on its own (chairs 5–20 degrees, one in ten turned well away as if someone just got up,
  stools at the bar every which way), all kept within 0.45 of square so the grid's rules hold; the drawing
  (`drawnAt` in client/src/map/clutter.ts) nudges seats a few hundredths of a square off their marks, pushes a
  turned-away chair back and turns it further, and draws one chair in twenty-five knocked over (`chair-fallen`)
  and now and then a mug on its side, a dropped cloak or a broom by a chair (`floor-litter`). What blocks and
  gives cover stays on its squares. Seats are drawn before tables, so a tucked-in chair's front goes under the
  table's edge as in the references. Tables are the packs' laden ones at their natural size (small tables about
  1.85 × 1.15, dark and light wood, square ones 1.1; the bare ones only elsewhere); a table backed onto a
  half wall is drawn a little clear of it (`offParts` in map/art.ts). A room of some size is filled as a busy
  tavern: after the sets with a square's way round them, small tables whose chairs stand back to back with the
  next set's (never a table's corner against another's), the walks from the doors kept open; the squares
  beside the front door may hold a table, the doorway and the square straight in stay clear. No window is
  put behind something tall against the wall (shelf, cupboard, oven, heap: shared/buildings.ts `TALL`),
  nor anything stood outside in front of one. A kitchen has a laid work table with stools
  out in its middle and a cooking station (the pack's oven and grill, `Cooking_Station_A_3x2`) along a wall
  where 3 squares are free (else an oven); its floor is red herringbone brick in a fine place (`floor:brick`).
  A raised fireside has small herringbone (`floor:wood3`, planks about 0.7 square, more contrast) lit a
  shade warmer than the floor below (`i-floor-glow`).
- **Inside a building** (`drawInside`, `board/indoor.ts`), as the references' taverns (Hearthside Tavern):
  walls are the pack's wall strips laid whole along each wall, as its path tool lays them (`LAID` in art.ts: each
  band's pattern starts at its inner edge, so the courses sit in the wall). An inn's outside walls (`frame`) are
  pale dressed stone with a dark timber sill on the inside face (outside walls run with the inside on their
  left, so the sill always faces in), about a third of a square thick, with a small post only at corners and
  joins; walls between rooms and booths' partitions are one dark timber beam (`wall:beam`). Stone buildings keep
  stone, other houses timber with posts. Floors: dark, worn walnut boards (staggered boards, wide boards, now and
  then herringbone) with the pack's scratch and chip overlays baked into the tiles, 5–6 squares a tile so no
  repeat shows; each room picks its boards, turns them now and then, starts them at one of a few offsets and
  gets its own tone, with a dark seam where one room's floor meets the next; a stone apron before each hearth
  and a sill in each doorway, no wider than the wall (stone under outside doors, wood between rooms). A baked picture (the `inshade` slot) lays on worn paths from the doors,
  stains by the tables, deep shade along the walls (broad, darkest in the corners, and a tight dark line at the
  wall's foot) and the furniture's contact and drop shadows plus a broad faint shade round each piece (from the
  pictures' outlines). The floors' own baked shade is warm and light, with a pool of warm light by every
  flame (`SHINES`); floors are graded richer (more
  colour and contrast, `tone` in match.ts): a fine place's common room has parquet (`floor:wood4`),
  its raised fireside herringbone, with a dark riser, a lit lip and a step. Furniture pictures keep their
  natural size (`pictureBox`, never blown up past it, nor squeezed into a share of their named frame), and
  are matched by the space they really fill (`realFrame` in client/src/art.ts: the packs' bar named 5 × 1 is
  about 3 long, their long table named 5 × 2 about 3 × 1), so generators give boxes that size; deep pieces
  against a wall (an oven) are moved off the wall's band (`thingBox`):
  benches, chairs and stools are drawn up to their table or bar, a bar's faded end goes against the wall and
  its pieces reach a little past their boxes, so a run reads as one counter; a
  stone chimney breast is part of the wall behind each hearth. A smithy's floor is black with soot round the forge
  and worn from the fire to the anvil. What outside walls are of is `wallOf` in client/src/map/settle.ts: stone for the
  great buildings and smithies, pale stone between timber posts for inns and about half the houses and shops, else timber.
  The light (board/light.ts): by day a building's own map is made brighter as a whole (`INDOOR_GRADE`; the yard keeps its tone) and then warm and
  a little dim inside (`INDOOR_DAY`, only within its walls) with a soft pool of daylight in from each window and a warm one round the fires, lanterns and every candle that shows; at night it is dim
  (`INDOOR_NIGHT`) with warm pools round the fires and a candle on most tables and the bar (drawn only: what can
  be seen is the fog's and vision's business), kept inside the walls (`indoor` in the light spec): none on the
  grass. In a village, a building with its roof lifted gets the same lamps after dark.
- **Things in the open** (people, crates, barrels, carts, wells) are painted very dark in the packs: the coat `daylit`
  (board/coat.ts) lifts each by how dark it is, ink and light things not at all, out of doors only.
- **Porches and doorsteps** (`map/porches.ts`, at front doors in villages): hewn steps at temples, halls, keeps and in the
  desert, elsewhere a slab, a stoop of two or three boards or a porch with posts, side rails and a step down. Each board
  is its own piece with uneven ends, nails and splits, in brown, grey or dark wood by the roof. A mat, a potted bush, a
  bucket, boots beside some, never before the door. Snow and sand lie on them; their decks throw and take shadows.
- **Doors and windows** are pack pictures at their own shape, a little thicker than life so they read
  across the table. Doors stand between two jambs of the wall's own timber or stone (`wallAt`; none
  round a secret door), in two leaves from 1.6 squares wide, and swing on their hinges; outside doors
  sit at the wall's outer face, so the roof doesn't hide them. A window is built into
  its wall: a timber frame through the wall's whole thickness (sill and jambs, outlined), the glass
  picture in it. Doors inside a building stay hidden while its roof is on.
- **Roofs** (as the approved test scene): hipped or gabled (`roof` on each part), covered by the
  building's `roofLook` (thatch, red tile, brown tile, wood shingle, slate; older places get one
  from the map's seed, `map/houses.ts`). Each face is lit or shaded by how it faces the sun of the
  hour (`roofSun` in art.ts, the 'roofsun' slot in each roof), with dark eaves, the ridge's
  shadow, wooden ridge and hip caps (thicker on thatch), barge boards on gables, stone chimneys
  (`chimneys`) with their shadow, and pack smoke drifting up and to the right where `smoke` is set.
- **Porches**: a plank stoop at most front doors (not temples, keeps, towers or halls), with one or two tread edges stepping down off it.
- **Decor**: tufts of grass thick along the dirt's edge, hanging over it; a sprinkle of tufts,
  grass, ferns, bushes and the odd flower or stump over the grass, and thicker clumps where nobody walks: along fences and walls and hugging the houses'
  walls. Never on roads, paths, floors, fields or water, nor in front of a door (tokens stand
  there). Yards get a few things against the walls, never on the front: barrels, crates, sacks,
  firewood, a wheelbarrow; farms, stables and mills hay, a cart or a lean-to. It's drawing only:
  it never blocks anything.
- **Sharpness**: tiles are painted with the browser's best smoothing (`imageSmoothingQuality = 'high'`
  in board/paint.ts), so the 160 px pictures keep their fine lines when drawn at a TV's 30–90 px a
  square; it costs no measurable tile time.
- **Speed**: with textures, a screen draws only the pictures (trees, decor, furniture) in the part
  of the map it has painted (`placeView`, in 16-square cells), no small plants when zoomed far
  out, and no furniture under a roof that is on. The plain map draws everything, as before.
  A large town on a phone slowed down four times takes about 1.2–1.5 s to draw.
- Colour: dark and calm, measured from Noah's references (24 Dec 2026). The build gives every
  picture a light grade (`GRADE`/`CONTRAST` in `build.ts`), then calms things and plants (`CALM`; trees and bushes stay lighter than the grass);
  creatures and people keep their full colours, so they stand out. The grass and earth are moved
  to measured middle colours (`middle` in `match.ts`: dark olive with brown in it, earthy brown
  dirt); a rule's `tone` changes one picture only (roofs, crops, cobbles). An open fire warms
  the colours round it at every hour (`WARMED` in `board/light.ts`, multiplied: never a haze laid over them)
  and fades out smoothly; under a closed roof it keeps its light to itself.
- **The hour** (`HOURS` in `board/light.ts`, the numbers of the approved test scene's `TIMES`):
  where shadows fall, how long and in what colour (midday short and up to the right, morning long
  to the left, evening long to the right, night faint), the tint over the map (a small light map,
  multiplied, warmer on the sun's side and lifted to full colour round fires and lamp posts; the
  light out of lit windows and front doors is a short, sharp-edged fan per pane, drawn as shapes
  (`beamShapes`, a mesh added onto the light map, the two multiplied together through one filter)
  so its edges stay crisp at any zoom, shortened where the next house stands close), the evening's washes, the colour grade (baked into the tiles as a `grade` op, relative
  to the art's noon grade, with a gain per channel for the evening's warm soft-light wash) and the
  darkened screen edges (the textured map only). Creatures' tokens stand in the same light: each
  picture takes the light map's colour where it stands (and the grade's brightness), and its soft
  shadow falls with the sun.
- **Shadows** (`board/shadows.ts`, baked once per map and hour into two opaque pictures in the
  tiles, multiplied): buildings by their eaves and ridge (`storeys`), town walls, towers, fences,
  rocks, trees (crowns from half way up, with sun through the leaves), and the things in the
  streets by their height: stalls, carts, lamp posts and the like by their picture's own outline,
  barrels, crates and bushes as discs and boxes the size of their picture. At the foot of each a contact shadow:
  deep and wide round houses only, a thin line, lighter the lower it is, under small things (a wide one drowned them
  in black clouds on Noah's TV: look at pictures with the contrast raised too, `-sigmoidal-contrast 5x45%`). The
  tall things' shadows laid again over the low things standing in them. The first bake on a page
  takes longer (the atlases are decoded once); the last hour's shadows stay until the new ones are
  ready.
- Ground (`map/textured.ts`, see Soft ground above): worn earth round doors, wells, stalls,
  troughs and carts, darker mud by wells and troughs, and small things scattered thick from the
  seed: pebbles, leaves, twigs, little flowers.
- Dungeons: rock all round in shadow, built walls as bands of the packs' stone wall with a soft
  shadow on the floor, loose stones and pebbles along the walls, stains on the floors.
- Ways in and out are things in the map (`exitSpots` in `map/art.ts`): a hole in the rock for a
  cave, stairs or a trapdoor; with a small name nearby (for players, only when the party is close).
- Creatures have no rings: a soft shadow under each, a pale light under the one picked (your own
  on a phone), a warm glow under the one whose turn it is. Things have none either: a door, chest, way in
  or trap that is tapped gets a soft gold glow in its own shape (`picked` in `board/overlay.ts`).

### The effects of a fight
`client/src/board/fx/`, drawn with PixiJS over the map while something happens, and not at all otherwise.
- **From strike to picture:** `table.ts` (weapon, spell or damage type to an effect; no drawing), `when.ts` (when it starts and lands), `effects.ts` (plays them, keeps the marks, moves and lays down the creatures), `weapons.ts` and `spells.ts` (the scenes), `pieces.ts` (what they share: flames, blood, dust, a dodge, a fall), `stage.ts` (pools of pictures, light, walls), `sheet.ts` (the pictures).
- **A frame depends only on the time** since the effect began, never on the frame before: a slow device misses frames, not the axe. Lengths are in sixtieths of a square.
- **A new effect** is a line in `table.ts` when its looks exist; else a function that puts pictures down with `S.s(layer, name, x, y, …)`, light with `S.light` and `S.glow`. Whatever burns or shines gives light. No plain circles or discs: a burst is made of flames, smoke and light, uneven at the edge, and leaves something behind.
- **Seen from the couch.** The view never moves closer, so the effect does the work at normal zoom: a cut leaves a crescent with a bright edge over a dark one (`trail`), an arrow a tail as long as its way (`flight`) and it stays in whoever it hits. A blow has a wind-up, a lunge, a recoil, a line of light across the wound (`gash`), dust and sparks, and blood the way it went.
- **True proportions.** Weapons, arrows and bolts are measured against whoever holds them (`SIZES` in `table.ts`, a share of the body's height, with a test): a dagger is a forearm, a sword an arm, a greatsword or spear a body at most, and an ogre's club is an ogre's. Noah found bigger ones wrong; trail, light, dust and blood make them seen.
- **Fire and holy light keep their inside.** Fire is painted (soot, dark orange, then lighter: `own`, no adding up of light), with only its first moment bright; beams are thin shafts, not a white bar. The numbers must stay readable on it.
- **Lightning stays blue, thunder is heard.** What is white all over has no shape: lightning is thin blue arcs with white only in the core, thunder rings of blue air and flying dirt with hardly any light.
- **Nothing flickers hard.** No effect flashes more than three times a second over a wide part of the map, and with "Calm: no flashes" on, each flickering picture (lightning, edges, arcs) holds still and nothing shakes. This is a safety setting for people with photosensitive epilepsy: `tests/unit/effects-play.test.ts` counts the flashes of every spell and damage type. Whatever changes its picture in steps asks `S.step`, never the time itself.
- **Names stay readable:** name tags and conditions lie above the effects (`tagsLayer` in `board/overlay.ts`).
- **What a spell is made of** comes from its damage type, else from the list of spells or whole words in `table.ts`, never from letters inside a name (Charm Person isn't harm).
- **Choosing something** (`board/reach.ts`): where one can walk is light without an edge; how far one reaches is paint with an edge and a thin wash inside it. New things to choose join that brush family (a line, a circle round someone, a stroke from one to another), no dashes and no boxes.
- **Healing** is a warm pool on the ground and green-gold light winding upwards; **a blessing** is a pale halo that comes down, with stars round it. Neither is a hard ring, and nobody should mistake one for the other.
- **Light** multiplies what is under it (the painting gets brighter, not whiter), cut to what can be seen from there (`S.reach`); creatures near it throw a shadow away from it.
- **Limits:** at most 520 pieces a frame (240 on a phone) and 8 scenes at once; fewer when frames get slow (`Effects.pace`). `data-effects` on the map says how many play, the most pieces and squares of picture in one frame, and how many blows were drawn as they landed.
- **Every blow is seen.** The first frame after it lands shows it landing, however late that frame comes; a slow device loses pieces and smoothness, never a blow. A test holds this, with slow frames and without the sheet.
- **Without the packs' art** everything is painted in code (`sheet.ts`), simpler but complete.
- **Pictures from the packs:** one sheet, `fx-….webp` (2.8 MB; phones get `.sd.webp`, 0.8 MB), loaded when a fight begins, and asked for again at the next one if that failed. `npm run art:effects` makes it and a new index from the newest one; `art:build` empties its folder, so run it after that.

### Out of doors: depth and countries
**Green country** (woodland and the other green lands: `climateOf` gives `green`) has the same pictures as ever,
in fuller light (coats `meadow`, `tilled`, `leafy`), under the lie of the land and the shadows below. The rule: the
same brightness on average as before, with darker darks and brighter lights, so it stays moody. Volcanic land, the
Underdark, caves and insides of houses are left as they are.

The packs have nothing for snow or desert but palms and sand, so those countries are made from the
woodland pictures (`client/src/map/climate.ts` says what becomes what; only villages and wild maps):
- **Coats** (`client/src/board/coat.ts`): a picture made over pixel by pixel, once, when the painter first
  needs it (`data-coat` on the picture): snow on the lit parts of trees and bushes, frosted roads, withered
  grass, drifted furrows, dry scrub, sunbaked plaster. No filters, nothing to download. Coats of tiles must
  join at their edges.
- **What grows**: `dressDecor` takes the flowers, leaves and most tufts away, and puts agaves for ferns and
  cacti in the desert, after the plants are scattered, so no other country's plants move.
- **The lie of the land** (`client/src/board/relief.ts`): drifts and dunes, humps and hollows in the grass, snow, sand
  and earth banked against walls, fences and trees, roads trodden down with ruts and footprints, as heights lit by the hour's sun. It is
  multiplied into the hour's baked shadows, so moving the map and tapping cost nothing extra; it is worked out in
  short turns (`turns`), so the page stays free. The ground pictures are lighter there, and flat ground is
  shaded to match (`flatShade` until the picture is ready, so nothing flashes up pale): that leaves room for bright
  sunny sides. Water lies flat, and green country's painted patches (beaches, mud) keep their own light.
- **Shadows** (`shadows.ts`): longer at midday (`castOf`), softer, wider at the foot of walls, and trees throw the
  outline of their own crown. Round things are lit on the sunny side (`litCoat`: a coat with the eighth of a turn
  the sun stands at).
- **Snow on roofs** (`roof-snow.ts`, made by the painter from `data-src="roofsnow:…"`): thick, with a lit and a shaded
  edge, hanging over the eaves, thin along the ridges, blown off in patches, melted round a smoking chimney;
  snow along fences and walls is a broken line (`snowCaps`).
- **Desert roofs**: flat plaster with a low parapet and its shadow, beam ends, a hatch, rugs, jars and awnings;
  matting on lean-tos, a tiled dome on temples, halls, keeps and round towers.
- **Desert colour** (`desert-colour.ts`): a little of it, over calm sand and plaster. Cloths between houses, awnings with a
  rug and cushions, pots by the doors, and stalls whose pale cloth is dyed (coats `dye-…`, `cloth-…`), in five earthy dyes;
  each town has its favourites. Overhead cloths are drawn with the roofs (the group `cloths`).
- **Night** (`light.ts`): pale ground and roofs get their own calm grey-blue (`PALE_NIGHT`), and lit windows warm
  the edge of the roof above them.
- Trees in the snow: leafy ones stand bare, firs keep their snow.
- The snow is a moody grey-white, never pure white: tokens and light must stand out on it.
- Walls: sandstone in the desert, frosted grey stone in the snow (old-stone coats plus 100 and 200, coat.ts), with snow drawn on
  each block and drifted along the edges (`cap`, `drift` in map/rampart.ts). Snow drifts over the edges of fields (`fieldDrifts` in art.ts), so none ends in a ruled line.

### Building the art
Unpack the two packs somewhere outside the repository (only read as data: nothing in them is run).
```
npm run art:index -- /path/to/folder-with-the-packs   # names and sizes → art-build/pack-index.json
npm run art:match                                     # → scripts/art/mapping.json (commit this)
npm run art:build                                     # → art-build/art/: atlases + the index
```
The builder makes every level (the index describes Ultra; `x.hi.webp`, `x.sd.webp`, `x.lo.webp` are
High, Medium and Low), prints each file's size and checks each level's budget (`BUDGET`: Ultra 25 MB,
High 15.5, Medium 8.5, Low 3.5 in
all; it fails when over). Fewer variants (`keep`/`take` in `match.ts`) make it smaller.

### Trying it on this computer
With `art-build/art/` built, `npm run dev` or `npx vite preview` serve it at `/api/art/` to this
computer and the local network only (`localArt` in `vite.config.ts`; never part of the build).
Open the game with `?art=local` on each screen (remembered on that device; `?art=off` forgets).

### Switching it on (once private storage exists)
1. Create the bucket: `npx wrangler r2 bucket create ctm-dnd` (done: it exists, bound since Dec 2026)
2. Add the binding to `wrangler.jsonc` (only now: deploying with a missing bucket breaks the deploy):
   `"r2_buckets": [{ "binding": "ART", "bucket_name": "ctm-dnd" }]`
3. `npm run types`, then `npm run typecheck`.
4. Build the art (above) and upload every file in `art-build/art/`, the atlases first and
   the index last (so the index never names an atlas that isn't there yet):
   ```
   for f in art-build/art/*.webp art-build/art/index*.json; do
     npx wrangler r2 object put "ctm-dnd/$(basename "$f")" --file "$f" --remote
   done
   ```
5. Commit `wrangler.jsonc` and the new types, let CI pass, deploy as usual.

A new build makes new atlas names (they are named by their content), so devices download only
what changed. `scripts/art/rooms.ts` adds its sheet (and textures whose tone changed) behind an index that is
there, without building the rest again. The index's name is `ART_INDEX` in `shared/art.ts` (`index-21.json` now): when a build
looks different, give the index a new name, so screens still running the old game keep the old
index and its atlases. Old atlases can be deleted only once no deployed game reads their index.
