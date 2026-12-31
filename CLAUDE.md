# D&D table app: rules for Claude

A digital D&D 5e (2024 rules, SRD 5.2.1) table: a **Main Screen** (TV), **player phones** and the **DM's device**, in one game over WebSockets.
Live at https://dnd.chasingthemoon.org; `main` deploys automatically. This repo stands alone: no context, memory or files from other projects.

## Start of a session
1. Read `state.md` (short), then only what the task needs. Never reread old chats.
2. The to-do list says what's next; the item `handoff1` is its front page. One feature or scene per session, then a fresh one.

## Who does what (models)
Each file in `.claude/agents/` sets its helper's model, so this is enforced. The main chat's model isn't: only Noah can switch it (`/model`).
If the main chat runs on Opus, it thinks, plans and judges; it hands everything below to a helper.
- **Haiku:** `reader` (reading, searching, logs), `tester` (tests, measurements, waiting for CI), `explainer` (how does X work).
- **Sonnet:** `coder`, `world-builder`, `performance`, `bug-hunter`, `fixer` (small fixes), `merger`, `rules-keeper`, `playtester`, `writer`, `sound-designer`.
- **Opus:** `design` for a new look or direction only, `advisor` for architecture, secrets, saves, and after 2 failed fixes.
- A helper gets file paths and a short brief, never the chat. One at a time; two only when Noah asks for speed. A lookup of one or two calls: do it yourself.

## Finding things cheaply
- Ask the code map first: `graphify def NAME`, `graphify callers NAME`, `graphify outline FILE`, `graphify importers FILE`. Then read only those lines (at most 150 at a time).
- `graphify query` is noisy: prefer the commands above. Map missing or old: `scripts/code-map.sh` (a hook also runs it at the start, after commits and moves).
- Searches skip big data files (`.ignore`). For rules data use a small script that prints one entry, never the file.
- Never print whole files or repeat unchanged code. Long output goes to a file; show the end.

## Working on it
- **Plan gate:** before anything but a trivial one-file edit, 3 to 5 lines: files, tests, risk.
- **Approval gate:** only tiny one-file edits go straight ahead. Wait for "Go" on several files, saved data or messages between screens, rules or math, and dependencies.
- **Rules and math:** run or add unit tests before changing dice, modifiers, CR, spells or prices.
- **Anti-loop:** two failed fixes for the same problem: stop, write in `state.md` what was tried, the exact error and what is ruled out, then ask `advisor` or Noah.
- Bigger or visual changes: agree on the direction with Noah first, with mockups or films.
- Replacing a feature removes its old code, styles and tests.

## Rules that must hold
- Nothing goes live without Noah's yes. Show him pictures first. Live means pushed to `main`, and only a commit whose CI run passed.
- Players never receive DM secrets: every new field gets its mark in `shared/audience.ts` (the typecheck insists); what depends on the moment is decided in `forPlayers()`.
- The server decides, screens only ask: every request is checked in its handler (helpers in `clean.ts`).
- Forgotten Adventures art never goes into this public repo (only `public/icon-*.png`). Uploads to R2 get new names; nothing there is overwritten or deleted.
- Secrets only through the secure credential form. Noah's email goes nowhere.
- A tap on the map answers at once on every device. Measure when a change touches the map or its state.
- A WebSocket message is at most 1 MiB, a saved value at most 2 MB.
- Generators give the same result from the same seed.
- Plain, friendly English in the UI, game terms as in the 2024 rules, and Spanish in the same change. Line icons from `Icon.tsx`, no emojis.
- No model names in code, commits or docs (only here, in `decisions.md` and in the agent files).
- `scrollIntoView` returns a promise in newer Chrome: don't return it from an effect.

## Layout
- `shared/`: rules, generators, geometry (`geometry.ts`, `shapes.ts`: reuse them), `protocol.ts` (types and messages).
- `worker/room/`: the game on the server: `game.ts`, `players.ts` (`forPlayers`), `clean.ts`, `rules.ts`, `handlers/` (one file per area). `worker/campaign.ts` saves, `worker/accounts.ts` sign-in.
- `client/src/`: React 19. `pages/`, `components/`, `map/` (what is drawn), `board/` (how it is drawn), `rules/` (SRD data), `i18n/`.
- `tests/unit` (node:test), `tests/e2e` (Playwright, several devices together).

## Commands
- `npm run typecheck` · `npm run lint:unused` · `npm run test:unit` (one file: `node --experimental-strip-types --no-warnings --test FILE`)
- Browser tests: `npm run build`, `npm run serve:test` (port 4173), `BASE=http://localhost:4173 node tests/e2e/run.mjs [filter]`. Also `WORKERS=2`, `SHARD=1/3`, `REPEAT=5`.
  Sign-in tests need `.dev.vars` with `EMAIL_TEST_MODE=on` before the build. Slow local runs: move `.wrangler/state` away and restart.
- Tap speed: with that server running, `node scripts/tap-speed.mjs --base http://localhost:4173 --place village|inn --budget`
- After changing bindings in `wrangler.jsonc`: `npm run types`. Deploying: skill `deploy`. Map or screen art: skill `round-check`.
- Only the tests of what changed before a commit; the full suite runs once, in CI.

## Where to read more (only when needed)
`decisions.md` (new choices) · `DESIGN.md` (older ones, long: search it) · `docs/WORLD.md` (before generator or map-art work) · `docs/ART.md` · `docs/UI.md` · `docs/SOUND.md` · `PLAN.md`

## To-do list
https://claude.ai/artifact/6NeaFmrN9aMHKyiaUHdwdD, collection `items`: the only list of next, in progress, waiting and later. Noah reads it.
- Change single items with `if_version`, at most 1 or 2 in progress. Never print the whole list.
- Fields: title, area (`world` | `art` | `rules` | `ideas` | `speed` | `bugs` | `waiting`), status (`todo` | `doing` | `waiting` | `done`), note, detail, next (1, 2, 3…), order, created, doneAt. `done` means live.
- A short plain title, a `note` of one short sentence, everything technical in `detail`.

## Working with Noah
- Noah decides: design, big moments, high-risk changes. Say plainly what changed, what is live and what isn't. Short replies, sharp separate pictures, no time estimates in days or weeks.
- "Progress report": check the real state, then one table (what, percentage with a small bar, one plain line), an overall percentage for the next time live, what Noah has to do, what comes next.
  25% designed and agreed, 60% built, 75% checked, 90% every test passed and waiting for his yes, 100% live.
- Nobody but Noah uses the live game yet (25 Dec 2026): no changeovers for old data or old open pages. Secrets, tests and his yes stay as they are.
- What he decides for good goes into `decisions.md`.
