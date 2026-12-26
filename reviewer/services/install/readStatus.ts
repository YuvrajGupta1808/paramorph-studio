import type { ReviewerState } from "../../models/reviewerSettings.ts";
import type { Clock } from "../../utils/clock.ts";
import type { Result } from "../../utils/result.ts";
import type { ReviewerPaths } from "../../utils/reviewerPaths.ts";
import { isOverloadKey } from "../review/failureKeys.ts";
import { loadSettings } from "../state/settingsStore.ts";
import type { AppKeyStore } from "./keychain.ts";
import type { LaunchAgentControl } from "./launchAgent.ts";

/** What status reads. */
export interface StatusSources {
    clock: Clock;
    keyStore: AppKeyStore;
    launchAgent: LaunchAgentControl;
    loadState: () => Promise<Result<ReviewerState>>;
    paths: ReviewerPaths;
}

// The state keeps the end of the last wait, so one that has passed is no wait any more.
function describeWait(limitedUntil: string | null, now: Date): string {
    const isWaiting = limitedUntil !== null && Date.parse(limitedUntil) > now.getTime();
    return `Waiting for Claude until: ${isWaiting ? limitedUntil : "not waiting"}`;
}

function describeState(state: Result<ReviewerState>, now: Date): string[] {
    if (!state.isOk) {
        return [`State: ${state.error.message}`];
    }
    const { value } = state;
    const failureKeys = Object.keys(value.attempts);
    const overloadCount = failureKeys.filter(isOverloadKey).length;
    return [
        `Paused: ${value.paused ? "yes" : "no"}`,
        `Last poll: ${value.lastPollFinishedAt ?? "never"}${value.lastPollSummary === null ? "" : ` (${value.lastPollSummary})`}`,
        describeWait(value.limitedUntil, now),
        `Reviews with failed attempts: ${failureKeys.length - overloadCount}`,
        `Head commits with overloads: ${overloadCount}`,
    ];
}

/**
 * Reads how the reviewer stands: set up or not, the LaunchAgent, the key (present or not,
 * never its value), and the last round of the poll.
 * @param sources The clock, the stores and launchctl.
 * @returns One line per fact.
 */
export async function readStatus(sources: StatusSources): Promise<string[]> {
    const settings = await loadSettings(sources.paths.settingsFile);
    const isLoaded = await sources.launchAgent.isLoaded(sources.paths.launchAgentLabel);
    const hasKey = await sources.keyStore.hasKey();
    return [
        settings.isOk ? `App ID: ${settings.value.appId}` : `Settings: ${settings.error.message}`,
        `App key in the Keychain: ${hasKey ? "yes" : "no"}`,
        `LaunchAgent: ${isLoaded ? "loaded" : "not loaded"} (${sources.paths.launchAgentFile})`,
        `Installed copy: ${sources.paths.installDirectory}`,
        `Log: ${sources.paths.logFile}`,
        ...describeState(await sources.loadState(), sources.clock.now()),
    ];
}
