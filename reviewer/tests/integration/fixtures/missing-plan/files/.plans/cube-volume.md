# Volume of a cube

- Issue: none
- Status: Active
- Started: 2026-12-26

## Goal

`calculateCubeVolume` returns the volume of a cube from the length of its side.

## Out of scope

- Other shapes.

## Approach

It calls `boxVolume` with the same side three times, so both have the same checks.

## Steps

- [x] 1. Add `calculateCubeVolume`.
- [ ] 2. Give a reason that speaks of the one side.

## Done when

`npm test` passes, with a test for a normal side, a side of zero and a negative side. After step 2, a test checks the reason.

## Decisions

- A function of its own, because a cube has one size and a caller should not repeat it.
