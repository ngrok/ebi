# Agent first

Design each output of the framework for an agent to act on with no guess. Each error has a stable code and a fix. The route manifest and each error are machine-readable. Each doc says what to do, not only what a thing is.

**Why:** An agent builds and fixes much of the code that runs on this framework. An agent that must guess from a stack trace or a vague message makes a wrong edit, and a human then reviews the wrong edit. A stable code lets an agent find the fix with one command. The same output also helps the human who reads it.

**Applies to:** code, prose.

**Signs you missed it:**

- An error with no code, or a message that does not name the route, the bad value, and the fix.
- An error code that a release renames or reuses for a different error.
- A fact about the routes that an agent can get only by reading the route files.
- CLI output that only a human can parse, with no JSON form.
- A doc that describes an API but does not say when to use it, or what to do when it fails.
- An error that the CLI cannot explain.

**In this repo:**

- `src/core` holds each error code. A code never changes its meaning, and the rename of one is a breaking change.
- `src/cli` prints the route manifest as JSON, and it explains an error code with its cause and its fix.
- The Vite plugin in `src/vite` and the runtime in `src/server` and `src/client` put the code in each error message, so a search for the code finds the explanation.

**Enforced by:** review. The `switch-exhaustiveness-check` on the error code union fails when a code has no explanation in `src/cli`.
