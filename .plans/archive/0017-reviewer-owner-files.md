# Paramorph Code Reviewer: fewer files that wait for the owner

- Issue: #17 (the reviewer's issue, still open; this work has none of its own)
- Status: Done
- Started: 2026-12-25

## Goal

The reviewer decides on every changed file by itself, except its own approval rules, the GitHub Actions workflows and the license files. Of all files, only those make a pull request wait for the owner.

Today a change to anything in `.github/`, `reviewer/`, `scripts/` or `standards/`, to an agent file such as `CLAUDE.md`, or to `.gitmodules` or `.mcp.json` waits for the owner, even when the review found nothing. So every improvement of the reviewer waits.

## Out of scope

- The two other reasons to wait: more than 3,000 changed lines, and anything the reviewer could not judge. The owner's decision was about files. A submodule pin is never judged, so it still waits. Most reviews in this repo list something they could not judge, so this change alone does not end the waiting.
- What a review reads and which findings block a merge.
- The two exemptions: an exact copy of the standards, and the weekly merge of work that passed.

## Approach

`reviewer/services/review/protectedPaths.ts` keeps its one function, `isProtectedPath`, and gets a shorter list:

| Protected | Match | Why |
| --- | --- | --- |
| Approval rules | `assessChange.ts`, `decideReview.ts`, `protectedPaths.ts`, `releaseException.ts` and `standardsCopy.ts` in `reviewer/services/review/` | These five decide whether a review passes, waits or is skipped. `assessChange.ts` is one of them because it hands the protected files, the size and the parts not judged to the decision |
| Workflows | `.github/workflows/` and `.github/actions/`, at any depth | At any depth, because `standards/sync-to-all-repos/` and `standards/sync-to-non-forks/` hold the workflows of every other repo. Their copies there pass without a review |
| Licenses | `LICENSE`, `LICENCE` and `COPYING` with any ending, at any depth | As today |

The match still ignores case. A deleted or renamed file still shows under its old path, because the change is read with renames off.

The prompt, the runner and the code that posts results leave the list. A review reads changes to them like any other code. This is the risk the owner accepted: a wrong approval there could weaken the reviewer itself.

## Steps

- [x] 1. `feat(reviewer): leave only approval rules, workflows and licenses to the owner` (about 90). The list and its comments, the tests below and the "Protected" line in `reviewer/README.md`. In `reviewPullRequest.test.ts` three tests use a path that is no longer protected: line 101 gets `decideReview.ts`, line 215 a workflow and line 189 a `LICENSE`. It moves this plan to the archive.

It takes effect after the reviewer's `setup` runs again from `develop`. The pull request itself still waits for the owner, because it changes `protectedPaths.ts`. It comes after pull request 23 and before 20, which adds two `standards/scripts/` paths to the test of protected files and has to drop them.

## Done when

`npm test` in `reviewer/` passes, with these tests:

- Every file and folder in the table is protected, in any case, also in both sync folders.
- These are not: `reviewer/main.ts`, `reviewer/services/claude/reviewPrompt.ts`, `scripts/tests/run.sh`, `standards/dev-bible.md`, `CLAUDE.md`, `AGENTS.md`, `.claude/settings.json`, `.mcp.json`, `.gitmodules`, `.github/dependabot.yml`, and a file named `decideReview.ts` in another folder.
- A protected file that is moved still counts under its old path. The test at `jobWorkspace.test.ts:86` gets a moved file, because without `--no-renames` no other test fails.
- Each of the five named files exists, so a rename cannot drop one from the list unnoticed.
- A review without findings approves a change to `standards/dev-bible.md`, and waits for the owner on a change to `decideReview.ts`.

## Decisions

- Five files by name, not the whole `reviewer/services/review/` folder. The folder also holds `reviewPullRequest.ts`, which posts the result, and `pollRepositories.ts`, which picks what is reviewed again. Neither decides whether a review passes, so the reviewer reviews them itself.
- Agent files such as `CLAUDE.md` are no longer protected. The review still treats every line of them as data, and the rules it applies come from the target branch. Once merged, a changed Dev Bible rules every later review.
