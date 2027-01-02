import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReviewToPost } from "../../../../models/reviewGateway.ts";
import { postReport } from "../../../../services/review/postReport.ts";
import { type ErrorCategory, fail, type Result, succeed } from "../../../../utils/result.ts";
import { HEAD_COMMIT } from "../../../fakes/builders.ts";
import { FakeGateway } from "../../../fakes/fakeGateway.ts";
import { RecordingLogger } from "../../../fakes/fakeServices.ts";

const COMMENTS = [{ body: "A finding", line: 3, path: "src/volume.ts", side: "RIGHT" }] as const;
const WITH_THREADS: ReviewToPost = { body: "The summary", comments: COMMENTS, commitId: HEAD_COMMIT, event: "REQUEST_CHANGES" };

/** Posts a report on a fake GitHub that gives the answers in turn. */
async function postTo(answers: Result<void>[], comments: readonly (typeof COMMENTS)[number][] = COMMENTS) {
    const gateway = new FakeGateway();
    const logger = new RecordingLogger();
    const posts: ReviewToPost[] = [];
    gateway.postReview = async (_pullRequestNumber, review) => {
        posts.push(review);
        return answers.shift() ?? succeed(undefined);
    };
    const report = { body: "The summary", comments: [...comments], fullText: "Every finding" };
    const postResult = await postReport({ commitId: HEAD_COMMIT, event: "REQUEST_CHANGES", pullRequestNumber: 12, report }, { gateway, logger });
    return { logger, postResult, posts };
}

const buildRefusal = (category: ErrorCategory) => fail(category, "POST /reviews failed");

test("the verdict and the threads go in one request", async () => {
    const { posts } = await postTo([]);

    assert.deepEqual(posts, [WITH_THREADS]);
});

for (const category of ["unprocessable", "unsubmitted"] as const) {
    test(`a review with threads that fails as "${category}" is posted once more with every finding in the main comment`, async () => {
        const { posts } = await postTo([buildRefusal(category)]);

        assert.deepEqual(posts, [WITH_THREADS, { body: "Every finding", commitId: HEAD_COMMIT, event: "REQUEST_CHANGES" }]);
    });

    test(`a review with threads that fails as "${category}" is logged`, async () => {
        const { logger } = await postTo([buildRefusal(category)]);

        assert.deepEqual(logger.lines, ["error GitHub did not take the threads, so the findings go in the main comment: POST /reviews failed"]);
    });
}

test("a review that GitHub refuses without its threads too is not posted", async () => {
    const { postResult } = await postTo([buildRefusal("unprocessable"), buildRefusal("unprocessable")]);

    assert.equal(postResult.isOk, false);
});

for (const category of ["rejected", "timeout", "unavailable"] as const) {
    test(`a review that fails as "${category}" is not posted once more`, async () => {
        const { posts } = await postTo([buildRefusal(category)]);

        assert.equal(posts.length, 1);
    });
}

test("a refused review without threads is not posted once more", async () => {
    const { posts } = await postTo([buildRefusal("unprocessable")], []);

    assert.equal(posts.length, 1);
});
