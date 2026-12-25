import assert from "node:assert/strict";
import { test } from "node:test";
import { IsolatedGit } from "../../../../services/workspace/isolatedGit.ts";
import type { ProcessOutcome, ProcessRequest } from "../../../../utils/runProcess.ts";

const HEADER = "Authorization: Basic dGVzdC10b2tlbi1ub3QtcmVhbA==";

async function runOnce(authorizationHeader: string | null): Promise<ProcessRequest> {
    const requests: ProcessRequest[] = [];
    const git = new IsolatedGit({
        allowedProtocol: "https",
        authorizationHeader,
        gitDirectory: "/job/git",
        gitPath: "/usr/bin/git",
        homeDirectory: "/job/home",
        runProcess: async (request): Promise<ProcessOutcome> => {
            requests.push(request);
            return { exitCode: 0, isOutputTruncated: false, isTimedOut: false, spawnError: null, standardError: "", standardOutput: "" };
        },
        timeoutMilliseconds: 1000,
    });
    await git.run(["fetch", "https://github.com/example/core.git"], "/job");
    const request = requests[0];
    assert.ok(request);
    return request;
}

test("the token goes to git in the environment, never as an argument", async () => {
    const request = await runOnce(HEADER);

    assert.equal(request.environment.GIT_CONFIG_VALUE_0, HEADER);
    assert.ok(!request.arguments.some((argument) => argument.includes("dGVzdC10b2tlbi1ub3QtcmVhbA")));
});

test("git runs without the user's settings, with links, hooks and other transports off", async () => {
    const request = await runOnce(null);

    assert.equal(request.environment.GIT_CONFIG_GLOBAL, "/dev/null");
    assert.equal(request.environment.GIT_CONFIG_NOSYSTEM, "1");
    assert.equal(request.environment.GIT_CONFIG_VALUE_0, undefined);
    for (const setting of ["core.symlinks=false", "core.hooksPath=/dev/null", "protocol.allow=never", "protocol.https.allow=always"]) {
        assert.ok(request.arguments.includes(setting), setting);
    }
});
