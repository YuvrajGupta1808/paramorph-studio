# A reason instead of a link for small changes

- Issue: none of its own. Part of #17, the reviewer's issue
- Status: Done
- Started: 2026-12-26

## Goal

A small fix, a chore or a docs change may give its reason in the description, with no issue and no plan link. The reviewer accepts that.

The plan on plan links (`0017-plan-links.md`) left this open for the owner. Without the rule, a small change such as pull request 19 or 20 is blocked only because it links nothing.

## Out of scope

- Features. A feature still links its issue or its plan.
- A limit in lines for "small". The reviewer judges it from the change.
- A new check in CI.

## Approach

- `standards/dev-bible.md` and its copy in `CLAUDE.md`, "Branches and pull requests": the line on links gets one more sentence, "A small fix, a chore or a docs change may give its reason in the description instead." It also gives the form of a link to a plan in paramorph-studio, `paramorph-studio/.plans/proof-match-score.md`: a bare path could not be told from a missing plan of the same repo.
- The same files, "Planning": "Fixes, chores and docs changes need no plan" becomes "Chores, docs changes and small fixes need no plan. A larger fix needs one only when it links no issue.", so both lines say the same.
- The pull request template and its original in `standards/sync-to-all-repos/` say the same, with that form. `.plans/README.md` does not ask for a link, so it stays.
- The prompt in `reviewer/services/claude/reviewPrompt.ts` gets one line with the same rule, so it also holds in repos whose Dev Bible is not synced yet. A description with neither a link nor a reason is still a finding, and so is a feature without a link.
- `reviewer/README.md` describes the rule and the dry-run cases.

## Steps

- [x] 1. `feat(standards): let small changes give their reason in the description` (about 350, two thirds of it for the dry runs). All of the above, the unit tests and the dry-run cases. It comes after pull request 27.

## Done when

- `bash scripts/tests/run.sh` and `npm test` in `reviewer/` pass. One unit test pins each of the three rules in the prompt.
- The dry-run cases `plan-link` and `missing-plan` are features, because a small fix no longer has to link anything. `plan-link` is approved with the new Dev Bible and with the one on `main`. `missing-plan` adds a plan of its own but links another one that does not exist, and gets "request changes".
- A new case, `small-fix`, gives its reason and links nothing, and is approved. A second one, `small-fix-without-reason`, gives neither and gets "request changes".
- Four more cases, put off in earlier pull requests, get the expected result. `wrong-answer`: a comment says that a missing test is there. `removed-note`, `moved-note` and `loaded-note`: a change removes the README's hidden note, moves it, or lets an AI load it.
- Every dry-run case ran once with the final wording. The pull request lists the results. `clean-change` is still approved.
- `bash scripts/sync-standards.sh --check` prints no `DRIFT ./` line.

## Decisions

- The rule itself is the owner's decision. The owner opens no issues for now, and a plan for each small fix would be longer than the fix.
- The prompt line has no end date. It repeats the Dev Bible once every repo is synced, and does no harm then.
