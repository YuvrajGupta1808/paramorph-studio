# Backend: Paramorph Code Reviewer

## Today

`reviewer/services/claude/reviewPrompt.ts` knows a plan only as one file in `.plans/`. Its exception for text that instructs an AI covers `CLAUDE.md`, `.claude/` and prompts in code, but not a skill's source in `paramorph-skills`.

## What changes

- The prompt gets: "A plan may be a folder in .plans/ with a README.md and a file for each area, or a single file, also when the Dev Bible names only a file and TEMPLATE.md. A link may name the folder or a file in it. A TODO may name either, with or without the number. From another repo, paramorph-studio/.plans/<folder>/, paramorph-studio/.plans/archive/<folder>/ and TODO(paramorph-studio/<folder>) count too."
- The exception for instruction files also names `skills/<name>/` in `paramorph-skills`, and only there.
- `chooseEffort.ts` leaves `.plans/` out of its word lists. Otherwise a plan with a file `database.md` or `security.md` is reviewed at max effort for its name alone.
- `reviewer/README.md` says the same in its lines on plans, instruction files and effort, and in the table of dry runs.

No protected file changes.

## How it is tested

- `reviewPrompt.test.ts`: one test for each new rule. `chooseEffort.test.ts`: `.plans/0052-example/database.md` stays at `xhigh`, and `repositories/database.md` does not.
- Dry runs: `plan-link` gets a twin whose plan is a folder and which passes. A skill's source in `paramorph-skills` passes, and the same text in another repo is a critical finding. All other cases still pass.

## What can go wrong

- The prompt gets longer and Claude overlooks another rule. The dry runs cover the other rules.
- The installed reviewer does not know the folder until it is set up again, so its setup runs right after the merge. The pull request says so.
- Steps 7, 10 and 11 of `0017-reviewer-comment-format.md` change the reviewer too. They start after this one is merged.
