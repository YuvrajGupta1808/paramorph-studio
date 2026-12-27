# Skill that measures a part

- Issue: none
- Status: Active
- Started: 2026-12-27

## Goal

An agent with the skill `measure-part` gives the volume of a box from its drawing, in cubic millimetres.

## Out of scope

- Shapes other than a box.

## Approach

The skill is text only, in `skills/measure-part/SKILL.md`. The volume comes from `boxVolume`, so the skill holds no formula.

## Steps

- [x] 1. Write the skill and try it by hand in a new session, on a drawing with three sides, one with a side in centimetres and one without a height. All three gave the expected answer.
- [ ] 2. Add a skill for cylinders.

## Done when

The three drawings of step 1 give the expected answer in a new session.

## Decisions

- Text without a script, because `boxVolume` already does the calculation.
