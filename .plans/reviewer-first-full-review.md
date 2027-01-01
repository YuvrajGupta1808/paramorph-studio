# Fixes from the first full review of the reviewer

- Issue: none
- Status: Active
- Started: 2026-12-27

## Goal

Every finding that the review of #62 made about the reviewer's own code is fixed, or rejected with a reason in its thread. Then `develop` can be merged into `main` and the weekly sync can run.

## Out of scope

- New behaviour that no finding asks for.
- A script that checks the types. It needs `typescript` as a new package, so the README says how to run the check by hand.
- The fixes that are merged already: the App's key in setup and a body that breaks off (#57).

## Approach

Fixes to behaviour come first, one pull request for each part of the reviewer. New names, the order of constants and imports, and code that stands twice come last, because they touch most files. That pull request also changes protected files, so the owner accepts it once.

## Steps

- [x] `fix/`: `review`, `accept` and the other commands refuse arguments that they do not know (#63)
- [x] `test/`: the missing tests for the commands, the token's end and a damaged state file
- [x] `fix/`: the lookup of `claude` and `git` passes over a folder with that name, with the tests it lacked
- [x] `fix/`: no test data holds an instruction to an AI or claims an approval, and a dry run stops when it cannot read a case's files
- [x] `fix/`: setup waits for the old background job, can replace the App key and names the real reason of a failure, with tests
- [x] `fix/`: the prompt fences the pull request's metadata and says when a description was cut
- [x] `fix/`: a failed checkout is reported under its own name
- [x] `refactor/`: names, order, doc comments and code that stands twice

## Done when

- Every thread of #62 is answered and resolved.
- The reviewer's tests, the script tests and the dry runs pass.
- The review of #62 on its newest commit has no critical finding and no warning. It changes protected files, so it still waits for the owner.

## Decisions

- 2026-12-27: the tests for code that no fix changes have their own pull request, as the review of #63 asked, because one pull request does one thing.
- 2026-12-27: a plan and not an issue, because the steps are several pull requests with an order.
- 2027-01-01: the prompt step (#70) and the refactor are reviewed at the same time, so neither can be sure to be the last. The pull request that clears the archive before the weekly release finishes this plan and removes it.
