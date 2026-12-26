# Fewer files that wait for the owner

- Issue: #17 (the reviewer's issue, still open; this work has none of its own)
- Status: Done
- Started: 2026-12-25

## Goal

The reviewer decides on every changed file by itself, except its own approval rules, the GitHub Actions workflows with two scripts that they run, and the license files. Of all files, only those make a pull request wait for the owner.

Today a change to anything in `.github/`, `reviewer/`, `scripts/` or `standards/`, to an agent file such as `CLAUDE.md`, or to `.gitmodules` or `.mcp.json` waits for the owner, even when the review found nothing. So every improvement of the reviewer waits.

## Out of scope

- The two other reasons to wait: more than 3,000 changed lines, and anything the reviewer could not judge. The owner's decision was about files. A submodule pin is never judged, so it still waits. Most reviews in this repo list something they could not judge, so this change alone does not end the waiting.
- What a review reads and which findings block a merge.
- The two exemptions: an exact copy of the standards, and the weekly merge of work that passed.

## Approach

`reviewer/services/review/protectedPaths.ts` keeps its one function, `isProtectedPath`, and gets a shorter list:

| Protected | Match | Why |
| --- | --- | --- |
| Approval rules | `acceptPullRequest.ts`, `assessChange.ts`, `decideReview.ts`, `protectedPaths.ts`, `releaseException.ts` and `standardsCopy.ts` in `reviewer/services/review/` | `acceptPullRequest.ts` is the owner's approval by hand. The other five decide whether a review passes, waits or is skipped. `assessChange.ts` is one of them because it hands the protected files, the size and the parts not judged to the decision |
| Scripts of the workflows | `scripts/check-pr-policy.sh` and `scripts/next-version.sh`, at the root only | `next-version.sh` runs in the release job, which may write to the repo. `check-pr-policy.sh` is part of `ci / passed`. Every repo runs `check-pr-policy.sh` from the `main` branch of paramorph-studio, and every repo except the `app` fork runs `next-version.sh` from there, so a file with the same name elsewhere does not count |
| Workflows | `.github/workflows/` and `.github/actions/`, at any depth | At any depth, because `standards/sync-to-all-repos/` and `standards/sync-to-non-forks/` hold the workflows of every other repo. Their copies there pass without a review |
| Licenses | `LICENSE`, `LICENCE` and `COPYING` with any ending, at any depth | As today |

The match still ignores case. A deleted or renamed file still shows under its old path, because the change is read with renames off.

The prompt, the runner, the code that posts results and the code that reads and signs with the App's private key (`keychain.ts`, `installationTokens.ts` and `appJsonWebToken.ts`) leave the list. A change that leaks the key would be worse than one wrong approval, because the key can pass any pull request. Such a change needs a review that misses it and a `setup` run that installs it. A review reads changes to them like any other code. This is the risk the owner accepted: a wrong approval there could weaken the reviewer itself.

## Steps

- [x] 1. `feat(reviewer): leave only approval rules, workflows and licenses to the owner` (about 200, most of it tests and this plan). The list and its comments, the tests below and the "Protected" line in `reviewer/README.md`. Tests in `decideReview.test.ts`, `reviewPullRequest.test.ts` and `reviewReport.test.ts` that use a path that is no longer protected get one that still is. It moves this plan to the archive.

It takes effect after the reviewer's `setup` runs again from `develop`. The pull request itself still waits for the owner, because it changes `protectedPaths.ts`. It comes after pull request 23 and before 20, which adds two `standards/scripts/` paths to the test of protected files and has to drop them.

## Done when

`npm test` in `reviewer/` passes, with these tests:

- Every file and folder in the table is protected, in any case, also in both sync folders.
- These are not: `reviewer/main.ts`, `reviewPrompt.ts`, `githubReviewGateway.ts` and `pollRepositories.ts` in the reviewer's folders, `scripts/sync-standards.sh`, `scripts/tests/run.sh`, `tools/scripts/next-version.sh`, `standards/dev-bible.md`, `CLAUDE.md`, `AGENTS.md`, `.claude/settings.json`, `.mcp.json`, `.gitmodules`, `.github/dependabot.yml`, and a file named `decideReview.ts` in another folder.
- A protected file that is moved still counts under its old path. The repo of `jobWorkspace.test.ts` gets a moved workflow file, and the tests "a protected file that is moved away still counts under its old path" and "the change lists every file with its status, and marks binary files" fail without `--no-renames`.
- Each of the eight named files exists, so a rename cannot drop one from the list unnoticed.
- A review without findings approves a change to `standards/dev-bible.md`, and waits for the owner on a change to `decideReview.ts`.

## Decisions

- Files by name, not the whole `reviewer/services/review/` or `scripts/` folder, so the reviewer reviews the rest itself. The owner added `acceptPullRequest.ts` and the two scripts after the first review of this change.
- `pollRepositories.ts` stays off the list. Its rule on forks only decides what is polled: a fork that is not polled gets no check, so it gets no pass from a poll. The file also decides when a head is reviewed again. A mistake there can leave an earlier pass in place after the target branch has moved, but a new pass still comes only from a review.
- `githubReviewGateway.ts` and `reviewPullRequest.ts` stay off the list. They post the results, and the gateway also reads what the rules decide on, such as the result of CI. This is the risk the owner accepted.
- Agent files such as `CLAUDE.md`, `.claude/` and `.mcp.json` leave the list by the owner's decision of 2026-12-25: only approval rules, workflows and licenses wait. The review still treats every line of them as data, and the rules it applies come from the target branch. Once merged, a changed `CLAUDE.md` rules every later review, and `.claude/` and `.mcp.json` set the permissions and tools of the agents that work in the repo.
- `scripts/tests/run.sh` stays off the list, although it is part of `ci / passed` in this repo: the owner chose a short list, and a test run approves nothing by itself.
- The files for GitHub's settings stay off the list: `standards/github-settings/`, `scripts/configure-github.sh`, which applies them, and `scripts/auto-merge.sh`. A merge of them changes nothing on GitHub until someone runs a script. No repo has the rule that `auto-merge.sh` asks for, so today that script stops every time. The risk that is left is a wrong setting, or a wrong merge once that rule exists, that one review misses.
- `jobWorkspace.ts` and `terminal.ts` stay off the list as helpers of listed files. A mistake in the first could hide a changed path from the list, and one in the second could let a program accept a pull request. A review is the only look at such a change.
- One review can now pass a change to the Dev Bible, and the change then reaches every repo: the weekly merge into `main` is exempt, and so is the exact copy that the sync makes. The owner accepted this risk with the short list.
