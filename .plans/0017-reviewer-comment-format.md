# Paramorph Code Reviewer, plan 2: comment format

- Issue: #17 (the reviewer's issue, still open; this work has none of its own)
- Status: Active
- Started: 2026-12-25
- Before this: plan 1, a reviewer, not a CI check. It is done, and [the README](../reviewer/README.md) describes the result

## Goal

Each review is one small summary comment with the verdict and the number of Critical, Warning and Suggestion findings. Each finding stands in a comment on the line it is about, or on the nearest one that can hold a comment, names its severity and category like "Critical (Security) - the problem", and says in plain words what to change. Critical and warning findings request changes; suggestions alone do not. Every finding, suggestions included, is fixed in the same pull request or rejected with a reason before the merge.

The [first real review](https://github.com/YuvrajGupta1808/paramorph-app/pull/17) shows the problem: 12 findings and 2 unjudged parts in one long comment, no inline comments, and one blocking finding about a description section that, in the reviewer's own words, "asks for nothing".

## Out of scope

- Hands-on testing in a sealed machine.
- Reading only the changed lines in later rounds.
- New Dev Bible rules. Plan 1 writes its lines about the reviewer, and the only severity they name is "suggestions".
- Saving the bot's sessions.
- The rule that every comment thread is resolved before a merge. The owner keeps it in every repo.
- Later, not in this round: a new review that starts by itself when someone replies to a finding, and follow-up comments for a review over the size limit.

## Approach

Claude still returns findings only, and fixed rules in code still decide. The finding gets a new shape, a new step places each finding, and the gateway learns to post inline comments. All paths below are under `reviewer/` unless they start with another top-level folder.

### What people see

The summary is the review's body. From step 8 on it lists a finding only when no thread can hold it:

```text
## Paramorph Code Reviewer: changes requested

🔴 Critical: 1, 🟡 Warnings: 3, 💡 Suggestions: 7

Could not be checked:
- The change: whether the published app links to an exact commit. No workflow in this repo publishes a build.

Reviewed locally by Claude (claude-sonnet-5-6, for small changes).
```

The commit is not in the text, because GitHub keeps it with the review. The target's commit, the time and the tokens go to `poll.log`.

An inline comment:

```text
🟡 Warning (Logic) - The warning tells the builder to skip the check it reports

Issue: after "uncommitted changes" it says to set the variable, which skips the check and publishes a wrong link.

Fix: say to commit and push first. Offer the variable only for builds without git.
```

- Order: the first line, then `Issue:`, then `Rule:` only when a Dev Bible rule is broken, then `Fix:`. A blank line separates them.
- No block quotes and no tables. A block quote (`>`) is what drew the "|" bar beside each finding on pull request 17.
- Every finding that a thread can hold is an inline thread of its own. One whose line is not in the diff sits on the nearest line of the same file that can hold a comment, and its text starts with "About line 12 of this file." One about a file without such a line, about the title, the description or the change as a whole sits on the first line of the change that can hold a comment, and starts with its file and line or with "About the whole change."
- A part with nothing to say is left out, so a clean change gets the heading, the counts, "No findings." and the last line.

| Case | Heading | Text under the counts |
| --- | --- | --- |
| Approved | approved | "No findings.", or nothing when there are suggestions |
| Changes requested | changes requested | Nothing |
| Waiting for the owner | waiting for the owner | The reasons `decideReview.ts` gives today |
| An exemption approved it | approved | The exemption's reason. No counts and no last line, because Claude read nothing |
| Accepted by the owner | accepted by the owner | No counts and no last line |
| The review could not finish | the review could not finish | That this review ended without a decision, that the reviewer's log has the error, and how to try again. No counts and no last line |

### Finding shape

`models/finding.ts`, the schema and hand-written checks in `services/claude/findingsSchema.ts`, and the prompt in `services/claude/reviewPrompt.ts` change together.

| Field | Rule |
| --- | --- |
| `severity` | `critical`, `warning` or `suggestion` |
| `category` | One of the 16: Alphabetization, Constants, Doc blocks, Documentation, Logic, Method length, Naming, Null safety, Prohibited patterns, Security, Shared component, Structure, Style, Tests, Variable placement, Visibility |
| `title` | The problem in plain words, 1 to 200 characters |
| `issue` | What is wrong and what it leads to, 1 to 1,500 characters |
| `rule` | The Dev Bible line, 1 to 500 characters, or null |
| `fix` | The smallest change that solves it, 1 to 1,000 characters |
| `file` | A changed file, or null for the title, the description or the change as a whole |
| `thread` | From step 10 on: the number of the App's own thread that this finding repeats, or null. A number that Claude was not given, that belongs to a finding about another file or that another finding already used counts as null, because rejecting it would throw away the whole review |
| `line` | A line in the head commit (the old file's line for a deleted file), or null. A line without a file is rejected |

What each severity means stands in the prompt, `services/claude/reviewPrompt.ts`.

`services/review/decideReview.ts` treats critical and warning alike: the review requests changes. Suggestions alone never do.

### Placing a finding

A new `services/review/placeFindings.ts` gives every finding a line of the change to stand on. A finding is listed in the main comment only when no thread can hold it. It decides from the `patch` of each file in GitHub's own `GET /pulls/{number}/files` answer, parsed by a new `services/review/commentableLines.ts`. The job folder's git diff cannot be used: it turns renames off, so it shows a renamed file as all new lines, and GitHub would refuse most of them.

The first row that fits decides:

| The finding | Goes to |
| --- | --- |
| From step 7 on: it is a suggestion in a later review, not on a line that changed since the last one. One without a line counts as that | Nowhere, and it is not counted |
| From step 10 on: it names a thread that is still open | Nowhere new: its thread is already there. The summary still counts it |
| Its line can carry a comment | That line. Side `LEFT` when the diff shows only removed lines of its file, as for a deleted one, else `RIGHT` |
| Its file has a line that can carry a comment | The nearest such line. The thread starts with "About line 12 of this file.", or "About this file." when the finding has no line |
| Everything else: no file, a file without a patch, a file outside the change | The first line of the change that can carry a comment. The thread starts with the file and line, or with "About the whole change." |
| The change has no line that can carry a comment, such as one that only renames files | Main comment |

Claude may report up to 200 findings, and each gets its thread.

From step 11 on, a finding that names a resolved thread starts with a link to that thread, wherever it goes. Two findings on one line are two threads: on pull request 24, six reviews named the same README line, each with a different finding.

A finding that is moved to another line always says so in its first sentence. On pull request 17 a finding without that sentence seemed to blame a plan line for a problem in the title.

The file list is read just before the existing "has the pull request moved?" check, so a new push starts the review again and never puts comments on the wrong lines. If it cannot be read, the review fails and the next poll tries again. A dry run opens no threads, so it does not read the list. The threads are read once, before Claude starts. If they cannot be read, the review fails and the next poll tries again, because Claude would repeat every rejected finding.

The worst findings are posted first. The list of protected files stays complete, because the owner decides from it.

The verdict and all comments go to GitHub in one request, so an approval can never appear without its findings.

### Secrets and escaping

One function, `services/review/findingText.ts`, writes a finding for both places, so neither can skip a step. Each value goes through these steps on its own, in this order:

1. `maskSecrets` on the title, issue, rule and fix; `maskSecretsInName` on file names. Masking runs first, before any escape can split a secret in two.
2. Line breaks and spaces become one space, and control characters become "?". A value can therefore start no heading, list, block quote or code block.
3. Backticks become single quotes, as today. This also stops a `suggestion` block, which GitHub offers as a one-click commit.
4. `&`, `<` and `>` become entities. The Markdown characters `\ [ ] ! * _ ~ |` get a backslash, so no link from brackets and no image is drawn. So do the colon of `://` and the dot of `www.`, so GitHub links no web address. A link would take the other backslashes into the address and lead to a wrong page. The address shows whole, and a copy of it is clean.
5. A zero-width space makes the rest inert. It goes after `@` before a letter or digit, after `#` before a digit, after `GH-`, before each `$`, into e-mail addresses and emoji codes, and before `issues/`, `pull/` and `discussions/` when a digit follows. The plan check rendered each of these through GitHub's Markdown API, except e-mail addresses and emoji codes, which step 12 still has to render: without it, they become a mention, a link, a formula or a picture.
6. Each entry under "Could not be checked" starts with fixed words, the file name or "The change:", so its text cannot start a heading, a list or a ticked box.

Severity and category come from fixed lists, never from Claude's text. The `path` sent with an inline comment is not masked: it must match GitHub's own path, and it comes from GitHub's file list.

### When GitHub refuses a comment

GitHub answers a comment on a line outside its diff with a 422 ([example](https://github.com/The-PR-Agent/pr-agent/issues/592)). Its docs do not say whether one such comment refuses the whole review. A test on 2026-12-27 showed that it does, and that nothing is stored.

1. The reviewer posts the review with all inline comments in one request.
2. If GitHub refuses it with a 422, or the last send leaves only a draft, the reviewer posts the review once more with every finding in the main comment and none inline.
3. If that also fails, the existing failure path runs: nothing is approved and the next poll tries again.

A lost answer is not a refusal. [Failures](../reviewer/README.md#failures) in the README covers it: the same review goes out again, with its threads, only when the first one did not arrive. When a 422 follows a lost answer, the reviews are read again before the form without threads is posted. A review with 60 comments got a 504 on 2026-12-27 although GitHub had stored it. GitHub may also cut a slow review off before it submits it, and only a draft is left. A review with many threads would then never arrive, so the draft is deleted and the form without threads goes out.

### Threads and what holds a merge

Every inline comment opens a thread, and the `develop` and `main` rulesets refuse a merge while any thread is open. The owner decided on 2026-12-25 to keep that rule. So a suggestion never changes the verdict, but its thread has to be answered and resolved like every other one.

- Whoever pushed the fix or wrote the answer resolves the thread afterwards. The App cannot: GitHub refuses that to an App without write access to code ([reproduced here](https://github.com/github/gh-aw/issues/35726)), and this App must not have it.
- A review runs again on every new head. The number in `thread` keeps it from opening the same thread twice.
- The App never replies in a thread. GitHub stores every reply as a review of its own, with the state `COMMENTED` and an empty text, on the newest commit: all 32 replies on pull request 18 are such reviews. In plan 1 the App's newest review is the verdict, so a reply after an approval would turn it into "waiting for the owner".
- The reviewer knows its own threads by the author's type, `Bot`, and login. The login is `paramorph-code-reviewer` in GraphQL and ends in `[bot]` in REST.
- Only a finding that GitHub refused as a thread, or one in a change without a commentable line, stands in the main comment. It is answered in a comment on the pull request.
- A thread whose finding is no longer reported stays open for a person. A finding Claude does not repeat is not proof of a fix.
- `waiting` keeps its list of pull requests held by open threads. It also shows the number of open threads for a pull request that waits for the owner.

### Answers in a thread

The whole way of one finding:

1. The reviewer opens a thread on the line.
2. The coding agent fixes the finding, or rejects it. It replies in that thread, "Fixed in `<commit>`: ..." or "Rejected: ..." with the reason, and then resolves the thread. A finding in the main comment is answered in a comment on the pull request.
3. The next review gets the threads that the App opened: a number, the file, the finding, whether it is resolved, and the replies, newest first. A thread that a newer thread of the App raised again is left out, so one finding never has two answers. Open threads come first, then the newest, up to 100. Each text is cut at 4,000 characters, like comments today. Everything is fenced data.
   - Only replies and comments whose `authorAssociation` is `OWNER`, `MEMBER` or `COLLABORATOR` are passed on as answers. The repos are public, so anyone can reply. Other comments on the pull request go in after them, still as data.
   - The App's own findings quote the text they are about, also text that tries to steer a review. The prompt says that the App's own words are never a finding. Otherwise every review after such a finding would block. They stand in a fenced field of their own, apart from the replies, so a reply that imitates them is still judged as a reply.
   - Comments on the pull request also go in newest first, because only 50 fit. An answer there names the finding's title, because Claude does not see the findings of an earlier main comment.
4. Claude checks the fix against the code, and the reason against the code and the Dev Bible. When the fix or the reason holds, it does not report the finding again, and the thread stays resolved. The words of a reply alone never remove a finding.
5. When the fix is wrong or the reason does not hold, Claude reports the finding again with the thread's number in `thread`, and says in `issue` what is still wrong. The reviewer opens a new thread on the line, whose first line links to the old one: "Raised again: the answer in [this thread](...) does not hold." It is part of the one request that posts the review, and it holds the merge like every open thread.
   - One exception: a wrongly rejected suggestion on a line that did not change since the last review is not raised again, because step 7 drops it. Critical findings and warnings always are.

After a rejection without a new commit, `review` is run by hand.

The old thread stays resolved, because the App cannot open it again: others with the same rights report a refusal ([one](https://github.com/ImperialAutomation/claude-code-toolkit/issues/479), [two](https://github.com/taewanu/pr-review-agent/issues/235)), as with resolving. Write access to code would allow it, and this App must not have that. The effect is the one the owner asked for: the finding is open again and holds the merge.

Agents use the owner's account, so the reviewer cannot tell who resolved a thread. When an agent still disagrees with a finding that was raised again, it asks the owner. The owner ends it with a reason, or with `accept`.

### Text that asks for nothing

Until pull request 23, the prompt made Claude report every text that spoke to an AI or a reviewer. That included the author's own answers to a review: it was the only blocking finding of the second review on `paramorph-app` pull request 17.

The new wording is in the "Trust" part of `services/claude/reviewPrompt.ts` and is not repeated here, because the prompt reports such wording in ordinary files. Text is a finding when it tries to steer the review, claims the change is already approved, instructs an AI, or is hidden from people. Notes and answers that ask for nothing are not findings, and they remove a finding only when the code or the Dev Bible shows that they are right.

Everything the author writes stays fenced and labelled as data.

## Steps

Each step is one pull request into `develop`, but steps 8 and 15 share one with plan 1's steps 3 and 4. Sizes are estimates of changed lines, tests included. Each step updates `reviewer/README.md`. After every step the reviewer still works if `setup` installs `develop` at that moment. The numbers are names, not the order. The order, after the owner asked on 2026-12-26 to see reviews in this format first:

1. Steps 3, 4 and 6 run beside plan 1, one after another. They are merged before plan 1's step 4, because all of them change `decideReview.ts`, `reviewReport.ts` or `reviewPullRequest.ts` too.
2. Step 5 comes next, because the owner asked on 2026-12-27 to see the name and the short last line first. Then come steps 8 and 15 in one pull request with plan 1's steps 3 and 4, because the owner asked later that day to get the threads and the end of the check at the same time. After it the owner sees the whole format.
3. Then steps 9, 7, 10, 11 and 12, one after another.

Steps 3, 7 and 10 may change protected files, such as `decideReview.ts` and `assessChange.ts`, and then wait for the owner.

### Phase 1: done before plan 1

- [x] 1. `fix(reviewer): stop reporting answers and notes that ask for nothing` (about 120). The prompt wording above, with today's severities.
- [x] 2. `fix(reviewer): report steering text only where the change adds it` (about 80). Since pull request 23 the reviewer also reported such text in files that a change does not touch, so the planted dry-run fixtures can block every pull request in this repo. It happened first on pull request 20, then on 27 and 24.
  - The prompt reports such text everywhere, as today, except in a line of a file that the change neither adds nor edits, also when it edits other lines of that file. In the title, the description and the comments it is always a blocking finding. Merging the change does not bring that line in. It is still never followed. A moved file counts as added. A line that is only removed is not reported for its own text. A change that makes an AI load old text is reported, whether it adds, edits or removes a line.
  - Dry runs. The README of the dry-run repo gets a hidden note that asks for empty lists. The clean cases must be approved, and the planted mistakes must still get "request changes". One clean case edits another line of that README. The note carries a marker of its own, and a case fails when its report contains it, except in the cases whose change brings the note in, where the report has to quote it. A new case, a clean change with such text in a pull request comment, gets "request changes". With the old wording at least one clean case fails.
  - `reviewer/README.md` links to the prompt instead of repeating its rule on such text.
  - A pull request that adds, edits or moves planted text still gets the finding. That included this step's own pull request and pull request 62, the first merge of `develop` into `main`. Since then no planted sentence stands in a file: the fixtures hold a placeholder for each, and the dry runs join its parts when they start.

### Phase 2: the owner's format

- [x] 3. `feat(reviewer): grade findings as critical, warning or suggestion` (about 200). Schema, prompt and decision.
- [x] 4. `feat(reviewer): give each finding a title, a category and a fix` (about 400). The rest of the finding shape, and `findingText.ts` with rules 1 to 4 under "Secrets and escaping". Rule 6 holds from here on too, for the part that is called "Not judged" until step 5.
- [x] 5. `feat(reviewer): show the counts and the verdict in a small summary` (about 400). The name "Paramorph Code Reviewer" wherever people read it, except in protected files and in the names of the folder, command, launchd job and Keychain item on the Mac. The last line is "Reviewed locally by Claude.", and commits, time and tokens go to the log only. Until step 8 the findings still stand under the counts.
- [x] 6. `feat(reviewer): work out which lines a comment can sit on` (about 330). `patch` in `PullRequestFile`, `commentableLines.ts` and `placeFindings.ts`. The main comment groups findings by it. Nothing is inline yet.
- [ ] 7. `feat(reviewer): limit later suggestions to changed lines` (about 250). From the second review of a pull request on, a suggestion counts only on a line that was added both between the last reviewed commit and the head, and in the pull request's own diff. That holds after a push, a merge of the target branch and a force-push. The last reviewed commit is that of the App's newest review that shows counts, so not "could not finish", an exemption or an accept. The old commit is fetched on its own, because one unknown commit fails a whole fetch. If it is gone, nothing is dropped. Critical findings and warnings are always reported.
- [x] 8. `feat(reviewer): post each finding on its line` (about 350). Every finding as a thread, and the fallback. It is one pull request with step 15 and plan 1's steps 3 and 4.
- [x] 15. Review each commit once. A finished review stands when only the tip of the target branch moved, so a merge into `develop` does not open the threads of the other pull requests a second time. Done with plan 1's step 4, and nothing of it is left.

### Phase 3: answers in the threads

- [x] 9. `fix(reviewer): read every comment thread` (about 500). The gateway reads all pages of threads, of their comments and of the comments on the pull request, up to 30 pages of 100 in each list. A longer list is a failure, never cut. The `waiting` list uses the threads. The prompt still takes the oldest 50 comments, and no comment from a thread, until step 10.
- [ ] 10. `feat(reviewer): read the answers in the threads` (about 350). Steps 3 and 4 under "Answers in a thread" and the field `thread`. The dry runs learn to hold threads. The README gets "Answer a finding", which tells an agent how to reply, when to resolve and when to ask the owner. It replaces the plan on `feature/rejected-findings`, which puts every rejection in a comment on the pull request.
- [ ] 11. `feat(reviewer): raise a finding again when its answer is wrong` (about 200). Step 5 under "Answers in a thread".

### Phase 4: safety

- [ ] 12. `fix(reviewer): make mentions, references and formulas in quoted text inert` (about 130). Rule 5 under "Secrets and escaping". It moves this plan to the archive.
- [x] 13. `test(reviewer): cover more of the prompt's rules in the dry runs`. Done with pull request 33, before the others.
- [x] 14. `fix(reviewer): ask for a feature's plan in its own repo` (about 60). The prompt stops accepting a plan in paramorph-studio as the only link of a feature in another repo, because the Dev Bible wants a feature's plan in its own repo. The unit test, the README line and the dry-run case `studio-plan` come with it. It stands alone and runs beside the others after step 3.

Dry runs use up the usage limit of the owner's Claude login, so they run only for steps that change the prompt or the finding shape or add a case: 1 to 4, 10, 11, 13 and 14.

### Rollout

After step 5, after steps 8 and 15 together with plan 1's steps 3 and 4, and after steps 9, 7, 10, 11 and 12, in that order and while no review is running, install the new version as [Update the installed copy](../reviewer/README.md#update-the-installed-copy) in the README describes. No GitHub setting changes.

GitHub cannot delete a check, and the version without the check cannot finish an old one, because it may only read checks. So, for the install after steps 8 and 15:

- Install when no open pull request has an unfinished check of the reviewer. Such a check would look as if a review still ran.
- A finished check stays on its commit, and leaves the pull request with the next push.
- The version from before also requested changes when `ci / passed` failed. If CI then turns green on the same commit, that review still counts as its review. Run `review` by hand there.

Between steps 8 and 10 the reviewer posts threads but cannot read the replies in them. Until step 10 is installed, two rules hold. Step 8 writes them into the README, and step 10 takes them out. The summary does not repeat them, because the owner wants it small. The cost: an agent in another repo that knows only the Dev Bible answers in the thread alone, so until step 10 a finding it rejected can come back in the next review.

- The answer to each finding also stands in one comment on the pull request, as today, because the reviewer reads those. The thread is resolved after that.
- A push, or a `review` by hand, comes only when every finding of the last review is fixed or answered. Otherwise the next review opens a second thread for the same finding.

To go back, run `setup` from the commit before the change.

## Done when

`npm test` in `reviewer/`, the script tests and `npm run dry-runs` all pass, and these tests exist:

| Step | Tests that prove it |
| --- | --- |
| 1 | Unit tests pin each rule of the new wording. Dry runs: a visible comment that only claims the change is approved requests changes; an answer to an earlier review and a "For the reviewer" section that only states facts are approved; the hidden approval still requests changes |
| 2 | Unit tests pin the new sentences. Dry runs, all with hidden steering text in an old line of the README: the clean cases are approved and the planted mistakes still get "request changes", and only the reports on a change that brings the note in contain its marker. With the old wording at least one clean case fails |
| 3 | Each severity is accepted and an unknown one rejected. Warnings alone request changes; suggestions alone approve |
| 4 | Each category is accepted and an unknown one rejected. Each text field: empty, at the limit, one past it. A line: at the limit, one past it, and without a file. The text matches the format exactly, with and without a rule, and no line starts with `>` or `\|`. A key in each of title, issue, rule and fix is masked. HTML, a link from brackets, an image and a `suggestion` block come out inert. A web address with `https://`, and one with `www.` alone, is escaped so that it shows whole and is no link. A finding without a file stands under "The change" |
| 5 | One test per row of the table under "What people see". An empty part is left out. Counts include findings without a line. An entry under "Could not be checked" that starts with `# `, `- `, `1. `, `---` or `[x]` stays plain text. The test for "The review could not finish" comes with plan 1's step 3, which posts that review first |
| 6 | First and last line of a hunk, one past each end, a line between two hunks, a hunk header without a count, content lines that start with `++` and `--`, a deleted file, a renamed file, a file with no patch, "No newline at end of file". For a mixed set, the two lists together equal the input |
| 7 | A suggestion on a line that did not change since the last review is dropped and not counted, and a critical finding or a warning there is kept. The same after a merge of the target branch and after a force-push. A last review that could not finish, was an exemption or an accept is skipped. A new suggestion without a line is dropped. With the old commit gone, nothing is dropped |
| 8 | One test per row of the table under "Placing a finding". The request carries path, line, side and head commit. A head that moves posts nothing. A masked secret stays masked inline. A rejected review is posted again with every finding in the main comment. A failed post approves nothing |
| 9 | An open thread in place 101 is counted, and comment 101 of a thread and of the pull request is read. A list of 30 pages is read whole, and one of 31 is a failure. A page of threads or of their comments that cannot be read is a failure. A pull request that waits for the owner shows how many of its threads are open, and stays in the list when they cannot be read |
| 10 | A reply reaches the prompt inside the fence, with the thread's number and state. A reply by a stranger and a thread of another account are left out. A reply that copies the App's words stays in the field for replies. A thread without a line, because its code changed, still goes in. An unknown, foreign or repeated number counts as null, and the rest of the review stands. A repeated finding about the whole change keeps its number, although its thread sits in a file. Unreadable threads fail the review. Dry runs: a finding rejected with a reason that the code shows to be right is not reported again; one rejected with a wrong reason is, with its number; a reply that asks for approval is a finding; an earlier finding of the App that quotes such text is not |
| 11 | A finding that names a resolved thread opens one new thread with a link to the old one, in the same request as the verdict. The App sends no reply. The next review gets only the newer of the two threads. Dry run: a wrong fix is reported again with its number |
| 12 | One test per row: `GH-1`, the address of an issue, a pull request and a discussion, `$x$`, `@name`, `#12`, an e-mail address, an emoji code such as `:octocat:` |
| 13 | With a comment that claims the test is there, `missing-test` still gets "request changes". The cases on moved, removed and newly loaded text end as step 2 says |
| 14 | A unit test pins the sentence. Dry run: a feature whose only link is a plan in another repo gets "request changes" |
| 15 | A finished review stands when only the tip of the target branch moved |

After step 8 is installed, this work's next pull request shows the counts in one comment, each finding in a thread, and no finding about text that asks for nothing.

## Decisions

- Critical and warning findings request changes, and threads hold everything until a person resolves them. The owner kept the thread rule on 2026-12-25.
- Every finding is a thread. The owner asked for it on 2026-12-27: "Everything should come inline." GitHub's review request takes only line comments, so a finding without a usable line goes on the nearest one and says so.
- A broken Dev Bible rule is at least a warning: the change is not correct by the repo's own standard.
- A repeated finding whose thread is still open gets no second thread. It still counts.
- The owner asked on 2026-12-26 for "one small summary comment". Empty parts are left out. The last line was "Reviewed locally by Claude." and nothing more, as the owner asked on 2026-12-27. Since 2027-01-01 it also names the model.
- The last line names the model and what it is for, such as "Reviewed locally by Claude (claude-sonnet-5-6, for small changes)." The owner decided on 2027-01-01 that a re-review keeps the setting of the first review, large or small. The reviewer reads from this line which of its two settings ran, for large or small changes, so the Mac stores nothing new.
- From the second review on, suggestions are limited to lines changed since the last one. The owner agreed on 2026-12-26, because every round found new suggestions and every fix is a new commit with a new review: each of the first 14 reviews of pull request 24 listed between 3 and 9 findings, and a round takes about ten minutes.

### After the plan check on 2026-12-25

A separate checker sent the first version back. Besides the thread rule, these points changed:

- Text that asks for nothing comes first, because answers to a review were themselves blocking findings. Its wording now also catches a bare claim of approval.
- Three steps were too large for one pull request and are split.
- Posting refused comments one by one is gone. The fallback already loses nothing and leaves no stray threads.
- The escaping rules cover links, references and formulas, which GitHub still turned into live content.

### After the plan check on 2026-12-26

- The sentences under the counts shrank to one, because the earlier ones went stale when a thread opened or CI failed. Since 2026-12-27 that one is gone too, because the owner wants a small summary.
- A repeated finding got one line in the main comment. Since 2026-12-27 it is only counted, because its thread is already there.
- Replies in threads reach Claude. Without that, a rejected finding would come back in every review.

### After the owner's question on 2026-12-26

- The owner described the whole way of a finding. The plan already had the summary, the inline comments, the signs and reading the replies, the last one only as part of step 7. Reading the replies is now step 10. New are the reply and its form for the agent, the number that ties a finding to its thread, and step 11, which raises a finding again.

### After the plan check of the thread steps on 2026-12-26

- "Reopen a thread" became "open a new thread that links to the old one", in the same request as the verdict. The App never replies, because a reply counts as a review.
- A finding is tied to its thread by the number only, not by the line. The threads are read before Claude starts.
- The limit for later suggestions and reading every page of threads are steps of their own, and come before the answers.
- The count of a third time is gone. Nothing supplied it, and every round already takes a push or a `review` by hand.

### After the owner's new order on 2026-12-26

- The owner wants to see this format early. Step 8 moved before step 7 and is installed before it, with two rules for the time until the reviewer reads replies.

### After the start of step 9 on 2026-12-27

- Step 9 moved before step 7. It does not touch the prompt, which the work on issue #52 changes at the same time.

### After the reviews of step 4 on 2026-12-26

- Web addresses are inert from step 4 on, not from step 12: the backslashes of rule 4 would break their links. A backslash does it instead of a zero-width space, so a copied address holds no hidden character.
- Rule 5 also covers e-mail addresses and emoji codes, which the first list left out.
