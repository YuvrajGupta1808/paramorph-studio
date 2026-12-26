# Paramorph Code Reviewer: several reviews at once

- Issue: #17 (the reviewer's issue, still open; this work has none of its own)
- Status: Active
- Started: 2026-12-25

## Goal

The reviewer reviews up to 12 pull requests at the same time, each in its own Claude Code session. The number is a setting, so it can go up without a code change. A pull request that becomes ready while others are under review starts within two minutes when a place is free.

Today one review runs at a time. Most take 5 to 11 minutes and the longest took 801 seconds. On 2026-12-25 `paramorph-studio` pull request 22 waited more than 50 minutes for its first review.

## Out of scope

- What a review reads, how it decides and what it posts. Reviews stay on max effort.
- Skipping the new review when the target branch moves.

## Approach

All paths are under `reviewer/`. There is still one poll process. It now keeps a set of running reviews, looks for new work while they run, and ends when nothing runs and nothing is left to start. One process needs no agreement between processes about free places, and launchd already never starts a second one.

### The poll

`services/review/pollRepositories.ts` keeps its rules for which pull requests a poll takes and which need a review. A new `services/review/reviewPool.ts` holds the running reviews. One round does this:

1. Go through every repo and collect the pull requests that a poll takes. Those this poll has not reviewed yet come first, so one busy repo cannot keep every place.
2. Start them in that order until every place is taken. Before each start, read the state again: paused or waiting out a plan limit means start nothing more.
3. Record the round in the state, so `status` stays current during a long poll.
4. If nothing runs, the poll ends. If something runs, wait until a review ends or two minutes pass, whichever is first, then start the next round. The timer is cancelled when a review ends first.

| Constant | Value | Why |
| --- | --- | --- |
| `DEFAULT_REVIEW_LIMIT` | 12 | One session uses 94 to 148 MB, so 12 use at most about 1.8 GB of the Mac's 16 GB. A session mostly waits for Claude, so it uses little of the 10 cores. The dry runs start nine sessions together and pass |
| `ROUND_INTERVAL_MILLISECONDS` | 120,000 | The same two minutes as the LaunchAgent's interval |
| `CLAUDE_TIMEOUT_MILLISECONDS` | 25 minutes, set in pull request 23 | The longest finished review took 801 seconds, and other reviews beside it can slow it down. The limit also counts the time the Mac sleeps |

A pull request that this poll already handled is not started again until two minutes after its review ended. Without that pause, one that waits for CI ends at once and would be started again in a tight loop. "The next poll tries again" in today's messages stays true: a round does what a poll did.

### The number of reviews at once

- The number lives in the settings file that `setup` writes, as `reviewLimit`. `setup` reads it from the optional `PARAMORPH_REVIEWER_REVIEW_LIMIT`. Without that variable it keeps the saved number, and without a saved number it uses 12. So it reads the old file before it writes the new one: today it writes only the App ID and the tool paths and drops everything else. It prints the number it saved.
- A settings file from before this change has no `reviewLimit` and reads as 12, so the change is not breaking.
- Only a whole number from 1 to 50 is accepted. `setup` refuses anything else in the variable. A damaged number in the file stops every poll with "Run setup again", and `setup`, run with the App ID as in the README, replaces it with 12 and says so.
- `ReviewPool` gets the number through its constructor. The default 12 is in one place, where the settings are read, so a forgotten connection does not go unnoticed. `status` prints the number.
- A changed number counts from the next poll. Changing it with `setup` follows the rollout order below, because `setup` ends the running reviews.

### One review per pull request

Each review holds a lock named for its pull request, `locks/<repo>-<number>.lock` beside `run.lock`. `review` and `accept` take the same lock, instead of the lock of the whole poll. So `accept` no longer has to wait for reviews of other pull requests, which matters because a busy poll can now run for hours.

The poll takes the lock first. Then it reads the pull request again and asks whether that copy needs a review. The list from the start of the round can be older than a push, a `review` or an `accept` by hand, and a poll that trusts it could replace the owner's accept. When the lock is taken, the poll goes on to the next pull request.

Two open pull requests can share one head commit, for example into `develop` and into `main`. They also share the check on that commit, so the poll never starts one while the other is under review. Otherwise the second result could turn the first one's failure into a pass.

A new push during a review is handled as today: the review sees the move before it posts, posts nothing and starts again. The poll does not start a second one. A pull request that is closed or merged during its review ends the review. Today it restarts and leaves its check in progress for good.

`run.lock` stays, for polls only.

### State, logs and folders

| Part | Today | Change |
| --- | --- | --- |
| `state.json` | Read, changed and written with no lock | `StateStore.update` holds `state.lock` while it does so, and waits up to 10 seconds for it. Two reviews that end together, or a `pause` in the same moment, lose nothing |
| Lock files | Created empty, then the process ID is written. A second run can read the empty file and take the lock over | The ID is written to a temporary file, which is then linked to the lock's name in one step |
| Old locks | Dead when no process has the ID in the file. After a restart of the Mac another process can have that ID, and every poll is refused | Also dead when the file is older than the Mac's last start (`os.uptime()`) |
| Job folders | One new folder in the system's temporary folder for each review | None |
| `poll.log` | Some lines have no repo or pull request | Every line about a review starts with `<repo>#<number>`, and each start is logged as well as each end. One file stays easier to follow than one for each review, and the lines hold IDs only |

### When something fails

- Claude's plan limit: the review sets the pause as today, and the next round starts nothing. Other running reviews may finish or reach the same limit. None of that counts as an attempt.
- Claude is overloaded or limits requests for a moment, which more sessions make likelier: this gets its own failure category, `overloaded`. An answer belongs to it when its `api_error_status` is 529, or when its text holds "temporarily limiting requests" or "Request rejected (429)". This is checked before the plan limit, in the JSON result and in standard error, because the text of a short limit says "not your usage limit" and today's pattern takes that for a plan limit. Status 429 alone decides nothing: plan limits carry it too, and so does "Usage credits required for 1M context", which waiting never fixes and which still counts as an attempt. An overload does not count as an attempt, its check says "Waiting for Claude" with the reason, and a later round tries again. Today a 529 counts as an attempt, so three in a row fail the check, and a short limit pauses every poll for 30 minutes.
- A review that runs past its time limit, for example because the Mac slept: it counts as an attempt and starts again, as today. Only the third time fails the check. On 2026-12-25 the first review of pull request 24 hit the old 15-minute limit because the Mac had slept for almost 10 of them. With 12 at once, one long sleep can cost each of them an attempt. This is accepted.
- A review that ends in an exception, which is a bug: it is logged under its pull request, and this poll does not start that pull request again. The others go on, and the poll exits with a failure at its end.
- A stopped poll (`setup`, a shutdown or a kill signal): each Claude session leads its own process group, so launchd does not stop it. On SIGTERM and on exit the poll kills the group of every session it started. After SIGKILL nothing can do that, and those sessions end at their own turn limit. Their results are never posted.
- A session that exits in the moment its time limit fires: the kill answers `EPERM`, which today ends the whole poll. It is treated like `ESRCH`, as already gone.
- A failure to list one repo's pull requests: logged, and the round goes on, as today.

## Steps

All steps come after pull request 23 and before step 2 of the [comment format plan](https://github.com/YuvrajGupta1808/paramorph-studio/blob/docs/reviewer-comment-format/.plans/0017-reviewer-comment-format.md).

- [ ] 1a. `fix(reviewer): keep reviews, locks and state safe when runs overlap` (412 lines, pull request 24). `utils/fileLock.ts`, `StateStore.update`, the lock of one pull request in `review`, `accept` and the poll, and the second look after the lock. It corrects the sentence on the shared lock in `reviewer/README.md`.
- [ ] 1b. `fix(reviewer): end the review of a closed pull request and every session of a stopped poll` (176 lines). Split off, because step 1 grew past 400 lines.
- [ ] 2a. `fix(reviewer): never review one head commit twice at the same time` (231 lines). Split off from step 2.
- [ ] 2b. `feat(reviewer): review up to 12 pull requests at once` (about 580 lines, half of them tests). `reviewPool.ts`, the rounds, the log lines and `reviewer/README.md`.
- [ ] 2c. `feat(reviewer): set the number of reviews and wait out an overload` (about 200 lines). The setting, the `overloaded` failure and `reviewer/README.md`. It moves this plan to the archive.

The owner asked on 2026-12-25 to run this on the Mac before it is merged. The installed bot has reviewed several pull requests at once since then, with the prompt and the approval rules of `develop` and without the overload rule. Until 2c is installed, three overloads in a row fail a check, and `review` by hand starts that review again. The bot is updated again after 2c.

### Rollout

The owner's order for updating the bot changes, because a poll can now run for a long time: `pause`, wait until no review runs, `setup` from an up-to-date `develop`, `resume`. `reviewer/README.md` says so in step 2, and the rollout of the comment format follows the same order.

To go back, run `setup` from the commit before the change.

## Done when

`npm test` in `reviewer/` passes and these tests exist. They use a fake Claude whose reviews end when the test says so and a clock the test moves by hand, with no real waiting.

| Step | Tests that prove it |
| --- | --- |
| 1 | Twenty state changes at once are all kept. A state change waits for a held lock, and fails after the limit. A lock whose owner is still being written is never taken over. A lock left by a dead process is, and so is one older than the last start whose ID now belongs to another process. A push and an `accept` between the list and the lock: the accept stands. A pull request closed during its review ends it after one Claude run. When a poll with running stand-in sessions gets SIGTERM, none is left. `accept` and `review` work on one pull request while a poll reviews another, and refuse on the same one |
| 2a, 2b | With a limit of four and five waiting pull requests, four run, and the fifth starts when one ends. One pull request never runs twice at once, also when its head moves. Two pull requests with one head commit never run together. A pull request opened during a long review starts in the next round, before one this poll already reviewed. One that waits for CI is not started again within two minutes, and the poll ends. A plan limit or a pause in the middle of a round starts nothing more, and running reviews finish. An exception in one review leaves the others running, new ones still start, and the poll fails at its end. Two reviews that end together both clear their attempts, tested with the real `StateStore`. Every log line about a review names its pull request |
| 2c | `setup` saves the number, keeps it when run again with only the App ID variable, refuses `0`, `51`, `1.5`, an empty value and text, and replaces a damaged number in the file with 12. An old settings file reads as 12. Status 529, the short limit with and without a server's text after it, and "Request rejected (429)" count no attempt and set no pause. A plan limit still pauses 30 minutes. "Usage credits required for 1M context" with status 429 still counts as an attempt |

After the rollout, `poll.log` shows two reviews that overlap in time, and no head commit has two reviews for the same target commit.

## Decisions

- One process with several reviews, not one process for each review. The second way needs a count of free places shared between processes.
- 12 together, a number the owner named on 2026-12-25 in place of the first plan's four. The owner wants as many as possible, keeps the Mac open and said usage is no concern. The real limit is likely to be Claude's plan limit and not the Mac, so the number is a setting.
- Two approvals can now arrive within seconds of each other, and both pull requests can merge before the second is reviewed against the first. Today that cannot happen, because reviews end one after another. The checks simulated it at about 3 in 100 merges with four at once and 5 in 100 with 12. When 12 pull requests go into one branch, 12 at once also take about 66 Claude runs against 45 with four, because each merge makes the others start again. The owner said usage is no concern. CI still runs on `develop` after each merge, so this risk is accepted.

- An overload sets no pause of its own. Claude Code has already retried for almost three minutes, and a round waits two more.

### After the plan check on 2026-12-25

A separate checker found the design ready with corrections and proved most of them with a prototype. All are above. The main ones: two pull requests with one head commit, the second look after the lock, a pull request closed during its review, sessions left behind by a stopped poll, locks that look alive after a restart, and the time limit.

A second check covered the change from four to 12. It measured no limit on the Mac or on GitHub that rules out 12, and corrected how an overload is recognised and how `setup` keeps the number.
