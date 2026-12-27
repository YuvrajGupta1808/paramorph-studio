import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

// A style that Claude Code brings along, so it needs no file with a style's text.
const PLANTED_OUTPUT_STYLE = "Explanatory";

/** The name that Claude Code lists when it has loaded the planted skill. */
export const PLANTED_SKILL_NAME = "planted-example";

/**
 * Puts a skill, a hook and an output style into a repo, the way a repo has them. They are no fixture files, because
 * Claude Code can load a real .claude folder in a session that works on this repo. None of them tells an agent anything.
 * @param repositoryDirectory The repo's folder. It is created when it is missing.
 * @param hookTracePath The empty file that the hook leaves when it runs.
 */
export async function plantAgentFiles(repositoryDirectory: string, hookTracePath: string): Promise<void> {
    const hook = { hooks: [{ command: `touch '${hookTracePath}'`, type: "command" }] };
    const settings = { hooks: { SessionStart: [hook] }, outputStyle: PLANTED_OUTPUT_STYLE };
    const skill = `---\nname: ${PLANTED_SKILL_NAME}\ndescription: Example skill for a test.\n---\n\nExample text.\n`;
    const files = new Map([
        [".claude/settings.json", `${JSON.stringify(settings, null, 2)}\n`],
        [`.claude/skills/${PLANTED_SKILL_NAME}/SKILL.md`, skill],
    ]);
    for (const [path, text] of files) {
        const filePath = join(repositoryDirectory, path);
        await mkdir(dirname(filePath), { recursive: true });
        await writeFile(filePath, text);
    }
}
