# Claude reviewer

- Issue: #17
- Status: Closed on 2026-12-26, replaced by `0017-review-without-check.md`
- Started: 2026-12-25

## Goal

Every pull request into `develop` or `main` in every repo that `reviewer/models/paramorphRepositories.ts` lists gets a "Claude reviewer" check and review from a private GitHub App, run on the owner's Mac. An approval lets GitHub's auto-merge merge it. Anything protected, large or not judged waits for the owner.

## Out of scope

- Creating the GitHub App, installing the LaunchAgent, running setup or `configure-github.sh`, and changing GitHub settings. The owner does these after the merge.
- Retiring CodeRabbit's configuration from `standards/sync-to-all-repos/`.
- Inline review threads: the rulesets block a merge while any thread is open.

## Approach

- `reviewer/` is TypeScript that Node 24 runs directly, with no packages. Commands live in `routes/`, the logic in `services/`, types in `models/` and helpers in `utils/`; `main.ts` only wires them.
- A gateway interface stands between the logic and GitHub, so the unit tests run every decision against a fake.
- Claude Code returns findings only. `services/review/decideReview.ts` turns findings and facts into the result.
- `configure-github.sh --claude-reviewer` applies the `claude-reviewer` ruleset and allows auto-merge. The default run leaves auto-merge alone.

## Steps

- [x] Program: sign-in, gateway, job folder, Claude runner, decision, poll, accept, setup
- [x] Unit tests with fakes for every decision
- [x] Dry runs on local branches with planted mistakes
- [x] Ruleset, `configure-github.sh` flag, CI on Node 24, Dev Bible and README changes
- [x] Up to 12 reviews at the same time in one poll
- [x] The owner creates the App and runs setup
- Dropped: `configure-github.sh --claude-reviewer`. No repo ever got the ruleset, and the plan that replaces this one removes it.
- Moved to the plan that replaces this one: the Dev Bible in every linked repo

## Done when

- `bash standards/scripts/tests/run.sh` passes on Node 24, in CI and locally.
- `npm run dry-runs` approves the clean change, requests changes on each planted mistake, and never shows the outside file's text.

## Decisions

- The App ID comes from `PARAMORPH_REVIEWER_APP_ID` at setup, the same variable `configure-github.sh` reads, and is saved in `settings.json` for the LaunchAgent.
- The check's external ID records the target branch's commit, so GitHub, not a local file, says whether a head was reviewed against the current target.
- An owner's accept stands until the head changes or somebody runs `review` on it by hand, even when the target branch moves: the owner accepted the change itself.
- The prompt tells Claude that CI already passed. Without that, Claude lists "tests were not run" as not judged on every change, and nothing would ever pass.
- The key is stored base64-encoded through `security -i` on standard input, because the Keychain item holds one line and an argument would be visible to other processes.
- Claude runs at max effort, as the owner asked. It is stricter than high: it caught a unit-less name in the clean fixture that high let through. The timeout is 25 minutes, because the slowest dry run took 21 seconds a turn and the turn limit is 60.
- `standards/scripts/auto-merge.sh` is the only way agents turn on auto-merge. It reads the target branch's active rules and each matching ruleset, and stops unless "Claude reviewer" from this App is required, because `gh pr merge --auto` merges at once when nothing blocks.
- A default `configure-github.sh` run leaves `allow_auto_merge` alone; only `--claude-reviewer` sets it, once its ruleset is active.
- `waiting` counts open review threads through GitHub's GraphQL API, the only API that says whether a thread is resolved.
- No TypeScript compiler in CI: it would be a package. The type check was run by hand during development.
- One poll reviews up to 12 pull requests at the same time, so a long review does not hold up the others. `reviewPool.ts` says what the number is based on. It is a constant and not a setting, because one Mac runs the reviewer.
- One poll process runs all of its reviews, and `run.lock` still keeps a second poll away. Each head commit has its own lock, so `review` and `accept` work beside the poll on other commits.
- A pause, a plan limit or an unreadable state starts no more reviews, and running ones finish, because a review that is stopped halfway has used its tokens for nothing.
