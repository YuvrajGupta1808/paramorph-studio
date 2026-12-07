# Security

Every repo is public. Assume anyone can read every line and every commit, forever.

## Secrets

**SEC-1. No secret ever enters git.** That means no API keys, passwords, tokens or connection strings in code, tests, docs, commit messages or logs. *Enforced by: Ruleset, through GitHub secret scanning with push protection.*

**SEC-2. Secrets come from the environment.** Read them from environment variables at startup. On your machine, keep them in a `.env` file, which `.gitignore` excludes. Commit a `.env.example` that lists every variable name with a fake value. In CI, use GitHub Actions secrets. *Enforced by: Review.*

**SEC-3. A leaked secret is revoked, not deleted.** If a key reaches GitHub, treat it as stolen: revoke it at the provider and issue a new one. Removing the commit is not enough, because the key has already been copied. *Enforced by: Review.*

## Dependencies

**SEC-4. Add a dependency only when it earns its place.** Each one is code you did not write and now have to trust. Prefer the standard library, then a well-maintained package. *Enforced by: Review.*

**SEC-5. Commit the lock file.** `package-lock.json` and `packages.lock.json` pin exact versions so every build uses the same code. *Enforced by: Review.*

**SEC-6. No pull request adds a dependency with a known high-severity vulnerability.** *Enforced by: CI, through dependency review.*

**SEC-7. Fix vulnerable dependencies when they are reported.** Dependabot opens a pull request, and the nightly run fails while a high-severity vulnerability remains. *Enforced by: CI.*

## Untrusted input

**SEC-8. Validate everything that crosses the boundary.** Check type, size and range on every request before the service sees it. *Enforced by: Review.*

**SEC-9. An uploaded STEP file is hostile until proven otherwise.** Limit its size, parse it in a process that can be killed, set a time limit, and never build a file path from a name the user supplied. *Enforced by: Review.*

**SEC-10. AI output is untrusted input.** Text from the model can contain anything. Validate it against a schema before acting on it, never run it as code or as a shell command, and never let text inside an uploaded file change what the agent is allowed to do. *Enforced by: Review.*

**SEC-11. Queries are parameterised.** Never build SQL by joining strings. *Enforced by: Review.*

## Access

**SEC-12. Least privilege everywhere.** Workflows start with read-only permissions and ask for more per job. Database users get only the rights their service needs. API tokens get the narrowest scope that works. *Enforced by: Review, plus a read-only default on the workflow token.*

**SEC-13. Every endpoint checks who is asking.** An endpoint is private unless it is explicitly marked public. Checking that a user is signed in is not enough: also check that this user may touch this part. *Enforced by: Review.*

**SEC-14. Logs carry no secrets and no personal data.** Log IDs, not contents. Never log a token, a password, a full request body or an uploaded file. *Enforced by: Review.*

## CI supply chain

**SEC-15. Pin third-party actions to a full commit SHA.** A tag can be moved to different code, and a SHA cannot. Write the version in a comment beside it. Dependabot keeps the pins current. *Enforced by: Review.*

```yaml
# Bad
- uses: actions/checkout@v7

# Good
- uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
```

**SEC-16. Never put untrusted text straight into a workflow script.** A pull request title or branch name goes through an environment variable, not directly into `run:`. *Enforced by: Review.*

**SEC-18. A workflow checks out only what triggered it, or a fixed branch.** Never take the ref to check out from a workflow input, because a run on the default branch that executes code from a caller-chosen ref can poison the shared build cache. *Enforced by: CI, through CodeQL.*

## Reporting

**SEC-17. Vulnerabilities are reported privately.** Each repo has a `SECURITY.md` that points to GitHub's private vulnerability reporting. Never discuss an unfixed vulnerability in a public issue. *Enforced by: Review.*
