# Infra

## What changes

| File | Change |
| --- | --- |
| `standards/sync-to-all-repos/.claude/skills/` | New. `sync_directory` already copies every file below `sync-to-all-repos/`, so the sync itself does not change |
| `standards/scripts/sync-standards.sh` | `.plans/TEMPLATE.md` goes into `RETIRED_FILES`, so that the sync removes it from every repo |
| `standards/scripts/clear-archived-plans.sh` | Removes the folders that are empty once their files are deleted. Git does not track them, but they stay on the disk |
| `standards/scripts/check-pr-policy.sh` | No change: its pattern `^\.plans/` matches a file in a folder too |

The `app` fork gets the skills as well: its `.gitignore` leaves out only `.claude/settings.local.json`.

## How it is tested

New cases in `standards/scripts/tests/run.sh`:

- a `feature/` pull request that changes `.plans/0012-proof-score/README.md` passes the policy check,
- clearing removes a plan's folder from the archive, and keeps `.gitkeep` and an active plan's folder,
- the sync writes a file below `.claude/skills/` into a repo, and removes `.plans/TEMPLATE.md`.

## What can go wrong

- The reviewer lets an exact copy of the standards pass without a review, and compares with paramorph-studio's `main`. So the other repos get the skills only after paramorph-studio's weekly merge into `main`. A pull request that also deletes `TEMPLATE.md` is no exact copy and gets a normal review.

## Steps

- [ ] The three files and their tests
