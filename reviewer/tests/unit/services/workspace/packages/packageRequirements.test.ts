import assert from "node:assert/strict";
import { test } from "node:test";
import { checkManifest, findForeignRequirement } from "../../../../../services/workspace/packages/packageRequirements.ts";

const REQUIREMENT_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];

for (const range of ["1.2.3", "^1.2.3", "~1.2", "*", "", "1.x", ">=7.24.0 <7.24.7", ">= 2.1.2 < 3.0.0", "^3.25.0 || ^4.0.0", "1.0.0 - 2.0.0", "2.0.0-beta.2+build.5", "latest", "npm:other@^1.0.0", "npm:@scope/other"]) {
    test(`the range ${JSON.stringify(range)} is looked up in the registry`, () => {
        assert.equal(findForeignRequirement({ dependencies: { "@scope/tool": range } }), null);
    });
}

for (const range of [
    "http://192.168.64.1:8080/x.tgz",
    "https://registry.npmjs.org/tool/-/tool-1.0.0.tgz",
    "git+https://git.example.invalid/tool.git",
    "git@git.example.invalid:example/tool.git",
    "example/tool",
    "github:example/tool",
    "file:../tool",
    "link:../tool",
    "../tool",
    "./tool",
    "/etc",
    "~/tool",
    "C:tool",
    "tool.tgz",
    "tool.tar.gz",
    "npm:other@http://192.168.64.1/x.tgz",
    "npm:example/tool",
    "$other",
    "1.0.0\n",
    1,
    null,
    { version: "1.0.0" },
]) {
    test(`the address ${JSON.stringify(range)} is found`, () => {
        assert.equal(findForeignRequirement({ dependencies: { tool: range } }), "tool");
    });
}

for (const field of REQUIREMENT_FIELDS) {
    test(`an address in ${field} is found`, () => {
        assert.equal(findForeignRequirement({ [field]: { first: "1.0.0", tool: "http://192.168.64.1/x.tgz" } }), "tool");
    });

    test(`${field} of another form are found`, () => {
        assert.equal(findForeignRequirement({ [field]: ["tool@http://192.168.64.1/x.tgz"] }), field);
    });
}

test("overrides with ranges, references and groups pass", () => {
    const overrides = { "@scope/tool": { ".": "1.0.0", inner: "$inner" }, "other@^2.0.0": "2.1.0" };

    assert.equal(findForeignRequirement({ overrides }), null);
});

for (const [what, overrides, problem] of [
    ["a web address", { tool: "http://192.168.64.1/x.tgz" }, "tool"],
    ["a git address deeper inside", { tool: { inner: { deepest: "git+ssh://git.example.invalid/tool.git" } } }, "deepest"],
    ["an address as the name", { "tool@http://192.168.64.1/x.tgz": "1.0.0" }, "tool@http://192.168.64.1/x.tgz"],
    ["a reference that is an address", { tool: "$http://192.168.64.1/x.tgz" }, "tool"],
    ["another form", "http://192.168.64.1/x.tgz", "overrides"],
] as const) {
    test(`an override with ${what} is found`, () => {
        assert.equal(findForeignRequirement({ overrides }), problem);
    });
}

test("overrides of many levels are read to the end", () => {
    const text = `{"overrides":${'{"tool":'.repeat(5000)}"example/tool"${"}".repeat(5000)}}`;

    assert.equal(checkManifest(text, "package.json").isOk, false);
});

test("a very wide group of overrides is read to the end", () => {
    const overrides = Object.fromEntries(Array.from({ length: 300_000 }, (_, index) => [`tool-${index}`, {}]));

    assert.equal(findForeignRequirement({ overrides }), null);
});

for (const text of ["", "[]", "null", '{"dependencies":{"tool":"example/tool"}}']) {
    test(`the package file ${JSON.stringify(text)} is rejected`, () => {
        const result = checkManifest(text, "package.json");

        assert.equal(!result.isOk && result.error.category, "rejected");
    });
}

test("a package name of any length is cut in the message", () => {
    const result = checkManifest(JSON.stringify({ dependencies: { ["a".repeat(5000)]: "example/tool" } }), "package.json");

    assert.equal(!result.isOk && result.error.message.length < 400, true);
});
