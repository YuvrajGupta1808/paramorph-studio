# Paramorph Code Reviewer, plan 1: a reviewer, not a CI check

- Issue: #17 (the reviewer's issue, still open; this work has none of its own)
- Status: Active
- Started: 2026-12-26
- Next: plan 2, [the comment format](0017-reviewer-comment-format.md)

## Goal

The bot reviews like a person. It approves, requests changes or comments, and posts no check. The checks on a pull request are CI alone, so they turn green when CI passes. A pull request goes forward once the bot has approved its newest commit. People see one name everywhere: Paramorph Code Reviewer.

Today the bot posts a check, "Claude reviewer", beside its review. That check stays yellow while CI runs and turns red or yellow for reasons that have nothing to do with CI.

## Out of scope

- The look of the comments: counts, Critical, Warning, Suggestion, and findings on their lines. That is plan 2.
- Reviews in parallel, and separate locks for them. They come after plan 2 and get simpler without the check: no two reviews share anything on GitHub.
- Any change to a GitHub setting, ruleset or App permission.
- What blocks and what waits for the owner. Those rules stay as they are.

## What was tested first

GitHub does not count the App's approval as a required one. On 2026-12-26, GraphQL gave `authorCanPushToRepository: false` for the App's reviews, and `latestOpinionatedReviews(writersOnly: true)` was empty on pull requests that the App had approved or requested changes on. GitHub counts reviews only from accounts that can write to the repo.

No repo requires the bot's check today either: every repo has only the rulesets `develop`, `main` and `release-tags`, and they require `ci / passed` and resolved threads. Removing the check therefore takes no protection away, and there is no required check to swap.

So the approval is checked by the merge script, not by GitHub. GitHub could check it only if the App could write to code and every repo required one approval. This plan does not do that: the App reads text from strangers, and read access to code limits the harm. The owner can decide otherwise later without redoing this work.

## Approach

All paths are under `reviewer/` unless they start with another top-level folder.

### What a pull request shows

| Moment | Shown |
| --- | --- |
| CI runs or failed | CI's own checks. The bot posts nothing |
| CI passed, the review runs | The label `review running` |
| Nothing blocks | An approving review |
| Something blocks | A review that requests changes |
| Only the owner can decide | A review that comments, headed "Waiting for the owner", with the reasons |
| Three attempts failed | A review that comments, headed "The review could not finish", with the category of the error |
| Claude's plan limit is reached | Nothing. `status` and the log show it |

The label needs no new right: GitHub lists the label calls under "Pull requests: write", which the App has. A reaction would need "Issues: write". The label is only a sign. If GitHub refuses it, the reviewer logs that and goes on. A label that stays after a forced stop disappears when the next review of that pull request ends.

### Where the state lives

The App's own reviews replace the check as the record. GitHub gives each review an author, a state and the commit it is about.

- The reviewer knows its reviews by the author: type `Bot` and login `<slug>[bot]`. The slug is the `app_slug` in the installation that `installationTokens.ts` already reads.
- The last line of each review is a hidden comment such as `<!-- paramorph-review v1;base=<commit>;result=waiting -->`. `result` is `approved`, `changes`, `waiting`, `unfinished` or `accepted`. `services/review/reviewMarker.ts` replaces `checkMarker.ts` and writes and reads it. It is added after the text is cut at the size limit, so a long review keeps it.
- The marker only saves work and sorts lists. Whether a change passed is read from GitHub's own `state`, because people with rights on the repo may edit a comment's text but not a review's state.
- The newest review of a commit decides. Reviews come in order of time, and all pages are read.

| Question | Answer |
| --- | --- |
| Does a pull request need a review? | Yes, unless the newest App review of its head commit has a marker with the target branch's current tip, or the result `accepted`. A review without a marker, from before this change, does not count |
| Does it wait for the owner? | The newest App review of its head has the result `waiting` or `unfinished` |
| Did a merged pull request pass? | The newest App review of its last head commit has the state `APPROVED`. Older approvals count too: the bot has always posted one with a passed check |

If the reviews cannot be read, nothing is posted and nothing passes, as today.

### Replacing an old verdict

GitHub keeps showing an old approval after a new push, and an old "changes requested" after a review that only comments. The reviewer therefore dismisses its own review, never anyone else's, in two cases:

1. A poll finds an approval by the App on a commit that is no longer the head. It dismisses it at once, before CI has finished.
2. It has posted "Waiting for the owner", and its own older review still requests changes.

GitHub allows this with "Pull requests: write", but its docs name an exception for protected branches. If GitHub refuses, the reviewer logs it once per review and goes on. Nothing depends on it: the merge script and the release rule compare commits.

Dismissing changes what GitHub shows, never what the reviewer decided. `state` then says `DISMISSED`, which is not an approval.

### Posting once

The GitHub client repeats a request after a timeout, which could post a review twice. Posting a review is sent once. If the answer is lost, the next poll reads the reviews and finds out whether it arrived.

### The owner's part

GitHub does not let the author of a pull request approve it, and agents open pull requests from the owner's account. For one that waits for the owner, there are two ways:

- He merges it, or tells an agent in his own words to merge it. Nothing on GitHub stops that merge, because CI is green.
- He runs `accept` in a terminal. The App then posts an approving review, "Accepted by the owner", for this commit. This way counts later as passed work in the merge to `main`. Agents still never run it.

### Merging

`scripts/merge-approved.sh <repo> <number>` replaces `scripts/auto-merge.sh`. It merges now, and only when all of this is true:

- the pull request is open, not a draft, and goes into `develop` or `main`,
- the newest review by the App of the head commit has the state `APPROVED`.

It then squashes into `develop` or makes a merge commit into `main`, with `--match-head-commit`, so a push in between stops it. GitHub itself refuses while `ci / passed` is not green or a thread is open. The script never uses `--admin` or `--auto`.

The old script only worked where a ruleset requires the bot's check, which is nowhere. The ruleset file `standards/github-settings/claude-reviewer/ruleset.json` and the flag `--claude-reviewer` of `configure-github.sh` go with it.

### Old checks on open pull requests

A pull request that is open during the change keeps its old "Claude reviewer" check, some of them yellow for good. When the new version first looks at such a head commit, it ends an old check that is unfinished or did not pass as `neutral`, with the title "Replaced by the review". No rule reads that check any more, so `neutral` lets nothing through. `retireOldCheck.ts` does this and is deleted in step 4.

### The name

"Claude reviewer" becomes "Paramorph Code Reviewer" wherever people read it: the review's heading, the terminal, the error texts, the READMEs, the Dev Bible, the scripts, the form for a new App and the comments in the code. The GitHub App already has this name.

`claude-reviewer` stays as an identifier: the launcher, the Keychain item, the LaunchAgent, the folders and the log. The rules that stop agents from running `accept` or reading the key match that text. The code types `ClaudeReviewer` and `ClaudeCodeReviewer` stay too, because they name the part that runs Claude.

## Steps

Each step is one pull request into `develop`. Sizes are estimates of changed lines with tests.

### Phase 1: backend, in `reviewer/`

- [ ] 1. `feat(reviewer): keep the result of a review in the review itself` (about 400).
  - `reviewMarker.ts`, the marker in every posted review, the App's login, and `readLatestReview(number, commit)` in the gateway.
  - The release rule and `waiting` read reviews instead of checks.
  - The check is still posted, and polls still read it, so the program works as before.
- [ ] 2. `feat(reviewer)!: review without a check` (about 500, most of it removed lines).
  - `needsReview`, `reviewPullRequest` and `accept` use reviews only. A failed or running CI posts nothing, so the failed-CI branch leaves `decideReview.ts`.
  - The label, the two dismissals, posting once, "The review could not finish" and `retireOldCheck.ts`.
  - The check's functions, types and wording leave the code, except what `retireOldCheck.ts` needs.
  - The heading of the review and the name in the terminal.
  - If it grows past about 600 lines, the dismissals become a pull request of their own.

### Phase 2: DevOps, scripts and standards

After pull request 20, which moves `scripts/` to `standards/scripts/`.

- [ ] 3. `feat(standards)!: merge once the reviewer has approved` (about 350).
  - `merge-approved.sh` in place of `auto-merge.sh`, and the ruleset and flag removed, with their script tests.
  - The Dev Bible's lines on the reviewer, on merging, on `accept` and on attribution, and its copy in `CLAUDE.md`.
  - The name in the READMEs, `configure-github.sh`, `reusable-ci.yml` and everything else that `git grep` finds.
- [ ] 4. `refactor(reviewer): stop looking for old checks` (about 100). Once no open pull request has an old check: delete `retireOldCheck.ts` and ask only for `checks: read`. It moves this plan to the archive.

### Phase 3: rollout on the owner's Mac

After step 2, while no review runs:

1. Build the version to install: `develop` with the parallel reviews that run today on top, all tests green.
2. Pause, install, resume, and watch the first poll.
3. Every open pull request is reviewed once more. Check on each that the old check is ended, the label comes and goes, and the review has the right state.
4. Push to a pull request that is approved, and look whether GitHub accepted the dismissal.

To go back, install the version from before. It ignores the marker and posts checks again.

The other repos get the new Dev Bible lines through the weekly merge and the sync.

## Done when

`npm test`, the script tests and `npm run dry-runs` pass, and these tests exist:

| Step | Tests that prove it |
| --- | --- |
| 1 | The marker is written and read for each result, survives a cut text, and is rejected when it is malformed. A marker inside Claude's text does not count. A review by another account, by another bot, or of another commit does not count. The newest of several counts, also on a second page. A release counts a merged change with an approval, and not one whose newest review of that commit requests changes, comments or was dismissed |
| 2 | One test per row of "What a pull request shows" and of "Where the state lives". No call creates a check. The label is removed after a result, a failure, a restart and a closed pull request; a refused label changes nothing. Only the App's own reviews are dismissed, in the two cases and no other, and a refusal changes nothing. A lost answer posts no second review. An old check that is unfinished or failed is ended, and a passed one is left alone |
| 3 | `merge-approved.sh` stops for a closed pull request, a draft, another target branch, no review, a review of an older commit, a request for changes after an approval, a dismissed approval and an approval by another account. It squashes into `develop`, makes a merge commit into `main`, and always passes the head commit. `git grep -i "claude reviewer"` finds only `.plans/` |
| 4 | The token asks for `checks: read` |

On GitHub: a pull request whose CI passed shows green checks only, and the bot's verdict stands under "Reviewers".

## Risks

- **An agent could merge without the approval.** That is so today: no repo requires the check. The Dev Bible and the script are the guard until the owner wants GitHub to enforce it.
- **An edited marker** can at most cause a review to be repeated or skipped. A skipped one has no approval on that commit, so the script does not merge it.
- **A pull request that never gets green CI is never reviewed.** That is intended: CI shows what is wrong.

## Decisions

- The owner decided on 2026-12-26 that the bot is a reviewer and not part of CI, and that its approval is what lets a change go forward. This replaces the planned name `ci / code review` for the check.
- A review is still repeated when the target branch moves, as today.
- Every thread still has to be resolved before a merge. The owner decided that on 2026-12-25.
- A label shows a running review instead of a comment, because a comment sends mail to everyone who watches the pull request.
