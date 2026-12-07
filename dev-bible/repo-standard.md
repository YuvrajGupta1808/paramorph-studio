# Repo standard

Every Paramorph repo looks the same from the outside. The shared files are written once in `paramorph-studio/standards/` and copied out by a script, so they cannot drift.

## Files every repo carries

| File | Purpose | Source |
| --- | --- | --- |
| `.editorconfig` | Formatting and C# analyzer rules | `standards/owned/` |
| `.github/dependabot.yml` | Weekly dependency updates | `standards/common/` |
| `.github/pull_request_template.md` | The pull request checklist | `standards/common/` |
| `.github/workflows/ci.yml` | Calls the shared pipeline | `standards/common/` |
| `.github/workflows/nightly.yml` | Calls the shared pipeline every night | `standards/common/` |
| `.github/workflows/release.yml` | Tags a release on each push to `main` | `standards/owned/` |
| `.gitignore` | Keeps build output, secrets and local settings out of git | `standards/owned/` |
| `.plans/` | Feature plans, see [plans.md](plans.md) | `standards/common/` |
| `AGENTS.md` | Instructions for coding agents, with the core rules block | Generated |
| `CLAUDE.md` | A link to `AGENTS.md` | Generated |
| `README.md` | What the repo is and how to run it | Written per repo |
| `SECURITY.md` | How to report a vulnerability | `standards/common/` |

Files from `standards/common/` go to every repo. Files from `standards/owned/` go only to repos we fully own. The `app` fork keeps Chili3D's own formatting setup and `.gitignore`, with the lines for secrets and local settings added by hand, and has no automatic release.

## Rules

**REPO-1. Never edit a synced file inside a repo.** Change it in `standards/`, then run the sync. *Enforced by: CI, through the nightly drift check.*

**REPO-2. `AGENTS.md` has a managed block.** The text between `<!-- paramorph-standards:start -->` and `<!-- paramorph-standards:end -->` is replaced on every sync with [core-rules.md](core-rules.md). Write repo-specific notes outside the block. *Enforced by: CI, through the nightly drift check.*

**REPO-3. The `.claude` folder is not created by default.** If a repo needs shared agent settings, commit them. `.claude/settings.local.json` is personal and is always ignored. *Enforced by: Formatter, through `.gitignore`.*

**REPO-4. A new stack brings its tooling in the same pull request.** The first .NET project adds a root solution file, `Directory.Build.props` with warnings as errors, and the `nuget` entry in `dependabot.yml`. The first Node project adds a lock file, the `lint`, `test` and `build` scripts, and the `npm` entry. *Enforced by: Review.*

**REPO-5. Every repo has a README that lets a stranger run it.** It says what the repo is, what it needs, and the commands to build, test and start it. *Enforced by: Review.*

## GitHub settings

`scripts/configure-github.sh` applies these to every repo. The script is safe to run again at any time.

| Setting | Value |
| --- | --- |
| Default branch | `develop` |
| Merge methods | Squash and merge commit allowed, rebase off |
| Commit message on merge | The pull request title, with no body |
| Branch deleted after merge | Yes |
| Ruleset `main` | Pull request required, merge commit only, `ci / passed` required, no force push, no deletion |
| Ruleset `develop` | Pull request required, squash or merge commit, `ci / passed` required, no force push, no deletion |
| Ruleset `release-tags` | Tags matching `v*` cannot be moved or deleted |
| Secret scanning and push protection | On |
| Dependabot alerts and security updates | On |
| Private vulnerability reporting | On |
| CodeQL default setup | On, where GitHub supports the repo's languages |
| Workflow token | Read-only by default |

The rulesets have no bypass list, so they bind the repo owner too.

## Commands

Run these from the root of `paramorph-studio`.

```bash
# Copy the standard files into every repo.
bash scripts/sync-standards.sh

# Report any repo whose files differ from the standard. Changes nothing.
bash scripts/sync-standards.sh --check

# Apply the GitHub settings and rulesets to every repo.
bash scripts/configure-github.sh

# Run the tests for these scripts.
bash scripts/tests/run.sh
```

## Adding a repo

1. Create the repo on GitHub with a `main` branch and add it as a submodule of `paramorph-studio`.
2. Create `develop` from `main` and push it.
3. Run `bash scripts/configure-github.sh <path>`. This has to come before the first pull request, because the dependency review check needs the dependency graph it turns on.
4. Run `bash scripts/sync-standards.sh`, then land the result through a pull request into `develop`.
5. Add the repo to the table in the `paramorph-studio` README.
