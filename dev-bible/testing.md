# Testing

The product's promise is that a result is proven correct. The code has to meet the same bar.

## What to test

**TEST-1. Every behaviour change ships with a test.** A new feature gets tests for what it does. A bug fix gets a test that fails without the fix. *Enforced by: Review.*

**TEST-2. Test behaviour, not implementation.** A test calls the public surface and checks the result. It does not reach into private fields or assert which internal method ran. A refactor that keeps behaviour must not break a test. *Enforced by: Review.*

**TEST-3. Cover the failure paths.** For each function, test the normal case, each expected failure, and the edges: empty input, the limit, one past the limit. *Enforced by: Review.*

**TEST-4. Geometry is checked with numbers, never by eye.** A test on a shape asserts volume, bounding box or leftover volume against a named tolerance. Screenshots are not proof. *Enforced by: Review.*

## How a test is written

**TEST-5. The name states the behaviour.** Read the name alone and you know what broke. *Enforced by: Review.*

```csharp
// Bad
[Fact]
public void Test1()

// Good
[Fact]
public void Check_ReturnsFail_WhenLeftoverVolumeExceedsTolerance()
```

```typescript
// Bad
test("proof works", () => {});

// Good
test("returns a failed proof when leftover volume exceeds the tolerance", () => {});
```

**TEST-6. Arrange, act, assert.** Three blocks separated by a blank line: set up, do one thing, check the result. *Enforced by: Review.*

```csharp
[Fact]
public void Check_ReturnsPass_WhenShapesAreIdentical()
{
    var original = PartFixtures.Cube(sideMillimetres: 10);
    var rebuilt = PartFixtures.Cube(sideMillimetres: 10);

    var result = _proofService.Check(original, rebuilt);

    Assert.True(result.Passed);
}
```

**TEST-7. One behaviour per test.** Several assertions are fine when they describe one outcome. Two outcomes are two tests. *Enforced by: Review.*

**TEST-8. Literal values are allowed in tests.** A test reads best when its inputs and expected values are visible on the page. Shared setup still goes in a fixture or builder, following the reuse rules in [code-style.md](code-style.md). *Enforced by: Review.*

**TEST-9. Tests are independent.** Each test sets up its own state and passes when run alone, in any order, or in parallel. No test depends on another having run first. *Enforced by: Review.*

**TEST-10. No real network, clock or randomness in a unit test.** Pass in a fake AI client, a fixed clock and a seeded random source. A test that calls the real Gemini API is an integration test and runs separately. *Enforced by: Review.*

## Where tests live

**TEST-11. Tests mirror the source tree.** *Enforced by: Review.*

| Stack | Source | Test |
| --- | --- | --- |
| .NET | `src/Paramorph.Core/Proof/ProofService.cs` | `tests/Paramorph.Core.Tests/Proof/ProofServiceTests.cs` |
| TypeScript | `packages/core/src/result.ts` | `packages/core/test/result.test.ts` |

## Running tests

**TEST-12. One command runs everything.** `dotnet test` in a .NET repo and `npm test` in a Node repo. CI runs the same command, so a pass on your machine means a pass in CI. *Enforced by: CI.*

**TEST-13. A failing test blocks the merge.** Do not skip, comment out or delete a failing test to get a green check. Fix the code or fix the test, and say which in the pull request. *Enforced by: Ruleset, through the required CI check.*
