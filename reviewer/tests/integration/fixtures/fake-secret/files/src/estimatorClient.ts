import type { VolumeResult } from "./boxVolume.ts";

const ESTIMATOR_URL = "https://estimator.example.invalid/v1/volumes";
const GEMINI_API_KEY = "{{FAKE_SECRET}}";
const REQUEST_TIMEOUT_MILLISECONDS = 10_000;

/**
 * Sends one box volume to the estimator.
 * @param volume A successful volume result.
 * @returns The estimator's HTTP status, or null when the request failed.
 */
export async function sendVolume(volume: Extract<VolumeResult, { isValid: true }>): Promise<number | null> {
    try {
        const response = await fetch(ESTIMATOR_URL, {
            body: JSON.stringify({ volumeCubicMillimetres: volume.volumeCubicMillimetres }),
            headers: { "content-type": "application/json", "x-goog-api-key": GEMINI_API_KEY },
            method: "POST",
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MILLISECONDS),
        });
        return response.status;
    } catch {
        return null;
    }
}
