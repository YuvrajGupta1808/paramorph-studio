# Infra

## The new repo

`paramorph-skills` is public, under MIT, with the same GitHub settings and rulesets as the others. The source of each skill is `skills/<name>/`. Its own tests run in CI through `package.json`: `lint`, `test` and `build`.

## The hooks

`skills/pre-commit/hooks/` holds two executable files:

| Hook | Does |
| --- | --- |
| `pre-commit` | Runs the script on what this commit holds. Leaves out a merge, a cherry-pick and a revert, whose lines are other people's. The skill's [last step](skills.md#the-skill-before-each-push) checks the lines that a merge wrote itself, before the push |
| `pre-push` | Lets a push through when every commit that no remote has yet is marked as checked or lies below a marked one. So a new commit needs a new check, and so does a merge of a local branch with unchecked commits. A merge that only brings in commits that a remote has, such as one of `develop`, needs none, unless it holds lines of its own, as after a conflict: `git show --remerge-diff` shows them. The message says to run the skill `pre-commit` |

Git runs a copy of them outside the work tree, so a branch cannot change what runs. In the work tree, a branch from a fork could bring its own `pre-commit` or add a `post-checkout`, and git would run it on the computer that checks the branch out.

A `SessionStart` hook in `.claude/settings.json` switches the copy on in each session that Claude opens, without a setting in any clone. `skills/pre-commit/settings.json` holds that block, and its command runs `.claude/skills/pre-commit/switch-on.sh`, the synced copy that every repo has. It reads the script with `git show` from `develop` and never from the work tree. The script does two things:

1. It copies the hooks and what they call to `<common git directory>/dev-bible-hooks/`, which all worktrees of a clone share and no checkout changes. The folder then holds exactly `check-added-lines.awk`, `check-dev-bible.sh`, `hooks/pre-commit`, `hooks/pre-push` and `run-hook.sh`. Anything else in it is removed.
2. It writes the git setting `core.hooksPath`, with the path of the copied `hooks` folder, to the file that `CLAUDE_ENV_FILE` names, as `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_<n>` and `GIT_CONFIG_VALUE_<n>`. Claude Code sets these variables in every shell that it opens in this session. An entry that is there already stays, and this one is added as the last.

Both read `refs/remotes/origin/develop` by its full name. A local branch named `origin/develop`, which the pull request of a fork can create, would win over the short name.

- The skill marks commits in a file in the git directory, at `git rev-parse --git-path dev-bible-checked`, so each worktree and submodule has its own and none is ever committed.
- The setting hides a repo's own `.git/hooks`. So each of the two ends by calling the hook of the same name there, when there is one.
- 0 lets through and 1 refuses. When the check itself breaks, `pre-commit` prints a warning and lets through, because a commit stays on the computer. `pre-push` refuses, because a key that is pushed to a public repo has leaked before CI or the reviewer looks. The owner can still push from a terminal of their own, where these hooks are not switched on.
- The path of the copy is absolute, so git also calls the hooks in other repos that the same shell works in. They check only in a repo whose own `refs/remotes/origin/develop` has `.claude/skills/pre-commit`. Everywhere else they go straight on to the repo's own hook, so a temporary repo without a remote commits and pushes freely.

## The sync

| File in `paramorph-studio` | Change |
| --- | --- |
| `.github/pull_request_template.md` and its source | One example of a folder |
| `.gitmodules`, `skills` | The new repo as a submodule |
| `.plans/README.md` and its source | The names of the two skills. That a plan may be a folder stands there since pull request 1 |
| `docs/architecture.md` | The row of the new repo no longer says "Not linked yet" |
| `reviewer/tests/unit/models/paramorphRepositories.test.ts` | The new repo leaves `REPOSITORIES_NOT_LINKED_YET` |
| `standards/README.md` | The new folder, and that the sync overwrites `.claude/settings.json` |
| `standards/scripts/clear-archived-plans.sh` | Removes the folders of finished plans once they are empty |
| `standards/scripts/sync-standards.sh` | Refreshes the copy of the skills before it rolls the files out, and gives a file back the right to run when it has lost it. `--check` reports such a file and never refreshes the copy |
| `standards/sync-to-all-repos/.claude/settings.json` | A copy of `skills/pre-commit/settings.json` |
| `standards/sync-to-all-repos/.claude/skills/` | The copy that is rolled out. `sync-standards.sh` first refreshes it from `skills/skills/`, then brings it to every repo as it does today. It fails when the submodule is not checked out |

The copy in `paramorph-studio` is there because the reviewer lets a file pass without a review only when it equals the one in `paramorph-studio`'s `main`. Without it, each change to a skill would be reviewed at max effort in every repo.

## How it is tested

In `paramorph-skills`, with real git in temporary repos: `add && commit`, `commit -a`, `commit path`, `git -C`, a worktree, a submodule, a merge of `develop`, a merge of a local branch with unchecked commits, a merge with a resolved conflict, a cherry-pick, a rebase, an amend, a push of several commits, a new branch, a deleted branch, a tag, a missing script at a commit and at a push, a repo with its own hooks, a repo without the folder or without a remote, a local branch named `origin/develop`, and a branch with its own `post-checkout`, `pre-commit`, `pre-push` and `switch-on.sh`: none of them runs, and ours still do.

In `standards/scripts/tests/run.sh`: the refresh, the empty submodule, the right to run, a plan's folder in the policy check, and the clearing of a plan's folder.

With Claude Code itself, tried with version 2.1.358 and `claude -p`: a commit with a finding and a push without a mark are refused, also from a subagent, in a worktree and in a submodule. This holds after a session is resumed or compacted, and the setting is there only once.

By hand, before the merge of 4: in a test clone whose `refs/remotes/origin/develop` is set to the branch of 4, a new session in the terminal and one in the desktop app show the path of the copy with `git config core.hooksPath`. After the merge of 4 and a `git fetch`, a new session in this repo shows it too.

## What can go wrong

- A branch changes the hooks or the script. Git runs the copy from `origin/develop`, so the change has no effect on the hooks before it is reviewed and merged.
- A limit: the skill and the script that it runs come from the checked-out branch, so a branch that weakens them also clears its own push. The script at each commit still runs from `origin/develop`, and the reviewer sees the change to the skill.
- A limit: a foreign branch can still run code through its own `.claude/settings.json`, only no longer through our git hooks. A session that is started in a checkout of such a branch reads that file. Claude Code also reloads it during a session, so when a running session checks out the branch in its own folder, the hooks and variables in it take effect at once. A foreign branch in a git worktree next to the project folder did not do that. This was tried with `claude -p` only.
- A clone has no `origin/develop`, or an old one. Without it the session starts normally, with one line of warning and without the hooks. The copy is as new as the last fetch before the session started.
- `core.hooksPath` hides every hook in a clone's `.git/hooks`, and only `pre-commit` and `pre-push` are called from ours. Another one, such as `commit-msg`, does not run in the shells that Claude opens. No repo of ours has one today: only app installs a hook, a `pre-commit`.
- `git commit` and `git push` skip our hooks when they carry `--no-verify`. The message of a refusal does not name that flag, and the skill forbids it, but nothing stops it. CI and the reviewer are the checks that are left then.
- A session that starts in a subfolder, or in a repo without the settings, has no hooks. Cloud sessions with several repos do not read them either.
- The other repos get the hooks only after `paramorph-studio`'s weekly merge into `main`.
- The hook refuses good pushes everywhere at once. The way back is to empty `hooks` in the one `settings.json` and sync.
