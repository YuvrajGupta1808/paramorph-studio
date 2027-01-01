# Server

Repo: `paramorph-server`. Pull request 5. It has no code yet.

The sign-in plan makes this program in its own pull request 7. Whichever plan gets there first makes `Program.cs`, and the other adds its routes to it.

## What is built

| Path | Does |
| --- | --- |
| `src/Paramorph.Server/Program.cs` | Reads the settings and puts the parts together |
| `src/Paramorph.Server/Routes/PartChangeRoutes.cs` | The two [routes](app-link.md#routes): read, call one service, answer |
| `src/Paramorph.Server/Services/PartChangeService.cs` | Finds the progress, calls the loop, keeps the new progress |
| `src/Paramorph.Server/Services/OpenPartChange.cs` | Holds the one open change, in memory |
| `core/` | `paramorph-core` as a git submodule, at a released version |

One person on one computer needs one open change. A new one replaces it and stops its question to the AI, so there is never more than one question at a time. While a try is worked on, the change stays in place with a mark. That is how the server tells "busy" (`409`) from "unknown" (`404`).

## No paid request by accident

The server makes the Gemini client only when `PARAMORPH_ALLOW_PAID_REQUESTS` is `yes`. Without it the server does not start, and says that this setting is missing. `.env.example` has it as `no`. A filled-in Google project and a signed-in Google account are therefore not enough to spend money.

Until the owner's separate yes, only the program with the fake AI client below is used.

## Safety on one computer

There is no login in this version. Any website that is open in the same browser could try to send requests to the program, and each could cost money. So:

- It listens on `127.0.0.1` only, so no other computer reaches it.
- It answers only when the `Origin` of the request is exactly `PARAMORPH_APP_URL` and the `Host` is its own address. The check is on every route, and a request without an `Origin` is refused too.
- The app's page has another address than the server, so the browser first asks the server for permission (CORS). The server gives it to `PARAMORPH_APP_URL` only, for `POST` and the header `Content-Type`.
- It starts without a credit count only when `ASPNETCORE_ENVIRONMENT` is `Development` and each of its addresses is `127.0.0.1`. In every other case it stops at the start and says what is wrong.

## Settings

| Name | Example |
| --- | --- |
| `ASPNETCORE_URLS` | `http://127.0.0.1:5280` |
| `PARAMORPH_ALLOW_PAID_REQUESTS` | `no` |
| `PARAMORPH_APP_URL` | `http://localhost:8080`, the same name as in the sign-in plan |

The three of the [AI client](ai-client.md#settings) come on top. A missing one stops the start.

## How it is tested

Pull request 5, with the real program in the test (`WebApplicationFactory`) and the fake AI client:

- The whole way of one change, from the first request to the receipt, with the example files of the plate.
- No `Origin`, a wrong `Origin` and a wrong `Host` are refused on each route, and the AI is not asked.
- The browser's question for permission gets a yes for the right address and none for a wrong one.
- Each missing setting stops the start. So does `PARAMORPH_ALLOW_PAID_REQUESTS=no` with the real client, a start outside Development, and an address other than `127.0.0.1`.
- A second change ends the first, and the question of the first is cancelled.
- An unexpected exception becomes a `500` without details.

For step 9 the test project also has a small program of its own. It starts the same server with a fake AI client, so a person can click through the app for free. The fake finds its hole or face by size in the question that it gets, because the app gives out the IDs. This program is in `tests/`, has no Gemini client in it, and is never part of the server.

## Before it goes online

Not planned here. Each point needs its own plan and the owner's yes.

- The sign-in plan, with the credit count behind `ICreditCheck`, and the account checked on both routes.
- The progress of many people in PostgreSQL, because two copies of the server do not share their memory.
- A limit for all accounts together for each day, which the sign-in plan asks for. Google's pages name no such limit ([AI client](ai-client.md#the-first-paid-requests)).
- The sentence in the privacy page about what goes to Google.
