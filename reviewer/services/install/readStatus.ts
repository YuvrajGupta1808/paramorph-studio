import type { ReviewerState } from "../../models/reviewerSettings.ts";
import type { Clock } from "../../utils/clock.ts";
import type { Result } from "../../utils/result.ts";
import type { ReviewerPaths } from "../../utils/reviewerPaths.ts";
import { isOverloadKey } from "../review/failureKeys.ts";
import { isWaitInForce } from "../state/isWaitInForce.ts";
import { loadSettings } from "../state/settingsStore.ts";
import type { AppKeyStore } from "./keychain.ts";
import type { LaunchAgentControl } from "./launchAgent.ts";

/** What status reads. */
export interface StatusSources {
    clock: Clock;
    keyStore: AppKeyStore;
    launchAgent: LaunchAgentControl;
    /** Reads the saved state. Fails when the file is damaged or cannot be read. */
    loadState: () => Promise<Result<ReviewerState>>;
    paths: ReviewerPaths;
}

function describeAnswer(answer: Result<boolean>, yes: string, no: string): string {
    if (!answer.isOk) {
        return `unknown, ${answer.error.message}`;
    }
    return answer.value ? yes : no;
}

function describeState(state: Result<ReviewerState>, now: Date): string[] {
    if (!state.isOk) {
        return [`State: ${state.error.message}`];
    }
    const { value } = state;
    const failureKeys = Object.keys(value.attempts);
    const overloadedCommitCount = failureKeys.filter(isOverloadKey).length;
    return [
        `Paused: ${value.isPaused ? "yes" : "no"}`,
        `Last poll: ${value.lastPollFinishedAt ?? "never"}${value.lastPollSummary === null ? "" : ` (${value.lastPollSummary})`}`,
        `Waiting for Claude until: ${isWaitInForce(value.limitedUntil, now) ? value.limitedUntil : "not waiting"}`,
        `Reviews with failed attempts: ${failureKeys.length - overloadedCommitCount}`,
        `Head commits with overloads: ${overloadedCommitCount}`,
    ];
}

/**
 * Reads how the reviewer stands: set up or not, the LaunchAgent (loaded, not loaded or why
 * that is unknown), the key (present, not present or why that is unknown, never its value), and the last round of the poll.
 * @param sources The clock, the stores and launchctl.
 * @returns One line per fact, without a path: the README lists the files.
 */
export async function readStatus(sources: StatusSources): Promise<string[]> {
    const settings = await loadSettings(sources.paths.settingsFile);
    const isLoaded = await sources.launchAgent.isLoaded(sources.paths.launchAgentLabel);
    const hasKey = await sources.keyStore.hasKey();
    return [
        settings.isOk ? `App ID: ${settings.value.appId}` : `Settings: ${settings.error.message}`,
        `App key in the Keychain: ${describeAnswer(hasKey, "yes", "no")}`,
        `LaunchAgent: ${describeAnswer(isLoaded, "loaded", "not loaded")}`,
        ...describeState(await sources.loadState(), sources.clock.now()),
    ];
}
