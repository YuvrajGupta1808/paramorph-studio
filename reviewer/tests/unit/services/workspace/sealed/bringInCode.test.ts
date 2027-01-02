import assert from "node:assert/strict";
import { test } from "node:test";
import { bringInGitFolder, checkOutCleanCopy } from "../../../../../services/workspace/sealed/bringInCode.ts";
import type { ProcessOutcome, ProcessRequest } from "../../../../../utils/runProcess.ts";
import { aDiskError, aProcessOutcome, HEAD_COMMIT } from "../../../../fakes/builders.ts";
import { FakeContainer } from "../../../../fakes/fakeContainer.ts";

function aSource(requests: ProcessRequest[], outcome: Partial<ProcessOutcome> = {}) {
    return {
        gitDirectory: "/tmp/job/git",
        runProcess: async (request: ProcessRequest) => {
            requests.push(request);
            return aProcessOutcome(outcome);
        },
        temporaryDirectory: "/tmp/job",
    };
}

test("the git folder goes in through a file, without the owner's name or the Mac's attributes", async () => {
    const container = new FakeContainer();
    const requests: ProcessRequest[] = [];

    const result = await bringInGitFolder(container.openMachine(), aSource(requests));

    const unpacked = container.commands.at(-1);
    assert.equal(result.isOk, true);
    assert.deepEqual(requests[0]?.arguments, ["--no-xattrs", "--uid", "0", "--gid", "0", "--uname", "", "--gname", "", "-cf", "-", "-C", "/tmp/job/git", "."]);
    assert.deepEqual([requests[0]?.outputFile, unpacked?.inputFile, unpacked?.user], ["/tmp/job/code.tar", "/tmp/job/code.tar", "1000:1000"]);
    assert.deepEqual(unpacked?.command, ["/usr/bin/tar", "--no-same-owner", "-xf", "-", "-C", "/work/clean/git"]);
});

for (const outcome of [{ exitCode: 1 }, { isOutputTruncated: true }]) {
    test(`code that cannot be packed never goes in: ${JSON.stringify(outcome)}`, async () => {
        const container = new FakeContainer();

        const result = await bringInGitFolder(container.openMachine(), aSource([], outcome));

        assert.equal(!result.isOk && result.error.category, "unavailable");
        assert.equal(container.commands.length, 0);
    });
}

test("code that the Mac's disk does not take is unavailable, and never goes in", async () => {
    const container = new FakeContainer();
    const source = { ...aSource([]), runProcess: () => Promise.reject(aDiskError("ENOSPC")) };

    const result = await bringInGitFolder(container.openMachine(), source);

    assert.deepEqual(result, { error: { category: "unavailable", message: "the file for the code cannot be used (ENOSPC)" }, isOk: false });
    assert.equal(container.commands.length, 0);
});

test("the reviewer's user checks a commit out, without settings of git, a hook or a filter", async () => {
    const container = new FakeContainer();

    const result = await checkOutCleanCopy(container.openMachine(), { commitId: HEAD_COMMIT, name: "head" });

    const checkOut = container.commands[0];
    assert.equal(result.isOk, true);
    assert.equal(checkOut?.user, "1000:1000");
    assert.deepEqual(checkOut?.command.slice(4), [
        ...["/work/clean/git", "/work/clean/head", HEAD_COMMIT],
        ...["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "submodule.recurse=false"],
    ]);
    assert.deepEqual([checkOut?.environment.GIT_CONFIG_GLOBAL, checkOut?.environment.GIT_CONFIG_NOSYSTEM], ["/dev/null", "1"]);
});

for (const commitId of ["", "develop", "--upload-pack=touch", "a".repeat(39)]) {
    test(`only a whole commit ID is checked out, not ${JSON.stringify(commitId)}`, async () => {
        const container = new FakeContainer();

        const result = await checkOutCleanCopy(container.openMachine(), { commitId, name: "head" });

        assert.equal(!result.isOk && result.error.category, "invalid-input");
        assert.equal(container.commands.length, 0);
    });
}

test("a commit that cannot be checked out is unavailable", async () => {
    const container = new FakeContainer();
    container.answerCommand = () => ({ exitCode: 128 });

    const result = await checkOutCleanCopy(container.openMachine(), { commitId: HEAD_COMMIT, name: "head" });

    assert.equal(!result.isOk && result.error.category, "unavailable");
});
