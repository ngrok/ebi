---
"@ngrok/ebi": patch
---

The server now runs the `prefetch` of each route of a page for a document, layouts first. Before, it ran only the page's, so a layout's queries had no data in the document, and the browser sent their requests after hydration.

- The document waits for its queries at the first route that declares `prefetch`. Before, it waited at the page. Put a `Suspense` boundary above a layout that declares `prefetch`, as above a page that does.
- A prerendered page under a layout that declares `prefetch` is now a PPR shell, and each request fills the layout with the data of its queries. Before, the page was a static file, and a layout that read its query with `useSuspenseQuery` showed the data of the build.
- A root layout that declares `prefetch` holds the first byte of each document under it until its queries settle or miss their budget, because no `Suspense` boundary can be above a root layout. Development prints a warning for it. Past the budget, the document goes out, and a component that reads the late query shows its own `Suspense` fallback until the server's request ends.
- A document with no `Suspense` boundary above a query that misses its budget now waits for the query. Before, the server answered 500, or ended the response after a 200 for a prerendered page.
- A route whose query misses its budget now renders on the server when the query answers, in the same response. Before, the server sent the fallback of the boundary, and the browser rendered the route.
- Each route waits for its own queries only, and an error that a route's `prefetch` throws goes to the error boundary of that route. Before, each route that declared `prefetch` waited for the queries of all, and got the error of each.
- The server waits for an `async` `prefetch` before it reads the route's queries. Before, the document had no data for a query that the `prefetch` declared after an `await`, and a rejection stopped Node.
- When a layout and its page declare a query with the same key, the server sends one request for it.
- A late query fails when its request ends, and after 30 seconds. Before, a query function that ignored its signal held the response open.
- A document for an action's error holds the data of the queries of its layouts. Before, it held none, and the browser sent their requests after hydration.
- A prerendered page with no HTML before its first hole no longer gets a PPR shell: each request renders it, and the build prints a notice. Before, the shell was empty, so a request rendered the whole document from it. Its response no longer has `x-ebi: ppr`.
