---
"@ngrok/ebi": patch
---

Security fix: a document no longer sends the query data of a route when the loader of a layout above it, or its own loader, refused the visitor.

- A PPR page with a `dynamic` route, such as a session gate, sent the data of each `prefetch` at and under that route when its loader redirected or failed. A visitor with no session got the gate's redirect and, in the same HTML, the data of the queries of the page under the gate. The document now sends an empty list for those routes.
- The queries of those routes also stop: their signal aborts when the `dynamic` route's loader redirects or fails. Before, a query that never answered held the response open for 30 seconds. A query that is in its time budget ends at the budget.
- A document that renders in full had the same defect for a layout or a page whose loader failed, such as with a 403 or a 404: it ran the `prefetch` of that route and of each route under it, and sent their data with the error. The server now runs the `prefetch` only of the routes above the first route whose loader failed.
- A request that the `dynamic` route accepts gets the same data as before, with no added wait: its queries still start with the loader.

A `queryFn` that reads the visitor's own credentials from the request, and an API that refuses a request with no session, did not leak. A `queryFn` that reads data with the server's own credentials did.

Not fixed: a refusal at render time. A server component of a `dynamic` route that calls `notFound()` or throws when it renders, and a check in a `<Suspense>` hole after `await dynamic()`, still let a document for a browser hold the query data of the routes under it. Put a check that keeps pages from a visitor in a loader.

Which versions have the defect: no version of `@ngrok/ebi` is on npm yet, so no release has it. An app that installed ebi from a commit of `main` has it from these commits on:

- A document that renders in full: from 21fef5c (#20, 2 December 2026), which added the error boundary for a loader's error. Such a document is each one for a bot and each one of a page with no PPR shell. It sent the data of the page's `prefetch` when the loader of a layout or of the page failed. From 2f79293 (#214, 11 December 2026) it also sent the data of each layout under the route that failed.
- A PPR page with a `dynamic` route: from 19a4a5f (#179, 9 December 2026), for the page's `prefetch`, and from 2f79293 (#214) for each layout at and under the `dynamic` route.

An app that refuses a visitor in a layout's loader and declares `prefetch` on a route under that layout must check what each such `queryFn` reads.
