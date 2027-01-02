# Standards

How the Paramorph repos are run: the shared files every repo carries, the GitHub settings, and the scripts that copy and apply them. The pipeline they all call lives in [.github/workflows/](../.github/workflows/). Change a source here, run the matching command, and open one pull request per repo it changed. Paths in this file are relative to `standards/`; commands run from the root of paramorph-studio.

| Folder or file | What it holds | Copied to other repos |
| --- | --- | --- |
| `ci-variables/` | GitHub Actions variables per repo, as `<repo>.env` | No, `scripts/configure-github.sh` applies them |
| `config.sh` | Settings the scripts share: the owner, the name of this repo, the branch `develop` and which repos are forks | No |
| `dev-bible.md` | The Dev Bible | Yes, into each repo's `CLAUDE.md` |
| `github-settings/` | Repository settings and rulesets | No, `scripts/configure-github.sh` applies them |
| `scripts/` | The scripts below, `lib/` for what they share and `tests/` for their tests | No |
| `sync-to-all-repos/` | `dependabot.yml`, the pull request template, `SECURITY.md`, `ci.yml`, `nightly.yml` and `.plans/` | Yes, to every repo |
| `sync-to-non-forks/` | `.editorconfig`, `.gitignore`, `LICENSE` (MIT) and `release.yml` | Yes, to repos we fully own. The `app` fork keeps Chili3D's own, its AGPL-3.0 license included, and is released by hand |
| `sync-to-one-repo/` | A folder per repo, named like the repo on GitHub, for a file that differs there. Today `core` and `identity` have their own `dependabot.yml`, which also watches their NuGet packages | Yes, to the repo with the same name as the folder, in place of the shared file. paramorph-studio cannot have one, because a file there could replace a protected file. After a change to a shared file, make the same change in each version of it here |

## When something changes

| You changed | Run, as the commands below give it |
| --- | --- |
| `../.github/workflows/reusable-ci.yml` or `reusable-release.yml` | The script tests, which run some of their steps |
| `config.sh` | The script tests, then whichever script reads the setting you changed. [The reviewer's list](../reviewer/models/paramorphRepositories.ts) repeats the owner and the forks, so change them there too. Then search the repo for the old value, because other files repeat the owner and the branch name |
| `dev-bible.md`, `sync-to-all-repos/`, `sync-to-non-forks/` or `sync-to-one-repo/` | `scripts/sync-standards.sh`. When you take a file out of `sync-to-all-repos/`, first add it to `RETIRED_FILES` in that script, so that the sync removes it from every repo. Delete a workflow, or a file that left `sync-to-non-forks/`, by hand in the repos that got it: paramorph-studio or the `app` fork has its own file of that name, and the sync would delete it too. A file that leaves `sync-to-one-repo/` and has no shared version is deleted by hand in its repo. Before a file goes into `RETIRED_FILES`, delete every version of it in `sync-to-one-repo/` |
| `github-settings/` or `ci-variables/` | `scripts/configure-github.sh` |
| Anything in `scripts/` | The script tests, `scripts/tests/run.sh`. After a change to what `sync-standards.sh` copies, change [the reviewer's copy of those rules](../reviewer/services/review/standardsCopy.ts) too |

## Commands

```bash
# Copy the shared files and the Dev Bible into this repo and every submodule.
bash standards/scripts/sync-standards.sh

# List every file that differs from the standard. Changes nothing.
bash standards/scripts/sync-standards.sh --check

# Apply the GitHub settings and rulesets to every repo.
bash standards/scripts/configure-github.sh

# Merge one pull request, only when the reviewer has approved its newest commit.
bash standards/scripts/merge-approved.sh <repo> <number>

# Delete the finished plans in every repo's .plans/archive/.
bash standards/scripts/clear-archived-plans.sh

# Run the tests for the scripts and for Paramorph Code Reviewer. They need Node 24.
PARAMORPH_NODE_PATH=/opt/homebrew/opt/node@24/bin/node bash standards/scripts/tests/run.sh
```

- Every script is safe to run again at any time.
- `merge-approved.sh` stops for a draft, for a target branch other than `develop` or `main`, for a pull request that brings `main` back into `develop`, for one from a fork, and while CI runs on the newest commit. GitHub refuses the merge while `ci / passed` is not green or a thread is open.
- `merge-approved.sh` ends each call to GitHub after 30 seconds. It tries a read three times and the merge once, because a merge can go through when only its answer is lost. After a failed merge, run it again: "is not open" then means that the pull request is merged or closed.
- Never edit a synced file inside a repo: the next sync overwrites it.
- The nightly run in paramorph-studio checks for drift and fails on any.

## How the sync writes CLAUDE.md

`CLAUDE.md` in every repo keeps the repo's own notes above the `paramorph-standards` markers. Between the markers, the sync writes `dev-bible.md`.

## The pipeline

Paths in this section are from the root of a repo.

- Every repo's workflows call `.github/workflows/reusable-ci.yml` in paramorph-studio. Every repo but the `app` fork also calls `reusable-release.yml` there.
- On a pull request: `policy` runs `standards/scripts/check-pr-policy.sh` from paramorph-studio's `main`, and `dependency-review` blocks new high-severity vulnerabilities.
- Per stack, when its files exist: `dotnet` (build with warnings as errors, format check, test), `node` (`npm ci`, then `lint`, `test`, `build`), and `scripts` (`standards/scripts/tests/run.sh` on Node 24, which also runs Paramorph Code Reviewer's unit tests). Only paramorph-studio has that file, so the `scripts` job runs there alone, and the pipeline fails there when the file is missing.
- On a push to `main`: `release` runs `standards/scripts/next-version.sh` from paramorph-studio's `main`, and tags a release when the commits call for one.
- `ci / passed` reports the combined result. The `develop` and `main` rulesets require it from GitHub Actions only.
- A repo tunes the pipeline through GitHub Actions variables kept in paramorph-studio's `standards/ci-variables/<repo>.env`: `CI_DOTNET_VERSION` (default `10.0.x`), `CI_NODE_CHECKS` (default `lint,test,build`), `CI_NODE_VERSION` (default `lts/*`).

## GitHub settings

`scripts/configure-github.sh` sets, in every repo:

- default branch `main`, branches deleted after merge, rebase merges off,
- ruleset `develop`: pull request, squash or merge commit, `ci / passed` from GitHub Actions, no force push or deletion,
- ruleset `main`: pull request, merge commit only, `ci / passed` from GitHub Actions, no force push or deletion,
- ruleset `release-tags`: `v*` tags cannot move or be deleted,
- secret scanning with push protection, Dependabot alerts, private vulnerability reporting, CodeQL, and a read-only workflow token.

It leaves the repo's auto-merge setting alone. No ruleset requires the reviewer's approval, because GitHub counts reviews only from accounts that can write to the repo, and the reviewer's App cannot. `merge-approved.sh` checks the approval instead.

The settings and rulesets live in `github-settings/`. The rulesets have no bypass list, so they bind the owner too.

## Weekly sync

1. With every repo on an up-to-date `develop`, run `bash standards/scripts/clear-archived-plans.sh`.
2. In each repo it changed, land the deletions on `develop` through a pull request from `chore/clear-archived-plans` titled `chore(plans): clear archived plans`.
3. In each repo with new work, open a pull request from `develop` into `main` titled `chore(release): weekly sync`.
4. Once the reviewer has approved it, run `bash standards/scripts/merge-approved.sh <repo> <number>`, which makes a merge commit. The release workflow tags the new version.
5. Close the issues that the merged pull requests name with `Closes`.
6. In paramorph-studio, move each submodule pin to its new `main` commit.

## Adding a repo

The order matters. The new repo's first pull request needs a reviewer and the GitHub settings, and the nightly drift check fails for a submodule whose `develop` lacks the shared files, so the submodule entry lands last.

1. Create the repo on GitHub, public and with a `main` branch, then create `develop` from `main` and push it. It needs no license yet: step 5 brings the MIT one, and overwrites any other `LICENSE`.
2. Through a pull request, add it to [the reviewer's list](../reviewer/models/paramorphRepositories.ts). In [the list's test](../reviewer/tests/unit/models/paramorphRepositories.test.ts), add it to the names that "the reviewer polls the expected repos" expects and to `REPOSITORIES_NOT_LINKED_YET`. Then install the reviewer's App on it, and run the reviewer's setup again, as described in [reviewer/README.md](../reviewer/README.md#update-the-installed-copy).
3. On a new branch of paramorph-studio, add the repo as a submodule and check out its `develop`. Do not commit the entry yet: the next steps only need it on your machine, because the scripts read the repos from `.gitmodules`.
4. Run `bash standards/scripts/configure-github.sh <path>`. Dependency review needs the dependency graph it turns on.
5. Run `bash standards/scripts/sync-standards.sh`, then land the result in the new repo in this order:
   1. Every file but `CLAUDE.md`, through a pull request into its `develop`.
   2. Its `develop` into `main`, as in the weekly sync.
   3. `CLAUDE.md`, through a second pull request into `develop`. It waits for the owner, because the reviewer has no Dev Bible on the target branch to judge it against.
6. Run step 4 again. CodeQL turns on only once `main` holds files it can scan.
7. Point the submodule at the new `main` commit. In the table of the [main README](../README.md#repositories), add the repo, or remove "not linked yet" if it already has a row. Take the repo out of `REPOSITORIES_NOT_LINKED_YET`. Land all of this in paramorph-studio through one pull request. It waits for the owner, because the reviewer never reads the code behind a submodule pin.
8. The first project of a new stack brings its tooling in the same pull request: for .NET a solution file and `Directory.Build.props` with warnings as errors; for Node a lock file and `lint`, `test` and `build` scripts. Its `nuget` or `npm` Dependabot entry goes into `sync-to-one-repo/paramorph-<name>/.github/dependabot.yml` through its own pull request in paramorph-studio, because the sync overwrites a change made in the repo.
