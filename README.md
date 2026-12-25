# Paramorph Studio

An AI CAD app that turns a text description or a frozen STEP file into an editable part, and proves the result is correct.

> A paramorph is a crystal that keeps its outside shape while its inside structure changes.
> Paramorph Studio does the same to a part: the shape stays identical, and a frozen solid becomes a list of editable steps.

## Status

Planning stage. The repos and their shared engineering standards are set up, and no features are built yet.

## How we work

The [Dev Bible](standards/dev-bible.md) holds the rules every repo follows. The sync copies it into every repo's `CLAUDE.md`, so people and agents read the same text.

## Planned features

| Feature | Input | Output |
| --- | --- | --- |
| Create | A text description | A new part made of editable steps |
| Rebuild | A STEP file with no design steps | The same part as a list of editable steps |
| Proof | Any result from the two features above | A match score, pass and fail checks, and any mismatch shown in red |

The proof check is exact geometry, not a visual guess: the rebuilt shape is subtracted from the original, and the leftover volume has to be close to zero.

## Repositories

This repo is the parent. It holds this README and one folder per piece, and each folder is a link to its own repo.

| Folder | Repo | Role |
| --- | --- | --- |
| `app` | [paramorph-app](https://github.com/YuvrajGupta1808/paramorph-app) | The CAD app people see and use, a fork of Chili3D |
| `core` | [paramorph-core](https://github.com/YuvrajGupta1808/paramorph-core) | Shared code: connection to the app, AI client, proof check, retry loop |
| `server` | [paramorph-server](https://github.com/YuvrajGupta1808/paramorph-server) | The running backend: API, job runs, database, file storage |
| `agent-create` | [paramorph-agent-create](https://github.com/YuvrajGupta1808/paramorph-agent-create) | AI agent for text → part |
| `agent-rebuild` | [paramorph-agent-rebuild](https://github.com/YuvrajGupta1808/paramorph-agent-rebuild) | AI agent for STEP → editable steps |
| `identity` | [paramorph-identity](https://github.com/YuvrajGupta1808/paramorph-identity) | Sign-in and accounts |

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

Every repo carries the same shared files. They are written once in `standards/` and copied out by the scripts in `standards/scripts/`. What each folder holds, the commands, the pipeline, the GitHub settings, the weekly sync and adding a repo are in [standards/README.md](standards/README.md).

## Claude reviewer

`reviewer/` holds Claude reviewer, which reviews pull requests in all seven repos from the owner's Mac. Setup, commands and the rules it decides by are in [reviewer/README.md](reviewer/README.md).
