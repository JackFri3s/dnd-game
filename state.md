# State (1 January 2027)

Keep this under 40 lines: replace, don't add. The to-do list holds what's next; this holds only what a fresh session must know to go on.

**Live:** `main` with the calm fight screen, ranges painted on the ground, the secrets fix (every field sent to players is marked in `shared/audience.ts`), thrown dice on the Main Screen (off switch: "Rolling dice"), and faster checks (five browser parts, shared out by the test times in `tests/e2e/run.mjs`), art `index-21.json`.
Merging a paused branch: fight helpers are now in `components/fight.ts`, wall drawing in `map/walls.ts`, power effects in `board/fx/powers.ts`.
`Combat.tsx` is gone: `targeting.ts`, `TargetBar`, `RollResult`, `CombatBar`, `CombatPanel`, `TurnUse`, `MonsterAttacks`, `TokenStatus`, `InitiativeBar`,
`MonsterPicker`, `monsters.ts` (all in `components/`).
**Active task:** `Combat.tsx` split into smaller files (code only moves) on `claude/project-thread-4sbied`, on top of the dice branch. Left: once dice is
on `main`, merge it, typecheck, lint:unused, `graphify cycles`, one full run. Then wait for Noah's yes.

## Paused work
Stopped by the usage limit, **not reviewed**: read each diff before merging. The branches are not on GitHub. They are in the private bucket `ctm-dnd-source`,
`backup/2026-12-31/`: `work-7.bundle` (code) and `pictures-7.tgz` (pictures, films). Fetch with the Cloudflare key saved on the environment, then
`git fetch work-7.bundle 'BRANCH:BRANCH'`.

| Item | Branch | Where it is |
|---|---|---|
| `g5` living village | `worktree-agent-ab8b5f5446a9e09d6` (621a3a4) | Half built, no film |
| `tabs1` | none (notes in `pictures-7.tgz`, `tabs/what-is-there.txt`) | Not built |
| `w6` email | `worktree-agent-a7badbdaf67847895` (a3c1f06) | On hold by Noah's choice |

## Failed or ruled out
(what was tried · exact error · ruled out)
- A Fireball stutters on a machine with no graphics card, with or without the dice (main without them: 14 to 21 fps). It is the fire effect. Noah tries a real TV; if it stutters there, make the fire lighter.
- A phone sometimes freezes 261 to 264 ms on "fight: tap far ground" (limit 250). Not the new rooms: six alternating runs were otherwise the same. Cause unknown.
- `31-map-drawing` can't pass on a local server with the art on. Trust CI.
