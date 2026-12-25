# Set up paramorph-checker and paramorph-infra

- Issue: none yet. When one is opened, this file is renamed after it.
- Status: Active
- Started: 2026-12-25

## Goal

`paramorph-checker` and `paramorph-infra` have the same basic structure as the other Paramorph repos: the shared files, the CI pipeline, the GitHub settings, Claude reviewer, a folder in paramorph-studio and a row in its README.

## Out of scope

- Product code, a .NET solution, Terraform files, and any CI job for Terraform.
- Longer READMEs. Both new repos keep a one-line README, like `core` and `server`.
- Requiring the "Claude reviewer" check and allowing auto-merge. No repo has that ruleset yet, so it is turned on for every repo at once with `configure-github.sh --claude-reviewer`.
- Syncing the newer Dev Bible into the six repos that are already linked. That is a step of `0017-claude-reviewer.md`.

## What exists

- Both repos are public, have equal `main` and `develop` branches, and hold only a one-line README and an AGPL-3.0 `LICENSE`.
- Neither has rulesets. Dependabot alerts and the dependency graph are off, and rebase merges are still allowed.
- The scripts read the repos from `.gitmodules`. Once an entry is there, the sync, the GitHub settings, the archive clearing and the nightly drift check cover the repo without a code change.
- Claude reviewer has its own list of repos and ignores any repo that is not on it.

## Every place that lists the repos

| Place | Change | Step |
| --- | --- | --- |
| `reviewer/models/paramorphRepositories.ts` | Two entries. Two comments stop saying "seven" | 1 |
| `reviewer/tests/unit/models/paramorphRepositories.test.ts` | Expects the nine names instead of a count of 7 | 1 |
| `reviewer/services/install/setupReviewer.ts`, `reviewer/README.md` (two lines), `README.md` ("Claude reviewer") | "seven" becomes "every" | 1 |
| `.gitmodules` and the two submodule pins | Two entries and two pins | 5 |
| `README.md`, the "Repositories" table | Two rows. The `core` row stops listing the proof check, which the PRD gives to the checker | 5 |
| "Adding a repo" (`README.md`, moved to `standards/README.md` by pull request 20) | The steps this setup showed to be missing | 6 |

These need no change:

- `scripts/`, `nightly.yml` and the rulesets: they name no repo.
- `standards/config.sh`: it lists forks only, and neither new repo is one.
- `standards/ci-variables/`: the pipeline's defaults fit both repos.
- `0017-claude-reviewer.md`: it describes that feature when seven repos existed.

## Approach

Claude reviewer learns about the two repos first, so it reviews their first pull requests. The shared files come next, then `CLAUDE.md`, then the first merge into `main`. The link in paramorph-studio comes after that, because a submodule pin points at a `main` commit and the nightly drift check on `develop` fails for a linked repo without the shared files.

The scripts need the `.gitmodules` entries before that link is merged. The branch of step 5 is therefore created first, from `develop` and only locally, and steps 2 to 4 run the scripts from it.

The sync writes 13 files, 524 lines, into each new repo. That is over the limit of about 400 lines per pull request, so it is split into the 12 shared files (280 lines) and `CLAUDE.md` (244 lines).

Claude reviewer treats the two parts differently:

- The 12 shared files are exact copies of the standards on paramorph-studio's `main`, so that pull request passes.
- A new `CLAUDE.md` waits for the owner. The reviewer accepts it as a copy only when the target branch already has one.

## Steps

Each step below is one pull request, or one per new repo where it says so. Line counts for steps 2 and 3 are measured, the others are estimates.

- [ ] Step 1, paramorph-studio, `chore/reviewer-new-repos` (about 30 lines): Claude reviewer covers both repos
- [ ] Owner step A: install the App on both repos and update the installed reviewer
- [ ] Owner step B: apply the GitHub settings to both repos
- [ ] Step 2, one in each new repo, `chore/shared-files` (280 lines): the 12 shared files
- [ ] Step 3, one in each new repo, `chore/dev-bible` (244 lines): `CLAUDE.md`
- [ ] Step 4, one in each new repo, `develop` into `main`: `chore(release): weekly sync`. It repeats the 524 lines of steps 2 and 3 and adds nothing
- [ ] Step 5, paramorph-studio, `chore/link-new-repos` (about 40 lines): `.gitmodules`, the two pins, the README rows, and a test that compares the reviewer's list with `.gitmodules`
- [ ] Step 6, paramorph-studio, `docs/adding-a-repo` (about 20 lines): "Adding a repo" gains the App, the reviewer's list, the owner's accept of the first `CLAUDE.md` and the order above. It also moves this plan to the archive

The steps run in this order. Steps 2 to 4 run in both new repos at the same time.

### What waits for pull request 20

Only step 6 waits, because pull request 20 moves "Adding a repo" into `standards/README.md`.

- Step 1 does not wait. In a trial, its wording edits merged cleanly with pull request 20's own commit.
- Steps 2 and 3 do not wait. The pipeline runs its scripts from paramorph-studio's `main`, where the workflow and the scripts always match.
- Pull request 20 changes three lines of the Dev Bible. If it merges after step 3, both new repos join the next Dev Bible sync with the others.
- Once it merges, the commands below start with `standards/scripts/` instead of `scripts/`.

## Steps only the owner can take or approve

| When | What | Why it is the owner's |
| --- | --- | --- |
| After step 1 merges | A1. On the App's GitHub page, add `paramorph-checker` and `paramorph-infra` to the repos it can reach | It gives an app access |
| After A1 | A2. From `reviewer/` on an up-to-date `develop`, run `PARAMORPH_REVIEWER_APP_ID=<App ID> /opt/homebrew/opt/node@24/bin/node main.ts setup` | Only setup updates the installed copy, and it can ask questions |
| Before step 2 | B. Approve or run `bash scripts/configure-github.sh checker infra` from the branch of step 5 | It changes GitHub settings. Dependency review fails until it has run |
| Steps 1, 3, 5 and 6 | Accept the "Claude reviewer" check | They change protected files or submodule pins |
| Every step | Merge once the checks pass | Auto-merge is off in every repo |

## Done when

### Step 1

- `bash scripts/tests/run.sh` passes on Node 24. The reviewer's list equals nine expected names, `app` is the only fork, and `findRepository` finds `checker` and `infra`.
- `git grep -wi seven -- README.md reviewer/` finds nothing.
- After A2, setup prints "installed" for both new repos.

### Owner step B

- For both repos, the GitHub API lists the rulesets `develop`, `main` and `release-tags`, all active, and reports rebase merges off, branches deleted after merge, Dependabot alerts on and a read-only workflow token.
- A second run changes nothing and succeeds.

### Steps 2 to 4

- From the branch of step 5, `bash scripts/sync-standards.sh --check` reports exactly one file for each new repo after step 2, `CLAUDE.md`, and none after step 3. It may still report the other repos.
- On each pull request, `ci / passed` succeeds, with `policy` and `dependency review` run and `dotnet`, `node` and `scripts` skipped.
- Claude reviewer passes step 2 as an exact copy, leaves step 3 waiting for the owner, and passes step 4 because every commit in it already passed.
- After step 4, a nightly run started by hand succeeds on `main` and `develop`, and the release workflow publishes no version, because the commits are all `chore`.

### Steps 5 and 6

- `bash scripts/tests/run.sh` passes. The new test fails when an entry is removed from either the reviewer's list or `.gitmodules`.
- `git clone --recurse-submodules` of the branch checks out eight submodules, and each new pin is the tip of that repo's `main`.
- After step 5 merges, the nightly drift job on `develop` reports no file in `checker` or `infra`.
- Every command and path in the new "Adding a repo" text has been run or opened.

## Known limits

- The shared `.gitignore` has no Terraform entries. Terraform state can hold secrets, so `standards/sync-to-non-forks/.gitignore` needs them before the first Terraform file enters `infra`.
- GitHub turns on CodeQL only for a repo with code it supports. `configure-github.sh` reports that and carries on, and has to run again once each repo has code.
- Whether the App reaches paramorph-studio is not confirmed. The reviewer's log shows a review in `app` only. A2 prints the answer for every repo.

## Decisions

- The reviewer's list changes before the repos are linked. The other order would leave the first pull requests in both repos without a review.
- The comments and documents say "every repo" instead of "nine", so the next new repo does not make them wrong.
- The test against `.gitmodules` arrives in step 5, because the two lists differ until then.
- `CLAUDE.md` is written from `develop`'s Dev Bible, not `main`'s. The drift check compares with `develop`, and this pull request waits for the owner either way.
