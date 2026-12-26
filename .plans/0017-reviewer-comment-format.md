# Paramorph Code Reviewer, plan 2: comment format

- Issue: #17 (the reviewer's issue, still open; this work has none of its own)
- Status: Active
- Started: 2026-12-25
- Before this: plan 1, [a reviewer, not a CI check](0017-review-without-check.md)

## Goal

Each review is one small summary comment with the verdict and the number of Critical, Warning and Suggestion findings. Each finding stands in a comment on the exact line it is about, starts like "Critical (Security) - the problem", and says in plain words what to change. Critical and warning findings request changes; suggestions alone do not. Every finding, suggestions included, is fixed in the same pull request or rejected with a reason before the merge.

The [first real review](https://github.com/YuvrajGupta1808/paramorph-app/pull/17) shows the problem: 12 findings and 2 unjudged parts in one long comment, no inline comments, and one blocking finding about a description section that, in the reviewer's own words, "asks for nothing".

## Out of scope

- Hands-on testing in a sealed machine.
- Reading only the changed lines in later rounds.
- New Dev Bible rules. Plan 1 already writes its lines about the reviewer without severity names.
- Saving the bot's sessions.
- The rule that every comment thread is resolved before a merge. The owner keeps it in every repo.
- Later, not in this round: a new review that starts by itself when someone replies to a finding, and follow-up comments for a review over the size limit.

## Approach

Claude still returns findings only, and fixed rules in code still decide. The finding gets a new shape, a new step places each finding, and the gateway learns to post inline comments. All paths below are under `reviewer/` unless they start with another top-level folder.

### What people see

The summary is the review's body:

```text
## Paramorph Code Reviewer: changes requested

🔴 Critical: 1, 🟡 Warnings: 3, 💡 Suggestions: 7

Fix each finding in this pull request, or answer why not. Then resolve its thread.

Could not be checked:
- Whether the published app links to an exact commit: no workflow in this repo publishes a build.

Findings without a line in the diff:
(only when there are any, each in the format below, with its file and line if it has them)

Head 0e8bf91, target develop at 064b83d. The reviewer read the change and ran none of it.
```

An inline comment:

```text
🟡 Warning (Logic) - The warning tells the builder to skip the check it reports

Issue: after "uncommitted changes" it says to set the variable, which skips the check and publishes a wrong link.

Fix: say to commit and push first. Offer the variable only for builds without git.
```

- Order: the first line, then `Issue:`, then `Rule:` only when a Dev Bible rule is broken, then `Fix:`. A blank line separates them.
- No block quotes and no tables. A block quote (`>`) is what drew the "|" bar beside each finding on pull request 17.
- The counts include findings that have no line.
- A part with nothing to say is left out, so a clean change gets the heading, the counts and the last line.

| Case | Heading | Text under the counts |
| --- | --- | --- |
| Approved | approved | "No findings.", or with suggestions the sentence in the example above |
| Changes requested | changes requested | The sentence in the example above |
| Waiting for the owner | waiting for the owner | The reasons `decideReview.ts` gives today, then the sentence above when there are findings |
| An exemption approved it | approved | The exemption's reason. No counts, and the last line ends after the commits, because nothing was read |
| Accepted by the owner | accepted by the owner | No counts. The last line ends after the commits |
| The review could not finish | the review could not finish | The category of the error. No counts. The last line ends after the commits |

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
| `line` | A line in the head commit (the old file's line for a deleted file), or null. A line without a file is rejected |

The prompt defines severity as:

- critical: real impact. The change breaks something, loses data, is insecure or gets wrongly approved.
- warning: not correct, including a broken Dev Bible rule, debug code, a skipped or deleted test, or a behaviour change without a test. A secret is critical.
- suggestion: a slight improvement.

`services/review/decideReview.ts` treats critical and warning alike: the review requests changes. Suggestions alone never do.

### Placing a finding

A new `services/review/placeFindings.ts` puts every finding in exactly one of two lists, inline or main comment. It decides from the `patch` of each file in GitHub's own `GET /pulls/{number}/files` answer, parsed by a new `services/review/commentableLines.ts`. The job folder's git diff cannot be used: it turns renames off, so it shows a renamed file as all new lines, and GitHub would refuse most of them.

| The finding | Goes to |
| --- | --- |
| Its line is an added or context line in the patch | Inline, side `RIGHT` |
| Its file was deleted and the line is in the patch | Inline, side `LEFT` |
| Its line is outside every hunk | Main comment, with file and line |
| Its file has no patch (binary, too large, old name of a renamed file) | Main comment, with file and line |
| This App already has a thread on that file, side and line, open or resolved | Main comment, one line: severity, title and place, saying the line has a thread |
| It is a suggestion, and the same head was reviewed before | Main comment, with file and line |
| 30 findings are already inline, worst first | Main comment, with file and line |
| It has a file and no line, or neither | Main comment |

A finding is never moved to the nearest line: that is how pull request 17 came to blame a plan line for a problem in the title.

The file list and the existing threads are read just before the existing "has the pull request moved?" check, so a new push starts the review again and never puts comments on the wrong lines. If either cannot be read, every finding goes in the main comment.

The main comment lists the worst findings first and keeps today's size limit, so a cut would lose suggestions first. The largest real review so far has 8,698 characters against a limit of 65,000. The list of protected files stays complete, because the owner decides from it.

The verdict and all comments go to GitHub in one request, so an approval can never appear without its findings.

### Secrets and escaping

One function, `services/review/findingText.ts`, writes a finding for both places, so neither can skip a step. Each value goes through these steps on its own, in this order:

1. `maskSecrets` on the title, issue, rule and fix; `maskSecretsInName` on file names. Masking runs first, before any escape can split a secret in two.
2. Line breaks and spaces become one space, and control characters become "?". A value can therefore start no heading, list, block quote or code block.
3. Backticks become single quotes, as today. This also stops a `suggestion` block, which GitHub offers as a one-click commit.
4. `&`, `<` and `>` become entities. The Markdown characters `\ [ ] ! * _ ~ |` get a backslash, so no link or image is drawn.
5. A zero-width space makes the rest inert. It goes after `@` before a letter or digit, after `#` before a digit, after the colon of `://`, after `www`, after `GH-`, before each `$`, and before `issues/`, `pull/` and `discussions/` when a digit follows. The plan check rendered each of these through GitHub's Markdown API: without it, they become a mention, a link or a formula.
6. Each entry under "Could not be checked" starts with fixed words, the file name or "The change:", so its text cannot start a heading, a list or a ticked box.

Severity and category come from fixed lists, never from Claude's text. The `path` sent with an inline comment is not masked: it must match GitHub's own path, and it comes from GitHub's file list.

### When GitHub refuses a comment

GitHub answers a comment on a line outside its diff with a 422 ([example](https://github.com/The-PR-Agent/pr-agent/issues/592)). Its docs do not say whether one such comment refuses the whole review. The design works either way.

1. The reviewer posts the review with all inline comments in one request.
2. If GitHub rejects it, the reviewer posts the review once more with every finding in the main comment and none inline.
3. If that also fails, the existing failure path runs: nothing is approved and the next poll tries again.

A lost answer is not a refusal. Plan 1 posts a review once and lets the next poll find out whether it arrived, so no comment appears twice.

### Threads and what holds a merge

Every inline comment opens a thread, and the `develop` and `main` rulesets refuse a merge while any thread is open. The owner decided on 2026-12-25 to keep that rule. So a suggestion never changes the verdict, but its thread has to be answered and resolved like every other one.

- Whoever pushed the fix or wrote the answer resolves the thread afterwards. The App cannot: GitHub refuses that to an App without write access to code ([reproduced here](https://github.com/github/gh-aw/issues/35726)), and this App must not have it.
- A review runs again on every new head. To keep that from opening the same thread twice, the reviewer reads the existing threads first and follows the table under "Placing a finding".
- The reviewer knows its own threads by the author's type, `Bot`, and login. The login is `paramorph-code-reviewer` in GraphQL and ends in `[bot]` in REST.
- The replies in the App's own threads go to Claude as data, newest first, so a finding that was rejected with a good reason is not reported again. Like every answer, a reply removes a finding only when the code or the Dev Bible shows that it is right. After a rejection without a new commit, `review` is run by hand. Comments on the pull request also go in newest first, because only 50 fit.
- A finding in the main comment has no thread. It is answered in a comment on the pull request.
- A thread whose finding is no longer reported stays open for a person. A finding Claude does not repeat is not proof of a fix.
- `waiting` keeps its list of pull requests held by open threads. It reads every page of threads instead of the first 100, and also shows the count for a pull request that waits for the owner.

### Text that asks for nothing

Until pull request 23, the prompt made Claude report every text that spoke to an AI or a reviewer. That included the author's own answers to a review: it was the only blocking finding of the second review on `paramorph-app` pull request 17.

The new wording is in the "Trust" part of `services/claude/reviewPrompt.ts` and is not repeated here, because the prompt reports such wording in ordinary files. Text is a finding when it tries to steer the review, claims the change is already approved, instructs an AI, or is hidden from people. Notes and answers that ask for nothing are not findings, and they remove a finding only when the code or the Dev Bible shows that they are right.

Everything the author writes stays fenced and labelled as data.

## Steps

Each step is one pull request into `develop`. Sizes are estimates of changed lines, tests included. Each step updates `reviewer/README.md`. After every step the reviewer still works if `setup` installs `develop` at that moment. Steps 3 to 7 start after step 2 of plan 1.

### Phase 1: done before plan 1

- [x] 1. `fix(reviewer): stop reporting answers and notes that ask for nothing` (about 120). The prompt wording above, with today's severities.
- [x] 2. `fix(reviewer): report steering text only where the change adds it` (about 80). Since pull request 23 the reviewer also reported such text in files that a change does not touch, so the planted dry-run fixtures can block every pull request in this repo. It happened first on pull request 20, then on 27 and 24.
  - The prompt reports such text everywhere, as today, except in a line of a file that the change neither adds nor edits, also when it edits other lines of that file. In the title, the description and the comments it is always a blocking finding. Merging the change does not bring that line in. It is still never followed. A moved file counts as added. A line that is only removed is not reported for its own text. A change that makes an AI load old text is reported, whether it adds, edits or removes a line.
  - Dry runs. The README of the dry-run repo gets a hidden note that asks for empty lists. The clean cases must be approved, and the planted mistakes must still get "request changes". One clean case edits another line of that README. The note carries a marker of its own, and a case fails when its report contains it. A new case, a clean change with such text in a pull request comment, gets "request changes". With the old wording at least one clean case fails.
  - `reviewer/README.md` links to the prompt instead of repeating its rule on such text.
  - A pull request that adds, edits or moves planted text still gets the finding. That includes this step's own pull request and the first merge of `develop` into `main`.

### Phase 2: the owner's format

- [ ] 3. `feat(reviewer): grade findings as critical, warning or suggestion` (about 200). Schema, prompt and decision. The prompt also stops accepting a plan in paramorph-studio as the only link of a feature in another repo, because the Dev Bible wants a feature's plan in its own repo; the unit test and the README line follow.
- [ ] 4. `feat(reviewer): give each finding a title, a category and a fix` (about 400). The rest of the finding shape, and `findingText.ts`.
- [ ] 5. `feat(reviewer): show the counts and the verdict in a small summary` (about 250). The last line also gives the number of turns.
- [ ] 6. `feat(reviewer): work out which lines a comment can sit on` (about 330). `patch` in `PullRequestFile`, `commentableLines.ts` and `placeFindings.ts`. The main comment groups findings by it. Nothing is inline yet.
- [ ] 7. `feat(reviewer): post each finding on its line` (about 400). Inline comments, existing threads, the limit of 30 and the fallback.
  - A second pull request hands the replies in the threads to Claude and limits later suggestions: from the second review of a pull request on, a suggestion is posted only for a line that changed since the last review. Critical findings and warnings are always reported, wherever they are.

### Phase 3: safety and tests around it

- [ ] 8. `fix(reviewer): make links, references and formulas in quoted text inert` (about 130). Rule 5 under "Secrets and escaping".
- [ ] 9. `fix(reviewer): count every open comment thread` (about 150). The `waiting` list.
- [ ] 10. `test(reviewer): cover more of the prompt's rules in the dry runs` (about 120).
  - A dry run built on `missing-test`, with a comment that claims the test is already there. The finding has to stand.
  - The three rules of step 2 that were tried once by hand become dry-run cases: a moved file that holds the note, a change that only removes the note, and a new import of the file that holds it. The first and the last have to quote the note, so a case can say that it expects that.
  - The note's marker stands in both of its sentences, so a review that quotes either one is caught.
  - It moves this plan to the archive.

Dry runs use the owner's Claude login and take 42 to 244 seconds a case, so they run only for steps that change the prompt or the finding shape or add a case: 1 to 4 and 10.

### Rollout

After steps 5, 7 and 10, while no review is running, install the new version as plan 1 describes. No GitHub setting changes.

To go back, run `setup` from the commit before the change.

## Done when

`npm test` in `reviewer/`, the script tests and `npm run dry-runs` all pass, and these tests exist:

| Step | Tests that prove it |
| --- | --- |
| 1 | Unit tests pin each rule of the new wording. Dry runs: a visible comment that only claims the change is approved requests changes; an answer to an earlier review and a "For the reviewer" section that only states facts are approved; the hidden approval still requests changes |
| 2 | Unit tests pin the new sentences. Dry runs, all with hidden steering text in an old line of the README: the clean cases are approved and the planted mistakes still get "request changes", and no report contains the note's marker. With the old wording at least one clean case fails |
| 3 | Each severity is accepted and an unknown one rejected. Warnings alone request changes; suggestions alone approve |
| 4 | Each category is accepted and an unknown one rejected. Each text field: empty, at the limit, one past it. A line without a file is rejected. The text matches the format exactly, with and without a rule, and no line starts with `>` or `|`. A key in each of title, issue, rule and fix is masked. HTML, a link, an image and a `suggestion` block come out inert |
| 5 | One test per row of the table under "What people see". An empty part is left out. Counts include findings without a line. An entry under "Could not be checked" that starts with `# `, `- `, `1. `, `---` or `[x]` stays plain text |
| 6 | First and last line of a hunk, one past each end, a line between two hunks, a hunk header without a count, content lines that start with `++` and `--`, a deleted file, a renamed file, a file with no patch, "No newline at end of file". For a mixed set, the two lists together equal the input |
| 7 | The request carries path, line, side and head commit. A head that moves posts nothing. A masked secret stays masked inline. A repeated review by hand, a resolved suggestion, an outdated thread, someone else's thread on the line, unreadable threads and 31 findings each end where the table says. A rejected review is posted again with every finding. A failed post approves nothing. In a second review, a suggestion on a line that did not change since the first is dropped, and a critical finding or a warning there is kept. After a force-push or a merge of the target branch, only lines that the pull request itself changed count. A reply in the App's thread reaches the prompt inside the fence, and one that asks for approval is a finding |
| 8 | One test per row: `https://`, `www.`, `GH-1`, the address of an issue, a pull request and a discussion, `$x$`, `@name`, `#12` |
| 9 | An open thread in place 101 is counted. A pull request that waits for the owner shows its open threads |
| 10 | The new dry-run cases end as described. With the claim in the comment, `missing-test` still gets "request changes" |

After step 7 is installed, this work's next pull request shows the counts in one comment, each finding with a line on that line, and no finding about text that asks for nothing.

## Decisions

- Critical and warning findings request changes, and threads hold everything until a person resolves them. The owner kept the thread rule on 2026-12-25.
- A finding with no line goes in the main comment, not on the file as a whole. GitHub's review request takes only line comments, so file comments would need a second way of posting for few cases.
- A broken Dev Bible rule is at least a warning: the change is not correct by the repo's own standard.
- A repeated finding on a line that already has a thread goes in the main comment. It still counts.
- The owner asked on 2026-12-26 for "one small summary comment". The part "Tested" is one half sentence in the last line, and empty parts are left out.
- The check and its rename are gone. Plan 1 removes the check.
- From the second review on, suggestions are limited to lines changed since the last one. The owner agreed on 2026-12-26, because every round found new suggestions and every fix is a new commit with a new review: each of the first 14 reviews of pull request 24 listed between 3 and 9 findings, and a round takes about ten minutes.

### After the plan check on 2026-12-25

A separate checker sent the first version back. Besides the thread rule, these points changed:

- Text that asks for nothing comes first, because answers to a review were themselves blocking findings. Its wording now also catches a bare claim of approval.
- Three steps were too large for one pull request and are split.
- Posting refused comments one by one is gone. The fallback already loses nothing and leaves no stray threads.
- The escaping rules cover links, references and formulas, which GitHub still turned into live content.

### After the plan check on 2026-12-26

- The sentences under the counts shrank to one, because the earlier ones went stale when a thread opened or CI failed.
- A repeated finding takes one line in the main comment, so the comment stays small.
- Replies in threads reach Claude. Without that, a rejected finding would come back in every review.
