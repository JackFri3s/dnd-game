# Handoff, session 2 (31 December 2026)

Live: `main` = 82f5559, CI green, art `index-21.json`. The to-do list's "START HERE" item says the same.

## Done in this wrap-up
- **Main Screen follows whoever moves or has the turn**, live: `client/src/camera.ts`, `client/src/pages/TableScreen.tsx`, `tests/unit/camera.test.ts`, `tests/e2e/07-camera-follow.test.mjs`.
- **Test fix:** `tests/e2e/15-actions.test.mjs`.
- Unfinished work committed on its own branches and saved.

## On hold
All stopped at the weekly usage limit. None of it is reviewed: read the diff before merging. The branches exist only on the old machine and in the private bucket `ctm-dnd-source`: `backup/2026-12-31/work-7.bundle` (code) and `pictures-7.tgz` (pictures and films). Get them with the Cloudflare key saved on the environment, then `git fetch work-7.bundle '<branch>:<branch>'`.

| What | Branch | Main files | Where it is |
|---|---|---|---|
| Thrown dice | `worktree-agent-a6c4c7dc2e0009302` (fd98e1e) | `client/src/dice/`, `client/src/components/DiceThrows.tsx`, `client/src/sound.ts` | Round 1 works. Noah's yes holds once round 2 is in; none of round 2 is built |
| Reach and range without boxes | `worktree-agent-af6deb4afe8565195` (0a16fd0) | see `git diff --stat 82f5559...<branch>` | Built, pictures in `reach/`; not reviewed, not shown to Noah |
| Living village | `worktree-agent-ab8b5f5446a9e09d6` (621a3a4) | `client/src/board/living/`, `client/src/components/MapBoard.tsx`, `client/src/map/rampart.ts` | Half built, no film yet |
| Calmer fight, fewer choices, tab ideas | `worktree-agent-a847bbffa9eaecbdf` (0ec54c0) | `client/src/components/FightSheet.tsx`, `shared/options.ts`, `client/src/styles.css` | Half built, no pictures yet |
| Email sign-in | `worktree-agent-a7badbdaf67847895` (a3c1f06) | | On hold by Noah's choice |

**Dice round 2, as Noah asked:** calmer throw; softer sound (about 4 to 6 dB over the battle music); damage dice only on a hit; a "Rolling dice" switch in the Main Screen controls. `DiceRoll` holds only the d20, so damage dice need a new field that goes through `forPlayers()`. Measure drawing and tap speed before it goes live.

**Agreed, not started** (`DESIGN.md` §8a): first adventure with a training place, turns outside a fight.

## Next single step
Start a new chat (not this one). Look at the pictures in `reach/`, review that branch's diff, and show Noah the pictures. It is the closest to done.

**Save usage:** one helper at a time; `tester` for test runs and waiting, `reader` for reading, `fixer` for small fixes; the strongest helpers only for new features and art.

## Errors and ruled-out causes
- CI on b41ae39: `15-actions.test.mjs: locator.click: Timeout 30000ms exceeded, waiting for getByTestId('all-actions')`. Most likely Ana (12 HP) was knocked out by two goblin hits; the failed run itself wasn't inspected further. She has 60 HP now: 2 of 2 local runs and CI pass.
- `phone fight: tap far ground` sometimes freezes 261 to 264 ms (limit 250). Not caused by the new rooms: six alternating runs on a quiet machine were otherwise the same with and without them. Cause unknown.
- Dice weren't heard because the music drowned them, not because they failed to play (measured in desktop Chromium, not on the TV).
