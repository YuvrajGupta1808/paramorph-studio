# Paramorph Studio

A CAD app for single parts. People open or draw a part, say what to change in plain words, and see proof of what moved and what did not.

> A paramorph is a crystal that keeps its outside shape while its inside structure changes.

## Status

Planning stage. The repos and their shared engineering standards are set up. The Today columns in the [product requirements](docs/product-requirements.md) say what exists so far.

## How we work

The [Dev Bible](standards/dev-bible.md) holds the rules every repo follows. The sync copies it into the `CLAUDE.md` of this repo and every linked repo, so people and agents read the same text.

## Planned features

The [product requirements](docs/product-requirements.md) say what the app must do, how each new requirement is tested, which version it belongs to, what comes from Chili3D, and what is out of scope for now.

## Repositories

This repo is the parent. It holds the docs, the shared standards and the reviewer, plus one folder per piece, each a link to its own repo. A repo marked "not linked yet" has no folder here yet, and the sync and settings scripts skip it.

| Folder | Repo | Role |
| --- | --- | --- |
| `app` | [paramorph-app](https://github.com/YuvrajGupta1808/paramorph-app) | The CAD app people see and use, a fork of Chili3D |
| `core` | [paramorph-core](https://github.com/YuvrajGupta1808/paramorph-core) | Shared code: connection to the app, AI client, retry loop |
| `server` | [paramorph-server](https://github.com/YuvrajGupta1808/paramorph-server) | The running backend: API, job runs, database, file storage |
| `agent-create` | [paramorph-agent-create](https://github.com/YuvrajGupta1808/paramorph-agent-create) | AI agent for text → part |
| `agent-rebuild` | [paramorph-agent-rebuild](https://github.com/YuvrajGupta1808/paramorph-agent-rebuild) | AI agent for STEP → editable steps, out of scope for now |
| `identity` | [paramorph-identity](https://github.com/YuvrajGupta1808/paramorph-identity) | Sign-in and accounts |
| `checker`, not linked yet | [paramorph-checker](https://github.com/YuvrajGupta1808/paramorph-checker) | The part checker: compares two STEP files and writes a receipt |
| `infra`, not linked yet | [paramorph-infra](https://github.com/YuvrajGupta1808/paramorph-infra) | The Google Cloud setup, written as code |

## Getting the code

One command downloads the parent and every linked repo:

```bash
git clone --recurse-submodules https://github.com/YuvrajGupta1808/paramorph-studio
```

## Technology

- Backend: .NET (ASP.NET Core) and PostgreSQL
- AI: Gemini API
- App: TypeScript, Three.js and Open CASCADE compiled to WebAssembly, inherited from Chili3D

## Built on

- [Chili3D](https://github.com/xiangechen/chili3d), an open-source browser CAD app under AGPL-3.0. The `app` repo is a fork of it.
- [Open CASCADE](https://dev.opencascade.org/), the geometry engine, under LGPL-2.1.

## Maintaining the repos

This repo and every linked repo carry the same shared files. They are written once in `standards/` and copied out by the scripts in `standards/scripts/`. What each folder holds, the commands, the pipeline, the GitHub settings, the weekly sync and adding a repo are in [standards/README.md](standards/README.md).

## Claude reviewer

`reviewer/` holds Claude reviewer, which reviews pull requests in every repo from the owner's Mac. Setup, commands and the rules it decides by are in [reviewer/README.md](reviewer/README.md).
