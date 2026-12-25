# Paramorph Code Reviewer: several reviews at once

- Issue: #17 (the reviewer's issue, still open; this work has none of its own)
- Status: Active
- Started: 2026-12-25

## Goal

The reviewer reviews up to four pull requests at the same time, each in its own Claude Code session. A pull request that becomes ready while others are under review starts within two minutes when a place is free.

Today one review runs at a time and takes 5 to 11 minutes. On 2026-12-25 `paramorph-studio` pull request 22 waited more than 50 minutes for its first review.

## Out of scope

- What a review reads, how it decides and what it posts. Reviews stay on max effort.
- Skipping the new review when the target branch moves.
- An order other than today's: repo by repo, as GitHub lists the pull requests.

## Approach

All paths are under `reviewer/`. There is still one poll process. It now keeps a set of running reviews, looks for new work while they run, and ends when nothing runs and nothing is left to start. One process needs no agreement between processes about free places, and launchd already never starts a second one.

### The poll

`services/review/pollRepositories.ts` keeps its rules for which pull requests a poll takes and which need a review. A new `services/review/reviewPool.ts` holds the running reviews. One round does this:

1. Read the state again. Paused or waiting out a plan limit means: start nothing.
2. Otherwise go through every repo and start each pull request that needs a review, until four run.
3. Record the round in the state, so `status` stays current during a long poll.
4. If nothing runs, the poll ends. If something runs, wait until a review ends or two minutes pass, whichever is first, then start the next round.

| Constant | Value | Why |
| --- | --- | --- |
| `REVIEW_LIMIT` | 4 | The dry runs already ran nine sessions together on this Mac without a failure. One session uses about 120 MB. Four leaves room for the owner's own work |
| `ROUND_INTERVAL_MILLISECONDS` | 120,000 | The same two minutes as the LaunchAgent's interval |

A pull request that this poll already handled is not started again until two minutes after its review ended. Without that pause, one that waits for CI ends at once and would be started again in a tight loop. "The next poll tries again" in today's messages stays true: a round does what a poll did.

### One review per pull request

Each review holds a lock named for its pull request, `locks/<repo>-<number>.lock` beside `run.lock`. `review` and `accept` take the same lock, instead of the lock of the whole poll. So `accept` no longer has to wait for reviews of other pull requests, which matters because a busy poll can now run for hours.

The poll takes the lock first and then asks whether the pull request needs a review. In the other order, a `review` by hand that ends in between would be repeated. When the lock is taken, the poll goes on to the next pull request.

A new push during a review is handled as today: the review sees the move before it posts, posts nothing and starts again. The poll does not start a second one.

`run.lock` stays, for polls only.

### State, logs and folders

| Part | Today | Change |
| --- | --- | --- |
| `state.json` | Read, changed and written with no lock | `StateStore.update` holds `state.lock` while it does so, and waits up to 10 seconds for it. Two reviews that end together, or a `pause` in the same moment, lose nothing |
| Lock files | Created empty, then the process ID is written. A second run can read the empty file and take the lock over | The ID is written to a temporary file, which is then linked to the lock's name in one step |
| Job folders | One new folder in the system's temporary folder for each review | None |
| `poll.log` | Some lines have no repo or pull request | Every line about a review starts with `<repo>#<number>`. One file stays easier to follow than one for each review, and the lines hold IDs only |

### When something fails

- Claude's plan limit: the review sets the pause as today, and the next round starts nothing. Other running reviews may finish or reach the same limit. None of that counts as an attempt.
- A review that ends in an exception, which is a bug: it is logged under its pull request, the poll starts nothing more, the running reviews finish, and the poll exits with a failure. The next one starts fresh.
- A failure to list one repo's pull requests: logged, and the round goes on, as today.

## Steps

- [ ] 1. `fix(reviewer): keep state changes and locks safe when runs overlap` (about 200). `utils/fileLock.ts`, `StateStore.update`, and the lock of one pull request in `review` and `accept`. The poll also takes that lock for each review it runs.
- [ ] 2. `feat(reviewer): review up to four pull requests at once` (about 350). `reviewPool.ts`, the rounds, the log prefix and `reviewer/README.md`. It moves this plan to the archive.

### Rollout

The owner's order for updating the bot changes, because a poll can now run for a long time: `pause`, wait until no review runs, `setup` from an up-to-date `develop`, `resume`. `reviewer/README.md` says so in step 2.

To go back, run `setup` from the commit before the change.

## Done when

`npm test` in `reviewer/` passes and these tests exist. They use fake reviews that end when the test says so, with a fake clock and no real waiting.

| Step | Tests that prove it |
| --- | --- |
| 1 | Twenty state changes at once are all kept. A state change waits for a held lock, and fails after the limit. A lock whose owner is still being written is never taken over. A lock left by a dead process is. `accept` and `review` work on one pull request while a poll reviews another, and refuse on the same one |
| 2 | Five waiting pull requests: four run, and the fifth starts when one ends. One pull request never runs twice at once, also when its head moves. A pull request opened during a long review starts in the next round. One that waits for CI is not started again within two minutes, and the poll ends. A plan limit or a pause during a round starts nothing more, and running reviews finish. An exception in one review leaves the others running and fails the poll. Two reviews that end together both clear their attempts. Every log line about a review names its pull request |

After the rollout, `poll.log` shows two reviews that overlap in time, and no head commit has two reviews for the same target commit.

## Decisions

- One process with several reviews, not one process for each review. The second way needs a shared count of free places and leaves orphans when launchd stops a poll.
- Four together. The owner said usage is no concern and that three or more is fine. The number is one constant.
