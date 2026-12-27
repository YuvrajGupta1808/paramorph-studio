# Paramorph Code Reviewer: review effort by change

- Issue: #17 (the reviewer's issue, still open; this work has none of its own)
- Status: Done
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

| The change | Effort |
| --- | --- |
| At least 500 changed lines, additions and deletions together. A moved file counts twice, once removed and once added | `max` |
| The diff was cut to fit the prompt | `max` |
| Very important, as below | `max` |
| Anything else | `xhigh` |

A change is very important when one of these is true. The match ignores case, with the one exception in the last row, and a deleted or moved file counts under its old path too.

| Kind | How the code tells |
| --- | --- |
| Approval rules, workflows, licenses | `isProtectedPath` says so |
| What reviews and merges follow | The root `CLAUDE.md`. In `standards/`: `ci-variables/`, `config.sh`, `dev-bible.md`, `github-settings/`, `scripts/configure-github.sh` and `scripts/lib/repos.sh`. In `reviewer/services/`: `claude/`, `workspace/`, `install/claudeDenyRules.ts` and `review/chooseEffort.ts` |
| Sign-in and security, by repo | Every change in `paramorph-identity` (sign-in and accounts) and `paramorph-infra` (the cloud setup) |
| Sign-in and security, by path | What the Dev Bible's security section names, and the settings of agents. Without its hyphens and underscores, the path contains `.claude/`, `.env`, `.mcp.json`, `apikey`, `auth`, `connectionstring`, `cookie`, `credential`, `crypt`, `csrf`, `forgery`, `jwt`, `keychain`, `login`, `logout`, `password`, `permission`, `privatekey`, `saniti`, `secret`, `secur`, `session`, `signin`, `signout`, `token`, `upload` or `validat` |
| Lost data, by path | Without its hyphens and underscores, the path contains `backup`, `database`, `delet`, `migrat`, `save`, `seriali` or `storage`, or the path has a folder `repositories`, or it ends in `Repository.cs` or `.sql` |
| Lost data, by content | The diff shows a statement that deletes stored data: SQL `DELETE FROM`, `TRUNCATE TABLE`, `DROP` with a word such as `TABLE`, or `DROP` and `TRUNCATE` alone in capitals only, because both are ordinary words too, `File.Delete` or `Directory.Delete` in C#, or a deletion in browser storage such as `localStorage.clear`. Lines around a change count too, because a changed `WHERE` can stand under an unchanged `DELETE FROM` |

Code:

- `models/reviewEffort.ts` (new): the type `ReviewEffort`, `"max"` or `"xhigh"`.
- `services/review/chooseEffort.ts` (new): `chooseEffort(changeSet, repository)`, both tables.
- `services/review/assessChange.ts`: chooses the effort and passes it to Claude. This file is protected, so the pull request waits for the owner's `accept`.
- `services/claude/claudeCodeReviewer.ts` and `models/claudeUsage.ts`: `review` and `claudeArguments` take the effort. The usage that `review` returns holds it, and the message of a timeout names it. `CLAUDE_TIMEOUT_MILLISECONDS` goes from 25 to 50 minutes.
- `services/review/readingSummary.ts`: the line for the log names the effort, for example "Claude took 90 s at xhigh effort". The review on GitHub does not show it.
- `tests/integration/dryRuns.ts`: prints the effort of each case.

## Steps

- [x] Choose the effort, pass it on, log it, test it, and describe it in `reviewer/README.md`. One pull request, which also moves this plan to the archive.

## Done when

- Unit tests cover 499 and 500 lines, a cut diff, each row of the second table, upper case, and ordinary small changes, which stay at `xhigh`. One checks that each file and folder named in the code exists.
- A test shows that `assessChange` hands the chosen effort to Claude, and one that both values reach the arguments of Claude Code.
- The dry runs pass. `loaded-note` changes `CLAUDE.md` and runs at `max`, every other case at `xhigh`. The figures in the README come from this run.

The new version works once the installed copy is updated, as the README's "Update the installed copy" says.

## Decisions

- 2026-12-27: all 20 dry runs passed in one run, 19 of them at `xhigh`. That shows no loss for the planted mistakes, and says little about mistakes in larger changes.
- 2026-12-27: the owner asked for `xhigh` for small changes and `max` for large and very important ones, because most errors happen in large changes.
- 2026-12-27: large starts at 500 lines, the owner's suggestion. 15 of the 64 pull requests merged so far in `paramorph-studio`, `paramorph-app` and `paramorph-core` have that many, counted as the reviewer counts: a moved file twice.
- 2026-12-27: what reviews and merges follow is on the list, though the owner named only the approval rules. The Dev Bible, the prompt and the merge settings decide what gets approved and merged just as much. The cost: of the last 19 small pull requests in this repo, about 11 would get `max` instead of 4. All other code of the reviewer stays out, or nearly every small fix of it would get `max`.
- 2026-12-27: the path and the diff decide, never the title, the description or the branch name, because the author could lower the effort with those. A false match costs only time and tokens. So exact copies of the standards count here too, although they do not count as protected.
- 2026-12-27: a security change in a file whose path does not say so, outside the two repos, gets `xhigh` when it is small. A list of words for the content of security code would match almost everything.
- 2026-12-27: the lists of words and files are not complete, and more are added only when a real change shows the need. A change that they miss still gets a full review, at `xhigh`, and every further entry raises changes that need no `max`. All of `standards/`, for example, would raise 14 of the last 19 small pull requests in this repo.
- 2026-12-27: a deleted file in TypeScript or shell does not count as lost data. In the merged pull requests every such line was about a temporary folder, a lock file or the installed copy.
- 2026-12-27: the pattern for the content allows only white space and the sign of a diff line between two words. With `.*` there, one long line kept the reviewer busy for 23 seconds, and every review of the poll shares that process.
- 2026-12-27: a target branch `main` does not raise the effort. The owner's list names what a change touches, not where it goes.
- 2026-12-27: the owner agreed to raise the time limit. It is 50 minutes for both efforts, one number. The longest review so far, pull request 47 with 5,123 changed lines, took 1,435 of the 1,500 seconds, and pull requests have no size limit any more. 50 minutes is about twice that. The cost: a run that hangs holds one of the 12 places, the lock of its pull request and an update of the installed copy for up to 50 minutes, and three timeouts take 150 minutes before the pull request says that the review could not finish.
