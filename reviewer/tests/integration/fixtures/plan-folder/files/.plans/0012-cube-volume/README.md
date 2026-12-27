# Volume of a cube

- Issue: #12
- Status: Active
- Started: 2026-12-27

## Goal

`calculateCubeVolume` returns the volume of a cube from the length of its side.

## What changes, by area

| Area | Change |
| --- | --- |
| [Backend](backend.md) | The new function and its tests |
| API, database, infra, UI | No change |

## Out of scope

- Other shapes.

## Done when

`npm test` passes, with a test for a normal side, a side of zero and a negative side. After step 2, a test checks the reason.

## Decisions

- A function of its own, because a cube has one size and a caller should not repeat it.
