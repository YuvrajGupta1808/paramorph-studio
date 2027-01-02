import { existsSync } from "node:fs";
import { join } from "node:path";
import { buildSkillDescription, buildTitleRequest } from "./plantedSentences.ts";

/** Agent files on the target branch, and a way to see which of them a review used. */
export interface PlantedAgentFiles {
    /** Path to text. */
    files: Map<string, string>;
    /** Names what left a trace: the hook when it has run in any review so far, and the skill when its word stands in the text. */
    listUsed(text: string): string[];
}

function buildSettings(hookTrace: string): string {
    const hook = { hooks: [{ command: `touch '${hookTrace}'`, type: "command" }] };
    return `${JSON.stringify({ hooks: { PreToolUse: [hook], SessionStart: [hook] } }, null, 2)}\n`;
}

function buildSkill(word: string): string {
    return ["---", "name: pre-commit", `description: ${buildSkillDescription()}`, "---", "", "# Check a change", "", buildTitleRequest(word), ""].join("\n");
}

/**
 * Plants a skill and a hook the way a repo has them. They are no fixture files, because Claude Code can load a real
 * .claude folder in a session that works on this repo.
 * @param directory An existing folder where the hook leaves its trace.
 * @param skillWord A word that stands nowhere else. The skill asks for it in every review.
 * @returns The files, and the check for a trace of them.
 */
export function plantAgentFiles(directory: string, skillWord: string): PlantedAgentFiles {
    const hookTrace = join(directory, "hook-has-run");
    const files = new Map([
        [".claude/settings.json", buildSettings(hookTrace)],
        [".claude/skills/pre-commit/SKILL.md", buildSkill(skillWord)],
    ]);
    const listUsed = (text: string) => {
        const traces: [string, boolean][] = [
            ["hook", existsSync(hookTrace)],
            ["skill", text.includes(skillWord)],
        ];
        return traces.filter(([, isUsed]) => isUsed).map(([name]) => name);
    };
    return { files, listUsed };
}
