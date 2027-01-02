# Sealed machine

Apple's `container` runs each container in a virtual machine of its own. A way out of the container still ends in that virtual machine, not on the Mac.

## One machine for each review

`services/workspace/sealed/` opens a machine with fixed arguments and deletes it at the end.

| Rule | How |
| --- | --- |
| Pinned image | `mcr.microsoft.com/playwright@sha256:eff16c30e6f3f4af0a03fa4b706120d5e9b0891c344a27d64559aff5900a4a27`, version 1.63.0, for `--platform linux/arm64`. It has Node 24 like CI, git, Python and Chromium. `setup` pulls it, never a review |
| Normal user | The change's code runs as user 1001. The clean copies of the code belong to user 1000, and the launcher and the collector to root, so the change cannot edit them |
| No added rights | `--cap-drop ALL` |
| No folder of the Mac | No `--mount`. The only volume is a new, empty disk image that the tool makes for this machine |
| No SSH agent, no ports, no DNS | `--no-dns`, and neither `--ssh` nor `--publish` nor `--publish-socket` |
| No environment of the Mac | `container` itself starts with only `HOME` and `PATH`. Every `--env` has a value: a bare name would copy the Mac's |
| Processors, memory | The recipe's: 4 and 3 GB for the app, 2 and 1.5 GB for studio |
| Disk | `--read-only` for the image's own disk, which has no limit of its own, 4 GB for the volume at `/work`, 256 MB each for `--tmpfs /tmp:size=256M` and `--shm-size 256M` |
| Processes | `--ulimit nproc=1024:1024`. The app's browser test peaks at 111 threads |
| Time | The limits below. The machine ends itself after 130 minutes |
| Dead processes | `--init` collects those outside the process space of a command |

Root runs a few commands, without any rights and before anything from outside is in the machine. They make these folders and then never run again:

| Folder | Owner and mode | Holds |
| --- | --- | --- |
| `/work` | root, 755 | The other folders |
| `/work/tools` | root, 755 | The launcher, the collector, the probe that checks the seal, the wrapper for Chromium and `jq` |
| `/work/clean` | user 1000, 755 | The git folder, the packages, and a clean copy of each commit |
| `/work/checks` | user 1000, 755 | One folder for each check, with mode 777 |

User 1001 can write only in the folder of its own check, in `/tmp`, in `/dev/shm` and in `/dev/mqueue`. Programs are called by their whole path, such as `/usr/bin/python3`, and `PATH` is `/work/tools:/usr/bin:/bin` for every command.

### No network

`--network none` gives the machine no network card. An internal network is not used: it still reaches the Mac.

That alone is not enough. A virtual machine can also reach its host over vsock, the line on which `container` carries the output of each command. While a command starts, `container` listens on the Mac's side, and a program that the change left running can connect first. In a trial, 6 of the next 30 commands then returned that program's text instead of their own. It reached no file, key or network of the Mac, but it could fake a test result or stop a clean-up.

So no code of the change can open a vsock socket. Every command of user 1001 starts like this, and so do tar, git and npm of user 1000, which read content from outside:

```text
python3 -I <launcher> unshare --user --map-current-user --pid --ipc --fork
  --kill-child=KILL python3 -I <collector> timeout -s KILL <seconds> <command>
```

- The launcher is a short program of the reviewer. It sets a system call filter that refuses vsock sockets and `io_uring`, which could open one past the filter. The command and its children cannot remove the filter. It comes first, so nothing of the change runs before it.
- The launcher prints a random word of the reviewer before the command starts. Without that word the command did not start, because `container exec` ends with 1 then, like a failing test.
- `unshare` gives the command a process space and shared memory of its own. When the command ends, everything that it started ends too.
- The collector is the first process in that space. It waits for every dead process and passes on the command's exit code. Without it, dead processes stay listed, and four of studio's tests fail. It also gives the command back two signals that Python turns off.
- The reviewer starts no command while one of the change's runs.
- After each command, user 1000 counts the processes of user 1001. One that is left, a count that does not come back, or a command that cannot start means a lost machine.

With both programs, 30 of 30 next commands returned their own output, and the whole recipes of studio and the app pass.

Before code goes in, the reviewer checks the machine from both sides, and stops the review on any difference:

- `container inspect` shows exactly the arguments above: no network, no port, no socket, no SSH, no rights, a read-only disk and only the expected volume.
- Inside, `/sys/class/net` lists only `lo`, user 1001 cannot write in `/work`, and through the launcher a vsock socket and `io_uring` are refused.

A difference means that the seal does not hold. The machine is deleted, and no hands-on review starts until the owner has looked: see "Failures" in [Review](review.md#failures).

The seal rests on the launcher for vsock, because `container` 1.8.0 has no option that turns vsock off.

### How it ends

- At the end of a review, also after a failure, the reviewer deletes the container by force, then its volume. It reads both lists again and repeats the deletion, up to 3 times, until both are empty. The first deletion can fail after an attack on a command's start.
- When a signal stops the reviewer, it kills Claude first and then deletes the machine, with one repeat. Both are synchronous, because `launchd` kills the reviewer after 5 seconds.
- After a crash, the machine ends itself at its time limit and `--rm` removes it.
- Before each new machine, and while it holds the machine's lock, the reviewer deletes every container and volume that carries its label, whoever made it. It opens a new one only when both lists are empty.

### Time limits

| What | Limit |
| --- | --- |
| Download of the packages | 5 minutes for each of up to 3 tries. Its own machine lives 22 minutes |
| Install of the packages | 3 minutes |
| Build | 5 minutes for each step. The app has three |
| Full tests | 10 minutes |
| Browser test, its build included | 5 minutes |
| Bringing in the code, a fresh copy, or the check of the seal | 2 minutes each |
| A command of Claude | 10 minutes |
| Everything before Claude, together | 45 minutes |
| Claude, together | 75 minutes, of which at most 45 for commands in the machine |

The sum of the last two is 120 minutes, and the machine lives 130. The single limits before Claude can add up to more than 45, so that limit ends the attempt when everything is slow at once. `timeout` enforces each limit inside. The reviewer waits 30 seconds longer outside, because a command goes on inside after its client on the Mac is killed. When that outer limit is reached, the machine is lost.

## One machine at a time

A lock file in `locks/` holds the one place for a machine. Polls, `review` by hand, the dry runs and the break-in tests share it. When it is taken, a review ends at once as "waits for the machine": it counts no attempt, gives back its pull request's lock and its place among the 12, and a later round tries again. The poll remembers which head commits need the machine and since when. It looks at the lock before it fetches such a change again, and the one that waits longest gets the machine first.

The dry runs and the break-in tests have no later round. They wait for the lock and hold it from the first case to the last.

## Code in, text out

- The reviewer fetches the commits on the Mac as it does today, into a bare git folder where nothing is checked out. It sends that folder as a tar stream to `container exec --interactive`, without the Mac's user name and extra attributes. git checks the files out inside the machine, by commit ID.
- Commands are lists of arguments for `container exec <name> ...`. No shell on the Mac sees them.
- Output comes back only as the text of a command. It is cut at 4 MB. The reviewer never copies a file out of a machine with code in it, never runs output and never uses it as a path.
- `runProcess` gets two additions: input from a file and output to a file with a size limit, for the tar streams, and a reader that hands over each line as it comes, for Claude.

Inside, the head commit and the merge base each have a clean copy that belongs to user 1000. It is a git checkout of its own, which reads the commits from the shared git folder, because studio's script tests look for the root of their repo. Each check gets:

- a fresh copy of one of them, made by user 1001 so that the change can write in it. A fresh copy of the app takes 0.3 s, because its packages are hard links that user 1001 cannot edit,
- its own `HOME` and `TMPDIR`,
- an empty `/tmp`, `/dev/shm` and `/dev/mqueue`. After each check, user 1001 gives itself the rights to what it left there and deletes it. Something that is still there means a lost machine.

Every file operation and git command in a folder that the change can write to runs as user 1001 through the launcher. User 1000 could be led out of such a folder by a link.

## Packages

The packages come before the code.

1. The reviewer reads the lock file at the merge base, which is the target branch's, and that of the change when it differs, from git as text.
2. It checks every entry with an address: it starts with `https://registry.npmjs.org/` and has a SHA-512 hash. Only the root, the repo's own workspaces and links to them may have no address, and their folders have to be in the repo. Only npm's lock file format 3 is read.
   Each `package.json` and each entry of the lock file is checked too: a dependency or an override is a version, a range or a tag, which npm looks up in the registry. An address of git, the web, a file or a folder is refused, because npm would follow it on the machine that has a network, also beside a clean lock file. So is a package with a lock file of its own (`hasShrinkwrap`).
3. A second machine downloads them and ends before the sealed one opens. It has every rule above except `--network none` and `--no-dns`, and holds only the `package.json` files and the lock file. It runs `npm ci --ignore-scripts` with the registry given on the command line, and with `--allow-git`, `--allow-remote`, `--allow-file` and `--allow-directory` set to `none`. Those four also hold for what the registry says that a package needs. The repo's own `.npmrc` never goes in.
   The target branch's packages come first. The change's own are downloaded only when its lock file or package files differ. Each download has its own time limit, size limit and result.
4. Its npm cache comes back as one tar file in the review's own folder on the Mac, at most 1 GB, and is deleted with it. The Mac never unpacks it.
5. The sealed machine gets that tar file and runs `npm ci --offline --ignore-scripts` in a folder that holds only the package files. npm checks every hash against the lock file again there. Then the code comes in.

What happens when it does not work:

| Case | Result |
| --- | --- |
| The repo has no lock file, such as studio | No packages, and the review goes on |
| The change's lock file has an entry that fails the check | No code runs. The review only reads, and the code is not judged, with the reason |
| npm says that the change's lock file does not fit its package files (`EUSAGE`), packages or overrides do not fit each other (`ERESOLVE`, `EOVERRIDE`) or the platform of the machine (`EBADPLATFORM`), a hash is wrong (`EINTEGRITY`), a package does not exist (`E404`, `ETARGET`) or has a forbidden address (`EALLOW…`) | A failed build: changes are requested without starting Claude |
| Only the change's packages reach a limit of time, memory or size | No code runs. The review only reads, and the code is not judged, with the reason |
| Any other failure, after 3 tries | A problem outside the change: see "Failures" in [Review](review.md#failures) |

`jq`, which the script tests need, is not in the image. `setup` downloads version 1.8.2 for Linux from its GitHub release, checks it against the SHA-256 hash in the code and keeps it in `~/Library/Application Support/claude-reviewer/machine/`. A review sends it in. The Mac never runs it.

## Recipes

A recipe says how to build, test and open one repo. It is part of the installed reviewer. It calls the tools directly and never `npm test` or `npm run build`, because the pull request can change what those do.

| | Studio | App |
| --- | --- | --- |
| Build | None | rspack, then the scripts for the plugins and the offline files |
| Tests | Node's test runner on `reviewer/tests/unit/`; `standards/scripts/tests/run.sh` | rstest |
| Nearest tests first | The suite that covers the file's folder | The tests of its package, then all |
| Opens | Nothing | One script of the reviewer: a build with `NODE_ENV=development`, a server inside, and `scripts/scenario.mjs` in headless Chromium |

- Which folders a recipe covers stands in `reviewMode.ts`, because that list decides what may pass without the owner. See [Review](review.md#which-reviews-are-hands-on).
- A suite passes when it exits with 0 and its report counts at least one test. A text such as "all tests passed" counts for nothing. A suite that reaches its time limit has failed.
- The report is the JUnit form that both test runners write. The reviewer reads the last report in the output, because tests can print one of their own before it. An entry that only names its own file is no test: Node writes one for a file without tests.
- Exit code 1 without a failed test in the report means that a file did not load.
- `run.sh` writes no report. Its last line holds the numbers.
- The kernel counts memory kills in `/sys/fs/cgroup/memory.events`. A suite that had one has no result and never becomes a finding.
- The merge base's tests run in every review too, because only the two numbers together show a suite that the change emptied. When the change has fewer tests, Claude is told so and "What ran" says so.
- A step that the merge base has and the change lacks, such as a deleted build script, is listed as not judged.
- The app's production build leaves out the handle that `scenario.mjs` needs. That is why the browser test gets a build of its own.
- Chromium runs without its own sandbox, through the wrapper in `/work/tools`, because `scenario.mjs` takes only the name of a program. The machine is the boundary.

A pass is not proof. The change's tests and test settings run in the same process as the test runner, so code written to deceive can forge a report with exit code 0. What the seal guarantees is that such code stays in the machine. Claude reads the change for this, and CI on GitHub is a second, separate run.

## When the tool is missing

- `setup` looks for `container`, stores its path, pulls the image and downloads `jq`. Without the tool it says so and goes on, and the reviewer reads as today, with the code listed as not judged.
- The path is an optional key in `settings.json`, so the settings of an installed reviewer stay valid.
- When the tool's service does not run, for example after a restart, the reviewer starts it once with `container system start --disable-kernel-install --timeout 60`. That form asks no question.
- Calls that open, inspect or delete a machine have 60 seconds and up to 3 tries. Before a second try, what the first may have made is deleted. The reviewer checks that the pinned image is there before it opens a machine, because `container run` would fetch a missing one.
