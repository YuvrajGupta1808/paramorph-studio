import { isAbsolute } from "node:path";
import type { ReviewerSettings } from "../../models/reviewerSettings.ts";
import { failOnDiskError } from "../../utils/diskError.ts";
import { fail, type Result, succeed } from "../../utils/result.ts";
import { readJsonFile, writeJsonFile } from "./jsonFile.ts";

const APP_ID_PATTERN = /^[0-9]{1,12}$/;
const DAMAGED_MESSAGE = "the reviewer's settings file is damaged. Run setup again.";
const PATH_KEYS = ["claudePath", "gitPath", "nodePath"] as const;
const SETTINGS_FILE_SUBJECT = "the reviewer's settings file";

/**
 * Checks an App ID before it reaches a URL.
 * @param appId The value to check.
 * @returns True for a whole number of up to 12 digits.
 */
export function isAppId(appId: unknown): appId is string {
    return typeof appId === "string" && APP_ID_PATTERN.test(appId);
}

function readSettings(value: unknown): Result<ReviewerSettings> {
    const settings = value as Partial<ReviewerSettings> | null;
    if (settings === null) {
        return fail("not-found", "the reviewer is not set up yet. Run setup.");
    }
    const hasPaths = PATH_KEYS.every((key) => typeof settings[key] === "string" && isAbsolute(settings[key]));
    return isAppId(settings.appId) && hasPaths ? succeed(settings as ReviewerSettings) : fail("invalid-input", DAMAGED_MESSAGE);
}

/**
 * Reads the settings setup saved.
 * @param settingsFile Where they live.
 * @returns The settings, a failure that says to run setup, or "unavailable" for a file that cannot be read.
 */
export function loadSettings(settingsFile: string): Promise<Result<ReviewerSettings>> {
    return failOnDiskError(async () => {
        const value = await readJsonFile(settingsFile);
        return value.isOk ? readSettings(value.value) : fail("invalid-input", DAMAGED_MESSAGE);
    }, SETTINGS_FILE_SUBJECT);
}

/**
 * Saves the settings.
 * @param settingsFile Where they live.
 * @param settings The App ID and the absolute paths of the tools.
 * @returns Success, or "unavailable" for a file that cannot be written.
 */
export function saveSettings(settingsFile: string, settings: ReviewerSettings): Promise<Result<void>> {
    return failOnDiskError(async () => {
        await writeJsonFile(settingsFile, settings);
        return succeed(undefined);
    }, SETTINGS_FILE_SUBJECT);
}
