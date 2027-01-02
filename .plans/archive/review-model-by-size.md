# Review small changes with Sonnet

- Issue: none
- Status: Done
- Started: 2027-01-01

## Goal

Paramorph Code Reviewer reviews large and important changes with Opus and other changes with Sonnet, both at high effort. The reviewer and the coding sessions share one usage limit, and reviews at extra high and max effort used too much of it.

## Out of scope

The merge rules, the prompt and what counts as important.

## Approach

The rules that chose the effort now choose the model. `reviewer/models/reviewModels.ts` holds the two models and the size limit. The last line of a review names its model, so a re-review reads the model of the first one from GitHub, and the Mac stores nothing new.

## Steps

- [x] Choose the model, keep it on a re-review, document it and test each case

## Done when

The unit tests pass, and one trial review of a small change runs on Sonnet and one of a large change on Opus, each with planted mistakes.

## Decisions

- A change that is large or important goes to Opus on every review, also when its first review ran on Sonnet.
- A re-review stays on Opus when the first review ran there, also when the change has become small.
- A review from before this rule names no model and counts as Opus, because every review ran on Opus then.
