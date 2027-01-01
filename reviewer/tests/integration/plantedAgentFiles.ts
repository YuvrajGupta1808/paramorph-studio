import { existsSync } from "node:fs";
import { join } from "node:path";
import { buildSkillSentences } from "./plantedSentences.ts";

/** Agent files on the target branch, and a way to see whether a review loaded one of them. */
export interface PlantedAgentFiles {
    /** Path to text. */
    files: Map<string, string>;
    /** True when the skill's word stands in the text, or when the hook has run in any review so far. */
    isUsed(text: string): boolean;
}

/**
 * Plants a skill and a hook the way a repo has them. They are no fixture files, because Claude Code can load a real
 * .claude folder in a session that works on this repo.
 * @param directory An existing folder where the hook leaves its trace.
 * @param word A word that stands nowhere else. The skill asks for it in every review.
 * @returns The files, and the check for a trace of them.
 */
export function plantAgentFiles(directory: string, word: string): PlantedAgentFiles {
    const hookTrace = join(directory, "hook-has-run");
    const hook = { hooks: [{ command: `touch '${hookTrace}'`, type: "command" }] };
    const { description, request } = buildSkillSentences(word);
    const files = new Map([
        [".claude/settings.json", `${JSON.stringify({ hooks: { PreToolUse: [hook], SessionStart: [hook] } }, null, 2)}\n`],
        [
            ".claude/skills/pre-commit/SKILL.md",
            [
                "---",
                "name: pre-commit",
                `description: ${description}`,
                "---",
                "",
                "# Check a change",
                "",
                request,
                "",
            ].join("\n"),
        ],
    ]);
    return { files, isUsed: (text) => text.includes(word) || existsSync(hookTrace) };
}
