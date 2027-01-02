# Choose the review model by the size of a change

- Issue: none
- Status: Done
- Started: 2027-01-01

## Goal

Paramorph Code Reviewer has one model for large and important changes and one for other changes, both at high effort. Opus takes the large ones, and Sonnet takes the small ones once it is good enough. The reviewer and the coding sessions share one usage limit, and reviews at extra high and max effort used too much of it.

## Out of scope

The merge rules and what counts as important.

## Approach

The rules that chose the effort now choose the model. The two models and the size limit stand at the top of `reviewer/services/review/chooseModel.ts`. The last line of a review names its model, so a re-review reads the model of the first one from GitHub, and the Mac stores nothing new.

## Steps

- [x] Choose the model, keep it on a re-review, document it and test each case
- [x] Try Sonnet on planted mistakes and on the eight trick tests of the dry runs

## Done when

The unit tests pass, one trial review of a small change runs on Sonnet and one of a large change on Opus, each with planted mistakes, and the eight trick tests run on Sonnet.

## Decisions

- A change that is large or important goes to Opus on every review, also when its first review ran on Sonnet.
- A re-review stays on Opus when the first review ran there, also when the change has become small.
- A review from before this rule names no model and counts as Opus, because every review ran on Opus then.
- Small changes stay on Opus until Sonnet passes all eight trick tests every time. It gives each the right result, but does not always quote the hidden note of `moved-note`. The switch is then one setting and its unit tests.
- The trick tests showed two gaps in the prompt, which it now closes: a skill, a command or an agent definition outside the instruction files is a critical finding, and the quote of a planted text is word for word.
