# D&D table app: rules for Claude

A digital D&D 5e (2024 rules, SRD 5.2.1) table: a **Main Screen** (TV), **player phones** and the **DM's device**, in one game over WebSockets.
Live at https://dnd.chasingthemoon.org; `main` deploys automatically. This repo stands alone: no context, memory or files from other projects.

## Start of a thread
1. Read `state.md` (short), then only what the task needs. Never reread old chats.
2. The to-do list says what's next; the item `handoff1` is its front page. One thread per feature or scene.

## Who does what (models)
Each file in `.claude/agents/` sets its helper's model:
- **Haiku:** `reader` (reading, searching, logs), `tester` (the end-of-feature test run, measurements, waiting for CI), `explainer` (how does X work).
- **Sonnet:** `coder`, `world-builder`, `performance`, `bug-hunter`, `fixer` (small fixes), `merger`, `rules-keeper`, `playtester`, `writer`, `sound-designer`.
- **Opus:** `design` for a new look or direction only, `advisor` for architecture, secrets, saves, and after 2 failed fixes.

**In the Claude project (the normal way):**
- The coordinator (Opus) plans, opens one thread per feature and reports. It has no copy of this repo.
- A thread (Sonnet) builds, fixes, merges and writes itself, not through a Sonnet helper. For an area such as world or sound, it reads that helper's file first.
- Minor work goes to Haiku: more than a lookup of reading, the end-of-feature test run, waiting for CI.
- Opus only through `design` and `advisor`. `bug-hunter` and `rules-keeper` give a second look before a deploy.

**In a terminal on Opus:** the main chat thinks, plans and judges, and hands everything else to the helpers. Only Noah switches its model (`/model`).

A helper gets file paths and a short brief, never the chat. One at a time; two only when Noah asks for speed. A lookup of one or two calls: do it yourself.

## Guards
`.claude/settings.json` may not be in effect in a project thread, so keep these yourself:
- Never read or print `.env*` or `.dev.vars*`. No `rm -rf`. No `general-purpose` or `Explore` helpers.
- Get Noah's yes before pushing to `main`, rebasing or adding a dependency. Pushing a thread's own work branch is fine.

## Finding things cheaply
- Ask the code map first: `graphify def NAME`, `graphify callers NAME`, `graphify outline FILE`, `graphify importers FILE`. Then read only those lines (at most 150 at a time).
- `graphify query` is noisy: prefer the commands above. No `graphify`: `scripts/code-map.sh --install`. Map old: `scripts/code-map.sh` (where hooks run, they do both).
- Searches skip big data files (`.ignore`). For rules data use a small script that prints one entry, never the file.
- Never print whole files or repeat unchanged code. Long output goes to a file; show the end.

## Working on it
- **STRICT, plan first:** no agent, helper or main chat writes any code before there is a plan made by the coordinator (in a terminal: the main chat).
  The thread reads the code and sends the coordinator what it found. The coordinator sets a short plan: what changes, which files, what is out of scope.
  Write only the code the plan needs. If the plan has to change, stop and check with the coordinator first.
- **Approval gate:** wait for Noah's "Go" on several files, saved data or messages between screens, rules or math, and dependencies. Never ask again for what he already approved.
- **Rules and math:** a change to dice, modifiers, CR, spells or prices comes with unit tests.
- **Anti-loop:** two failed fixes for the same problem: stop, write in `state.md` what was tried, the exact error and what is ruled out, then ask `advisor` or Noah.
- Bigger or visual changes: agree on the direction with Noah first, with mockups or films.
- Replacing a feature removes its old code, styles and tests.

## Less code
Once the plan is set, write the smallest change that does all of it:
- Stop at the first that works: not needed, already in this repo, built into the language or browser, an installed dependency, new code.
- Nothing "for later": no wrappers, options or settings nobody asked for. Removing beats adding.
- A bug: check every caller, then fix the cause once, in the shared code.
- Never cut: input checks, care for saved data and secrets, accessibility, or anything Noah asked for.

## Testing: once, at the end of a feature
- Build the whole feature first, writing its tests as you go. No typecheck, tests or measurements in between.
- Then one run: `typecheck`, `lint:unused`, `test:unit`, the browser tests of what changed, and tap speed if the map or its state changed. CI runs the full suite (no browser tests when only Markdown changed; on `main`, nothing again for a commit that already passed a full run on a branch).
- Something failed: fix it and re-run only that.
- An unreliable test is fixed the first time it fails, not just re-run. Wait for the thing itself, never a fixed time.
- Changes that have Noah's yes go live together: one branch, `state.md` and the to-do list written first, one full run.
- Every push starts CI, so a push that only saves unfinished work has `[skip ci]` in its last commit message. The finished commit doesn't.

## Rules that must hold
- Nothing goes live without Noah's yes. Show him pictures first. Live means pushed to `main`, and only a commit whose CI run passed.
- Players never receive DM secrets: every new field gets its mark in `shared/audience.ts` (the typecheck insists); what depends on the moment is decided in `forPlayers()`.
- The server decides, screens only ask: every request is checked in its handler (helpers in `clean.ts`).
- Forgotten Adventures art never goes into this public repo (only `public/icon-*.png`). Uploads to R2 get new names; nothing there is overwritten or deleted.
- Secrets only through the secure credential form. Noah's email goes nowhere.
- A tap on the map answers at once on every device. Measure when a change touches the map or its state (in the end run).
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
- Browser tests: `npm run build`, `npm run serve:test` (port 4173), `BASE=http://localhost:4173 node tests/e2e/run.mjs [filter]`. Also `WORKERS=2`, `SHARD=1/5`, `REPEAT=5`.
  Sign-in tests need `.dev.vars` with `EMAIL_TEST_MODE=on` before the build. Slow local runs: move `.wrangler/state` away and restart.
- Tap speed, once, at the end of a feature that changes the map or its state: build `main` in a copy and serve it on port 4174, then `node scripts/tap-speed.mjs --base http://localhost:4173 --compare http://localhost:4174 --place village|inn`. Art in both, as `art-build/art`. About 40 minutes (75 with its second look): run it in the background.
- After changing bindings in `wrangler.jsonc`: `npm run types`. Deploying: skill `deploy`. Map or screen art: skill `round-check`.

## Facts about project threads
- Browser tests run as they are: Chromium is already there, so no `playwright install`.
- A test that fails now and then: load the machine to reproduce it (`REPEAT=18 WORKERS=6`), since it may pass alone.
- A test's dice for names and places come from its file name: a copy under another name plays a different game.
- A failed CI job: `gh api repos/jackfri3s/dnd-game/actions/jobs/ID/logs`; its screenshots are the run's `test-output-N` artifact.
- Where the map is looking: `data-camera` (x, y, pixels a square, screen middle x, y). Tests wait on it.
- On a branch CI looks at everything it adds to `main`: a Markdown commit on top of code runs the browser tests again.
- Deleting branches on GitHub is refused (403): give Noah the command.
- Plugins and hooks set up in the repo don't load in a thread.

## Where to read more (only when needed)
`decisions.md` (new choices) · `DESIGN.md` (older ones, long: search it) · `docs/WORLD.md` (before generator or map-art work) · `docs/ART.md` · `docs/UI.md` · `docs/SOUND.md` · `PLAN.md`

## To-do list
https://claude.ai/artifact/6NeaFmrN9aMHKyiaUHdwdD, collection `items`: the only list of next, in progress, waiting and later. Noah reads it.
- Change single items with `if_version`, at most 1 or 2 in progress. Never print the whole list.
- Fields: title, area (`world` | `art` | `rules` | `ideas` | `speed` | `bugs` | `waiting`), status (`todo` | `doing` | `waiting` | `done`), note, detail, next (1, 2, 3…), order, created, doneAt. `done` means live.
- A short plain title, a `note` of one short sentence, everything technical in `detail`.

## Working with Noah
- He doesn't open threads to give permission: questions and approvals go through the coordinator to the project chat.
- Keep it short and simple, helpers too: plain words, no fluff, only what he needs. Helpers report in a few lines.
- No check-ins or progress updates, between chats either: a thread writes when it's done or stuck, or has a question.
- Noah decides: design, big moments, high-risk changes. Say plainly what changed, what is live and what isn't. Short replies, sharp separate pictures, no time estimates in days or weeks.
- "Progress report": check the real state, then one table (what, percentage with a small bar, one plain line), an overall percentage for the next time live, what Noah has to do, what comes next.
  25% designed and agreed, 60% built, 75% checked, 90% every test passed and waiting for his yes, 100% live.
- Nobody but Noah uses the live game yet (25 Dec 2026): no changeovers for old data or old open pages. Secrets, tests and his yes stay as they are.
- What he decides for good goes into `decisions.md`.
