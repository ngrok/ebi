# Pure core, effects at the edges

Write route matching, segment keys, payload shapes, error codes, and other transforms as small pure functions. Keep I/O, React, the browser, and Vite in the callers.

**Why:** A pure function gives the same output for the same input. A test calls it with a value, with no server, no browser, no render, and no timer. A core with no imports also runs in each environment: the rsc entry, the ssr entry, the browser, the Vite plugin, and the CLI.

**Applies to:** code.

**Signs you missed it:**

- A transform that a test reaches only through a render or a running server.
- A core function that reads `window`, `process.env`, `Date.now()`, or the file system instead of taking the value as an argument.
- React, Vite, or TanStack Query code in `src/core`.
- A core module that runs code at import, such as a listener. The lint rule checks imports, not globals.

**In this repo:** `src/core` holds the route definitions, matching, segment keys, payload types, and error codes, and it imports nothing, not even React. `src/server` owns the request and the render, `src/client` owns the browser, `src/query` owns TanStack Query, `src/vite` owns the build, and `src/cli` owns the terminal. Each takes the core's values as arguments.

**Enforced by:** the `eslint/no-restricted-imports` override for `src/core/**` in `.oxlintrc.json`; review for the rest.
