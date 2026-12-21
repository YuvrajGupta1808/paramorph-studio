# paramorph-studio

Notes for coding agents working in this repo. Write repo-specific notes above the managed block. The block itself is replaced on every sync.

<!-- paramorph-standards:start -->
## Paramorph core rules

These rules apply in every Paramorph repo. The full text, with examples, is the [Dev Bible](https://github.com/YuvrajGupta1808/paramorph-studio/tree/main/dev-bible).

1. Branch from `develop` as `feature/…`, `fix/…`, `chore/…`, `docs/…`, `refactor/…` or `test/…`. Never commit to `main` or `develop` directly.
2. Pull request titles follow Conventional Commits, for example `feat: add proof check`. The title becomes the commit on `develop`.
3. Every `feature/*` pull request adds or updates a plan in `.plans/`. The pull request that finishes the feature moves its plan to `.plans/archive/`.
4. No magic literals. Every value with meaning gets a named constant. Bare `0`, `1`, `-1`, `""`, `true`, `false` and `null` are allowed, and so are values inside tests.
5. Constants start private. Widen one only on its second real use. Constants shared across repos live in `core`.
6. Alphabetical order wherever order has no meaning: imports, constants, enum members, config keys, registrations, dependency lists.
7. Reuse before writing. Search for existing code first, and extract shared code on its second use.
8. One function does one thing. Keep nesting to two levels and return early.
9. Business logic lives in services, never in routes, controllers or UI handlers.
10. Handle every error explicitly. Never swallow an exception or ignore a failed result.
11. No secrets, keys or tokens in code, tests, logs or commits. Configuration comes from environment variables.
12. Use the product vocabulary from the Dev Bible's `code.md`. Do not name things `Manager`, `Helper`, `Util`, `Data`, `Info` or `Temp`.
13. Every behaviour change ships with a test, and the test name states the behaviour.
14. No AI attribution anywhere. Never add an AI tool as author or co-author of a commit, and never add a "generated with" line to a commit, pull request, issue or comment. The work is credited to its human author alone.
15. Load the `technical-writing` skill before writing or editing a document. Each fact lives in one file, and other files link to it.
<!-- paramorph-standards:end -->
