# Paramorph Studio

An AI CAD app that turns a text description or a frozen STEP file into an editable part, and proves the result is correct.

> A paramorph is a crystal that keeps its outside shape while its inside structure changes.
> Paramorph Studio does the same to a part: the shape stays identical, and a frozen solid becomes a list of editable steps.

## Status

Planning stage. The repos and their shared engineering standards are set up, and no features are built yet.

## How we work

The [Dev Bible](standards/dev-bible.md) holds the rules every repo follows. The sync copies it into every repo's `CLAUDE.md`, so people and agents read the same text.

## Planned features

| Feature | Input | Output |
| --- | --- | --- |
| Create | A text description | A new part made of editable steps |
| Rebuild | A STEP file with no design steps | The same part as a list of editable steps |
| Proof | Any result from the two features above | A match score, pass and fail checks, and any mismatch shown in red |

The proof check is exact geometry, not a visual guess: the rebuilt shape is subtracted from the original, and the leftover volume has to be close to zero.

## Repositories

This repo is the parent. It holds this README and one folder per piece, and each folder is a link to its own repo.

| Folder | Repo | Role |
| --- | --- | --- |
| `app` | [paramorph-app](https://github.com/YuvrajGupta1808/paramorph-app) | The CAD app people see and use, a fork of Chili3D |
| `core` | [paramorph-core](https://github.com/YuvrajGupta1808/paramorph-core) | Shared code: connection to the app, AI client, proof check, retry loop |
| `server` | [paramorph-server](https://github.com/YuvrajGupta1808/paramorph-server) | The running backend: API, job runs, database, file storage |
| `agent-create` | [paramorph-agent-create](https://github.com/YuvrajGupta1808/paramorph-agent-create) | AI agent for text → part |
| `agent-rebuild` | [paramorph-agent-rebuild](https://github.com/YuvrajGupta1808/paramorph-agent-rebuild) | AI agent for STEP → editable steps |
| `identity` | [paramorph-identity](https://github.com/YuvrajGupta1808/paramorph-identity) | Sign-in and accounts |

## Getting the code

One command downloads the parent and every linked repo:

```bash
git clone --recurse-submodules https://github.com/YuvrajGupta1808/paramorph-studio
```

## Technology

- Backend: .NET (ASP.NET Core) and PostgreSQL
- AI: Gemini API
- App: TypeScript, Three.js and Open CASCADE compiled to WebAssembly, inherited from Chili3D

## Built on

- [Chili3D](https://github.com/xiangechen/chili3d), an open-source browser CAD app under AGPL-3.0. The `app` repo is a fork of it.
- [Open CASCADE](https://dev.opencascade.org/), the geometry engine, under LGPL-2.1.

## Maintaining the repos

Every repo carries the same shared files. They are written once here and copied out by scripts run from the root of this repo.

### Commands

```bash
# Copy the shared files and the Dev Bible into this repo and every submodule.
bash scripts/sync-standards.sh

# List every file that differs from the standard. Changes nothing.
bash scripts/sync-standards.sh --check

# Apply the GitHub settings and rulesets to every repo.
bash scripts/configure-github.sh

# Require the "Claude reviewer" check and allow auto-merge in every repo. Run once the App exists, and again for each new repo.
PARAMORPH_REVIEWER_APP_ID=<App ID> bash scripts/configure-github.sh --claude-reviewer

# Turn on auto-merge for one pull request, only where its target branch requires the "Claude reviewer" check.
PARAMORPH_REVIEWER_APP_ID=<App ID> bash scripts/auto-merge.sh <repo> <number>

# Delete the finished plans in every repo's .plans/archive/.
bash scripts/clear-archived-plans.sh

# Run the tests for the scripts and for Claude reviewer. They need Node 24.
PARAMORPH_NODE_PATH=/opt/homebrew/opt/node@24/bin/node bash scripts/tests/run.sh
```

- Every script is safe to run again at any time.
- Never edit a synced file inside a repo. Change the source here, sync, and open one pull request per repo.
- The nightly run here checks for drift and fails on any.

### What the sync copies

- `standards/sync-to-all-repos/` goes to every repo: `.coderabbit.yaml`, `dependabot.yml`, the pull request template, `SECURITY.md`, `ci.yml`, `nightly.yml` and `.plans/`.
- `standards/sync-to-non-forks/` goes only to repos we fully own: `.editorconfig`, `.gitignore` and `release.yml`. The `app` fork keeps Chili3D's own and is released by hand.
- `CLAUDE.md` in every repo keeps the repo's own notes above the `paramorph-standards` markers. Between the markers, the sync writes `standards/dev-bible.md`.

### The pipeline

- Every repo's workflows call `.github/workflows/reusable-ci.yml` and `reusable-release.yml` here.
- On a pull request: `policy` runs `scripts/check-pr-policy.sh`, and `dependency-review` blocks new high-severity vulnerabilities.
- Per stack, when its files exist: `dotnet` (build with warnings as errors, format check, test), `node` (`npm ci`, then `lint`, `test`, `build`), and `scripts` (`scripts/tests/run.sh` on Node 24, which also runs Claude reviewer's unit tests).
- `ci / passed` reports the combined result. The `develop` and `main` rulesets require it from GitHub Actions only.
- A repo tunes the pipeline through GitHub Actions variables kept in `standards/ci-variables/<repo>.env`: `CI_DOTNET_VERSION` (default `10.0.x`), `CI_NODE_CHECKS` (default `lint,test,build`), `CI_NODE_VERSION` (default `lts/*`).

### GitHub settings

`scripts/configure-github.sh` sets, in every repo:

- default branch `main`, branches deleted after merge, rebase merges off,
- ruleset `develop`: pull request, squash or merge commit, `ci / passed` from GitHub Actions, no force push or deletion,
- ruleset `main`: pull request, merge commit only, `ci / passed` from GitHub Actions, no force push or deletion,
- ruleset `release-tags`: `v*` tags cannot move or be deleted,
- secret scanning with push protection, Dependabot alerts, private vulnerability reporting, CodeQL, and a read-only workflow token.

The default run leaves the repo's auto-merge setting alone.

`--claude-reviewer` runs instead of the default steps. It applies ruleset `claude-reviewer` to `develop` and `main`, which requires the "Claude reviewer" check from the App whose ID is in `PARAMORPH_REVIEWER_APP_ID`. Once that ruleset is active, it allows auto-merge.

The settings and rulesets live in `standards/github-settings/`. The rulesets have no bypass list, so they bind the owner too.

### Weekly sync

1. With every repo on an up-to-date `develop`, run `bash scripts/clear-archived-plans.sh`.
2. In each repo it changed, land the deletions on `develop` through a pull request from `chore/clear-archived-plans` titled `chore(plans): clear archived plans`.
3. In each repo with new work, open a pull request from `develop` into `main` titled `chore(release): weekly sync`.
4. After CI passes, merge it with a merge commit. The release workflow tags the new version.
5. Here, move each submodule pin to its new `main` commit.

### Adding a repo

1. Create it on GitHub with a `main` branch.
2. Add it to `reviewer/models/paramorphRepositories.ts`, install the reviewer's App on it, and run the reviewer's setup again, as described in [reviewer/README.md](reviewer/README.md#set-it-up). This comes before the next step because a test fails for a submodule that is not on that list.
3. Add it here as a submodule.
4. Create `develop` from `main` and push it.
5. Run `bash scripts/configure-github.sh <path>` before the first pull request, because dependency review needs the dependency graph it turns on.
6. Run `PARAMORPH_REVIEWER_APP_ID=<App ID> bash scripts/configure-github.sh --claude-reviewer <path>` to require the "Claude reviewer" check and allow auto-merge.
7. Run `bash scripts/sync-standards.sh` and land the result through a pull request.
8. Add the repo to the table above.
9. The first project of a new stack brings its tooling in the same pull request: for .NET a solution file, `Directory.Build.props` with warnings as errors and a `nuget` Dependabot entry; for Node a lock file, `lint`, `test` and `build` scripts and an `npm` entry.

## Claude reviewer

`reviewer/` holds Claude reviewer, which reviews pull requests in every repo from the owner's Mac. Setup, commands and the rules it decides by are in [reviewer/README.md](reviewer/README.md).
