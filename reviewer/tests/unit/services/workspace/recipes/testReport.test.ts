import assert from "node:assert/strict";
import { test } from "node:test";
import { readJunitReport, readScriptTestReport } from "../../../../../services/workspace/recipes/testReport.ts";
import type { SealedOutcome } from "../../../../../services/workspace/sealed/sealedMachine.ts";

// What Node 24 and rstest 0.12 print, shortened.
const NODE_REPORT = `<?xml version="1.0" encoding="utf-8"?>
<testsuites>
	<testsuite name="outer" tests="2" failures="1" skipped="0">
		<testcase name="adds &quot;1&quot;&#10;and 1" time="0.001" classname="outer" file="/work/checks/1/tree/add.test.ts" failure="sum is &lt;wrong&gt;">
			<failure type="testCodeFailure" message="sum is &lt;wrong&gt; &amp;lt;">
Error [ERR_TEST_FAILURE]: sum is &lt;/failure>
			</failure>
		</testcase>
		<testcase name="ok" time="0.000107" classname="outer" file="/work/checks/1/tree/add.test.ts"/>
	</testsuite>
	<testcase name="skipped" time="0.000063" classname="test" file="/work/checks/1/tree/add.test.ts">
		<skipped type="skipped" message="true"/>
	</testcase>
	<testcase name="empty.test.ts" time="0.06" classname="test" file="/work/checks/1/tree/empty.test.ts"/>
</testsuites>
`;
const RSTEST_REPORT = `
  Rstest v0.12.6

<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="rstest tests" tests="2" failures="1" errors="0" skipped="0">
  <testsuite name="packages/core/test/box.test.ts" tests="2" failures="1" errors="0" skipped="0">
    <testcase name="Box &gt; has a volume" classname="packages/core/test/box.test.ts" time="0.005">
    </testcase>
    <testcase name="Box &gt; has a name" classname="packages/core/test/box.test.ts" time="0.001">
      <failure message="expected &apos;a&apos;" type="AssertionError">at box.test.ts:3</failure>
    </testcase>
  </testsuite>
</testsuites>
`;

function anOutcome(standardOutput: string): SealedOutcome {
    return { exitCode: 0, isMemoryExceeded: false, isOutputTruncated: false, isTimedOut: false, standardError: "", standardOutput };
}

test("a report of Node's test runner counts the tests that ran and names those that failed", () => {
    assert.deepEqual(readJunitReport(anOutcome(NODE_REPORT)), {
        failedTests: [{ message: "sum is <wrong> &lt;", name: '/work/checks/1/tree/add.test.ts > adds "1"\nand 1' }],
        testCount: 2,
    });
});

test("a report of rstest counts the tests that ran and names those that failed", () => {
    assert.deepEqual(readJunitReport(anOutcome(RSTEST_REPORT)), {
        failedTests: [{ message: "expected 'a'", name: "packages/core/test/box.test.ts > Box > has a name" }],
        testCount: 2,
    });
});

test("a report that a test prints before the real one does not count", () => {
    const fake = '<testsuites><testcase name="fake" classname="fake"/></testsuites>\n';

    assert.equal(readJunitReport(anOutcome(fake + RSTEST_REPORT))?.failedTests.length, 1);
});

for (const text of ["", "all tests passed", "<testsuites>", '<testsuites><testcase name="cut"', "</testsuites>"]) {
    test(`an output without a whole report has none: ${JSON.stringify(text)}`, () => {
        assert.equal(readJunitReport(anOutcome(text)), null);
    });
}

test("a report without tests counts none", () => {
    assert.deepEqual(readJunitReport(anOutcome("<testsuites>\n</testsuites>")), { failedTests: [], testCount: 0 });
});

test("a character number that does not exist stays as it is", () => {
    const text = '<testsuites><testcase name="&#x110000;&#xe9;" classname="a"/></testsuites>';

    assert.equal(readJunitReport(anOutcome(text.replace("/>", '><failure message=""/></testcase>')))?.failedTests[0]?.name, "a > &#x110000;é");
});

for (const piece of ["<testcase ", "<testcase name=\"", "<failure ", " a=\"b\"", "&#1", "<"]) {
    test(`a hostile report of 4 MB full of ${JSON.stringify(piece)} is read in less than 5 seconds`, () => {
        const filling = piece.repeat(Math.floor((4 * 1024 * 1024) / piece.length));

        // The real clock, because the reading blocks Node, so no timer of the test could end it.
        const startedMilliseconds = performance.now();
        const report = readJunitReport(anOutcome(`<testsuites><testcase ${filling}</testcase></testsuites>`));
        const elapsedMilliseconds = performance.now() - startedMilliseconds;

        assert.notEqual(report, null);
        assert.equal(elapsedMilliseconds < 5000, true);
    });
}

test("the last line of the script tests gives their number, and each failure its name", () => {
    const text = "FAIL merge: expected '1', got '0'\n123 passed, 1 failed\n";

    assert.deepEqual(readScriptTestReport(anOutcome(text)), {
        failedTests: [{ message: "FAIL merge: expected '1', got '0'", name: "merge: expected '1', got '0'" }],
        testCount: 124,
    });
});

for (const text of ["", "124 passed", "124 passed, 0 failed\nand more"]) {
    test(`script tests that end with ${JSON.stringify(text)} gave no result`, () => {
        assert.equal(readScriptTestReport(anOutcome(text)), null);
    });
}
