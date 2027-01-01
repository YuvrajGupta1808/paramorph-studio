import type { ClaudeUsage } from "../../models/claudeUsage.ts";
import type { PullRequestSnapshot } from "../../models/pullRequest.ts";
import { shortenCommitId } from "../../utils/commitId.ts";
import { maskSecretsInName } from "../../utils/maskSecrets.ts";
import { toPrintableLine } from "../../utils/printableText.ts";
import { MILLISECONDS_PER_SECOND } from "../../utils/timeUnits.ts";

function describeUsage(usage: ClaudeUsage | null): string {
    if (usage === null) {
        return "Claude was not needed";
    }
    const seconds = Math.round(usage.durationMilliseconds / MILLISECONDS_PER_SECOND);
    return `Claude took ${seconds} s at ${usage.effort} effort, ${usage.turnCount} turns, ${usage.inputTokens} input and ${usage.outputTokens} output tokens`;
}

/**
 * Says in one line for the log which commits the reviewer looked at and what that cost. The review itself does not show it.
 * @param snapshot The pull request and its target branch's tip.
 * @param usage What Claude used, or null when it read nothing.
 * @returns The line, without the pull request's name.
 */
export function summarizeReading({ baseCommitId, pullRequest }: PullRequestSnapshot, usage: ClaudeUsage | null): string {
    // A branch name comes from GitHub, so it is cleaned like every other text from outside.
    const baseBranch = toPrintableLine(maskSecretsInName(pullRequest.baseBranch));
    const commits = `head ${shortenCommitId(pullRequest.headCommitId)}, target ${baseBranch} at ${shortenCommitId(baseCommitId)}`;
    return `looked at ${commits}: ${describeUsage(usage)}`;
}
