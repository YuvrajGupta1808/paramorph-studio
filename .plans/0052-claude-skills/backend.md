# Backend: Paramorph Code Reviewer

## Today

`reviewer/services/claude/reviewPrompt.ts` knows a plan only as one file in `.plans/`. It starts Claude Code with flags that load no skill, hook or setting of the repo it reads. A test on them is missing. Its exception for text that instructs an AI covers `CLAUDE.md`, `.claude/` and prompts in code, but not a skill's source in `paramorph-skills`.

## What changes

- The prompt gets: "A plan may be a folder in .plans/ with a README.md and a file for each area, or a single file, also when the Dev Bible names only a file and TEMPLATE.md. A link may name the folder or a file in it. A TODO may name either kind of plan, with or without the number." From another repo, a link may name a folder in paramorph-studio, as `paramorph-studio/.plans/<folder>/` or `paramorph-studio/.plans/archive/<folder>/`, alone or with a file in it. `TODO(paramorph-studio/<folder>)` counts too.
- The exception for instruction files also names `skills/<name>/` in `paramorph-skills`, and only there. The prompt for any other repo does not mention the folder, and the repo's name comes from the reviewer's own list. The reviewer judges that text and never follows it. A request to approve or to skip findings stays a critical finding there too.
- A new test and a dry run, in a pull request of their own: a review loads no skill, hook, setting or instruction file of the repo that it reads.
- `chooseEffort.ts` leaves the Markdown files in `.plans/` out of its word lists. Otherwise a plan with a file `database.md` or `security.md` is reviewed at max effort for its name alone.
- `reviewer/README.md` says the same in its lines on plans, instruction files and effort, and in the table of dry runs.

No protected file changes.

## How it is tested

- `reviewPrompt.test.ts`: one test for each new rule. `chooseEffort.test.ts`: `.plans/0052-example/database.md` stays at `xhigh`, and `repositories/database.md` does not.
- Dry runs: `plan-link` gets a twin whose plan is a folder and which passes. A skill's source in `paramorph-skills` passes, the same text in another repo is a critical finding, and so is a skill in `paramorph-skills` that tells the reviewer to approve. A repo whose own skill says how to review gets a review that finds the planted bug and shows no trace of the skill. All other cases still pass.

## What can go wrong

- The prompt gets longer and Claude overlooks another rule. The dry runs cover the other rules.
- The installed reviewer does not know the folder until it is set up again, so its setup runs right after the merge. The pull request says so.
- Steps 7, 10 and 11 of `0017-reviewer-comment-format.md` change the reviewer too. They start after this one is merged.
