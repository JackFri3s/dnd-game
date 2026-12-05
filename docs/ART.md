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
- Colours are muted and earthy; strong colour only for small accents (market awnings, rugs, blankets, water).
- Everything readable at TV distance and on a phone: clear silhouettes over fine detail.
- Things must be drawn in layers that keep the map fast (paths joined per class, no per-object filters).
- New feature types need: drawing (art.ts / PlaceLayer.tsx), CSS classes (`.v-*` painted, `.i-*` / `.fu-*` inked),
  server checks (`sanitizeFeatures` in worker/room/clean.ts) and, if solid, cover (`shared/cover.ts`).
- Check work with screenshots (Playwright at deviceScaleFactor 1 for your own checks), on the DM map and the Main Screen.
