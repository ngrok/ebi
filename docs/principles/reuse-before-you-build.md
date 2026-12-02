# Reuse before you build

Search for an existing helper, a React or TanStack Query API, a `@vitejs/plugin-rsc` feature, or a Web API before you write a new one.

**Why:** A second copy drifts from the first, and a bug fixed in one stays in the other. A reader must also learn two names for one idea.

**Applies to:** code.

**Signs you missed it:**

- A local parser or route matcher beside one that `src/core` already has.
- A hand-written data cache for a job that TanStack Query already does.
- A hand-written Flight transport for a job that `@vitejs/plugin-rsc` already does.
- A hand-written resume for a job that React DOM's `prerender` and `resume` already do.
- A new dependency for a job that a Web API does in each environment: `URL`, `URLPattern`, `Headers`, `ReadableStream`, `AbortController`, `FormData`.

**In this repo:** look in `src/core` first, then in the module that owns the job. Check `package.json` before you add a dependency.

**Enforced by:** review. The `eslint/no-restricted-imports` override in `.oxlintrc.json` keeps each import out of `src/core`.
