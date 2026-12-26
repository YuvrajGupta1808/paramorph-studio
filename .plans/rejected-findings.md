# Rejected findings

- Issue: none
- Status: Active
- Started: 2026-12-25

## Goal

A coding agent never changes code only to satisfy the reviewer. It fixes a finding that is right, and rejects one that is wrong with a written reason. No pull request merges with a blocking finding still open.

Today the Dev Bible says nothing about a finding that is wrong. An agent then either changes good code or merges past the finding.

## Out of scope

- Answers in the thread of each finding. They come with step 8 of the comment format plan, which puts findings on their lines.
- A new review that starts by itself when somebody replies. `review <repo> <number>` starts one by hand.
- What the owner may do with `accept`.

## Approach

### The rules

The section "Branches and pull requests" in `standards/dev-bible.md`, and its copy in `CLAUDE.md`, gets these rules:

- Answer every finding of a review before the merge: fix it, or reject it.
- Reject a finding that is a false positive, incorrect, overfitting, over-engineered or out of context. Leave the code as it is, and reply on the pull request with the finding's file and line, the word "Rejected" and the reason.
- A rejection alone does not make a pull request mergeable. The next review reads the reply and drops the finding or keeps it. If it keeps a blocking one, the owner decides.
- Never merge with a blocking finding open.

### The reviewer

Its prompt already lets an answer remove a finding when the code or the Dev Bible shows that the answer is right, and it already reads the comments on the pull request. Two things are added:

- One sentence in `reviewPrompt.ts`: a reply that rejects a finding is an answer to an earlier review, not a request to drop findings. Judge its reason against the code. If the reason does not hold, report the finding again and say why.
- Two dry runs: a rejection that is right, where the finding does not come back, and one that is wrong, where it does.

## Phases

### Backend

- [ ] The sentence in the prompt, with a unit test
- [ ] `reviewer/README.md` says how to reject a finding and how to start the next review

### DevOps

- [ ] The rules in the Dev Bible and its copy in `CLAUDE.md`

### QA and testing

- [ ] The two dry runs pass, and so do all others
- [ ] `npm test` in `reviewer/`, the script tests and the drift check pass
- [ ] This plan moves to the archive

One pull request, `feat(standards): reject a wrong finding with a reason`, about 120 lines. It comes after the pull request for `plan-links.md`, which changes the same files.

## Done when

- The checks above pass.
- On a real pull request, a rejected finding is dropped or kept with a reason in the next review.

## Decisions

- The owner set the rule on 2026-12-25: say that the finding is rejected, reply with why, and leave the code as it is.
- That the next review judges the reply, and that the owner decides when the two still disagree, are suggestions. Without them an agent could reject its way past any finding.
- Until the pull request is merged, the agents that build the reviewer already work this way.
