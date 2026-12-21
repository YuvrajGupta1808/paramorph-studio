# Workflow

Every change reaches `develop` through a small pull request from a typed branch, and `main` gets a merge of `develop` once a week. The policy script `scripts/check-pr-policy.sh` and the GitHub rulesets enforce most of this page; the rest is checked in review.

## Branches

| Branch | Purpose | Cut from |
| --- | --- | --- |
| `chore/<name>`, `docs/<name>`, `refactor/<name>`, `test/<name>` | Work that changes no behaviour | `develop` |
| `develop` | The next release, and the default branch | |
| `feature/<name>` | A new capability | `develop` |
| `fix/<name>` | A bug fix | `develop` |
| `hotfix/<name>` | An urgent fix to released code | `main` |
| `main` | Released code | |

Branch names are lower case with hyphens, for example `feature/proof-match-score`. Nobody pushes to `main` or `develop` directly.

## Pull requests

The pull request title is a Conventional Commit of at most 100 characters: `type(scope): summary`, with an optional scope. The types are `build`, `chore`, `ci`, `docs`, `feat`, `fix`, `perf`, `refactor`, `revert` and `test`, and a `!` after the type marks a breaking change.

```text
Good:  feat(proof): show mismatched volume in red
Good:  fix!: reject STEP files without a solid
Bad:   Updated stuff
Bad:   Feat: Add Proof.
```

A pull request does one thing and links its issue with `Closes #12`. Work with no issue gets an issue first, and work that spans repos gets one issue in `paramorph-studio` that links the per-repo issues.

A work branch is squashed into `develop`, so its title becomes the commit message. `develop` is merged into `main` with a merge commit, because a squash there makes the two branches drift apart. `main` accepts only `develop` and `hotfix/*`. The `ci / passed` check must be green before either merge.

`develop` takes a merge commit in two cases only: the back-merge from `main` after a hotfix, and a `chore/upstream-sync-<date>` branch in the `app` fork that merges Chili3D's `main`.

No commit on the branch, and no pull request description, credits an AI tool. GitHub copies co-author trailers from every branch commit into the squash commit, so one bad commit is enough to fail the check.

## Plans

A `feature/*` pull request must add or update a plan in `.plans/`. Fixes, chores and docs changes need no plan.

1. Open an issue for the feature and cut `feature/<name>` from `develop`.
2. Copy `.plans/TEMPLATE.md` to `.plans/<issue>-<name>.md`, with the issue number padded to four digits: `0012-proof-match-score.md`.
3. Build the feature, ticking off steps in the plan. When the approach changes, update the plan in the same pull request.
4. In the last pull request, `git mv` the plan into `.plans/archive/` and set its status to Done.

One plan covers one feature in one repo. A feature that spans repos gets one plan per repo and a short parent plan in `paramorph-studio` that links them. An archived plan is never edited; a change of mind is a new plan.

## Releases

Every repo has its own semantic version, tagged `vMAJOR.MINOR.PATCH`. On each push to `main`, `scripts/next-version.sh` reads the commit messages since the last tag and picks the next version.

| Commits since the last tag include | From 1.0.0 | Before 1.0.0 |
| --- | --- | --- |
| A breaking change (`!` after the type, or `BREAKING CHANGE:` in the body) | MAJOR | MINOR |
| A `feat` | MINOR | MINOR |
| A `fix` or `perf` | PATCH | PATCH |
| Only `build`, `chore`, `ci`, `docs`, `refactor`, `test` | No release | No release |

The first release is `v0.1.0`, and `v1.0.0` is tagged by hand when a repo is ready for others to depend on. A released tag is never moved or deleted; a mistake is fixed with a new version.

A change is breaking when something that depends on the repo stops working without an edit: a removed or renamed API route or field, a changed public type in `core`, a database change that makes old data unreadable, or a new required environment variable. When unsure, mark it breaking.

The `app` fork keeps Chili3D's version line in `package.json`, and its releases are tagged by hand as `paramorph-vX.Y.Z`.

## Weekly sync

Once a week, in each repo with new work on `develop`:

1. Open a pull request from `develop` into `main` titled `chore(release): weekly sync`.
2. Wait for CI, read the commit list, and merge with a merge commit. The release workflow tags the new version.
3. In `paramorph-studio`, move the submodule pin to the new `main` commit.

`paramorph-studio` pins one commit of each repo, so a tag on it names a combination known to work together.

## Hotfixes

1. Cut `hotfix/<name>` from `main`, open a pull request into `main`, and merge it.
2. Open a pull request from `main` into `develop` and merge it with a merge commit.
