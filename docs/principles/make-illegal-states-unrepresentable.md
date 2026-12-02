# Make illegal states unrepresentable

Model a contract in the types so that the compiler rejects a wrong use. What the types cannot catch fails loudly, at build time when it can.

**Why:** A type error shows at the call site, before the code ships. A runtime check shows only on the path that a test or a navigation happens to reach.

**Applies to:** code.

**Signs you missed it:**

- Two optional route options that are valid only together, or never together, such as a client loader on a route that has only a server component.
- A string option that accepts any value but handles three.
- A field that exists in one mode but has an optional type in every mode.
- A `useParams()` result typed as `Record<string, string>` when the route pattern names its params.
- A `value as Type` assertion that silences an error instead of fixing the model.

**In this repo:** `src/core` types a route definition as a union on its mode, so a site route cannot declare what only an app route can do. The params, the loader data, and the `prefetch` queries of a route derive their types from its definition. An error code is a union of string literals in `src/core`, so a `switch` on it must handle each code.

**Enforced by:** `pnpm run typecheck` with the strict options in `tsconfig.json`; oxlint `typescript/no-unsafe-type-assertion` and `typescript/switch-exhaustiveness-check`; the Vite plugin for what only the build can check.
