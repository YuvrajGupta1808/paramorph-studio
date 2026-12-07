# CI/CD

The pipeline is written once, in `paramorph-studio`, and every repo calls it. A repo's own workflow files are a few lines each.

## What runs when

| When | Workflow | What it does |
| --- | --- | --- |
| Every pull request into `develop` or `main` | `ci.yml` | Policy checks, dependency review, then build, lint and test for each stack found in the repo |
| Every push to `develop` or `main` | `ci.yml` | Build, lint and test again on the merged result |
| Every night | `nightly.yml` | The same build and tests plus a dependency vulnerability audit, on `develop` and then, as a second run it starts, on `main` |
| Every push to `main` | `release.yml` | Works out the next version from the commits and publishes a tagged release |
| Continuously | GitHub settings | Secret scanning with push protection, Dependabot alerts, CodeQL code scanning |
| Weekly | Dependabot | Pull requests that update pinned actions and dependencies |

## The policy checks

The `policy` job fails a pull request when:

- the branch name does not follow [git-workflow.md](git-workflow.md) (`GIT-2`),
- the title is not a Conventional Commit (`GIT-3`),
- the target is `main` and the source is neither `develop` nor `hotfix/*` (`GIT-6`),
- the branch is `feature/*` and nothing under `.plans/` changed (`PLAN-1`),
- the description or any commit on the branch credits an AI tool (`GIT-10`).

## Stack detection

The pipeline looks at the files in the repo and runs the matching jobs. A repo with no code yet runs only the policy checks.

| Found in the repo | Job | Commands |
| --- | --- | --- |
| A `.sln`, `.slnx` or `.csproj` file | `dotnet` | `dotnet restore`, `dotnet build -warnaserror`, `dotnet format --verify-no-changes`, `dotnet test` |
| A root `package.json` | `node` | `npm ci`, then `npm run lint`, `npm test` and `npm run build` where the script exists |
| `scripts/tests/run.sh` | `scripts` | `bash scripts/tests/run.sh` |

One job, `passed`, reports the combined result. It is the single check that branch rules require, and it appears on a pull request as `ci / passed`.

## Per-repo settings

A repo tunes the pipeline through GitHub Actions variables, never by editing its workflow files.

| Variable | Meaning | Default |
| --- | --- | --- |
| `CI_DOTNET_VERSION` | .NET SDK version | `10.0.x` |
| `CI_NODE_CHECKS` | Which of `lint`, `test`, `build` to run, comma separated | `lint,test,build` |
| `CI_NODE_VERSION` | Node.js version | `lts/*` |

The values are kept in `standards/variables/<repo>.env` in `paramorph-studio` and applied by `scripts/configure-github.sh`.

## Rules

**CI-1. Every repo carries the three standard workflows unchanged.** `ci.yml`, `nightly.yml` and `release.yml` are copies from `standards/` in `paramorph-studio`. Change the source and sync, never edit a copy. The `app` fork is the exception for `release.yml`: its versions are tagged by hand. *Enforced by: CI, through the nightly drift check in `paramorph-studio`.*

**CI-2. Pipeline logic lives in the reusable workflow or in a script.** A script under `scripts/` can be run and tested on your machine, and inline workflow code cannot. *Enforced by: Review.*

**CI-3. What CI runs, you can run.** CI calls the same commands you use locally: `dotnet test`, `npm test`. There are no CI-only build steps. *Enforced by: Review.*

**CI-4. A red nightly is fixed the next working day.** A nightly that stays red gets ignored, and then it protects nothing. *Enforced by: Review.*

**CI-5. Workflows follow the security rules.** Read-only permissions by default, third-party actions pinned to a SHA, and no untrusted text in a script. See [security.md](security.md). *Enforced by: Review.*

## Deployment

Nothing is deployed yet. When the first service is ready to run somewhere, deployment gets its own chapter here before the first deploy workflow is written.
