# One pipeline for development and production

Run the same route match, the same render, and the same request scope in development and in production. A step differs only where its job differs, such as Vite's module graph in place of the built assets.

**Why:** A bug that shows only in production is found by visitors, not by the developer. When the dev server and the built server share the rsc entry, the ssr entry, and the client router, a loader, a redirect, a stream, or a prefetch that works in development works in production too. The same holds for the static shell: a page that the build prerenders must give the same HTML as the server renders on request.

**Applies to:** code.

**Signs you missed it:**

- An `import.meta.env.DEV` branch in `src/server` or `src/client` that changes a status, a redirect, the HTML, or a request count.
- A step that development skips because it is not convenient there, such as the server prefetch or the time budget.
- A prerendered shell that the build makes on a path that the request-time render does not use.
- A bug report that reproduces only on the built app.

**In this repo:** the dev server runs the same `src/server` entries through `@vitejs/plugin-rsc` as the build does. The build-time prerender in `src/server` calls the same render as a request, and only stops at the dynamic holes. Each difference between development and production has a reason in its JSDoc.

**Enforced by:** review, and the fixture tests, which run against the dev server and the built app.
