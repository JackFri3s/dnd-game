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

## Rules of the house
- Typecheck and all tests green before committing; deploy only commits whose CI run passed (`git push origin <sha>:main`).
- The server decides; screens only ask. Every request is checked in its handler in `worker/room/handlers/` (role, ranges, sizes; helpers in `clean.ts`).
- Players must never receive DM secrets: anything new in the state goes through `forPlayers()`.
- One WebSocket message is at most 1 MiB, one saved value at most 2 MB: keep maps and pictures small.
- Generators are deterministic from a seed (previews must match what the server makes).
- Plain, friendly English in the UI; no jargon. Game terms as in the 2024 rules.
- For complicated or visual changes, design with the user first: discuss what they want (ask for references),
  show options or mockups, and build only once they pick a direction. Small, clear fixes can go straight ahead.
- Gotcha: newer Chrome's `scrollIntoView` returns a promise, so never return it from an effect.
- No model names in code, commits or docs.
- No emojis or symbol icons in the UI: use the line icons in Icon.tsx or plain words.
- When a feature is replaced, remove the old code, styles and tests with it.
- Forgotten Adventures art never goes into this public repo: check nothing under .webp/.png/.jpg is staged
  (the app icons `public/icon-*.png` are fine). R2 uploads use new object names only, never overwrite or delete.
- Secrets only through the secure credential form, never pasted into chat. Never send the user's email anywhere.
- Ask Noah before putting visual or big changes live; show screenshots first.
- No time estimates in days or weeks.
- Every tap on the map (tokens of any kind, doors, townsfolk, chests, stairs) must answer at once on every device, phones included: measure tap response when touching the map or its state, and never let a change make it slower.

## Working with Noah (long-term project)
- Noah is the user. He gives standing permission to create agents, skills, checks and tools that help the
  project stay clean, fast and on track: make them when useful and tell him what was added and why.
- Anything lasting he decides (rules, goals, preferences) goes into this file or `docs/WORLD.md` straight
  away, so every session and agent follows it without him repeating it. Keep both short and current.
- Save tokens: tight briefs with file pointers, continue existing agents, run only the relevant tests while
  working and the full suite once at the end, check your own screenshots small.
- Who does what (Noah, 25 Dec: decided once, don't ask again). Each agent's file in `.claude/agents/` sets how strong and
  costly it is; use the cheapest that fits and don't override it:
  - Cheap: `tester` (test runs, speed measurements, retaken screenshots, waiting for checks), `reader` (bulk reading: long logs,
    docs, web pages, many files for a small answer), `explainer` (how does X work; use it instead of the built-in search agents).
  - Middle: `fixer` (small, clear fixes), `writer`, `merger`, `rules-keeper`, `playtester`, `sound-designer`.
  - Strongest: `coder`, `design`, `world-builder`, `performance`, `bug-hunter`. Decisions, unknown causes and secrets stay here or
    with the main session.
  - Every new agent gets a fitting `model` line; never start one that would silently take over the main session's.
  - Building agents run only the few tests of what they changed; the full suite runs once, after merging, by `tester`.

## To-do list
The project's shared to-do list is the artifact https://claude.ai/artifact/6NeaFmrN9aMHKyiaUHdwdD (collection `items`; fields title, area
`world` | `art` | `rules` | `ideas` | `speed` | `bugs` | `waiting`, status `todo` | `doing` | `waiting` | `done`, note, detail, next, order, created, doneAt).
Noah reads it, so keep it calm: a short plain title, `note` at most one short sentence, everything technical in `detail` (folded away). `next` 1, 2, 3… puts an
item under "Next". The item `handoff1` ("START HERE") is the status line at the top: its `note` is for Noah, its `detail` for the next session. Read it at the start of a session to see what's planned and in progress. Set an item to `doing` when work starts and to `done` when it's live, and add new items for new work. After every step (a push, a check result, a deploy, a decision) bring the "START HERE" item and the items being worked on up to date, saying plainly what is live and what isn't. Write with `if_version`.
