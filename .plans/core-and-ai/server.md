# Server

Repo: `paramorph-server`. Pull request 5. It has no code yet.

The sign-in plan makes this program in its own pull request 7. Whichever plan gets there first makes `Program.cs`, and the other adds its routes to it.

## What is built

| Path | Does |
| --- | --- |
| `src/Paramorph.Server/Program.cs` | Reads the settings and puts the parts together |
| `src/Paramorph.Server/Routes/PartChangeRoutes.cs` | The three [routes](app-link.md#routes): read, call one service, answer |
| `src/Paramorph.Server/Services/PartChangeService.cs` | Takes the progress out of the store, calls the loop, puts it back |
| `src/Paramorph.Server/Services/OpenPartChanges.cs` | The store: in memory, at most 100 changes, each for 30 minutes |
| `core/` | `paramorph-core` as a git submodule, at a released version |

The service takes the progress out of the store while it works on it. A second request for the same try finds nothing there and gets `409`.

## Safety on one computer

There is no login in this version. Any website that is open in the same browser could try to send requests to the program, and each could cost money. So:

- It listens on `127.0.0.1` only, so no other computer reaches it.
- It answers only when the `Origin` of the request is exactly `PARAMORPH_APP_ORIGIN` and the `Host` is its own address. The check is on every route, and a request without an `Origin` is refused too.
- It starts without a credit count only when `ASPNETCORE_ENVIRONMENT` is `Development` and its only address is `127.0.0.1`. In every other case it stops at the start and says which setting is missing.
- At most one change is worked on at a time. More get `429`.

## Settings

`.env.example` holds the three of the [AI client](ai-client.md#settings) and `PARAMORPH_APP_ORIGIN`, with fake values. A missing one stops the start.

## How it is tested

Pull request 5, with the real program in the test (`WebApplicationFactory`) and the fake AI client:

- The whole way of one change, from the first request to the receipt, with the example files of the plate.
- No `Origin`, a wrong `Origin` and a wrong `Host` are refused on each route, and the AI is not asked.
- Each missing setting stops the start. So does a start outside Development, and one with another address than `127.0.0.1`.
- The 101st open change is refused. After 30 minutes on the fake clock a change is gone.
- An unexpected exception becomes a `500` without details.

For step 9 the test project also has a small program of its own. It starts the same server with a fake AI client that answers from prepared files, so a person can click through the app for free. It is in `tests/` and is never part of the server.

## Before it goes online

Not planned here. Each point needs its own plan and the owner's yes.

- The sign-in plan, with the credit count behind `ICreditCheck`, and the account checked on each of the three routes.
- The progress in PostgreSQL, because two copies of the server do not share their memory.
- A limit for all accounts together for each day, which the sign-in plan asks for. Google offers no such limit ([AI client](ai-client.md#the-first-paid-requests)).
- The sentence in the privacy page about what goes to Google.
