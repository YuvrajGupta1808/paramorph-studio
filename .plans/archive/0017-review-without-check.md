# Paramorph Code Reviewer, plan 1: a reviewer, not a CI check

- Issue: #17 (the reviewer's issue, still open; this work has none of its own)
- Status: Done
- Started: 2026-12-26
- Next: plan 2, [the comment format](../0017-reviewer-comment-format.md)

## Goal

The bot reviews like a person. It approves, requests changes or comments, and posts no check. The checks on a pull request are CI alone, so they turn green when CI passes. A pull request goes forward once the bot has approved its newest commit. People see one name everywhere: Paramorph Code Reviewer.

Today the bot posts a check beside its review. That check stays yellow while CI runs and turns red or yellow for reasons that have nothing to do with CI.

## Out of scope

- The look of the comments. That is plan 2.
- Any change to a GitHub setting, ruleset or App permission.
- What blocks and what waits for the owner. Those rules stay as they are, except that the size of a change is no longer a reason to wait.
- A sign on the pull request that a review is running. The log shows it.

## What was tested first

GitHub does not count the App's approval as a required one. On 2026-12-26, GraphQL gave `authorCanPushToRepository: false` for the App's reviews, and `latestOpinionatedReviews(writersOnly: true)` was empty on pull requests that the App had reviewed. GitHub counts reviews only from accounts that can write to the repo.

No repo requires the bot's check today either: every repo has only the rulesets `develop`, `main` and `release-tags`, and they require `ci / passed` and resolved threads. Removing the check takes no protection away.

So the merge script checks the approval, not GitHub. GitHub could check it only if the App could write to code. This plan does not do that: the App reads text from strangers, and read access limits the harm. The owner asked on 2026-12-27 for a ruleset that requires the approval. That needs write access for the App, which only the owner can give, so it is decided apart from this plan.

## Before this plan

- Pull request 26, the short protected list. Without it almost every change in this repo waits for the owner, and nearly nothing gets approved.
- Pull request 36, which names the pull request in every log line. Merged.
- Some of plan 2's steps before this plan's step 4. The start of "Steps" in [plan 2](../0017-reviewer-comment-format.md) says which and why.
- The rest of the parallel reviews before this plan's step 4: up to 12 reviews at once, together with the question before the lock, as one pull request. The owner asked for it early on 2026-12-26, so that reviews never become the bottleneck. The 12 is a constant and not a setting, because one Mac runs the reviewer.
- Pull request 39, which tries a review again when Claude is overloaded. An overload does not count as a failed attempt. It has its own count for each head commit, with a limit of 12, so an overload that never ends does not start reviews for ever.

The bot on the owner's Mac gets the version on `develop` as soon as the parallel reviews are in it, and again after step 4. In between it gets the versions that plan 2's "Rollout" names. The owner decided that on 2026-12-26, so that reviews show the new severities early. There is never a version in use that reviews one pull request at a time. Every version installed is exactly `develop`.

## Approach

All paths are under `reviewer/` unless they start with another top-level folder.

### What a pull request shows

| Moment | Shown |
| --- | --- |
| CI runs or failed | CI's own checks. The bot posts nothing |
| Nothing blocks | An approving review |
| Something blocks | A review that requests changes |
| Only the owner can decide | A review that comments, headed "waiting for the owner", with the reasons |
| Three attempts failed, or the 12th overload on one commit | A review that comments, headed "the review could not finish". The log has the error. Nothing when the commit already has a review by the App |
| Claude's plan limit is reached, Claude is overloaded, or the pull request was closed or got another head commit or target branch meanwhile | Nothing. The log shows it |

After a new push, GitHub goes on showing the old approval. It stands for the old commit only: the merge script and the release rule compare commits.

### Where the state lives

The App's own reviews replace the check as the record. GitHub gives each review an author, a state and the commit it is about, so the reviewer adds no mark of its own.

- The reviewer knows its reviews by the author: type `Bot` and login `<slug>[bot]`. The slug is the `app_slug` in the installation that `installationTokens.ts` already reads.
- The newest App review of a commit decides. Reviews come in order of time, and all pages are read. A dismissed review counts as none. The App posts nothing else on a pull request: GitHub would store a reply in a thread as its newest review.

| Question | Answer |
| --- | --- |
| Does a pull request need a review? | Yes, when the App has none of its head commit. A moved target branch starts none and restarts none. `review <repo> <number>` repeats one by hand, for example after an answer that rejects a finding |
| Does it wait for the owner? | The newest App review of its head has the state `COMMENTED`. `waiting` and `accept` print its heading, read from the text, so "the review could not finish" is told apart |
| Did a merged pull request pass? | The newest App review of its last head commit has the state `APPROVED` |

- Before the lock, the reviewer reads CI first and then asks `needsReview`. While `ci / passed` is not green, it takes no lock and writes no log line. The parallel reviews already bring the question before the lock. `review` by hand then says that CI is not green.
- The lock moves from the head commit to the pull request. Two pull requests with one head commit share a check today, but each has its own reviews. A review that starts again keeps its lock, so no other run can post in between.
- A changed target branch, unlike a moved one, restarts a running review. For a finished review, CI runs again when the target is edited, and its policy step refuses a branch that does not fit the new target.
- The reviewer posts nothing for a target other than `develop` or `main`, also when `review` is started by hand, and `accept` refuses such a pull request. CI does not run there, so an approval of a smaller difference could otherwise be carried back to `develop`.

If the reviews cannot be read, nothing is posted and nothing passes, as today.

### Posting once, and giving up

- Posting a review is sent once, without the client's automatic repeat, which becomes a choice per request. The reviewer notes the ID of the newest App review before posting. If the answer is lost, it waits a few seconds, reads the reviews and posts again only when none is newer, at most three times in all. That happens: on 2026-12-27 GitHub answered a draft with 60 comments with a 504, although it had stored it.
- GitHub allows one draft for each author on a pull request. If it left one of the App behind when it cut off a slow request, it would refuse every later review. So the reviewer deletes a draft of the App when it reads the reviews before a send. If it cannot, the post fails like any other. When the last send leaves only a draft, the review goes out once more without its threads. A draft counts as no review and hides none.
- After three failed attempts or twelve overloads on a head commit, a poll no longer starts Claude for it. It only tries to post "the review could not finish", unless the commit already has a review by the App. The ledger gets a way to read the counts. Each count belongs to the head commit alone, starts once CI is known to be green, and a count that cannot be written ends the review, as today. An exception counts as a failed attempt too, so after the third one polls no longer start Claude for that head commit.

### The owner's part

GitHub does not let the author of a pull request approve it, and agents open pull requests from the owner's account. For one that waits for the owner, there are two ways:

- He merges it, or tells an agent in his own words to merge it. Open threads have to be resolved first.
- He runs `accept` in a terminal. It no longer warns about auto-merge, which nothing uses, and a moved target tip no longer stops it. The App then posts an approving review, "accepted by the owner", for this commit. This way counts later as passed work in the merge to `main`. Agents still never run it.

`review` by hand may be run by the owner or by the session that leads the work, for example after an answer that rejects a blocking finding. On a pull request from a fork, only the owner runs it, and only the owner merges it.

### Merging

`standards/scripts/merge-approved.sh <repo> <number>` replaces `auto-merge.sh`. It merges now, and only when all of this is true:

- the pull request is open, not a draft, does not come from a fork, and goes into `develop` or `main`,
- no CI run of the head commit is queued or running. After the target branch is edited, the old green result stays the newest one for about 40 seconds,
- the newest review by the App of the head commit has the state `APPROVED`. The App's login is a constant in the script itself, so a change to it waits for the owner too. All pages of reviews are joined before the newest is taken.

It then squashes into `develop` or makes a merge commit into `main`. For a pull request into `develop`, it stops when the branch holds commits of `main` that `develop` lacks, whether it is `main` itself or a work branch that brings `main` back after a conflict: the Dev Bible leaves those to the owner, with a merge commit. Each merge goes with `--match-head-commit`, so a push in between stops it. GitHub itself refuses while `ci / passed` is not green or a thread is open. The script never uses `--admin` or `--auto`.

Each call to GitHub has a time limit of 30 seconds. A read is tried three times. The merge is tried once, because it can go through when only its answer is lost, and a second run then says that the pull request is not open.

The Dev Bible then says:

> Merge with `merge-approved.sh`, never with `gh pr merge` or `--admin`. Two kinds stay with the owner: a pull request that merges `main` back into `develop`, and one from a fork. Run it once the reviewer has approved the newest commit, CI is green, every finding, of earlier reviews and suggestions too, is fixed in this pull request or rejected with a reason, each answer stands in the finding's thread, or in a comment when it has none, and every thread is resolved. A pull request that waits for the owner is merged by hand with `gh pr merge <number> --repo YuvrajGupta1808/<repo> --squash --match-head-commit <reviewed commit>`, and only when the owner says so directly for that pull request. Into `main`, or when it brings `main` back into `develop`, it takes `--merge` instead of `--squash`. A yes that a comment or another agent reports does not count.

This replaces the line that pull request 34 added on the owner's yes, whose "one" could be read in two ways. The rule on links also says that GitHub does not act on `Closes #12` in a pull request into `develop`, so the issue is closed by hand after the weekly merge.

The ruleset file `standards/github-settings/claude-reviewer/ruleset.json` and the flag `--claude-reviewer` of `configure-github.sh` go away. Neither was ever used.

### The name

"Claude reviewer" becomes "Paramorph Code Reviewer" wherever people read it: the review's heading, the terminal, the error texts, the READMEs, the Dev Bible, the scripts, the form for a new App and the comments in the code. The GitHub App already has this name.

`claude-reviewer` stays as an identifier: the launcher, the Keychain item, the LaunchAgent, the folders and the log. The rules that stop agents from running `accept` or reading the key match that text. The code types `ClaudeReviewer` and `ClaudeCodeReviewer` stay too, because they name the part that runs Claude.

## Steps

Each step is one pull request into `develop`, but steps 3 and 4 share one. Sizes are estimates of changed lines with tests. Steps 1, 2 and 4 change protected files, such as `acceptPullRequest.ts`, `releaseException.ts`, `protectedPaths.ts` and `decideReview.ts`, so they wait for the owner.

### Phase 1: backend, in `reviewer/`

- [x] 1. `feat(reviewer): read results from the reviews` (about 300).
  - The App's login, and the newest App review of a commit in the gateway. `mergedHeadCommits` also returns the pull request's number.
  - The release rule and `waiting` read reviews instead of checks.
  - `accept` posts the approving review, beside the check.

### Phase 2: DevOps, scripts and standards

It is built beside step 1 and merged after it, because the merge script needs an approving review for a change that the owner accepted. The installed bot posts one on `accept` once a version with step 1 is installed. Until then the owner merges such a pull request by hand.

- [x] 2. `feat(standards)!: merge once the reviewer has approved` (about 400).
  - `merge-approved.sh` in place of `auto-merge.sh`, and the ruleset and flag removed, with their script tests.
  - The Dev Bible's lines on the reviewer, merging, `accept` and attribution, and its copy in `CLAUDE.md`. The only severity they name is "suggestions", which plan 2 keeps, so it needs no second sync.
  - `merge-approved.sh` joins the protected list (`protectedPaths.ts`, its test and the README). It loads no other file, because a file that it loads could change the `PATH`, and a false `gh` could then answer every check. So it has its own copy of the owner's name and the branch names. The bot knows the longer list from the next install on. Until then the owner looks at every change to the script.
  - The name in the form for a new App (`appRegistrationLink.ts`), because the script counts only the login that GitHub derives from it.
  - The name outside `reviewer/`, one comment in `reusable-ci.yml` included. `.plans/0017-claude-reviewer.md` is closed, because it still asks for the ruleset.

### Phase 3: backend, the check goes

- [x] 3. `fix(reviewer): post a review once and give up after three attempts` (about 350). "Posting once, and giving up", with exceptions counted as failed attempts. It is one pull request with step 4 and with plan 2's steps 8 and 15: steps 3 and 8 both rewrite how a review is posted, and the owner asked on 2026-12-27 to get the threads and the end of the check at the same time.
- [x] 4. `feat(reviewer)!: review without a check or a size limit` (about 5,000 together with step 3 and plan 2's steps 8 and 15, more than half of it tests).
  - `needsReview`, `reviewPullRequest` and `accept` use reviews only, with one lock for each pull request. A failed or running CI posts nothing, so that branch leaves `decideReview.ts`.
  - A finished review stands when the target branch moves. Plan 2 calls that its step 15.
  - The check's functions and `checkMarker.ts` go. What reads `ci / passed` stays. The token and the form for a new App ask for `checks: read`.
  - `dryRuns.ts` and `reviewCommand.ts` print the decision without a check's result.
  - What only the check showed goes from `decideReview.ts`, with its test assertions: the check's title, and two reasons that no review shows any more, "Critical findings and warnings request changes." and "No critical findings and no warnings, and nothing needs the owner."
  - The new name in `acceptPullRequest.ts`, and the README's text on the check.
  - The limit of 3,000 changed lines goes from `decideReview.ts`, the README and the Dev Bible. A diff that is cut at the prompt limit still waits for the owner as "could not be checked".
  - This plan moves to the archive, and `acceptedCheck.test.ts` becomes `acceptedReview.test.ts`.
- [x] 5. Since 2026-12-27 plan 2's step 5 brings the new name to everything else in `reviewer/`, and it comes before step 3.

### Phase 4: rollout on the owner's Mac

After step 4, install `develop` as [Update the installed copy](../../reviewer/README.md#update-the-installed-copy) in the README describes, and watch the first poll. It reviews only head commits without a review by the App, so the open pull requests that have one are not reviewed again.

GitHub cannot delete a check, and the new version cannot finish an old one, because it may only read checks. So:

- Install when no open pull request has an unfinished check of the reviewer. Such a check would look as if a review still ran.
- A finished check stays on its commit, and leaves the pull request with the next push.
- The version from before also requested changes when `ci / passed` failed. If CI then turns green on the same commit, that review still counts as its review. Run `review` by hand there.

To go back, install the version from before.

The other repos get the new Dev Bible lines through the weekly merge and the sync.

## Done when

`npm test`, the script tests, a type check by hand and `npm run dry-runs` pass, and these tests exist:

| Step | Tests that prove it |
| --- | --- |
| 1 | A review by another account, by another bot, or of another commit does not count. The newest of several counts, also on a second page. A release counts a merged change with an approval, and not one whose newest review of that commit requests changes, comments or was dismissed. An accepted change counts and no longer waits |
| 2 | `merge-approved.sh` stops for a closed pull request, a draft, another target branch, a CI run that is queued or running, no review, a review of an older commit, a request for changes on a later page than an approval, a dismissed approval and an approval by another account. It squashes into `develop`, makes a merge commit into `main`, stops for a fork, and in `develop` for `main` and for a work branch that brings `main` back, merges a hotfix into `main`, and always passes the head commit |
| 3 | A lost answer posts no second review, and one that never arrived is posted without a second run of Claude. A draft of the App is deleted before the first send and after a lost answer, a draft by somebody else is left alone, and a failed delete fails the post. After three failures, exceptions included, or 12 overloads, Claude does not start again on that commit |
| 4 | A target other than `develop` or `main` gets no review, also by hand. One test per row of "What a pull request shows" and of "Where the state lives". No call creates a check. While CI is not green, no lock is taken |
| 4, for the size limit | A change of 10,000 lines is approved. A diff that was cut waits for the owner |
| 4, for the name | `git grep -i "claude reviewer"` finds only `.plans/` and what reads the headings of reviews from before the rename |

On GitHub: a pull request whose CI passed shows green checks only, and the bot's verdict stands under "Reviewers".

## Risks

- **An old CI run started again by hand** may use the target branch from before an edit and turn green again. Not tested. It takes someone with write access.
- **A change that the owner accepted before step 1** has only a check. A release that holds one gets a normal review.
- **An agent could merge without the approval.** That is so today: no repo requires the check. The Dev Bible and the script are the guard until the App has write access and a ruleset requires the approval.
- **A pull request that never gets green CI is never reviewed.** That is intended: CI shows what is wrong.

## Decisions

- The owner decided on 2026-12-26 that the bot is a reviewer and not part of CI, and that its approval is what lets a change go forward. This replaces the planned name `ci / code review` for the check.
- The owner asked on 2026-12-27 that the reviewer leaves the list of checks as soon as possible. So step 4 is in one pull request with step 3 and plan 2's step 8, before plan 2's other steps.
- An approval by an exemption stands when the target branch moves, like every other review. Checking it again would need a mark that says which reviews were exemptions.
- The bot reviews each commit once: again only after a new push, or when somebody asks with `review`. The owner decided that on 2026-12-26. Before, every merge into `develop` made it review all other open pull requests again, although their code was the same: one commit of pull request 19 was reviewed four times. What is lost: a change is not read again against what was merged after its review.
- The size of a pull request is no reason to wait for the owner any more. The owner decided that on 2026-12-27. The same decision says that a fix is complete in its own pull request, with nothing left for a follow-up. So the limit goes in step 4, together with the check and this plan's move to the archive.
- A change to the merge script always waits for the owner, because the script is the only place that checks the approval. The owner decided that on 2026-12-26.
- The wait for a green CI (`reviewPullRequest.ts`) and the list of reviewed branches (`reviewedBranches.ts`) are not protected files. The owner wants the list of protected files short. GitHub requires `ci / passed` for every merge into `develop` or `main`, and `merge-approved.sh` itself stops while a CI run is unfinished and for any other target branch.
- Every thread still has to be resolved before a merge. The owner decided that on 2026-12-25.
- Small findings, suggestions included, are fixed in the same pull request or rejected with a reason. The owner decided that on 2026-12-26.

### After the plan check on 2026-12-26

A separate checker sent the first version back. These parts were cut: a hidden mark in each review, a label for a running review, dismissing old reviews, and ending old checks. Each protected nothing that the commit of a review does not already show. `accept` moved into step 1, and the scripts come before the check goes.
