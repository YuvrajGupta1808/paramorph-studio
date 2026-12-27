# Backend: Paramorph Code Reviewer

## Today

`reviewer/services/claude/reviewPrompt.ts` tells Claude how a plan counts as a link: as a path in the description, as a name in a `TODO` "without folder and ending", and as a file in `job/.plans/` or its archive folder. A plan in paramorph-studio is `paramorph-studio/.plans/name-of-the-plan.md`.

## What changes

- A plan is a folder with a `README.md`, or a single file from before 2026-12-27. The link may name the folder or a file in it.
- A `TODO` names the folder without its number, or the file without its ending.
- In another repo, `paramorph-studio/.plans/name-of-the-plan/` counts as well as the form with `.md`.
- One new rule: a plan's table by area has to fit the change. A change to an area that the table lists as "No change" is a finding.
- `reviewer/README.md` says the same in its line on plans.

`chooseEffort.ts` needs no change: a path with `.claude/` is reviewed at max effort already.

## How it is tested

- `reviewPrompt.test.ts`: one assertion for each point above.
- Dry runs: `plan-link` gets a twin whose plan is a folder and which must pass, and one new case changes an area that its plan lists as "No change", which must be found. All other cases still pass.

## What can go wrong

- The prompt gets longer and Claude overlooks another rule. The dry runs cover the other rules.
- The installed reviewer does not know the folder until it is set up again. Until then a link to a folder can be reported as a missing plan. So the setup runs right after pull request 1 is merged, and the first pull request carries the plan in this folder and says so.

## Steps

- [ ] Prompt, README, unit tests and dry runs
- [ ] The reviewer's setup from the updated `develop`
