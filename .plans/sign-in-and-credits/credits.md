# Credits

A placeholder until the AI exists: stored, counted and shown. No AI calls it yet, so the count stays at its start until the AI plan is built.

## Rules

- An account gets its credits once, when it is created. The number is the setting `PARAMORPH_AI_CREDITS_PER_ACCOUNT`, proposed as 20. A new number counts for new accounts only.
- One request that a person sends to the AI costs one credit.
- The server takes the credit before it asks the AI. The browser only shows the number that the server sends.
- When the AI company fails before it gives any answer, the credit comes back, once. When the person cancels, it does not. Otherwise cancelling late would make the AI free.
- When the count cannot be read, the AI does not run.

## The last credit

One database transaction does two things:

1. It writes down the request in `credit_uses`.
2. It raises `credits_used` by one, only if it is still below `credits_granted`.

If the second changes no row, the whole transaction is undone and the answer is "out of credits". PostgreSQL lets the second of two requests wait for the first and then checks the condition again.

Tried on 2027-01-01 with PostgreSQL 14: in each of three rounds, 40 requests at once for one credit gave exactly one yes. 40 requests for 20 credits gave 20. Giving the same credit back ten times at once counted once.

## The interface for the AI

`paramorph-identity` holds it, and `paramorph-server` calls it. The AI code in `core` does not know about credits, so it also runs on one computer without accounts.

```csharp
namespace Paramorph.Identity.Credits;

/// <summary>Counts the AI credits of an account.</summary>
public interface ICreditMeter
{
    /// <summary>Takes one credit before an AI request runs.</summary>
    /// <param name="accountId">The signed-in account, read from the session.</param>
    /// <param name="requestId">A new ID that the server makes for each request of a person.</param>
    /// <returns>Used, OutOfCredits, or Unavailable when the database does not answer.</returns>
    Task<CreditUse> UseCreditAsync(Guid accountId, Guid requestId, CancellationToken cancellationToken);

    /// <summary>Gives the credit of a request back after the AI company failed without an answer.</summary>
    /// <returns>The same three results. Giving back twice changes nothing.</returns>
    Task<CreditUse> ReturnCreditAsync(Guid accountId, Guid requestId, CancellationToken cancellationToken);
}

/// <param name="Status">What happened.</param>
/// <param name="CreditsLeft">The credits after the call, or null when it is Unavailable.</param>
public sealed record CreditUse(CreditUseStatus Status, int? CreditsLeft);

public enum CreditUseStatus
{
    OutOfCredits,
    Unavailable,
    Used,
}
```

How an AI request uses it:

1. The server reads the account from the session. Nobody signed in: answer `401` with the code `sign-in-needed`.
2. It makes a `requestId` and calls `UseCreditAsync`. `OutOfCredits`: answer `403` with the code `out-of-credits` and the contact address. `Unavailable`: answer `503`.
3. It runs the AI. Every new try for the same request keeps the same `requestId` and costs nothing.
4. The AI company failed without any answer: it calls `ReturnCreditAsync`.
5. It sends `CreditsLeft` with the answer, and the app shows it.

The `requestId` never comes from the browser. A browser that sent an old one again would get the AI for free. The same ID for another account, or after its credit was given back, is a bug and throws.

## Out of credits

The AI route refuses, and the app shows [the message](screens.md#out-of-credits) with the address from `PARAMORPH_STAFF_CONTACT_EMAIL`. No other route looks at credits.

## What can go wrong

- The server stops between taking the credit and the answer. The credit is gone. The table `credit_uses` shows the request, so the owner can correct it.
- One person makes many accounts. Each needs its own confirmed address, and sign-ups are [limited](security.md#guessing-and-flooding), but it stays possible. The AI plan therefore needs a limit for all accounts together per day.
- The count in an open second window is old. The server still decides, and the next answer corrects it.
