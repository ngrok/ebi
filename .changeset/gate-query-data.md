---
"@ngrok/ebi": patch
---

Security fix: a document no longer sends the query data of a route that a layout above it refused to render.

- A PPR page with a `dynamic` route, such as a session gate, sent the data of each `prefetch` at and under that route when its loader redirected or failed. A visitor with no session got the gate's redirect and, in the same HTML, the data of the queries of the page under the gate. The document now sends an empty list for those routes.
- The queries of those routes also stop: their signal aborts when the `dynamic` route's loader redirects or fails. Before, a query that never answered held the response open for 30 seconds. A query that is in its time budget ends at the budget.
- A document that renders in full had the same defect for a layout or a page whose loader failed, such as with a 403 or a 404: it ran the `prefetch` of that route and of each route under it, and sent their data with the error. The server now runs the `prefetch` only of the routes above the first route whose loader failed.
- A request that the `dynamic` route accepts gets the same data as before, with no added wait: its queries still start with the loader.

A `queryFn` that reads the visitor's own credentials from the request, and an API that refuses a request with no session, did not leak. A `queryFn` that reads data with the server's own credentials did.
