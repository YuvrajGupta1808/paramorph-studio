# `core` and the first AI change

- Issue: [paramorph-core #11](https://github.com/YuvrajGupta1808/paramorph-core/issues/11) for the shared formats, none for the rest
- Status: Active. The repo `core` is being built. Changing a part with AI is on hold
- Started: 2027-01-01

Each repo holds the plan for its own work. This page has what the repos share: the goal, the approach, the order, the decisions and the links. The [product requirements](../docs/product-requirements.md) explain IDs such as CHG-2. On this page, `core` is the repo paramorph-core, not "the core" of the requirements, which is the first small version.

## Goal

A person opens a STEP part in the app on their own computer and types one change, such as "make the big hole 12 mm". The app shows the new shape over the old one with a list of what changed, and the person accepts or rejects it.

## The plans

| Repo | Plan | Status |
| --- | --- | --- |
| `core` | [Shared formats](https://github.com/YuvrajGupta1808/paramorph-core/blob/develop/.plans/0011-shared-formats.md) | Being built |
| `core` | [AI client](https://github.com/YuvrajGupta1808/paramorph-core/blob/develop/.plans/ai-client.md) | Next |
| `core` | [Changing a part in plain words](https://github.com/YuvrajGupta1808/paramorph-core/blob/develop/.plans/part-changes/README.md): change request, AI loop, credit call, messages | On hold |
| `server` | [Changing a part in plain words](https://github.com/YuvrajGupta1808/paramorph-server/blob/docs/part-changes-plan/.plans/part-changes.md) | On hold |
| `app` | [Changing a part in plain words](https://github.com/YuvrajGupta1808/paramorph-app/blob/docs/part-changes-plan/.plans/part-changes.md) | On hold |
| `app` | [The preview with Accept and Reject](https://github.com/YuvrajGupta1808/paramorph-app/blob/develop/.plans/0018-change-preview.md) | Has its own order |

The plans of `app` and `server` for changing a part stay on their own branches until that work starts. Every other link goes to `develop` and works once the pull request with that plan is merged. When a plan is finished, its row says "Done" and links the pull request that finished it, because finished plans leave `develop`.

## Out of scope

- The checker (CHK), the trial with 10 requests (TRY) and anything online.
- How the AI builds a new part from words. It comes before the plans on hold and gets its own plan.
- The login and the balance of the credits. They belong to `identity`. The credit call in `core` is part of the plan on hold.

## Approach

- `app` runs in the browser. It measures the part, makes the change with the geometry engine that it already has, and shows the preview.
- `server` takes the typed words and the measured sizes from `app`. It holds the key of the AI, and runs the loop from `core`.
- `core` is a library. It asks the AI, checks the answer, and hands `app` a list of changes to make. It then checks what `app` measured, and asks the AI again when something is wrong.

The STEP file never leaves `app`. All three use the same formats from `core`.

## Order

- [ ] 1. `core`: the part description and the receipt in .NET
- [ ] 2. `core`: the TypeScript types, then a release
- [ ] 3. `core`: the AI client, tested with a fake AI
- [ ] 4. On hold until the AI builds new parts from words, which gets its own plan. `core`: the change request, the loop, the credit call and the messages, then a release
- [ ] 5. On hold. `server`: the program for one computer. Needs 4
- [ ] 6. `app`: the preview, which waits for nothing here
- [ ] 7. On hold. `app`: measure and change a part. Needs 4
- [ ] 8. On hold. `app`: the panel. Needs 6 and 7
- [ ] 9. On hold. All together in the browser, with the fake AI. Needs 5 and 8
- [ ] 10. After a separate yes of the owner: the [first five paid requests](https://github.com/YuvrajGupta1808/paramorph-core/blob/develop/.plans/ai-client.md#the-first-paid-requests), and then the same five in the app
- [ ] 11. `studio`: the "Today" column in the requirements, and this page moves to the archive

Steps 1 to 9 cost nothing and put nothing online. Building new parts from words comes between steps 3 and 4. Paid requests for it need their own yes.

## Done when

- The "done when" of each plan in `core`, `server` and `app` above is met. The balance of the credits is not needed, because this version has no login.
- With a real AI, after the separate yes: at least one accepted change to a hole, a thickness and a length on an imported part (CHG-2). An impossible request ends with a reason and an unchanged part (CHG-8).

## Open questions for the owner

None blocks the work now. The first and the third belong to steps on hold. The second does not change the shape of the receipt: it already has a place for "pass", "fail" and "couldn't verify", and for who checked.

| Question | Proposal |
| --- | --- |
| Which changes can the first version make? | The size and place of holes, or the distance between two flat faces. One request does one of the two |
| What does the receipt say before the checker exists? | It lists what changed, and its result is "couldn't verify". Only the checker may write "pass" |
| Where does it run? | On the owner's Mac only, without a login |

## Decisions

Decided by the owner on 2027-01-01:

- `core` is built in .NET, like the rest of the backend, and before the AI part, which needs its formats. It holds no code of the app, because the app is under the AGPL and `core` is under the MIT license.
- The AI builds new parts first and changes STEP files later, because the owner wants to show the AI building a part.
- Any AI that has an OpenAI-compatible API can be used. The settings say which one, and the code names none, so that a change of AI needs no new code.
- Each repo holds its own plan, because one plan for all repos was confusing.
- Nothing goes online and nothing is paid without a yes, so that no cost comes as a surprise.

Checked by a separate plan checker on 2027-01-01, before any code. All 20 findings are worked in. The neutral AI client and the split into repos came after that check.
