# State (2 January 2027)

Keep this under 40 lines: replace, don't add. The to-do list holds what's next; this holds only what a fresh session must know to go on.

**Live:** `main` with the calm fight screen, ranges painted on the ground, the secrets fix (every field sent to players is marked in `shared/audience.ts`), thrown dice on the Main Screen (off switch: "Rolling dice"), and faster checks (five browser parts, shared out by the test times in `tests/e2e/run.mjs`), `Combat.tsx`, `MapBoard.tsx` and the styles split into smaller files, the living village, art `index-21.json`.
Merging a paused branch: fight helpers are now in `components/fight.ts`, wall drawing in `map/walls.ts`, power effects in `board/fx/powers.ts`.
`Combat.tsx` is gone: `targeting.ts`, `TargetBar`, `RollResult`, `CombatBar`, `CombatPanel`, `TurnUse`, `MonsterAttacks`, `TokenStatus`, `InitiativeBar`,
`MonsterPicker`, `monsters.ts` (all in `components/`).
**Live too:** smoother animations (the living map draws 30 a second, phones too; a slowed device recovers; walks don't jump) and living world round 1: blowing snow and sand, cats, flags and washing, flames indoors (the living map runs in buildings, without `wind.ts`), villagers busy where they stand. 
**Live too:** the calmer, lighter living map (trees sway only in their own shape, washing lines still, trees and water held during effects and walks) and the new sound (the DM's sound page, quieter tavern in fights, weapon and spell sounds). Later: animals and fog mist (`anim3`).
**Live too:** the villagers' day: they move by the time-of-day button (`shared/daily.ts`), indoors at night, round furniture, fences, wells and the party (`board/living/walks.ts`, routes worked out in `routeWorker.ts`). They set off once the map is painted, 60 frames a second while walking (30, else they fade across; `living.ts`), with a token's shadow (none baked). Smoothness not yet judged on a real device; Noah wants fixes after.
**Live too:** villager errands. Each minute 1 or 2 walk to a well, stall or neighbour's door (18 squares at most), pause and come back. No server picking or saves: every screen works it out from map seed and minute (`shared/errands.ts`), on the server's clock (`RoomState.now`, `client/src/clock.ts`). None in a fight or on a slow screen; trees are not held for them. The DM can tap a walker: the token appears there.
**Built, not live (Noah likes the look; going live waits for his yes):** class buildings (`learn1`), branch `claude/project-thread-ts1axt`: a switch on a new village adds a library, training yard and archery range (`shared/village/schools.ts`). Their new art is only mapped: going live needs `art:build` then `rooms.ts`, upload under new names and a new `ART_INDEX`.
**Next:** "I'm new" and the tutorial map, once the coordinator has planned it.
Live too: `MapBoard.tsx` split (it keeps the taps, pan and drag; `components/mapboard/` has the camera, highlights, overlay spec, painting, engine, hit layer parts, types)
and styles split into `client/src/styles/` (one file per area, `styles.css` only imports them, order matters; the email branch's `.sign-in-code` line goes in `styles/outside.css`).
The living village went live with a switch, "Living map" (`board/living/`, `components/useLiving.ts`). The rest of the living world is to-do `village2`.

**Live too:** the test table (`/test`, linked in Settings): play a whole game alone on one device. Notes: `docs/UI.md`; ideas left out: project files `devtools/findings.md`.

## Paused work
Stopped by the usage limit, **not reviewed**: read each diff before merging. The branches are not on GitHub. They are in the private bucket `ctm-dnd-source`,
`backup/2026-12-31/`: `work-7.bundle` (code) and `pictures-7.tgz` (pictures, films). Fetch with the Cloudflare key saved on the environment, then
`git fetch work-7.bundle 'BRANCH:BRANCH'`.

| Item | Branch | Where it is |
|---|---|---|
| `tabs1` | none (notes in `pictures-7.tgz`, `tabs/what-is-there.txt`) | Not built |
| `w6` email | `worktree-agent-a7badbdaf67847895` (a3c1f06) | On hold until Noah is with dad; branch `claude/project-thread-7l51k9` |

## Failed or ruled out
(what was tried · exact error · ruled out)
- A Fireball stutters on a machine with no graphics card, with or without the dice (main without them: 14 to 21 fps). It is the fire effect. Noah tries a real TV; if it stutters there, make the fire lighter.
- A single tap speed run is noisy on this kind of cloud machine ("fight: tap an enemy" 123 to 435 ms on the same code). Check with `--compare` against `main` instead (CLAUDE.md).
- A machine with no graphics card can't keep the living map up (~110 ms a frame even without wind and water): it stills itself after a few seconds.
- `31-map-drawing` can't pass on a local server with the art on. Trust CI.
