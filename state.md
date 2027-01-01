# State (1 January 2027)

Keep this under 40 lines: replace, don't add. The to-do list holds what's next; this holds only what a fresh session must know to go on.

**Live:** `main` with the calm fight screen, ranges painted on the ground, the secrets fix (every field sent to players is marked in `shared/audience.ts`), thrown dice on the Main Screen (off switch: "Rolling dice"), and faster checks (five browser parts, shared out by the test times in `tests/e2e/run.mjs`), art `index-21.json`.
Merging a paused branch: fight helpers are now in `components/fight.ts`, wall drawing in `map/walls.ts`, power effects in `board/fx/powers.ts`.
**Active task:** none.
**Email sign-in** (`w6`), ready, not live: branch `claude/project-thread-7l51k9`, reviewed and fixed. Left: full CI run (after `split1` is live), Noah adds the domain to Email Sending and the Worker secret `SIGN_IN_ALLOWED`, his yes. Off and hidden without the secret.

## Paused work
Stopped by the usage limit, **not reviewed**: read each diff before merging. The branches are not on GitHub. They are in the private bucket `ctm-dnd-source`,
`backup/2026-12-31/`: `work-7.bundle` (code) and `pictures-7.tgz` (pictures, films). Fetch with the Cloudflare key saved on the environment, then
`git fetch work-7.bundle 'BRANCH:BRANCH'`.

| Item | Branch | Where it is |
|---|---|---|
| `g5` living village | `worktree-agent-ab8b5f5446a9e09d6` (621a3a4) | Half built, no film |
| `tabs1` | none (notes in `pictures-7.tgz`, `tabs/what-is-there.txt`) | Not built |

## Failed or ruled out
(what was tried · exact error · ruled out)
- A Fireball stutters on a machine with no graphics card, with or without the dice (main without them: 14 to 21 fps). It is the fire effect. Noah tries a real TV; if it stutters there, make the fire lighter.
- A phone sometimes freezes 261 to 264 ms on "fight: tap far ground" (limit 250). Not the new rooms: six alternating runs were otherwise the same. Cause unknown.
- `31-map-drawing` can't pass on a local server with the art on. Trust CI.
