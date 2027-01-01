# Claude skills for plans and commits

- Issue: #52
- Status: Active
- Started: 2026-12-27

## What was asked

In the owner's words, on 2026-12-27:

> I personally like it to write a plan in such a way. What changes are they making in database? What changes are they making in infra? What changes are they making in API? What changes are they making in UI, backend, and so on? And then upload a file for that change in the plans. Like issue number should be the folder number, and then all these files should come as plans in that. [...] and then upload the plan and then keep testing it.

> Second is I would like a pre-commit skill. Like our dev Bible has a lot of rules that AIs keep forgetting it, but if we force those through a skill, we will burn up less tokens when we do review.

> Then the third skill is plan review skill, which will be used by a plan checker overall.

> Ideally, I would like you to build a repo for Claude skills and then upload all kind of different skills over there and then link that repo to Studio.

> pre-commit skill is something I would like to have as a hook, because that will ensure that we don't give a reviewer that effort to actually find out those errors.

Answers to questions, the same day: the hook comes to all nine repos at once. The new repo is public under the MIT license. The Dev Bible gets no new lines for this. "Keep testing it" means that each part of a plan is tested as it is built.

## Goal

The repo `paramorph-skills` holds the skills `pre-commit`, `review-plan` and `write-plan`, and every Paramorph repo has them. A push by Claude is refused until the pre-commit skill has checked the change. A plan is a folder that a person can read on GitHub, with one file for each area that changes.

## What changes, by area

| Area | Change |
| --- | --- |
| [Backend](backend.md) | Paramorph Code Reviewer accepts a plan that is a folder, judges a skill's text as a skill, and a test holds the flags that keep skills out of a review |
| [Infra](infra.md) | The new repo, two git hooks, and the sync that brings all of it to every repo |
| [Skills](skills.md) | Three new skills in `paramorph-skills` |
| API, database, UI | No change |

## Out of scope

- New lines in the Dev Bible, also in its section on planning. The owner decided this on 2026-12-27. It goes on naming a single file and `TEMPLATE.md`, and both stay valid. `.plans/README.md` says that a plan may also be a folder.
- Commits that a person makes outside Claude Code. CI and the reviewer still check them.
- Moving other skills into the new repo, such as `technical-writing`.
- Plans that are already active. They keep their single file.

## Pull requests, in order

- [x] `paramorph-studio`: the reviewer's list names the new repo (#55)
- [x] 1. `paramorph-studio`, in two pull requests. See [backend](backend.md)
  - [x] The reviewer knows plan folders and the skills repo
  - [x] A test holds the flags that keep skills and hooks out of a review, and the dry runs notice a hook that runs
- [x] 2. `paramorph-skills`: the shared files, then `CLAUDE.md`, as in "Adding a repo". Without a `CLAUDE.md` the reviewer judged nothing there
- [ ] 3. `paramorph-skills`: the skill `pre-commit` with its scripts, its hooks and the settings that switch them on
- [ ] 4. `paramorph-studio`: the submodule, its row in the README and its place in the reviewer's test, and the sync of the skills, the hooks and the settings
- [ ] 5. `paramorph-skills`: the skill `review-plan`
- [ ] 6. `paramorph-skills`: the skill `write-plan`, which uses `review-plan`
- [ ] 7. `paramorph-studio`: the last two skills through the sync
- [ ] 8. `paramorph-studio`: this plan moves to the archive, once the weekly sync has brought the hooks to all repos

3 is built meanwhile as a draft. It goes to the reviewer once the first part of 1 is merged and the reviewer is set up again. The other repos get everything with the weekly sync, paramorph-studio's `main` first.

## Done when

- In a new session in each repo on the reviewer's list, a push with an unchecked commit is refused, and the same push passes after the skill has run.
- A mistake planted for each rule of the script is found, also in a file name with a space, on macOS and on Linux. The script reports nothing on the 110 own commits so far except the fake keys in two old tests.
- `pre-commit` finds the mistakes planted for the points that need judgement.
- `review-plan` finds the mistakes planted in a copy of this plan.
- "plan ..." in a new session makes Claude load `write-plan`, and the plan stands as a folder on GitHub.
- The reviewer's tests, the script tests and the dry runs pass.

## Decisions

- 2026-12-27: the folder is `0052-claude-skills`, the number first and then a short name, so that a person can tell plans apart.
- 2026-12-27: `README.md` is the overview, because GitHub shows it when somebody opens the folder.
- 2026-12-27: the names avoid `plan` and `review`, which Claude Code uses for commands of its own.
- 2026-12-27: this replaces the draft on `feature/numbered-plans`.
- 2026-12-27: copies through the sync, not a plugin. A plugin has to be installed by hand in each clone and does not reach cloud sessions, and nothing reports when it is missing.
- 2026-12-27: real git hooks, not a `PreToolUse` hook of Claude Code. In trials the latter saw an empty change for `git add x && git commit`, checked the wrong repo for `git -C folder commit`, and let the command through when it broke.
- 2026-12-27: the script runs at each commit and the skill is required at each push. Pull requests 19 to 51 had 628 commits for 165 reviews, so a skill at each commit would run about four times as often. At the push it sees the whole branch, as the reviewer does.
- 2026-12-27: the push looks at every commit that no remote has yet, not at the newest one only. Otherwise a merged local branch could bring in commits that nobody checked.
- 2026-12-27: a check that breaks refuses a push but not a commit. Only the push makes a change public.
- 2026-12-27: git runs a copy of the hooks from `origin/develop`, outside the work tree, and a `SessionStart` hook makes that copy. The first version of this plan pointed git at the folder in the work tree. The repos are public, so a branch from a fork could then have run its own code on the computer that checks it out.
- 2026-12-27: the reviewer never uses these skills or their hooks, as the owner decided. It keeps its own way of working. Its flags already keep out every skill, hook and setting of the repo that it reads. A unit test checks that they are passed. The second part of pull request 1 makes that test exact and adds a skill and a hook to the dry runs.
- 2026-12-27: the reviewer does review pull requests in `paramorph-skills`, as the owner decided. Nothing is merged there before its App reaches the repo and it has reviewed the change.
- 2026-12-27: the script alone saves little. Of the reviewer's 164 blocking findings so far it would have caught none. The skill's own reading has to do that, and the hook makes sure that it happens.
