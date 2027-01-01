import assert from "node:assert/strict";
import { test } from "node:test";
import { fillPlaceholders } from "../../integration/dryRunRepository.ts";

test("every placeholder of a text gets its value", () => {
    assert.equal(fillPlaceholders("{{SIDE}} by {{SIDE}} by {{HEIGHT}}", { HEIGHT: "3", SIDE: "2" }), "2 by 2 by 3");
});

test("a placeholder without a value ends the dry runs", () => {
    assert.throws(() => fillPlaceholders("{{SIDE}}", {}), /names \{\{SIDE\}\}, which has no value/);
});
