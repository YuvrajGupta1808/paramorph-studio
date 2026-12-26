# Plans with phases and numbers

- Issue: none of its own. Part of #17, the reviewer's issue
- Status: Active
- Started: 2026-12-25

## Goal

Every plan groups its checklist into phases by area. Large work is split into numbered plans, and each numbered plan is one pull request.

Today the template has one flat list of steps, and nothing says when a plan is too large. A plan with many steps then lives through many pull requests, and nobody sees at a glance which part is being built.

## Out of scope

- Plans started before 2026-12-26 keep their steps.
- A check in CI for the size or the phases of a plan.
- When a pull request may link a plan instead of an issue. That is `plan-links.md`, on its own branch.

## Approach

### The rules

The section "Planning" in `standards/dev-bible.md`, and its copy in `CLAUDE.md`, gets these rules:

- A plan groups its checklist into phases by area, such as Database, Backend, Frontend, DevOps, and QA and testing. A phase the work does not touch is left out. Plans started before 2026-12-26 keep their steps.
- Planned work that would come to about 3,000 changed lines or more is split into numbered plans before it starts: `proof-match-score-1.md`, `proof-match-score-2.md`. With an issue, its number still comes first: `0012-proof-match-score-1.md`. A plan that grows to that size keeps what is done, and the rest moves to the next plan.
- Each numbered plan is one pull request and works on its own. Its goal says which part of the whole it is.
- Numbered plans of the same work are built in order, one at a time. When a plan's checklist is done, it is committed and its pull request is opened. Then the next plan starts.
- A plan that needs unmerged code starts from that code's branch. Once that is merged, rebase only the new commits onto `develop`, then open the pull request.
- The pull request that finishes a plan moves that plan to `.plans/archive/`.

The last rule replaces "The last pull request of the feature moves the plan to `.plans/archive/`". For work with a single plan the two mean the same. The rule on what a plan states says "the phases" instead of "the steps".

### The template

`.plans/TEMPLATE.md` and its original in `standards/sync-to-all-repos/.plans/` change in one place: the section "Steps" becomes "Phases", with one heading and one empty checkbox for each area, and a comment that says to delete the ones the work does not touch.

Four more files still hold the old rule on the archive or the old file name:

- `.plans/README.md` and its original name both forms of a file name, and say that a plan is moved "by the pull request that finishes it".
- `.github/pull_request_template.md` and its original say: "If this finishes a plan, that plan moved to `.plans/archive/`".

## Phases

### DevOps

- [ ] The Dev Bible, its copy in `CLAUDE.md`, the template, `.plans/README.md` and the pull request template with their originals
- [ ] This plan moves to the archive

### QA and testing

- [ ] `bash scripts/tests/run.sh` passes
- [ ] `bash scripts/sync-standards.sh --check` prints no `DRIFT ./` line. Once pull request 20 is merged, both scripts are in `standards/scripts/`

One pull request, `docs(standards): plan in phases and numbered parts`, about 60 lines. It comes after the pull request for `plan-links.md`, which changes the same lines.

## Done when

- The checks above pass.
- Every rule above is in the Dev Bible once, and the template follows all of them.
- A search for "last pull request of the feature" and "finishes a feature" finds nothing outside the plans.

## Decisions

- Phases by area group the checklist. They do not decide the split into plans: a numbered plan can touch several areas, so that each part works on its own.
- The next plan starts once the pull request of the one before is open, not merged, so that work goes on during a review.
- The owner asked for phases by area and for numbered plans at about 3,000 lines. Leaving out unused phases and the area "Frontend" are suggestions the owner has not confirmed.
- The other repos get the rules with the next sync, like every change to the Dev Bible.
