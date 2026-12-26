# Plans with phases and numbers

- Issue: none of its own. Part of #17, the reviewer's issue
- Status: Active
- Started: 2026-12-25

## Goal

Every plan groups its checklist into phases by area. Large work is split into numbered plans, and each numbered plan is one pull request.

Today the template has one flat list of steps, and nothing says when a plan is too large. A plan with many steps then lives through many pull requests, and nobody sees at a glance which part is being built.

## Out of scope

- Plans that are already active keep their form.
- A check in CI for the size or the phases of a plan.
- When a pull request may link a plan instead of an issue. That is `plan-links.md`, on its own branch.

## Approach

### The rules

The section "Planning" in `standards/dev-bible.md`, and its copy in `CLAUDE.md`, gets these rules:

- A plan groups its checklist into phases by area: Database, Backend, Frontend, DevOps, QA and testing. A phase the work does not touch is left out.
- Work that would come to about 3,000 changed lines or more is split into numbered plans before it starts: `proof-match-score-1.md`, `proof-match-score-2.md`. With an issue, its number still comes first: `0012-proof-match-score-1.md`.
- Each numbered plan is one pull request and works on its own. Its goal says which part of the whole it is, and names the plan before and after it.
- Only one plan's checklist is worked on at a time. When it is done, it is committed and its pull request is opened. Then the next plan starts.
- The pull request that finishes a plan moves that plan to `.plans/archive/`.

The last rule replaces "The last pull request of the feature moves the plan to `.plans/archive/`". For work with a single plan the two mean the same.

### The template

`.plans/TEMPLATE.md` and its original in `standards/sync-to-all-repos/.plans/` change in two places:

- a line "Part: 1 of 1" under "Issue",
- the section "Steps" becomes "Phases", with one heading and one empty checkbox for each area, and a comment that says to delete the ones the work does not touch.

`.plans/README.md` and its original name both forms of a file name.

## Phases

### DevOps

- [ ] The Dev Bible, its copy in `CLAUDE.md`, the template and `.plans/README.md` with their originals
- [ ] This plan moves to the archive

### QA and testing

- [ ] `bash scripts/tests/run.sh` passes
- [ ] `bash scripts/sync-standards.sh --check` prints no `DRIFT ./` line

One pull request, `docs(standards): plan in phases and numbered parts`, about 50 lines. It comes after the pull request for `plan-links.md`, which changes the same lines.

## Done when

- The checks above pass.
- Every rule above is in the Dev Bible once, and the template follows all of them.
- A search for "last pull request of the feature" finds nothing outside `.plans/`.

## Decisions

- Phases by area group the checklist. They do not decide the split into plans: a numbered plan can touch several areas, so that each part works on its own.
- The next plan starts once the pull request of the one before is open, not merged, so that work goes on during a review.
