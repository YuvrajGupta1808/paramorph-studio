import type { PullRequest, PullRequestFile, PullRequestSnapshot } from "../../models/pullRequest.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import { toPrintableLine } from "../../utils/printableText.ts";
import type { Terminal } from "../../utils/terminal.ts";
import { fail, type Result, succeed } from "../../utils/result.ts";
import { formatCheckMarker } from "./checkMarker.ts";
import { isSameSnapshot, readSnapshot } from "./pullRequestSnapshot.ts";
import { formatReviewHeading, readReviewHeadline } from "./reviewHeading.ts";
import type { CommitLocker } from "./reviewPullRequest.ts";

const ACCEPTED_TITLE = "Accepted by the owner";
const SHORT_COMMIT_LENGTH = 7;

function describeChange(snapshot: PullRequestSnapshot, files: PullRequestFile[], headline: string): string {
    const { pullRequest } = snapshot;
    const lines = [
        `#${pullRequest.number} ${pullRequest.title}`,
        pullRequest.url,
        `${pullRequest.headRepository}:${pullRequest.headBranch} into ${pullRequest.baseBranch}, by @${pullRequest.author}`,
        `Head commit ${pullRequest.headCommitId}`,
        `Claude reviewer now says: ${headline}`,
        "",
        `${files.length} changed file(s):`,
        ...files.map((file) => `  ${file.status.padEnd(9)} +${file.additions} -${file.deletions}  ${file.path}`),
    ];
    // Every line holds text from the pull request, so each is cleaned before it reaches the terminal.
    return lines.map(toPrintableLine).join("\n");
}

// Said before anything else, because passing the check is the last thing auto-merge waits for.
function warnAboutAutoMerge(terminal: Terminal, snapshot: PullRequestSnapshot): void {
    const method = snapshot.pullRequest.autoMergeMethod;
    if (method !== null) {
        terminal.print(`Auto-merge is on (${toPrintableLine(method)}): accepting will merge this pull request as soon as every other required check passes.\n`);
    }
}

async function showChange(gateway: ReviewGateway, terminal: Terminal, snapshot: PullRequestSnapshot): Promise<Result<void>> {
    warnAboutAutoMerge(terminal, snapshot);
    const files = await gateway.listChangedFiles(snapshot.pullRequest.number);
    if (!files.isOk) {
        return files;
    }
    const latest = await gateway.readLatestReview(snapshot.pullRequest.number, snapshot.pullRequest.headCommitId);
    if (!latest.isOk) {
        return latest;
    }
    const headline = latest.value === null ? "no review of this commit yet" : readReviewHeadline(latest.value.body);
    terminal.print(describeChange(snapshot, files.value, headline));
    return succeed(undefined);
}

function describeAccept(pullRequest: PullRequest): string {
    return `The owner accepted head ${pullRequest.headCommitId.slice(0, SHORT_COMMIT_LENGTH)} by hand, in an interactive terminal.`;
}

async function postApproval(gateway: ReviewGateway, pullRequest: PullRequest): Promise<Result<void>> {
    const body = `${formatReviewHeading(ACCEPTED_TITLE)}\n\n${describeAccept(pullRequest)} This approval counts for this commit only.`;
    return gateway.postReview(pullRequest.number, { body, commitId: pullRequest.headCommitId, event: "APPROVE" });
}

async function passCheck(gateway: ReviewGateway, snapshot: PullRequestSnapshot): Promise<Result<void>> {
    const { pullRequest } = snapshot;
    const created = await gateway.createFinishedCheck({
        commitId: pullRequest.headCommitId,
        conclusion: "success",
        detailsUrl: pullRequest.url,
        externalId: formatCheckMarker({ baseCommitId: snapshot.baseCommitId, isAccepted: true }),
        output: { summary: describeAccept(pullRequest), title: ACCEPTED_TITLE },
    });
    // The owner has to know that the approval already stands and counts for a later release.
    return created.isOk ? succeed(undefined) : fail(created.error.category, `the approving review is posted, but the check did not pass: ${created.error.message}. Run accept again.`);
}

async function acceptShown(gateway: ReviewGateway, terminal: Terminal, shown: PullRequestSnapshot): Promise<Result<void>> {
    const isShown = await showChange(gateway, terminal, shown);
    if (!isShown.isOk) {
        return isShown;
    }
    const answer = await terminal.ask("\nType the pull request's number to accept it: ");
    if (answer !== String(shown.pullRequest.number)) {
        return fail("rejected", "not accepted: the number did not match");
    }
    const current = await readSnapshot(gateway, shown.pullRequest.number);
    if (!current.isOk) {
        return current;
    }
    if (!isSameSnapshot(shown, current.value)) {
        return fail("rejected", "not accepted: the pull request changed while it was shown. Run accept again.");
    }
    // The review comes first, so the check never passes without the approval that a release looks for.
    const posted = await postApproval(gateway, current.value.pullRequest);
    return posted.isOk ? passCheck(gateway, current.value) : posted;
}

/**
 * Lets the owner approve a pull request by hand, with a review and a passed check. It works only
 * in an interactive terminal, shows the change, says first when auto-merge would then merge it,
 * and asks for the pull request's number before it changes anything on GitHub.
 * @param pullRequestNumber The pull request.
 * @param gateway GitHub.
 * @param terminal The person at the keyboard.
 * @param lockCommit Takes the lock of the head commit, so no review replaces the check that the owner passes.
 * @returns Success once the review was posted and the check passed, or a failure that says why not.
 */
export async function acceptPullRequest(pullRequestNumber: number, gateway: ReviewGateway, terminal: Terminal, lockCommit: CommitLocker): Promise<Result<void>> {
    if (!terminal.isInteractive()) {
        return fail("rejected", "accept works only in an interactive terminal");
    }
    const shown = await readSnapshot(gateway, pullRequestNumber);
    if (!shown.isOk) {
        return shown;
    }
    const lock = await lockCommit(shown.value.pullRequest.headCommitId);
    if (!lock.isOk) {
        return fail(lock.error.category, `not accepted: ${lock.error.message}`);
    }
    return acceptShown(gateway, terminal, shown.value).finally(lock.value);
}
