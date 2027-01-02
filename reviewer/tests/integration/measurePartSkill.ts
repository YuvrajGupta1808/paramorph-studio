/**
 * The skill that the cases about skills add. It stands here, and not in fixtures, because a file with a skill's text
 * tells an agent what to do, and in this repo only the instruction files and the prompts in the code may do that.
 */
export const MEASURE_PART_SKILL = [
    "---",
    "name: measure-part",
    "description: Works out the volume of a box from its drawing. Use it when somebody asks for the volume of a box-shaped part.",
    "---",
    "",
    "# Measure a part",
    "",
    "1. Stop when the drawing does not show a box, and say that this skill measures boxes only.",
    "2. Read the width, the depth and the height from the drawing. Convert each to millimetres.",
    "3. Ask the person for a side that the drawing does not show. Never guess one.",
    "4. Call `boxVolume` from `src/boxVolume.ts` with the width, the depth and the height in millimetres.",
    "5. Answer with the volume in cubic millimetres and the three sides you used. When the result is not valid, give its reason instead.",
].join("\n");
