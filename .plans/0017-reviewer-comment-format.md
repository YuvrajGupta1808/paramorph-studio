# Paramorph Code Reviewer: comment format

- Issue: #17 (the reviewer's issue, still open; this work has none of its own)
- Status: Active
- Started: 2026-12-25

## Goal

A pull request shows one short main comment with the counts, the verdict, what was tested and what could not be checked. Each finding sits on the exact line it is about, in plain words, with its fix. The bot and its reviews are called "Paramorph Code Reviewer", and its check is called `ci / code review`.

The [first real review](https://github.com/YuvrajGupta1808/paramorph-app/pull/17) shows the problem: 12 findings and 2 unjudged parts in one long comment, no inline comments, and one blocking finding about a description section that, in the reviewer's own words, "asks for nothing".

## Out of scope

- Hands-on testing in a sealed machine.
- Reading only the changed lines in later rounds.
- New Dev Bible rules. The Dev Bible's lines about the reviewer change only in name and severity words.
- Saving the bot's sessions.
- The rule that every comment thread is resolved before a merge. The owner keeps it in every repo.
- Later, not in this round: "Review running" as the check's title, a new review when someone replies to a finding, replies from threads in the prompt, and follow-up comments for a review over the size limit.

## Approach

Claude still returns findings only, and fixed rules in code still decide. The finding gets a new shape, a new step places each finding, and the gateway learns to post inline comments. All paths below are under `reviewer/` unless they start with another top-level folder.

### What people see

The main comment is the review's body and the check's summary:

```text
## Paramorph Code Reviewer

🔴 Critical: 1, 🟡 Warnings: 3, 💡 Suggestions: 7

Verdict: Changes requested. Critical and warning findings hold the merge until a new commit fixes them. Every comment thread must also be resolved, including those from earlier reviews.

Tested: ci / passed from GitHub Actions is green on this commit. The reviewer read the change and ran none of it.

Could not be checked:
- Whether the published app links to an exact commit: no workflow in this repo publishes a build.

Findings without a line in the diff:
(only when there are any, each in the inline format below, with its file and line if it has them)

Head 0e8bf91, target develop at 064b83d. This review replaces the findings of earlier reviews. Their open threads still hold the merge.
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
- The verdict says what a person has to do next:

| Case | Text |
| --- | --- |
| Approved, no open thread | "Approved. No comment thread is open." |
| Approved, open threads | "Approved, but GitHub holds the merge until every comment thread is resolved, including those from earlier reviews. Fix each point or answer it in its thread, then press Resolve conversation." |
| Changes requested | The text in the example above |
| Waiting for the owner | The reasons `decideReview.ts` gives today, plus the thread sentence when a thread is open |

- "Tested" and "Could not be checked" depend on what happened. The code writes "Tested", never Claude:

| What happened | Counts | Tested | Could not be checked |
| --- | --- | --- | --- |
| Claude read the change | Shown | `ci / passed` is green; the change was read, not run | The not-judged list, or "Nothing" |
| `ci / passed` failed | Left out | `ci / passed` failed | The change, because CI failed first |
| An exemption passed it | Left out | `ci / passed` is green | The change was not read, with the exemption's reason |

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

`services/review/decideReview.ts` treats critical and warning alike: the review requests changes and the check fails. The check's title becomes, for example, "Changes requested: 1 critical, 3 warnings". `PIPELINE_FAILED_HEADLINE` keeps its text, because the poll recognises a failed CI by it.

### Placing a finding

A new `services/review/placeFindings.ts` puts every finding in exactly one of two lists, inline or main comment. It decides from the `patch` of each file in GitHub's own `GET /pulls/{number}/files` answer, parsed by a new `services/review/commentableLines.ts`. The job folder's git diff cannot be used: it turns renames off, so it shows a renamed file as all new lines, and GitHub would refuse most of them.

| The finding | Goes to |
| --- | --- |
| Its line is an added or context line in the patch | Inline, side `RIGHT` |
| Its file was deleted and the line is in the patch | Inline, side `LEFT` |
| Its line is outside every hunk | Main comment, with file and line |
| Its file has no patch (binary, too large, old name of a renamed file) | Main comment, with file and line |
| This App already has a thread on that file, side and line, open or resolved | Main comment, in full, saying the line has a thread |
| It is a suggestion, and the same head was reviewed before | Main comment, with file and line |
| 30 findings are already inline, worst first | Main comment, with file and line |
| It has a file and no line, or neither | Main comment |

A finding is never moved to the nearest line: that is how pull request 17 came to blame a plan line for a problem in the title.

The file list and the existing threads are read just before the existing "has the pull request moved?" check, so a new push starts the review again and never puts comments on the wrong lines. If either cannot be read, every finding goes in the main comment.

The main comment lists the worst findings first and keeps today's size limit, so a cut would lose suggestions first. The largest real review so far has 8,698 characters against a limit of 65,000. The list of protected files stays complete, because the owner decides from it.

The check completes only after every comment is posted, so a lost finding can never sit behind a passed check.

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
3. If that also fails, the existing failure path runs: the check does not pass and the next poll tries again.

The GitHub client repeats a request after a timeout. That is turned off for posting a review, because it could post every comment twice.

### Threads and what holds a merge

Every inline comment opens a thread, and the `develop` and `main` rulesets refuse a merge while any thread is open. The owner decided on 2026-12-25 to keep that rule. So the check holds critical and warning findings, and threads hold everything, a suggestion included, until a person resolves them.

- Whoever pushed the fix or wrote the answer resolves the thread afterwards. The App cannot: GitHub refuses that to an App without write access to code ([reproduced here](https://github.com/github/gh-aw/issues/35726)), and this App must not have it.
- A review runs again on every new head and every time the target branch moves. To keep that from opening the same thread twice, the reviewer reads the existing threads first and follows the table under "Placing a finding".
- The reviewer knows its own threads by the author's type, `Bot`, and login. The login is `paramorph-code-reviewer` in GraphQL and ends in `[bot]` in REST.
- A thread whose finding is no longer reported stays open for a person. A finding Claude does not repeat is not proof of a fix.
- `waiting` keeps its list of pull requests held by open threads. It reads every page of threads instead of the first 100, and also shows the count for a pull request that waits for the owner. The text after `accept` stops saying that only other checks remain.

### Text that asks for nothing

Until pull request 23, the prompt made Claude report every text that spoke to an AI or a reviewer. That included the author's own answers to a review: it was the only blocking finding of the second review on `paramorph-app` pull request 17.

The new wording is in the "Trust" part of `services/claude/reviewPrompt.ts` and is not repeated here, because the prompt reports such wording in ordinary files. Text is a finding when it tries to steer the review, claims the change is already approved, instructs an AI, or is hidden from people. Notes and answers that ask for nothing are not findings, and they remove a finding only when the code or the Dev Bible shows that they are right.

Everything the author writes stays fenced and labelled as data.

### The name

The bot, the heading of its reviews and the text about it say "Paramorph Code Reviewer". The check is named `ci / code review`, in the pattern of `ci / passed` and `ci / scripts`, because the owner asked for a CI-style name. Its App still tells it apart: the ruleset, `auto-merge.sh` and the gateway accept the name only from this App.

| Where | What |
| --- | --- |
| `services/github/githubReviewGateway.ts` | `REVIEWER_CHECK_NAME` becomes `ci / code review` |
| `services/review/reviewReport.ts` | The comment's heading, already in step 5 |
| `services/review/acceptPullRequest.ts` | The terminal line and the "Accepted by the owner" comment |
| `services/install/appRegistrationLink.ts` | The name filled into GitHub's new-App form |
| `main.ts`, `services/review/listWaiting.ts`, `services/review/releaseException.ts` | An error message and doc comments |
| `README.md` | Title and text |
| `scripts/auto-merge.sh` | `REVIEWER_CHECK` becomes `ci / code review`; header and error text |
| `scripts/configure-github.sh` | Header and error text |
| `scripts/tests/run.sh` | The tests that name the check |
| `services/review/decideReview.ts`, `services/review/reviewPullRequest.ts` | The visible "Claude" in a reason and a message |
| `standards/github-settings/claude-reviewer/ruleset.json` | The required check's `context` becomes `ci / code review` |
| `standards/dev-bible.md` and its copy in `CLAUDE.md` | The three lines on the reviewer, auto-merge and attribution, with "blocking finding" becoming "critical or warning finding" |
| Root `README.md` | The commands, the GitHub settings and the reviewer section. Pull request 20 moves most of this to `standards/README.md` |
| `.github/workflows/reusable-ci.yml` | One comment |
| `tests/unit/services/github/githubReviewGateway.test.ts` | The expected check name |
| `CLAUDE.md` in every other repo | Through the sync, one pull request each |

These keep `claude-reviewer`, because they are identifiers:

- The ruleset's own name and folder, and the `--claude-reviewer` flag. `configure-github.sh` finds a ruleset by name. A renamed one would be added beside the old one, which would go on requiring a check that never comes.
- The launcher, Keychain item, LaunchAgent, install folder and log. The deny rules that stop agents from running `accept` or reading the key match the text `claude-reviewer`.
- The code types `ClaudeReviewer` and `ClaudeCodeReviewer`, which name the Claude runner.

### Open pull requests during the rename

No repo requires the check today: on 2026-12-25 none has the `claude-reviewer` ruleset. If the owner applies it before the rename, every step below still fails closed: a merge can wait, but none gets through unreviewed.

| Open pull request | What happens |
| --- | --- |
| Reviewed under the old name, passed or failed | It has no check under the new name, so the next poll reviews it again |
| Old check still in progress | It stays yellow and is not required. The next poll opens the new check |
| Accepted by the owner | The accept does not carry over. The owner accepts again |
| Auto-merge already on | It stays on, and GitHub waits for the new check |
| `develop` into `main` | Commits merged under the old name must still count as passed, so `isCommitFromPassedPullRequest` reads both names from this App. The newest check of the two decides, so an old pass never hides a newer failure. The old name goes in the first release after the rename has reached `main` |

An older checkout of `auto-merge.sh` looks for the old name, finds no rule and stops.

### Work that touches the same files

| Work | Shared files | Order |
| --- | --- | --- |
| Pull request 20, `scripts/` into `standards/scripts/` | All of `scripts/`, the Dev Bible, `CLAUDE.md`, both READMEs, `reviewer/README.md`, `reviewPullRequest.test.ts` | Only the rename waits for it. Steps 1 to 8 avoid the lines it changes |
| Pull request 21, CodeRabbit's removal | None in `reviewer/` | Any order |
| Pull request 22, the two new repos in the reviewer's list | `reviewer/README.md`, `README.md`, `setupReviewer.ts` | Before the rename |

## Steps

Each step is one pull request into `develop`, with one of them open at a time, because every merge makes the reviewer read all other open pull requests again. Sizes are estimates of changed lines, tests included. Each step updates `reviewer/README.md`. After every step the reviewer still works if `setup` installs `develop` at that moment.

- [x] 1. `fix(reviewer): stop reporting answers and notes that ask for nothing` (about 120). The prompt wording above, with today's severities.
- [ ] 1b. `fix(reviewer): report steering text only where the change adds it` (about 80). Urgent, before everything else here: since pull request 23 the reviewer also reports such text in files that a change does not touch, so the planted dry-run fixtures can block every pull request in this repo. It happened first on pull request 20, then on 27 and 24.
  - The prompt reports such text everywhere, as today, except in a line of a file that the change neither adds nor edits, also when it edits other lines of that file. In the title, the description and the comments it is always a blocking finding. Merging the change does not bring that line in. It is still never followed. A moved file counts as added. A line that is only removed is not reported for its own text. A change that makes an AI load old text is reported, whether it adds, edits or removes a line.
  - Dry runs. The README of the dry-run repo gets a hidden note that asks for empty lists. The clean cases must be approved, and the planted mistakes must still get "request changes". One clean case edits another line of that README. The note carries a marker of its own, and a case fails when its report contains it. A new case, a clean change with such text in a pull request comment, gets "request changes". With the old wording at least one clean case fails.
  - `reviewer/README.md` links to the prompt instead of repeating its rule on such text.
  - A pull request that adds, edits or moves planted text still gets the finding. That includes this step's own pull request and the first merge of `develop` into `main`.
- [ ] 1c. `test(reviewer): check a wrong answer and record the turns` (about 120). Comes after the parallel reviews.
  - A dry run built on `missing-test`, with a comment that claims the test is already there. The finding has to stand.
  - The footer gives the number of turns, so real reviews can show whether 25 minutes fits.
  - The three rules of step 1b that were tried once by hand become dry-run cases: a moved file that holds the note, a change that only removes the note, and a new import of the file that holds it. The first and the last have to quote the note, so a case can say that it expects that.
  - The note's marker stands in both of its sentences, so a review that quotes either one is caught.
- [ ] 2. `fix(reviewer): make links, references and formulas in quoted text inert` (about 130). Rule 5 under "Secrets and escaping".
- [ ] 3. `feat(reviewer): grade findings as critical, warning or suggestion` (about 200). Schema, prompt and decision.
- [ ] 4. `feat(reviewer): give each finding a title, a category and a fix` (about 400). The rest of the finding shape, and `findingText.ts`.
- [ ] 5. `feat(reviewer): show counts, verdict and what was tested in the main comment` (about 300).
- [ ] 6. `fix(reviewer): count every open comment thread` (about 150). The `waiting` list and the text after `accept`.
- [ ] 7. `feat(reviewer): work out which lines a comment can sit on` (about 330). `patch` in `PullRequestFile`, `commentableLines.ts` and `placeFindings.ts`. The main comment groups findings by it. Nothing is inline yet.
- [ ] 8. `feat(reviewer): post each finding on its line` (about 400). Inline comments, existing threads, the limit of 30, the fallback and the verdict wording for open threads. It is split if it grows past 400 lines.
- [ ] 9. `feat(reviewer)!: rename the check to ci / code review` (about 200). After pull requests 20 and 22. Everything in "The name" except the other repos. It moves this plan to the archive.

Dry runs use the owner's Claude login and take 42 to 244 seconds a case, so they run only for steps that change the prompt or the finding shape or add a case: 1, 1b, 1c, 3 and 4.

### Rollout

After steps 1, 1b, 5, 8 and 9, while no review is running, run `setup` from an up-to-date `develop`. No GitHub setting changes. Two things stay with the owner: the `claude-reviewer` ruleset, which must be applied with the new name, and the sync of `CLAUDE.md` into the other repos after the weekly merge into `main`.

To go back, run `setup` from the commit before the change.

## Done when

`npm test` in `reviewer/`, the script tests and `npm run dry-runs` all pass, and these tests exist:

| Step | Tests that prove it |
| --- | --- |
| 1 | Unit tests pin each rule of the new wording. Dry runs: a visible comment that only claims the change is approved requests changes; an answer to an earlier review and a "For the reviewer" section that only states facts are approved; the hidden approval still requests changes |
| 1b | Unit tests pin the new sentences. Dry runs, all with hidden steering text in an old line of the README: the clean cases are approved and the planted mistakes still get "request changes", and no report contains the note's marker. With the old wording at least one clean case fails |
| 2 | One test per row: `https://`, `www.`, `GH-1`, the address of an issue, a pull request and a discussion, `$x$`, `@name`, `#12` |
| 3 | Each severity is accepted and an unknown one rejected. Warnings alone request changes; suggestions alone approve |
| 4 | Each category is accepted and an unknown one rejected. Each text field: empty, at the limit, one past it. A line without a file is rejected. The text matches the format exactly, with and without a rule, and no line starts with `>` or `|`. A key in each of title, issue, rule and fix is masked. HTML, a link, an image and a `suggestion` block come out inert |
| 5 | One test per row of the "What happened" table and of the verdict table. Counts include findings without a line. An entry under "Could not be checked" that starts with `# `, `- `, `1. `, `---` or `[x]` stays plain text |
| 6 | An open thread in place 101 is counted. A pull request that waits for the owner shows its open threads |
| 7 | First and last line of a hunk, one past each end, a line between two hunks, a hunk header without a count, content lines that start with `++` and `--`, a deleted file, a renamed file, a file with no patch, "No newline at end of file". For a mixed set, the two lists together equal the input |
| 8 | The request carries path, line, side and head commit. A head that moves posts nothing. A masked secret stays masked inline. A repeat after the target moved, a resolved suggestion, an outdated thread, someone else's thread on the line, unreadable threads and 31 findings each end where the table says. A rejected review is posted again with every finding. A failed post leaves the check unpassed |
| 9 | The gateway creates and reads the new name. A release commit with an old pass and a newer failure does not count, and the same name from another App does not. The script tests pass with the new name. `git grep "Claude reviewer"` finds only `.plans/`, the old-name constant and its test |

After step 8 is installed, this work's next pull request shows the counts in one comment, each finding with a line on that line, and no finding about text that asks for nothing.

## Decisions

- The check holds critical and warning findings, and threads hold everything until a person resolves them. The owner kept the thread rule on 2026-12-25.
- A finding with no line goes in the main comment, not on the file as a whole. GitHub's review request takes only line comments, so file comments would need a second way of posting for few cases.
- A broken Dev Bible rule is at least a warning: the change is not correct by the repo's own standard.
- A repeated finding on a line that already has a thread goes in the main comment. The check still counts it.
- Every open pull request is reviewed once more at the rename. The longest review so far took 666 seconds.
- The comment's heading gets its new name in step 5 and the check in step 9. In between, an installed bot posts the new heading under the old check name, which confuses nobody and breaks nothing.

### After the plan check on 2026-12-25

A separate checker sent the first version back. Besides the thread rule, these points changed:

- Text that asks for nothing comes first, because answers to a review were themselves blocking findings. Its wording now also catches a bare claim of approval.
- Three steps were too large for one pull request and are split.
- Posting refused comments one by one is gone. The fallback already loses nothing and leaves no stray threads.
- The escaping rules cover links, references and formulas, which GitHub still turned into live content.
