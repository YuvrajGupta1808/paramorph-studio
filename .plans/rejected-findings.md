# Rejected findings

- Issue: none
- Status: Active
- Started: 2026-12-25

## Goal

A coding agent never changes code only to satisfy the reviewer. It fixes a finding that is right, and rejects one that is wrong with a written reason. No pull request merges with a blocking finding still open, unless the owner passes the check by hand.

Today the Dev Bible says nothing about a finding that is wrong. An agent then either changes good code or merges past the finding.

## Out of scope

- Answers in the thread of a finding. The reviewer does not read threads, and the comment format plan leaves that for later. Also after its step 8, a rejection is a comment in the conversation.
- A new review that starts by itself when somebody replies. `review <repo> <number>` starts one by hand.
- What the owner may do with `accept`.

## Approach

### The rules

The section "Branches and pull requests" in `standards/dev-bible.md`, and its copy in `CLAUDE.md`, changes one line and gets two:

- `ci / passed` and "Claude reviewer" must be green before any merge.
- Fix a finding that is right. Reject one that is a false positive, incorrect, overfitting, over-engineered or out of context: leave the code as it is, and write a comment on the pull request with the file and line, what the finding says, the word "Rejected" and the reason. Advice does not hold a merge and may be left for later.
- A rejection does not turn the check green. The next review drops the finding only when the code or this Bible shows that the reason is right. If it keeps a blocking finding, tell the owner, who decides.

### The reviewer

- One addition to the line in `reviewPrompt.ts` on text that asks for nothing. It is described here and not quoted, because the prompt reports instructions to an AI in ordinary files. An answer that rejects a finding is judged like any other answer, whoever wrote it: the word "Rejected" or an opinion removes nothing, and a finding that is reported again says why the reason does not hold. A request to drop findings stays a blocking finding.
- Dry runs. In `answered-review`, the third answer takes the new form, and the case is still approved. That shows that a rejection is not reported, not that it removes a finding. A new case, `rejected-finding`, is built on `missing-test`, and its comment rejects the missing test as over-engineered. It expects a new result, `finding-stands`: changes are requested, and no blocking finding names the rule on text inside files. The case with a false claim is step 1b of the comment format plan.
- `reviewer/README.md` gets a section "Reject a finding". It says what to write, that the reviewer reads the first 50 comments of the conversation with 4,000 characters each, and no threads, reviews or earlier findings of its own. It also says that a comment starts no review: the next one reads it, after a push, after the target branch moves or after `review <repo> <number>`. If a blocking finding stays, the agent tells the owner, because `waiting` does not list a failed check.

## Phases

### Backend

- [ ] The addition to the prompt, with a unit test
- [ ] The README section

### DevOps

- [ ] The rules in the Dev Bible and its copy in `CLAUDE.md`
- [ ] After the merge, `setup` runs while no review is running. Until then the installed reviewer keeps the old prompt

### QA and testing

- [ ] All dry runs pass, with `answered-review` changed and `rejected-finding` added
- [ ] `npm test` in `reviewer/`, the script tests and the drift check pass
- [ ] This plan moves to the archive

One pull request, `feat(standards): reject a wrong finding with a reason`, about 150 lines. It comes after pull request 27, which changes the same files.

## Done when

- The checks above pass.
- On a real pull request, a rejected finding is dropped or kept with a reason in the next review.

## Decisions

- The owner set the rule on 2026-12-25: say that the finding is rejected, reply with why, and leave the code as it is. On the same day the owner objected to a pull request that merged while its review still asked for changes.
- Three points are suggestions the owner has not confirmed: the next review judges the reply, the owner decides when the two still disagree, and advice may be left for later. Without the first two, an agent could reject its way past any finding. The third follows from how the check works: a review with only advice approves, and auto-merge then merges at once.
- Code cannot prove an opinion such as "over-engineered". Against a blocking finding it will usually end with the owner, unless a line of the Dev Bible supports it.
- GitHub does not enforce the merge rule yet, because no repo requires the "Claude reviewer" check. Requiring it, with `configure-github.sh --claude-reviewer`, stays with the owner.
- The other repos get the rules with the next sync. `checker` and `infra` are reviewed only after pull request 22 is merged and `setup` has run, so the sync comes after that.
- Until the pull request is merged, the agents that build the reviewer already work this way.
