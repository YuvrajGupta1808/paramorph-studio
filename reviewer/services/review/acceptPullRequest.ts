import type { PullRequestFile, PullRequestSnapshot } from "../../models/pullRequest.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import { toPrintableLine } from "../../utils/printableText.ts";
import type { Terminal } from "../../utils/terminal.ts";
import { fail, type Result, succeed } from "../../utils/result.ts";
import { formatCheckMarker } from "./checkMarker.ts";
import { type CommitLocker, lockHeadCommit } from "./lockHeadCommit.ts";
import { isSameSnapshot, readSnapshot } from "./pullRequestSnapshot.ts";

const ACCEPTED_TITLE = "Accepted by the owner";
const SHORT_COMMIT_LENGTH = 7;

function describeChange(snapshot: PullRequestSnapshot, files: PullRequestFile[], checkTitle: string): string {
    const { pullRequest } = snapshot;
    const lines = [
        `#${pullRequest.number} ${pullRequest.title}`,
        pullRequest.url,
        `${pullRequest.headRepository}:${pullRequest.headBranch} into ${pullRequest.baseBranch}, by @${pullRequest.author}`,
        `Head commit ${pullRequest.headCommitId}`,
        `Claude reviewer now says: ${checkTitle}`,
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
    const latest = await gateway.readLatestReviewerCheck(snapshot.pullRequest.headCommitId);
    if (!latest.isOk) {
        return latest;
    }
    terminal.print(describeChange(snapshot, files.value, latest.value?.title ?? "no check yet"));
    return succeed(undefined);
}

async function passCheck(gateway: ReviewGateway, snapshot: PullRequestSnapshot): Promise<Result<void>> {
    const { pullRequest } = snapshot;
    const shortCommit = pullRequest.headCommitId.slice(0, SHORT_COMMIT_LENGTH);
    const created = await gateway.createFinishedCheck({
        commitId: pullRequest.headCommitId,
        conclusion: "success",
        detailsUrl: pullRequest.url,
        externalId: formatCheckMarker({ baseCommitId: snapshot.baseCommitId, isAccepted: true }),
        output: { summary: `The owner accepted head ${shortCommit} by hand, in an interactive terminal.`, title: ACCEPTED_TITLE },
    });
    if (!created.isOk) {
        return created;
    }
    return gateway.postComment(pullRequest.number, `${ACCEPTED_TITLE} at head ${shortCommit}. The "Claude reviewer" check passes for this commit only.`);
}

async function confirmAccept(gateway: ReviewGateway, terminal: Terminal, shown: PullRequestSnapshot): Promise<Result<void>> {
    const isShown = await showChange(gateway, terminal, shown);
    if (!isShown.isOk) {
        return isShown;
    }
    const answer = await terminal.ask("\nType the pull request's number to accept it: ");
    return answer === String(shown.pullRequest.number) ? succeed(undefined) : fail("rejected", "not accepted: the number did not match");
}

async function passIfUnchanged(gateway: ReviewGateway, shown: PullRequestSnapshot): Promise<Result<void>> {
    const current = await readSnapshot(gateway, shown.pullRequest.number);
    if (!current.isOk) {
        return current;
    }
    if (!isSameSnapshot(shown, current.value)) {
        return fail("rejected", "not accepted: the pull request changed while it was shown. Run accept again.");
    }
    return passCheck(gateway, current.value);
}

/**
 * Lets the owner pass the check by hand. It works only in an interactive terminal, shows the
 * change, says first when auto-merge would then merge it, and asks for the pull request's number
 * before it does anything.
 * @param pullRequestNumber The pull request.
 * @param gateway GitHub.
 * @param terminal The person at the keyboard.
 * @param lockCommit Takes the lock of the head commit, so no review through another pull request replaces its check.
 * @returns Success once the check passed and the comment was posted, or a failure that says why not.
 */
export async function acceptPullRequest(pullRequestNumber: number, gateway: ReviewGateway, terminal: Terminal, lockCommit: CommitLocker): Promise<Result<void>> {
    if (!terminal.isInteractive()) {
        return fail("rejected", "accept works only in an interactive terminal");
    }
    const shown = await readSnapshot(gateway, pullRequestNumber);
    if (!shown.isOk) {
        return shown;
    }
    const commitLock = await lockHeadCommit(lockCommit, gateway.repository, shown.value.pullRequest.headCommitId);
    if (!commitLock.isOk) {
        return fail(commitLock.error.category, `not accepted: ${commitLock.error.message}`);
    }
    try {
        const confirmed = await confirmAccept(gateway, terminal, shown.value);
        return confirmed.isOk ? await passIfUnchanged(gateway, shown.value) : confirmed;
    } finally {
        await commitLock.value();
    }
}
