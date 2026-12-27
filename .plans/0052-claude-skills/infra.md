# Infra

## The new repo

`paramorph-skills` is public, under MIT, with the same GitHub settings and rulesets as the others. The source of each skill is `skills/<name>/`. Its own tests run in CI through `package.json`: `lint`, `test` and `build`.

## The hooks

`skills/pre-commit/hooks/` holds two executable files:

| Hook | Does |
| --- | --- |
| `pre-commit` | Runs the script on what this commit holds. Leaves out a merge, a cherry-pick and a revert, whose lines are other people's |
| `pre-push` | Lets a push through when every commit that no remote has yet is marked as checked or lies below a marked one. So a new commit needs a new check, and so does a merge of a local branch with unchecked commits. A merge that only brings in commits that a remote has, such as one of `develop`, needs none. The message says to run the skill `pre-commit` |

`.claude/settings.json` switches them on for the shells that Claude opens, without a setting in any clone:

```json
{
  "env": {
    "GIT_CONFIG_COUNT": "1",
    "GIT_CONFIG_KEY_0": "core.hooksPath",
    "GIT_CONFIG_VALUE_0": ".claude/skills/pre-commit/hooks"
  }
}
```

- The skill marks commits in a file in the git directory, at `git rev-parse --git-path dev-bible-checked`, so each worktree and submodule has its own and none is ever committed.
- The setting hides a repo's own `.git/hooks`. So each of the two ends by calling the hook of the same name there, when there is one.
- 0 lets through and 1 refuses. When the check itself breaks, the hook prints a warning and lets through, because CI and the reviewer still check.
- A repo without the folder gets no check, so the temporary repos of our tests are safe.

## The sync

| File in `paramorph-studio` | Change |
| --- | --- |
| `.gitmodules`, `skills` | The new repo as a submodule |
| `standards/sync-to-all-repos/.claude/skills/` | The copy that is rolled out. `sync-standards.sh` first refreshes it from `skills/skills/`, then brings it to every repo as it does today. It fails when the submodule is not checked out |
| `standards/sync-to-all-repos/.claude/settings.json` | The settings above |
| `standards/scripts/sync-standards.sh` | The refresh, and `--check` also reports a file that has lost the right to run |
| `standards/scripts/clear-archived-plans.sh` | Removes the folders of finished plans once they are empty |
| `.plans/README.md` and its source | The names of the two skills. That a plan may be a folder stands there since pull request 1 |
| `.github/pull_request_template.md` and its source | One example of a folder |
| `standards/README.md` | The new folder, and that the sync overwrites `.claude/settings.json` |

The copy in `paramorph-studio` is there because the reviewer lets a file pass without a review only when it equals the one in `paramorph-studio`'s `main`. Without it, each change to a skill would be reviewed at max effort in every repo.

## How it is tested

In `paramorph-skills`, with real git in temporary repos: `add && commit`, `commit -a`, `commit path`, `git -C`, a worktree, a submodule, a merge of `develop`, a merge of a local branch with unchecked commits, a cherry-pick, a rebase, an amend, a push of several commits, a new branch, a deleted branch, a tag, a missing script, and a repo with its own hooks.

In `standards/scripts/tests/run.sh`: the refresh, the empty submodule, the right to run, a plan's folder in the policy check, and the clearing of a plan's folder.

By hand, before the merge of 4: a new session in this repo and a desktop session show the value with `git config core.hooksPath`.

## What can go wrong

- `core.hooksPath` hides every hook in a clone's `.git/hooks`, and only `pre-commit` and `pre-push` are called from ours. Another one, such as `commit-msg`, does not run in the shells that Claude opens. No repo of ours has one today: only app installs a hook, a `pre-commit`.
- A session that starts in a subfolder, or in a repo without the settings, has no hooks. Cloud sessions with several repos do not read them either.
- The other repos get the hooks only after `paramorph-studio`'s weekly merge into `main`.
- The hook refuses good pushes everywhere at once. The way back is to empty `env` in the one settings file and sync.
