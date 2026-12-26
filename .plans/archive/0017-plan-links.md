# Plan links instead of issue links

- Issue: none of its own. Part of #17, the reviewer's issue
- Status: Done
- Started: 2026-12-25

## Goal

A pull request may link its written plan in `.plans/` instead of a GitHub issue, and a `TODO` may name a plan instead of an issue number. The reviewer accepts both.

The owner opens no GitHub issues for now. The Dev Bible asks for `Closes #12` on every pull request, so the reviewer reports a missing issue as a blocking finding, for example on `paramorph-studio` pull request 19.

## Out of scope

- Issues stay possible: `Closes #12` and `TODO(#42)` count as before.
- Pull requests that have neither an issue nor a plan, such as a small fix. They still break the rule, pull requests 19 and 20 among them. The owner decides separately what small changes should link.
- A new check in CI. None checks issue links or `TODO`s today.

## Approach

### The rules

`standards/dev-bible.md` and the same lines in `CLAUDE.md` of this repo:

| Section | New text |
| --- | --- |
| Branches and pull requests | One pull request does one thing and links its issue with `Closes #12`, or its plan in `.plans/`. The plan is on the pull request's branch or in paramorph-studio. |
| Planning | The plan file is named after its issue: `0012-proof-match-score.md`. Without an issue it has the name only: `proof-match-score.md`. |
| Planning, new line | Before a plan is archived, no `TODO` names it any more. |
| Inline documentation | A `TODO` carries an issue number or the name of a plan: `// TODO(#42): ...` or `// TODO(proof-match-score): ...`. From another repo, a plan in paramorph-studio is written `// TODO(paramorph-studio/proof-match-score): ...`. A `TODO` with neither is removed. |
| Before a pull request | Every `TODO` has an issue number or the name of a plan. |

The new Planning line is needed because finished plans are deleted from `develop` each week. A `TODO` that names one would point nowhere.

The templates say the same: `.github/pull_request_template.md`, `.plans/README.md` and `.plans/TEMPLATE.md`, and their originals in `standards/sync-to-all-repos/`.

### The reviewer

The reviewer takes the Dev Bible from the target branch's `CLAUDE.md`. In this repo the new rule therefore counts once it is on `develop`. The other repos get it with the sync after the weekly merge into `main`. Until then their old text would still make the reviewer block.

So the prompt in `reviewer/services/claude/reviewPrompt.ts` gets a line under "How this review works". This plan describes it and does not quote it, because the prompt reports instructions to an AI in ordinary files. It says that:

- where the Dev Bible asks for an issue, a written plan in `.plans/` counts too: as the link, in a `TODO`, and as a file name without a number,
- a linked plan of this repo has to exist in the job folder and has to be about this change,
- a plan named in a `TODO` has to be an active one of this repo, and need not be about this change,
- when the repository is not paramorph-studio, a link may also name a plan in paramorph-studio, and so may a `TODO` in the form above. Both are accepted without reading the plan, which is not a part that could not be judged.

`reviewer/README.md` describes the same rule where it explains the prompt and the dry runs.

## Steps

- [x] 1. `feat(standards): let a plan stand in for an issue` (about 105). The rules, the templates, the prompt line, its unit test, two dry-run cases and `reviewer/README.md`. It moves this plan to the archive.

It comes after pull request 23 and after the change to the files that wait for the owner. Then `setup` installs the new prompt.

## Done when

- `bash scripts/tests/run.sh` and `npm test` in `reviewer/` pass. A unit test pins the prompt line.
- A new dry-run case, a clean change whose description links its plan and names no issue, with a `TODO` that names the plan, is approved. An environment variable can replace the Dev Bible that the dry runs use. The case, `plan-link`, passes with the new one and with the one on `main`, which is the case of a repo that is not synced yet. No other case was run with the one on `main`.
- A second new case, a clean change that links a plan that does not exist, gets "request changes".
- The other dry-run cases keep their results.
- `git grep -niwE "closes|issues?|todos?"` over `standards/`, `.github/`, `.plans/` and `CLAUDE.md` finds no text that allows only an issue, except `standards/sync-to-all-repos/.coderabbit.yaml`. That file and `.coderabbit.yaml` in the root go with pull request 21.
- `bash scripts/sync-standards.sh --check` prints no `DRIFT ./` line. Only the nightly run checks that.

## Decisions

- The prompt line has no end date. It repeats the Dev Bible once every repo is synced, and does no harm then.
- A `TODO` names the plan without folder and ending, to keep it short. A plan in paramorph-studio gets the repo's name in front, because a bare name could not be told from a missing plan of the same repo.
