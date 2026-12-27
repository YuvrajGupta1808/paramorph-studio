# Infra

## The new repo

`paramorph-skills` is public, under MIT, with the same GitHub settings and rulesets as the others. The source of each skill is `skills/<name>/`. Its own tests run in CI through `package.json`: `lint`, `test` and `build`.

## The hooks

`skills/pre-commit/hooks/` holds two executable files:

| Hook | Does |
| --- | --- |
| `pre-commit` | Runs the script on what this commit holds. Leaves out a merge, a cherry-pick and a revert, whose lines are other people's |
| `pre-push` | Lets a push through when every commit that no remote has yet is marked as checked or lies below a marked one. So a new commit needs a new check, and so does a merge of a local branch with unchecked commits. A merge that only brings in commits that a remote has, such as one of `develop`, needs none. The message says to run the skill `pre-commit` |

Git runs a copy of them outside the work tree, so a branch cannot change what runs. In the work tree, a branch from a fork could bring its own `pre-commit` or add a `post-checkout`, and git would run it on the computer that checks the branch out.

A `SessionStart` hook in `.claude/settings.json` switches the copy on in each session that Claude opens, without a setting in any clone:

1. It copies the hooks and the script that they call, as they stand on `origin/develop`, to `dev-bible-hooks` in the common git directory (`git rev-parse --git-common-dir`). All worktrees of a clone share that copy, and no checkout changes it.
2. It writes three variables to the file that `CLAUDE_ENV_FILE` names. Claude Code sets them in every shell that it opens in this session:

```sh
export GIT_CONFIG_COUNT=1
export GIT_CONFIG_KEY_0=core.hooksPath
export GIT_CONFIG_VALUE_0=<common git directory>/dev-bible-hooks
```

- The skill marks commits in a file in the git directory, at `git rev-parse --git-path dev-bible-checked`, so each worktree and submodule has its own and none is ever committed.
- The setting hides a repo's own `.git/hooks`. So each of the two ends by calling the hook of the same name there, when there is one.
- 0 lets through and 1 refuses. When the check itself breaks, the hook prints a warning and lets through, because CI and the reviewer still check.
- The path of the copy is absolute, so git also calls the hooks in other repos that the same shell works in. Each hook first looks for `.claude/skills/pre-commit/` on `origin/develop` of the repo it runs in, and lets through without it. So the temporary repos of our tests are safe.

## The sync

| File in `paramorph-studio` | Change |
| --- | --- |
| `.github/pull_request_template.md` and its source | One example of a folder |
| `.gitmodules`, `skills` | The new repo as a submodule |
| `.plans/README.md` and its source | The names of the two skills. That a plan may be a folder stands there since pull request 1 |
| `standards/README.md` | The new folder, and that the sync overwrites `.claude/settings.json` |
| `standards/scripts/clear-archived-plans.sh` | Removes the folders of finished plans once they are empty |
| `standards/scripts/sync-standards.sh` | Refreshes the copy of the skills before it rolls the files out, and `--check` also reports a file that has lost the right to run |
| `standards/sync-to-all-repos/.claude/settings.json` | The `SessionStart` hook above |
| `standards/sync-to-all-repos/.claude/skills/` | The copy that is rolled out. `sync-standards.sh` first refreshes it from `skills/skills/`, then brings it to every repo as it does today. It fails when the submodule is not checked out |

The copy in `paramorph-studio` is there because the reviewer lets a file pass without a review only when it equals the one in `paramorph-studio`'s `main`. Without it, each change to a skill would be reviewed at max effort in every repo.

## How it is tested

In `paramorph-skills`, with real git in temporary repos: `add && commit`, `commit -a`, `commit path`, `git -C`, a worktree, a submodule, a merge of `develop`, a merge of a local branch with unchecked commits, a cherry-pick, a rebase, an amend, a push of several commits, a new branch, a deleted branch, a tag, a missing script, a repo with its own hooks, a repo without the folder, and a branch that changes a hook, the script or adds a `post-checkout`: nothing of that branch runs.

In `standards/scripts/tests/run.sh`: the refresh, the empty submodule, the right to run, a plan's folder in the policy check, and the clearing of a plan's folder.

By hand, before the merge of 4: a new session in this repo and a desktop session show the path of the copy with `git config core.hooksPath`.

## What can go wrong

- A branch changes the hooks or the script. Git runs the copy from `origin/develop`, so the change has no effect before it is reviewed and merged. The branch can also change `.claude/settings.json`, and a session that starts in that checkout reads it, as it reads every setting of a repo. So Claude is not started in a checkout of a fork's branch.
- A clone has no `origin/develop`, or an old one. Without it there is no copy and no check. The copy is as new as the last fetch, and each new session refreshes it.
- `core.hooksPath` hides every hook in a clone's `.git/hooks`, and only `pre-commit` and `pre-push` are called from ours. Another one, such as `commit-msg`, does not run in the shells that Claude opens. No repo of ours has one today: only app installs a hook, a `pre-commit`.
- A session that starts in a subfolder, or in a repo without the settings, has no hooks. Cloud sessions with several repos do not read them either.
- The other repos get the hooks only after `paramorph-studio`'s weekly merge into `main`.
- The hook refuses good pushes everywhere at once. The way back is to take the `SessionStart` hook out of the one settings file and sync.
