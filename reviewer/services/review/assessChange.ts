import type { ChangeSet } from "../../models/changeSet.ts";
import type { ClaudeUsage } from "../../models/claudeUsage.ts";
import type { ReviewFindings, UnjudgedArea } from "../../models/finding.ts";
import type { PullRequestSnapshot } from "../../models/pullRequest.ts";
import { formatFullName } from "../../models/repositoryIdentity.ts";
import type { ReviewDecision } from "../../models/reviewDecision.ts";
import type { ReviewGateway } from "../../models/reviewGateway.ts";
import { type Result, succeed } from "../../utils/result.ts";
import type { ClaudeReviewer } from "../claude/claudeCodeReviewer.ts";
import { buildReviewPrompt, isDescriptionCut } from "../claude/reviewPrompt.ts";
import type { JobWorkspace, WorkspaceOpener } from "../workspace/jobWorkspace.ts";
import { chooseModel } from "./chooseModel.ts";
import { decideReview, type DecisionInput, type ReviewExemption } from "./decideReview.ts";
import { isProtectedPath } from "./protectedPaths.ts";
import { isReleaseOfPassedWork } from "./releaseException.ts";
import { findStandardsCopies } from "./standardsCopy.ts";

/** The parts an assessment uses. */
export interface AssessmentServices {
    claude: ClaudeReviewer;
    /** Makes the random text that marks off untrusted parts of the prompt, new for each review. */
    createFence: () => string;
    gateway: ReviewGateway;
    openWorkspace: WorkspaceOpener;
}

/** The result of looking at one snapshot, before anything is posted. */
export interface Assessment {
    decision: ReviewDecision;
    findings: ReviewFindings | null;
    usage: ClaudeUsage | null;
}

const NO_FINDINGS: Pick<DecisionInput, "findings" | "notJudged" | "protectedPaths"> = {
    findings: [],
    notJudged: [],
    protectedPaths: [],
};

function exempt(exemption: ReviewExemption): Assessment {
    return { decision: decideReview({ ...NO_FINDINGS, exemption }), findings: null, usage: null };
}

// What the code knows Claude cannot have judged, whatever Claude says.
function listUnjudgedByCode(changeSet: ChangeSet, description: string): UnjudgedArea[] {
    const areas: UnjudgedArea[] = changeSet.changedFiles
        .filter((file) => file.isBinary)
        .map((file) => ({ file: file.path, reason: "A binary file: the reviewer does not read it." }));
    for (const file of changeSet.changedFiles.filter((changed) => changed.isSubmodule)) {
        areas.push({ file: file.path, reason: "A submodule pin: the reviewer never fetches the code it points to." });
    }
    if (changeSet.isDiffTruncated) {
        areas.push({ file: null, reason: "The diff was larger than the prompt holds, so part of it was cut." });
    }
    if (isDescriptionCut(description)) {
        areas.push({ file: null, reason: "The description was longer than the prompt holds, so its end was cut." });
    }
    if (changeSet.devBible === null) {
        areas.push({ file: null, reason: "The target branch has no CLAUDE.md to review against." });
    }
    return areas;
}

async function readCopies(snapshot: PullRequestSnapshot, workspace: JobWorkspace, mergeBaseCommitId: string, gateway: ReviewGateway): Promise<Result<Set<string>>> {
    return findStandardsCopies({
        changedFiles: workspace.changeSet.changedFiles,
        readHeadFile: (path) => workspace.readFile(snapshot.pullRequest.headCommitId, path),
        readMergeBaseFile: (path) => workspace.readFile(mergeBaseCommitId, path),
        readStandardsFile: (path) => gateway.readStandardsFile(path),
        repository: gateway.repository,
    });
}

async function reviewInWorkspace(
    snapshot: PullRequestSnapshot,
    workspace: JobWorkspace,
    mergeBaseCommitId: string,
    services: AssessmentServices,
): Promise<Result<Assessment>> {
    const { changeSet } = workspace;
    const copies = await readCopies(snapshot, workspace, mergeBaseCommitId, services.gateway);
    if (!copies.isOk) {
        return copies;
    }
    if (changeSet.changedFiles.length > 0 && changeSet.changedFiles.every((file) => copies.value.has(file.path))) {
        return succeed(exempt("standards-copy"));
    }
    const comments = await services.gateway.listComments(snapshot.pullRequest.number);
    if (!comments.isOk) {
        return comments;
    }
    const prompt = buildReviewPrompt({
        changeSet,
        comments: comments.value,
        fence: services.createFence(),
        pullRequest: snapshot.pullRequest,
        repositoryName: formatFullName(services.gateway.repository),
    });
    const changedPaths = new Set(changeSet.changedFiles.map((file) => file.path));
    const model = await chooseModel({ changeSet, pullRequestNumber: snapshot.pullRequest.number }, services.gateway);
    if (!model.isOk) {
        return model;
    }
    const review = await services.claude.review(prompt, workspace.parentDirectory, changedPaths, model.value);
    if (!review.isOk) {
        return review;
    }
    const findings = { findings: review.value.findings.findings, notJudged: [...review.value.findings.notJudged, ...listUnjudgedByCode(changeSet, snapshot.pullRequest.body)] };
    const decision = decideReview({
        ...findings,
        exemption: null,
        protectedPaths: [...changedPaths].filter((path) => isProtectedPath(path) && !copies.value.has(path)),
    });
    return succeed({ decision, findings, usage: review.value.usage });
}

async function reviewWithClaude(snapshot: PullRequestSnapshot, services: AssessmentServices): Promise<Result<Assessment>> {
    const { gateway } = services;
    const mergeBase = await gateway.readMergeBase(snapshot.baseCommitId, snapshot.pullRequest.headCommitId);
    const fetchSource = await gateway.readFetchSource();
    if (!mergeBase.isOk) {
        return mergeBase;
    }
    if (!fetchSource.isOk) {
        return fetchSource;
    }
    const workspace = await services.openWorkspace({
        baseCommitId: snapshot.baseCommitId,
        fetchSource: fetchSource.value,
        headCommitId: snapshot.pullRequest.headCommitId,
        mergeBaseCommitId: mergeBase.value,
    });
    if (!workspace.isOk) {
        return workspace;
    }
    try {
        return await reviewInWorkspace(snapshot, workspace.value, mergeBase.value, services);
    } finally {
        await workspace.value.remove();
    }
}

/**
 * Looks at one snapshot and decides, posting nothing. Call it only once "ci / passed" is green on
 * the head commit: Claude is told that CI passed.
 * @param snapshot The pull request and its target branch's tip.
 * @param services GitHub, the job folder opener and Claude.
 * @returns The assessment, or a failure.
 */
export async function assessChange(snapshot: PullRequestSnapshot, services: AssessmentServices): Promise<Result<Assessment>> {
    const isRelease = await isReleaseOfPassedWork(snapshot.pullRequest, services.gateway);
    if (!isRelease.isOk) {
        return isRelease;
    }
    if (isRelease.value) {
        return succeed(exempt("release-of-passed-work"));
    }
    return reviewWithClaude(snapshot, services);
}
