# Paramorph Code Reviewer: review effort by change

- Issue: #17 (the reviewer's issue, still open; this work has none of its own)
- Status: Active
- Started: 2026-12-27

## Goal

A small change is reviewed at extra high effort (`xhigh`). A large change, and a very important one of any size, is reviewed at `max`. The prompt, the tools, the model and the rules for the verdict stay the same. Every review gets a longer time limit, because the largest ones at `max` nearly run out of it.

## Out of scope

- The model and the 60-turn limit.
- A setting for each repo, and a choice of the effort by hand.
- Letting Claude, the author or the text of the pull request choose the effort.
- Which files wait for the owner. `protectedPaths.ts` does not change.

## Approach

All paths are under `reviewer/` unless they start with another top-level folder. The work builds on pull request 47, which changes the same files, and its pull request opens after 47 is in `develop`.

| The change, first match wins | Effort |
| --- | --- |
| The diff was cut to fit the prompt | `max` |
| At least 500 changed lines, additions and deletions together | `max` |
| Very important, as below | `max` |
| Anything else | `xhigh` |

A change is very important when one of these is true. The match ignores case, and a deleted or moved file counts under its old path too.

| Kind | How the code tells |
| --- | --- |
| Approval rules, workflows, licenses | `isProtectedPath` says so |
| What every later review follows | `CLAUDE.md` in any folder, `standards/dev-bible.md`, everything in `reviewer/services/claude/`, and the two new files below |
| Sign-in and security, by repo | Every change in `paramorph-identity` (sign-in and accounts) and `paramorph-infra` (the cloud setup) |
| Sign-in and security, by path | The path contains `auth`, `cookie`, `credential`, `crypt`, `csrf`, `jwt`, `keychain`, `login`, `password`, `permission`, `secret`, `secur`, `session`, `sign-in` or `signin`, `token` or `upload` |
| Lost data, by path | The path contains `backup`, `delet`, `migrat`, `save` or `storage`, has a folder `repositories`, or ends in `.sql` |
| Lost data, by content | An added or removed line has a statement that deletes stored data: SQL `DELETE FROM`, `DROP` or `TRUNCATE`, a file deletion in TypeScript, C# or shell, or a browser storage deletion |

Code:

- `models/reviewEffort.ts` (new): the type `ReviewEffort`, `"max"` or `"xhigh"`.
- `services/review/importantChange.ts` (new): `isImportantChange(changeSet, repository)`, the second table.
- `services/review/chooseEffort.ts` (new): `chooseEffort(changeSet, repository)`, the first table.
- `services/review/assessChange.ts`: chooses the effort and passes it to Claude. This file is protected, so the pull request waits for the owner's `accept`.
- `services/claude/claudeCodeReviewer.ts`: `review` and `claudeArguments` take the effort. The usage that `review` returns holds it, and the message of a timeout names it. `CLAUDE_TIMEOUT_MILLISECONDS` goes from 25 to 50 minutes.
- `services/review/readingSummary.ts`: the line for the log names the effort, for example "Claude took 90 s at xhigh effort". The review on GitHub does not show it.

## Steps

- [ ] Choose the effort, pass it on, log it, test it, and describe it in `reviewer/README.md`. One pull request, which also moves this plan to the archive.

## Done when

- Unit tests cover: 499 and 500 lines; a cut diff; each row of the second table; upper case; a deleting statement in a line that did not change, which does not count; and an ordinary small change, which stays at `xhigh`.
- A test shows that `assessChange` hands the chosen effort to Claude, and one that both values reach the arguments of Claude Code.
- The dry runs pass. Small cases run at `xhigh`. A new case with a planted bug in a sign-in file runs at `max`. The figures in the README come from this run.

## Decisions

- 2026-12-27: the owner asked for `xhigh` for small changes and `max` for large and very important ones, because most errors happen in large changes.
- 2026-12-27: large starts at 500 lines, the owner's suggestion. 14 of the 64 pull requests merged so far in `paramorph-studio`, `paramorph-app` and `paramorph-core` have that many.
- 2026-12-27: not all of `reviewer/` is very important, only what the verdict depends on. Otherwise nearly every small fix of the reviewer would get `max`.
- 2026-12-27: the path and the diff decide, never the title, the description or the branch name, because the author could lower the effort with those. A false match costs only time.
- 2026-12-27: a sign-in change in a file whose path does not say so, outside the two repos, gets `xhigh` when it is small. A list of words for the content of security code would match almost everything.
- 2026-12-27: the content counts for deletions only, because a line that deletes can stand in any file. Among the 64 pull requests it alone raised one.
- 2026-12-27: a target branch `main` does not raise the effort. The owner's list names what a change touches, not where it goes.
- 2026-12-27: the owner agreed to raise the time limit. It is 50 minutes, for both efforts. The longest review so far, pull request 47 with 5,123 changed lines, took 1,435 of the 1,500 seconds, and pull requests have no size limit any more. 50 minutes is about twice that. One limit for both keeps the code simple: a run that hangs holds one of the 12 places longer, and nothing else waits for it.
