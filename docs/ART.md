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
- The UI around the map can use **parchment** (`data-style='parchment'`): warm paper (#f3ead7), serif display font.

## Rules
- **Light comes from the top left** (`LIGHT` in art.ts): lit faces lighter, shadows down and right.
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
  so every screen shows the same picture.
- Server: a device in a game asks for a pass (`art:ticket`, 16 hours, dropped when it leaves),
  then downloads `/api/art/<file>` with the headers `x-game` and `x-art-ticket`
  (`worker/index.ts`, `worker/art.ts`). Without the `ART` storage binding no passes are given and
  the map keeps its drawn shapes. Wrong passes count towards the same limit as wrong game codes.
- Screens (`client/src/art.ts`): the Main Screen and big screens load the sharp atlases, phones
  the light ones. The map switches to pictures only once every atlas is downloaded and decoded,
  in one repaint. Fog, walls, highlights, HP bars and selection rings stay on top; a token keeps
  its owner's colour ring and a small tag with its short name. Large and bigger creatures are
  drawn at their size (cut at a circle) under the creatures standing next to them.

### Building the art
Unpack the two packs somewhere outside the repository (only read as data: nothing in them is run).
```
npm run art:index -- /path/to/folder-with-the-packs   # names and sizes → art-build/pack-index.json
npm run art:match                                     # → scripts/art/mapping.json (commit this)
npm run art:build                                     # → art-build/art/: atlases + index.json
```
The builder prints each file's size and checks the budget (light atlases 3 MB, sharp 10 MB in
all; it fails when over). Fewer variants (`keep`/`take` in `match.ts`) make it smaller.

### Trying it on this computer
With `art-build/art/` built, `npm run dev` or `npx vite preview` serve it at `/api/art/` to this
computer and the local network only (`localArt` in `vite.config.ts`; never part of the build).
Open the game with `?art=local` on each screen (remembered on that device; `?art=off` forgets).

### Switching it on (once private storage exists)
1. Create the bucket: `npx wrangler r2 bucket create dnd-art`
2. Add the binding to `wrangler.jsonc` (only now: deploying with a missing bucket breaks the deploy):
   `"r2_buckets": [{ "binding": "ART", "bucket_name": "dnd-art" }]`
3. `npm run types`, then `npm run typecheck`.
4. Build the art (above) and upload every file in `art-build/art/`, the atlases first and
   `index.json` last (so the index never names an atlas that isn't there yet):
   ```
   for f in art-build/art/*.webp art-build/art/index.json; do
     npx wrangler r2 object put "dnd-art/$(basename "$f")" --file "$f" --remote
   done
   ```
5. Commit `wrangler.jsonc` and the new types, let CI pass, deploy as usual.

A new build makes new atlas names (they are named by their content), so devices download only
what changed; old atlases can be deleted from the bucket after the new `index.json` is up.
