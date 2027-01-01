---
name: deploy
description: Ship a commit to the live game (dnd.chasingthemoon.org) safely. Checks the commit contains origin/main, waits for its CI run to pass, pushes it to main, then confirms the new build is live. Use when asked to deploy, ship, release or put something live.
---
# Deploy

`main` deploys automatically, so deploying means pushing a CI-green commit to `main`. Never push a commit whose CI run has not passed.

## 1. Pick the commit
- Default: the current `HEAD`. Get it with `git rev-parse HEAD`.
- `git fetch origin main`, then `git merge-base --is-ancestor origin/main <sha>`. If that fails, the commit doesn't
  contain the live code: merge or rebase onto `origin/main` first, commit, and use the new sha. CI checks it; no local test run.
- The commit must not have `[skip ci]` in its message.
- `git status --porcelain` must be empty, and no Forgotten Adventures art (`.webp`, `.png`, `.jpg` from the pack) may be in the commit.

## 2. Get CI to run on it
CI runs on pushes to any branch. If the commit is not on a pushed branch yet: `git push -u origin <branch>`.

## 3. Wait for CI to pass
```bash
curl -s "https://api.github.com/repos/JackFri3s/dnd-game/actions/runs?head_sha=<sha>" \
  | python3 -c "import sys,json; r=json.load(sys.stdin)['workflow_runs']; print([(x['name'],x['status'],x['conclusion']) for x in r])"
```
- Wait with a background loop (no foreground `sleep`).
- A newer push to a branch cancels the older run. On `main`, a commit that already passed a full run shows its jobs as skipped.
- `conclusion` must be `success`. On `failure`, look at the failed job (`gh run view <id> --log-failed` or the
  `test-output-1` to `-5` artifact), fix it, and start again from step 1. Never deploy past a red run.

## 4. Push to main
```bash
git push origin <sha>:main
```
If it is refused as not a fast-forward, someone else deployed in between: go back to step 1.

## 5. Confirm it is live
Pick a string that only the new build has (a new English or Spanish UI text). Then, after a minute or two:
```bash
curl -s https://dnd.chasingthemoon.org/ | grep -o 'assets/[A-Za-z0-9_.-]*\.js' | sort -u
```
Fetch the main bundle (`assets/index-*.js`) and `grep` it for the string. Spanish strings live in a separate chunk:
find its name with `grep -o '[^a-z]es-[A-Za-z0-9_-]*\.js'` in the main bundle, fetch `assets/<that name>` and grep it. If it isn't there yet, wait
a minute and try again (up to about 5 minutes) before reporting it as not live.

## Report
One or two lines: the sha, the CI run result, and whether the live site shows the change.
