# Encode lessons in structure

When a mistake recurs, turn the lesson into a lint rule, a type, a test, a build error, or a script. Prose is the fallback, not the fix.

**Why:** A check runs on every change and needs no reader to remember it. A doc rule depends on someone who reads it at the right time.

**Applies to:** code, prose.

**Signs you missed it:**

- The same review comment on three PRs.
- A doc rule that a lint rule, a type, or a build error could check.
- A gotcha that lives only in one person's notes or one agent's memory.
- An error that a developer meets two times with no stable code to search for.

**In this repo:**

- The custom oxlint rules in `scripts/oxlint-rules/`, such as `ebi/prefer-null-check`.
- The `src/core` import rule in `.oxlintrc.json`, which keeps every import out of the core.
- The Vite plugin in `src/vite`, which fails the build for a route definition that is not valid, with an error code that `src/cli` explains.
- The fixtures `test/fixtures/site` and `test/fixtures/app`, which run each behavior in each mode, so a fix cannot pass in one mode only.

**Enforced by:** the checks it creates.
