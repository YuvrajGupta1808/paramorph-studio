# Versioning

Every repo follows [Semantic Versioning](https://semver.org) and has its own version number.

## The numbers

A version is `MAJOR.MINOR.PATCH`, tagged in git as `vMAJOR.MINOR.PATCH`.

| Part | Goes up when | Example |
| --- | --- | --- |
| MAJOR | A change breaks something that depends on this repo | `1.4.2` to `2.0.0` |
| MINOR | A feature is added and nothing breaks | `1.4.2` to `1.5.0` |
| PATCH | A bug is fixed and nothing else changes | `1.4.2` to `1.4.3` |

## Rules

**VER-1. The version comes from the commits.** Nobody picks a number by hand. On every push to `main`, the release workflow reads the commit messages since the last tag and applies the table below. This is why pull request titles must be Conventional Commits. *Enforced by: CI.*

| Commits since the last tag include | From 1.0.0 onwards | Before 1.0.0 |
| --- | --- | --- |
| A breaking change (`feat!:`, `fix!:`, or `BREAKING CHANGE:` in the body) | MAJOR | MINOR |
| A `feat` | MINOR | MINOR |
| A `fix` or `perf` | PATCH | PATCH |
| Only `chore`, `docs`, `test`, `refactor`, `ci`, `build` | No release | No release |

**VER-2. Before 1.0.0, anything may change.** While the major version is 0, a breaking change raises MINOR. The first release of a repo is `v0.1.0`. *Enforced by: CI.*

**VER-3. 1.0.0 is a decision.** Tag `v1.0.0` by hand when the repo is ready for others to depend on. From then on, a breaking change raises MAJOR. *Enforced by: Review.*

**VER-4. A released tag never moves.** A tag is never deleted or pointed at a different commit. A mistake is fixed with a new version. *Enforced by: Ruleset.*

**VER-5. Mark breaking changes honestly.** If a consumer of this repo has to change their code, the title carries `!` and the description says what to change. When unsure, mark it breaking. *Enforced by: Review.*

## What counts as breaking

A change is breaking when something that depends on the repo stops working without an edit:

- an API route, request field or response field is removed or renamed,
- a public type, method or event in `core` is removed or changes shape,
- a database change makes old data unreadable,
- a required environment variable is added or renamed.

Adding an optional field or a new route is not breaking.

## The repos together

- Each of the six repos has its own version, and they move at their own pace.
- `paramorph-studio` pins one commit of each repo. A tag on `paramorph-studio` therefore names a combination of all six that is known to work together.
- The `app` fork keeps Chili3D's own version line in `package.json`. Our releases of it are tagged by hand as `paramorph-vX.Y.Z` so they never collide with upstream tags.
