# D&D table app: notes for Claude

A digital D&D 5e (2024 rules, SRD 5.2.1) table: a **Main Screen** (TV or monitor on the table),
**player phones** and the **DM's device**, all in one game over WebSockets. Live at
https://dnd.chasingthemoon.org; `main` deploys automatically.

## Layout
- `shared/`: code used by both the server and the screens: rules, generators (`generate.ts`, which runs the village stages in `village/`, `buildings.ts`, `land.ts`), geometry helpers in `shapes.ts` (reuse them, don't write new copies), travel, cover, vision, protocol types (`protocol.ts`).
- `worker/`: Cloudflare Worker + Durable Objects. `room/` is the game: `game-room.ts` (the Durable Object and the request table), `game.ts` (load, save, broadcast), `players.ts` (`forPlayers`), `clean.ts` (input checks), `rules.ts`, and `handlers/` (one file per area: session, table, map, doors, combat, attacks, characters, world, story, saves); `campaign.ts` saves and images; `accounts.ts` email sign-in.
- `client/src/`: React 19. `pages/` (DmGame, PlayerGame, TableScreen…), `components/`, `map/art.ts` (map drawing), `styles.css`, `sound.ts` and `sounds.ts`, `rules/` (SRD data).
- `tests/unit` (node:test), `tests/e2e` (Playwright, several devices playing together).
- `PLAN.md` (what's being built), `DESIGN.md` (decisions), `docs/ART.md`, `docs/SOUND.md` (the recordings: where they are, come from and when they play), `docs/UI.md`, `docs/WORLD.md` (the world we're aiming for, the plan and where Noah's reference maps are: read it before any generator or map-art work).

## Commands
- Typecheck: `npm run typecheck` · Unused code: `npm run lint:unused` (knip, also in CI) · Unit tests: `npm run test:unit`
- Screenshots: `scripts/shots.mjs` (see `.claude/skills/round-check/SKILL.md` for the round routine).
- Browser tests: `npm run build`, start `npm run serve:test` (port 4173), then `BASE=http://localhost:4173 node tests/e2e/run.mjs [filter]`.
  Sign-in tests need `.dev.vars` with `EMAIL_TEST_MODE=on` **before** the build.
  `WORKERS=2` runs tests side by side, `SHARD=1/3` runs a third of them (CI runs the three parts on their own machines), `REPEAT=5` runs each test 5 times to find flaky ones.
  If local runs get slow, the local test data in `.wrangler/state` has grown: move it away and restart the server.
- Tap speed (DM's phone, player's phone and Main Screen at 4x slower CPU): `npm run build`, start `npm run serve:test`, then
  `node scripts/tap-speed.mjs --base http://localhost:4173 --place village|inn --budget` (fails when a tap takes over 300 ms).
- After changing `wrangler.jsonc` bindings: `npm run types`.

## Rules that must hold
- Nothing goes live without Noah's yes. Show him pictures first. Live means pushed to `main`, and only a commit whose CI run passed.
- Players never receive DM secrets: anything new in the state or in a message goes through `forPlayers()`.
- The server decides, screens only ask: every request is checked in its handler (role, ranges, sizes; helpers in `clean.ts`).
- Forgotten Adventures art never goes into this public repo (only the app icons `public/icon-*.png` are images here). Uploads to R2 get
  new names; nothing there is overwritten or deleted.
- Secrets only through the secure credential form. Noah's email goes nowhere.
- A tap on the map answers at once on every device, phones included. Measure when a change touches the map or its state.
- A WebSocket message is at most 1 MiB, a saved value at most 2 MB.
- Generators give the same result from the same seed, so previews match what the server makes.

## How we build
- Bigger or visual changes: agree on the direction with Noah first, with mockups or films. Small, clear fixes go straight ahead.
- Plain, friendly English in the UI, game terms as in the 2024 rules, and Spanish in the same change. Line icons from `Icon.tsx`, no emojis.
- Replacing a feature removes its old code, styles and tests.
- No model names in code, commits or docs (agent files need theirs).
- `scrollIntoView` returns a promise in newer Chrome: don't return it from an effect.

## Working with Noah
- Noah decides. Tell him plainly what changed, what is live and what isn't, with sharp, separate pictures.
  No time estimates in days or weeks.
- When he says "progress report": check the real state first, then one table of everything in the works (what, percentage with a small bar, one plain
  line on where it is), an overall percentage for the next time we go live, what he has to do or decide, and what comes next. No jargon.
  The percentages mean: 25% designed and agreed, 60% built, 75% looked at and checked for mistakes, 90% every test passed and waiting for his yes, 100% live.
- What he decides for good goes into this file, `DESIGN.md` or `docs/WORLD.md`, so he never has to say it twice.
- He has given standing permission for agents, skills and checks that keep the project clean and fast. Tell him what was added.
- Nobody but Noah uses the live game yet (25 Dec 2026): it has to grow first, above all the freedom of play. So no elaborate changeovers for old
  data or old open pages, no waiting for a day without a game, and no caution on behalf of players. Secrets, tests and his yes stay as they are.
- Save usage: give work to the cheapest agent that can do it well. Each file in `.claude/agents/` sets its own strength; every new one gets a `model` line.
  - Cheap: `tester` (all longer test runs, measurements and waiting for CI), `reader` (a lot to read), `explainer` (how does X work).
  - Middle: `fixer` (small, clear fixes), `writer`, `merger`, `rules-keeper`, `playtester`, `sound-designer`.
  - Strongest: `coder`, `design`, `world-builder`, `performance`, `bug-hunter`, and `advisor` for a second opinion on a hard choice.
  - Builders run typecheck and only the tests of what they changed before committing. The full suite runs once, after merging.

## To-do list
The artifact https://claude.ai/artifact/6NeaFmrN9aMHKyiaUHdwdD, collection `items`, is the shared list and Noah reads it. The item `handoff1`
("START HERE") says where things stand: its `note` for Noah, its `detail` for the next session. Read it at the start, and keep it and the items you
work on current after each push, check result, decision or deploy.
- Fields: title, area (`world` | `art` | `rules` | `ideas` | `speed` | `bugs` | `waiting`), status (`todo` | `doing` | `waiting` | `done`), note, detail,
  next (1, 2, 3… puts it under "Next"), order, created, doneAt. `done` means live.
- Keep it calm: a short plain title, a `note` of one short sentence, everything technical in `detail`. Write with `if_version`.
