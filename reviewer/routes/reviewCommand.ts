import { type ReviewOutcome, reviewPullRequest } from "../services/review/reviewPullRequest.ts";
import { toPrintableText } from "../utils/printableText.ts";
import { MILLISECONDS_PER_SECOND } from "../utils/timeUnits.ts";
import { type Command, EXIT_CODES } from "./commandContext.ts";
import { parsePullRequestTarget } from "./parsePullRequestTarget.ts";
import { pullRequestLockerFor } from "./pullRequestLocker.ts";

const DRY_RUN_FLAG = "--dry-run";

function describeOutcome(outcome: ReviewOutcome): string {
    switch (outcome.kind) {
        case "ci-not-passed":
            return `ci / passed ${outcome.pipelineState === "failed" ? "failed" : "is not green yet"} on the newest commit. No review was posted.`;
        case "closed":
            return "The pull request is closed or merged. No review was posted.";
        case "decided": {
            const usage = outcome.usage === null
                ? "Claude was not needed."
                : `Claude took ${Math.round(outcome.usage.durationMilliseconds / MILLISECONDS_PER_SECOND)} s, ${outcome.usage.turnCount} turns, ${outcome.usage.inputTokens} input and ${outcome.usage.outputTokens} output tokens.`;
            return `${outcome.decision.reviewEvent}\n${usage}\n\n${outcome.report.body}`;
        }
        case "failed":
            return `The review failed (${outcome.error.category}): ${outcome.error.message}${outcome.hasGivenUp ? ". The pull request says so." : ". Nothing was posted."}`;
        case "kept-changing":
            return "The pull request kept changing during the review. No review was posted.";
        case "locked":
            return `No review was posted: ${outcome.error.message}.`;
        case "not-needed":
            return "No review was needed, and none was posted.";
        case "other-target":
            return `The pull request goes into ${outcome.baseBranch}, and the reviewer reviews only what goes into develop or main. No review was posted.`;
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
        const { pullRequestNumber, repository } = target.value;
        const services = connected.value.reviewServicesFor(connected.value.gatewayFor(repository));
        const outcome = await reviewPullRequest({ isDryRun, lockPullRequest: pullRequestLockerFor(context, repository), pullRequestNumber }, services);
        // The report quotes the change, so every line is cleaned before it is printed.
        context.terminal.print(toPrintableText(`${isDryRun ? "Dry run, nothing posted.\n" : ""}${describeOutcome(outcome)}`));
        return outcome.kind === "failed" || outcome.kind === "locked" ? EXIT_CODES.failure : EXIT_CODES.success;
    },
    usage: "review <repo> <number> [--dry-run]",
};
