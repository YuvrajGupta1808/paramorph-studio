# Docs

## What changes

| File | Change |
| --- | --- |
| `standards/dev-bible.md`, "Planning" | The plan is a folder in `.plans/`, named after its issue: `0012-proof-match-score/`. It holds `README.md` and one file for each area that changes. Written with the skill `write-plan`, not in plan mode, checked with `review-plan` before any code, and pushed so that the owner can read it. What a plan states names the areas and the pull requests |
| The same, "Branches and pull requests" | A pull request links the folder: `.plans/0012-proof-match-score/` |
| The same, "Inline documentation" | A `TODO` names the folder without its number, as it names the file today |
| The same, "Before a pull request" | One line: run `pre-commit` before each commit. Comes with pull request 2 |
| `CLAUDE.md` | Written by the sync |
| `.plans/README.md` and its source | The folder, the two ways to name it, and that a plan from before 2026-12-27 keeps its file |
| `.plans/TEMPLATE.md` and its source | Removed. The templates live in the skill |
| `.github/pull_request_template.md` and its source | The examples show a folder |
| `standards/README.md` | What `sync-to-all-repos/` holds, with the skills |
| `README.md` | A short part on the three skills, if it has a place that lists tools |

A chore, a docs change and a small fix still need no plan.

## How it is tested

- A search for `TEMPLATE.md` and for `.plans/proof-match-score.md` finds nothing outside the archive and the reviewer's tests for old plans.
- `sync-standards.sh --check` reports nothing for this repo.

## Steps

- [ ] All rows above but the one for pull request 2
- [ ] The line on `pre-commit`, with pull request 2
