# Standards

Everything about how the Paramorph repos are run lives in this folder: the shared files every repo carries, the GitHub settings, and the scripts that copy and apply them. Change a source here, run the matching command, and open one pull request per repo it changed. Paths in this file are relative to `standards/`; commands run from the root of paramorph-studio.

| Folder or file | What it holds | Copied to other repos |
| --- | --- | --- |
| `ci-variables/` | GitHub Actions variables per repo, as `<repo>.env` | No, `scripts/configure-github.sh` applies them |
| `config.sh` | Settings the scripts share: the owner, the branch names and which repos are forks | No |
| `dev-bible.md` | The Dev Bible | Yes, into each repo's `CLAUDE.md` |
| `github-settings/` | Repository settings and rulesets | No, `scripts/configure-github.sh` applies them |
| `scripts/` | The scripts below, `lib/` for what they share and `tests/` for their tests | No |
| `sync-to-all-repos/` | `.coderabbit.yaml`, `dependabot.yml`, the pull request template, `SECURITY.md`, `ci.yml`, `nightly.yml` and `.plans/` | Yes, to every repo |
| `sync-to-non-forks/` | `.editorconfig`, `.gitignore` and `release.yml` | Yes, to repos we fully own. The `app` fork keeps Chili3D's own and is released by hand |

## When something changes

| You changed | Run, as the commands below give it |
| --- | --- |
| `config.sh` | The script tests, then whichever script reads the setting you changed |
| `dev-bible.md`, `sync-to-all-repos/` or `sync-to-non-forks/` | `scripts/sync-standards.sh` |
| `github-settings/claude-reviewer/ruleset.json` | `scripts/configure-github.sh --claude-reviewer` |
| The rest of `github-settings/`, or `ci-variables/` | `scripts/configure-github.sh` |
| Anything in `scripts/` | The script tests, `scripts/tests/run.sh` |

## Commands

```bash
# Copy the shared files and the Dev Bible into this repo and every submodule.
bash standards/scripts/sync-standards.sh

# List every file that differs from the standard. Changes nothing.
bash standards/scripts/sync-standards.sh --check

# Apply the GitHub settings and rulesets to every repo.
bash standards/scripts/configure-github.sh

# Require the "Claude reviewer" check and allow auto-merge in every repo. Run once the App exists, and again for each new repo.
PARAMORPH_REVIEWER_APP_ID=<App ID> bash standards/scripts/configure-github.sh --claude-reviewer

# Turn on auto-merge for one pull request, only where its target branch requires the "Claude reviewer" check.
PARAMORPH_REVIEWER_APP_ID=<App ID> bash standards/scripts/auto-merge.sh <repo> <number>

# Delete the finished plans in every repo's .plans/archive/.
bash standards/scripts/clear-archived-plans.sh

# Run the tests for the scripts and for Claude reviewer. They need Node 24.
PARAMORPH_NODE_PATH=/opt/homebrew/opt/node@24/bin/node bash standards/scripts/tests/run.sh
```

- Every script is safe to run again at any time.
- Never edit a synced file inside a repo. Change the source here, sync, and open one pull request per repo.
- The nightly run in paramorph-studio checks for drift and fails on any.

## How the sync writes CLAUDE.md

`CLAUDE.md` in every repo keeps the repo's own notes above the `paramorph-standards` markers. Between the markers, the sync writes `dev-bible.md`.

## The pipeline

Paths in this section are from the root of a repo.

- Every repo's workflows call `.github/workflows/reusable-ci.yml` and `reusable-release.yml` in paramorph-studio.
- On a pull request: `policy` runs `standards/scripts/check-pr-policy.sh` from paramorph-studio's `main`, and `dependency-review` blocks new high-severity vulnerabilities.
- Per stack, when its files exist: `dotnet` (build with warnings as errors, format check, test), `node` (`npm ci`, then `lint`, `test`, `build`), and `scripts` (`standards/scripts/tests/run.sh` on Node 24, which also runs Claude reviewer's unit tests). Only paramorph-studio has that file, so the `scripts` job runs there alone.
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

The default run leaves the repo's auto-merge setting alone.

`--claude-reviewer` runs instead of the default steps. It applies ruleset `claude-reviewer` to `develop` and `main`, which requires the "Claude reviewer" check from the App whose ID is in `PARAMORPH_REVIEWER_APP_ID`. Once that ruleset is active, it allows auto-merge.

The settings and rulesets live in `github-settings/`. The rulesets have no bypass list, so they bind the owner too.

## Weekly sync

1. With every repo on an up-to-date `develop`, run `bash standards/scripts/clear-archived-plans.sh`.
2. In each repo it changed, land the deletions on `develop` through a pull request from `chore/clear-archived-plans` titled `chore(plans): clear archived plans`.
3. In each repo with new work, open a pull request from `develop` into `main` titled `chore(release): weekly sync`.
4. After CI passes, merge it with a merge commit. The release workflow tags the new version.
5. In paramorph-studio, move each submodule pin to its new `main` commit.

## Adding a repo

1. Create it on GitHub with a `main` branch.
2. Add it to [the reviewer's list](../reviewer/models/paramorphRepositories.ts), install the reviewer's App on it, and run the reviewer's setup again, as described in [reviewer/README.md](../reviewer/README.md#set-it-up). This comes before the next step because a test fails for a submodule that is not on that list.
3. Add it to paramorph-studio as a submodule.
4. Create `develop` from `main` and push it.
5. Run `bash standards/scripts/configure-github.sh <path>` before the first pull request, because dependency review needs the dependency graph it turns on.
6. Run `PARAMORPH_REVIEWER_APP_ID=<App ID> bash standards/scripts/configure-github.sh --claude-reviewer <path>` to require the "Claude reviewer" check and allow auto-merge.
7. Run `bash standards/scripts/sync-standards.sh` and land the result through a pull request.
8. Add the repo to the table in the [main README](../README.md#repositories).
9. The first project of a new stack brings its tooling in the same pull request: for .NET a solution file, `Directory.Build.props` with warnings as errors and a `nuget` Dependabot entry; for Node a lock file, `lint`, `test` and `build` scripts and an `npm` entry.
