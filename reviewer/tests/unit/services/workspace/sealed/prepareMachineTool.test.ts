import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { prepareMachineTool } from "../../../../../services/workspace/sealed/prepareMachineTool.ts";
import { FakeContainer } from "../../../../fakes/fakeContainer.ts";

const IMAGE = "mcr.microsoft.com/playwright@sha256:eff16c30e6f3f4af0a03fa4b706120d5e9b0891c344a27d64559aff5900a4a27";

function aFolder(t: TestContext): string {
    const folder = mkdtempSync(join(tmpdir(), "machine-programs-"));
    t.after(() => rmSync(folder, { recursive: true }));
    return folder;
}

function aFetch(respond: () => Response): { calls: string[]; fetchFunction: typeof fetch } {
    const calls: string[] = [];
    const fetchFunction = (async (address: string) => {
        calls.push(address);
        return respond();
    }) as unknown as typeof fetch;
    return { calls, fetchFunction };
}

test("the service starts without a question, and the image is pulled by its digest", async (t) => {
    const container = new FakeContainer();
    const { fetchFunction } = aFetch(() => new Response(null, { status: 503 }));

    await prepareMachineTool({ fetchFunction, programsDirectory: aFolder(t), tool: container.tool });

    assert.deepEqual(
        container.requests.map((request) => request.arguments),
        [
            ["system", "start", "--disable-kernel-install", "--timeout", "60"],
            ["image", "pull", "--progress", "none", "--platform", "linux/arm64", IMAGE],
        ],
    );
});

test("a download with another hash is rejected and not kept, also in place of a changed file", async (t) => {
    const programsDirectory = aFolder(t);
    writeFileSync(join(programsDirectory, "jq-1.8.2-linux-arm64"), "changed");
    const { calls, fetchFunction } = aFetch(() => new Response("not jq", { headers: { "content-length": "6" } }));

    const prepared = await prepareMachineTool({ fetchFunction, programsDirectory, tool: new FakeContainer().tool });

    assert.equal(!prepared.isOk && prepared.error.category, "rejected");
    assert.deepEqual(calls, ["https://github.com/jqlang/jq/releases/download/jq-1.8.2/jq-linux-arm64"]);
    assert.deepEqual(readdirSync(programsDirectory), ["jq-1.8.2-linux-arm64"]);
});

for (const { respond, what } of [
    { respond: () => new Response(null, { headers: { "content-length": "0" }, status: 503 }), what: "answers with an error" },
    { respond: () => new Response("x"), what: "names no size" },
    { respond: () => new Response("x", { headers: { "content-length": String(16 * 1024 * 1024 + 1) } }), what: "is too large" },
    {
        respond: () => {
            throw new TypeError("fetch failed");
        },
        what: "breaks off",
    },
]) {
    test(`a download that ${what} is tried three times and is then unavailable`, async (t) => {
        const { calls, fetchFunction } = aFetch(respond);

        const prepared = await prepareMachineTool({ fetchFunction, programsDirectory: aFolder(t), tool: new FakeContainer().tool });

        assert.equal(!prepared.isOk && prepared.error.category, "unavailable");
        assert.equal(calls.length, 3);
    });
}

for (const action of ["system", "image"]) {
    test(`nothing is downloaded when the step "${action}" fails`, async (t) => {
        const container = new FakeContainer();
        container.answerTool = (toolArguments) => (toolArguments[0] === action ? { exitCode: 1 } : undefined);
        const { calls, fetchFunction } = aFetch(() => new Response("x"));

        const prepared = await prepareMachineTool({ fetchFunction, programsDirectory: aFolder(t), tool: container.tool });

        assert.equal(!prepared.isOk && prepared.error.category, "unavailable");
        assert.equal(calls.length, 0);
    });
}
