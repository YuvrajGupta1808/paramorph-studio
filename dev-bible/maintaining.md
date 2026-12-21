# Maintaining the repos

Every Paramorph repo carries the same shared files, written once in `standards/` here and copied out by `scripts/sync-standards.sh`. GitHub settings are applied by `scripts/configure-github.sh`. Both scripts are safe to run again at any time, and both run from the root of `paramorph-studio`.

## Commands

```bash
# Copy the shared files into this repo and every submodule.
bash scripts/sync-standards.sh

# List every file that differs from the standard. Changes nothing.
bash scripts/sync-standards.sh --check

# Apply the GitHub settings and rulesets to every repo.
bash scripts/configure-github.sh

# Run the tests for the scripts.
bash scripts/tests/run.sh
```

Never edit a synced file inside a repo: change the source in `standards/` or `dev-bible/core-rules.md`, then sync. The nightly run in `paramorph-studio` runs the `--check` form and fails on any drift.

## Shared files

| File | Source | Purpose |
| --- | --- | --- |
| `.editorconfig` | `standards/owned/` | Formatting and C# analyzer rules |
| `.github/dependabot.yml` | `standards/common/` | Weekly updates for pinned actions and dependencies |
| `.github/pull_request_template.md` | `standards/common/` | The pull request checklist |
| `.github/workflows/ci.yml` | `standards/common/` | Calls the shared pipeline on every pull request and push |
| `.github/workflows/nightly.yml` | `standards/common/` | Calls the shared pipeline every night, with a vulnerability audit |
| `.github/workflows/release.yml` | `standards/owned/` | Tags a release on each push to `main` |
| `.gitignore` | `standards/owned/` | Keeps build output, secrets and local settings out of git |
| `.plans/` | `standards/common/` | The plan template and folder |
| `AGENTS.md` | Generated | Agent notes, with the core rules between the `paramorph-standards` markers |
| `CLAUDE.md` | Generated | A link to `AGENTS.md` |
| `SECURITY.md` | `standards/common/` | Points to GitHub's private vulnerability reporting |

`standards/common/` goes to every repo and `standards/owned/` only to repos we fully own. The `app` fork keeps Chili3D's formatting setup and `.gitignore`, with the secret and local-settings lines added by hand, and has no automatic release. Each repo writes its own `README.md`, which says what the repo is and gives the commands to build, test and start it.

## The pipeline

The pipeline lives in `.github/workflows/reusable-ci.yml` and `reusable-release.yml` here, and each repo's own workflow files only call it. Logic belongs in that reusable workflow or in a script under `scripts/`, where it can be run and tested locally.

| Job | Runs when | Does |
| --- | --- | --- |
| `dependency-review` | Every pull request | Fails on a new dependency with a known high-severity vulnerability |
| `dotnet` | A `.sln`, `.slnx` or `.csproj` file exists | `dotnet restore`, `dotnet build -warnaserror`, `dotnet format --verify-no-changes`, `dotnet test` |
| `node` | A root `package.json` exists | `npm ci`, then `lint`, `test` and `build` where the script exists |
| `passed` | Always | Reports the combined result as `ci / passed`, the one check the rulesets require |
| `policy` | Every pull request | Runs `scripts/check-pr-policy.sh` against the rules in [workflow.md](workflow.md) |
| `scripts` | `scripts/tests/run.sh` exists | Runs it |

A red nightly is fixed the next working day.

A repo tunes the pipeline through GitHub Actions variables, kept in `standards/variables/<repo>.env` and applied by `configure-github.sh`.

| Variable | Default | Meaning |
| --- | --- | --- |
| `CI_DOTNET_VERSION` | `10.0.x` | .NET SDK version |
| `CI_NODE_CHECKS` | `lint,test,build` | Which npm scripts to run, comma separated |
| `CI_NODE_VERSION` | `lts/*` | Node.js version |

Workflows start with read-only permissions and ask for more per job. A third-party action is pinned to a full commit SHA with the version in a comment, and Dependabot keeps the pins current. Untrusted text such as a pull request title reaches a `run:` step only through an environment variable. A workflow checks out only the ref that triggered it or a fixed branch, never a ref taken from a workflow input.

## GitHub settings

`configure-github.sh` applies these to every repo. The rulesets have no bypass list, so they bind the owner too.

| Setting | Value |
| --- | --- |
| Branch deleted after merge | Yes |
| CodeQL default setup | On, where GitHub supports the repo's languages |
| Commit message on merge | The pull request title, with no body |
| Default branch | `develop` |
| Dependabot alerts and security updates | On |
| Merge methods | Squash and merge commit; rebase off |
| Private vulnerability reporting | On |
| Ruleset `develop` | Pull request, squash or merge commit, `ci / passed`, no force push, no deletion |
| Ruleset `main` | Pull request, merge commit only, `ci / passed`, no force push, no deletion |
| Ruleset `release-tags` | Tags matching `v*` cannot be moved or deleted |
| Secret scanning and push protection | On |
| Workflow token | Read-only by default |

## Adding a repo

1. Create the repo on GitHub with a `main` branch, and add it as a submodule here.
2. Create `develop` from `main` and push it.
3. Run `bash scripts/configure-github.sh <path>`. This comes before the first pull request, because dependency review needs the dependency graph that the script turns on.
4. Run `bash scripts/sync-standards.sh` and land the result through a pull request into `develop`.
5. Add the repo to the table in the [README](../README.md).

## Adding a stack

The first project of a new stack brings its tooling in the same pull request. For .NET that is a root solution file, `Directory.Build.props` with warnings as errors, and a `nuget` entry in `dependabot.yml`. For Node it is a committed lock file, the `lint`, `test` and `build` scripts, and an `npm` entry.
