import { type ReviewOutcome, reviewPullRequest } from "../services/review/reviewPullRequest.ts";
import { toPrintableText } from "../utils/printableText.ts";
import { type Command, EXIT_CODES } from "./commandContext.ts";
import { commitLockerFor } from "./commitLocker.ts";
import { parsePullRequestTarget } from "./parsePullRequestTarget.ts";

const DRY_RUN_FLAG = "--dry-run";

function describeOutcome(outcome: ReviewOutcome): string {
    switch (outcome.kind) {
        case "closed":
            return "The pull request is closed or merged. No review was posted.";
        case "decided":
            return `${outcome.decision.reviewEvent} / ${outcome.decision.checkConclusion}\n\n${outcome.report.fullText}`;
        case "failed":
            return `The review failed (${outcome.error.category}): ${outcome.error.message}${outcome.hasGivenUp ? ". The check failed." : ". The check stays in progress."}`;
        case "kept-changing":
            return "The pull request kept changing during the review. The check stays in progress for the next poll.";
        case "locked":
            return `No review was posted: ${outcome.error.message}.`;
        case "not-needed":
            return "The pull request changed during the review, and its head commit already has a finished check. No review was posted.";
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
        const { pullRequestNumber, repository } = target.value;
        const services = connected.value.reviewServicesFor(connected.value.gatewayFor(repository));
        const outcome = await reviewPullRequest({ isDryRun, lockCommit: commitLockerFor(context, repository), pullRequestNumber }, services);
        // The report quotes the change, so every line is cleaned before it is printed.
        context.terminal.print(toPrintableText(`${isDryRun ? "Dry run, nothing posted.\n" : ""}${describeOutcome(outcome)}`));
        return outcome.kind === "failed" || outcome.kind === "locked" ? EXIT_CODES.failure : EXIT_CODES.success;
    },
    usage: "review <repo> <number> [--dry-run]",
};
