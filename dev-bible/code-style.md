# Code style

Examples are in C# and TypeScript, the two languages the project uses. The rules apply to any language.

## Ordering

**CODE-1. Alphabetical order wherever order has no meaning.** This covers imports, `using` lines, constants, enum members, object and config keys, service registrations, dependency lists, and lists in docs. A sorted list has one correct place for each new item, so two people never argue about where it goes and merge conflicts shrink. *Enforced by: Formatter for imports; Review for the rest.*

```typescript
// Bad
import { Vector3 } from "three";
import { ProofResult } from "./proofResult";
import { AiClient } from "./aiClient";

// Good
import { AiClient } from "./aiClient";
import { ProofResult } from "./proofResult";
import { Vector3 } from "three";
```

**CODE-2. Where order has meaning, keep it and say so.** Pipeline stages, middleware, database migrations and numeric enums are ordered by what they do. Add a one-line comment so nobody sorts them later.

```csharp
// Order matters: authentication must run before authorization.
app.UseAuthentication();
app.UseAuthorization();
```

**CODE-3. Class members follow one section order, alphabetical inside each section.**

1. Constants
2. Static fields
3. Instance fields
4. Constructors
5. Properties
6. Public methods
7. Private methods

*Enforced by: Review.*

## Constants

**CODE-4. No magic literals.** A number or string that carries meaning gets a name. The name says what the value is for, not what it is. *Enforced by: Review.*

Allowed bare: `0`, `1`, `-1`, `""`, `true`, `false`, `null`, and any value inside a test.

```csharp
// Bad
if (leftover.Volume / original.Volume > 0.001)
{
    return ProofResult.Fail(leftover);
}

// Good
private const double MaxLeftoverVolumeRatio = 0.001;

if (leftover.Volume / original.Volume > MaxLeftoverVolumeRatio)
{
    return ProofResult.Fail(leftover);
}
```

```typescript
// Bad: the name repeats the value and explains nothing.
const THREE = 3;

// Good
const MAX_RETRY_COUNT = 3;
```

**CODE-5. Constants start private.** Declare a constant in the narrowest place that works: inside the class or module that uses it. Widen it only when a second place needs the same value. A constant used by more than one repo moves to `core`. *Enforced by: Review.*

**CODE-6. Values that change between environments are configuration, not constants.** URLs, ports, keys, timeouts and limits that differ between your machine and production come from environment variables, read in one place at startup. *Enforced by: Review.*

## Reuse

**CODE-7. Search before you write.** Look for an existing function, type or component first. Check the same repo, then `core`. *Enforced by: Review.*

**CODE-8. Extract on the second use.** The first time, write it in place. The second time, extract it and call it from both places. Do not build a shared abstraction for a use you only imagine, because a wrong abstraction costs more than a duplicate. *Enforced by: Review.*

**CODE-9. Code shared between repos lives in `core`.** Never copy a file from one repo into another. *Enforced by: Review.*

## Functions and files

**CODE-10. One function does one thing.** If you need "and" to describe it, split it. Aim for a function that fits on one screen. *Enforced by: Review.*

**CODE-11. At most two levels of nesting.** Return early instead of nesting, and move inner blocks into named helper functions. *Enforced by: Review.*

```typescript
// Bad
function scoreOf(result: ProofResult | undefined): number {
    if (result) {
        if (result.checks.length > 0) {
            return result.matchScore;
        }
    }
    return 0;
}

// Good
function scoreOf(result: ProofResult | undefined): number {
    if (!result || result.checks.length === 0) {
        return 0;
    }
    return result.matchScore;
}
```

**CODE-12. One file has one job.** Split a file when it starts to hold a second responsibility. *Enforced by: Review.*

**CODE-13. Prefer composition.** Build behaviour from small parts passed in through the constructor. Avoid deep inheritance and large classes that do everything. *Enforced by: Review.*

## Layers

**CODE-14. Keep the layers apart.** A route or controller reads the request, calls one service and shapes the response. A service holds the business logic. A repository talks to the database. No database call in a route, and no HTTP type in a service. *Enforced by: Review.*

Every repo uses the same top-level folders for the same things: `routes` (or `Controllers`), `services`, `models`, `utils`, with tests beside them as described in [testing.md](testing.md).

**CODE-15. One clear entry point.** Each program starts in one file (`Program.cs`, `main.ts`) that wires the parts together and does nothing else. *Enforced by: Review.*

## Errors

**CODE-16. Handle every error explicitly.** Never write an empty `catch`. Never ignore a returned error. Either handle the failure where you can do something useful, or let it travel up with context added. *Enforced by: Review.*

**CODE-17. Expected failures are values, bugs are exceptions.** A STEP file that fails to parse is an expected failure, so return a result that says so. A null where the code guarantees a value is a bug, so throw. The `app` fork already follows this with its `Result` type. *Enforced by: Review.*

## Comments

**CODE-18. A comment explains why, not what.** If the code needs a comment to say what it does, rename things until it does not. *Enforced by: Review.*

## Formatting

**CODE-19. The formatter decides.** `.editorconfig` covers C# and general files, and Biome covers TypeScript in `app`. Nobody argues about spacing in a review. *Enforced by: Formatter and CI.*
