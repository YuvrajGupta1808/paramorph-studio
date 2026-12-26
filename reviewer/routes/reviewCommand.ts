import { type ReviewOutcome, reviewPullRequest } from "../services/review/reviewPullRequest.ts";
import { toPrintableText } from "../utils/printableText.ts";
import { pullRequestLockFileFor } from "../utils/reviewerPaths.ts";
import { MILLISECONDS_PER_SECOND } from "../utils/timeUnits.ts";
import { type Command, EXIT_CODES } from "./commandContext.ts";
import { parsePullRequestTarget } from "./parsePullRequestTarget.ts";
import { withFileLock } from "./withFileLock.ts";

const DRY_RUN_FLAG = "--dry-run";

function describeOutcome(outcome: ReviewOutcome): string {
    switch (outcome.kind) {
        case "closed":
            return "The pull request is closed or merged. No review was posted.";
        case "commit-locked":
            return `No review was posted: ${outcome.error.message}.`;
        case "decided": {
            const usage = outcome.usage === null
                ? "Claude was not needed."
                : `Claude took ${Math.round(outcome.usage.durationMilliseconds / MILLISECONDS_PER_SECOND)} s, ${outcome.usage.turnCount} turns, ${outcome.usage.inputTokens} input and ${outcome.usage.outputTokens} output tokens.`;
            return `${outcome.decision.reviewEvent} / ${outcome.decision.checkConclusion}\n${usage}\n\n${outcome.report.body}`;
        }
        case "failed":
            return `The review failed (${outcome.error.category}): ${outcome.error.message}${outcome.hasGivenUp ? ". The check failed." : ". The check stays in progress."}`;
        case "kept-changing":
            return "The pull request kept changing during the review. The check stays in progress for the next poll.";
        case "not-needed":
            return "No review was needed.";
        case "waiting-for-ci":
            return "Waiting for ci / passed. The check stays in progress until it finishes.";
    }
}

/** review <repo> <number> [--dry-run]: reviews one pull request now, forks and drafts included. */
export const reviewCommand: Command = {
    run: async (commandArguments, context) => {
        const isDryRun = commandArguments.includes(DRY_RUN_FLAG);
        const [repositoryName, numberText] = commandArguments.filter((argument) => argument !== DRY_RUN_FLAG);
        const target = parsePullRequestTarget(repositoryName, numberText);
        if (!target.isOk) {
            context.terminal.print(`${target.error.message}. Usage: ${reviewCommand.usage}`);
            return EXIT_CODES.usage;
        }
        const connected = await context.connect();
        if (!connected.isOk) {
            context.terminal.print(connected.error.message);
            return EXIT_CODES.failure;
        }
        return withFileLock(context, pullRequestLockFileFor(context.paths, target.value.repository, target.value.pullRequestNumber), async () => {
            const services = connected.value.reviewServicesFor(connected.value.gatewayFor(target.value.repository));
            const outcome = await reviewPullRequest({ isDryRun, pullRequestNumber: target.value.pullRequestNumber }, services);
            // The report quotes the change, so every line is cleaned before it is printed.
            context.terminal.print(toPrintableText(`${isDryRun ? "Dry run, nothing posted.\n" : ""}${describeOutcome(outcome)}`));
            return outcome.kind === "failed" || outcome.kind === "commit-locked" ? EXIT_CODES.failure : EXIT_CODES.success;
        });
    },
    usage: "review <repo> <number> [--dry-run]",
};
