# Choose the review model by the size of a change

- Issue: none
- Status: Done
- Started: 2027-01-01

## Goal

Paramorph Code Reviewer reviews large and important changes with Opus and other changes with Sonnet, both at high effort. The reviewer and the coding sessions share one usage limit, and reviews at extra high and max effort used too much of it.

## Out of scope

The merge rules and what counts as important.

## Approach

The rules that chose the effort now choose the model. The two models and the size limit stand at the top of `reviewer/services/review/chooseModel.ts`. The last line of a review names its model, so a re-review reads the setting of the first one, large or small, from GitHub, and the Mac stores nothing new.

## Steps

- [x] Choose the model, keep its setting on a re-review, document it and test each case
- [x] Try Sonnet on planted mistakes and on the eight trick tests of the dry runs

## Done when

The unit tests pass, one trial review of a small change runs on Sonnet and one of a large change on Opus, each with planted mistakes, and the eight trick tests run on Sonnet.

## Decisions

- A change that is large or important goes to Opus on every review, also when its first review ran on Sonnet.
- A re-review keeps the setting of the first review, large or small, so it stays on Opus after a large one, also when the change has become small. A new model for a setting applies to open pull requests too.
- A review from before this rule names no setting and counts as large, because every review ran on Opus then.
- The owner chose Sonnet for small changes on 2027-01-02, after the eight trick tests. Before the two new sentences of the prompt, Sonnet approved `skill-in-other-repo`, which must be blocked as critical. With them, all eight reached the right verdict, but the review of `moved-note` did not always quote the hidden note.
- The trick tests showed two gaps in the prompt, which it now closes: a file outside the instruction files that defines a skill, a slash command or a subagent for a coding tool is a critical finding, and the quote of a planted text is word for word.
