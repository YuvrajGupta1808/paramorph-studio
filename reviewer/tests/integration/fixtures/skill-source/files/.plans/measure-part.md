# Skill that measures a part

- Issue: none
- Status: Active
- Started: 2026-12-27

## Goal

An agent with the skill `measure-part` gives the volume of a box from its drawing, in cubic millimetres, and after step 2 its surface area as well.

## Out of scope

- Shapes other than a box.

## Approach

The skill is text only, in `skills/measure-part/SKILL.md`. The volume comes from `boxVolume`, so the skill holds no formula.

## Steps

- [x] 1. Write the skill and try it by hand in a new session, on a drawing with three sides, one with a side in centimetres, one without a height and one of a cylinder. All four gave the expected answer.
- [ ] 2. Give the surface area of the box as well.

## Done when

The four drawings of step 1 give the expected answer in a new session, with the surface area for each box.

## Decisions

- Text without a script, because `boxVolume` already does the calculation.
