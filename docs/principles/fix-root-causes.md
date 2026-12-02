# Fix root causes

Find the cause of a bug and fix it there. Do not add a guard where the symptom shows.

**Why:** A guard at the symptom hides the cause from the next caller, who hits it again without the guard. The fix at the cause protects every caller at once.

**Applies to:** code.

**Signs you missed it:**

- A `try`/`catch` that swallows an error which the code should never throw.
- A longer timeout or deadline that makes a flaky test pass.
- A branch for one mode that hides a bug in the shared path, such as an app-mode fix in a hook that site mode also runs.
- A `suppressHydrationWarning` that hides a difference between the server render and the client render.
- A test that mocks away the failing part instead of fixing it.

**In this repo:** a fix comes with a test that fails without it ([AGENTS.md § Rules](../../AGENTS.md#rules)). When the cause is in `@vitejs/plugin-rsc`, React, or TanStack Query, fix it upstream or name the upstream behavior in a `Why:` comment beside the smallest local fix.

**Enforced by:** review, and the regression test.
