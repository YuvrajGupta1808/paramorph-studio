# Sealed machine

Apple's `container` runs each container in a virtual machine of its own. A way out of the container still ends in that virtual machine, not on the Mac.

## One machine for each review

`services/workspace/sealed/` opens a machine with fixed arguments and deletes it at the end.

| Rule | How |
| --- | --- |
| Pinned image | `mcr.microsoft.com/playwright@sha256:eff16c30e6f3f4af0a03fa4b706120d5e9b0891c344a27d64559aff5900a4a27`, version 1.63.0. It has Node 24 like CI, git and Chromium |
| Normal user | The change's code runs as user 1001. The reviewer's own copies belong to user 1000, so the change cannot edit them |
| No added rights | `--cap-drop ALL` |
| No folder of the Mac | No `--mount`. The only volume is a new, empty disk image that the tool makes for this machine |
| No SSH agent, no ports | Neither `--ssh` nor `--publish` nor `--publish-socket` |
| No environment of the Mac | `container` itself starts with only `HOME` and `PATH`. Every `--env` has a value: a bare name would copy the Mac's |
| Processors, memory | The recipe's: 4 and 3 GB for the app, 2 and 1.5 GB for studio |
| Disk | `--read-only` for the image's own disk, which has no limit of its own, and 4 GB for the volume |
| Processes | `--ulimit nproc=1024:1024` on every command. The app's browser test peaks at 111 threads |
| Time | Each command has a limit, enforced inside by `timeout` and outside by the reviewer. The machine ends itself after 90 minutes |

One command runs as root, without any rights and before anything from outside is in the machine: it opens the empty volume to the two users.

### How it ends

- At the end of a review, also after a failure, the reviewer deletes the container by force, then its volume.
- When the reviewer is stopped by a signal, it does the same before it exits.
- After a crash, the machine ends itself at its time limit and `--rm` removes it. Before each new machine, the reviewer also deletes every container and volume with its label whose reviewer process is gone.
- After each command, every process of user 1001 is killed. A program that the change leaves running cannot touch the next command.

### No network

`--network none` gives the machine no network card. Before code goes in, the reviewer checks the machine from both sides, and stops the review on any difference:

- `container inspect` shows no network, no port, no socket, no SSH, no rights, a read-only disk and only the expected volume.
- Inside, `/sys/class/net` lists only `lo`.

An internal network is not used: it still reaches the Mac.

Besides a network card, a virtual machine can reach its host over vsock. A probe of 1,138 vsock ports on the Mac's side was refused on every one. The break-in tests try all of them.

## Code in, text out

- The reviewer fetches the commits on the Mac as it does today, into a bare git folder where nothing is checked out. It sends that folder as a tar stream to `container exec --interactive`. git checks the files out inside the machine.
- Commands are lists of arguments for `container exec <name> timeout ...`. No shell on the Mac sees them.
- Output comes back only as the text of a command. It is cut at 4 MB, and what Claude or a review gets is shorter still. The reviewer never copies a file out of a machine with code in it, never runs output and never uses it as a path.

Inside, the head commit and the target branch each have a clean copy that belongs to user 1000. Every check gets a fresh copy of one of them, so no check sees what another left behind. A fresh copy of the app takes 0.3 s, because its packages are hard links that user 1001 cannot edit.

## Packages

The packages come before the code.

1. The reviewer reads the lock file of the target branch, and that of the change when it differs, from git as text.
2. It checks every entry: the address is `https://registry.npmjs.org/` and the hash is SHA-512. Links may only point to a folder of the repo. Only npm's lock file format 3 is read.
3. A second machine downloads them. It has a network and holds only the `package.json` files and the lock file. It runs `npm ci --ignore-scripts` with the registry given on the command line. The repo's own `.npmrc` never goes in.
4. Its npm cache comes back as one tar file, which the Mac keeps under `~/Library/Caches/claude-reviewer/packages/`, named after the hash of the lock file and the package files. The Mac never unpacks it. The newest 5 stay.
5. The sealed machine gets that tar file and runs `npm ci --offline --ignore-scripts`. npm checks every hash against the lock file again there.

When an entry fails the check, no code of the change runs. The review only reads, and says that the code was not judged and why, so it waits for the owner.

`jq`, which the script tests need, is not in the image. The reviewer downloads version 1.8.2 for Linux from its GitHub release, checks it against a hash in the code, keeps it beside the packages and sends it in. The Mac never runs it.

## Recipes

A recipe says how to build, test and open one repo. It is part of the installed reviewer. It calls the tools directly and never `npm test` or `npm run build`, because the pull request can change what those do.

| | Studio | App |
| --- | --- | --- |
| Covers | `reviewer/`, `standards/`, `.github/` | Everything but `cpp/`, `Dockerfile` and `compose.yml` |
| Build | None | rspack, then the scripts for the plugins and the offline files, each only while it exists |
| Tests | Node's test runner on `reviewer/tests/unit/`; `standards/scripts/tests/run.sh` | rstest |
| Tests of one file first | The suite that covers its folder | The tests of its package, then all |
| Opens | Nothing | A build with `NODE_ENV=development`, served inside, and `scripts/scenario.mjs` in headless Chromium |

- A suite passes when it exits with 0 and its report counts at least one test. A text such as "all tests passed" counts for nothing.
- The app's production build leaves out the handle that `scenario.mjs` needs. That is why the browser test gets a build of its own.
- Chromium runs without its own sandbox. The machine is the boundary.

## When the tool is missing

`setup` looks for `container` and stores its path. When the tool's service does not run, for example after a restart, the reviewer starts it once. When a machine cannot open, the review has failed like after any other error: nothing is approved, and the next poll tries again.
