import { fail, type Result, succeed } from "../../utils/result.ts";
import { COMMAND_NAME } from "../../utils/reviewerPaths.ts";

/**
 * Claude Code permission rules that stop any agent from accepting a pull request or reading
 * the App key. They go in the user's ~/.claude/settings.json, which every session reads. The
 * stars around accept cover the closing quote after a path with a space, escaped quotes, extra
 * spaces and a list of quoted words. They also stop a text that only holds both words.
 */
export const REVIEWER_DENY_RULES: readonly string[] = [
    `Bash(*${COMMAND_NAME}*accept*)`,
    "Bash(*find-generic-password*claude-reviewer*)",
    "Bash(*github-app-private-key*)",
    "Bash(*main.ts*accept*)",
    "Bash(*security dump-keychain*)",
    "Bash(*security -i*)",
    "Read(~/Library/Keychains/**)",
];

/** The settings with the rules added, and which rules were new. */
export interface MergedDenyRules {
    addedRules: string[];
    settings: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Adds the reviewer's deny rules to Claude Code settings, keeping everything already there.
 * @param settings The parsed settings, or null when the file does not exist.
 * @returns The new settings and the rules that were added, or a failure when the file's shape is not understood.
 */
export function mergeDenyRules(settings: unknown): Result<MergedDenyRules> {
    const current = settings ?? {};
    if (!isRecord(current)) {
        return fail("invalid-input", "~/.claude/settings.json is not a JSON object");
    }
    const permissions = current.permissions ?? {};
    if (!isRecord(permissions)) {
        return fail("invalid-input", "permissions in ~/.claude/settings.json is not an object");
    }
    const deny = permissions.deny ?? [];
    if (!Array.isArray(deny) || !deny.every((rule) => typeof rule === "string")) {
        return fail("invalid-input", "permissions.deny in ~/.claude/settings.json is not a list of rules");
    }
    const addedRules = REVIEWER_DENY_RULES.filter((rule) => !deny.includes(rule));
    return succeed({ addedRules, settings: { ...current, permissions: { ...permissions, deny: [...deny, ...addedRules] } } });
}
