# Core and the first AI change

- Issue: [paramorph-core #11](https://github.com/YuvrajGupta1808/paramorph-core/issues/11) for the shared formats, none for the rest
- Status: Active. Core is being built. Changing a part with AI is on hold
- Started: 2027-01-01

Each repo holds the plan for its own work. This page has only the goal, the order and the links.

## Goal

A person opens a STEP part in the app on their own computer and types one change, such as "make the big hole 12 mm". The app shows the new shape over the old one with a list of what changed, and the person accepts or rejects it.

## The plans

| Repo | Plan | Status |
| --- | --- | --- |
| `core` | [Shared formats](https://github.com/YuvrajGupta1808/paramorph-core/blob/feature/shared-formats/.plans/0011-shared-formats.md) | Being built |
| `core` | [AI client](https://github.com/YuvrajGupta1808/paramorph-core/blob/docs/ai-plans/.plans/ai-client.md) | Next |
| `core` | [Changing a part in plain words](https://github.com/YuvrajGupta1808/paramorph-core/blob/docs/ai-plans/.plans/part-changes.md): change request, AI loop, credit call, messages | On hold |
| `server` | [Changing a part in plain words](https://github.com/YuvrajGupta1808/paramorph-server/blob/docs/part-changes-plan/.plans/part-changes.md) | On hold |
| `app` | [Changing a part in plain words](https://github.com/YuvrajGupta1808/paramorph-app/blob/docs/part-changes-plan/.plans/part-changes.md) | On hold |
| `app` | [The preview with Accept and Reject](https://github.com/YuvrajGupta1808/paramorph-app/blob/feature/change-preview/.plans/0018-change-preview.md) | Has its own order |
| `identity` | The balance of the credits, in the [sign-in plan](https://github.com/YuvrajGupta1808/paramorph-studio/blob/docs/sign-in-and-credits-plan/.plans/sign-in-and-credits/credits.md) | Waits for that plan |

The links go to the branches where the plans are now. The pull request that merges a plan changes its link here to `develop`.

## Out of scope

- The checker (CHK), the trial with 10 requests (TRY) and anything online.
- How the AI builds a new part from words. It comes before the plans on hold and gets its own plan.

## Order

- [ ] 1. `core`: the part description and the receipt in .NET
- [ ] 2. `core`: the TypeScript types, then release 0.1.0
- [ ] 3. `core`: the AI client, tested with a fake AI
- [ ] 4. On hold. `core`: the change request, the loop and the messages, then release 0.2.0
- [ ] 5. On hold. `server`: the program for one computer
- [ ] 6. `app`: the preview, which waits for nothing here
- [ ] 7. On hold. `app`: measure and change a part. Needs 4
- [ ] 8. On hold. `app`: the panel. Needs 6 and 7
- [ ] 9. On hold. All together in the browser, with the fake AI. Needs 5 and 8
- [ ] 10. After a separate yes of the owner: the [first paid requests](https://github.com/YuvrajGupta1808/paramorph-core/blob/docs/ai-plans/.plans/ai-client.md#the-first-paid-requests), and then the same five in the app
- [ ] 11. `studio`: the "Today" column in the requirements, and this page moves to the archive

Steps 1 to 9 cost nothing and put nothing online.

## Done when

- The "done when" of each plan above is met.
- With a real AI, after the separate yes: at least one accepted change to a hole, a thickness and a length on an imported part (CHG-2). An impossible request ends with a reason and an unchanged part (CHG-8).

## Open questions for the owner

They belong to the steps on hold, so none blocks the work now.

| Question | Proposal |
| --- | --- |
| Which changes can the first version make? | The size and place of holes, or the distance between two flat faces. One request does one of the two |
| What does the receipt say before the checker exists? | It lists what changed, and its result is "couldn't verify". Only the checker may write "pass" |
| Where does it run? | On the owner's Mac only, without a login |

## Decisions

Decided by the owner on 2027-01-01:

- Core is built in .NET, and before the AI part. It holds no code of the app.
- The AI builds new parts first and changes STEP files later.
- Any AI can be used. The settings say which one, and the code names none.
- Each repo holds its own plan.
- Nothing goes online and nothing is paid without a yes.

Checked by a separate plan checker on 2027-01-01, before any code. All 20 findings are worked in. The neutral AI client and the split into repos came after that check.
