# The call that checks credits

Repo: `paramorph-core`. Part of pull request 4. The balance, its table and its rules are in `paramorph-identity`, in the [credits part of the sign-in plan](https://github.com/YuvrajGupta1808/paramorph-studio/blob/docs/sign-in-and-credits-plan/.plans/sign-in-and-credits/credits.md).

## The interface

Core asks one question, "may this change use the AI?", and can take it back. It knows no account and no balance.

```csharp
/// <summary>Asks whether a change may use the AI.</summary>
public interface ICreditCheck
{
    /// <summary>Takes one credit before the first question to the AI.</summary>
    /// <param name="changeId">The ID that the server made for this change.</param>
    /// <param name="cancellationToken">Ends the wait for the answer.</param>
    /// <returns>Whether the AI may be asked, and the credits left when they are counted.</returns>
    Task<CreditAnswer> TakeAsync(Guid changeId, CancellationToken cancellationToken);

    /// <summary>Gives the credit back when the AI company did no work for this change.</summary>
    /// <param name="changeId">The ID that was passed to <see cref="TakeAsync"/>.</param>
    /// <returns>The credits left when they are counted.</returns>
    Task<CreditAnswer> GiveBackAsync(Guid changeId);
}
```

`CreditAnswer` holds a status (`Allowed`, `OutOfCredits` or `Unavailable`) and `CreditsLeft`, which is empty when nothing is counted.

## Rules

- The loop calls `TakeAsync` once for each change, before the first question. More tries cost nothing.
- Anything but `Allowed` ends the change, and the AI is not asked. This also holds when the count cannot be read.
- `GiveBackAsync` is called only when the first question ended as `QuestionBlocked`, `Refused` or `Unreachable`. After any answer of the AI the credit is used, also when a later question fails.
- `GiveBackAsync` has no cancellation token. A person who closes the page would otherwise lose the credit.

## Who provides it

| Where | What is behind the interface |
| --- | --- |
| On one computer, without a login | `UncountedCredits`: always `Allowed`, and no number |
| Online, later | A small class in `server` that holds the signed-in account and calls `ICreditMeter` of `identity` |

| Core | `ICreditMeter` in `identity` |
| --- | --- |
| `TakeAsync(changeId)` | `UseCreditAsync(accountId, changeId)` |
| `Allowed`, `OutOfCredits`, `Unavailable` | `Used`, `OutOfCredits`, `Unavailable` |
| `GiveBackAsync(changeId)` | `ReturnCreditAsync(accountId, changeId)` |

The server starts with `UncountedCredits` only on one computer. [Server](server.md#safety-on-one-computer) says how it makes sure of that.

## Difference from the sign-in plan

The sign-in plan says that "the AI code in `core` does not know about credits" and lets the route in `server` take the credit. The owner asked for the call in core. Core is also the only place that knows whether the AI company did any work, which decides if the credit comes back.

Nothing changes in `identity`: its interface stays as it is. In the sign-in plan, that sentence and steps 2 to 4 under "How the AI plan uses it" have to point here. That is done on its own branch once the owner has agreed to this plan.

## How it is tested

Pull request 4, with a fake `ICreditCheck` that writes down each call:

- Three tries call `TakeAsync` once.
- `OutOfCredits` and `Unavailable` end the change, and the fake AI was never asked.
- `QuestionBlocked`, `Refused` and `Unreachable` at the first question call `GiveBackAsync` once. `AnswerBlocked`, `CutOff` and `NoAnswer` do not.
- `Unreachable` at the second question does not give the credit back.
- A change that the person cancels during the first question does not give it back.

The test with the real count in PostgreSQL belongs to the pull request in `server` that brings `identity` in.
