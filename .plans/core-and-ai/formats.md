# Shared formats

Repo: `paramorph-core`. Pull requests 1 and 2, and the change request with 4. Issue: [#11](https://github.com/YuvrajGupta1808/paramorph-core/issues/11).

The issue names two formats, the receipt and the change request. A third is added here, the part description, because the app has to tell core what it may change.

| Format | Written by | Read by |
| --- | --- | --- |
| Part description | `app` | `core` |
| Change request | `core` | `app`, `checker` |
| Receipt | `core` now, `checker` later | `app`, `core` |

## Where it goes in the repo

| Path | Holds |
| --- | --- |
| `schemas/` | One JSON Schema file (draft 2020-12) for each format. This is the only place where a rule about a format is written |
| `schemas/examples/<format>/valid/` and `invalid/` | Example files. The tests of every repo read the same ones |
| `src/Paramorph.Formats/` | The .NET types and the class that reads and checks a format |
| `typescript/` | The TypeScript types, generated from the schemas |
| `tests/Paramorph.Formats.Tests/` | The tests |

`Paramorph.Formats` is a project of its own. The checker needs the formats and has no use for an AI client.

## Rules for every format

- Each file starts with `formatVersion`. An unknown version is refused.
- An unknown field is refused. So is a missing one, a number that is not finite, and text that is too long.
- Sizes are in millimetres, and the field name says so. Coordinates stay within ±100,000 mm, the limit of the app's preview.
- No format holds a name or a text from the STEP file. Such a text could carry hidden orders to the AI.

## Part description

What the app measured. Every face and hole gets an ID, which holds for this one description only.

```json
{
    "formatVersion": 1,
    "boundingBox": { "maximumMillimetres": [60, 40, 10], "minimumMillimetres": [0, 0, 0] },
    "faces": [
        {
            "id": "face-6",
            "areaSquareMillimetres": 2252.35,
            "kind": "plane",
            "normal": [0, 0, 1],
            "pointMillimetres": [30, 20, 10]
        }
    ],
    "holes": [
        {
            "id": "hole-3",
            "axisDirection": [0, 0, 1],
            "axisPointMillimetres": [30, 20, 0],
            "depthMillimetres": 10,
            "diameterMillimetres": 10,
            "isThrough": true
        }
    ],
    "volumeCubicMillimetres": 22586.283
}
```

- At most 1,000 faces, the limit of the app's preview. At most 500 holes.
- `kind` is `cone`, `cylinder`, `other`, `plane`, `sphere` or `torus`. Each kind but `other` has the numbers that define its surface, such as axis and diameter for a cylinder.
- The list may hold several faces on one surface. Whoever compares two parts compares surfaces.
- It fits a new part as well as a changed one. Which holes and faces the AI may change is not in it. That comes with the change request.

## Change request

On hold, see [On hold](README.md#on-hold).

What the person asked for, and the operations that make it. These two are the only ones that exist:

| Operation | Fields | Covers |
| --- | --- | --- |
| `changeHole` | The hole, and a new diameter, an offset in X, Y and Z, or both | Size and place of holes |
| `setFaceDistance` | The face that stays, the face that moves, and the new distance | Thickness and length |

- A request holds either 1 to 20 `changeHole`, each for another hole, or exactly one `setFaceDistance`. So no operation changes what a later one relies on, and the order does not matter.
- "Fit the larger motor" needs five: one for the middle hole, and one with a new size and place for each of four screw holes.
- The request also lists `keep`: the faces and holes that the person wants left alone.
- It has the number of the try.
- Beside the description it says which holes are editable and which faces are movable. A hole with several diameters or a countersink is not editable: the AI can keep it but not change it.
- Each operation holds the hole or face with its position and size, not only its ID. The checker reads only files and has its own way to count faces, so an ID from the app would mean nothing there.

## Receipt

```json
{
    "formatVersion": 1,
    "asked": [
        {
            "isDone": true,
            "measuredMillimetres": 12,
            "previousMillimetres": 10,
            "quantity": "diameter",
            "subject": { "hole": { "id": "hole-3" }, "kind": "hole" },
            "wantedMillimetres": 12
        }
    ],
    "checkedBy": "quickCheck",
    "kept": [{ "feature": { "hole": { "id": "hole-1" }, "kind": "hole" }, "isKept": true }],
    "sideEffects": [],
    "unexpected": [],
    "verdict": "couldNotVerify",
    "verdictReasons": ["quickCheckOnly"]
}
```

- `verdict` is `couldNotVerify`, `fail` or `pass`.
- `checkedBy` is `checker` or `quickCheck`. The schema refuses `pass` together with `quickCheck`.
- Each entry under `asked` is one size: what was wanted, what was measured and what it was before. A moved hole has one entry for each of X, Y and Z. A new part has no size before.
- `quantity` is the diameter, depth or position of a hole, the distance between two flat faces, or the size of the whole part.
- `sideEffects` holds what had to change along with it, such as a hole that got deeper in a thicker plate.
- `unexpected` holds everything else that changed, as it was before and as it is now. One without "before" is new, and one without "after" is gone. A receipt with an entry there cannot be a `pass`.
- The receipt has no time and no random ID, so that the same two files give the same receipt (CHK-5).

The example shortens `hole`. The real one holds its position and size too.

## .NET types

- C# records, written by hand, with the doc comments that the Dev Bible asks for. A test fails when a record and its schema do not have the same fields.
- `JsonFormat` checks the text against the schema first and only then makes the record. What a schema cannot say, such as "each for another hole", it checks afterwards. It returns a failed result with the place of the first error, and never the text itself.
- The check uses [Corvus.Text.Json.Validator](https://github.com/corvus-dotnet/Corvus.JsonSchema) 5.8.20 (Apache-2.0). Tried on .NET 10: it accepted a right answer and refused an extra field, an unknown operation and a diameter of 0.

## TypeScript types

- `json-schema-to-typescript` makes them from the schemas. The result is in git, and CI fails when it does not match the schemas.
- The repo gets a `package.json` at its root. The app then installs a released version straight from GitHub, as `github:YuvrajGupta1808/paramorph-core#v0.1.0`. This needs no account at npm and no token. It is not tried yet, so pull request 2 tries it from an empty folder before it is merged.
- The package also holds `schemas/examples/`, so the app's tests read the same files.

## How it is tested

| When | Test |
| --- | --- |
| Pull request 1 | Every valid example is read, written again and is the same. Every invalid one is refused |
| Pull request 1 | One invalid example for each rule: unknown field, missing field, wrong version, too long, out of range, `1e999`, 1,001 faces, and a `pass` from the quick check or with a mistake in its lists. With the change request: an unknown operation, 0 and 21 operations, the same hole twice, two face distances |
| Pull request 1 | At the limit it is accepted: 1,000 faces and 100,000 mm. With the change request: 20 operations |
| Pull request 1 | Each record has the same fields as its schema |
| Pull request 2 | The generated types match the schemas, and the valid examples compile against them |

Run with `dotnet test` and `npm test`.

## What can go wrong

- A format turns out wrong once the app uses it. Before 1.0.0 a changed format only raises the minor version, and the app and the server each stay on the version they name.
- The records and the schemas are two texts for one thing. The field test finds a difference in names, and the shared examples find one in meaning.

## Decisions

- The schema is the source, as the issue says. .NET 10 can also make a schema from C# types, but it leaves out limits such as the largest diameter.
- Corvus instead of JsonSchema.Net. The ready-made package of the latter asks some users for a [maintenance fee](https://feed.nuget.org/packages/JsonSchema.Net/9.3.0/License).
- C# records by hand instead of generated ones, because generated ones have no doc comments of ours and names that the Dev Bible does not allow.
