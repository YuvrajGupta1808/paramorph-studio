# AI client

Repo: `paramorph-core`, project `src/Paramorph.Core/`. Pull request 3. Requirement: AI-7.

One class sends one question to Gemini and returns one answer. It knows nothing about parts, tries of the loop or credits.

## The interface

```csharp
/// <summary>Sends one question to an AI and returns its answer.</summary>
public interface IAiClient
{
    /// <param name="question">The instructions, the messages so far and the schema of the answer.</param>
    /// <param name="cancellationToken">Ends the wait when the person gives up.</param>
    /// <returns>The text, or the reason why there is none. A failed call is never an exception.</returns>
    Task<AiAnswer> AskAsync(AiQuestion question, CancellationToken cancellationToken);
}
```

| Status of the answer | When | Next step of the loop | Does the credit come back? |
| --- | --- | --- | --- |
| `Answered` | Text came back | The check of the answer | No |
| `AnswerBlocked` | Gemini started and stopped for a safety reason | `blocked` | No |
| `CutOff` | The answer hit its length limit | Another try, or `gaveUp` | No |
| `NoAnswer` | Our limit of 60 seconds, a connection that broke after sending, or `500`, `502`, `504` | `unavailable` | No, because Google may have done the work |
| `QuestionBlocked` | Google's safety rules stopped the question before any work | `blocked` | Yes |
| `Refused` | Google refused the request: wrong settings or no rights | `unavailable` | Yes |
| `Unreachable` | The connection was never made, or `429` or `503`, also after the repeats | `unavailable` | Yes |

The last column holds for the first question of a change and follows the [rules for credits](https://github.com/YuvrajGupta1808/paramorph-studio/blob/docs/sign-in-and-credits-plan/.plans/sign-in-and-credits/credits.md#rules) in the sign-in plan. [Credits](credits.md) says who gives the credit back.

## Gemini

- Google's own package [Google.GenAI](https://www.nuget.org/packages/Google.GenAI/) 2.7.0 (Apache-2.0).
- Through Google Cloud, with the `global` address. Sign-in is the one of the Google Cloud command line on the Mac (`gcloud auth application-default login`). No key exists, so none can leak.
- Model `gemini-3.8-flash`, listed as [stable](https://aistudio.google.com/docs/models) on 2027-01-01. The name is a setting, so a change needs no release.
- The answer has to be JSON in the shape of our schema. Google says that the values still [have to be checked](https://aistudio.google.com/docs/structured-output), so the [loop](ai-loop.md#checking-the-answer) checks each answer again.
- At most 8,192 tokens of output, which includes Gemini's own thinking.
- Two repeats, after about 1 and 4 seconds, when the connection was never made or Google answered `429` or `503`. Nothing else is repeated, because it could be paid twice.
- The log gets the ID of the change, the status, the time and the number of tokens. It never gets the question or the answer.

Tried against a fake Gemini on the same computer:

- The package sends our schema unchanged, and sends it to `locations/global/.../gemini-3.8-flash:generateContent`.
- It can be pointed at another address, so a test needs no network. It also has a setting for an own `HttpClient` (`ClientOptions.HttpClientFactory`), which was seen and not run.
- It does not repeat a `503` by itself. The repeats are therefore ours, and they are not doubled.
- Overload, time limit and a connection that was never made arrive as three different exceptions, so the table above can tell them apart. A connection that breaks after sending was not tried. Pull request 3 has a test for it.

Not known until the first paid request: whether the real Gemini accepts this exact schema, and how good its answers are.

## Settings

| Name | Example |
| --- | --- |
| `PARAMORPH_GEMINI_MODEL` | `gemini-3.8-flash` |
| `PARAMORPH_GOOGLE_CLOUD_LOCATION` | `global` |
| `PARAMORPH_GOOGLE_CLOUD_PROJECT` | `test-project-not-real` |

`Paramorph.Core` gets them through the constructor. The server reads them once at its start.

## Cost

Google's [price](https://cloud.google.com/vertex-ai/generative-ai/pricing) from 2027-01-01 for `gemini-3.8-flash` at the `global` address: $1.50 for a million tokens in and $7.50 for a million tokens out, thinking included. The token counts below are estimates, to be replaced with measured ones after the first paid requests.

| Case | Tokens in | Tokens out | One try | Three tries |
| --- | --- | --- | --- | --- |
| A part with 60 faces | 4,000 | 2,000 | $0.021 | $0.06 |
| The largest part, 1,000 faces | 32,000 | 8,192 | $0.11 | $0.33 |

The question grows a little with each try, which the last column leaves out. With the proposed 20 credits, one account costs about $0.42 when each change works at the first try.

## The first paid requests

Only after a separate yes of the owner, and never in CI.

1. The owner has a Google Cloud project with a payment method and signs in on the Mac.
2. A budget alert at $5. It only warns. Google's [limits page](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/quotas) names no daily limit that an owner could set for this model.
3. Five requests through the real client: a hole, a thickness, a length, one impossible and one unclear. The result goes to the owner: what was asked, what came back, tokens and cost.
4. Then the same five in the app.

Together this is about $0.21 when each works at the first try. The most is about $1.40: 20 questions, each with the longest answer that is allowed.

The five of step 3 are a test project, `tests/Paramorph.Core.PaidTests/`. It is not in the solution file, so `dotnet test` and CI never run it. Like the [server](server.md#no-paid-request-by-accident), it stops unless `PARAMORPH_ALLOW_PAID_REQUESTS` is `yes`.

## How it is tested

Pull request 3, with a fake `HttpMessageHandler`, a fake clock and a fixed random source:

- The question that goes out holds the model, the schema, the length limit and the messages in order.
- One test for each row of the status table.
- An overload twice and then an answer gives `Answered` after three calls. Three times gives `Unreachable`, and there is no fourth call.
- Each case of `NoAnswer` makes one call only. A cancelled question ends at once.
- An empty answer, an answer without text and one that is not JSON cause no exception.
- The log of each test holds no part of the question or the answer.

## Decisions

- Google's package instead of our own HTTP code: it handles the sign-in and its renewal. Its cost is a larger list of packages. Behind `IAiClient` it can be replaced.
- Google Cloud instead of a Gemini key, as AI-7 says. The free version with a key uses what is sent [to improve Google's products](https://aistudio.google.com/docs/pricing).
- Flash instead of a larger model: the task is to pick from a short list. The first paid requests show whether that is enough.
