# Hands-on reviewer

- Issue: none
- Status: Active
- Started: 2027-01-01

## What was asked

In the owner's words, on 2027-01-01:

> We give it access to test everything, right? To test, verify, and every little thing it wants to. So it clones it and then in a work tree and then test it and then provide suggestions.

Then, on building that in a sealed space on this Mac with all public Paramorph repos included: "build it that way".

## Goal

Paramorph Code Reviewer builds a change, runs its tests, checks that the tests notice a broken line, proves a bug with a failing test and tries a small fix. The code of the pull request never reaches the owner's keys, files, network or Mac.

## What changes, by area

| Area | Change |
| --- | --- |
| [Sealed machine](sealed-machine.md) | A new container for each review without a network, the packages, and the recipes |
| [Review](review.md) | What runs before Claude, Claude's eight tools, the other repos, and what gets posted |
| [Tests](tests.md) | Unit tests, break-in tests in a real container, and practice reviews |
| API, database, UI | No change |

## Out of scope

- C# and C++ recipes. No Paramorph repo has C# yet, and the app's C++ needs its own compiler. Such code is not judged and waits for the owner.
- Fixes by the reviewer. It never pushes code; the coding agent applies fixes.
- Running code from forks.
- The effort rules (`chooseEffort.ts`) and the order of the decision (`decideReview.ts`). Both files stay as they are.

## Pull requests, in order

All start once #70 and #71 are merged, because those change the same files.

- [x] 1. The sealed machine, the packages, the recipes, their unit tests and the break-in tests. No review uses it yet: `npm run break-in` runs it
- [ ] 2. The other repos for reviews that only read, with the change to the prompt. It waits for the owner's accept if it changes `assessChange.ts`
- [ ] 3. The hands-on review, its unit tests and the practice reviews. It changes protected files, so it waits for the owner's accept. This plan moves to the archive

Each one updates `reviewer/README.md` for what it changes: the first the files on the Mac and the tests, the second "What it runs, and what it never runs", the third that section again, "How it decides", "Failures", "What gets posted" and `setup`. Until the third, `npm run break-in` pulls the image and downloads `jq` itself, so an installed reviewer notices nothing.

After the third, the owner decides when the new version is installed on the Mac.

## Done when

- Every break-in test fails to break in, and has the comparison that [its test names](tests.md#break-in-tests). The forged test report is the one known limit.
- Every practice review gets its expected result.
- The unit tests, the script tests and the existing dry runs pass.
- The owner has the results, the time for each review and the disk space used.

## Measured on the owner's Mac, 2027-01-01

Apple M2 Pro with 10 cores, 16 GB of memory with 6 GB in swap, 35 GB of free disk, macOS 27.2.1, `container` 1.8.0.

| What | Result |
| --- | --- |
| Image, on disk | About 3.6 GB, once |
| Open a machine and copy the code in | 3 s |
| App: packages, downloaded for each review | 14 s, 97 MB |
| App: install from that copy, without a network | 7 s |
| App: production build | 20 s |
| App: 9,999 tests, 4 processors | 82 to 120 s, depending on what else the Mac does |
| App: peak of memory for install, build, browser test and tests, at a limit of 3 GB | 2.7 GB |
| App: tests of one package (`core`) | 9 s |
| App: build for the browser test, and its 2 scenarios | 20 s |
| Studio: 1,089 reviewer tests, 2 processors | 22 s |
| Studio: script tests, which run the reviewer tests too | 30 s |
| Studio: the whole recipe in a sealed machine, machine and code included | 47 s |
| App: the recipe's steps in a sealed machine | Build 14 to 27 s, browser test 13 to 18 s, 9,999 tests 81 to 135 s, depending on what else the Mac does |
| All ten break-in tests, one after the other | 223 s |
| Memory that a machine takes from the Mac | Its whole limit, until it ends: 4,255 MB at a limit of 4 GB |

## Decisions

- 2027-01-01: one sealed review runs at a time. A machine keeps its whole memory limit until it ends, so the app's costs 3 GB, and the Mac already swaps 6 GB. Two app reviews would add 6 GB of memory and 8 busy processors to a Mac that runs hot. Reviews that only read go on beside it, up to the limit of 12. The others wait.
- 2027-01-01: three pull requests, so that the seal is reviewed and broken into before anything uses it, and each stays small enough to review.
- 2027-01-01: every command of the change starts through a launcher that refuses vsock and ends what the command leaves behind. `--network none` alone leaves that line to the Mac open, and a trial faked 6 of 30 results over it. The owner agreed to the launcher on 2027-01-01.
- 2027-01-01: no cache of packages. It would save 14 s for each review, and cost up to 485 MB and rules for naming and deleting.
- 2027-01-01: a failure is compared with the merge base and not with the newest commit of the target branch, so a change that is behind does not get the blame for a fix it lacks. A failure on both is never approved, so nothing passes because of it.
- 2027-01-01: code written to deceive can forge its own test report. The seal keeps it in the machine, and this plan does not claim more.
- 2027-01-01: the new code goes in `services/workspace/sealed/` and `services/claude/`. A change there gets `max` effort under the rules as they stand.
