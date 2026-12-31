---
name: round-check
description: The routine for a round of visual map or screen work: build and serve, take screenshots with scripts/shots.mjs, compare with the references and the build before, measure, keep the diff lean, and test. Use when starting, checking or finishing a round of art, map or village-look work.
---
# Round check

## 1. Build and serve
- With the art: link the built art, `ln -sfn <art build dir> art-build/art` (art-build/ is never committed).
- `npm run build`, then `npx vite preview --port 4199 --strictPort` (a port of your own; stop only the servers you start).
- For the full e2e suite, start on fresh data: move `.wrangler/state` away first.

## 2. Shots: `scripts/shots.mjs`
- Read its header for the shot fields (kind, seed, size, view whole/square/X,Y, zoom, hour, name, ref) and options.
- Your own checks: `--small` (960x540) and few shots. For Noah: full size (1920x1080), real art, noon unless asked otherwise.
- Before and after: serve the old build on a second port and add `--before http://localhost:4198`.
- Many seeds at once: `--sheet 6`. Next to a reference picture: `ref=PATH` on the shot.
- Save into the scratchpad, never into the repo.

## 3. References
- If `docs/WORLD.md` exists, it says where the references are; otherwise ask the lead. The approved test scene's
  shots (`test-scene/shots/`, `v-*.jpg`) have been kept in the scratchpad. Anything fetched from storage
  (`npx wrangler r2 object get ... --remote --pipe`) goes into the scratchpad, never into the repo.

## 4. Measurements that exist
- Average colour and saturation per region (grass, earth, cobble, roof): the palette script kept in the scratchpad
  (`r5/palette2.py`, `r5/allpix.py`). It isn't in the repo yet, so copy it next to your shots if it's gone.
- Speed: e2e `41-speedtest` prints "Map tiles N made (X ms each)"; `tests/unit/speedtest.test.ts` tests its numbers.
- Map look at the table: e2e `35-map-look`. Light and hours: `tests/unit/map-light.test.ts`.

## 5. Keep the diff lean
- `git diff --shortstat origin/main...HEAD`: report lines added and removed. Delete code your change makes unused.

## 6. Tests
- No test runs while working. Once, when the feature is done: typecheck, `npm run lint:unused`, `npm run test:unit` and the e2e tests for your area
  (`node tests/e2e/run.mjs <filter>`, fresh data). CI runs the full suite.
