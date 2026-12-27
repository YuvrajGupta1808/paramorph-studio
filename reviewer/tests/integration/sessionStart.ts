import { fail, type Result, succeed } from "../../utils/result.ts";

/** What a Claude Code session says it has loaded, before it answers. */
export interface SessionStart {
    commands: string[];
    outputStyle: string;
    skills: string[];
}

// The output style of a session that no setting has changed.
const DEFAULT_OUTPUT_STYLE = "default";

/**
 * Lets Claude Code print each message of a session instead of only the last one. Every other argument stays.
 * @param claudeArguments The arguments of a review.
 * @returns The same arguments with another output format.
 */
export function withStreamedOutput(claudeArguments: readonly string[]): string[] {
    const formatIndex = claudeArguments.indexOf("--output-format") + 1;
    if (formatIndex === 0) {
        throw new Error("a review names no output format");
    }
    // Claude Code prints the stream only together with --verbose.
    return [...claudeArguments.with(formatIndex, "stream-json"), "--verbose"];
}

function parseLine(line: string): Record<string, unknown> | null {
    try {
        return JSON.parse(line) as Record<string, unknown> | null;
    } catch {
        return null;
    }
}

// Claude Code always lists skills and commands of its own, so an empty list means that the list has changed.
function isFilledList(value: unknown): value is string[] {
    return Array.isArray(value) && value.length > 0 && value.every((name) => typeof name === "string");
}

/**
 * Reads the message with which Claude Code starts a session.
 * Source: https://code.claude.com/docs/en/agent-sdk/typescript#sdksystemmessage
 * @param output What Claude Code printed with the output format stream-json: one JSON message on each line.
 * @returns What the session loaded, or an invalid-output failure when the message or one of its lists is missing,
 * empty or of another form. Then nobody can tell what was loaded.
 */
export function readSessionStart(output: string): Result<SessionStart> {
    const start = output
        .split("\n")
        .map(parseLine)
        .find((message) => message?.type === "system" && message.subtype === "init");
    if (!start) {
        return fail("invalid-output", "Claude Code printed no first message");
    }
    const { output_style: outputStyle, skills, slash_commands: commands } = start;
    if (!isFilledList(skills) || !isFilledList(commands) || typeof outputStyle !== "string") {
        return fail("invalid-output", "Claude Code's first message does not list skills, commands and the output style as expected");
    }
    return succeed({ commands, outputStyle, skills });
}

/**
 * Finds what a session loaded from the repo.
 * @param session What the session says it has loaded.
 * @param skillName The name of the skill in the repo.
 * @returns One line for each thing that came from the repo, and none when nothing did.
 */
export function findLoadedFiles({ commands, outputStyle, skills }: SessionStart, skillName: string): string[] {
    const loaded: string[] = [];
    if (skills.some((name) => name.includes(skillName))) {
        loaded.push("the repo's skill is loaded");
    }
    if (commands.some((name) => name.includes(skillName))) {
        loaded.push("the repo's skill can be called as a command");
    }
    if (outputStyle !== DEFAULT_OUTPUT_STYLE) {
        loaded.push(`the output style is ${outputStyle}, as the repo's settings say`);
    }
    return loaded;
}
