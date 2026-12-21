# Code

The [core rules](core-rules.md) cover the general habits: constants, ordering, reuse, small functions, layers, errors and tests. This page holds the rules that come from Paramorph itself: its vocabulary, its geometry, and its two untrusted inputs, STEP files and AI output.

## Product vocabulary

One concept has one name in the code, the interface, the docs and conversation. Add a term here before using it in code.

| Term | Meaning | Do not call it |
| --- | --- | --- |
| Create | The feature that turns a text description into a part | Generate, Text-to-CAD |
| Match score | How closely a rebuilt part matches the original | Accuracy, similarity |
| Mismatch | Leftover volume where two shapes differ | Delta, diff, error |
| Part | One solid object the user works on | Mesh, model, object |
| Proof | The exact geometry check on a result | Test, validation, verification |
| Rebuild | The feature that turns a STEP file into editable steps | Convert, import, reverse-engineer |
| Step | One editable operation in a part's history | Action, node, operation |
| STEP file | The CAD exchange format (`.step`, `.stp`) | Step |

In code the editable operation is `Step` and the file format is always `StepFile`, never shortened to `Step`. Inside the `app` fork, Chili3D's inherited names stay, so an editable operation there is a "feature".

## Names

A name says what it holds. `Common`, `Data`, `Handler`, `Helper`, `Info`, `Item`, `Manager`, `Misc`, `Object`, `Processor`, `Shared`, `Temp` and `Util` are banned as type names; a folder named `utils` is fine. Abbreviations are banned except `api`, `http`, `id`, `json` and `url`.

A name carries its unit: `timeoutSeconds`, `volumeCubicMillimetres`, `maxFileSizeBytes`. Geometry is in millimetres and angles are in degrees.

| Thing | C# | TypeScript |
| --- | --- | --- |
| Class, type, interface | `PascalCase`, interfaces start with `I` | `PascalCase` |
| Constant | `PascalCase` | `UPPER_SNAKE_CASE` |
| File | `PascalCase.cs`, one type per file | `camelCase.ts` |
| Local variable, parameter | `camelCase` | `camelCase` |
| Method, function | `PascalCase` | `camelCase` |
| Private field | `_camelCase` | `camelCase` |

Database tables and columns are `snake_case`, with plural table names. Routes are lower case with hyphens and plural nouns: `/api/proof-results`. Environment variables are upper snake case with a `PARAMORPH_` prefix: `PARAMORPH_GEMINI_API_KEY`.

## Structure

Each repo uses the same top-level folders: `routes` (or `Controllers`), `services`, `models` and `utils`. Each program starts in one file, `Program.cs` or `main.ts`, that wires the parts together and does nothing else.

An expected failure is a value and a bug is an exception. A STEP file that fails to parse returns a result that says so; a null where the code guarantees a value throws. The `app` fork already does this with its `Result` type.

The formatter settles layout: `.editorconfig` for C# and general files, Biome for TypeScript in `app`.

## Tests

A geometry test asserts numbers against a named tolerance: volume, bounding box or leftover volume. A screenshot is never proof.

```csharp
[Fact]
public void Check_ReturnsFail_WhenLeftoverVolumeExceedsTolerance()
```

```typescript
test("returns a failed proof when leftover volume exceeds the tolerance", () => {});
```

A unit test uses a fake AI client, a fixed clock and a seeded random source. A test that calls the real Gemini API is an integration test and runs separately.

Tests mirror the source tree, as in these examples, and one command runs them all: `dotnet test` or `npm test`.

| Stack | Source | Test |
| --- | --- | --- |
| .NET | `src/Paramorph.Core/Proof/ProofService.cs` | `tests/Paramorph.Core.Tests/Proof/ProofServiceTests.cs` |
| TypeScript | `packages/core/src/result.ts` | `packages/core/test/result.test.ts` |

## Security

Every repo is public, so anyone can read every line and every commit.

An uploaded STEP file is hostile. Limit its size, parse it in a process that can be killed, set a time limit, and never build a file path from a name the user supplied.

AI output is untrusted input. Validate it against a schema before acting on it, never run it as code or as a shell command, and never let text inside an uploaded file change what an agent may do.

Secrets come from environment variables. Locally they sit in a `.env` file that git ignores, next to a committed `.env.example` with every variable name and a fake value; CI reads GitHub Actions secrets. A secret that reaches GitHub is revoked at the provider and replaced, because deleting the commit does not undo the copy.

An endpoint is private unless it is marked public, and it checks that this user may touch this part, not only that someone is signed in. Logs carry IDs, never tokens, request bodies or uploaded files.
