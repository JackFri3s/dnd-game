# State (1 January 2027)

Keep this under 40 lines: replace, don't add. The to-do list holds what's next; this holds only what a fresh session must know to go on.

**Live:** `main` with the secrets fix (every field sent to players is marked in `shared/audience.ts`), `reach1` (ranges painted on the ground) and no circular imports, art `index-21.json`.
Merging a paused branch: fight helpers are now in `components/fight.ts`, wall drawing in `map/walls.ts`, power effects in `board/fx/powers.ts`.
**Active task:** calm fight screen (`calm1`, `fightsimple1`) finished on `claude/project-thread-ccbpcf`, with the review fixes of
`claude/project-thread-wfi8cd`. Every test passed here. Not live: waiting for Noah's yes.

## Paused work
Stopped by the usage limit, **not reviewed**: read each diff before merging. The branches are not on GitHub. They are in the private bucket `ctm-dnd-source`,
`backup/2026-12-31/`: `work-7.bundle` (code) and `pictures-7.tgz` (pictures, films). Fetch with the Cloudflare key saved on the environment, then
`git fetch work-7.bundle 'BRANCH:BRANCH'`.

| Item | Branch | Where it is |
|---|---|---|
| `dice3d1` | `worktree-agent-a6c4c7dc2e0009302` (fd98e1e) | Round 1 works; round 2 not started. Noah's yes holds once round 2 is in |
| `g5` living village | `worktree-agent-ab8b5f5446a9e09d6` (621a3a4) | Half built, no film |
| `tabs1` | none (notes in `pictures-7.tgz`, `tabs/what-is-there.txt`) | Not built |
| `w6` email | `worktree-agent-a7badbdaf67847895` (a3c1f06) | On hold by Noah's choice |

Dice round 2: calmer throw; softer sound (4 to 6 dB over the battle music); damage dice only on a hit; a "Rolling dice" switch in the Main Screen controls.
`DiceRoll` holds only the d20: damage dice need a new field, through `forPlayers()`. Measure drawing and tap speed before it goes live.

## Failed or ruled out
(what was tried · exact error · ruled out)
- A phone sometimes freezes 261 to 264 ms on "fight: tap far ground" (limit 250). Not the new rooms: six alternating runs were otherwise the same. Cause unknown.
- `31-map-drawing` can't pass on a local server with the art on. Trust CI.
