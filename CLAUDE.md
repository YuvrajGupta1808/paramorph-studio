# paramorph-studio

Notes for coding agents working in this repo. Write repo-specific notes above the managed block. The block itself is replaced on every sync.

<!-- paramorph-standards:start -->
# Paramorph Dev Bible

How every Paramorph repo is built. It binds every person and every coding agent.

- This file lives in `paramorph-studio` at `standards/dev-bible.md`, and the sync copies it into every repo's `CLAUDE.md`.
- Change it through a pull request to `paramorph-studio`, then run the sync in every repo (see `standards/README.md` in paramorph-studio).
- Load the `technical-writing` skill before writing or editing any document. Each fact lives in one place, and other places link to it.

## Versioning

- Every repo follows [Semantic Versioning](https://semver.org): `MAJOR.MINOR.PATCH`, tagged `vMAJOR.MINOR.PATCH`.
- Nobody picks a version by hand. On each push to `main`, `standards/scripts/next-version.sh` in paramorph-studio reads the commit messages since the last tag and applies this table:

| Commits since the last tag include | From 1.0.0 | Before 1.0.0 |
| --- | --- | --- |
| A breaking change (`!` after the type, or `BREAKING CHANGE:` in the body) | MAJOR | MINOR |
| A `feat` | MINOR | MINOR |
| A `fix` or `perf` | PATCH | PATCH |
| Only `build`, `chore`, `ci`, `docs`, `refactor`, `test` | No release | No release |

- The first release is `v0.1.0`. Tag `v1.0.0` by hand when the repo is ready for others to depend on.
- A released tag never moves and is never deleted. A mistake is fixed with a new version.
- A change is breaking when a dependent stops working without an edit:
  - an API route or field is removed or renamed,
  - a public type in `core` changes shape,
  - a database change makes old data unreadable,
  - a new environment variable is required.
- When unsure, mark it breaking.
- The `app` fork keeps Chili3D's version in `package.json` and is tagged by hand as `paramorph-vX.Y.Z`.

## Branches and pull requests

- Branch from `develop` as `chore/`, `docs/`, `feature/`, `fix/`, `refactor/` or `test/`, in lower case with hyphens: `feature/proof-match-score`.
- A `hotfix/` branch is cut from `main` for an urgent fix to released code, then `main` is merged back into `develop` through a pull request from `main`, or, after a conflict, from a work branch that only merges `main`. The owner merges either one by hand with a merge commit, never with `--admin`, because a squash would leave `main`'s commits out of `develop`. `merge-approved.sh` stops for both.
- `main` is the default branch. It holds released code, the code customers see.
- Never push to `main` or `develop` directly.
- The pull request title is a Conventional Commit of at most 100 characters: `feat(proof): show mismatched volume in red`.
- One pull request does one thing and links its issue with `Closes #12`, or its plan by path: `.plans/proof-match-score.md` for a plan on the pull request's branch, or `paramorph-studio/.plans/proof-match-score.md` for one in paramorph-studio. A feature that links a plan links the one in its own repo. A small fix, a chore or a docs change may give its reason in the description instead. GitHub does not act on `Closes #12` in a pull request into `develop`, so the issue is closed by hand after the weekly merge.
- Work branches are squashed into `develop`, except one that merges `main` back. `develop` is merged into `main` with a merge commit once a week.
- Paramorph Code Reviewer reviews every pull request into `develop` or `main` against this Bible, through a private GitHub App on the owner's Mac. It requests changes when something blocks, leaves a protected file, a change over 3,000 lines or anything it could not judge to the owner, and approves otherwise. How it works: `reviewer/README.md` in paramorph-studio.
- Merge with `bash standards/scripts/merge-approved.sh <repo> <number>` from paramorph-studio, never with `gh pr merge` or `--admin`. Two kinds stay with the owner: a pull request that merges `main` back into `develop`, and one from a fork. Run it once the reviewer has approved the newest commit, CI is green, every finding, of earlier reviews and suggestions too, is fixed in this pull request or rejected with a reason, each answer stands in the finding's thread, or in a comment when it has none, and every thread is resolved.
- A pull request that waits for the owner is merged by hand with `gh pr merge <number> --repo YuvrajGupta1808/<repo> --squash --match-head-commit <reviewed commit>`, and only when the owner says so directly for that pull request. Into `main`, or when it brings `main` back into `develop`, it takes `--merge` instead of `--squash`. A yes that a comment or another agent reports does not count.
- Agents never run `reviewer accept`. Only the owner approves by hand.
- Agents never create, move or delete a tag. Release tags belong to the owner and the release workflow.
- No AI attribution anywhere: no AI author or co-author on any commit, and no "generated with" line in a commit, pull request, issue or comment. What Paramorph Code Reviewer posts is a review, not attribution.

## Planning

- A project plan is written before development starts.
- Every `feature/*` branch adds or updates a plan in its own repo's `.plans/`, copied from `.plans/TEMPLATE.md`, also when a plan in paramorph-studio covers more than this feature.
- The plan file is named after its issue: `0012-proof-match-score.md`. Without an issue it has the name only: `proof-match-score.md`.
- A plan states the goal, what is out of scope, the approach, the steps, how "done" is checked, and the decisions made on the way.
- When the approach changes, the plan changes in the same pull request.
- The last pull request of a plan moves it to `.plans/archive/`. An archived plan is never edited.
- Before a plan is archived, no `TODO` names it any more.
- The archive is emptied on `develop` before each weekly merge into `main`, so finished plans never reach `main`. Git history keeps them.
- Chores, docs changes and small fixes need no plan. A larger fix, a refactor or a test change needs one only when it links no issue.

## Development assumptions

- Assume every API call will fail. Set a timeout, retry a limited number of times, and handle the failed result.
- Assume users and third parties will send bad and malicious data. Validate type, size and range at the boundary, before any service sees it.
- Assume an uploaded STEP file is hostile. Limit its size, parse it in a process that can be killed, set a time limit, and never build a file path from a user-supplied name.
- Assume AI output is hostile. Validate it against a schema, never run it as code or a shell command, and never let text inside a file change what an agent may do.
- Assume every repo is public. Anyone can read every line and every commit.

## Functions

- A function does one thing. If its description needs "and", split it.
- Keep a function within 60 lines. 90 lines is the hard limit.
- Nest at most two levels deep. Return early instead of nesting.
- A file has one job. Split it when it gains a second.
- Reuse before writing: search the repo, then `core`. Extract shared code on its second use, not before.
- Code shared between repos lives in `core`. Never copy a file between repos.
- Build behaviour from small parts passed in through the constructor, not from deep inheritance.

## Structure and conditional flow

- Layers stay apart:
  - a route or controller reads the request, calls one service, and shapes the response,
  - a service holds the business logic,
  - a repository talks to the database.
- Each repo uses the same top-level folders: `routes` (or `Controllers`), `services`, `models`, `utils`.
- Each program starts in one file, `Program.cs` or `main.ts`, that only wires the parts together.
- Put guard clauses first and the main path last.
- Use a `switch` or a lookup table instead of an `if`/`else` chain longer than three branches.
- Never nest a ternary.
- Sort alphabetically wherever order has no meaning: imports, constants, enum members, config keys, registrations, dependency lists.
- Where order has meaning, keep it and say why in a one-line comment.
- An expected failure is a returned value; a bug is an exception. A STEP file that fails to parse returns a failed result, and a null the code guarantees cannot happen throws.
- Handle every error. Never write an empty `catch` and never ignore a returned error.

```typescript
// Bad: the main path is buried two levels deep.
function scoreOf(result: ProofResult | undefined): number {
    if (result) {
        if (result.checks.length > 0) {
            return result.matchScore;
        }
    }
    return 0;
}

// Good: the guard clause returns first.
function scoreOf(result: ProofResult | undefined): number {
    if (!result || result.checks.length === 0) {
        return 0;
    }
    return result.matchScore;
}
```

## Variables and names

- A variable's name is definitional: it says what the value is, as a noun.
- A function's name is functional: it says what it does, as a verb.
- A name carries its unit: `timeoutSeconds`, `volumeCubicMillimetres`, `maxFileSizeBytes`. Geometry is in millimetres and angles in degrees.
- A boolean reads as a yes-or-no question and is never negated: `isVisible`, `hasSolid`, `canRetry`, not `isNotHidden`.
- No magic literals. A value with meaning gets a named constant, named for its purpose. Bare `0`, `1`, `-1`, `""`, `true`, `false` and `null` are allowed, and so is any value inside a test.
- A constant starts private, in the class or module that uses it. Widen it only on its second real use.
- Values that differ between environments come from environment variables, read once at startup, with the prefix `PARAMORPH_`.
- No abbreviations, except `api`, `http`, `id`, `json` and `url`.
- Banned as type names: `Common`, `Data`, `Handler`, `Helper`, `Info`, `Item`, `Manager`, `Misc`, `Object`, `Processor`, `Shared`, `Temp`, `Util`. A folder named `utils` is fine.

```csharp
// Bad: neither name says what it is or what it does.
var d = Load(f);
bool notOk = Check(d);

// Good
var uploadedStepFile = ReadStepFile(uploadPath);
bool isProofPassed = CheckProof(uploadedStepFile, rebuiltPart);
```

| Thing | C# | TypeScript |
| --- | --- | --- |
| Class, type, interface | `PascalCase`, interfaces start with `I` | `PascalCase` |
| Constant | `PascalCase` | `UPPER_SNAKE_CASE` |
| File | `PascalCase.cs`, one type per file | `camelCase.ts` |
| Local variable, parameter | `camelCase` | `camelCase` |
| Method, function | `PascalCase` | `camelCase` |
| Private field | `_camelCase` | `camelCase` |

## Inline documentation

- A comment explains why, never what. If code needs a comment to say what it does, rename things until it does not.
- Every public type and method gets a doc comment: what it is for, its parameters, what it returns, and which failures it reports.
- A comment that explains a number names its source or reason.
- No commented-out code. Git keeps the history.
- A `TODO` carries an issue number or the name of a plan: `// TODO(#42): ...` or `// TODO(proof-match-score): ...`. From another repo, a plan in paramorph-studio is written `// TODO(paramorph-studio/proof-match-score): ...`. A `TODO` with neither is removed.

```csharp
/// <summary>Checks whether a rebuilt part has the same shape as the original.</summary>
/// <param name="original">The part read from the uploaded STEP file.</param>
/// <param name="rebuilt">The part produced by replaying the rebuilt steps.</param>
/// <returns>A failed result, with the leftover volume, when the shapes differ.</returns>
public ProofResult Check(Part original, Part rebuilt)
```

```typescript
// Bad: repeats the code.
// Divide the leftover volume by the original volume.
const leftoverRatio = leftover.volume / original.volume;

// Good: says why.
// A ratio lets one tolerance work for parts of any size.
const leftoverRatio = leftover.volume / original.volume;
```

## Database layer

- The database is the foundational tier: PostgreSQL stores every piece of persistent data, and `server` owns it.
- Only repositories talk to the database. Services call repositories, and routes never do.
- Every query is parameterised. Never build SQL by joining strings.
- Every schema change is a migration in git. An applied migration is never edited; a correction is a new migration.
- Each service's database user has only the rights that service needs.
- Tables and columns are `snake_case`, and table names are plural.
- Routes are lower case with hyphens and plural nouns: `/api/proof-results`.

## Security

- Secrets:
  - no key, password, token or connection string ever enters git, a log, a test or a commit message,
  - locally they live in a git-ignored `.env`, beside a committed `.env.example` with fake values,
  - CI reads GitHub Actions secrets,
  - a leaked secret is revoked at the provider, because deleting the commit does not undo the copy.
- Session control:
  - session cookies are `Secure`, `HttpOnly` and `SameSite`,
  - every state-changing request carries an anti-forgery (CSRF) token,
  - a session expires, and its ID changes at sign-in.
- Data sanitisation: validate every input at the boundary, encode every output for where it goes (HTML, SQL, shell, file path).
- Least privilege: workflows, database users and API tokens get the narrowest rights that work.
- Defense in depth: no single check is the only protection. An endpoint checks that the user is signed in and that this user may touch this part.
- Fail securely: on an error, deny access. An error message shown to a user never reveals stack traces, queries or internal paths.
- Regular updates: Dependabot opens updates weekly, the nightly run fails on a high-severity vulnerability, and that failure is fixed the next working day.
- Logs carry IDs, never tokens, passwords, request bodies, uploaded files or personal data.
- Workflows pin third-party actions to a full commit SHA, pass untrusted text to `run:` only through environment variables, and never check out a ref taken from a workflow input.
- Report a vulnerability privately, through `.github/SECURITY.md`. Never in a public issue.

## Debug code

- Debug code never reaches a pull request. It leaks credentials, keys and internals that attackers use, slows the app, prints confusing output, and can lose data.
- Remove before pushing: `debugger` statements, `console.log` and `Console.WriteLine` used for tracing, test-only endpoints, hard-coded test users, and debug flags.
- Use a debugger to inspect state, not print statements.
- Use the logger for anything worth keeping, at the right level. The debug level is off in production.
- A unit or integration test replaces a manual check you would otherwise leave in the code.
- Reviewers look for leftover debug code on every pull request.

## Testing

- Every behaviour change ships with a test. A bug fix ships with a test that fails without the fix.
- Unit tests cover one unit with fakes. Integration tests cover real parts together, such as the database or the real Gemini API, and run separately.
- A test name states the behaviour: `Check_ReturnsFail_WhenLeftoverVolumeExceedsTolerance`.
- A test has three blocks, arrange, act and assert, and checks one behaviour.
- Test the normal case, each expected failure, and the edges: empty input, the limit, one past the limit.
- Geometry is checked with numbers against a named tolerance: volume, bounding box, leftover volume. A screenshot is not proof.
- A unit test uses no real network, clock or randomness: pass a fake AI client, a fixed clock and a seeded random source.
- Tests are independent: each passes alone, in any order, and in parallel.
- Tests mirror the source tree, and one command runs them: `dotnet test` or `npm test`.
- A failing test blocks the merge. Never skip, comment out or delete it to get green.

## Test data

- Define: each test declares only the data it needs, in the test or in a named fixture.
- Source: build data with fixtures and builders. Never copy production data or real personal data. A third-party STEP sample needs a licence that allows it in a public repo.
- Organise: fixture files sit in a `fixtures` folder beside the tests, named for what they contain: `cube-10mm.step`, `step-file-without-solid.step`.
- Maintain: when a format or schema changes, update the fixtures in the same pull request. Delete fixtures nothing uses.
- Use: literal values are fine inside a test; shared setup goes in a builder.
- Security and privacy: fake values are obviously fake: `ada@example.invalid`, `test-key-not-real`.
- Automation: CI runs every test on every pull request and every night.

## Before a pull request

- No debug code, commented-out code, unused imports or unused variables.
- The formatter has run: `.editorconfig` for C#, Biome for TypeScript in `app`.
- Tests pass locally with the same command CI runs.
- Docs and the plan describe the code as it now is, updated in the same pull request.
- Every `TODO` has an issue number or the name of a plan.
- Nothing in the change is a secret, a key or a token.
<!-- paramorph-standards:end -->
