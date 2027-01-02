# Paramorph Studio

An open-source CAD app (a program for designing parts) for single 3D parts. The goal: describe, open or draw a part, say what to change in plain words, and see proof of what moved and what did not. It is a personal project by Yuvraj Gupta.

> A paramorph is a crystal that keeps its outside shape while its inside structure changes.

This repo is the parent of all Paramorph repos. It holds the requirements, the shared rules and the code reviewer, and it links the other repos as folders. The app itself is in [paramorph-app](https://github.com/YuvrajGupta1808/paramorph-app).

## Why it is a separate repo

Some things belong to all repos and to none of them alone: what the app must do, how code is written, and how it is tested and reviewed. They are kept once here. The scripts copy the shared files to the other repos, so that they follow the same rules.

## Status

### Works today

- `app` is a copy of [Chili3D](https://github.com/xiangechen/chili3d), an open-source CAD app that runs in the browser, with a few changes. What came with it is listed in the [product requirements](docs/product-requirements.md#what-chili3d-gives-paramorph).
- Every repo runs the CI workflow in `.github/workflows/`.
- [`reviewer/`](reviewer/README.md) holds Paramorph Code Reviewer, which reviews pull requests in every repo from the owner's Mac.
- [`standards/`](standards/README.md) holds the coding rules (the [Dev Bible](standards/dev-bible.md)), the files and GitHub settings that every repo gets, and the scripts that apply them.

### Planned

Paramorph's own features are not built yet. They are planned in five stages:

1. A checker that compares a part before and after a change, and a trial with 10 change requests.
2. The everyday CAD app, with safe saving and Paramorph's own name.
3. Changing a part in plain words, with the proof beside it.
4. Rules that stay true, such as "this hole stays centered".
5. Help with making the part, such as fits for a 3D printer.

The first small version takes stage 1 and the parts of stages 2 and 3 that are needed to change one part and see the proof. Before that, the AI [builds new parts from words](docs/product-requirements.md#the-smallest-core). Sign-in and the app online belong to the first public version. The [product requirements](docs/product-requirements.md) say what each feature must do, how it is tested and what exists so far.

The plan is to build the backend with .NET (ASP.NET Core) and PostgreSQL, and to work with any AI that has an OpenAI-compatible API. The app keeps what Chili3D uses: TypeScript, Three.js and Open CASCADE compiled to WebAssembly.

## Run and test

One command downloads this repo and every linked repo:

```bash
git clone --recurse-submodules https://github.com/YuvrajGupta1808/paramorph-studio
```

To run the app, follow the [README of paramorph-app](https://github.com/YuvrajGupta1808/paramorph-app#readme). The command above has already put its code in the `app` folder.

This repo has no app of its own to start. Its tests cover the scripts and the code reviewer, and need `jq` and Node 24 or later:

```bash
cd paramorph-studio
bash standards/scripts/tests/run.sh
```

When `node` is an older version, set `PARAMORPH_NODE_PATH` to the path of a newer one.

## How it fits with the other repos

Each folder below is a link to its own repo, and the README there says more. The command above does not download a repo marked "Not linked yet".

### Repositories

| Folder | Repo | Role | Code today |
| --- | --- | --- | --- |
| `agent-create` | [paramorph-agent-create](https://github.com/YuvrajGupta1808/paramorph-agent-create) | AI agent that turns text into a part. What goes here and what into `core` is not decided yet | None |
| `agent-rebuild` | [paramorph-agent-rebuild](https://github.com/YuvrajGupta1808/paramorph-agent-rebuild) | AI agent that turns a STEP file into editable steps, out of scope for now | None |
| `app` | [paramorph-app](https://github.com/YuvrajGupta1808/paramorph-app) | The CAD app people see and use, a fork of Chili3D | Yes |
| `checker` | [paramorph-checker](https://github.com/YuvrajGupta1808/paramorph-checker) | The part checker: compares two STEP files and writes a receipt | None |
| `core` | [paramorph-core](https://github.com/YuvrajGupta1808/paramorph-core) | Shared code: formats, connection to the app, AI client, retry loop | None |
| `identity` | [paramorph-identity](https://github.com/YuvrajGupta1808/paramorph-identity) | Sign-in and accounts | None |
| `infra` | [paramorph-infra](https://github.com/YuvrajGupta1808/paramorph-infra) | The Google Cloud setup, written as code | None |
| `server` | [paramorph-server](https://github.com/YuvrajGupta1808/paramorph-server) | The backend: API, job runs, database, file storage | None |
| Not linked yet | [paramorph-skills](https://github.com/YuvrajGupta1808/paramorph-skills) | Claude Code skills for every Paramorph repo | None |

STEP is a file format that most CAD programs can read and write.

## License

[MIT](LICENSE), for this repo and every other Paramorph repo except `app`. The app stays under AGPL-3.0, the license of Chili3D. The geometry engine in the app, [Open CASCADE](https://dev.opencascade.org/), is under LGPL-2.1. The part of the app that solves sketch constraints is not open source: its license [allows free use only inside Chili3D and apps based on it](docs/product-requirements.md#limits-to-work-within).
