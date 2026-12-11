---
"@ngrok/ebi": patch
---

The server now runs the `prefetch` of each route of a page for a document, layouts first. Before, it ran only the page's, so a layout's queries had no data in the document, and the browser sent their requests after hydration.

- Each route waits for its own queries only. A layout whose queries answer in time is in the first HTML when its page's query is late. Put a `Suspense` boundary above a layout that declares `prefetch`, as above a page that does.
- A prerendered page under a layout that declares `prefetch` is now a PPR shell, and each request fills the layout with the data of its queries. Before, the page was a static file, and a layout that read its query with `useSuspenseQuery` showed the data of the build.
- A root layout that declares `prefetch` holds the first byte of each document under it until its queries answer, past their budget too, because no `Suspense` boundary can be above a root layout. Development prints a warning for it.
- A document with no `Suspense` boundary above a query that misses its budget now waits for the query. Before, the server answered 500, or ended the response after a 200 for a prerendered page.
- A route whose query misses its budget now renders on the server when the query answers, in the same response. Before, the server sent the fallback of the boundary, and the browser rendered the route.
- An error that a route's `prefetch` throws goes to the error boundary of that route.
- The server waits for an `async` `prefetch` before it reads the route's queries. Before, the document had no data for a query that the `prefetch` declared after an `await`, and a rejection stopped Node.
- When a layout and its page declare a query with the same key, the server sends one request for it.
- A `dynamic` route, each route under it, and each layout above it can declare `prefetch`. A route at or under a `dynamic` route waits for its queries inside that route's hole, after the PPR shell. A layout above the hole waits for its own, as in each other document.
- A late query fails when its request ends, and after 30 seconds. Before, a query function that ignored its signal held the response open.
- The component that reads a late query that fails decides what shows. `useSuspenseQuery` throws the error, so the route's error boundary shows. `useQuery` with its default options does not throw: the document is a 200, the component renders as pending on the server, and the browser runs the query again.
- A document for an action's error holds the data of the queries of its layouts. Before, it held none, and the browser sent their requests after hydration.
- A prerendered page with no HTML before its first hole no longer gets a PPR shell: each request renders it, and the build prints a notice. Before, the shell was empty, so a request rendered the whole document from it. Its response no longer has `x-ebi: ppr`.
