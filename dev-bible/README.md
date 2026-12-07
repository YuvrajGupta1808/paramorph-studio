# Paramorph Dev Bible

How we build Paramorph Studio. These rules apply to every Paramorph repo, to every person and to every coding agent.

## How to read it

Start with [core-rules.md](core-rules.md). It is the one-page version, and it is copied into the `AGENTS.md` of every repo. The chapters below hold the full rules with good and bad examples.

| Chapter | Covers |
| --- | --- |
| [ci-cd.md](ci-cd.md) | What runs on every pull request, every night and every release |
| [code-style.md](code-style.md) | Ordering, constants, reuse, function shape, layers, errors |
| [git-workflow.md](git-workflow.md) | Branches, pull requests, the weekly sync, hotfixes |
| [naming.md](naming.md) | Product vocabulary, banned words, naming per language |
| [plans.md](plans.md) | The `.plans/` folder and the life of one plan |
| [repo-standard.md](repo-standard.md) | The files and GitHub settings every repo carries |
| [security.md](security.md) | Secrets, dependencies, untrusted input, reporting |
| [testing.md](testing.md) | What to test and how a test is written |
| [versioning.md](versioning.md) | Semantic versioning and how releases are cut |

## Rule IDs

Every rule has an ID such as `CODE-2` or `GIT-4`. Cite the ID in a review comment so the reason is one click away.

Every rule also says how it is enforced:

- **Ruleset**: GitHub blocks it.
- **CI**: a pull request check fails.
- **Formatter**: the editor or build fixes or rejects it.
- **Review**: a person or an AI reviewer has to catch it.

A rule marked Review is a candidate for automation. Move it to CI or Formatter when a tool can check it.

## Changing the Bible

The Bible changes through a pull request to `paramorph-studio`, like any other change. If a rule keeps getting broken, either automate it or delete it. A rule nobody follows is worse than no rule.

After a change to [core-rules.md](core-rules.md) or anything under `standards/`, run the sync so every repo gets the new copy. See [repo-standard.md](repo-standard.md).
