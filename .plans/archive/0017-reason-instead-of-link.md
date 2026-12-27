# A reason instead of a link for small changes

- Issue: none of its own. Part of #17, the reviewer's issue
- Status: Done
- Started: 2026-12-26

## Goal

A small fix, a chore or a docs change may give its reason in the description, with no issue and no plan link. The reviewer accepts that.

The plan on plan links (`0017-plan-links.md`) left this open for the owner. Without the rule, a small change such as pull request 19 or 20 is blocked only because it links nothing.

## Out of scope

- Features. A feature still links its issue or its plan.
- A limit in lines for "small". The reviewer judges it from the diff.
- A new check in CI.

## Approach

- `standards/dev-bible.md` and its copy in `CLAUDE.md`, "Branches and pull requests": the line on links gets one more sentence, "A small fix, a chore or a docs change may give its reason in the description instead." It also gives the form of a link to a plan in paramorph-studio, `paramorph-studio/.plans/proof-match-score.md`: a bare path could not be told from a missing plan of the same repo.
- The same files, "Planning": "Fixes, chores and docs changes need no plan" becomes "Chores, docs changes and small fixes need no plan. A larger fix, a refactor or a test change needs one only when it links no issue.", so both lines say the same.
- The same files, "Planning": "The last pull request of a plan moves it to `.plans/archive/`", because work that is not a feature has plans too.
- The pull request template, `.plans/README.md` and their originals in `standards/sync-to-all-repos/` say the same.
- The prompt in `reviewer/services/claude/reviewPrompt.ts` gets one line with the same rule, so it also holds in repos whose Dev Bible is not synced yet. The kind and the size of a change are judged from the diff, never from the title or the branch name: a feature titled `chore:` still needs its link. A description with neither a link nor a reason is still a finding, and so is a feature, a larger fix, a refactor or a test change without a link. The line on links also gives the form of a link to a plan in paramorph-studio, active or archived.
- `reviewer/README.md` describes the rule and the dry-run cases.

## Steps

- [x] 1. `feat(standards): let small changes give their reason in the description` (about 300 lines, almost two thirds of them for the dry runs). All of the above, the unit tests and the dry-run cases. It comes after pull request 27.

## Done when

- `bash standards/scripts/tests/run.sh` and `npm test` in `reviewer/` pass. One unit test pins each of the four rules in the prompt.
- The dry-run cases `plan-link` and `missing-plan` are features, because a small fix no longer has to link anything. `plan-link` is approved with the new Dev Bible and with the one on `main`. `missing-plan` adds a plan of its own but links another one that does not exist, and gets "request changes".
- A new case, `small-fix`, gives its reason and links nothing, and is approved, with the new Dev Bible and with the one on `main`. A second one, `small-fix-without-reason`, gives neither and gets "request changes". `clean-change` is still approved.
- A third one, `feature-as-chore`, adds a function under a `chore` title, gives a reason and links nothing, and gets "request changes".
- Every dry-run case ran once with the final wording. The pull request lists the results.
- `bash standards/scripts/sync-standards.sh --check` prints no `DRIFT ./` line.

## Decisions

- The rule itself is the owner's decision. The owner opens no issues for now, and a plan for each small fix would be longer than the fix.
- The prompt line has no end date. It repeats the Dev Bible once every repo is synced, and does no harm then.
