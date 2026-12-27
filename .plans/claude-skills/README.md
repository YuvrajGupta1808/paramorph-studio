# Claude skills for plans and commits

- Issue: none
- Status: Active
- Started: 2026-12-27

## What was asked

The owner, on 2026-12-27:

- A planning skill. The built-in plan mode hides the plan. A plan should say what changes in the database, the infrastructure, the API, the UI, the backend and so on, with one file for each. They stand in a folder named after the issue number, and are uploaded so that he can read them. The work is then tested as it goes.
- A pre-commit skill. Coding agents keep forgetting rules of the Dev Bible. When a skill holds them to the rules before the commit, reviews find less and use fewer tokens.
- A plan review skill, for whoever checks a plan.

## Goal

Every Paramorph repo has three Claude Code skills: `write-plan`, `review-plan` and `pre-commit`. A plan is a folder that a person can read on GitHub, with one file for each area that changes.

## What changes, by area

| Area | Change |
| --- | --- |
| [Skills](skills.md) | Three new skills |
| [Docs](docs.md) | Dev Bible, `.plans/README.md` and the pull request template describe the folder |
| [Infra](infra.md) | The sync carries the skills, the clearing script removes empty folders |
| [Backend](backend.md) | Paramorph Code Reviewer accepts a plan that is a folder |
| API, database, UI | No change |

## Out of scope

- Creating GitHub issues. A plan uses the number of an issue that exists.
- A hook that blocks `git commit` until the check has passed. It changes Claude Code settings in every repo, so it needs the owner's own yes.
- Plans that are already active. They keep their single file until they are archived.
- A check in CI for the shape of a plan.

## Pull requests, in order

- [ ] 1. `feat(standards): write a plan as a folder with a file for each area`. The skill `write-plan`, and everything in [docs](docs.md), [infra](infra.md) and [backend](backend.md)
- [ ] 2. `feat(standards): check a change against the Dev Bible before the commit`. The skill `pre-commit` with its script and tests
- [ ] 3. `feat(standards): review a plan with a skill`. The skill `review-plan`. It moves this plan to the archive

2 and 3 start from 1 and can be built at the same time. After 3, one sync brings all three to the other repos, in the weekly order: paramorph-studio's `main` first.

## Done when

- In a new session in this repo, "plan ..." makes Claude load `write-plan`, and the plan stands as a folder on GitHub.
- `pre-commit` finds each mistake planted in its tests, and reports nothing on the last ten merged pull requests that a person would call wrong.
- `review-plan` finds the mistakes planted in a copy of this plan, without having seen the conversation that led to it.
- The reviewer's unit tests, the script tests and the dry runs pass.
- `sync-standards.sh --check` reports nothing for this repo.

## Decisions

- 2026-12-27: the folder is `0012-proof-match-score`, the number first and then a short name, so that a person can tell plans apart. Without an issue it has only the name.
- 2026-12-27: `README.md` is the overview, because GitHub shows it when somebody opens the folder.
- 2026-12-27: the names avoid `plan` and `review`, which Claude Code uses for commands of its own.
- 2026-12-27: this replaces the draft on `feature/numbered-plans`. Its phases by area become the files, and its numbered plans become the list of pull requests in the overview.
- 2026-12-27: the skills point to the Dev Bible and do not repeat it, because each fact lives in one place.
