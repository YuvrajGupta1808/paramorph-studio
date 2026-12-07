# Git workflow

One issue, one plan, one branch, one pull request.

## Branches

| Branch | Purpose | Gets changes from |
| --- | --- | --- |
| `main` | Released code. Always works. | `develop` once a week, or a `hotfix/*` branch |
| `develop` | The next release. The default branch. | Work branches, through pull requests |
| `feature/<name>` | A new capability | Cut from `develop` |
| `fix/<name>` | A bug fix | Cut from `develop` |
| `chore/<name>`, `docs/<name>`, `refactor/<name>`, `test/<name>` | Work that changes no behaviour | Cut from `develop` |
| `hotfix/<name>` | An urgent fix to released code | Cut from `main` |

Branch names are lower case and use hyphens: `feature/proof-match-score`.

## Rules

**GIT-1. Never push to `main` or `develop`.** Every change arrives through a pull request. *Enforced by: Ruleset.*

**GIT-2. Name the branch by its type.** Use one of the prefixes in the table above. *Enforced by: CI.*

**GIT-3. The pull request title is a Conventional Commit.** The format is `type(scope): summary`, where the scope is optional. Types: `build`, `chore`, `ci`, `docs`, `feat`, `fix`, `perf`, `refactor`, `revert`, `test`. Add `!` after the type for a breaking change. The title is at most 100 characters. *Enforced by: CI.*

```text
Good:  feat(proof): show mismatched volume in red
Good:  fix!: reject STEP files without a solid
Bad:   Updated stuff
Bad:   Feat: Add Proof.
```

**GIT-4. Squash into `develop`.** A work branch lands as one commit, and the pull request title is that commit's message. Commits inside the branch can be as messy as you like. *Enforced by: Ruleset.*

**GIT-5. Merge into `main` with a merge commit, never a squash.** Squashing `develop` into `main` makes the two branches drift apart, and every later sync then conflicts. *Enforced by: Ruleset.*

**GIT-6. `main` accepts only `develop` and `hotfix/*`.** *Enforced by: CI.*

**GIT-7. Keep pull requests small.** One pull request does one thing. If the description needs the word "also", split it. *Enforced by: Review.*

**GIT-8. CI is green before merge.** The `ci / passed` check is required on both branches. *Enforced by: Ruleset.*

**GIT-9. Every pull request links its issue.** Write `Closes #12` in the description. Work with no issue gets an issue first. *Enforced by: Review.*

**GIT-10. No AI attribution.** A commit has one author, the person who is responsible for it. Never add an AI tool as author or co-author, and never add a "generated with" line to a commit message, pull request, issue or comment. This holds for every commit on a branch, not only the last one, because GitHub copies co-author trailers from the branch into the squash commit. *Enforced by: CI.*

```text
Bad:   Co-Authored-By: <an AI tool> <its address>
Bad:   Generated with <an AI tool>
Good:  no trailer and no footer at all
```

## The weekly sync

Once a week, by hand, in each repo that has new work on `develop`:

1. Open a pull request from `develop` into `main`, titled `chore(release): weekly sync`.
2. Wait for CI, read the list of commits, and merge with a merge commit.
3. The release workflow tags the new version on `main`. See [versioning.md](versioning.md).
4. In `paramorph-studio`, move each submodule pin to the new `main` commit and sync that repo the same way.

## Hotfixes

1. Cut `hotfix/<name>` from `main`.
2. Open a pull request into `main` and merge it.
3. Open a pull request from `main` into `develop` and merge it with a merge commit, so `develop` has the fix too.

## Merge commits into `develop`

`develop` allows a merge commit in two cases only: the back-merge from `main` after a hotfix, and an upstream sync in the `app` fork (a `chore/upstream-sync-<date>` branch that merges Chili3D's `main`). Everything else is squashed.

## Tracking work

Issues live in GitHub Issues, in the repo the work belongs to. Work that spans repos gets one issue in `paramorph-studio` that links the per-repo issues.
