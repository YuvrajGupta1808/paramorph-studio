# Set up paramorph-checker and paramorph-infra

- Issue: none. The owner asked for no new issues. Step 1 is part of #17, the reviewer's issue.
- Status: Active
- Started: 2026-12-25

## Goal

`paramorph-checker` and `paramorph-infra` have the same basic structure as the other Paramorph repos: the shared files, the CI pipeline, the GitHub settings, Claude reviewer, a folder in paramorph-studio and a row in its README.

## Out of scope

- Product code, a .NET solution, Terraform files, and any CI job for Terraform.
- Longer READMEs. Both new repos keep a one-line README, like `core` and `server`.
- Requiring the "Claude reviewer" check and allowing auto-merge. No repo has that ruleset yet.
- Changing the settings of the seven linked repos, or syncing the newer Dev Bible into them.
- The PRD's split of work between `core` and the checker. The `core` row of the README stays as it is.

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
| `README.md`, the "Repositories" table | The two rows under step 5 | 5 |
| "Adding a repo" (`README.md`, moved to `standards/README.md` by pull request 20) | The steps this setup showed to be missing | 6 |

These need no change:

- `scripts/`, `nightly.yml` and the rulesets: they name no repo.
- `standards/config.sh`: it lists forks only, and neither new repo is one.
- `standards/ci-variables/`: the pipeline's defaults fit both repos.
- `0017-claude-reviewer.md`: it describes that feature when seven repos existed.

## Approach

Claude reviewer learns about the two repos first, so it reviews their first pull requests. The shared files come next, then the first merge into `main`, then `CLAUDE.md`. The link in paramorph-studio comes last, because a submodule pin points at a `main` commit and the nightly drift check on `develop` fails for a linked repo without the shared files.

The first merge into `main` comes before `CLAUDE.md`. The reviewer passes a `develop` to `main` pull request only when every commit in it came from a pull request that passed, and the first `CLAUDE.md` cannot pass by itself.

The scripts need `.gitmodules` entries before the link is merged. They run from temporary checkouts that carry the two entries and are never pushed.

### What the owner's approval covers

The owner approved merging when CI is green, the newest review is of that exact commit, and no blocking finding is left. A review that waits only because of protected files or size counts as approved. A review that says something could not be judged does not:

- a target branch without `CLAUDE.md`: step 4,
- a submodule pin: step 5.

Those pull requests are opened, reviewed and left for the owner. Nobody runs the reviewer's `accept` command, and the reviewer's rules are not changed to get past this.

## Steps

- [ ] Step 1, paramorph-studio, `chore/reviewer-new-repos` (about 30 lines): Claude reviewer covers both repos
- [ ] Setup A: update the installed reviewer
- [ ] Setup B: apply the GitHub settings to both repos
- [ ] Step 2, one in each new repo, `chore/shared-files` (254 lines): 11 shared files
- [ ] Step 3, one in each new repo, `develop` into `main`, titled `chore(release): weekly sync`. It holds only step 2's commit
- [ ] Setup B again, which turns on CodeQL now that `main` has workflow files
- [ ] Step 4, one in each new repo, `chore/dev-bible` (about 244 lines): `CLAUDE.md`. Waits for the owner
- [ ] Step 5, paramorph-studio, `chore/link-new-repos` (about 40 lines): `.gitmodules`, two pins, two README rows, and the reviewer's list test changed to compare both ways with `.gitmodules`. Waits for step 4 and for the owner
- [ ] Step 6, paramorph-studio, `docs/adding-a-repo` (about 20 lines): "Adding a repo" gains the App, the reviewer's list and setup, and the order above. Waits for pull request 20. It also says that the pull request with the submodule entry lands only after the sync, because the nightly drift check fails until then. Pull request 22 already added the steps for the reviewer to `README.md`. When pull request 20 moves that section to `standards/README.md`, it has to carry them along.

The steps run in this order. Steps 2 to 4 run in both new repos at the same time.

### Setup A

- Run it after step 1 merges and before any code of the new comment format merges, because it installs whatever is on `develop`.
- Run it only while no review is running. Setup reloads the background job, which would stop a review.
- From `reviewer/` on an up-to-date `develop`:

  ```bash
  echo n | PARAMORPH_REVIEWER_APP_ID=6396818 /opt/homebrew/opt/node@24/bin/node main.ts setup
  ```

- The `n` answers setup's last question, whether to add deny rules to `~/.claude/settings.json`. That file is not changed here.
- Setup prints which repos the App reaches. When it prints `not reachable` for a new repo, the owner adds that repo on the App's page, and no pull request is merged there until then.

### Setup B

- Use the scripts and settings of paramorph-studio's `main`, because they are what the seven repos have today. The newer files on `develop` also tie `ci / passed` to GitHub Actions, and no repo has that yet.
- In a detached checkout of `origin/main`, add the two entries to `.gitmodules`, then run `bash scripts/configure-github.sh checker infra`. Never run it without the two names: it would then change every repo.

### Step 2

- It copies every shared file except `.coderabbit.yaml` and `CLAUDE.md`. Pull request 21 removes `.coderabbit.yaml` from the standards, so copying it would only lead to a pull request that deletes it.
- All 11 files are exact copies of the standards on `main`, so the reviewer passes them without Claude.

### Step 5

The new rows of the README table:

| Folder | Repo | Role |
| --- | --- | --- |
| `checker` | paramorph-checker, linked | The part checker: compares two STEP files and writes a receipt |
| `infra` | paramorph-infra, linked | The Google Cloud setup, written as code |

The test goes in `reviewer/tests/unit/models/paramorphRepositories.test.ts`, which pull requests 20 and 21 do not touch.

### If pull request 20 or 21 merges halfway

- Steps 1 to 3 do not change. The pipeline runs its scripts from paramorph-studio's `main`.
- Step 4: write `CLAUDE.md` again, because pull request 20 changes three lines of the Dev Bible.
- Step 5: rebase and use the new `standards/scripts/` path.

## Done when

### Step 1 and setup A

- `bash scripts/tests/run.sh` passes on Node 24. The reviewer's list equals nine expected names, `app` is the only fork, and `findRepository` finds `checker` and `infra`.
- `git grep -wi seven -- README.md reviewer/` finds nothing.
- Setup exits 0 and prints `paramorph-checker: installed`, `paramorph-infra: installed` and "Setup finished.". The log then gets a new "polled every repo" line.

### Setup B

- The rulesets `develop`, `main` and `release-tags` of both repos equal `core`'s in full, apart from IDs and dates.
- Both repos have the same merge settings, workflow permissions, Dependabot alerts and private vulnerability reporting as `core`.
- Dependency review answers for `main...develop` instead of refusing.
- After the second run, CodeQL is configured for the language `actions`, as in `core`.
- The settings of the seven linked repos are the same before and after.

### Steps 2 to 4

- `bash scripts/sync-standards.sh --check` reports these files for each new repo:

  | | After step 2 | After step 4 |
  | --- | --- | --- |
  | Before pull request 21 merges | `.coderabbit.yaml`, `CLAUDE.md` | `.coderabbit.yaml` |
  | After it merges | `CLAUDE.md` | None |

- On each pull request into `develop`, `ci / passed` succeeds, with `policy` and `dependency review` run and `dotnet`, `node` and `scripts` skipped.
- The reviewer passes step 2 with "Every changed file is an exact copy of the standards on paramorph-studio's main." and step 3 with "Every commit came from a pull request that passed this check."
- After step 3, a nightly run started by hand succeeds, and no version is released, because the commit is a `chore`.

### Steps 5 and 6

- `bash scripts/tests/run.sh` passes. After step 5, the list test fails when an entry is removed from either the reviewer's list or `.gitmodules`.
- `git clone --recurse-submodules` of the branch checks out eight submodules, and each new pin is the tip of that repo's `main`.
- After step 5 merges, the nightly drift job on `develop` reports nothing for `checker` or `infra` beyond the table above.
- Every command and path in the new "Adding a repo" text has been run or opened.

## Known limits

- The shared `.gitignore` has no Terraform entries. Terraform state can hold secrets, so `standards/sync-to-non-forks/.gitignore` needs them before the first Terraform file enters `infra`.
- `CLAUDE.md` reaches `main` in both new repos with the first weekly sync after step 4.
- The wiki is on in both new repos and off in `core`. No script sets it, so it stays as it is until the owner decides.
- The nightly drift check already fails for the six linked repos until the newer Dev Bible is synced into them.

## Decisions

- The reviewer's list changes before the repos are linked. The other order would leave the first pull requests in both repos without a review.
- The comments and documents say "every repo" instead of "nine", so the next new repo does not make them wrong.
- The list test checks one way until step 5: every repo in `.gitmodules` is on the reviewer's list. The two lists differ until then, so the other way starts in step 5.
- `CLAUDE.md` is written from `develop`'s Dev Bible, because the drift check compares with `develop`.
- This plan stays on its branch, because a chore needs no plan in the repo.

### After the plan check on 2026-12-25

A separate checker sent the first version back. These points changed:

- The first merge into `main` moved before `CLAUDE.md`. In the old order it could not pass.
- Steps 4 and 5 now wait for the owner, because the approval does not cover parts the reviewer could not judge.
- Setup gets its answer from a pipe. Without one it exits with an error after it has already installed everything.
- The settings come from `main` instead of `develop`, and the check compares them in full with `core`.
- `.coderabbit.yaml` is left out, and so are the edit of the `core` row and moving this plan to the archive.
