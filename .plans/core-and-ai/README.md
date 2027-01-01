# Core and the first AI change

- Issue: [paramorph-core #11](https://github.com/YuvrajGupta1808/paramorph-core/issues/11) for the shared formats, none for the rest
- Status: Active. Core is being built. The AI part is put off, see [On hold](#on-hold)
- Started: 2027-01-01

## What was asked

In the owner's words, on 2027-01-01:

> Write the plan for paramorph-core, and no code yet. Start with core, then the AI part.

> Core: the shared formats, the AI loop, the AI client (Google's Gemini), the link to the app, and the call that checks credits. The credit balance itself belongs in paramorph-identity.

> AI: the smallest version that works. I load a STEP part, ask for one change in plain words, see what changed, and accept or reject it.

## Goal

A person opens a STEP part in the app on their own computer and types one change, such as "make the big hole 12 mm". The app shows the new shape over the old one with a list of what changed, and the person accepts or rejects it.

## On hold

On 2027-01-01, after this plan was written, the owner decided two things: the AI builds new parts from a person's words first and changes STEP files later, and the core comes before any of the AI part. So only the pieces that both kinds of AI need are built now.

| Piece | Now | Reason |
| --- | --- | --- |
| Part description, receipt | Built first | A new part is measured and checked in the same way as a changed one |
| TypeScript types of these two | Built next | The app needs them in both cases |
| AI client, with the fake Gemini | Built after that | It knows nothing about parts |
| Change request | On hold | Its operations fit only a part that exists already. Building a part needs other ones |
| AI loop, quick check, credit call, messages to the app | On hold | They are made around the change request |
| Server, and the app's steps 7 to 9 | On hold | They need the loop |
| First paid requests | On hold | They need a separate yes in any case |

What follows describes the change to a STEP file as it was planned. It is checked and stays valid for later. Its design is looked at again together with the one for building parts.

## How one change runs

```mermaid
sequenceDiagram
    actor Person
    participant App as App (browser)
    participant Server as Server (same computer)
    participant Core as Core (inside the server)
    participant Gemini
    Person->>App: "Make the big hole 12 mm"
    App->>App: Measure the part: faces, holes, sizes
    App->>Server: The words and the measurements
    Server->>Core: Start the change
    Core->>Core: Take one credit
    Core->>Gemini: The words and the measurements
    Gemini-->>Core: A list of allowed operations
    Core->>Core: Check the list
    Core-->>App: The operations
    App->>App: Make the change on a copy, measure again
    App->>Server: The new measurements
    Core->>Core: Compare with what was asked
    alt Something is wrong and tries are left
        Core->>Gemini: What went wrong
    else It matches
        Core-->>App: The receipt
        App->>Person: Preview and receipt, Accept or Reject
    end
```

After three tries without success the person sees the last receipt with what was wrong, and the part is unchanged.

The STEP file never leaves the browser. Gemini gets the words and a list of sizes and positions.

## What the owner decides

| Question | Proposal |
| --- | --- |
| Which changes can the first version make? | The size and place of holes, or the distance between two flat faces. The second covers thickness and length. One request does one of the two, not both |
| What does the receipt say before the checker exists? | It lists what changed, and its result is "couldn't verify". Only the checker may write "pass" |
| Where does it run? | On the owner's Mac only, without a login |
| When does the first paid request go out? | After a separate yes. Everything before it runs against a fake Gemini, and the server refuses to use the real one. About $0.02 for a usual request ([cost](ai-client.md#cost)) |

The second row has an alternative: build the checker first, as the order of stages in the [requirements](../../docs/product-requirements.md#main-features-at-a-glance) has it. The receipt could then say "pass" from the first day, but the first AI change would come later. This plan puts the AI first, because that is what was asked for.

## What changes, by area

| Area | Repo | Change |
| --- | --- | --- |
| [Shared formats](formats.md) | `core` | Part description, change request and receipt, as JSON Schema, .NET types and TypeScript types |
| [AI client](ai-client.md) | `core` | One class that asks Gemini through Google Cloud |
| [AI loop](ai-loop.md) | `core` | Asks, checks the answer, checks the result, and tries again up to three times |
| [Credits](credits.md) | `core` | One call before the first AI request. The count stays in `identity` |
| [Link to the app](app-link.md) | `core`, `server` | Two routes and the messages on them |
| [Server](server.md) | `server` | The small program that runs core on one computer |
| [App](app.md) | `app` | Measures the part, makes the change, and shows it |
| Database, infra | | No change |

## Licenses

`paramorph-app` is under the AGPL and `paramorph-core` is under the MIT license.

- Code goes one way only. The app may use core's types. Core never gets code from the app or from Chili3D, also not translated to C#.
- Each geometry tool stays in the app. Core knows only numbers and has no geometry engine.
- Core is written from this plan, the requirements and the public documents of Google and Microsoft. Each pull request in core says so in its description.

## Out of scope

- The checker (CHK) and the trial with 10 requests (TRY). They get their own plan.
- Parts that were drawn in the app (CHG-9), and corrections by hand (CHG-6).
- Anything online. [What is missing for that](server.md#before-it-goes-online) is listed, not planned.
- The AI chat that came with Chili3D. It stays as it is and works with a person's own key (AI-8).
- Other AI companies, pictures as input, and questions about a part.

## Pull requests, in order

Each `feature/` branch gets a short plan in its own repo that links this folder. Steps 1 to 9 cost nothing and put nothing online.

Core:

- [ ] 1. `core`: the part description and the receipt, their examples and the .NET types ([formats](formats.md))
- [ ] 2. `core`: the TypeScript types. Then the weekly merge releases version 0.1.0. The MIT `LICENSE` file has to be in the repo by then, and the sync of the shared files brings it. #11 stays open for the change request
- [ ] 3. `core`: the AI client, tested against a fake Gemini ([AI client](ai-client.md))
- [ ] 4. On hold. `core`: the change request, the loop, the quick check, the credit call and the messages to the app ([loop](ai-loop.md), [credits](credits.md), [link](app-link.md)). Before it starts, a trial in a temporary folder shows that the geometry engine runs in a [worker](app.md#the-worker). The next weekly merge releases it as 0.2.0

The first AI change, all on hold except 6:

- [ ] 5. `server`: the program with two routes, for one computer only ([server](server.md))
- [ ] 6. `app`: the preview with Accept and Reject. It has its own plan, `.plans/0018-change-preview.md` on the branch `feature/change-preview`, with three pull requests
- [ ] 7. `app`: measure a part and make the changes ([app](app.md)). After it, core and app are [tried together](app.md#core-and-app-together) for the first time
- [ ] 8. `app`: the panel where a person types the change and reads the receipt
- [ ] 9. On the Mac: the whole way once in the browser, with the fake Gemini
- [ ] 10. After a separate yes of the owner: [the first paid requests](ai-client.md#the-first-paid-requests)
- [ ] 11. `studio`: the "Today" column in the requirements, and this plan moves to the archive

| Step | Waits for |
| --- | --- |
| 5 | `core` 0.2.0, and the change to the shared CI below |
| 6 | Nothing |
| 7 | `core` 0.1.0 |
| 8 | `core` 0.2.0, 6 and 7 |
| 9 | 5 and 8 |

5 needs the shared CI to check out submodules, which is pull request 2 of the [sign-in plan](https://github.com/YuvrajGupta1808/paramorph-studio/blob/docs/sign-in-and-credits-plan/.plans/sign-in-and-credits/infra.md#the-shared-ci). Whichever plan gets there first makes that change.

## Done when

- Every test named in the area files passes in CI, without a network and without a key.
- With the fake Gemini, a person at the Mac opens a STEP plate, changes a hole, a thickness and a length, accepts each, and saves. The saved files have the volumes that the tests expect.
- After Reject, the part has the same volume and the saved file is the same as before.
- With the real Gemini, after the separate yes: at least one accepted change to a hole, a thickness and a length on an imported part (CHG-2), and an impossible request ends with a reason and an unchanged part (CHG-8).

Requirements that pass then: AI-7, CHG-3, CHG-7, CHG-8, CHG-10 and CHG-11. CHG-1 and CHG-2 pass for imported parts. CHG-4 and CHG-5 stay open, because their tests use the checker.

## Decisions

Decided by the owner on 2027-01-01: core in .NET, core before the AI part, the credit balance in `identity`, no app code in core, nothing online and nothing paid without a yes.

Decided by the owner later that day: the AI builds new parts first, and core comes before the AI part.

Proposed here, and open until the owner's yes:

- The four answers under [What the owner decides](#what-the-owner-decides).
- .NET 10 and git submodules, as in the sign-in plan.
- The browser makes the change and core decides what to change. The geometry engine already runs in the browser, so the smallest version needs no second one.
- The app asks and the server answers, over plain HTTP. See [Link to the app](app-link.md#options).
- The plan is in `paramorph-studio`, because it covers three repos.

Checked by a separate plan checker on 2027-01-01, before any code. It had 20 findings, 6 of them blocking, and all are worked in. The largest: a thickness change broke on a plate with rounded corners, and the cause is now [known and avoided](app.md#tried).

"Tried" in this folder means: run on 2027-01-01 on the owner's Mac in a temporary folder, with no account, no key and no request to Google's AI.
