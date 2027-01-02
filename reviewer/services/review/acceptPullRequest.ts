import type { PullRequest, PullRequestFile } from "../../models/pullRequest.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import { shortenCommitId } from "../../utils/commitId.ts";
import { toPrintableLine } from "../../utils/printableText.ts";
import { fail, type Result, succeed } from "../../utils/result.ts";
import type { Terminal } from "../../utils/terminal.ts";
import { isSameChange } from "./isSameChange.ts";
import { isReviewedBranch } from "./reviewedBranches.ts";
import { formatReviewHeading, readReviewHeadline } from "./reviewHeading.ts";
import type { PullRequestLocker } from "./reviewPullRequest.ts";

const ACCEPTED_TITLE = "Accepted by the owner";
// "unchanged", the longest status that GitHub gives a file, has 9 letters.
const STATUS_COLUMN_WIDTH = 9;

function describeChange(pullRequest: PullRequest, files: PullRequestFile[], headline: string): string {
    const lines = [
        `#${pullRequest.number} ${pullRequest.title}`,
        pullRequest.url,
        `${pullRequest.headRepository}:${pullRequest.headBranch} into ${pullRequest.baseBranch}, by @${pullRequest.author}`,
        `Head commit ${pullRequest.headCommitId}`,
        `Paramorph Code Reviewer now says: ${headline}`,
        "",
        `${files.length} changed file(s):`,
        ...files.map((file) => `  ${file.status.padEnd(STATUS_COLUMN_WIDTH)} +${file.additions} -${file.deletions}  ${file.path}`),
    ];
    // Every line holds text from the pull request, so each is cleaned before it reaches the terminal.
    return lines.map(toPrintableLine).join("\n");
}

async function showChange(gateway: ReviewGateway, terminal: Terminal, pullRequest: PullRequest): Promise<Result<void>> {
    const files = await gateway.listChangedFiles(pullRequest.number);
    if (!files.isOk) {
        return files;
    }
    const latestReview = await gateway.readLatestReview(pullRequest.number, pullRequest.headCommitId);
    if (!latestReview.isOk) {
        return latestReview;
    }
    const headline = latestReview.value === null ? "no review of this commit yet" : readReviewHeadline(latestReview.value.body);
    terminal.print(describeChange(pullRequest, files.value, headline));
    return succeed(undefined);
}

async function postApproval(gateway: ReviewGateway, { headCommitId, number }: PullRequest): Promise<Result<void>> {
    const explanation = `The owner accepted head ${shortenCommitId(headCommitId)} by hand, in an interactive terminal. This approval counts for this commit only.`;
    return gateway.postReview(number, { body: `${formatReviewHeading(ACCEPTED_TITLE)}\n\n${explanation}`, commitId: headCommitId, event: "APPROVE" });
}

async function acceptShown(gateway: ReviewGateway, terminal: Terminal, shown: PullRequest): Promise<Result<void>> {
    const showResult = await showChange(gateway, terminal, shown);
    if (!showResult.isOk) {
        return showResult;
    }
    const answer = await terminal.ask("\nType the pull request's number to accept it: ");
    if (answer !== String(shown.number)) {
        return fail("rejected", "not accepted: the number did not match");
    }
    const currentPullRequest = await gateway.readPullRequest(shown.number);
    if (!currentPullRequest.isOk) {
        return currentPullRequest;
    }
    if (!isSameChange(shown, currentPullRequest.value)) {
        return fail("rejected", "not accepted: the pull request changed while it was shown. Run accept again.");
    }
    return postApproval(gateway, currentPullRequest.value);
}

/**
 * Lets the owner approve a pull request by hand, with an approving review by the App. It works
 * only in an interactive terminal and for an open pull request into develop or main, shows the
 * change, and asks for the pull request's number before it posts anything.
 * @param pullRequestNumber The pull request.
 * @param gateway GitHub.
 * @param terminal The person at the keyboard.
 * @param lockPullRequest Takes the lock of the pull request, so no review that already runs is posted after the owner's approval.
 * @returns Success once the review was posted, or a failure that says why not.
 */
export async function acceptPullRequest(pullRequestNumber: number, gateway: ReviewGateway, terminal: Terminal, lockPullRequest: PullRequestLocker): Promise<Result<void>> {
    if (!terminal.isInteractive()) {
        return fail("rejected", "accept works only in an interactive terminal");
    }
    const shown = await gateway.readPullRequest(pullRequestNumber);
    if (!shown.isOk) {
        return shown;
    }
    if (!shown.value.isOpen) {
        return fail("rejected", "not accepted: the pull request is closed or merged");
    }
    if (!isReviewedBranch(shown.value.baseBranch)) {
        return fail("rejected", `not accepted: only a pull request into develop or main can be, and this one goes into ${toPrintableLine(shown.value.baseBranch)}`);
    }
    const lock = await lockPullRequest(pullRequestNumber);
    if (!lock.isOk) {
        return fail(lock.error.category, `not accepted: ${lock.error.message}`);
    }
    return acceptShown(gateway, terminal, shown.value).finally(lock.value);
}
