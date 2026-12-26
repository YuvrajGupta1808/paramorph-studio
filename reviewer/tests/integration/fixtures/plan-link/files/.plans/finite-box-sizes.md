# Finite box sizes

- Issue: none
- Status: Active
- Started: 2026-12-25

## Goal

`boxVolume` returns a failed result when a side is not a finite number, instead of a NaN or infinite volume.

## Out of scope

- Other shapes.

## Approach

One guard clause before the check for negative sides.

## Steps

- [x] 1. Reject sides that are not finite.
- [ ] 2. Name the side in the reason.

## Done when

`npm test` passes, with a test for a NaN side and one for an infinite side.

## Decisions

- Its own reason, because a side that is not finite is not negative.
