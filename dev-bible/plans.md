# Plans

Every feature starts as a plan in the repo it belongs to. The plan is written before the code and travels with it in git.

## Layout

```text
.plans/
  0012-proof-match-score.md     an active plan
  README.md
  TEMPLATE.md
  archive/
    0007-step-file-upload.md    a finished plan
```

## Rules

**PLAN-1. Every `feature/*` pull request touches a plan.** The first pull request of a feature adds the plan. Later ones update it. *Enforced by: CI.*

**PLAN-2. One plan covers one feature in one repo.** A feature that spans repos gets one plan per repo, plus a short parent plan in `paramorph-studio` that links them. *Enforced by: Review.*

**PLAN-3. A plan is named after its issue.** The file name is the issue number padded to four digits, then a short name: `0012-proof-match-score.md`. *Enforced by: Review.*

**PLAN-4. The pull request that finishes a feature archives its plan.** Move the file to `.plans/archive/` with `git mv` in that same pull request, and set its status to Done. *Enforced by: Review.*

**PLAN-5. An active plan is true.** If the approach changes while you build, update the plan in the same pull request. A plan that no longer matches the code is worse than no plan. *Enforced by: Review.*

**PLAN-6. An archived plan is never edited.** It records what was decided at the time. A change of mind is a new plan. *Enforced by: Review.*

**PLAN-7. Keep few plans active.** Two or three per repo at most. Finish and archive before starting more. *Enforced by: Review.*

## The life of a plan

1. Open an issue for the feature.
2. Cut `feature/<name>` from `develop`.
3. Copy `.plans/TEMPLATE.md` to `.plans/<issue>-<name>.md` and fill it in.
4. Build the feature. Tick steps off in the plan as they land.
5. In the last pull request, move the plan to `.plans/archive/`.

## What a plan contains

The template has these sections:

- **Goal**: one or two sentences on what will be true when this is done.
- **Out of scope**: what this plan deliberately leaves alone.
- **Approach**: how it will be built, and which existing code it reuses.
- **Steps**: a checklist, each step small enough for one pull request.
- **Done when**: the checks that prove it works.
- **Decisions**: choices made along the way and the reason for each.

Fixes, chores and docs changes do not need a plan.
