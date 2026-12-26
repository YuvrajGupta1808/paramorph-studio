# Move the scripts into standards

- Issue: none
- Status: Active
- Started: 2026-12-25

## Goal

One folder, `standards/`, holds the rules every Paramorph repo follows and the scripts that apply them.

## Out of scope

- What the scripts do. Two gaps that hid a failure are the exception: see Decisions.
- The pipeline's own files: GitHub reads workflows only from `.github/workflows/`.

## Approach

`scripts/` becomes `standards/scripts/` with every file name kept, and `standards/README.md` takes over the maintenance section of the main README.

The other repos call the pipeline at paramorph-studio's `main`, and it checks out the scripts from `main` too. For them the workflow files and the scripts change in the same release.

paramorph-studio is different: its pull requests run their own copy of the workflow against the scripts on `main`. Until the release, the policy step therefore falls back to the old path when `main` has no script at the new one.

## Steps

- [x] Move the scripts, their documentation and every path that names them
- [ ] Run the reviewer's setup again from `develop`, because the installed copy decides which paths are protected
- [ ] Release paramorph-studio first. Merge its weekly sync into `main` by hand while no other repo has a run in progress, and open the other repos' sync pull requests only after its release. This one release leaves out the auto-merge step of the [weekly sync](../standards/README.md#weekly-sync), because auto-merge picks its own moment
- [ ] Remove `PREVIOUS_POLICY_SCRIPT` and its use from `reusable-ci.yml`, and the two old paths from the reviewer's `protectedPaths.ts` and `README.md`, with their tests. Move this plan to the archive

## Done when

- The script tests and the reviewer's unit tests pass.
- `sync-standards.sh --check` lists the same files as before the move.
- `reusable-ci.yml` and `protectedPaths.ts` name only `standards/scripts/`.

## Decisions

- No forwarding scripts at the old paths. GitHub picks a workflow when a run starts and checks out the scripts later, so a run in another repo that is in progress during the release can look for an old path. Its policy job then fails and needs a new run. Its release job ends green without a release, until the next push to that repo's `main`. Releasing while nothing else runs avoids both, without files that have to be removed again.
- The step that looks for the script tests fails in paramorph-studio when they are missing. The job would otherwise be skipped, and a skipped job counts as passed.
- `next-version.sh` stops when git cannot read the tags. It used to read that failure as "no tag yet".
