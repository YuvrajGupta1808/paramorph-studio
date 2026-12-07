# Naming

One concept has one name, and that name is the same in the code, the interface, the docs and the conversation.

## Product vocabulary

This is the starting list, taken from the project README. Add a term here before you use it in code.

| Term | Meaning | Do not call it |
| --- | --- | --- |
| Create | The feature that turns a text description into a part | Generate, Text-to-CAD |
| Match score | How closely a rebuilt part matches the original | Accuracy, similarity |
| Mismatch | Leftover volume where two shapes differ | Diff, error, delta |
| Part | One solid object the user works on | Model, object, mesh |
| Proof | The exact geometry check on a result | Validation, verification, test |
| Rebuild | The feature that turns a STEP file into editable steps | Reverse-engineer, convert, import |
| Step | One editable operation in a part's history | Operation, action, node |
| STEP file | The CAD exchange file format (`.step`, `.stp`) | Step (see below) |

**NAME-1. Use these terms exactly.** *Enforced by: Review.*

**NAME-2. `Step` and `STEP file` are different things.** In code, the editable operation is `Step` and the file format is always `StepFile`. Never shorten `StepFile` to `Step`. *Enforced by: Review.*

**NAME-3. The `app` fork keeps its inherited names.** Chili3D calls an editable operation a "feature". Inside `app`, follow the names that are already there. In our own repos, use the table above.

## Banned names

**NAME-4. Do not use names that say nothing.** *Enforced by: Review.*

| Banned | Why | Use instead |
| --- | --- | --- |
| `Common`, `Misc`, `Shared` | A drawer for unrelated things | A name for what the contents have in common |
| `Data`, `Info`, `Item`, `Object` | Everything is data | The thing itself: `Part`, `ProofResult` |
| `Helper`, `Util`, `Utils` as a class or type name | Hides what it does | The job it does: `VolumeCalculator` |
| `Manager`, `Handler`, `Processor` | Grows without limit | The one job it does: `JobScheduler` |
| `Temp`, `tmp`, `foo`, `x2`, `new`, `old` | Says nothing about content | What the value holds |

A folder named `utils` is fine. A class named `Utils` is not.

**NAME-5. No abbreviations.** Write `configuration`, not `cfg`. Write `response`, not `resp`. The exceptions are terms everyone knows as abbreviations: `id`, `url`, `api`, `http`, `json`. *Enforced by: Review.*

**NAME-6. No negated booleans.** Write `isVisible`, not `isNotHidden`. A boolean reads as a yes-or-no question: `isReady`, `hasSolid`, `canRetry`. *Enforced by: Review.*

## Shape of a name

**NAME-7. Functions are verbs, types are nouns.** `rebuildPart`, `ProofResult`. *Enforced by: Review.*

**NAME-8. A name carries its unit.** `timeoutSeconds`, `volumeCubicMillimetres`, `maxFileSizeBytes`. Geometry is in millimetres and angles are in degrees. *Enforced by: Review.*

## Per language

| Thing | C# | TypeScript |
| --- | --- | --- |
| Class, type, interface | `PascalCase` (interfaces start with `I`) | `PascalCase` |
| Method, function | `PascalCase` | `camelCase` |
| Local variable, parameter | `camelCase` | `camelCase` |
| Private field | `_camelCase` | `camelCase` |
| Constant | `PascalCase` | `UPPER_SNAKE_CASE` |
| File | `PascalCase.cs`, one type per file | `camelCase.ts` |

*Enforced by: Formatter for C# constants and private fields; Review for the rest.*

## Other names

- Branches: see [git-workflow.md](git-workflow.md).
- Environment variables: `PARAMORPH_` prefix, upper snake case, for example `PARAMORPH_GEMINI_API_KEY`.
- Database tables and columns: `snake_case`, tables plural.
- Routes: lower case with hyphens, plural nouns, for example `/api/proof-results`.
